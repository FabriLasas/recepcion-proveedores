import { Injectable, inject } from '@angular/core';
import { BarcodeFormat, BarcodeScanner } from '@capacitor-mlkit/barcode-scanning';
import { DocumentScanner } from '@capacitor-mlkit/document-scanner';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { comprimir } from '../../shared/foto.service';
import { ColaService } from '../cola.service';
import { ErrorApp, interpretarError } from '../errores';
import { ejecutar, supabase } from '../supabase';
import { LectorMlKit, type LectorFactura, type LineaPlugin, type MotorLectura, type ResultadoLectura } from './lector-factura';
import type { Alias, DatosQr, ItemEntrega } from './tipos';

/** Plugin nativo propio (app/android/.../LectorTextoPlugin.java): OCR con ML Kit Text Recognition v2. */
interface LectorTextoPlugin {
  reconocer(opciones: { path: string }): Promise<{ lineas: LineaPlugin[] }>;
}
const LectorTexto = registerPlugin<LectorTextoPlugin>('LectorTexto');

/** Hasta cuántas páginas se escanean por factura. */
const PAGINAS_MAXIMAS = 5;
/** Tope para la consulta de factura repetida: es un aviso, no puede trabar al receptor. */
const LIMITE_YA_USADA_MS = 8000;

/** Los plugins de ML Kit leen archivos por URI: la página está guardada en `Directory.Data`. */
async function uriDe(ruta: string): Promise<string> {
  return (await Filesystem.getUri({ path: ruta, directory: Directory.Data })).uri;
}

const motorNativo: MotorLectura = {
  async qrs(ruta) {
    const { barcodes } = await BarcodeScanner.readBarcodesFromImage({ path: await uriDe(ruta), formats: [BarcodeFormat.QrCode] });
    return barcodes.map((b) => b.rawValue ?? b.displayValue).filter((v): v is string => !!v);
  },
  async lineas(ruta) {
    const { lineas } = await LectorTexto.reconocer({ path: await uriDe(ruta) });
    return lineas;
  },
};

/**
 * La factura en el teléfono: escanear las páginas, leerlas (QR + OCR + emparejado, todo sin
 * red) y avisar si ya se usó en otra entrega.
 *
 * Fuera de Android (preview web) no hay escáner ni OCR: `escanear` abre un `<input type="file">` y la
 * lectura devuelve todo vacío (cada renglón "no encontrado"), para probar la confirmación a mano.
 */
@Injectable({ providedIn: 'root' })
export class FacturaService {
  private readonly cola = inject(ColaService);

  /** El motor de lectura. La pantalla de confirmación solo depende de `LectorFactura`. */
  readonly lector: LectorFactura = new LectorMlKit(Capacitor.isNativePlatform() ? motorNativo : null);

  /**
   * Escanea la factura (hasta 5 páginas, recorte y enderezado automático) y guarda cada página en el
   * teléfono (JPEG, lado mayor ≤ 1600 px, calidad 0,8). Devuelve las rutas en `Directory.Data`, en
   * orden; vacío si el usuario cancela.
   */
  async escanear(): Promise<string[]> {
    const originales = Capacitor.isNativePlatform() ? await this.escanearConMlKit() : await this.elegirArchivos();
    const rutas: string[] = [];
    try {
      for (const original of originales.slice(0, PAGINAS_MAXIMAS)) {
        rutas.push(await this.cola.guardarArchivo(await comprimir(original)));
      }
    } catch (e) {
      await this.descartar(rutas);
      throw new ErrorApp('desconocido', 'No se pudieron guardar las páginas en el teléfono (¿falta espacio?).', String(e));
    }
    return rutas;
  }

  /** Lee las páginas ya guardadas contra los renglones de la entrega. */
  leer(paginas: string[], items: ItemEntrega[], alias: Alias[]): Promise<ResultadoLectura> {
    return this.lector.leer(paginas, items, alias);
  }

  /**
   * Fecha (AAAA-MM-DD) de otra entrega que ya usó esta factura (mismo CUIT + punto de venta + tipo + número),
   * o null. Sin red (o si la consulta no responde a tiempo) devuelve null: es un aviso, no un bloqueo.
   */
  async facturaYaUsada(qr: DatosQr, entregaId: string): Promise<string | null> {
    const consulta = ejecutar<string | null>(
      supabase.rpc('factura_ya_usada', {
        p_cuit: qr.cuit,
        p_pto_vta: qr.ptoVta,
        p_nro: qr.nroCmp,
        p_entrega: entregaId,
        p_tipo_cmp: qr.tipoCmp,
      })
    );
    let reloj: ReturnType<typeof setTimeout> | undefined;
    const tope = new Promise<null>((resolve) => (reloj = setTimeout(() => resolve(null), LIMITE_YA_USADA_MS)));
    try {
      return (await Promise.race([consulta, tope])) ?? null;
    } catch (e) {
      const error = interpretarError(e);
      if (error.codigo === 'sin_conexion') return null;
      // Otro error (permiso, servidor): tampoco se traba la carga por un aviso; queda en consola.
      console.warn('factura_ya_usada', error.detalle ?? error.mensaje);
      return null;
    } finally {
      clearTimeout(reloj);
    }
  }

  /** Borra páginas que se escanearon y al final no se usaron (reescanear, cancelar). */
  async descartar(rutas: string[]): Promise<void> {
    await Promise.all(rutas.map((path) => Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => undefined)));
  }

  private async escanearConMlKit(): Promise<Blob[]> {
    let imagenes: string[];
    try {
      const r = await DocumentScanner.scanDocument({
        pageLimit: PAGINAS_MAXIMAS,
        galleryImportAllowed: false,
        resultFormats: 'JPEG',
        scannerMode: 'FULL',
      });
      imagenes = r.scannedImages ?? [];
    } catch (e) {
      const texto = String((e as { message?: string })?.message ?? e);
      // Volver atrás en el escáner: "Scan cancelled or failed. Result code: 0" (RESULT_CANCELED).
      if (/result code: 0\b/i.test(texto)) return [];
      throw new ErrorApp(
        'desconocido',
        'No se pudo abrir el escáner. La primera vez el teléfono lo tiene que bajar (hace falta señal); probá de nuevo en un rato.',
        texto
      );
    }
    try {
      return await Promise.all(imagenes.map(async (uri) => (await fetch(Capacitor.convertFileSrc(uri))).blob()));
    } catch (e) {
      throw new ErrorApp('desconocido', 'No se pudieron leer las páginas escaneadas. Probá de nuevo.', String(e));
    }
  }

  private elegirArchivos(): Promise<File[]> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = true;
      input.addEventListener('change', () => resolve(Array.from(input.files ?? [])), { once: true });
      input.addEventListener('cancel', () => resolve([]), { once: true });
      input.click();
    });
  }
}
