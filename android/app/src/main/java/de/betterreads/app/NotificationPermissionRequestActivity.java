package de.betterreads.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.os.Messenger;
import android.os.RemoteException;
import android.util.Log;

import androidx.core.app.ActivityCompat;

import com.google.androidbrowserhelper.trusted.NotificationUtils;

import java.io.File;
import java.io.IOException;

/**
 * Chrome's delegated notification permission prompt: asks Android's runtime POST_NOTIFICATIONS
 * permission and answers Chrome with ALLOW, BLOCK or ASK over the Messenger Chrome attached.
 *
 * Port of android-browser-helper PR #647 (merged after the released 2.8.0, docs/ANDROID.md):
 * - report ASK while Android would still show the dialog (after one denial,
 *   shouldShowRequestPermissionRationale is true), so Chrome keeps forwarding later requests
 *   instead of caching BLOCK forever after the first denial;
 * - report BLOCK once Android will no longer show it (a lasting denial, below Android 13, or a
 *   target below 33);
 * - keep the "lasting denial" marker in noBackupFilesDir(), not in Auto Backup SharedPreferences,
 *   so a backup restore cannot bring back a stale block while Android's permission is reset.
 */
public class NotificationPermissionRequestActivity extends Activity {
    private static final String TAG = "Notifications";
    static final String KEY_PERMISSION_STATUS = "permissionStatus";
    private static final String PERMISSION_POST_NOTIFICATIONS = "android.permission.POST_NOTIFICATIONS";
    private static final int VERSION_T = 33;
    private static final String EXTRA_NOTIFICATION_CHANNEL_NAME = "notificationChannelName";
    private static final String EXTRA_MESSENGER = "messenger";
    private static final String NOTIFICATION_PERMISSION_DENIED_FILE =
            "com.google.androidbrowserhelper.NOTIFICATION_PERMISSION_DENIED";

    // Same values as com.google.androidbrowserhelper.trusted.PermissionStatus.
    static final int PERMISSION_ALLOW = 0;
    static final int PERMISSION_BLOCK = 1;
    static final int PERMISSION_ASK = 2;

    private String mChannelName;
    private Messenger mMessenger;

    /** PendingIntent for Chrome to start this activity; mutable so Chrome can attach its Messenger. */
    public static PendingIntent createPermissionRequestPendingIntent(Context context, String channelName) {
        Intent intent = new Intent(context.getApplicationContext(), NotificationPermissionRequestActivity.class);
        intent.putExtra(EXTRA_NOTIFICATION_CHANNEL_NAME, channelName);
        int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
        return PendingIntent.getActivity(context.getApplicationContext(), 0, intent, flags);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        mChannelName = getIntent().getStringExtra(EXTRA_NOTIFICATION_CHANNEL_NAME);
        mMessenger = (Messenger) getIntent().getParcelableExtra(EXTRA_MESSENGER);
        if (mChannelName == null || mMessenger == null) {
            Log.w(TAG, "Finishing because no channel name or messenger for returning the result was provided.");
            finish();
            return;
        }

        // A recreated activity still receives the result of the request its predecessor made.
        if (savedInstanceState != null) return;

        // When running on T or greater, with the app targeting less than T, creating a channel
        // for the first time triggers the permission dialog.
        if (Build.VERSION.SDK_INT >= VERSION_T
                && getApplicationContext().getApplicationInfo().targetSdkVersion < VERSION_T) {
            NotificationUtils.createNotificationChannel(this, mChannelName);
        }

        ActivityCompat.requestPermissions(this, new String[] {PERMISSION_POST_NOTIFICATIONS}, 0);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        boolean enabled = false;
        for (int i = 0; i < permissions.length; i++) {
            if (!permissions[i].equals(PERMISSION_POST_NOTIFICATIONS)) continue;

            enabled = grantResults[i] == PackageManager.PERMISSION_GRANTED;
            break;
        }
        if (!enabled) {
            enabled = NotificationUtils.areNotificationsEnabled(this, mChannelName);
        }

        int status = getPermissionStatus(enabled, permissions.length == 0);
        setNotificationPermissionDenied(this, status == PERMISSION_BLOCK);
        sendPermissionMessage(mMessenger, status);
        finish();
    }

    /**
     * Chrome stores the status it receives and only forwards later requests while it is ALLOW or
     * ASK (BLOCK stops them), so a denial Android would still ask about again must stay ASK.
     */
    private int getPermissionStatus(boolean enabled, boolean interrupted) {
        if (enabled) return PERMISSION_ALLOW;
        // Below T, or targeting below it, no runtime dialog follows that a later request could
        // bring back.
        if (Build.VERSION.SDK_INT < VERSION_T
                || getApplicationInfo().targetSdkVersion < VERSION_T) {
            return PERMISSION_BLOCK;
        }
        if (interrupted) return PERMISSION_ASK;
        // Android suggests a rationale only between the first and the second denial. Without one
        // the dialog will not show again, or never showed because of an earlier denial or a
        // missing manifest entry, so reporting ASK would loop without a dialog.
        return ActivityCompat.shouldShowRequestPermissionRationale(
                        this, PERMISSION_POST_NOTIFICATIONS)
                ? PERMISSION_ASK : PERMISSION_BLOCK;
    }

    private static void sendPermissionMessage(Messenger messenger, int status) {
        Bundle data = new Bundle();
        data.putInt(KEY_PERMISSION_STATUS, status);
        Message message = Message.obtain();
        message.setData(data);
        try {
            messenger.send(message);
        } catch (RemoteException e) {
            e.printStackTrace();
        }
    }

    /** Whether the user denied the permission in a way that keeps Android from asking again. */
    static boolean isNotificationPermissionDenied(Context context) {
        File file = getNotificationPermissionDeniedFile(context);
        return file != null && file.exists();
    }

    /** Records the lasting denial (or clears it once notifications are enabled). */
    static void setNotificationPermissionDenied(Context context, boolean denied) {
        File file = getNotificationPermissionDeniedFile(context);
        if (file == null) return;
        try {
            if (denied) {
                file.createNewFile();
            } else if (file.exists() && !file.delete()) {
                Log.w(TAG, "Could not clear the notification permission denial.");
            }
        } catch (IOException e) {
            Log.w(TAG, "Could not record the notification permission denial.", e);
        }
    }

    // Android resets the permission on reinstall but restores backed up files, so the marker
    // lives where backups never reach (same path as android-browser-helper PR #647).
    private static File getNotificationPermissionDeniedFile(Context context) {
        File dir = context.getApplicationContext().getNoBackupFilesDir();
        if (dir == null) return null;
        return new File(dir, NOTIFICATION_PERMISSION_DENIED_FILE);
    }
}
