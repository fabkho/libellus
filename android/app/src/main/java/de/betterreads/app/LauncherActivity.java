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
 * Cold icon launch: prepare the local and browser splashes in parallel with the system AVD. Hold
 * only the browser Activity start, not its service bind and bitmap transfer. Keep the opaque local
 * window underneath Chrome while Chrome's translucent activity is coming up.
 */
public class LauncherActivity
        extends com.google.androidbrowserhelper.trusted.LauncherActivity {
    private static final String TAG = "BetterReadsSplash";
    private static final long MAX_AVD_MS = 1100;
    private static final long MAX_LOCAL_DRAW_MS = 250;
    private static final long SPLASH_FADE_MS = 150;
    private static final long FINISH_FAILSAFE_MS = 5000;

    private final Handler mHandler = new Handler(Looper.getMainLooper());
    private final Runnable mEndAvd = this::endAvd;
    private final Runnable mLocalDrawTimeout = () -> localDrawReady("timeout");
    private final Runnable mFinishFailsafe = () -> finishHandover("timeout");
    private long mCreatedAt;
    private boolean mHeld;
    private boolean mAvdDone;
    private boolean mLocalDrawn;
    private boolean mResumed;
    private boolean mPausedAfterDispatch;
    private boolean mDispatchingTwa;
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

    @Override
    protected void onCreate(Bundle state) {
        mCreatedAt = SystemClock.uptimeMillis();
        super.onCreate(state);
        if (!mHeld || isFinishing()) return;

        event("prepare");
        getSplashScreen().setOnExitAnimationListener(this::onSystemSplashReady);
        mHandler.postAtTime(mEndAvd, mCreatedAt + MAX_AVD_MS);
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
            return;
        }
        mSystemSplash = splash;
        Instant start = splash.getIconAnimationStart();
        Duration length = splash.getIconAnimationDuration();
        long remaining = start == null || length == null ? 0
                : Math.max(0, Duration.between(Instant.now(), start.plus(length)).toMillis());
        event("system-exit remaining=" + remaining);
        mHandler.removeCallbacks(mEndAvd);
        mHandler.postAtTime(mEndAvd,
                Math.min(mCreatedAt + MAX_AVD_MS, SystemClock.uptimeMillis() + remaining));
    }

    private void endAvd() {
        event("avd-done");
        mAvdDone = true;
        advanceHandover();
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
        if (!mAvdDone || !mLocalDrawn || isFinishing() || isDestroyed()) return;
        SplashScreenView splash = mSystemSplash;
        if (splash != null && !mSystemFadeStarted) {
            mSystemFadeStarted = true;
            flattenSplashIcon(splash);
            splash.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            splash.animate().alpha(0f).setDuration(SPLASH_FADE_MS).withEndAction(this::removeSystemSplash).start();
        }
        if (!mResumed || mLaunchBrowser == null) return;
        final Runnable launch = mLaunchBrowser;
        mLaunchBrowser = null;
        launch.run();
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
        final Runnable completion = mCompleteLaunch;
        mCompleteLaunch = null;
        mHandler.removeCallbacks(mFinishFailsafe);
        if (completion == null || isFinishing() || isDestroyed()) return;
        event("finish " + reason);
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
        removeSystemSplash();
        mLaunchBrowser = null;
        mCompleteLaunch = null;
        super.onDestroy();
    }
}
