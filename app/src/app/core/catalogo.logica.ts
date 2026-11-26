// Lógica pura del catálogo: CUIT, validaciones, cantidades del stepper y alias pendientes de subir.
import type { Producto, ProductoEntrada, ProveedorEntrada } from './dominio';
import type { Unidad } from './factura/tipos';

// ---------------------------------------------------------------- CUIT

/** Deja solo los dígitos: "30-71234567-8" → "30712345678". */
export function limpiarCuit(texto: string): string {
  return texto.replace(/\D/g, '');
}

export interface ResultadoCuit {
  ok: boolean;
  /** CUIT listo para guardar (11 dígitos), o null si está vacío o no es válido. */
  cuit: string | null;
  error?: string;
}

/**
 * El CUIT es opcional; si está, la base exige 11 dígitos (`cuit ~ '^\d{11}$'`).
 * No se verifica el dígito verificador: la base tampoco, y un CUIT de prueba no tiene por qué cerrar.
 */
export function validarCuit(texto: string | null | undefined): ResultadoCuit {
  const crudo = (texto ?? '').trim();
  if (crudo === '') return { ok: true, cuit: null };
  if (/[^\d\s-]/.test(crudo)) return { ok: false, cuit: null, error: 'El CUIT lleva solo números (y guiones).' };
  const cuit = limpiarCuit(crudo);
  if (cuit.length !== 11) {
    return { ok: false, cuit: null, error: `El CUIT tiene que tener 11 números; este tiene ${cuit.length}.` };
  }
  return { ok: true, cuit };
}

/** "30712345678" → "30-71234567-8". Si no tiene 11 dígitos lo devuelve tal cual. */
export function formatearCuit(cuit: string | null | undefined): string {
  if (!cuit) return '';
  return /^\d{11}$/.test(cuit) ? `${cuit.slice(0, 2)}-${cuit.slice(2, 10)}-${cuit.slice(10)}` : cuit;
}

// ---------------------------------------------------------------- Validación de formularios

export type ErroresProveedor = Partial<Record<'nombre' | 'cuit', string>>;

/** Errores por campo (vacío = válido) y el proveedor ya limpio para guardar. */
export function validarProveedor(p: ProveedorEntrada): { errores: ErroresProveedor; limpio: ProveedorEntrada } {
  const errores: ErroresProveedor = {};
  const nombre = p.nombre.trim();
  if (!nombre) errores.nombre = 'Poné el nombre del proveedor.';
  const cuit = validarCuit(p.cuit);
  if (!cuit.ok) errores.cuit = cuit.error;
  const vacioANull = (s: string | null | undefined) => (s?.trim() ? s.trim() : null);
  return {
    errores,
    limpio: { ...p, nombre, cuit: cuit.cuit, telefono: vacioANull(p.telefono), nota: vacioANull(p.nota) },
  };
}

export type ErroresProducto = Partial<Record<'nombre' | 'unidad', string>>;

export function validarProducto(
  p: Pick<ProductoEntrada, 'nombre' | 'unidad'> & { id?: string },
  existentes: Pick<Producto, 'id' | 'nombre' | 'activo'>[]
): { errores: ErroresProducto; nombre: string } {
  const errores: ErroresProducto = {};
  const nombre = p.nombre.trim().replace(/\s+/g, ' ');
  if (!nombre) errores.nombre = 'Poné el nombre del producto.';
  else if (existentes.some((e) => e.id !== p.id && e.activo && e.nombre.toLowerCase() === nombre.toLowerCase())) {
    errores.nombre = 'Ya hay un producto con ese nombre.';
  }
  if (!p.unidad) errores.unidad = 'Elegí la unidad.';
  return { errores, nombre };
}

// ---------------------------------------------------------------- Cantidades (stepper)

const TOPE_CANTIDAD = 999999;

/** De a cuánto sube y baja el stepper de cada unidad. */
export function pasoDe(unidad: Unidad): number {
  switch (unidad) {
    case 'kg':
    case 'litro':
      return 0.5;
    case 'g':
      return 100;
    default:
      return 1;
  }
}

const redondear3 = (n: number) => Math.round(n * 1000) / 1000;

/** Suma (dir = 1) o resta (dir = -1) un paso, sin bajar de 0 ni pasar el tope. */
export function ajustarCantidad(cantidad: number, dir: 1 | -1, unidad: Unidad): number {
  const siguiente = redondear3((Number.isFinite(cantidad) ? cantidad : 0) + dir * pasoDe(unidad));
  return Math.min(TOPE_CANTIDAD, Math.max(0, siguiente));
}

/**
 * Lo que el usuario escribió en el campo de cantidad: "2,5" y "2.5" valen lo mismo. Devuelve null si
 * no es un número válido (>= 0). Máximo 3 decimales (numeric(12,3)).
 */
export function parsearCantidad(texto: string): number | null {
  const t = texto.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = redondear3(Number(t));
  return n <= TOPE_CANTIDAD ? n : null;
}

// ---------------------------------------------------------------- Mantener apretado

/** Cuántos ms esperar antes de la repetición número `n` (0 = la primera, tras apretar un rato). Acelera. */
export function intervaloRepeticion(n: number): number {
  if (n <= 0) return 450;
  if (n < 5) return 180;
  if (n < 12) return 100;
  return 55;
}

// ---------------------------------------------------------------- Alias pendientes (sin señal)

export interface AliasPendiente {
  proveedor_id: string;
  producto_id: string;
  texto: string; // ya normalizado
}

/** Agrega un alias a la lista de pendientes sin repetir (mismo proveedor y texto: gana el último producto). */
export function agregarPendiente(lista: AliasPendiente[], nuevo: AliasPendiente): AliasPendiente[] {
  const mismo = (a: AliasPendiente) => a.proveedor_id === nuevo.proveedor_id && a.texto === nuevo.texto;
  return [...lista.filter((a) => !mismo(a)), nuevo];
}

/** Lo que sigue pendiente después de un intento: se saca lo que subió. */
export function quitarSubidos(lista: AliasPendiente[], subidos: AliasPendiente[]): AliasPendiente[] {
  return lista.filter((a) => !subidos.some((s) => s.proveedor_id === a.proveedor_id && s.texto === a.texto));
}

/**
 * Los alias con los que se lee una factura: los de la base (o los últimos guardados, sin señal) más los que
 * el receptor eligió sin señal y todavía no subieron. A igual texto gana el pendiente (es el más nuevo).
 */
export function aliasParaLeer(
  guardados: { producto_id: string; texto: string }[],
  pendientes: AliasPendiente[],
  proveedorId: string
): { producto_id: string; texto: string }[] {
  const propios = pendientes.filter((a) => a.proveedor_id === proveedorId).map((a) => ({ producto_id: a.producto_id, texto: a.texto }));
  return [...guardados.filter((g) => !propios.some((p) => p.texto === g.texto)), ...propios];
}
