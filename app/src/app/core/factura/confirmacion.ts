// Segundo chequeo del doble chequeo: lo que el receptor confirma de lo que leyó el
// teléfono, lo que agrega a mano, y lo que va a la cola al cerrar. Código puro, sin Angular ni red: la
// pantalla de confirmación solo guarda un `EstadoConfirmacion` y lo cambia con estas funciones.
import { parsearCantidad } from '../catalogo.logica';
import type { CambioNuevo } from '../cola.logica';
import { comparar, contarDiferencias } from './comparar';
import { cantidadDeFila, claveAlias, esFactura, extraDesdeFila, filasSinAsignar } from './emparejar';
import type { Comparacion, Confianza, Confirmado, DatosQr, Emparejado, Extra, Fila, ItemEntrega, Propuesta, Unidad } from './tipos';

const TOLERANCIA = 0.001;

/** Lo que el receptor decidió de cada producto: `null` = todavía por revisar. */
export type Decisiones = Record<string, Confirmado | null>;

export interface EstadoConfirmacion {
  items: ItemEntrega[];
  filas: Fila[];
  /** Una por renglón de la entrega, en el mismo orden (se reemplaza al elegir un renglón a mano). */
  propuestas: Propuesta[];
  decisiones: Decisiones;
  extras: Extra[];
  /** Índices de filas que el receptor marcó como "Ignorar" (encabezados, totales…). */
  ignoradas: number[];
  /**
   * Renglones que el receptor eligió a mano para un producto, en orden (uno por producto: la última elección).
   * El alias NO se guarda al elegir: se guarda al confirmar el cierre, con `aliasAlCerrar`.
   */
  elecciones: Eleccion[];
}

/** Una elección a mano: el producto y el texto de alias de la fila elegida (`textoAlias`). */
export interface Eleccion {
  item_id: string;
  producto_id: string;
  texto: string;
}

/** Comparación completa, tal como se muestra y se manda: con la cuenta de diferencias para el aviso. */
export type ComparacionCierre = Comparacion & { diferencias: number };

// ---------------------------------------------------------------- Lo recibido y la regla de confirmación sola

/** Lo recibido: lo pedido si el renglón llegó bien; si no, lo que anotó el receptor. */
export function recibidaDe(item: ItemEntrega): number {
  return item.estado === 'ok' ? item.cantidad_pedida : (item.cantidad_recibida ?? 0);
}

/**
 * Un producto queda confirmado solo si la lectura es `alta` Y la cantidad propuesta es igual a
 * la recibida. Una diferencia nunca se confirma sola, aunque la lectura sea segura.
 */
export function seAutoConfirma(item: ItemEntrega, p: Propuesta): boolean {
  return p.confianza === 'alta' && p.cantidad !== null && Math.abs(p.cantidad - recibidaDe(item)) <= TOLERANCIA;
}

/**
 * Arranca la confirmación con lo que leyó el teléfono. `extrasPrevios` = los de una lectura anterior (al
 * reescanear o sumar páginas): se conservan los cargados a mano; los que salieron de un renglón se descartan
 * porque los índices de las filas cambian. `eleccionesPrevias` (las elecciones a mano de esa lectura anterior) se
 * conservan: van por texto, no por índice, y al cerrar valen si la lectura nueva asigna una fila con ese texto.
 */
export function iniciar(
  items: ItemEntrega[],
  filas: Fila[],
  propuestas: Propuesta[],
  extrasPrevios: Extra[] = [],
  eleccionesPrevias: Eleccion[] = []
): EstadoConfirmacion {
  const decisiones: Decisiones = {};
  for (const it of items) {
    const p = propuestas.find((x) => x.item_id === it.id);
    decisiones[it.id] = p && seAutoConfirma(it, p) ? { item_id: it.id, cantidad: p.cantidad, origen: 'auto', filas: [...p.filas] } : null;
  }
  const elecciones = eleccionesPrevias.filter((x) => items.some((i) => i.id === x.item_id));
  return { items, filas, propuestas, decisiones, extras: extrasPrevios.filter((x) => x.fila === null), ignoradas: [], elecciones };
}

/** Cuántos productos falta resolver. Con alguno por revisar, "Continuar" no anda. */
export function porRevisar(e: EstadoConfirmacion): number {
  return e.items.filter((it) => !e.decisiones[it.id]).length;
}

export function puedeContinuar(e: EstadoConfirmacion): boolean {
  return porRevisar(e) === 0;
}

/** "Falta 1 por revisar" / "Faltan N por revisar". */
export function textoPorRevisar(n: number): string {
  return n === 1 ? 'Falta 1 por revisar' : `Faltan ${n} por revisar`;
}

export function propuestaDe(e: EstadoConfirmacion, itemId: string): Propuesta {
  return e.propuestas.find((p) => p.item_id === itemId) ?? { item_id: itemId, filas: [], cantidad: null, confianza: null };
}

// ---------------------------------------------------------------- Las respuestas del receptor

/** *Confirmar*: la cantidad leída, a mano. No existe si no se leyó ninguna cantidad. */
export function confirmarPropuesta(p: Propuesta): Confirmado | null {
  if (p.cantidad === null) return null;
  return { item_id: p.item_id, cantidad: p.cantidad, origen: 'manual', filas: [...p.filas] };
}

/** *Corregir cantidad*: lo que escribió el receptor (lo que dice la factura). */
export function corregirCantidad(p: Propuesta, cantidad: number): Confirmado {
  return { item_id: p.item_id, cantidad, origen: 'manual', filas: [...p.filas] };
}

/** *No está en la factura*. */
export function noEstaEnLaFactura(itemId: string): Confirmado {
  return { item_id: itemId, cantidad: null, origen: 'manual', filas: [] };
}

/** Fija (o con `null`, vuelve a dejar por revisar) la decisión de un producto. */
export function decidir(e: EstadoConfirmacion, itemId: string, c: Confirmado | null): EstadoConfirmacion {
  return { ...e, decisiones: { ...e.decisiones, [itemId]: c } };
}

/** La cantidad facturada que escribe el receptor al corregir: >= 0, con coma o punto. */
export function validarCantidadFactura(texto: string): { cantidad: number | null; error: string | null } {
  if (texto.trim() === '') return { cantidad: null, error: 'Poné cuánto dice la factura.' };
  const n = parsearCantidad(texto);
  if (n === null) return { cantidad: null, error: 'La cantidad no es válida. Usá solo números, por ejemplo 2,5.' };
  return { cantidad: n, error: null };
}

// ---------------------------------------------------------------- Elegir un renglón a mano

/**
 * Alias que se guarda al elegir un renglón a mano: la clave de la fila (`claveAlias`), la misma
 * con la que `emparejar` reconoce la fila la próxima vez.
 */
export function textoAlias(textoFila: string): string {
  return claveAlias(textoFila).join(' ');
}

const ORDEN: Record<Confianza, number> = { baja: 0, media: 1, alta: 2 };
const menor = (a: Confianza, b: Confianza): Confianza => (ORDEN[a] <= ORDEN[b] ? a : b);

/** Propuesta de un producto a partir de ciertas filas (paso 4 de `proponer`, fila por fila, y se suman). */
function propuestaConFilas(item: ItemEntrega, filas: Fila[], confianzaNombre: Confianza): Propuesta {
  if (filas.length === 0) return { item_id: item.id, filas: [], cantidad: null, confianza: null };
  const partes = filas.map((f) => cantidadDeFila(item, f, confianzaNombre));
  const cantidad = partes.some((p) => p.cantidad === null)
    ? null
    : Math.round(partes.reduce((s, p) => s + (p.cantidad ?? 0), 0) * 1000) / 1000;
  const confianza = partes.map((p) => p.confianza).reduce(menor);
  return { item_id: item.id, filas: filas.map((f) => f.indice), cantidad, confianza: filas.length > 1 ? menor(confianza, 'media') : confianza };
}

/**
 * El receptor eligió la fila `indice` para el producto `itemId` (desde el producto o desde "Renglones sin
 * asignar"). Reemplaza su propuesta con la cantidad de esa fila (mismo paso 4 de `proponer`; el nombre lo
 * confirmó el receptor, así que cuenta como `alta`) y, si da igual a lo recibido, lo deja confirmado (a mano).
 * Si la fila era de otro producto, se la saca y ese vuelve a revisarse. Si era un extra o estaba ignorada,
 * deja de serlo.
 */
export function asignarFila(e: EstadoConfirmacion, itemId: string, indice: number): { estado: EstadoConfirmacion; autoConfirmado: boolean } {
  const item = e.items.find((i) => i.id === itemId);
  const fila = e.filas.find((f) => f.indice === indice);
  if (!item || !fila) return { estado: e, autoConfirmado: false };

  const decisiones: Decisiones = { ...e.decisiones };
  const propuestas = e.propuestas.map((p) => {
    if (p.item_id === itemId || !p.filas.includes(indice)) return p;
    const otro = e.items.find((i) => i.id === p.item_id);
    const resto = e.filas.filter((f) => f.indice !== indice && p.filas.includes(f.indice));
    if (decisiones[p.item_id]?.filas.includes(indice) || decisiones[p.item_id]?.origen === 'auto') decisiones[p.item_id] = null;
    return otro ? propuestaConFilas(otro, resto, 'media') : { ...p, filas: p.filas.filter((j) => j !== indice) };
  });
  for (const [id, d] of Object.entries(decisiones)) {
    if (id !== itemId && d?.filas.includes(indice)) decisiones[id] = null;
  }

  const nueva = propuestaConFilas(item, [fila], 'alta');
  const i = propuestas.findIndex((p) => p.item_id === itemId);
  if (i >= 0) propuestas[i] = nueva;
  else propuestas.push(nueva);

  const autoConfirmado = seAutoConfirma(item, nueva);
  decisiones[itemId] = autoConfirmado ? { item_id: itemId, cantidad: nueva.cantidad, origen: 'manual', filas: [...nueva.filas] } : null;

  // Se anota la elección (la última por producto) para guardar el alias recién al cerrar.
  const texto = textoAlias(fila.texto);
  const elecciones = (e.elecciones ?? []).filter((x) => x.item_id !== itemId);
  if (texto) elecciones.push({ item_id: itemId, producto_id: item.producto_id, texto });

  return {
    estado: {
      ...e,
      elecciones,
      propuestas,
      decisiones,
      extras: e.extras.filter((x) => x.fila !== indice),
      ignoradas: e.ignoradas.filter((j) => j !== indice),
    },
    autoConfirmado,
  };
}

/**
 * Los alias a guardar al confirmar el cierre: de las elecciones a mano, las que siguen en pie en
 * las asignaciones finales (la decisión del producto incluye una fila con ese texto; "No está en la factura" o
 * un renglón que pasó a otro producto no cuentan). Uno por producto (la última elección) y, si dos productos
 * quedaron con el mismo texto, gana la última elección.
 */
export function aliasAlCerrar(e: EstadoConfirmacion): { producto_id: string; texto: string }[] {
  const vigentes = (e.elecciones ?? []).filter((x) => {
    const d = e.decisiones[x.item_id];
    return !!d && d.filas.some((j) => {
      const f = e.filas.find((y) => y.indice === j);
      return !!f && textoAlias(f.texto) === x.texto;
    });
  });
  const r: { producto_id: string; texto: string }[] = [];
  for (let k = vigentes.length - 1; k >= 0; k--) {
    const x = vigentes[k];
    if (r.some((y) => y.producto_id === x.producto_id || y.texto === x.texto)) continue;
    r.unshift({ producto_id: x.producto_id, texto: x.texto });
  }
  return r;
}

// ---------------------------------------------------------------- Renglones sin asignar

/** "Renglones de la factura sin asignar": filas con números que no son de ningún producto, ni extras, ni ignoradas. */
export function filasLibres(e: EstadoConfirmacion): Fila[] {
  const deExtras = new Set(e.extras.map((x) => x.fila).filter((j): j is number => j !== null));
  return filasSinAsignar(e.filas, e.propuestas).filter((f) => !deExtras.has(f.indice) && !e.ignoradas.includes(f.indice));
}

export function ignorarFila(e: EstadoConfirmacion, indice: number): EstadoConfirmacion {
  return e.ignoradas.includes(indice) ? e : { ...e, ignoradas: [...e.ignoradas, indice] };
}

export function volverAConsiderar(e: EstadoConfirmacion, indice: number): EstadoConfirmacion {
  return { ...e, ignoradas: e.ignoradas.filter((j) => j !== indice) };
}

// ---------------------------------------------------------------- Extras ("Agregar algo de la factura")

/** Lo que se está escribiendo en la hoja del extra (la cantidad como texto, tal cual el campo). */
export interface BorradorExtra {
  nombre: string;
  /** La unidad es obligatoria; `null` = el receptor todavía no la eligió. */
  unidad: Unidad | null;
  cantidad: string;
  producto_id: string | null;
  fila: number | null;
}

export type ErroresExtra = Partial<Record<'nombre' | 'unidad' | 'cantidad', string>>;

const paraCampo = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',');

/** "Es algo que no estaba en el pedido": precargado con lo que dice la fila (la unidad puede faltar). */
export function borradorDesdeFila(f: Fila): BorradorExtra {
  const x = extraDesdeFila(f);
  return { nombre: x.nombre, unidad: x.unidad, cantidad: x.cantidad === null ? '' : paraCampo(x.cantidad), producto_id: null, fila: f.indice };
}

/** Un producto del catálogo del proveedor (que no estaba en el pedido): nombre y unidad del catálogo. */
export function borradorDesdeProducto(p: { id: string; nombre: string; unidad: Unidad }, cantidad = '', fila: number | null = null): BorradorExtra {
  return { nombre: p.nombre, unidad: p.unidad, cantidad, producto_id: p.id, fila };
}

/** Un extra editado vuelve a la hoja. */
export function borradorDeExtra(x: Extra): BorradorExtra {
  return { nombre: x.nombre, unidad: x.unidad, cantidad: paraCampo(x.cantidad), producto_id: x.producto_id, fila: x.fila };
}

export function validarExtra(b: BorradorExtra): { errores: ErroresExtra; extra: Extra | null } {
  const errores: ErroresExtra = {};
  const nombre = b.nombre.trim().replace(/\s+/g, ' ');
  if (!nombre) errores.nombre = 'Escribí qué producto es.';
  if (!b.unidad) errores.unidad = 'Elegí la unidad.';
  let cantidad = 0;
  if (b.cantidad.trim() === '') errores.cantidad = 'Poné cuánto dice la factura.';
  else {
    const n = parsearCantidad(b.cantidad);
    if (n === null) errores.cantidad = 'La cantidad no es válida. Usá solo números, por ejemplo 2,5.';
    else if (n <= 0) errores.cantidad = 'Tiene que ser más que 0.';
    else cantidad = n;
  }
  if (Object.keys(errores).length || !b.unidad) return { errores, extra: null };
  return { errores, extra: { nombre, unidad: b.unidad, cantidad, producto_id: b.producto_id, fila: b.fila, origen: 'manual' } };
}

/** Agrega un extra al final o, con `en`, reemplaza el de esa posición (editar). */
export function agregarExtra(e: EstadoConfirmacion, x: Extra, en?: number): EstadoConfirmacion {
  if (en === undefined || en < 0 || en >= e.extras.length) return { ...e, extras: [...e.extras, x] };
  return { ...e, extras: e.extras.map((y, i) => (i === en ? x : y)) };
}

export function quitarExtra(e: EstadoConfirmacion, en: number): EstadoConfirmacion {
  return { ...e, extras: e.extras.filter((_, i) => i !== en) };
}

// ---------------------------------------------------------------- Advertencias

export interface Advertencia {
  tipo: 'no_factura' | 'cuit' | 'ya_usada';
  titulo: string;
  texto: string;
}

const diaMes = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}` : iso;
};

/**
 * ¿El papel escaneado vale como comprobante? Siempre, si el proveedor llega con remito; también si no se leyó
 * nada (el receptor confirma a mano mirando el papel). Si no, tiene que parecer una factura o un remito.
 */
export function comprobanteValido(texto: string, qr: DatosQr | null, sinTexto: boolean, llegaConRemito: boolean): boolean {
  if (llegaConRemito) return true;
  if (sinTexto && !qr) return true;
  return esFactura(texto, qr);
}

/** Lo que hay que mirar antes de comparar (cada una se acepta con "Usar igual" o se reescanea). */
export function advertencias(esFactura: boolean, cuitCoincide: boolean | null, yaUsada: string | null): Advertencia[] {
  const r: Advertencia[] = [];
  if (!esFactura) {
    r.push({ tipo: 'no_factura', titulo: 'No parece una factura', texto: 'No encontramos el QR de ARCA ni las palabras “factura”, “remito” o “comprobante”.' });
  }
  if (cuitCoincide === false) {
    r.push({ tipo: 'cuit', titulo: '¿Es la factura correcta?', texto: 'El CUIT de la factura no es el de este proveedor.' });
  }
  if (yaUsada) {
    r.push({
      tipo: 'ya_usada',
      titulo: `Esta factura ya se usó en la entrega del ${diaMes(yaUsada)}`,
      texto: 'Si es otra copia de la misma factura, reescaneá la que corresponde.',
    });
  }
  return r;
}

// ---------------------------------------------------------------- Comparación y cola

/** Lo que el receptor confirmó, en el orden de la entrega. Con algún producto por revisar es un error de programación. */
export function emparejadoDe(e: EstadoConfirmacion): Emparejado {
  const confirmados = e.items.map((it) => {
    const d = e.decisiones[it.id];
    if (!d) throw new Error(`producto sin revisar: ${it.id}`);
    return { ...d, item_id: it.id };
  });
  return { confirmados, extras: [...e.extras] };
}

/** La comparación que se muestra (y la misma que se manda), con la cuenta de diferencias del aviso. */
export function comparacionDe(e: EstadoConfirmacion, cuitCoincide: boolean | null, esFactura: boolean): ComparacionCierre {
  const c = comparar(e.items, emparejadoDe(e), cuitCoincide, esFactura);
  return { ...c, diferencias: contarDiferencias(c) };
}

const limpiarComentario = (c: string) => c.trim() || null;

interface DatosFactura {
  ids: { factura: string; cierre: string };
  entregaId: string;
  /** Rutas de las páginas en el teléfono. */
  paginas: string[];
  qr: DatosQr | null;
  texto: string;
  comentario: string;
  /** Hora (ISO) en que el receptor tocó "cerrar". */
  ahora: string;
}

/** "Confirmar cierre": la factura leída con su emparejado y su comparación, y después el cierre (en ese orden). */
export function cambiosCierre(o: DatosFactura & { emparejado: Emparejado; comparacion: ComparacionCierre }): CambioNuevo[] {
  return [
    {
      id: o.ids.factura,
      tipo: 'factura',
      entrega_id: o.entregaId,
      paginas_locales: [...o.paginas],
      estado: 'leida',
      qr: o.qr,
      texto_ocr: o.texto,
      emparejado: o.emparejado,
      comparacion: o.comparacion,
    },
    { id: o.ids.cierre, tipo: 'cerrar', entrega_id: o.entregaId, comentario: limpiarComentario(o.comentario), cerrado_en: o.ahora },
  ];
}

/** "Cerrar sin lectura": la factura `sin_lectura` (sin emparejado ni comparación) y el cierre. */
export function cambiosSinLectura(o: DatosFactura): CambioNuevo[] {
  return [
    {
      id: o.ids.factura,
      tipo: 'factura',
      entrega_id: o.entregaId,
      paginas_locales: [...o.paginas],
      estado: 'sin_lectura',
      qr: o.qr,
      texto_ocr: o.texto,
      emparejado: null,
      comparacion: null,
    },
    { id: o.ids.cierre, tipo: 'cerrar', entrega_id: o.entregaId, comentario: limpiarComentario(o.comentario), cerrado_en: o.ahora },
  ];
}
