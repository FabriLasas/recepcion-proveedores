// Caché local de lo último que cargó el receptor (lista de Hoy y detalle de cada entrega que abrió), para
// poder abrir la app y seguir el chequeo sin señal. Lógica pura: claves, (de)serialización,
// poda, cuándo mostrar lo guardado y cómo se ve una entrega con la cola offline encima. Sin Angular ni red.
import type { Cambio } from './cola.logica';
import { estadoLocal } from './cola.logica';
import type { EntregaDetalle, EntregaResumen } from './dominio';
import { esAtrasada, facturasVigentes, resumenItems } from './entregas.logica';

/** Todas las claves de la caché empiezan así (al cerrar sesión se borran todas). */
export const PREFIJO_CACHE = 'recepcion_cache:';
const VERSION = 1;
/** Cuántas entregas se recuerdan por usuario (las más recientes). */
export const MAX_DETALLES = 40;

export const claveHoy = (usuarioId: string): string => `${PREFIJO_CACHE}${usuarioId}:hoy`;
export const claveDetalle = (usuarioId: string, entregaId: string): string => `${PREFIJO_CACHE}${usuarioId}:detalle:${entregaId}`;
export const prefijoDetalles = (usuarioId: string): string => `${PREFIJO_CACHE}${usuarioId}:detalle:`;

export interface EntradaCache<T> {
  datos: T;
  /** Cuándo se guardó (ISO). */
  guardado_en: string;
}

export function serializar<T>(datos: T, ahora: string): string {
  return JSON.stringify({ v: VERSION, guardado_en: ahora, datos });
}

/** Lo guardado, o null si no hay, está roto o es de otra versión. */
export function leerEntrada<T>(texto: string | null): EntradaCache<T> | null {
  if (!texto) return null;
  try {
    const x = JSON.parse(texto);
    if (!x || x.v !== VERSION || typeof x.guardado_en !== 'string' || x.datos === undefined || x.datos === null) return null;
    return { datos: x.datos as T, guardado_en: x.guardado_en };
  } catch {
    return null;
  }
}

/**
 * Tope de lo que ocupa la caché en localStorage. La comparte con la cola offline (`recepcion_cola`), que no se
 * puede perder: la caché se poda antes de acercarse al límite del navegador (unos 5 MB en Android).
 */
export const PRESUPUESTO_CACHE_BYTES = 1.5 * 1024 * 1024;

/** Lo que ocupa una entrada en localStorage (guarda UTF-16: 2 bytes por carácter, clave incluida). */
export const bytesDe = (clave: string, valor: string): number => (clave.length + valor.length) * 2;

export interface EntradaGuardada {
  clave: string;
  guardado_en: string;
  /** Lo que ocupa (`bytesDe`); sin dato cuenta 0. */
  bytes?: number;
}

const recientePrimero = (a: EntradaGuardada, b: EntradaGuardada) => Date.parse(b.guardado_en) - Date.parse(a.guardado_en);

/**
 * Qué claves borrar para quedarse con las `max` más recientes y, con `presupuesto`, para que lo que queda
 * (más `fijos`, lo que ocupa el resto de la caché) no lo pase. Siempre se borran las más viejas.
 */
export function clavesAPodar(entradas: EntradaGuardada[], max = MAX_DETALLES, presupuesto = Infinity, fijos = 0): string[] {
  const podar: string[] = [];
  let usado = fijos;
  let lleno = false;
  [...entradas].sort(recientePrimero).forEach((e, i) => {
    if (!lleno && i < max && usado + (e.bytes ?? 0) <= presupuesto) {
      usado += e.bytes ?? 0;
    } else {
      lleno = true;
      podar.push(e.clave);
    }
  });
  return podar;
}

/** Todas las entradas de la caché que hay en el almacén, con su fecha y lo que ocupan. */
export function entradasCache(almacen: Pick<Storage, 'length' | 'key' | 'getItem'>): EntradaGuardada[] {
  const r: EntradaGuardada[] = [];
  for (let i = 0; i < almacen.length; i++) {
    const clave = almacen.key(i);
    if (!clave || !clave.startsWith(PREFIJO_CACHE)) continue;
    const valor = almacen.getItem(clave) ?? '';
    r.push({ clave, guardado_en: leerEntrada<unknown>(valor)?.guardado_en ?? '1970-01-01T00:00:00Z', bytes: bytesDe(clave, valor) });
  }
  return r;
}

/** Lo que guarda la caché de un usuario (Hoy y sus entregas); lo demás (catálogos, otros usuarios) no es suyo. */
export const prefijoUsuario = (usuarioId: string): string => `${PREFIJO_CACHE}${usuarioId}:`;

export interface OpcionesLiberar {
  /** `prefijoUsuario` del usuario en sesión: lo suyo se borra después de lo ajeno. */
  propio: string;
  /** Nunca se borran: la entrada que se acaba de escribir y el Hoy del usuario. */
  protegidas: string[];
}

/**
 * Para hacer lugar: qué borrar hasta liberar `bytes`. Primero lo que no es del usuario (catálogos,
 * restos de otro usuario), después sus entregas; dentro de cada grupo, las más viejas primero. Nunca las
 * `protegidas` (la entrega que se acaba de guardar no se borra a sí misma).
 */
export function clavesParaLiberar(entradas: EntradaGuardada[], bytes: number, o: OpcionesLiberar): string[] {
  const libres = entradas.filter((e) => !o.protegidas.includes(e.clave));
  const masViejaPrimero = (a: EntradaGuardada, b: EntradaGuardada) => recientePrimero(b, a);
  const orden = [
    ...libres.filter((e) => !e.clave.startsWith(o.propio)).sort(masViejaPrimero),
    ...libres.filter((e) => e.clave.startsWith(o.propio)).sort(masViejaPrimero),
  ];
  const r: string[] = [];
  let liberado = 0;
  for (const e of orden) {
    if (liberado >= bytes) break;
    r.push(e.clave);
    liberado += e.bytes ?? 0;
  }
  return r;
}

/**
 * La poda después de guardar la entrega `recien` del usuario: sus entregas más viejas que pasan de `max` y, si la
 * caché pasa el presupuesto, lo que diga `clavesParaLiberar` (lo ajeno primero; nunca `recien` ni su Hoy).
 */
export function podaDeUsuario(
  entradas: EntradaGuardada[],
  usuarioId: string,
  recien: string,
  max = MAX_DETALLES,
  presupuesto = PRESUPUESTO_CACHE_BYTES
): string[] {
  const deEntregas = prefijoDetalles(usuarioId);
  const porCantidad = clavesAPodar(
    entradas.filter((e) => e.clave.startsWith(deEntregas) && e.clave !== recien),
    Math.max(max - (entradas.some((e) => e.clave === recien) ? 1 : 0), 0)
  );
  const quedan = entradas.filter((e) => !porCantidad.includes(e.clave));
  const total = quedan.reduce((s, e) => s + (e.bytes ?? 0), 0);
  if (total <= presupuesto) return porCantidad;
  const protegidas = [recien, claveHoy(usuarioId)];
  return [...porCantidad, ...clavesParaLiberar(quedan, total - presupuesto, { propio: prefijoUsuario(usuarioId), protegidas })];
}

/** ¿El error es "no hay más lugar" en localStorage? (cada navegador lo nombra a su manera) */
export function esErrorDeCuota(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const { name, code } = e as { name?: unknown; code?: unknown };
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014;
}

/**
 * Escribe `valor`; si no hay lugar, llama a `liberar` y prueba una sola vez más. Devuelve si quedó guardado.
 * Nunca lanza: otro error (almacenamiento bloqueado) o una segunda falta de lugar devuelven false.
 */
export function escribirConLugar(almacen: Pick<Storage, 'setItem'>, clave: string, valor: string, liberar: () => void): boolean {
  try {
    almacen.setItem(clave, valor);
    return true;
  } catch (e) {
    if (!esErrorDeCuota(e)) return false;
  }
  try {
    liberar();
    almacen.setItem(clave, valor);
    return true;
  } catch {
    return false;
  }
}

/**
 * ¿Se muestra lo guardado? Si todavía no llegaron datos frescos, hay algo guardado y no hubo un error
 * "de verdad" (sin señal sí cuenta como esperable; un permiso denegado o un error del servidor, no).
 */
export function mostrarCache(o: { fresco: boolean; hayCache: boolean; errorCodigo: string | null }): boolean {
  return !o.fresco && o.hayCache && (o.errorCodigo === null || o.errorCodigo === 'sin_conexion');
}

/** Borra toda la caché (cierre de sesión): ningún otro usuario del teléfono ve lo de este. */
export function limpiarCache(almacen: Pick<Storage, 'length' | 'key' | 'removeItem'>): void {
  const claves: string[] = [];
  for (let i = 0; i < almacen.length; i++) {
    const k = almacen.key(i);
    if (k && k.startsWith(PREFIJO_CACHE)) claves.push(k);
  }
  for (const k of claves) almacen.removeItem(k);
}

/**
 * Una fila de Hoy con lo que espera en la cola del usuario encima: progreso y estado como los dejaría la base.
 * Con el detalle guardado se recalculan renglones marcados y con problema; sin él, solo el estado.
 * Un cierre en cola figura como cerrada, con el mismo criterio que `cerrar_entrega`: "ok" solo si todos los
 * renglones llegaron bien, no hay problemas generales, hay factura y las facturas (la de la cola y las ya
 * subidas desde la última reapertura) están leídas y sin diferencias (`comparacion.hay_diferencias`).
 */
export function resumenOptimista(
  r: EntregaResumen,
  detalle: EntregaDetalle | null,
  cola: Cambio[],
  usuarioId: string | undefined,
  hoy: string
): EntregaResumen {
  const propios = cola.filter((c) => c.entrega_id === r.id && (usuarioId === undefined || c.usuario_id === usuarioId));
  if (!propios.length) return r;

  let { marcados, total, conProblema } = r;
  if (detalle) {
    ({ marcados, total, conProblema } = resumenItems(estadoLocal({ items: detalle.items }, cola, r.id, usuarioId).items));
  }
  const problemaGeneral = propios.some((c) => c.tipo === 'problema') || !!detalle?.problemas.length;
  let estado = r.estado;
  if (propios.some((c) => c.tipo === 'cerrar')) {
    // El mismo criterio que `cerrar_entrega`: ok solo si todos los renglones llegaron bien, no hay problemas
    // generales, hay factura y ninguna (en la cola o ya subida) quedó sin lectura o con diferencias.
    // Las ya subidas cuentan solo si son de después de la última reapertura.
    const enCola = propios.filter((c): c is Extract<Cambio, { tipo: 'factura' }> => c.tipo === 'factura');
    const subidas = detalle ? facturasVigentes(detalle.facturas, detalle.reabierta_en) : [];
    const conDiferencias =
      enCola.some((f) => f.estado !== 'leida' || f.comparacion?.hay_diferencias !== false) ||
      subidas.some((f) => f.estado_lectura !== 'leida' || f.comparacion?.hay_diferencias !== false);
    const hayFactura = enCola.length > 0 || subidas.length > 0;
    const todoBien = conProblema === 0 && marcados === total;
    estado = todoBien && !problemaGeneral && hayFactura && !conDiferencias ? 'cerrada_ok' : 'cerrada_con_diferencias';
  } else if (estado === 'programada' && propios.some((c) => c.tipo === 'problema' || (c.tipo === 'marcar' && c.estado !== 'pendiente'))) {
    estado = 'en_recepcion';
  }
  return { ...r, marcados, total, conProblema, estado, atrasada: esAtrasada(r.fecha, estado, hoy) };
}

/**
 * Lo que salió de la cola porque el servidor lo aceptó (no lo que descartó). Hoy los usa para no mostrar un
 * instante el estado viejo del servidor (la lista se pidió antes de que se subieran) hasta volver a pedirla.
 */
export function salieronAceptados(previos: Cambio[], actuales: Cambio[], descartados: Cambio[]): Cambio[] {
  return previos.filter((p) => !actuales.some((a) => a.id === p.id) && !descartados.some((d) => d.id === p.id));
}
