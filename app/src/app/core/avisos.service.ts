import { Injectable, computed, signal } from '@angular/core';
import {
  Aviso,
  CambioAviso,
  LIMITE_AVISOS,
  aplicarCambio,
  contarNoLeidos,
  marcarLeidos,
  ordenarAvisos,
} from './avisos.logica';
import { consulta } from './consulta';
import { ErrorApp, interpretarError } from './errores';
import { supabase } from './supabase';

const COLUMNAS = 'id, usuario_id, entrega_id, titulo, cuerpo, prioridad, leido, creado_en';

/**
 * Los avisos del administrador (la campanita): lista de los últimos, contador de no leídos y marcar
 * como leído. `notificar` inserta una fila por admin en cada aviso; acá se las ve en vivo (Realtime),
 * lleguen o no los push al teléfono.
 */
@Injectable({ providedIn: 'root' })
export class AvisosService {
  private readonly _lista = signal<Aviso[]>([]);
  private readonly _cargada = signal(false);
  private readonly _error = signal<ErrorApp | null>(null);
  private readonly _abierta = signal(false);

  /** Más nuevos primero. */
  readonly lista = this._lista.asReadonly();
  readonly noLeidos = computed(() => contarNoLeidos(this._lista()));
  /** false hasta que llegó la primera respuesta. */
  readonly cargada = this._cargada.asReadonly();
  readonly error = this._error.asReadonly();
  /** La hoja de avisos está abierta (la abre la pestaña Avisos de la barra de abajo, la muestra `app-avisos-hoja`). */
  readonly abierta = this._abierta.asReadonly();

  private usuarioId: string | null = null;
  private baja: (() => void) | null = null;
  private pedido = 0;

  abrir(): void {
    this._abierta.set(true);
    void this.recargar(); // por si Realtime se perdió algo mientras tanto
  }

  cerrar(): void {
    this._abierta.set(false);
  }

  /** Empieza a seguir los avisos de este usuario. Llamarla de nuevo con el mismo id no hace nada. */
  iniciar(usuarioId: string): void {
    if (this.usuarioId === usuarioId) return;
    this.detener();
    this.usuarioId = usuarioId;
    this.baja = this.suscribir(usuarioId);
    void this.recargar();
  }

  /** Deja de seguir y vacía todo (al cerrar sesión: lo del admin no queda para el próximo usuario). */
  detener(): void {
    this.baja?.();
    this.baja = null;
    this.usuarioId = null;
    this.pedido++;
    this._lista.set([]);
    this._cargada.set(false);
    this._error.set(null);
    this._abierta.set(false);
  }

  /** Vuelve a pedir los últimos avisos. */
  async recargar(): Promise<void> {
    const id = this.usuarioId;
    if (!id) return;
    const numero = ++this.pedido;
    try {
      const filas = await consulta<Aviso[]>(
        supabase
          .from('avisos')
          .select(COLUMNAS)
          .eq('usuario_id', id)
          .order('creado_en', { ascending: false })
          .limit(LIMITE_AVISOS)
      );
      if (numero !== this.pedido) return; // llegó una respuesta más nueva (o se cerró la sesión)
      this._lista.set(ordenarAvisos(filas));
      this._error.set(null);
      this._cargada.set(true);
    } catch (e) {
      if (numero !== this.pedido) return;
      this._error.set(interpretarError(e));
    }
  }

  /** Marca uno como leído. Se ve al instante; si la base no lo acepta, vuelve a como estaba y avisa. */
  async marcarLeido(id: string): Promise<void> {
    const antes = this._lista();
    const aviso = antes.find((a) => a.id === id);
    if (!aviso || aviso.leido) return;
    this._lista.set(marcarLeidos(antes, [id]));
    try {
      await consulta<unknown>(supabase.from('avisos').update({ leido: true }).eq('id', id));
    } catch (e) {
      this._lista.update((l) => l.map((a) => (a.id === id ? { ...a, leido: false } : a)));
      throw interpretarError(e);
    }
  }

  /** "Marcar todo como leído". */
  async marcarTodoLeido(): Promise<void> {
    const id = this.usuarioId;
    if (!id || this.noLeidos() === 0) return;
    const antes = this._lista();
    this._lista.set(marcarLeidos(antes));
    try {
      await consulta<unknown>(supabase.from('avisos').update({ leido: true }).eq('usuario_id', id).eq('leido', false));
    } catch (e) {
      this._lista.set(antes);
      throw interpretarError(e);
    }
  }

  private suscribir(usuarioId: string): () => void {
    const canal = supabase.channel(`avisos-${usuarioId}-${Math.random().toString(36).slice(2)}`);
    canal.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'avisos', filter: `usuario_id=eq.${usuarioId}` },
      (payload) => {
        const cambio = aCambio(payload);
        if (cambio) this._lista.update((l) => aplicarCambio(l, cambio));
      }
    );
    // Al conectar (y al reconectar) se pide la lista de nuevo: lo que llegó antes de estar suscripto, o
    // mientras no había señal, no pasó por Realtime.
    canal.subscribe((estado) => {
      if (estado === 'SUBSCRIBED') void this.recargar();
    });
    return () => void supabase.removeChannel(canal);
  }
}

/** Lo que manda Realtime → un CambioAviso (o null si no sirve). */
function aCambio(payload: { eventType: string; new: unknown; old: unknown }): CambioAviso | null {
  if (payload.eventType === 'DELETE') {
    const id = (payload.old as { id?: unknown } | null)?.id;
    return typeof id === 'string' ? { tipo: 'DELETE', id } : null;
  }
  const fila = payload.new as Aviso | null;
  if (!fila || typeof fila.id !== 'string') return null;
  return payload.eventType === 'INSERT' || payload.eventType === 'UPDATE' ? { tipo: payload.eventType, fila } : null;
}
