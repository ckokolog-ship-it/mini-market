package com.ckokolog.minimarket;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;

import androidx.core.app.NotificationCompat;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Where the phone of the driver is, to the server of the shop (POST /api/driver/runs/{run}/position {lat, lon}, with
 * the token of its login), every 20 seconds or 30 metres: a foreground service of the type location (its notification
 * while it runs). It stops by itself when the run is no longer on the road (the server: 400), or the login is gone
 * (401), or stop() of DriverGpsPlugin.
 */
public class DriverGpsService extends Service implements LocationListener {
    static volatile long running;             // the run it sends for (0: none)
    private static final String CHANNEL = "driver-gps";
    private static final long EVERY_MS = 20000;
    private static final float EVERY_M = 30;
    private String server;
    private String token;
    private long run;
    private long last;
    private HandlerThread thread;
    private Handler net;
    private LocationManager lm;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {               // (started again by Android without its words: nothing to send to)
            stopSelf();
            return START_NOT_STICKY;
        }
        server = intent.getStringExtra("server");
        token = intent.getStringExtra("token");
        run = intent.getLongExtra("run", 0);
        Notification n = notification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(1, n);
        }
        if (thread == null) {
            thread = new HandlerThread("driver-gps");
            thread.start();
            net = new Handler(thread.getLooper());
        }
        lm = (LocationManager) getSystemService(LOCATION_SERVICE);
        try {
            lm.removeUpdates(this);
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, EVERY_MS, EVERY_M, this, Looper.getMainLooper());
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, EVERY_MS, EVERY_M, this, Looper.getMainLooper());
            }
        } catch (SecurityException e) {        // (no permission: nothing to send)
            stopSelf();
            return START_NOT_STICKY;
        }
        running = run;
        return START_NOT_STICKY;
    }

    private Notification notification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Διανομή: η θέση", NotificationManager.IMPORTANCE_LOW));
        }
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentTitle("Διανομή στον δρόμο")
                .setContentText("Η θέση σας στέλνεται στο μαγαζί")
                .setOngoing(true)
                .setContentIntent(open)
                .build();
    }

    @Override
    public void onLocationChanged(Location l) {
        long now = System.currentTimeMillis();
        if (now - last < EVERY_MS / 2) {        // (two providers: one point at a time)
            return;
        }
        last = now;
        final String body = String.format(Locale.ROOT, "{\"lat\": %.6f, \"lon\": %.6f}", l.getLatitude(), l.getLongitude());
        net.post(() -> send(body));
    }

    private void send(String body) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(server + "/api/driver/runs/" + run + "/position").openConnection();
            c.setRequestMethod("POST");
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + token);
            try (OutputStream o = c.getOutputStream()) {
                o.write(body.getBytes(StandardCharsets.UTF_8));
            }
            int code = c.getResponseCode();
            if (code == 400 || code == 401 || code == 403) {      // the run done, the login gone: nothing more to send
                new Handler(Looper.getMainLooper()).post(this::stopSelf);
            }
        } catch (Exception e) {
            // (the network: the next point)
        } finally {
            if (c != null) {
                c.disconnect();
            }
        }
    }

    @Override
    public void onDestroy() {
        running = 0;
        if (lm != null) {
            lm.removeUpdates(this);
        }
        if (thread != null) {
            thread.quitSafely();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // (older Androids call these; nothing to do)
    @Override
    public void onProviderEnabled(String provider) {
    }

    @Override
    public void onProviderDisabled(String provider) {
    }

    @Override
    public void onStatusChanged(String provider, int status, android.os.Bundle extras) {
    }
}
