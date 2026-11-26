package com.recepcion.proveedores;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugins propios (no vienen de npm): se registran antes de arrancar el bridge.
        registerPlugin(LectorTextoPlugin.class);
        registerPlugin(ConfigPushPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
