package com.max1340.fitnessapp;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Hands files to other apps: the latest photo to the camera and back to the page, and copies from FileBridge
 * to the app chosen in the share menu. Not exported: another app gets access to a single address together
 * with the intent. Replaces androidx FileProvider.
 */
public class PhotoProvider extends ContentProvider {
    static final Uri PHOTO = Uri.parse("content://com.max1340.fitnessapp.photo/photo.jpg");

    static File file(Context context) {
        return new File(context.getCacheDir(), "photo.jpg");
    }

    static File shareFolder(Context context) {
        return new File(context.getCacheDir(), "share");
    }

    static Uri shareUri(File file) {
        return PHOTO.buildUpon().path("share").appendPath(file.getName()).build();
    }

    private File find(Uri uri) {
        if (PHOTO.equals(uri)) return file(getContext());
        String name = String.valueOf(uri.getLastPathSegment());
        File shared = new File(shareFolder(getContext()), name);
        return shareUri(shared).equals(uri) && !name.equals("..") ? shared : null; // only what lies in the folder
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = find(uri);
        if (file == null) throw new FileNotFoundException(String.valueOf(uri));
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.parseMode(PHOTO.equals(uri) ? mode : "r"));
    }

    @Override
    public String getType(Uri uri) {
        String name = String.valueOf(uri.getLastPathSegment());
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(name.lastIndexOf('.') + 1));
        return type != null ? type : "application/octet-stream";
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        String[] columns = projection != null ? projection
                : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        File file = find(uri);
        if (file == null) return cursor;
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : columns) {
            row.add(OpenableColumns.DISPLAY_NAME.equals(column) ? file.getName()
                    : OpenableColumns.SIZE.equals(column) ? file.length() : null);
        }
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] args) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        return 0;
    }
}
