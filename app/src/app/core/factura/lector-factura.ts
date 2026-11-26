import { ErrorApp } from '../errores';
import { proponer } from './emparejar';
import { armarFilas } from './filas';
import { leerQrArca } from './qr-arca';
import type { Alias, DatosQr, Fila, ItemEntrega, Linea, Propuesta } from './tipos';

// Lectura de la factura en el teléfono: QR de ARCA + OCR → filas → propuestas.
// Sin Angular ni Capacitor: el acceso a los plugins nativos entra como `MotorLectura`
// (lo arma `FacturaService`), así esto se prueba con un motor falso.

/** Una línea tal como la devuelve el plugin nativo `LectorTexto.reconocer` (píxeles de la imagen). */
export interface LineaPlugin {
  texto: string;
  x: number;
  y: number;
  ancho: number;
  alto: number;
}

export interface ResultadoLectura {
  /** El primer QR de ARCA válido entre las páginas, o null. */
  qr: DatosQr | null;
  /** Todo el texto leído, una fila por renglón (para `esFactura`, `cuitCoincide` y `texto_ocr`). */
  texto: string;
  filas: Fila[];
  /** Una por renglón de la entrega, en el mismo orden. */
  propuestas: Propuesta[];
}

/** La pantalla de confirmación y la comparación solo conocen esto: el motor se puede cambiar. */
export interface LectorFactura {
  leer(paginas: string[], items: ItemEntrega[], alias: Alias[]): Promise<ResultadoLectura>;
}

/** Lo nativo que hace falta, por página (`ruta` = la página guardada en `Directory.Data`). */
export interface MotorLectura {
  /** Contenido de los QR que hay en la página. */
  qrs(ruta: string): Promise<string[]>;
  /** Líneas de texto de la página. Si el OCR falla, rechaza. */
  lineas(ruta: string): Promise<LineaPlugin[]>;
}

const esFinito = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Pasa las líneas del plugin a `Linea` (página 1, 2, …), sin las vacías ni las de rectángulo roto. */
export function lineasDePagina(lineas: LineaPlugin[], pagina: number): Linea[] {
  if (!Array.isArray(lineas)) return [];
  return lineas
    .filter(
      (l) =>
        typeof l?.texto === 'string' &&
        l.texto.trim() !== '' &&
        esFinito(l.x) &&
        esFinito(l.y) &&
        esFinito(l.ancho) &&
        esFinito(l.alto) &&
        l.alto > 0,
    )
    .map((l) => ({ texto: l.texto, rect: { x: l.x, y: l.y, ancho: l.ancho, alto: l.alto }, pagina }));
}

/** El primer contenido que es un QR de ARCA válido. */
export function primerQrDe(contenidos: string[]): DatosQr | null {
  for (const c of contenidos) {
    const qr = leerQrArca(c);
    if (qr) return qr;
  }
  return null;
}

export function textoDeFilas(filas: Fila[]): string {
  return filas.map((f) => f.texto).join('\n');
}

/** Cada renglón de la entrega como "no encontrado" (sin lectura, o preview web). */
export function propuestasVacias(items: ItemEntrega[]): Propuesta[] {
  return items.map((it) => ({ item_id: it.id, filas: [], cantidad: null, confianza: null }));
}

/**
 * ML Kit en el teléfono: por página busca el QR (hasta encontrar el primero válido) y lee el texto;
 * después arma las filas y propone. Sin motor (preview web, donde no hay plugins nativos) devuelve
 * todo vacío para poder probar la pantalla de confirmación a mano.
 */
export class LectorMlKit implements LectorFactura {
  constructor(private readonly motor: MotorLectura | null) {}

  async leer(paginas: string[], items: ItemEntrega[], alias: Alias[]): Promise<ResultadoLectura> {
    if (!this.motor || paginas.length === 0) {
      return { qr: null, texto: '', filas: [], propuestas: propuestasVacias(items) };
    }

    let qr: DatosQr | null = null;
    const lineas: Linea[] = [];
    for (let i = 0; i < paginas.length; i++) {
      const ruta = paginas[i];
      if (!qr) {
        try {
          qr = primerQrDe(await this.motor.qrs(ruta));
        } catch (e) {
          // Sin QR legible en esta página: se sigue (la factura puede no tenerlo). Queda en el log por si es otra cosa.
          console.warn(`[lector] no se pudo buscar el QR en la página ${i + 1}:`, e);
        }
      }
      let deLaPagina: LineaPlugin[];
      try {
        deLaPagina = await this.motor.lineas(ruta);
      } catch (e) {
        throw new ErrorApp(
          'desconocido',
          'No se pudo leer el texto de la factura. Podés reescanear o seguir sin lectura.',
          `ocr_fallo · página ${i + 1} · ${String((e as { message?: string })?.message ?? e)}`,
        );
      }
      lineas.push(...lineasDePagina(deLaPagina, i + 1));
    }

    const filas = armarFilas(lineas);
    return { qr, texto: textoDeFilas(filas), filas, propuestas: proponer(items, filas, alias) };
  }
}
