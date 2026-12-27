package de.betterreads.app;

import android.content.Intent;
import android.content.ComponentName;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.window.SplashScreenView;

import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsServiceConnection;

import com.google.androidbrowserhelper.trusted.TwaProviderPicker;

import java.time.Duration;
import java.time.Instant;

/**
 * Launches the app's Trusted Web Activity (docs/ANDROID.md). Written by android/scripts/patch-project.mjs
 * over Bubblewrap's, which only passes the launch URL through.
 *
 * Android 12+ draws the splash (res/drawable/splash_icon.xml, a 1000 ms animation of the mark) when this
 * activity starts, and takes it down as soon as this activity has drawn its first frame, about 250 ms
 * later; Chrome's window then covers the rest. So that the animation is seen to its end, a start from
 * the launcher icon waits for it: the splash is kept up until the animation has played (the exit
 * listener below), warming Chrome up meanwhile, and only then is the Trusted Web Activity started.
 * The system splash stays up until the launcher's own splash view has drawn too, then fades into it,
 * so the handover is invisible instead of showing a blank frame. Before the fade its animated icon view
 * is replaced by a plain ImageView of the same splash bitmap, so one view hierarchy fades and the glow
 * does not double-composite.
 * With androidbrowserhelper 2.8.0 the finish is deferred until Chrome actually covers this activity
 * (onStop), so the local static splash stays underneath Chrome's splash until then and no home screen
 * shows through; the finish then uses no window animation.
 * A start with a link, a shortcut or a share (the intent carries data or extras) does not wait.
 */
public class LauncherActivity
        extends com.google.androidbrowserhelper.trusted.LauncherActivity {
    /** The longest the splash may hold the launch, whatever the system reports. */
    private static final long MAX_HOLD_MS = 1100;
    /** How long to wait for the launcher's own splash view to draw before removing the system one. */
    private static final long CONTENT_DRAW_TIMEOUT_MS = 250;
    /** Short cross-fade from the system splash to the launcher's own static splash view. */
    private static final long SPLASH_FADE_MS = 150;
    /** Upper bound on the deferred finish, in case Chrome never covers this activity. */
    private static final long DEFERRED_FINISH_TIMEOUT_MS = 3000;

    private final Handler mHandler = new Handler(Looper.getMainLooper());
    private final Runnable mRemoveSplash = new Runnable() {
        @Override
        public void run() {
            removeSplashView();
        }
    };
    private final Runnable mFadeSplash = new Runnable() {
        @Override
        public void run() {
            fadeSplashView();
        }
    };
    private final Runnable mRemoveSplashFailsafe = new Runnable() {
        @Override
        public void run() {
            removeSplashView();
        }
    };
    private final Runnable mDeferredFinishFailsafe = new Runnable() {
        @Override
        public void run() {
            if (mFinishDeferred && !isFinishing()) {
                mFinishDeferred = false;
                mAllowFinish = true;
                finish();
            }
        }
    };
    private boolean mHeld;
    private boolean mLaunched;
    private boolean mContentDrawn;
    private boolean mSplashCleared;
    private boolean mSplashRemoved;
    private SplashScreenView mSplashView;
    private ViewTreeObserver mPreDrawObserver;
    private ViewTreeObserver.OnPreDrawListener mPreDrawListener;
    private boolean mFinishDeferred;
    private boolean mAllowFinish;
    private boolean mChromeCovered;

    @Override
    protected boolean shouldLaunchImmediately() {
        mHeld = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && isPlainLauncherStart(getIntent());
        return !mHeld;
    }

    private static boolean isPlainLauncherStart(Intent intent) {
        return Intent.ACTION_MAIN.equals(intent.getAction()) && intent.getData() == null
                && intent.getExtras() == null;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (!mHeld || isFinishing()) return;

        warmUpBrowser();
        // If the system never shows a splash (or never calls back), start anyway.
        mHandler.postDelayed(this::launchOnce, MAX_HOLD_MS);
        getSplashScreen().setOnExitAnimationListener(this::holdSplashUntilAnimationEnds);
    }

    private void holdSplashUntilAnimationEnds(SplashScreenView view) {
        mSplashView = view;
        if (mSplashCleared) {
            // Released already (for example by MAX_HOLD); remove this view too.
            removeSplashView();
            return;
        }
        if (mLaunched) {
            // MAX_HOLD launched before the exit listener arrived; remove once content has drawn.
            if (mContentDrawn) mHandler.post(mFadeSplash);
            return;
        }
        long remaining = 0;
        Instant start = view.getIconAnimationStart();
        Duration length = view.getIconAnimationDuration();
        if (start != null && length != null) {
            remaining = Duration.between(Instant.now(), start.plus(length)).toMillis();
        }
        mHandler.postDelayed(this::launchOnce, Math.max(0, Math.min(remaining, MAX_HOLD_MS)));
    }

    private void launchOnce() {
        if (mLaunched) return;
        if (isFinishing() || isDestroyed()) {
            removeSplashView();
            return;
        }
        mLaunched = true;
        launchTwa();
        awaitContentDraw();
    }

    private void awaitContentDraw() {
        final View decor = getWindow().getDecorView();
        decor.postInvalidateOnAnimation();
        decor.invalidate();
        mPreDrawObserver = decor.getViewTreeObserver();
        mPreDrawListener = new ViewTreeObserver.OnPreDrawListener() {
            @Override
            public boolean onPreDraw() {
                mContentDrawn = true;
                removePreDrawListener();
                // Let this frame draw under the system splash, then fade the splash out.
                mHandler.post(mFadeSplash);
                return true;
            }
        };
        mPreDrawObserver.addOnPreDrawListener(mPreDrawListener);
        mHandler.postDelayed(mRemoveSplashFailsafe, CONTENT_DRAW_TIMEOUT_MS);
    }

    private void fadeSplashView() {
        final SplashScreenView view = mSplashView;
        if (view == null || mSplashCleared) {
            removeSplashView();
            return;
        }
        mSplashCleared = true;
        flattenSplashIcon(view);
        view.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        view.animate().alpha(0f).setDuration(SPLASH_FADE_MS).withEndAction(mRemoveSplash).start();
    }

    /**
     * Replaces the system splash's icon (the translucent SurfaceView hosting the animated vector on
     * Android 12+) with an ordinary ImageView drawing the same bitmap as the launcher's own splash view.
     * SplashScreenView.setAlpha() multiplies a SurfaceView's alpha separately, so cross-fading that
     * animated glow over the identical static glow double-composites it. One ordinary view hierarchy
     * (opaque night room + mark/glow) fades over the local bitmap exactly.
     */
    private void flattenSplashIcon(SplashScreenView view) {
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        ImageView flat = new ImageView(this);
        flat.setLayoutParams(params);
        flat.setBackgroundColor(getColor(R.color.night));
        flat.setScaleType(ImageView.ScaleType.CENTER);
        flat.setImageResource(R.drawable.splash);
        View oldIcon = view.getIconView();
        if (oldIcon == null) {
            view.addView(flat, params);
            return;
        }
        ViewGroup parent = (ViewGroup) oldIcon.getParent();
        if (parent == null) {
            view.addView(flat, params);
            return;
        }
        int index = parent.indexOfChild(oldIcon);
        parent.removeView(oldIcon);
        parent.addView(flat, Math.min(index, parent.getChildCount()), params);
    }

    private void removePreDrawListener() {
        if (mPreDrawListener != null && mPreDrawObserver != null && mPreDrawObserver.isAlive()) {
            mPreDrawObserver.removeOnPreDrawListener(mPreDrawListener);
        }
        mPreDrawListener = null;
        mPreDrawObserver = null;
    }

    private void removeSplashView() {
        mSplashCleared = true;
        mHandler.removeCallbacks(mRemoveSplash);
        mHandler.removeCallbacks(mFadeSplash);
        mHandler.removeCallbacks(mRemoveSplashFailsafe);
        removePreDrawListener();
        SplashScreenView view = mSplashView;
        mSplashView = null;
        if (view != null && !mSplashRemoved) {
            mSplashRemoved = true;
            view.remove();
        }
    }

    /** Starts Chrome's process and its Custom Tabs service while the splash plays. */
    private void warmUpBrowser() {
        String provider = TwaProviderPicker.pickProvider(getPackageManager()).provider;
        CustomTabsClient.bindCustomTabsService(getApplicationContext(), provider,
                new CustomTabsServiceConnection() {
                    @Override
                    public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
                        client.warmup(0);
                    }

                    @Override
                    public void onServiceDisconnected(ComponentName name) {}
                });
    }

    /**
     * On androidbrowserhelper 2.8.0 the base activity calls finish() as soon as Chrome reports the
     * browser launched, before Chrome's splash/window is on screen. Finishing then removes the local
     * splash window and exposes the home screen for a moment. Hold the finish until onStop() (Chrome
     * covers this activity), then finish with no window animation. A link/shortcut/share start does
     * not hold (mHeld is false), and a real back press finishes at once. If the activity restarts
     * (Chrome closed before covering it), the base activity's finish() from onRestart runs at once;
     * if Chrome never covers this activity at all, the deferred finish runs after a 3 s failsafe.
     */
    @Override
    public void finish() {
        if (mHeld && mLaunched && !mChromeCovered && !mAllowFinish && !isFinishing()) {
            if (!mFinishDeferred) {
                mFinishDeferred = true;
                mHandler.postDelayed(mDeferredFinishFailsafe, DEFERRED_FINISH_TIMEOUT_MS);
            }
            return;
        }
        super.finish();
        overridePendingTransition(0, 0);
    }

    @Override
    protected void onRestart() {
        // Returning from Chrome without onStop (Chrome closed before it covered us): the base
        // activity calls finish() from onRestart; let that finish instead of deferring again.
        mAllowFinish = true;
        super.onRestart();
        mAllowFinish = false;
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Chrome closed before it covered us (e.g. a quick back during its launch): we resume
        // without an onStop, so finish now instead of holding the splash for the failsafe delay.
        if (mFinishDeferred && !isFinishing()) {
            mFinishDeferred = false;
            mHandler.removeCallbacks(mDeferredFinishFailsafe);
            mAllowFinish = true;
            finish();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (mFinishDeferred && !isFinishing()) {
            mFinishDeferred = false;
            mHandler.removeCallbacks(mDeferredFinishFailsafe);
            mChromeCovered = true;
            super.finish();
            overridePendingTransition(0, 0);
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        mAllowFinish = true;
        super.onBackPressed();
    }
    @Override
    protected void onDestroy() {
        mHandler.removeCallbacksAndMessages(null);
        removeSplashView();
        super.onDestroy();
    }
}
