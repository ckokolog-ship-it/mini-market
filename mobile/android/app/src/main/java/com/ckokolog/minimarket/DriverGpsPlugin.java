package com.ckokolog.minimarket;

import android.Manifest;
import android.content.Intent;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * The GPS of the driver (the deliveries): the page of the driver (app.js, driverPage) starts it when its run is on the
 * road, stops it when none is. A foreground service (DriverGpsService, a notification while it runs) sends where the
 * phone is to the server of the shop -- also while the driver looks at the navigation of Google Maps, the screen off.
 *
 *   start({server, token, run})   the permissions asked (the location; the notifications, Android 13+), the service on
 *   stop()                        the service off
 *   status()                      {running, run}
 */
@CapacitorPlugin(
    name = "DriverGps",
    permissions = {
        @Permission(alias = "location", strings = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}),
        @Permission(alias = "notifications", strings = {"android.permission.POST_NOTIFICATIONS"})
    }
)
public class DriverGpsPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        if (call.getString("server") == null || call.getString("token") == null || call.getLong("run") == null) {
            call.reject("server, token, run");
            return;
        }
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "afterLocation");
            return;
        }
        afterLocation(call);
    }

    @PermissionCallback
    private void afterLocation(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Δεν δόθηκε άδεια για τη θέση: Ρυθμίσεις → Εφαρμογές → Mini market → Άδειες → Τοποθεσία");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "afterNotifications");
            return;
        }
        run(call);
    }

    @PermissionCallback
    private void afterNotifications(PluginCall call) {
        run(call);           // (without the notification too: Android shows the service in its own list)
    }

    private void run(PluginCall call) {
        Intent i = new Intent(getContext(), DriverGpsService.class);
        i.putExtra("server", call.getString("server"));
        i.putExtra("token", call.getString("token"));
        i.putExtra("run", call.getLong("run"));
        ContextCompat.startForegroundService(getContext(), i);
        JSObject r = new JSObject();
        r.put("running", true);
        r.put("run", call.getLong("run"));
        call.resolve(r);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), DriverGpsService.class));
        JSObject r = new JSObject();
        r.put("running", false);
        call.resolve(r);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("running", DriverGpsService.running != 0);
        r.put("run", DriverGpsService.running);
        call.resolve(r);
    }
}
