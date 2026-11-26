// Lógica pura de los avisos (campanita) y de lo que pasa al tocar una notificación push.
// Sin Angular ni Supabase: se prueba con Vitest.

export interface Aviso {
  id: string;
  usuario_id: string;
  entrega_id: string | null;
  titulo: string;
  cuerpo: string;
  prioridad: 'normal' | 'alta';
  leido: boolean;
  creado_en: string;
}

/** Cuántos avisos recientes trae la campanita. */
export const LIMITE_AVISOS = 50;

/** Un cambio de Realtime sobre `avisos`, ya reducido a lo que necesita la lista. */
export type CambioAviso = { tipo: 'INSERT' | 'UPDATE'; fila: Aviso } | { tipo: 'DELETE'; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Más nuevos primero (a igual hora, por id para que el orden no salte). */
export function ordenarAvisos(avisos: readonly Aviso[]): Aviso[] {
  return [...avisos].sort((a, b) => {
    const dif = Date.parse(b.creado_en) - Date.parse(a.creado_en);
    if (dif !== 0 && !Number.isNaN(dif)) return dif;
    return b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
  });
}

export function contarNoLeidos(avisos: readonly Aviso[]): number {
  return avisos.filter((a) => !a.leido).length;
}

/** Aplica un cambio de Realtime a la lista, sin repetir ids y respetando el límite. */
export function aplicarCambio(avisos: readonly Aviso[], cambio: CambioAviso, limite = LIMITE_AVISOS): Aviso[] {
  if (cambio.tipo === 'DELETE') return avisos.filter((a) => a.id !== cambio.id);
  const resto = avisos.filter((a) => a.id !== cambio.fila.id);
  return ordenarAvisos([cambio.fila, ...resto]).slice(0, limite);
}

/** Marca como leídos los avisos indicados (todos si no se indica ninguno). No toca el original. */
export function marcarLeidos(avisos: readonly Aviso[], ids?: readonly string[]): Aviso[] {
  const set = ids ? new Set(ids) : null;
  return avisos.map((a) => (!a.leido && (!set || set.has(a.id)) ? { ...a, leido: true } : a));
}

/** Pantalla de una entrega del administrador (ver app.routes.ts). */
export function rutaDeEntrega(entregaId: string): string {
  return `/admin/entregas/${entregaId}`;
}

/** A dónde lleva tocar un aviso de la campanita (null si no está atado a una entrega). */
export function rutaDeAviso(aviso: Pick<Aviso, 'entrega_id'>): string | null {
  return aviso.entrega_id && UUID.test(aviso.entrega_id) ? rutaDeEntrega(aviso.entrega_id) : null;
}

/**
 * A dónde lleva tocar una notificación push. `data` es lo que mandó `notificar` (`entrega_id`, y `accion`
 * en los avisos al receptor). El admin va al detalle; el receptor, a recibirla (o a Hoy si se canceló).
 * Devuelve null si no trae un id válido: nunca se arma una ruta con texto de afuera sin revisarlo.
 */
export function rutaDeNotificacion(data: unknown, rol: 'admin' | 'receptor' = 'admin'): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const id = d['entrega_id'];
  if (typeof id !== 'string' || !UUID.test(id)) return rol === 'receptor' ? '/receptor' : null;
  if (rol === 'admin') return rutaDeEntrega(id);
  return d['accion'] === 'borrada' ? '/receptor' : `/receptor/entrega/${id}`;
}

/** "Contador" de la campanita: números hasta 9, y "9+" después (entra en el globito). */
export function textoContador(n: number): string {
  return n > 9 ? '9+' : String(n);
}

/** Texto para el lector de pantalla del botón de la campanita. */
export function etiquetaCampanita(noLeidos: number): string {
  if (noLeidos <= 0) return 'Avisos';
  return noLeidos === 1 ? 'Avisos, 1 sin leer' : `Avisos, ${noLeidos} sin leer`;
}

const MINUTO = 60_000;
const HORA = 60 * MINUTO;

function inicioDelDia(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "recién", "hace 5 min", "hace 3 h", "ayer", "hace 4 días" o "12/10". */
export function tiempoRelativo(iso: string, ahora: Date): string {
  const fecha = new Date(iso);
  const t = fecha.getTime();
  if (Number.isNaN(t)) return '';
  const dif = Math.max(0, ahora.getTime() - t);
  if (dif < MINUTO) return 'recién';
  if (dif < HORA) return `hace ${Math.floor(dif / MINUTO)} min`;
  const dias = Math.round((inicioDelDia(ahora) - inicioDelDia(fecha)) / 86_400_000);
  if (dias <= 0 || dif < 12 * HORA) return `hace ${Math.floor(dif / HORA)} h`;
  if (dias === 1) return 'ayer';
  if (dias < 7) return `hace ${dias} días`;
  return `${fecha.getDate()}/${fecha.getMonth() + 1}`;
}
