// Lógica pura de las entregas del administrador: fechas, "atrasada", progreso, agrupado por día,
// tabla pedido · recibido · facturado y diferencias al editar. Sin Angular ni red.
import type { EntregaResumen, EstadoEntrega, EstadoItem, FacturaDetalle, ItemDetalle, ItemEntradaEntrega } from './dominio';
import type { Comparacion, DatosQr, ResultadoRenglon, Unidad } from './factura/tipos';
import { cantidadConUnidad, formatearCantidad } from './formato';
import { ErrorApp } from './errores';

// ---------------------------------------------------------------- Fechas (AAAA-MM-DD, hora del teléfono)

const dos = (n: number) => String(n).padStart(2, '0');

/** Fecha local del teléfono como AAAA-MM-DD. */
export function fechaISO(d: Date): string {
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

export function hoyISO(ahora: Date = new Date()): string {
  return fechaISO(ahora);
}

/** Suma (o resta) días a una fecha AAAA-MM-DD. Al mediodía, para que el cambio de hora no la corra. */
export function sumarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split('-').map(Number);
  return fechaISO(new Date(a, m - 1, d + dias, 12));
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** "miércoles 28 de octubre" (con año si no es el actual). */
export function fechaLarga(iso: string, hoy: string = hoyISO()): string {
  const [a, m, d] = iso.split('-').map(Number);
  const dia = DIAS[new Date(a, m - 1, d, 12).getDay()];
  const anio = String(a) === hoy.slice(0, 4) ? '' : ` de ${a}`;
  return `${dia} ${d} de ${MESES[m - 1]}${anio}`;
}

/** "Hoy", "Mañana", "Ayer" o la fecha larga. */
export function etiquetaDia(iso: string, hoy: string = hoyISO()): string {
  if (iso === hoy) return 'Hoy';
  if (iso === sumarDias(hoy, 1)) return 'Mañana';
  if (iso === sumarDias(hoy, -1)) return 'Ayer';
  return fechaLarga(iso, hoy);
}

// ---------------------------------------------------------------- Estados

export function estaCerrada(estado: EstadoEntrega): boolean {
  return estado === 'cerrada_ok' || estado === 'cerrada_con_diferencias';
}

/** Atrasada = fecha anterior a hoy y sin cerrar. No se guarda: se calcula. */
export function esAtrasada(fecha: string, estado: EstadoEntrega, hoy: string = hoyISO()): boolean {
  return fecha < hoy && !estaCerrada(estado);
}

export const TEXTO_ESTADO: Record<EstadoEntrega, string> = {
  programada: 'Por recibir',
  en_recepcion: 'Recibiendo',
  cerrada_ok: 'Cerrada OK',
  cerrada_con_diferencias: 'Con diferencias',
};

/**
 * Los tres colores de estado de toda la app: `bien` (verde), `mal` (rojo: problema, diferencia o atraso) y
 * `neutro` (gris: falta hacer). Un color dice una sola cosa en todas las pantallas.
 */
export type Tono = 'bien' | 'mal' | 'neutro';

export function tonoEntrega(e: { estado: EstadoEntrega; atrasada: boolean; conProblema?: number }): Tono {
  if (e.atrasada || e.estado === 'cerrada_con_diferencias' || (e.conProblema ?? 0) > 0) return 'mal';
  if (e.estado === 'cerrada_ok') return 'bien';
  return 'neutro';
}

/** El chip de una entrega: "Atrasada" manda sobre el estado, porque es lo que hay que resolver. */
export function chipEntrega(e: { estado: EstadoEntrega; atrasada: boolean }): { texto: string; tono: Tono } {
  if (e.atrasada) return { texto: 'Atrasada', tono: 'mal' };
  const tono: Tono = e.estado === 'cerrada_ok' ? 'bien' : e.estado === 'cerrada_con_diferencias' ? 'mal' : 'neutro';
  return { texto: TEXTO_ESTADO[e.estado], tono };
}

// ---------------------------------------------------------------- Resumen (Inicio)

/** Renglones tildados (ok o problema) sobre el total, y cuántos tienen problema. */
export function resumenItems(items: { estado: EstadoItem }[]): { marcados: number; total: number; conProblema: number } {
  let marcados = 0;
  let conProblema = 0;
  for (const i of items) {
    if (i.estado !== 'pendiente') marcados++;
    if (i.estado === 'problema') conProblema++;
  }
  return { marcados, total: items.length, conProblema };
}

export interface FilaEntrega {
  id: string;
  fecha: string;
  estado: EstadoEntrega;
  proveedor_id: string;
  /** Proveedor embebido (puede venir como objeto o como lista de uno, según PostgREST). */
  proveedores: { nombre: string } | { nombre: string }[] | null;
  entrega_items: { estado: EstadoItem }[] | null;
  nota?: string | null;
}

export function armarResumen(fila: FilaEntrega, hoy: string = hoyISO()): EntregaResumen {
  const prov = Array.isArray(fila.proveedores) ? fila.proveedores[0] : fila.proveedores;
  return {
    id: fila.id,
    fecha: fila.fecha,
    estado: fila.estado,
    proveedor_id: fila.proveedor_id,
    proveedor_nombre: prov?.nombre ?? 'Proveedor',
    ...resumenItems(fila.entrega_items ?? []),
    tieneNota: !!fila.nota?.trim(),
    atrasada: esAtrasada(fila.fecha, fila.estado, hoy),
  };
}

export interface GrupoDia {
  /** 'atrasadas' o la fecha AAAA-MM-DD. */
  clave: string;
  titulo: string;
  atrasadas: boolean;
  entregas: EntregaResumen[];
}

/** Atrasadas primero (la más vieja arriba), después un grupo por día en orden; dentro del día, por proveedor. */
export function agruparPorDia(entregas: EntregaResumen[], hoy: string = hoyISO()): GrupoDia[] {
  const porNombre = (a: EntregaResumen, b: EntregaResumen) =>
    a.proveedor_nombre.localeCompare(b.proveedor_nombre, 'es', { sensitivity: 'base' });
  const grupos: GrupoDia[] = [];

  const atrasadas = entregas
    .filter((e) => e.atrasada)
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || porNombre(a, b));
  if (atrasadas.length) grupos.push({ clave: 'atrasadas', titulo: 'Atrasadas', atrasadas: true, entregas: atrasadas });

  const porDia = new Map<string, EntregaResumen[]>();
  for (const e of entregas.filter((x) => !x.atrasada)) {
    const lista = porDia.get(e.fecha) ?? [];
    lista.push(e);
    porDia.set(e.fecha, lista);
  }
  for (const fecha of [...porDia.keys()].sort()) {
    grupos.push({
      clave: fecha,
      titulo: etiquetaDia(fecha, hoy),
      atrasadas: false,
      entregas: porDia.get(fecha)!.sort(porNombre),
    });
  }
  return grupos;
}

// ---------------------------------------------------------------- Detalle: tabla pedido · recibido · facturado

/**
 * Las facturas que cuentan: si la entrega se reabrió, solo las
 * creadas desde la reapertura (`creada_en >= reabierta_en`); si no, todas.
 */
export function facturasVigentes<F extends Pick<FacturaDetalle, 'creada_en'>>(facturas: F[], reabiertaEn: string | null): F[] {
  if (!reabiertaEn) return [...facturas];
  const desde = Date.parse(reabiertaEn);
  return facturas.filter((f) => Date.parse(f.creada_en) >= desde);
}

/** La factura que vale para la tabla: la más nueva de las vigentes (ver `facturasVigentes`). */
export function facturaVigente(facturas: FacturaDetalle[], reabiertaEn: string | null): FacturaDetalle | null {
  const ordenadas = facturasVigentes(facturas, reabiertaEn).sort((a, b) => Date.parse(b.creada_en) - Date.parse(a.creada_en));
  return ordenadas[0] ?? null;
}

export interface RenglonDetalle {
  item_id: string;
  nombre: string;
  unidad: Unidad;
  pedida: number;
  /** null = todavía no se marcó. */
  recibida: number | null;
  /** null = no figura en la factura (o todavía no hay factura). */
  facturada: number | null;
  /** null = sin factura para comparar. */
  resultado: ResultadoRenglon | null;
  /** La cantidad facturada la confirmó o corrigió el receptor a mano. */
  facturadaManual: boolean;
  estado: EstadoItem;
}

/** Lo que se recibió según la marca: "llegó bien" = lo pedido; problema = lo que anotó el receptor. */
export function recibidaDeItem(i: Pick<ItemDetalle, 'estado' | 'cantidad_pedida' | 'cantidad_recibida'>): number | null {
  if (i.estado === 'ok') return i.cantidad_pedida;
  if (i.estado === 'problema') return i.cantidad_recibida ?? 0;
  return null;
}

export function armarRenglones(items: ItemDetalle[], comparacion: Comparacion | null): RenglonDetalle[] {
  const porItem = new Map((comparacion?.renglones ?? []).map((r) => [r.item_id, r]));
  return items.map((i) => {
    const c = porItem.get(i.id);
    return {
      item_id: i.id,
      nombre: i.nombre,
      unidad: i.unidad,
      pedida: i.cantidad_pedida,
      recibida: c ? c.recibida : recibidaDeItem(i),
      facturada: c ? c.facturada : null,
      resultado: c ? c.resultado : null,
      facturadaManual: c ? c.origen === 'manual' : false,
      estado: i.estado,
    };
  });
}

export const TEXTO_RESULTADO: Record<ResultadoRenglon, string> = {
  coincide: 'Coincide',
  difiere: 'Difiere',
  no_facturado: 'No facturado',
  facturado_no_recibido: 'Facturado, no recibido',
};

export const TEXTO_PROBLEMA_ITEM: Record<string, string> = {
  faltante: 'Faltante',
  cantidad_distinta: 'Cantidad distinta',
  mal_estado: 'Mal estado',
  producto_equivocado: 'Producto equivocado',
  otro: 'Otro',
};

export const TEXTO_PROBLEMA_ENTREGA: Record<string, string> = {
  no_vino: 'El proveedor no vino',
  fuera_horario: 'Llegó fuera de horario',
  otro: 'Otro problema',
};

// ---------------------------------------------------------------- El detalle en frases

/** Llegó bien y, si ya hay factura, coincide: no hace falta mirarlo. */
export function renglonEnOrden(r: Pick<RenglonDetalle, 'estado' | 'resultado'>): boolean {
  return r.estado === 'ok' && (r.resultado === null || r.resultado === 'coincide');
}

/** Hay algo para mirar: un problema al recibirlo o una diferencia con la factura. */
export function renglonConDiferencia(r: Pick<RenglonDetalle, 'estado' | 'resultado'>): boolean {
  return r.estado === 'problema' || (r.resultado !== null && r.resultado !== 'coincide');
}

/** "Pediste 10 kg · llegaron 8,5 · facturaron 10". */
export function fraseRenglon(r: Pick<RenglonDetalle, 'pedida' | 'recibida' | 'facturada' | 'resultado' | 'unidad'>): string {
  const partes = [`Pediste ${cantidadConUnidad(r.pedida, r.unidad)}`];
  if (r.recibida === null) partes.push('sin marcar');
  else if (r.recibida === 0) partes.push('no llegó');
  else partes.push(`${r.recibida === 1 ? 'llegó' : 'llegaron'} ${formatearCantidad(r.recibida)}`);
  if (r.resultado === 'no_facturado') partes.push('no está en la factura');
  else if (r.facturada !== null) partes.push(`facturaron ${formatearCantidad(r.facturada)}`);
  return partes.join(' · ');
}

/** La línea de arriba del detalle: "2 de 4 bien · 2 diferencias · con factura". */
export function resumenDetalle(
  renglones: Pick<RenglonDetalle, 'estado' | 'resultado'>[],
  extras: number,
  factura: 'con' | 'sin' | null,
): string {
  if (renglones.length === 0) return 'Sin productos';
  const bien = renglones.filter(renglonEnOrden).length;
  const dif = renglones.filter(renglonConDiferencia).length;
  const sinMarcar = renglones.filter((r) => r.estado === 'pendiente' && !renglonConDiferencia(r)).length;
  const partes = [`${bien} de ${renglones.length} bien`];
  if (dif > 0) partes.push(dif === 1 ? '1 diferencia' : `${dif} diferencias`);
  if (sinMarcar > 0) partes.push(`${sinMarcar} sin marcar`);
  if (extras > 0) partes.push(extras === 1 ? '1 facturado sin pedir' : `${extras} facturados sin pedir`);
  if (factura === 'con') partes.push('con factura');
  else if (factura === 'sin') partes.push('sin factura');
  return partes.join(' · ');
}

// ---------------------------------------------------------------- Datos del QR de ARCA

const TIPOS_COMPROBANTE: Record<number, string> = {
  1: 'Factura A',
  2: 'Nota de débito A',
  3: 'Nota de crédito A',
  6: 'Factura B',
  7: 'Nota de débito B',
  8: 'Nota de crédito B',
  11: 'Factura C',
  12: 'Nota de débito C',
  13: 'Nota de crédito C',
  51: 'Factura M',
  52: 'Nota de débito M',
  53: 'Nota de crédito M',
};

/** { titulo: "Factura A", numero: "0003-00001234" } a partir de los datos del QR. */
export function describirComprobante(qr: Pick<DatosQr, 'tipoCmp' | 'ptoVta' | 'nroCmp'>): { titulo: string; numero: string } {
  return {
    titulo: TIPOS_COMPROBANTE[qr.tipoCmp] ?? `Comprobante tipo ${qr.tipoCmp}`,
    numero: `${String(qr.ptoVta).padStart(4, '0')}-${String(qr.nroCmp).padStart(8, '0')}`,
  };
}

// ---------------------------------------------------------------- Editar una entrega

export interface ItemActual {
  id: string;
  producto_id: string;
  cantidad_pedida: number;
}

export interface CambiosItems {
  insertar: ItemEntradaEntrega[];
  actualizar: { id: string; cantidad: number }[];
  borrar: string[];
}

/** Qué hay que insertar, actualizar y borrar para pasar de los renglones guardados a los deseados. */
export function diffItems(actuales: ItemActual[], deseados: ItemEntradaEntrega[]): CambiosItems {
  const queda = new Map(deseados.map((d) => [d.producto_id, d.cantidad]));
  const existentes = new Set(actuales.map((a) => a.producto_id));
  const cambios: CambiosItems = { insertar: [], actualizar: [], borrar: [] };
  for (const a of actuales) {
    const nueva = queda.get(a.producto_id);
    if (nueva === undefined) cambios.borrar.push(a.id);
    else if (Math.abs(nueva - a.cantidad_pedida) > 0.0005) cambios.actualizar.push({ id: a.id, cantidad: nueva });
  }
  for (const d of deseados) {
    if (!existentes.has(d.producto_id)) cambios.insertar.push(d);
  }
  return cambios;
}

/** Texto del botón de guardar de una entrega según cuántos productos lleva. */
export function textoProductos(n: number): string {
  return n === 0 ? 'Sin productos' : n === 1 ? '1 producto' : `${n} productos`;
}

// ---------------------------------------------------------------- Anotación del admin (012)

/** Largo máximo de la anotación (lo mismo que el check de la base). */
export const MAX_NOTA = 1000;

/** La anotación como se guarda: sin espacios de más en los bordes; vacía → null. */
export function limpiarNota(texto: string | null | undefined): string | null {
  const t = (texto ?? '').trim();
  if (!t) return null;
  if (t.length > MAX_NOTA) throw new ErrorApp('dato_invalido', `La anotación puede tener hasta ${MAX_NOTA} letras.`);
  return t;
}
