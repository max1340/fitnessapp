package com.max1340.fitnessapp;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

/** The rest timer of the page (js/timer.js) sees this object as window.FitnessRest. */
final class RestBridge {
    static final String NAME = "FitnessRest";
    static final int PERMISSION = 4;
    private static final long LONGEST = 3 * 60 * 60 * 1000L;
    private static final String ASKED = "notifications-asked";

    private final Activity activity;

    RestBridge(Activity activity) {
        this.activity = activity;
    }

    /** at is Date.now() of the end. A new call replaces the previous alarm. */
    @JavascriptInterface
    public void schedule(double at, String title, String body, boolean sound, boolean vibration) {
        long left = (long) at - System.currentTimeMillis();
        if (left <= 0 || left > LONGEST) return;
        RestAlarm.schedule(activity.getApplicationContext(), (long) at, title, body, sound, vibration);
        // Asked at the first rest, when it is clear what for. The alarm is set anyway and checks the answer itself.
        if (!enabled() && !asked().getBoolean(ASKED, false)) request();
    }

    /** Also removes the notification that is already shown. */
    @JavascriptInterface
    public void cancel() {
        RestAlarm.cancel(activity.getApplicationContext());
    }

    /** Whether a notification will appear at all. */
    @JavascriptInterface
    public boolean enabled() {
        return activity.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    /** Whether the rest that ended at this time has already been announced, so the page does not beep again. */
    @JavascriptInterface
    public boolean signalled(double at) {
        return RestAlarm.signalledAt == (long) at;
    }

    /** The switch in the settings is turned on: ask again, or open the system settings if Android asks no more. */
    @JavascriptInterface
    public void ask() {
        if (enabled()) return;
        activity.runOnUiThread(() -> {
            boolean canAsk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && (!asked().getBoolean(ASKED, false)
                    || activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS));
            if (canAsk) request();
            else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                activity.startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName()));
        });
    }

    private void request() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        asked().edit().putBoolean(ASKED, true).apply();
        activity.runOnUiThread(() ->
                activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PERMISSION));
    }

    private SharedPreferences asked() {
        return activity.getSharedPreferences("rest", Context.MODE_PRIVATE);
    }
}
