/**
 * Lógica pura de la cola offline (sin Angular, sin red, sin disco): qué se guarda, en qué orden
 * se manda y qué se hace con cada respuesta. El servicio (cola.service.ts) la usa y hace el resto.
 *
 * Reglas:
 *  - Dentro de una entrega la cola es FIFO estricta: una factura o un cierre dependen de lo que se
 *    marcó antes. Entre entregas no: si el primer cambio de una entrega está esperando un reintento,
 *    las otras entregas siguen subiendo (un cambio trabado nunca frena toda la cola).
 *  - Un `marcar` nuevo del mismo renglón reemplaza, en su mismo lugar, al que todavía no se mandó
 *    (solo importa lo último). Factura y cierre nunca se reemplazan.
 *  - Cada cambio guarda el usuario que lo hizo: solo se manda lo del usuario en sesión.
 *  - Si el servidor rechaza un cambio por una razón que no se arregla reintentando, se descarta y se
 *    avisa. Un `dato_invalido` en un marcar o un problema saca solo ese cambio; cualquier otro rechazo
 *    (entrega cerrada o reabierta, faltan renglones, una factura o un cierre inválidos) saca todo lo
 *    de esa entrega (el receptor tiene que revisarla). Lo que puede ser pasajero (sin señal, sesión por
 *    renovar, error desconocido) nunca se descarta solo: se reintenta, y desde la 5.ª falla el
 *    receptor puede descartarlo a mano ("Descartar este cambio").
 */
import type { DatosQr, Comparacion, Emparejado } from './factura/tipos';
import type { ErrorApp } from './errores';

export type EstadoMarca = 'ok' | 'problema' | 'pendiente';

export type CambioMarcar = {
  id: string;
  /** Usuario que hizo el cambio: solo se manda cuando ese usuario está en sesión. */
  usuario_id: string;
  tipo: 'marcar';
  item_id: string;
  entrega_id: string;
  estado: EstadoMarca;
  tipo_problema?: string;
  cantidad?: number;
  comentario?: string;
  /** Ruta de la foto en el teléfono (Directory.Data). Se sube a `problemas/<entrega_id>/<id>.jpg`. */
  foto_local?: string;
  /** Hora (ISO) en que el receptor tocó: el servidor no deja que una marca vieja pise a una nueva. */
  marcado_en: string;
};

export type CambioProblema = {
  id: string;
  /** Usuario que hizo el cambio: solo se manda cuando ese usuario está en sesión. */
  usuario_id: string;
  tipo: 'problema';
  entrega_id: string;
  tipo_problema: 'no_vino' | 'fuera_horario' | 'otro';
  comentario: string | null;
};

export type CambioFactura = {
  id: string;
  /** Usuario que hizo el cambio: solo se manda cuando ese usuario está en sesión. */
  usuario_id: string;
  tipo: 'factura';
  entrega_id: string;
  /** Rutas de las páginas en el teléfono. Se suben a `facturas/<entrega_id>/<id>-<n>.jpg` (n desde 1). */
  paginas_locales: string[];
  estado: 'leida' | 'sin_lectura';
  qr: DatosQr | null;
  texto_ocr: string;
  emparejado: Emparejado | null;
  comparacion: (Comparacion & { diferencias: number }) | null;
};

export type CambioCerrar = {
  id: string;
  /** Usuario que hizo el cambio: solo se manda cuando ese usuario está en sesión. */
  usuario_id: string;
  tipo: 'cerrar';
  entrega_id: string;
  comentario: string | null;
  /** Hora (ISO) en que el receptor tocó "cerrar": se manda como `p_cerrado_en`. */
  cerrado_en: string;
};

export type Cambio = CambioMarcar | CambioProblema | CambioFactura | CambioCerrar;

/** Un cambio tal como lo arma la pantalla: el servicio le pone el `usuario_id` de la sesión. */
export type CambioNuevo = Cambio extends infer C ? (C extends Cambio ? Omit<C, 'usuario_id'> : never) : never;

export type Resolucion = 'ok' | 'descartar' | 'reintentar';

/**
 * Agrega un cambio al final. Un `marcar` reemplaza, EN SU MISMO LUGAR, al `marcar` del mismo renglón
 * y del mismo usuario que siga esperando en la cola, salvo el que se está enviando ahora mismo
 * (`enVuelo`): ese ya salió y no se puede retirar. En su lugar y no al final: así nunca queda
 * detrás de un `cerrar` que el receptor tocó después.
 */
export function encolar(cola: Cambio[], c: Cambio, enVuelo?: string | null): Cambio[] {
  if (c.tipo !== 'marcar') return [...cola, c];
  const mismo = (x: Cambio) =>
    x.tipo === 'marcar' &&
    x.item_id === c.item_id &&
    x.entrega_id === c.entrega_id &&
    x.usuario_id === c.usuario_id &&
    x.id !== enVuelo;
  const i = cola.findIndex(mismo);
  if (i < 0) return [...cola, c];
  const nueva = cola.map((x, j) => (j === i ? c : x));
  return nueva.filter((x, j) => j === i || !mismo(x)); // por si había más de uno esperando
}

/**
 * El próximo cambio a mandar, o null si no hay. Con `usuarioId`, solo cuenta lo de ese usuario: lo de
 * otros se queda en la cola sin tocarse hasta que ellos entren.
 *
 * Es el primer cambio de la entrega más vieja (la de su primer cambio en la cola) cuyo primer cambio no
 * está `esperando` un reintento. Dentro de una entrega nada se adelanta (si su primero espera, la entrega
 * entera espera); otra entrega puede seguir mientras tanto.
 */
export function siguiente(cola: Cambio[], usuarioId?: string, esperando: (c: Cambio) => boolean = () => false): Cambio | null {
  const vistas = new Set<string>();
  for (const c of cola) {
    if (usuarioId !== undefined && c.usuario_id !== usuarioId) continue;
    if (vistas.has(c.entrega_id)) continue;
    vistas.add(c.entrega_id);
    if (!esperando(c)) return c;
  }
  return null;
}

/** Lo que hay en la cola de un usuario. */
export function delUsuario(cola: Cambio[], usuarioId: string): Cambio[] {
  return cola.filter((c) => c.usuario_id === usuarioId);
}

/**
 * Aplica el resultado de mandar un cambio: `ok` y `descartar` lo sacan; `reintentar` lo deja donde
 * estaba (sigue siendo el primero de su entrega: nada de esa entrega se manda fuera de orden).
 * Al descartar, el servicio saca además lo que diga `aDescartar`.
 */
export function resolver(cola: Cambio[], id: string, r: Resolucion): Cambio[] {
  if (r === 'reintentar') return [...cola];
  return cola.filter((c) => c.id !== id);
}

/**
 * ¿Reintentar más tarde o tirar el cambio?
 * Se reintentan la falta de señal, los errores que no sabemos explicar (servidor caído) y los de
 * permiso (`solo_admin`): con un token vencido que no se pudo renovar, la base ve un usuario anónimo
 * y contesta 42501, igual que si de verdad no tuviera permiso, y eso se arregla solo al renovarse
 * la sesión. Lo que la base rechazó a propósito (entrega cerrada o reabierta, datos inválidos,
 * faltan renglones) daría lo mismo cada vez.
 */
export function clasificarError(e: Pick<ErrorApp, 'codigo'>): 'descartar' | 'reintentar' {
  return e.codigo === 'sin_conexion' || e.codigo === 'desconocido' || e.codigo === 'solo_admin' ? 'reintentar' : 'descartar';
}

/**
 * Qué se lleva un rechazo del servidor. Un `dato_invalido` en un marcar o en un problema
 * general es de ese cambio solo (p. ej. el admin sacó ese renglón): lo demás de la entrega sigue. En una
 * factura o un cierre, y con cualquier otro rechazo (entrega cerrada o reabierta, faltan renglones,
 * falta la factura), la entrega cambió y se descarta todo lo de ella.
 */
export function alcanceDescarte(c: Cambio, codigo: ErrorApp['codigo']): 'cambio' | 'entrega' {
  return codigo === 'dato_invalido' && (c.tipo === 'marcar' || c.tipo === 'problema') ? 'cambio' : 'entrega';
}

/**
 * Los cambios que salen de la cola al descartar `c` (del mismo usuario, en el orden de la cola):
 *  - `cambio`: solo `c`;
 *  - `entrega`: todo lo de esa entrega;
 *  - `manual` ("Descartar este cambio"): `c` y, si es una factura, los cierres de esa entrega que esperan
 *    detrás (se confirmaron sobre esa factura: sin ella cerrarían otra cosa). Las marcas, los problemas y
 *    un cierre no arrastran nada.
 */
export function aDescartar(cola: Cambio[], c: Cambio, alcance: 'cambio' | 'entrega' | 'manual'): Cambio[] {
  const deLaEntrega = (x: Cambio) => x.entrega_id === c.entrega_id && x.usuario_id === c.usuario_id;
  if (alcance === 'entrega') return cola.filter(deLaEntrega);
  if (alcance === 'cambio' || c.tipo !== 'factura') return cola.filter((x) => x.id === c.id);
  const i = cola.findIndex((x) => x.id === c.id);
  return cola.filter((x, j) => x.id === c.id || (j > i && x.tipo === 'cerrar' && deLaEntrega(x)));
}

/** Saca de la cola todos los cambios de una entrega (con `usuarioId`, solo los de ese usuario). */
export function descartarEntrega(cola: Cambio[], entregaId: string, usuarioId?: string): Cambio[] {
  return cola.filter((c) => c.entrega_id !== entregaId || (usuarioId !== undefined && c.usuario_id !== usuarioId));
}

/**
 * ¿El storage rechazó la subida por la carpeta (RLS: 403 / "row-level security") o no la encontró (404 /
 * "not found")? Puede ser que la entrega ya no exista: el servicio lo confirma con una consulta antes de
 * descartar nada.
 */
export function rechazoDeArchivo(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { status?: unknown; statusCode?: unknown; message?: unknown; error?: unknown };
  const http = [Number(e.status), Number(e.statusCode)];
  if (http.includes(403) || http.includes(404)) return true;
  return /row-level security|not[ _]found/i.test(`${e.message ?? ''} ${e.error ?? ''}`);
}

/** Archivos locales que un cambio lleva (fotos y páginas): hay que borrarlos al terminar con él. */
export function archivosDe(c: Cambio): string[] {
  if (c.tipo === 'marcar') return c.foto_local ? [c.foto_local] : [];
  if (c.tipo === 'factura') return [...c.paginas_locales];
  return [];
}

/** Ruta en el storage de la foto de un `marcar` (bucket `problemas`). */
export const rutaFoto = (c: Pick<CambioMarcar, 'entrega_id' | 'id'>): string => `${c.entrega_id}/${c.id}.jpg`;

/** Rutas en el storage de las páginas de una factura (bucket `facturas`), numeradas desde 1. */
export const rutasPaginas = (c: Pick<CambioFactura, 'entrega_id' | 'id' | 'paginas_locales'>): string[] =>
  c.paginas_locales.map((_, i) => `${c.entrega_id}/${c.id}-${i + 1}.jpg`);

/**
 * ¿El storage contesta que el archivo ya estaba? Los nombres son deterministas por cambio y se sube
 * sin `upsert` (el receptor solo puede insertar): si ya existe es porque un intento anterior llegó
 * a subirlo, así que cuenta como subido. Storage responde HTTP 400 con statusCode "409",
 * "Duplicate" / "The resource already exists".
 */
export function yaExiste(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { status?: unknown; statusCode?: unknown; message?: unknown; error?: unknown };
  if (Number(e.status) === 409 || Number(e.statusCode) === 409) return true;
  return /already exists|duplicate/i.test(`${e.message ?? ''} ${e.error ?? ''}`);
}

/** Texto de la barra: "Sin conexión · N cambios por subir" ("1 cambio" en singular). */
export function textoSinConexion(n: number): string {
  return `Sin conexión · ${n} ${n === 1 ? 'cambio' : 'cambios'} por subir`;
}

// ---------------------------------------------------------------- Fallas y reintentos

/** Fallas seguidas de un mismo cambio (con error desconocido) a partir de las cuales se avisa con un error. */
export const LIMITE_FALLAS = 5;

/**
 * ¿Este error cuenta como una falla del cambio? Sí los que no sabemos explicar y los de permiso
 * (`solo_admin`); no la falta de señal (no es culpa del cambio) ni los rechazos que se descartan.
 */
export function cuentaComoFalla(codigo: ErrorApp['codigo']): boolean {
  return codigo === 'desconocido' || codigo === 'solo_admin';
}

/**
 * Fallas seguidas de un cambio tras un nuevo intento fallido. Un cambio nunca se descarta solo por fallar
 * muchas veces: son datos del receptor (desde la 5.ª, él puede descartarlo a mano). La falta de señal ni
 * suma ni borra lo que ya había.
 */
export function contarFalla(fallas: number, codigo: ErrorApp['codigo']): number {
  return cuentaComoFalla(codigo) ? fallas + 1 : fallas;
}

/** Cuánto esperar para el próximo intento automático tras la falla número `fallas`: 10 s, 30 s, 1 min y después cada 2 min. */
export function esperaReintento(fallas: number): number {
  const escala = [10_000, 30_000, 60_000];
  return escala[Math.max(fallas, 1) - 1] ?? 120_000;
}

/** Cuándo (hora en ms) se puede volver a intentar un cambio que acaba de fallar por `fallas`-ésima vez. */
export function proximoIntento(ahora: number, fallas: number): number {
  return ahora + esperaReintento(fallas);
}

/** ¿Ya se puede intentar? Sin espera pendiente, siempre; con espera, cuando se cumple. */
export function toca(ahora: number, hasta: number | undefined): boolean {
  return hasta === undefined || ahora >= hasta;
}

/** Un envío colgado: con red es un error desconocido (cuenta para la barra de error); sin red, falta de conexión. */
export function codigoPorTimeout(conRed: boolean): 'desconocido' | 'sin_conexion' {
  return conRed ? 'desconocido' : 'sin_conexion';
}

/** ¿La barra pasa a mostrar el error (con botón "Reintentar")? */
export function debeMostrarError(fallas: number): boolean {
  return fallas >= LIMITE_FALLAS;
}

/** Texto de la barra de error. */
export function textoErrorSubida(mensaje: string): string {
  return `No se pudo subir un cambio: ${mensaje}`;
}

/**
 * El cambio del usuario (el primero en la cola) que ya falló `LIMITE_FALLAS` veces o más: la barra muestra el
 * error y ofrece "Descartar este cambio". null si ninguno llegó al límite.
 */
export function cambioTrabado(cola: Cambio[], fallas: Readonly<Record<string, number>>, usuarioId: string): Cambio | null {
  return cola.find((c) => c.usuario_id === usuarioId && debeMostrarError(fallas[c.id] ?? 0)) ?? null;
}

// ---------------------------------------------------------------- Descartes: qué se avisa

/** Un cambio que salió de la cola sin subir, con lo que hace falta para avisar de qué entrega era. */
export type CambioDescartado = Cambio & {
  /** `servidor`: lo rechazó la base (o la entrega ya no está); `receptor`: lo descartó él a mano. Sin dato = servidor. */
  motivo?: 'servidor' | 'receptor';
  proveedor_nombre?: string | null;
  /** Fecha de la entrega (AAAA-MM-DD). */
  fecha?: string | null;
};

/** Lo que se sabe de la entrega de un cambio (de la caché del teléfono), para los textos. */
export interface InfoEntrega {
  proveedor: string;
  fecha: string;
  /** Nombre del producto del renglón (solo para un marcar). */
  producto?: string | null;
}

const diaMes = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}` : iso;
};

const etiquetaEntrega = (proveedor: string | null | undefined, fecha: string | null | undefined): string | null =>
  proveedor ? (fecha ? `${proveedor} del ${diaMes(fecha)}` : proveedor) : null;

/**
 * Texto del aviso "La entrega cambió, revisala", con el proveedor y la fecha de cada entrega afectada.
 * Solo cuenta lo que rechazó el servidor: lo que el receptor descartó a mano no se avisa (null si no queda nada).
 */
export function textoEntregaCambio(descartados: CambioDescartado[]): string | null {
  const porEntrega = new Map<string, string | null>();
  for (const d of descartados) {
    if (d.motivo === 'receptor') continue;
    const etiqueta = etiquetaEntrega(d.proveedor_nombre, d.fecha);
    if (!porEntrega.has(d.entrega_id) || (etiqueta && !porEntrega.get(d.entrega_id))) porEntrega.set(d.entrega_id, etiqueta);
  }
  if (porEntrega.size === 0) return null;
  if (porEntrega.size === 1) {
    const [etiqueta] = porEntrega.values();
    return etiqueta ? `La entrega de ${etiqueta} cambió, revisala` : 'La entrega cambió, revisala';
  }
  const conocidas = [...porEntrega.values()].filter((e): e is string => !!e);
  const lista = conocidas.length > 1 ? `${conocidas.slice(0, -1).join(', ')} y ${conocidas[conocidas.length - 1]}` : (conocidas[0] ?? '');
  return `Cambiaron ${porEntrega.size} entregas${lista ? ` (${lista})` : ''}, revisalas`;
}

const NOMBRE_PROBLEMA: Record<CambioProblema['tipo_problema'], string> = {
  no_vino: 'el proveedor no vino',
  fuera_horario: 'vino fuera de horario',
  otro: 'otro problema',
};

/** Texto de la hoja "¿Descartar este cambio?": qué se pierde (`afuera`, ver `aDescartar`) y de qué entrega. */
export function textoDescartarCambio(c: Cambio, afuera: Cambio[], info: InfoEntrega | null): string {
  let que: string;
  switch (c.tipo) {
    case 'marcar':
      que = `lo que marcaste en ${info?.producto ? `“${info.producto}”` : 'un producto'}${c.foto_local ? ' (con su foto)' : ''}`;
      break;
    case 'problema':
      que = `el problema que anotaste (${NOMBRE_PROBLEMA[c.tipo_problema]})`;
      break;
    case 'factura': {
      const n = c.paginas_locales.length;
      const paginas = n === 1 ? '1 página' : `${n} páginas`;
      que = `la factura escaneada (${paginas})${afuera.some((x) => x.tipo === 'cerrar') ? ' y el cierre que confirmaste con ella' : ''}`;
      break;
    }
    case 'cerrar':
      que = 'el cierre (la entrega sigue abierta y la podés volver a cerrar)';
      break;
  }
  const etiqueta = info ? etiquetaEntrega(info.proveedor, info.fecha) : null;
  const deEntrega = etiqueta ? `de la entrega de ${etiqueta}` : 'de esta entrega';
  return `Se pierde ${que}, ${deEntrega}. No se puede deshacer: si hace falta, volvé a cargarlo.`;
}

// ---------------------------------------------------------------- Cola sin guardar en el teléfono

/** Texto de la barra cuando la cola no entró en el teléfono ni vaciando la caché. */
export const TEXTO_COLA_SIN_GUARDAR = 'No se pudo guardar la cola en el teléfono: no cierres la app hasta que suba';

/** Aviso "no se pudo guardar la cola": visible ahora, y si ya se mostró en esta apertura de la app. */
export interface AvisoGuardadoCola {
  visible: boolean;
  avisado: boolean;
}

export const AVISO_GUARDADO_INICIAL: AvisoGuardadoCola = { visible: false, avisado: false };

/**
 * Después de intentar guardar la cola (`cambios` = cuántos tiene). Si no se pudo guardar y hay algo que perder,
 * se avisa una sola vez por apertura. Si después se guarda bien, el aviso se va (ya está a salvo) y no vuelve.
 */
export function trasGuardarCola(a: AvisoGuardadoCola, guardada: boolean, cambios: number): AvisoGuardadoCola {
  if (guardada) return a.visible ? { ...a, visible: false } : a;
  if (cambios === 0 || a.avisado) return a;
  return { visible: true, avisado: true };
}

/** El receptor tocó "Entendido". */
export function cerrarAvisoGuardado(a: AvisoGuardadoCola): AvisoGuardadoCola {
  return { ...a, visible: false };
}

// ---------------------------------------------------------------- Estado optimista

/** Lo mínimo que se necesita de un renglón del servidor para pintarle encima lo que está en la cola. */
export interface ItemMarcable {
  id: string;
  estado: EstadoMarca;
  tipo_problema?: string | null;
  cantidad_recibida?: number | null;
  comentario?: string | null;
}

export type ItemLocal<I extends ItemMarcable> = I & {
  /** Foto del renglón que todavía está solo en el teléfono. */
  foto_local?: string;
  /** true si lo que se ve todavía no llegó al servidor. */
  sinSubir: boolean;
};

export interface EstadoLocal<I extends ItemMarcable> {
  items: ItemLocal<I>[];
  problemasSinSubir: number;
  facturasSinSubir: number;
  cierreSinSubir: boolean;
  /** true si hay algo de esta entrega esperando subirse. */
  hayCambios: boolean;
}

/**
 * Estado que ve el receptor: los datos del servidor con la cola de esa entrega aplicada encima,
 * como lo dejaría la base (deshacer limpia todo; "faltante" deja la cantidad en 0).
 */
export function estadoLocal<I extends ItemMarcable>(
  servidor: { items: I[] },
  cola: Cambio[],
  entregaId: string,
  usuarioId?: string
): EstadoLocal<I> {
  const propios = cola.filter((c) => c.entrega_id === entregaId && (usuarioId === undefined || c.usuario_id === usuarioId));
  const items: ItemLocal<I>[] = servidor.items.map((i) => ({ ...i, sinSubir: false }));

  for (const c of propios) {
    if (c.tipo !== 'marcar') continue;
    const item = items.find((i) => i.id === c.item_id);
    if (!item) continue;
    item.estado = c.estado;
    item.sinSubir = true;
    item.foto_local = c.foto_local;
    if (c.estado === 'pendiente') {
      item.tipo_problema = null;
      item.cantidad_recibida = null;
      item.comentario = null;
      item.foto_local = undefined;
    } else if (c.estado === 'ok') {
      item.tipo_problema = null;
      item.cantidad_recibida = null;
      item.comentario = c.comentario ?? null;
    } else {
      item.tipo_problema = c.tipo_problema ?? null;
      item.cantidad_recibida = c.tipo_problema === 'faltante' ? 0 : (c.cantidad ?? null);
      item.comentario = c.comentario ?? null;
    }
  }

  const problemasSinSubir = propios.filter((c) => c.tipo === 'problema').length;
  const facturasSinSubir = propios.filter((c) => c.tipo === 'factura').length;
  return {
    items,
    problemasSinSubir,
    facturasSinSubir,
    cierreSinSubir: propios.some((c) => c.tipo === 'cerrar'),
    hayCambios: propios.length > 0,
  };
}
