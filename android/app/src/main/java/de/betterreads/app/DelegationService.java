package de.betterreads.app;

import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;

import androidx.browser.trusted.TrustedWebActivityCallbackRemote;

import com.google.androidbrowserhelper.trusted.NotificationUtils;

/**
 * DelegationService from androidbrowserhelper 2.8.0, with the notification permission status
 * commands handled here instead of by the library's NotificationDelegationExtraCommandHandler.
 *
 * 2.8.0 has two bugs fixed upstream in android-browser-helper PR #647 (merged after 2.8.0 was
 * released, docs/ANDROID.md): checkNotificationPermission reports BLOCK as soon as the backed up
 * HAS_REQUESTED_NOTIFICATION_PERMISSION flag is set, and the library's request activity reports
 * BLOCK right after the first denial. Chrome then stops forwarding Notification.requestPermission()
 * even though Android would still show the dialog, and a restored flag blocks a fresh install.
 * Our NotificationPermissionRequestActivity and the status rules below follow the upstream fix
 * (ASK while Android can still ask, BLOCK only once it cannot; marker in noBackupFilesDir).
 */
public class DelegationService extends com.google.androidbrowserhelper.trusted.DelegationService {
    private static final String COMMAND_CHECK_NOTIFICATION_PERMISSION = "checkNotificationPermission";
    private static final String COMMAND_GET_NOTIFICATION_PERMISSION_REQUEST_PENDING_INTENT =
            "getNotificationPermissionRequestPendingIntent";
    private static final String KEY_NOTIFICATION_CHANNEL_NAME = "notificationChannelName";
    private static final String KEY_NOTIFICATION_PERMISSION_REQUEST_PENDING_INTENT =
            "notificationPermissionRequestPendingIntent";
    private static final String EXTRA_COMMAND_SUCCESS = "success";

    @Override
    public Bundle onExtraCommand(String commandName, Bundle args, TrustedWebActivityCallbackRemote callback) {
        if (COMMAND_CHECK_NOTIFICATION_PERMISSION.equals(commandName)) {
            return checkNotificationPermission(args);
        }
        if (COMMAND_GET_NOTIFICATION_PERMISSION_REQUEST_PENDING_INTENT.equals(commandName)) {
            return getNotificationPermissionRequestPendingIntent(args);
        }
        return super.onExtraCommand(commandName, args, callback);
    }

    private Bundle checkNotificationPermission(Bundle args) {
        Bundle result = new Bundle();
        result.putBoolean(EXTRA_COMMAND_SUCCESS, false);
        String channelName = args == null ? null : args.getString(KEY_NOTIFICATION_CHANNEL_NAME);
        if (TextUtils.isEmpty(channelName)) return result;

        boolean enabled = NotificationUtils.areNotificationsEnabled(this, channelName);
        // An enabled permission can be revoked again, which must not bring back an old denial.
        if (enabled) NotificationPermissionRequestActivity.setNotificationPermissionDenied(this, false);
        int status;
        if (enabled) {
            status = NotificationPermissionRequestActivity.PERMISSION_ALLOW;
        } else if (Build.VERSION.SDK_INT < 33
                || NotificationPermissionRequestActivity.isNotificationPermissionDenied(this)) {
            status = NotificationPermissionRequestActivity.PERMISSION_BLOCK;
        } else {
            status = NotificationPermissionRequestActivity.PERMISSION_ASK;
        }
        result.putInt(NotificationPermissionRequestActivity.KEY_PERMISSION_STATUS, status);
        result.putBoolean(EXTRA_COMMAND_SUCCESS, true);
        return result;
    }

    private Bundle getNotificationPermissionRequestPendingIntent(Bundle args) {
        Bundle result = new Bundle();
        result.putBoolean(EXTRA_COMMAND_SUCCESS, false);
        String channelName = args == null ? null : args.getString(KEY_NOTIFICATION_CHANNEL_NAME);
        if (TextUtils.isEmpty(channelName)) return result;

        result.putParcelable(KEY_NOTIFICATION_PERMISSION_REQUEST_PENDING_INTENT,
                NotificationPermissionRequestActivity.createPermissionRequestPendingIntent(this, channelName));
        result.putBoolean(EXTRA_COMMAND_SUCCESS, true);
        return result;
    }
}
