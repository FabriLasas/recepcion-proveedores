// Lógica pura de la recepción producto por producto (receptor): qué entregas ve en "Hoy", cuántos
// productos faltan, deslizar un renglón, validación de la hoja de problema, armado de los cambios
// que van a la cola y cómo se pliega a lo ya subido lo que sale de la cola. Sin Angular ni red.
import { parsearCantidad } from './catalogo.logica';
import type { Cambio, CambioNuevo, EstadoMarca, ItemLocal, ItemMarcable } from './cola.logica';
import { estadoLocal } from './cola.logica';
import type {
  EntregaDetalle,
  EntregaResumen,
  ItemDetalle,
  ProblemaDetalle,
  TipoProblemaEntrega,
  TipoProblemaItem,
} from './dominio';
import { TEXTO_PROBLEMA_ITEM, esAtrasada } from './entregas.logica';
import { cantidadConUnidad } from './formato';

/** Un renglón tal como lo ve el receptor: lo del servidor con lo que espera en la cola encima. */
export type ItemVista = ItemLocal<ItemDetalle>;

// ---------------------------------------------------------------- Hoy

/**
 * Lo que ve el receptor en "Hoy": las entregas de hoy (en el estado que estén) y las atrasadas que
 * siguen abiertas. Las de mañana y las cerradas de días anteriores no van. "Atrasada" se recalcula con
 * la fecha de hoy que se pasa (la lista puede haberse pedido antes de medianoche).
 */
export function paraHoy(entregas: EntregaResumen[], hoy: string): EntregaResumen[] {
  const salida: EntregaResumen[] = [];
  for (const e of entregas) {
    const atrasada = esAtrasada(e.fecha, e.estado, hoy);
    if (e.fecha === hoy || atrasada) salida.push({ ...e, atrasada });
  }
  return salida;
}

// ---------------------------------------------------------------- Progreso y botón "Escanear factura"

/** Cuántos renglones siguen sin marcar. */
export function contarFaltantes(items: { estado: EstadoMarca }[]): number {
  return items.filter((i) => i.estado === 'pendiente').length;
}

/** "Falta 1 producto" / "Faltan N productos". */
export function textoFaltan(n: number): string {
  return n === 1 ? 'Falta 1 producto' : `Faltan ${n} productos`;
}

/** El botón "Escanear factura" se habilita cuando no queda ningún renglón sin marcar. */
export function puedeEscanear(items: { estado: EstadoMarca }[]): boolean {
  return contarFaltantes(items) === 0;
}

// ---------------------------------------------------------------- Deslizar un renglón

/** Cuánto hay que arrastrar (px) para que el gesto cuente: un 30 % del ancho, entre 72 y 120. */
export function umbralDeslizar(ancho: number): number {
  return Math.min(120, Math.max(72, ancho * 0.3));
}

/** Arrastre mínimo (px) para decidir si el dedo va de costado o hacia arriba/abajo. */
export const HOLGURA_GESTO = 10;

/**
 * ¿El dedo va de costado (deslizar el renglón) o vertical (scrollear la lista)? null mientras no se movió
 * lo suficiente. Para ser horizontal tiene que ganarle claramente al movimiento vertical.
 */
export function intencionGesto(dx: number, dy: number): 'horizontal' | 'vertical' | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < HOLGURA_GESTO && ay < HOLGURA_GESTO) return null;
  return ax > ay * 1.5 ? 'horizontal' : ay >= ax ? 'vertical' : null;
}

export type Deslizado = 'ok' | 'problema' | null;

/** Velocidad (px/ms) a partir de la cual un "chicotazo" corto también cuenta. */
export const VELOCIDAD_CHICOTAZO = 0.5;

/**
 * Qué hizo el gesto al soltar: derecha = "Llegó bien", izquierda = problema, o nada. Cuenta si se pasó
 * del umbral, o si fue un chicotazo rápido de al menos 40 px.
 */
export function resolverDeslizar(dx: number, ancho: number, velocidad = 0): Deslizado {
  const largo = Math.abs(dx);
  const alcanza = largo >= umbralDeslizar(ancho) || (largo >= 40 && Math.abs(velocidad) >= VELOCIDAD_CHICOTAZO);
  if (!alcanza) return null;
  return dx > 0 ? 'ok' : 'problema';
}

export function pasoElUmbral(dx: number, ancho: number): boolean {
  return Math.abs(dx) >= umbralDeslizar(ancho);
}

/** Cuánto se corre el renglón con el dedo: sigue 1 a 1 hasta el umbral y después con resistencia, sin pasar el 55 % del ancho. */
export function desplazamientoDeslizar(dx: number, ancho: number): number {
  const umbral = umbralDeslizar(ancho);
  const tope = Math.max(umbral + 8, ancho * 0.55);
  const largo = Math.abs(dx);
  const visible = largo <= umbral ? largo : Math.min(tope, umbral + (largo - umbral) * 0.35);
  return Math.sign(dx) * visible;
}

// ---------------------------------------------------------------- Hoja de problema de un renglón

export const TIPOS_PROBLEMA_ITEM: readonly TipoProblemaItem[] = [
  'faltante',
  'cantidad_distinta',
  'mal_estado',
  'producto_equivocado',
  'otro',
];

export interface BorradorProblema {
  tipo: TipoProblemaItem | null;
  /** Lo que está escrito en el campo (con coma: "2,5"). */
  cantidad: string;
  comentario: string;
}

export interface ErroresProblema {
  tipo?: string;
  cantidad?: string;
  comentario?: string;
}

export interface MarcaProblema {
  tipo_problema: TipoProblemaItem;
  cantidad: number;
  comentario?: string;
}

/** 2.5 → "2,5" (sin separador de miles: es lo que `parsearCantidad` lee de vuelta). */
export function cantidadParaCampo(n: number): string {
  return String(Math.round(n * 1000) / 1000).replace('.', ',');
}

/**
 * Cómo arranca la hoja: con la cantidad pedida precargada y sin tipo; si el renglón ya tiene un problema,
 * con lo que se anotó.
 */
export function borradorInicial(item: {
  estado: EstadoMarca;
  cantidad_pedida: number;
  tipo_problema?: TipoProblemaItem | null;
  cantidad_recibida?: number | null;
  comentario?: string | null;
}): BorradorProblema {
  if (item.estado === 'problema' && item.tipo_problema) {
    const recibida = item.tipo_problema === 'faltante' ? item.cantidad_pedida : (item.cantidad_recibida ?? item.cantidad_pedida);
    return {
      tipo: item.tipo_problema,
      cantidad: cantidadParaCampo(recibida),
      comentario: item.comentario ?? '',
    };
  }
  return { tipo: null, cantidad: cantidadParaCampo(item.cantidad_pedida), comentario: '' };
}

/**
 * Las reglas de la base (`marcar_item`), para que la cola nunca reciba un `dato_invalido`:
 * hace falta un tipo; `faltante` deja la cantidad en 0; todo lo demás necesita la cantidad recibida (>= 0);
 * `otro` necesita comentario.
 */
export function validarProblemaItem(b: BorradorProblema): { errores: ErroresProblema; marca: MarcaProblema | null } {
  const errores: ErroresProblema = {};
  const comentario = b.comentario.trim();
  if (!b.tipo) {
    errores.tipo = 'Elegí qué pasó con este producto.';
    return { errores, marca: null };
  }
  let cantidad = 0;
  if (b.tipo !== 'faltante') {
    if (b.cantidad.trim() === '') {
      errores.cantidad = 'Poné cuánto llegó.';
    } else {
      const n = parsearCantidad(b.cantidad);
      if (n === null) errores.cantidad = 'La cantidad no es válida. Usá solo números, por ejemplo 2,5.';
      else cantidad = n;
    }
  }
  if (b.tipo === 'otro' && !comentario) errores.comentario = 'Contá qué pasó: en “Otro” el comentario es obligatorio.';
  if (Object.keys(errores).length) return { errores, marca: null };
  return {
    errores,
    marca: { tipo_problema: b.tipo, cantidad, ...(comentario ? { comentario } : {}) },
  };
}

/** "Faltante" · "Mal estado · llegaron 20 kg". Lo que se muestra debajo del producto marcado con problema. */
export function describirProblema(item: Pick<ItemDetalle, 'unidad' | 'tipo_problema' | 'cantidad_recibida'>): string {
  const tipo = item.tipo_problema ? TEXTO_PROBLEMA_ITEM[item.tipo_problema] : 'Problema';
  if (item.tipo_problema === 'faltante' || item.cantidad_recibida === null || item.cantidad_recibida === undefined) return tipo;
  const n = item.cantidad_recibida;
  return `${tipo} · ${n === 1 ? 'llegó' : 'llegaron'} ${cantidadConUnidad(n, item.unidad)}`;
}

// ---------------------------------------------------------------- Foto del problema

/** Lado mayor máximo de una foto de problema y calidad del JPEG (~300 KB por foto). */
export const LADO_MAXIMO_PX = 1600;
export const CALIDAD_JPEG = 0.8;

/** Tamaño al que se achica una imagen para que su lado mayor no pase de `maximo` (sin agrandar). */
export function tamanoReducido(ancho: number, alto: number, maximo = LADO_MAXIMO_PX): { ancho: number; alto: number } {
  const mayor = Math.max(ancho, alto);
  if (mayor <= maximo) return { ancho, alto };
  const f = maximo / mayor;
  return { ancho: Math.max(1, Math.round(ancho * f)), alto: Math.max(1, Math.round(alto * f)) };
}

// ---------------------------------------------------------------- Problema general de la entrega

export const OPCIONES_PROBLEMA_GENERAL: readonly { tipo: TipoProblemaEntrega; texto: string }[] = [
  { tipo: 'no_vino', texto: 'El proveedor no vino' },
  { tipo: 'fuera_horario', texto: 'Llegó fuera de horario' },
  { tipo: 'otro', texto: 'Otro' },
];

export interface ErroresGeneral {
  tipo?: string;
  comentario?: string;
}

/** `otro` necesita comentario (lo exige la base). Los demás lo admiten pero no lo piden. */
export function validarProblemaGeneral(
  tipo: TipoProblemaEntrega | null,
  comentario: string
): { errores: ErroresGeneral; problema: { tipo_problema: TipoProblemaEntrega; comentario: string | null } | null } {
  const texto = comentario.trim();
  if (!tipo) return { errores: { tipo: 'Elegí qué pasó.' }, problema: null };
  if (tipo === 'otro' && !texto) {
    return { errores: { comentario: 'Contá qué pasó: en “Otro” el comentario es obligatorio.' }, problema: null };
  }
  return { errores: {}, problema: { tipo_problema: tipo, comentario: texto || null } };
}

/** "El proveedor no vino" cierra la entrega: antes se pide confirmación. */
export function cierraLaEntrega(tipo: TipoProblemaEntrega): boolean {
  return tipo === 'no_vino';
}

// ---------------------------------------------------------------- Cambios para la cola

type Marcar = Extract<CambioNuevo, { tipo: 'marcar' }>;

export function cambioOk(id: string, itemId: string, entregaId: string, ahora: string): Marcar {
  return { id, tipo: 'marcar', item_id: itemId, entrega_id: entregaId, estado: 'ok', marcado_en: ahora };
}

export function cambioPendiente(id: string, itemId: string, entregaId: string, ahora: string): Marcar {
  return { id, tipo: 'marcar', item_id: itemId, entrega_id: entregaId, estado: 'pendiente', marcado_en: ahora };
}

export function cambioProblema(
  id: string,
  itemId: string,
  entregaId: string,
  marca: MarcaProblema,
  ahora: string,
  fotoLocal?: string | null
): Marcar {
  return {
    id,
    tipo: 'marcar',
    item_id: itemId,
    entrega_id: entregaId,
    estado: 'problema',
    tipo_problema: marca.tipo_problema,
    cantidad: marca.tipo_problema === 'faltante' ? 0 : marca.cantidad,
    ...(marca.comentario ? { comentario: marca.comentario } : {}),
    ...(fotoLocal ? { foto_local: fotoLocal } : {}),
    marcado_en: ahora,
  };
}

/**
 * El cambio que devuelve un renglón a como estaba antes de tocarlo ("Deshacer"): pendiente → pendiente,
 * ok → ok, problema → el mismo problema. (La foto de un problema ya subido no se puede restaurar: la base
 * la borra al marcar otra cosa.)
 */
export function cambioRestaurar(
  id: string,
  itemId: string,
  entregaId: string,
  anterior: ItemMarcable,
  ahora: string
): Marcar {
  if (anterior.estado === 'ok') return cambioOk(id, itemId, entregaId, ahora);
  if (anterior.estado === 'problema' && anterior.tipo_problema) {
    return cambioProblema(
      id,
      itemId,
      entregaId,
      {
        tipo_problema: anterior.tipo_problema as TipoProblemaItem,
        cantidad: anterior.cantidad_recibida ?? 0,
        ...(anterior.comentario ? { comentario: anterior.comentario } : {}),
      },
      ahora
    );
  }
  return cambioPendiente(id, itemId, entregaId, ahora);
}

/** "El proveedor no vino": el problema general y, a continuación, el cierre (la única entrega que cierra sin doble chequeo). */
export function cambiosNoVino(
  ids: { problema: string; cierre: string },
  entregaId: string,
  comentario: string | null,
  ahora: string
): CambioNuevo[] {
  return [
    { id: ids.problema, tipo: 'problema', entrega_id: entregaId, tipo_problema: 'no_vino', comentario },
    { id: ids.cierre, tipo: 'cerrar', entrega_id: entregaId, comentario: null, cerrado_en: ahora },
  ];
}

// ---------------------------------------------------------------- Lo que se ve de los problemas generales

export interface ProblemaVista extends ProblemaDetalle {
  /** Todavía está en el teléfono, sin subir. */
  sinSubir: boolean;
}

/** Problemas generales del servidor más los que esperan en la cola (en orden). */
export function problemasVista(
  servidor: ProblemaDetalle[],
  cola: Cambio[],
  entregaId: string,
  usuarioId?: string
): ProblemaVista[] {
  const propios = cola.filter(
    (c): c is Extract<Cambio, { tipo: 'problema' }> =>
      c.tipo === 'problema' && c.entrega_id === entregaId && (usuarioId === undefined || c.usuario_id === usuarioId)
  );
  return [
    ...servidor.map((p) => ({ ...p, sinSubir: false })),
    ...propios.map((c) => ({
      id: c.id,
      tipo: c.tipo_problema,
      comentario: c.comentario,
      creado_por: null,
      creado_en: '',
      sinSubir: true,
    })),
  ];
}

// ---------------------------------------------------------------- Plegar a lo ya subido

/**
 * Cuando un cambio sale de la cola porque el servidor lo aceptó, hasta que llegue la recarga la pantalla
 * volvería a mostrar los datos viejos (el renglón "se desmarcaría" un instante). Para evitarlo, lo que
 * salió se aplica sobre los datos del servidor que ya tenemos, igual que lo dejó la base.
 */
export function plegarConfirmados(base: EntregaDetalle, confirmados: Cambio[], ahora: string): EntregaDetalle {
  const marcas = confirmados.filter((c): c is Extract<Cambio, { tipo: 'marcar' }> => c.tipo === 'marcar');
  let estado = base.estado;
  let items = base.items;
  if (marcas.length) {
    const aplicado = estadoLocal({ items: base.items }, marcas, base.id).items;
    items = aplicado.map((i) => {
      const { sinSubir, foto_local, ...resto } = i;
      void sinSubir;
      void foto_local;
      const cambio = marcas.find((m) => m.item_id === i.id);
      // La base guarda la foto solo en el mismo envío y no devuelve su URL: hasta la recarga no hay miniatura.
      return cambio ? { ...resto, foto_url: null, marcado_en: cambio.marcado_en } : resto;
    });
  }
  const nuevos = confirmados.filter(
    (c): c is Extract<Cambio, { tipo: 'problema' }> => c.tipo === 'problema' && !base.problemas.some((p) => p.id === c.id)
  );
  const problemas = nuevos.length
    ? [
        ...base.problemas,
        ...nuevos.map((c): ProblemaDetalle => ({ id: c.id, tipo: c.tipo_problema, comentario: c.comentario, creado_por: null, creado_en: ahora })),
      ]
    : base.problemas;
  if (estado === 'programada' && (nuevos.length || marcas.some((m) => m.estado !== 'pendiente'))) estado = 'en_recepcion';
  let cerrada_en = base.cerrada_en;
  const cierre = confirmados.find((c): c is Extract<Cambio, { tipo: 'cerrar' }> => c.tipo === 'cerrar');
  if (cierre && problemas.some((p) => p.tipo === 'no_vino')) {
    estado = 'cerrada_con_diferencias';
    cerrada_en = cierre.cerrado_en;
  }
  return { ...base, estado, items, problemas, cerrada_en };
}
