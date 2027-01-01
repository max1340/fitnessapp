package com.max1340.fitnessapp;

import android.annotation.TargetApi;
import android.content.Context;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.ReadRecordsRequestUsingFilters;
import android.health.connect.ReadRecordsResponse;
import android.health.connect.TimeInstantRangeFilter;
import android.health.connect.datatypes.ActiveCaloriesBurnedRecord;
import android.health.connect.datatypes.ExerciseSessionRecord;
import android.health.connect.datatypes.HeartRateRecord;
import android.health.connect.datatypes.IntervalRecord;
import android.health.connect.datatypes.Record;
import android.health.connect.datatypes.TotalCaloriesBurnedRecord;
import android.os.Build;
import android.os.OutcomeReceiver;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;

/** Records of Health Connect as JSON. A separate class, so that older Android versions never load it. */
@TargetApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
final class HealthReader {
    private static final long BEFORE = 3 * 60 * 60 * 1000L; // a record that began earlier can reach into the range
    private static final int PAGE = 5000;

    private HealthReader() { }

    static boolean exists(Context context) {
        return context.getSystemService(HealthConnectManager.class) != null;
    }

    /**
     * sessions, active and total: {app, from, to, kcal}; heart: {app, points: [time, beats, time, beats…]}.
     * Called on a worker thread: waits for the system.
     */
    static void read(Context context, long from, long to, JSONObject out) throws Exception {
        HealthConnectManager health = context.getSystemService(HealthConnectManager.class);
        JSONArray sessions = new JSONArray(), heart = new JSONArray(), active = new JSONArray(), total = new JSONArray();
        for (ExerciseSessionRecord r : all(health, ExerciseSessionRecord.class, from, to)) add(sessions, r, from, to, 0);
        for (ActiveCaloriesBurnedRecord r : all(health, ActiveCaloriesBurnedRecord.class, from, to)) add(active, r, from, to, r.getEnergy().getInCalories());
        for (TotalCaloriesBurnedRecord r : all(health, TotalCaloriesBurnedRecord.class, from, to)) add(total, r, from, to, r.getEnergy().getInCalories());
        for (HeartRateRecord r : all(health, HeartRateRecord.class, from, to)) {
            JSONArray points = new JSONArray();
            for (HeartRateRecord.HeartRateSample s : r.getSamples()) {
                long time = s.getTime().toEpochMilli();
                if (time >= from && time <= to) points.put(time).put(s.getBeatsPerMinute());
            }
            if (points.length() > 0) heart.put(new JSONObject().put("app", app(r)).put("points", points));
        }
        out.put("sessions", sessions).put("heart", heart).put("active", active).put("total", total);
    }

    /** The system measures energy in small calories. */
    private static void add(JSONArray list, IntervalRecord r, long from, long to, double calories) throws JSONException {
        long start = r.getStartTime().toEpochMilli(), end = r.getEndTime().toEpochMilli();
        if (end <= from || start >= to) return;
        list.put(new JSONObject().put("app", app(r)).put("from", start).put("to", end).put("kcal", calories / 1000));
    }

    private static String app(Record r) {
        String name = r.getMetadata().getDataOrigin().getPackageName();
        return name == null ? "" : name;
    }

    /** A kind of data the person did not allow is simply empty. */
    private static <T extends Record> List<T> all(HealthConnectManager health, Class<T> type, long from, long to) throws Exception {
        List<T> records = new ArrayList<>();
        long token = -1;
        do {
            ReadRecordsRequestUsingFilters.Builder<T> request = new ReadRecordsRequestUsingFilters.Builder<>(type)
                    .setTimeRangeFilter(new TimeInstantRangeFilter.Builder()
                            .setStartTime(Instant.ofEpochMilli(from - BEFORE)).setEndTime(Instant.ofEpochMilli(to)).build())
                    .setPageSize(PAGE);
            if (token == -1) request.setAscending(true);
            else request.setPageToken(token); // the token already holds the order
            CompletableFuture<ReadRecordsResponse<T>> answer = new CompletableFuture<>();
            try {
                health.readRecords(request.build(), Runnable::run, new OutcomeReceiver<ReadRecordsResponse<T>, HealthConnectException>() {
                    @Override
                    public void onResult(ReadRecordsResponse<T> response) {
                        answer.complete(response);
                    }

                    @Override
                    public void onError(HealthConnectException error) {
                        answer.completeExceptionally(error);
                    }
                });
                ReadRecordsResponse<T> page = answer.get(20, TimeUnit.SECONDS);
                records.addAll(page.getRecords());
                token = page.getNextPageToken();
            } catch (SecurityException e) {
                return records;
            } catch (ExecutionException e) {
                if (e.getCause() instanceof HealthConnectException
                        && ((HealthConnectException) e.getCause()).getErrorCode() == HealthConnectException.ERROR_SECURITY) return records;
                throw e;
            }
        } while (token != -1);
        return records;
    }
}
