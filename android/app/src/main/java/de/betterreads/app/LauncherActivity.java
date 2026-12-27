package de.betterreads.app;

import android.content.Intent;
import android.content.ComponentName;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewTreeObserver;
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
 * so the handover is invisible instead of showing a blank frame.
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
    private boolean mHeld;
    private boolean mLaunched;
    private boolean mContentDrawn;
    private boolean mSplashCleared;
    private boolean mSplashRemoved;
    private SplashScreenView mSplashView;
    private ViewTreeObserver mPreDrawObserver;
    private ViewTreeObserver.OnPreDrawListener mPreDrawListener;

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
        view.animate().alpha(0f).setDuration(SPLASH_FADE_MS).withEndAction(mRemoveSplash).start();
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

    @Override
    protected void onDestroy() {
        mHandler.removeCallbacksAndMessages(null);
        removeSplashView();
        super.onDestroy();
    }
}
