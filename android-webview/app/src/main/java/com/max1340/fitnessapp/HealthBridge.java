package com.max1340.fitnessapp;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The page (js/watch.js) sees this object as window.FitnessHealth. It only reads: the watch writes to its own app, that
 * app to Health Connect. Answers come as a "fitness-health" event, and only to the site's own page, not to frames.
 */
final class HealthBridge {
    static final String NAME = "FitnessHealth";
    static final int PERMISSION = 5;
    private static final String[] PERMISSIONS = {
            "android.permission.health.READ_EXERCISE",
            "android.permission.health.READ_HEART_RATE",
            "android.permission.health.READ_ACTIVE_CALORIES_BURNED",
            "android.permission.health.READ_TOTAL_CALORIES_BURNED"
    };
    private static final long LONGEST = 24 * 60 * 60 * 1000L;

    private final Activity activity;
    private final WebView webView;
    private final String host;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private long askedAt;

    HealthBridge(Activity activity, WebView webView, String host) {
        this.activity = activity;
        this.webView = webView;
        this.host = host;
    }

    /** Health Connect is a part of Android since version 14. */
    @JavascriptInterface
    public boolean available() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && HealthReader.exists(activity);
    }

    /** Whether at least something may be read: the person can allow only a part. */
    @JavascriptInterface
    public boolean granted() {
        if (!available()) return false;
        for (String permission : PERMISSIONS)
            if (activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) return true;
        return false;
    }

    /** The answer is an event with "granted". */
    @JavascriptInterface
    public void ask() {
        if (!available()) return;
        activity.runOnUiThread(() -> {
            askedAt = SystemClock.elapsedRealtime();
            activity.requestPermissions(PERMISSIONS, PERMISSION);
        });
    }

    void answered() {
        boolean granted = granted();
        // After two refusals Android answers by itself, without a window: only its settings can help then.
        if (!granted && SystemClock.elapsedRealtime() - askedAt < 400) openSettings();
        try {
            tell(new JSONObject().put("granted", granted));
        } catch (JSONException e) { /* a boolean is always valid */ }
    }

    private void openSettings() {
        try {
            activity.startActivity(new Intent("android.health.connect.action.MANAGE_HEALTH_PERMISSIONS")
                    .putExtra(Intent.EXTRA_PACKAGE_NAME, activity.getPackageName()));
        } catch (ActivityNotFoundException | SecurityException e) { /* the page says where to look */ }
    }

    /** Everything recorded between these times. The answer carries the same id; ok is false if the reading failed. */
    @JavascriptInterface
    public void read(int id, double from, double to) {
        if (!available() || !(from < to) || to - from > LONGEST) return;
        worker.execute(() -> {
            JSONObject answer = new JSONObject();
            boolean ok = false;
            try {
                HealthReader.read(activity, (long) from, (long) to, answer);
                ok = RestAlarm.appVisible; // in the background Android silently hides the records of other apps
            } catch (Exception e) { /* ok stays false, and the page tries again later */ }
            try {
                tell(answer.put("id", id).put("ok", ok));
            } catch (JSONException e) { /* an int and a boolean are always valid */ }
        });
    }

    void close() {
        worker.shutdownNow();
    }

    private void tell(JSONObject detail) {
        activity.runOnUiThread(() -> {
            if (activity.isDestroyed()) return;
            String url = webView.getUrl();
            if (url == null || !host.equals(Uri.parse(url).getHost())) return;
            webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('fitness-health',{detail:" + detail + "}))", null);
        });
    }
}
