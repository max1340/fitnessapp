package com.max1340.fitnessapp;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

/**
 * The end of a rest while the screen is locked or another app is open. A WebView has no notifications, and its
 * timers stop in the background, so the system alarm clock wakes this receiver. On the open screen the page
 * itself beeps (js/timer.js) and the receiver stays silent.
 */
public class RestAlarm extends BroadcastReceiver {
    private static final int ID = 1;
    private static final String AT = "at", TITLE = "title", BODY = "body", SOUND = "sound", VIBRATION = "vibration";
    private static final long[] PATTERN = {0, 250, 120, 250, 120, 400}; // the same as in js/timer.js
    private static final long LIFE = 10 * 60 * 1000L; // a signal nobody opened is not needed any more

    static volatile boolean appVisible; // set by MainActivity
    static volatile long signalledAt;   // the rest this receiver has already told about

    static void schedule(Context context, long at, String title, String body, boolean sound, boolean vibration) {
        Intent intent = new Intent(context, RestAlarm.class).putExtra(AT, at).putExtra(TITLE, title)
                .putExtra(BODY, body).putExtra(SOUND, sound).putExtra(VIBRATION, vibration);
        PendingIntent alarm = PendingIntent.getBroadcast(context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarms.canScheduleExactAlarms())
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm); // the person switched exact alarms off
        else alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm);
    }

    static void cancel(Context context) {
        PendingIntent alarm = PendingIntent.getBroadcast(context, 0, new Intent(context, RestAlarm.class),
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (alarm != null) context.getSystemService(AlarmManager.class).cancel(alarm);
        dismiss(context);
    }

    static void dismiss(Context context) {
        context.getSystemService(NotificationManager.class).cancel(ID);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (appVisible) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return;
        boolean sound = intent.getBooleanExtra(SOUND, true), vibration = intent.getBooleanExtra(VIBRATION, true);
        Uri beeps = Uri.parse("android.resource://" + context.getPackageName() + "/" + R.raw.rest_over);

        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(context, channel(context, manager, beeps, sound, vibration));
            builder.setTimeoutAfter(LIFE);
        } else {
            builder = new Notification.Builder(context).setPriority(Notification.PRIORITY_HIGH);
            if (sound) builder.setSound(beeps);
            if (vibration) builder.setVibrate(PATTERN);
        }
        Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        manager.notify(ID, builder
                .setSmallIcon(R.drawable.ic_rest)
                .setContentTitle(intent.getStringExtra(TITLE))
                .setContentText(intent.getStringExtra(BODY))
                .setCategory(Notification.CATEGORY_REMINDER)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(context, 0, open,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
                .build());
        signalledAt = intent.getLongExtra(AT, 0);
    }

    /** Sound and vibration belong to a channel and cannot change later, so each choice in the settings has its own. */
    private static String channel(Context context, NotificationManager manager, Uri beeps, boolean sound, boolean vibration) {
        String id = "rest" + (sound ? "-sound" : "") + (vibration ? "-vibration" : "");
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || manager.getNotificationChannel(id) != null) return id;
        int name = sound ? (vibration ? R.string.rest_over : R.string.rest_over_sound)
                : (vibration ? R.string.rest_over_vibration : R.string.rest_over_silent);
        NotificationChannel channel = new NotificationChannel(id, context.getString(name), NotificationManager.IMPORTANCE_HIGH);
        channel.setSound(sound ? beeps : null, sound ? new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build() : null);
        channel.enableVibration(vibration);
        if (vibration) channel.setVibrationPattern(PATTERN);
        channel.setShowBadge(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
        return id;
    }
}
