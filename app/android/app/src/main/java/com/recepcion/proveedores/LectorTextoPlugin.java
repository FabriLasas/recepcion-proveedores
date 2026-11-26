package com.recepcion.proveedores;

import android.graphics.Rect;
import android.net.Uri;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.io.File;

/**
 * OCR de la factura en el teléfono: ML Kit Text Recognition v2 con el modelo latino incluido en el APK
 * (sin red, sin costo). Devuelve cada línea de cada bloque con su rectángulo en píxeles de la imagen;
 * las filas de la tabla se arman en TypeScript (core/factura/filas.ts).
 *
 * JS: LectorTexto.reconocer({ path }) → { lineas: [{ texto, x, y, ancho, alto }] }. Error → "ocr_fallo".
 * `path` puede ser una URI (file://, content://) o una ruta absoluta.
 */
@CapacitorPlugin(name = "LectorTexto")
public class LectorTextoPlugin extends Plugin {

    private static final String TAG = "LectorTexto";
    private static final String ERROR = "ocr_fallo";

    private TextRecognizer reconocedor;

    @Override
    public void load() {
        reconocedor = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
    }

    @PluginMethod
    public void reconocer(PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.isEmpty()) {
            call.reject(ERROR, ERROR);
            return;
        }

        InputImage imagen;
        try {
            Uri uri = path.startsWith("/") ? Uri.fromFile(new File(path)) : Uri.parse(path);
            imagen = InputImage.fromFilePath(getContext(), uri);
        } catch (Exception e) {
            Logger.error(TAG, "No se pudo abrir la imagen: " + path, e);
            call.reject(ERROR, ERROR, e);
            return;
        }

        reconocedor
            .process(imagen)
            .addOnSuccessListener(texto -> {
                JSArray lineas = new JSArray();
                for (Text.TextBlock bloque : texto.getTextBlocks()) {
                    for (Text.Line linea : bloque.getLines()) {
                        Rect caja = linea.getBoundingBox();
                        if (caja == null) continue;
                        JSObject l = new JSObject();
                        l.put("texto", linea.getText());
                        l.put("x", caja.left);
                        l.put("y", caja.top);
                        l.put("ancho", caja.width());
                        l.put("alto", caja.height());
                        lineas.put(l);
                    }
                }
                JSObject resultado = new JSObject();
                resultado.put("lineas", lineas);
                call.resolve(resultado);
            })
            .addOnFailureListener(e -> {
                Logger.error(TAG, "Falló el OCR", e);
                call.reject(ERROR, ERROR, e);
            });
    }

    @Override
    protected void handleOnDestroy() {
        if (reconocedor != null) reconocedor.close();
    }
}
