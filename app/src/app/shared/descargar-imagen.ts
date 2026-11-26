import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { ErrorApp } from '../core/errores';
import { nombreArchivo } from '../core/zoom.logica';

/** Carpeta del teléfono donde quedan las descargas (dentro de Documentos). */
const CARPETA = 'Recepcion';

function aBase64(blob: Blob): Promise<string> {
  return new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result).split(',')[1] ?? '');
    lector.onerror = () => mal(lector.error);
    lector.readAsDataURL(blob);
  });
}

/**
 * Descarga una foto o página de factura (URL firmada o local). En el teléfono la guarda en
 * Documentos/Recepcion; en la compu la baja con el navegador. Devuelve el texto para avisar dónde quedó.
 */
export async function descargarImagen(url: string, nombreBase: string): Promise<string> {
  let blob: Blob;
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    blob = await resp.blob();
  } catch (e) {
    throw new ErrorApp('sin_conexion', 'No se pudo bajar la imagen. Revisá la conexión.', String(e));
  }
  const nombre = nombreArchivo(nombreBase, blob.type);

  if (Capacitor.isNativePlatform()) {
    try {
      // Android 10 y anteriores piden permiso para escribir en Documentos; los nuevos no.
      const permiso = await Filesystem.checkPermissions();
      if (permiso.publicStorage !== 'granted') await Filesystem.requestPermissions();
      await Filesystem.writeFile({ path: `${CARPETA}/${nombre}`, data: await aBase64(blob), directory: Directory.Documents, recursive: true });
    } catch (e) {
      throw new ErrorApp('desconocido', 'No se pudo guardar la imagen en el teléfono.', String(e));
    }
    return `Guardada en Documentos › ${CARPETA}`;
  }

  const enlace = document.createElement('a');
  enlace.href = URL.createObjectURL(blob);
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(enlace.href), 10_000);
  return 'Descargada';
}
