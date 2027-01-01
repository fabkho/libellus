package de.betterreads.app;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.window.SplashScreenView;

import androidx.browser.customtabs.CustomTabsCallback;
import androidx.browser.customtabs.CustomTabsSession;
import androidx.browser.trusted.TrustedWebActivityIntent;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;

import com.google.androidbrowserhelper.trusted.LauncherActivityMetadata;
import com.google.androidbrowserhelper.trusted.SessionStore;
import com.google.androidbrowserhelper.trusted.SharedPreferencesTokenStore;
import com.google.androidbrowserhelper.trusted.TwaLauncher;
import com.google.androidbrowserhelper.trusted.splashscreens.SplashScreenStrategy;

import java.time.Duration;
import java.time.Instant;

/**
 * Cold icon launch: prepare the local and browser splashes in parallel with the system AVD, dispatch
 * the TWA shortly before the AVD animation ends (EARLY_DISPATCH_MS) and fade the system splash only
 * when the AVD is over. Hold only the browser Activity start, not its service bind and bitmap
 * transfer. Keep the opaque local window underneath Chrome and hold finish until both Chrome covers
 * it and the system splash fade is done.
 */
public class LauncherActivity
        extends com.google.androidbrowserhelper.trusted.LauncherActivity {
    private static final String TAG = "BetterReadsSplash";
    private static final long MAX_AVD_MS = 1100;
    private static final long MAX_LOCAL_DRAW_MS = 250;
    private static final long SPLASH_FADE_MS = 150;
    private static final long FINISH_FAILSAFE_MS = 5000;
    // Dispatch Chrome this long before the system AVD animation ends so its cold activity start
    // overlaps the tail of the animation. The opaque launcher window and system splash stay up
    // (and fade completes) until both Chrome covers it and the system splash is gone.
    private static final long EARLY_DISPATCH_MS = 150;

    private final Handler mHandler = new Handler(Looper.getMainLooper());
    private final Runnable mEndAvd = this::endAvd;
    private final Runnable mLocalDrawTimeout = () -> localDrawReady("timeout");
    private final Runnable mFinishFailsafe = () -> finishHandover("timeout", true);
    private final Runnable mEarlyDispatch = this::advanceHandover;
    private long mCreatedAt;
    private long mAvdEndAt;
    private boolean mHeld;
    private boolean mAvdDone;
    private boolean mLocalDrawn;
    private boolean mResumed;
    private boolean mPausedAfterDispatch;
    private boolean mDispatchingTwa;
    private boolean mBrowserDispatched;
    private boolean mFinishRequested;
    private boolean mFinishHeldLogged;
    private String mFinishReason;
    private SplashScreenView mSystemSplash;
    private ViewTreeObserver mDrawObserver;
    private ViewTreeObserver.OnPreDrawListener mPreDraw;
    private Runnable mLaunchBrowser;
    private Runnable mCompleteLaunch;

    @Override
    protected boolean shouldLaunchImmediately() {
        final Intent intent = getIntent();
        mHeld = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && isTaskRoot()
                && Intent.ACTION_MAIN.equals(intent.getAction()) && intent.getData() == null
                && intent.getExtras() == null;
        return !mHeld;
    }

    /**
     * "Open with BetterReads" (docs/ANDROID.md): a file manager, Files or the download notification
     * hands an EPUB over as a VIEW of its content:// URI. The site takes files in only through its
     * share target (public/sw-share.js, /share), so the view becomes the share intent this library
     * already handles: same trust check and URI grant to Chrome, same "Add 1 ebook?" tap in the app.
     */
    private static boolean isEbookView(Intent intent) {
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || intent.getData() == null) return false;
        if (!"content".equals(intent.getData().getScheme())) return false;
        String type = intent.getType();
        return type == null || "application/epub+zip".equals(type);
    }

    private Intent asShare(Intent view) {
        Intent share = new Intent(Intent.ACTION_SEND);
        // Explicit: the library restarts a launcher into its own task (restartInNewTask) by starting this
        // intent again; implicit, that would open Android's share chooser instead of the app itself.
        share.setClass(this, LauncherActivity.class);
        share.setType("application/epub+zip");
        share.putExtra(Intent.EXTRA_STREAM, view.getData());
        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return share;
    }

    @Override
    protected void onCreate(Bundle state) {
        mCreatedAt = SystemClock.uptimeMillis();
        // Before super: the library's LauncherActivity reads getIntent() once in its onCreate.
        Intent intent = getIntent();
        if (isEbookView(intent)) setIntent(asShare(intent));
        super.onCreate(state);
        if (!mHeld || isFinishing()) return;

        event("prepare");
        getSplashScreen().setOnExitAnimationListener(this::onSystemSplashReady);
        mAvdEndAt = mCreatedAt + MAX_AVD_MS;
        mHandler.postAtTime(mEndAvd, mAvdEndAt);
        scheduleEarlyDispatch();
        // Synchronously installs the helper's local splash before binding/transferring. The
        // delegated strategy holds its onReady callback until the visual handover is ready.
        launchTwa();
        awaitLocalDraw();
    }

    @Override
    protected TwaLauncher createTwaLauncher() {
        if (!mHeld) return super.createTwaLauncher();
        LauncherActivityMetadata metadata = getMetadata();
        return new TwaLauncher(this, metadata.launchingBrowser, SessionStore.makeSessionId(getTaskId()),
                new SharedPreferencesTokenStore(this), metadata.launchingBrowserToken) {
            @Override
            public void launch(TrustedWebActivityIntentBuilder builder, CustomTabsCallback callback,
                    SplashScreenStrategy splash, Runnable completion, FallbackStrategy fallback) {
                // Leave fallback and no-splash cases alone. In particular don't intercept finish()
                // globally: ABH also calls it on restart, duplicate launch, or dialog dismissal.
                if (splash == null) {
                    super.launch(builder, callback, null, completion, fallback);
                    return;
                }
                super.launch(builder, callback, new SplashScreenStrategy() {
                    @Override
                    public void onTwaLaunchInitiated(String provider, TrustedWebActivityIntentBuilder twa) {
                        splash.onTwaLaunchInitiated(provider, twa);
                    }

                    @Override
                    public void configureTwaBuilder(TrustedWebActivityIntentBuilder twa,
                            CustomTabsSession session, Runnable ready) {
                        event("session-ready");
                        splash.configureTwaBuilder(twa, session, () -> {
                            event("transfer-returned");
                            mLaunchBrowser = ready;
                            // Run after ABH's synchronous overridePendingTransition returns. Our
                            // no-animation flag is applied to the actual launch, success or failure.
                            mHandler.post(LauncherActivity.this::advanceHandover);
                        });
                    }
                }, () -> {
                    if (mDispatchingTwa) {
                        mDispatchingTwa = false;
                        event("browser-start-returned");
                        mCompleteLaunch = completion;
                        mHandler.postDelayed(mFinishFailsafe, FINISH_FAILSAFE_MS);
                        if (mFinishRequested) tryFinish(false);
                    } else {
                        completion.run();
                    }
                }, fallback == null ? null : (context, twa, provider, done) -> {
                    mDispatchingTwa = false;
                    fallback.launch(context, twa, provider, done);
                });
            }

            @Override
            protected TrustedWebActivityIntent onPrepareIntent(TrustedWebActivityIntent intent) {
                Intent browserIntent = intent.getIntent();
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0, getColor(R.color.night));
                }
                mDispatchingTwa = true;
                event("dispatch splashParams=" + browserIntent.hasExtra(
                        TrustedWebActivityIntentBuilder.EXTRA_SPLASH_SCREEN_PARAMS));
                return intent;
            }
        };
    }

    private void onSystemSplashReady(SplashScreenView splash) {
        if (isFinishing() || mAvdDone) {
            splash.remove();
            tryFinish(false);
            return;
        }
        mSystemSplash = splash;
        Instant start = splash.getIconAnimationStart();
        Duration length = splash.getIconAnimationDuration();
        long remaining = start == null || length == null ? 0
                : Math.max(0, Duration.between(Instant.now(), start.plus(length)).toMillis());
        event("system-exit remaining=" + remaining);
        mHandler.removeCallbacks(mEndAvd);
        mAvdEndAt = Math.min(mCreatedAt + MAX_AVD_MS, SystemClock.uptimeMillis() + remaining);
        mHandler.postAtTime(mEndAvd, mAvdEndAt);
        scheduleEarlyDispatch();
    }

    private void endAvd() {
        event("avd-done");
        mAvdDone = true;
        advanceHandover();
        tryFinish(false);
    }

    private void awaitLocalDraw() {
        final View decor = getWindow().getDecorView();
        mDrawObserver = decor.getViewTreeObserver();
        mPreDraw = () -> {
            removePreDraw();
            if (decor.isHardwareAccelerated()) {
                // A pre-draw alone doesn't tell us a buffer has been submitted.
                decor.getViewTreeObserver().registerFrameCommitCallback(() -> localDrawReady("commit"));
            } else {
                mHandler.post(() -> localDrawReady("predraw"));
            }
            return true;
        };
        mDrawObserver.addOnPreDrawListener(mPreDraw);
        decor.postInvalidateOnAnimation();
        mHandler.postDelayed(mLocalDrawTimeout, MAX_LOCAL_DRAW_MS);
    }

    private void localDrawReady(String reason) {
        if (mLocalDrawn || isDestroyed()) return;
        removePreDraw();
        mHandler.removeCallbacks(mLocalDrawTimeout);
        mLocalDrawn = true;
        event("local-draw " + reason);
        advanceHandover();
    }

    private void advanceHandover() {
        if (!mLocalDrawn || isFinishing() || isDestroyed()) return;
        if (mAvdDone) startSystemSplashFade();
        if (mBrowserDispatched || !mResumed || mLaunchBrowser == null) return;
        final long now = SystemClock.uptimeMillis();
        final boolean early = now >= mAvdEndAt - EARLY_DISPATCH_MS;
        if (!mAvdDone && !early) return;
        final Runnable launch = mLaunchBrowser;
        mLaunchBrowser = null;
        mBrowserDispatched = true;
        if (!mAvdDone) {
            event("dispatch-early remaining=" + Math.max(0, mAvdEndAt - now));
        }
        launch.run();
    }

    private void scheduleEarlyDispatch() {
        mHandler.removeCallbacks(mEarlyDispatch);
        if (!mHeld || mAvdDone || mBrowserDispatched) return;
        mHandler.postAtTime(mEarlyDispatch, mAvdEndAt - EARLY_DISPATCH_MS);
    }

    private void startSystemSplashFade() {
        SplashScreenView splash = mSystemSplash;
        if (splash != null && !mSystemFadeStarted) {
            mSystemFadeStarted = true;
            flattenSplashIcon(splash);
            splash.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            splash.animate().alpha(0f).setDuration(SPLASH_FADE_MS).withEndAction(this::removeSystemSplash).start();
        }
    }

    private boolean mSystemFadeStarted;

    private void flattenSplashIcon(SplashScreenView splash) {
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        ImageView flat = new ImageView(this);
        flat.setBackgroundColor(getColor(R.color.night));
        flat.setScaleType(ImageView.ScaleType.CENTER);
        flat.setImageResource(R.drawable.splash);
        View icon = splash.getIconView();
        if (icon == null || !(icon.getParent() instanceof ViewGroup)) {
            splash.addView(flat, params);
            return;
        }
        ViewGroup parent = (ViewGroup) icon.getParent();
        int index = parent.indexOfChild(icon);
        parent.removeView(icon);
        parent.addView(flat, Math.min(index, parent.getChildCount()), params);
    }

    private void removePreDraw() {
        if (mDrawObserver != null && mDrawObserver.isAlive() && mPreDraw != null) {
            mDrawObserver.removeOnPreDrawListener(mPreDraw);
        }
        mDrawObserver = null;
        mPreDraw = null;
    }

    private void removeSystemSplash() {
        SplashScreenView splash = mSystemSplash;
        mSystemSplash = null;
        if (splash != null) {
            splash.animate().cancel();
            splash.remove();
            event("system-removed");
        }
        tryFinish(false);
    }

    @Override
    protected void onResume() {
        super.onResume();
        mResumed = true;
        if (mPausedAfterDispatch && mCompleteLaunch != null) {
            finishHandover("returned-before-stop");
        } else {
            advanceHandover();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        mResumed = false;
        mPausedAfterDispatch = mCompleteLaunch != null;
        if (mHeld) event("pause");
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (mHeld) event("stop");
        finishHandover("stop");
    }

    private void finishHandover(String reason) {
        finishHandover(reason, false);
    }

    private void finishHandover(String reason, boolean force) {
        if (!mHeld || isFinishing() || isDestroyed()) return;
        if (!mFinishRequested) {
            mFinishRequested = true;
            mFinishReason = reason;
            event("finish-requested " + reason);
        }
        if (mCompleteLaunch == null) return;
        tryFinish(force);
    }

    private void tryFinish(boolean force) {
        final Runnable completion = mCompleteLaunch;
        if (completion == null || !mFinishRequested || isFinishing() || isDestroyed()) return;
        // Never tear down the launcher window (and with it the system splash) while the system AVD
        // or its splash fade is still on screen. The opaque local window stays underneath Chrome
        // until both Chrome has covered it and the system splash has faded out/been removed.
        if (!force && (!mAvdDone || mSystemSplash != null)) {
            if (!mFinishHeldLogged) {
                mFinishHeldLogged = true;
                event("finish-held " + (!mAvdDone ? "avd" : "system-splash"));
            }
            return;
        }
        mCompleteLaunch = null;
        mFinishRequested = false;
        mHandler.removeCallbacks(mFinishFailsafe);
        event("finish " + mFinishReason);
        completion.run();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overridePendingTransition(0, 0);
        }
    }

    private void event(String message) {
        Log.i(TAG, "+" + (SystemClock.uptimeMillis() - mCreatedAt) + "ms " + message);
    }

    @Override
    protected void onDestroy() {
        mHandler.removeCallbacksAndMessages(null);
        removePreDraw();
        mCompleteLaunch = null;
        mFinishRequested = false;
        removeSystemSplash();
        mLaunchBrowser = null;
        super.onDestroy();
    }
}
