import { interpretarError } from './errores';
import { UsuarioSesion } from './modelos';

/**
 * Qué hacer con el perfil guardado cuando, al abrir la app, Supabase NO devuelve una sesión
 * (o la recuperación falló / se colgó).
 *
 * Caso que importa: el receptor abre la app sin señal pasada ~1 hora del último refresh del token.
 * auth-js intenta renovarlo, falla por la red y devuelve `{ session: null, error }`, pero la sesión
 * sigue guardada (con su refresh token) y se va a poder renovar cuando vuelva la señal. Ahí hay que
 * seguir con el perfil guardado y NO borrarlo. Solo una sesión realmente inexistente (o revocada,
 * que auth-js ya sacó del almacenamiento) cuenta como "sin sesión".
 */

/** Marca para el límite de tiempo de `restaurar()`: se trata como falta de señal. */
export class ErrorTiempoAgotado extends Error {
  constructor() {
    super('La recuperación de la sesión tardó demasiado');
    this.name = 'ErrorTiempoAgotado';
  }
}

/** Marca para el arranque sin red (`@capacitor/network` dice que no hay conexión): se trata como falta de señal. */
export class ErrorSinRed extends Error {
  constructor() {
    super('Sin conexión al abrir la app');
    this.name = 'ErrorSinRed';
  }
}

/**
 * ¿Se va directo al perfil guardado sin esperar a Supabase? Solo si el estado de red dice que no hay conexión;
 * sin dato (o si no se pudo leer) se intenta recuperar la sesión como siempre, con su límite de tiempo.
 */
export function arrancarSinRed(estado: { connected: boolean } | null | undefined): boolean {
  return estado?.connected === false;
}

/** ¿El error es de red (no se llegó al servidor)? Incluye el límite de tiempo propio y el arranque sin red. */
export function esErrorDeRed(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof ErrorTiempoAgotado || error instanceof ErrorSinRed) return true;
  return interpretarError(error).codigo === 'sin_conexion';
}

/** ¿El valor guardado por Supabase en localStorage (JSON de la sesión) trae un refresh token? */
export function hayRefreshToken(guardado: string | null): boolean {
  if (!guardado) return false;
  try {
    const sesion = JSON.parse(guardado);
    return typeof sesion?.refresh_token === 'string' && sesion.refresh_token.length > 0;
  } catch {
    return false;
  }
}

export interface EntradaSinSesion {
  /** El `error` que devolvió `getSession()`, o lo que se lanzó / el tiempo agotado. */
  error: unknown;
  refreshTokenGuardado: boolean;
  perfilGuardado: UsuarioSesion | null;
}

export interface DecisionSinSesion {
  /** Con quién seguir (el perfil guardado) o null. */
  usuario: UsuarioSesion | null;
  /** true = se considera deslogueado de verdad: hay que borrar el perfil guardado. */
  limpiar: boolean;
}

/** Regla: error de red, o un refresh token todavía guardado → se conserva el perfil; si no, se limpia. */
export function decidirSinSesion({ error, refreshTokenGuardado, perfilGuardado }: EntradaSinSesion): DecisionSinSesion {
  const conservar = esErrorDeRed(error) || refreshTokenGuardado;
  return conservar ? { usuario: perfilGuardado, limpiar: false } : { usuario: null, limpiar: true };
}
