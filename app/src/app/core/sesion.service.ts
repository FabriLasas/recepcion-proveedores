import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Network } from '@capacitor/network';
import { limpiarCache } from './cache.logica';
import { DOMINIO_USUARIOS, Rol, UsuarioSesion } from './modelos';
import { ErrorSinRed, ErrorTiempoAgotado, arrancarSinRed, decidirSinSesion, hayRefreshToken } from './restauracion';
import { ErrorApp, ejecutar, supabase } from './supabase';

const CLAVE_PERFIL = 'recepcion_usuario';
/** Misma clave que `storageKey` del cliente de Supabase (ahí guarda la sesión, con su refresh token). */
const CLAVE_SESION_SUPABASE = 'recepcion-auth';
/** Máximo que se espera a recuperar la sesión al abrir la app (sin señal puede colgarse un rato largo). */
const LIMITE_RESTAURAR_MS = 6000;
/** Máximo que se espera a que el teléfono diga si hay red antes de recuperar la sesión. */
const LIMITE_ESTADO_RED_MS = 500;
/** Máximo que se espera a lo que hay que hacer antes de salir (p. ej. borrar el token del teléfono). */
const LIMITE_ANTES_DE_SALIR_MS = 3000;

/**
 * Sesión del usuario. `usuario` es null si no hay nadie logueado.
 *
 * El perfil (nombre y rol) sale de la fila de `usuarios` y se guarda también en el teléfono: el
 * receptor tiene que poder abrir la app sin señal (la cola offline se sincroniza después).
 */
@Injectable({ providedIn: 'root' })
export class SesionService {
  private readonly _usuario = signal<UsuarioSesion | null>(null);
  readonly usuario = this._usuario.asReadonly();

  private readonly _lista = signal(false);
  /** false hasta que se terminó de recuperar la sesión guardada (los guards esperan a esto). */
  readonly lista = this._lista.asReadonly();

  private readonly router = inject(Router);
  private restaurando: Promise<void> | null = null;
  private readonly antesDeSalir: Array<() => Promise<void>> = [];

  constructor() {
    // Si Supabase pierde la sesión por su cuenta (token revocado, cierre en otro lado), se vuelve al login.
    supabase.auth.onAuthStateChange((evento) => {
      if (evento !== 'SIGNED_OUT') return;
      this.fijarUsuario(null);
      if (/^\/(admin|receptor|ajustes)(\/|\?|#|$)/.test(this.router.url)) {
        void this.router.navigateByUrl('/login', { replaceUrl: true });
      }
    });
  }

  /** Recupera la sesión guardada al abrir la app. Se puede llamar muchas veces: corre una sola. */
  restaurar(): Promise<void> {
    this.restaurando ??= this.restaurarConLimite().finally(() => this._lista.set(true));
    return this.restaurando;
  }

  async entrar(usuario: string, clave: string): Promise<void> {
    const nombre = usuario.trim().toLowerCase();
    if (!nombre || !clave) throw new ErrorApp('dato_invalido', 'Completá el usuario y la clave.');
    if (/[\s@]/.test(nombre)) throw new ErrorApp('dato_invalido', 'El usuario va sin espacios ni arroba.');

    const { data, error } = await supabase.auth.signInWithPassword({
      email: `${nombre}@${DOMINIO_USUARIOS}`,
      password: clave,
    });
    if (error) throw traducirErrorLogin(error);

    let perfil: UsuarioSesion | null;
    try {
      perfil = await this.leerPerfil(data.user.id);
    } catch (e) {
      // Entró pero no se pudo leer el perfil: no se deja una sesión a medias.
      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      throw e;
    }
    if (!perfil) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      throw new ErrorApp('solo_admin', 'Tu usuario no está habilitado. Avisale al administrador.');
    }
    this.fijarUsuario(perfil);
  }

  /** Registra algo que hay que hacer mientras todavía hay sesión, al cerrarla a mano (ej. dar de baja el push). */
  alSalir(tarea: () => Promise<void>): void {
    this.antesDeSalir.push(tarea);
  }

  async salir(): Promise<void> {
    // Con la sesión todavía viva (después la base ya no deja escribir). Tope de tiempo: sin señal no se cuelga.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tope = new Promise<void>((r) => (timer = setTimeout(r, LIMITE_ANTES_DE_SALIR_MS)));
    await Promise.race([Promise.allSettled(this.antesDeSalir.map((t) => t())), tope]);
    clearTimeout(timer);
    // scope 'local': cierra la sesión del teléfono sin necesitar señal.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    this.fijarUsuario(null);
  }

  /**
   * Corre la recuperación con un tope de tiempo; si se pasa, se sigue como si no hubiera señal. Si el teléfono ya
   * dice que no hay red, no se espera: directo al perfil guardado (mismas reglas, `decidirSinSesion`), y la
   * recuperación sigue de fondo por si la sesión se puede leer igual.
   */
  private async restaurarConLimite(): Promise<void> {
    if (arrancarSinRed(await this.estadoDeRed())) {
      this.aplicarSinSesion(new ErrorSinRed());
      void this.hacerRestaurar();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limite = new Promise<void>((resolver) => {
      timer = setTimeout(() => {
        this.aplicarSinSesion(new ErrorTiempoAgotado());
        resolver();
      }, LIMITE_RESTAURAR_MS);
    });
    try {
      // Si la recuperación termina después del tope, igual actualiza el usuario cuando llega.
      await Promise.race([this.hacerRestaurar(), limite]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Estado de la red según el teléfono, o null si no se pudo leer rápido (entonces se intenta como siempre). */
  private async estadoDeRed(): Promise<{ connected: boolean } | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const tope = new Promise<null>((r) => (timer = setTimeout(() => r(null), LIMITE_ESTADO_RED_MS)));
      return await Promise.race([Network.getStatus(), tope]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async hacerRestaurar(): Promise<void> {
    try {
      const { data, error } = await supabase.auth.getSession();
      const sesion = data.session;
      if (!sesion) {
        // Sin sesión puede ser "nadie logueado" o "no se pudo renovar el token por falta de señal".
        this.aplicarSinSesion(error);
        return;
      }
      try {
        const perfil = await this.leerPerfil(sesion.user.id);
        if (perfil) {
          this.fijarUsuario(perfil);
        } else {
          // Sesión válida pero el usuario fue desactivado o borrado.
          await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
          this.fijarUsuario(null);
        }
      } catch (e) {
        // Sin señal: se sigue con el perfil guardado, si es de la misma sesión.
        const guardado = this.leerPerfilGuardado();
        const sinSenal = e instanceof ErrorApp && e.codigo === 'sin_conexion';
        this._usuario.set(sinSenal && guardado?.id === sesion.user.id ? guardado : null);
      }
    } catch (e) {
      this.aplicarSinSesion(e);
    }
  }

  /** No hay sesión utilizable: decide entre seguir con el perfil guardado o limpiarlo (ver restauracion.ts). */
  private aplicarSinSesion(error: unknown): void {
    let guardado: string | null = null;
    try {
      guardado = localStorage.getItem(CLAVE_SESION_SUPABASE);
    } catch {
      // sin almacenamiento
    }
    const decision = decidirSinSesion({
      error,
      refreshTokenGuardado: hayRefreshToken(guardado),
      perfilGuardado: this.leerPerfilGuardado(),
    });
    if (decision.limpiar) this.fijarUsuario(null);
    else this._usuario.set(decision.usuario);
  }

  /** Fila de `usuarios` del id dado, o null si no hay una activa (la RLS solo deja ver la propia y activa). */
  private async leerPerfil(id: string): Promise<UsuarioSesion | null> {
    const fila = await ejecutar<{ id: string; nombre: string; rol: Rol; activo: boolean } | null>(
      supabase.from('usuarios').select('id, nombre, rol, activo').eq('id', id).maybeSingle()
    );
    if (!fila || !fila.activo) return null;
    return { id: fila.id, nombre: fila.nombre, rol: fila.rol };
  }

  private fijarUsuario(u: UsuarioSesion | null): void {
    this._usuario.set(u);
    try {
      if (u) localStorage.setItem(CLAVE_PERFIL, JSON.stringify(u));
      else {
        localStorage.removeItem(CLAVE_PERFIL);
        limpiarCache(localStorage); // lo guardado para uso sin señal no pasa a otro usuario del teléfono
      }
    } catch {
      // sin almacenamiento: la app anda igual, solo que no recuerda el perfil sin señal
    }
  }

  private leerPerfilGuardado(): UsuarioSesion | null {
    try {
      const u = JSON.parse(localStorage.getItem(CLAVE_PERFIL) ?? 'null');
      return u && typeof u.id === 'string' && (u.rol === 'admin' || u.rol === 'receptor') ? u : null;
    } catch {
      return null;
    }
  }
}

/** Errores de Supabase Auth → ErrorApp. Una clave o usuario mal puesto no dice cuál de los dos. */
function traducirErrorLogin(e: { code?: string; message?: string; status?: number; name?: string }): ErrorApp {
  if (e.code === 'invalid_credentials' || /invalid login credentials/i.test(e.message ?? '')) {
    return new ErrorApp('desconocido', 'Usuario o clave incorrectos', e.message);
  }
  if (e.code === 'over_request_rate_limit' || e.status === 429) {
    return new ErrorApp('desconocido', 'Demasiados intentos seguidos. Esperá unos minutos y probá de nuevo.', e.message);
  }
  if (e.code === 'user_banned') {
    return new ErrorApp('solo_admin', 'Esta cuenta está bloqueada. Hablá con el administrador.', e.message);
  }
  if (e.name === 'AuthRetryableFetchError' || e.status === 0 || /fetch|network/i.test(e.message ?? '')) {
    return new ErrorApp('sin_conexion', 'No hay conexión. Revisá la señal y probá de nuevo.', e.message);
  }
  return new ErrorApp('desconocido', 'No se pudo iniciar sesión. Probá de nuevo.', e.message);
}
