package com.ckokolog.minimarket;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DriverGpsPlugin.class);   // the GPS of the driver (the deliveries)
        super.onCreate(savedInstanceState);
    }
}
