package com.max1340.fitnessapp;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.InputStream;
import java.util.Collections;

public class MainActivity extends Activity {
    private static final String HOST = "fitnessapp-8wn7.onrender.com";
    private static final String SITE = "https://" + HOST;
    private static final String SNAP = "com.max1340.fitnessapp.SNAP"; // long press on the icon: res/xml/shortcuts.xml
    private static final String START = "com.max1340.fitnessapp.START";
    private static final String WEIGHT = "com.max1340.fitnessapp.WEIGHT";
    private static final String FOOD = "com.max1340.fitnessapp.FOOD";
    private static final int GALLERY = 1, CAMERA = 2, SNAP_CAMERA = 3;

    private WebView webView;
    private HealthBridge health;
    private ValueCallback<Uri[]> fileCallback; // the page waits for this answer: without it the next tap is ignored
    private volatile boolean photoWaiting; // read on WebView's network thread

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);

        // Dark theme status bar and navigation bar matching dark theme (#0b0b0c)
        Window window = getWindow();
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(Color.parseColor("#0b0b0c"));
        window.setNavigationBarColor(Color.parseColor("#0b0b0c"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0b0b0c"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);

        // Enable cookies & third-party cookies (needed for Firebase auth persistence)
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cookieManager.setAcceptThirdPartyCookies(webView, true);
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return openOutside(request.getUrl());
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return servePhoto(request);
            }
        });
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                return servePhoto(request);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                answerFileChooser(null);
                fileCallback = callback;
                try {
                    if (params.isCaptureEnabled()) openCamera(CAMERA);
                    else startActivityForResult(params.createIntent(), GALLERY);
                    return true;
                } catch (ActivityNotFoundException | SecurityException e) {
                    fileCallback = null; // false cancels the choice, and the page explains what happened
                    return false;
                }
            }
        });

        webView.addJavascriptInterface(new FileBridge(this), FileBridge.NAME);
        webView.addJavascriptInterface(new RestBridge(this), RestBridge.NAME);
        health = new HealthBridge(this, webView, HOST);
        webView.addJavascriptInterface(health, HealthBridge.NAME);
        setContentView(webView);

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            String action = action(getIntent());
            webView.loadUrl(SITE + page(action)); // after SNAP the page stays here if the person cancels the camera
            if (SNAP.equals(action)) snap();
        }
    }

    /** Reopening the app from the list of recent apps repeats the old intent: the quick action is not wanted then. */
    private static String action(Intent intent) {
        boolean repeated = (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        return repeated || intent.getAction() == null ? Intent.ACTION_MAIN : intent.getAction();
    }

    /** Only these pages: any app on the phone can start this activity. */
    private static String page(String action) {
        switch (action) {
            case SNAP:
            case FOOD: return "/food.html";
            case START: return "/#/start";
            case WEIGHT: return "/#/weight";
            case Intent.ACTION_VIEW_PERMISSION_USAGE: return "/#/settings"; // "why does the app need this" in Health Connect
            default: return "";
        }
    }

    private void snap() {
        try {
            openCamera(SNAP_CAMERA);
        } catch (ActivityNotFoundException | SecurityException e) {
            webView.loadUrl(SITE + "/food.html");
        }
    }

    /** The food page asks for the photo at this address of the site: only the site's own pages can read it. */
    private void showPhoto() {
        photoWaiting = true;
        webView.loadUrl(SITE + "/food.html?photo");
    }

    private WebResourceResponse servePhoto(WebResourceRequest request) {
        Uri url = request.getUrl();
        if (!HOST.equals(url.getHost()) || !"/native-photo.jpg".equals(url.getPath())) return null;
        InputStream photo = null;
        if (photoWaiting) {
            try {
                photo = new FileInputStream(PhotoProvider.file(this));
            } catch (FileNotFoundException e) { /* answered with 404 below */ }
        }
        photoWaiting = false;
        boolean found = photo != null;
        return new WebResourceResponse("image/jpeg", null, found ? 200 : 404, found ? "OK" : "Not Found",
                Collections.singletonMap("Cache-Control", "no-store"), found ? photo : new ByteArrayInputStream(new byte[0]));
    }

    /** The app itself stays here. Other sites go to the browser: Google refuses to sign in inside a WebView. */
    private boolean openOutside(Uri url) {
        if (HOST.equals(url.getHost())) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url));
            return true;
        } catch (ActivityNotFoundException e) {
            return false;
        }
    }

    private void openCamera(int requestCode) {
        PhotoProvider.file(this).delete(); // an empty result must not return the previous photo
        startActivityForResult(new Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                .putExtra(MediaStore.EXTRA_OUTPUT, PhotoProvider.PHOTO)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION), requestCode);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == GALLERY) {
            answerFileChooser(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
        } else {
            boolean taken = resultCode == RESULT_OK && PhotoProvider.file(this).length() > 0;
            // No page to answer: the photo came from the icon, or Android closed the app while the camera was open.
            if (taken && fileCallback == null) showPhoto();
            else answerFileChooser(taken ? new Uri[]{PhotoProvider.PHOTO} : null);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == HealthBridge.PERMISSION) health.answered();
    }

    private void answerFileChooser(Uri[] files) {
        if (fileCallback == null) return;
        ValueCallback<Uri[]> callback = fileCallback;
        fileCallback = null;
        callback.onReceiveValue(files);
    }

    @Override
    protected void onStart() {
        super.onStart();
        RestAlarm.appVisible = true; // from here on the page itself announces the end of a rest
        RestAlarm.dismiss(this);
    }

    @Override
    protected void onStop() {
        RestAlarm.appVisible = false;
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        health.close();
        super.onDestroy();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
