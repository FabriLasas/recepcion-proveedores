package com.recepcion.proveedores;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Dice si el APK trae la configuración de Firebase (google-services.json). Sin ella, el plugin de push
 * revienta la app al registrar (FirebaseMessaging.getInstance() lanza dentro del hilo de plugins de
 * Capacitor), así que la app lo consulta ANTES de registrar.
 *
 * El plugin de Gradle google-services solo corre si existe google-services.json y, al correr, genera el
 * recurso de texto `google_app_id`: si ese recurso existe, Firebase se inicializa.
 *
 * JS: ConfigPush.firebaseListo() → { listo: boolean }.
 */
@CapacitorPlugin(name = "ConfigPush")
public class ConfigPushPlugin extends Plugin {

    @PluginMethod
    public void firebaseListo(PluginCall call) {
        boolean listo = false;
        try {
            listo = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName()) != 0;
        } catch (Exception e) {
            // se queda en false: sin push, pero la app anda
        }
        JSObject respuesta = new JSObject();
        respuesta.put("listo", listo);
        call.resolve(respuesta);
    }
}
