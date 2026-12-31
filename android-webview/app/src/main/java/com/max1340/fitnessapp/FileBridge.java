package com.max1340.fitnessapp;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;

/**
 * What a page cannot do inside a WebView: save a file on the phone and open the share menu. The page's side is
 * js/files.js, it sees this object as window.FitnessFiles. Files arrive as JSON: [{name, type, data: base64}].
 * Both methods answer honestly: true only when the file is written or the menu is open.
 */
final class FileBridge {
    static final String NAME = "FitnessFiles";
    private static final long DAY = 24 * 60 * 60 * 1000L;

    private final Activity activity;

    FileBridge(Activity activity) {
        this.activity = activity;
    }

    /** Pictures go to the gallery, the rest to Downloads. Before Android 10 this needs a permission: the page shares instead. */
    @JavascriptInterface
    public boolean save(String files) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false;
        try {
            JSONArray list = new JSONArray(files);
            for (int i = 0; i < list.length(); i++) store(list.getJSONObject(i));
            return list.length() > 0;
        } catch (IOException | JSONException | RuntimeException e) {
            Log.w(NAME, "save", e);
            return false;
        }
    }

    private void store(JSONObject file) throws IOException, JSONException {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        boolean picture = file.getString("type").startsWith("image/");
        byte[] data = Base64.decode(file.getString("data"), Base64.DEFAULT);
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name(file));
        values.put(MediaStore.MediaColumns.MIME_TYPE, file.getString("type"));
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, picture
                ? Environment.DIRECTORY_PICTURES + "/" + activity.getString(R.string.app_name)
                : Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1); // hidden from other apps until it is complete

        ContentResolver resolver = activity.getContentResolver();
        Uri uri = resolver.insert(picture ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                : MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("No place for the file");
        try {
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) throw new IOException("Cannot write the file");
                out.write(data);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, values, null, null);
        } catch (IOException | RuntimeException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
    }

    @JavascriptInterface
    public boolean share(String files, String title) {
        try {
            JSONArray list = new JSONArray(files);
            if (list.length() == 0) return false;
            File folder = PhotoProvider.shareFolder(activity);
            removeOld(folder);
            ArrayList<Uri> uris = new ArrayList<>();
            for (int i = 0; i < list.length(); i++) {
                JSONObject file = list.getJSONObject(i);
                File copy = new File(folder, name(file));
                copy.delete(); // an app still reading the previous copy keeps it whole
                try (OutputStream out = new FileOutputStream(copy)) {
                    out.write(Base64.decode(file.getString("data"), Base64.DEFAULT));
                }
                uris.add(PhotoProvider.shareUri(copy));
            }

            Intent send = new Intent(uris.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND)
                    .setType(list.getJSONObject(0).getString("type"))
                    .putExtra(Intent.EXTRA_SUBJECT, title)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (uris.size() > 1) send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            else send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            // Access to the files is granted through ClipData, and the menu takes the preview from it.
            ClipData clip = ClipData.newUri(activity.getContentResolver(), title, uris.get(0));
            for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
            send.setClipData(clip);
            activity.startActivity(Intent.createChooser(send, null));
            return true;
        } catch (IOException | JSONException | RuntimeException e) {
            Log.w(NAME, "share", e);
            return false;
        }
    }

    /** The chosen app may read the file long after the menu closes, so copies live for a day. */
    private static void removeOld(File folder) throws IOException {
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("Cannot create " + folder);
        File[] copies = folder.listFiles();
        if (copies == null) return;
        for (File copy : copies) if (System.currentTimeMillis() - copy.lastModified() > DAY) copy.delete();
    }

    private static String name(JSONObject file) throws JSONException {
        return file.getString("name").replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
    }
}
