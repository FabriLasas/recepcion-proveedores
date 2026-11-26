/**
 * Errores de la base explicados para el usuario (idea de Control de Stock, versión corta).
 *
 * Las funciones de la base (003_funciones.sql) levantan P0001 con un mensaje que es un código:
 * entrega_cerrada, faltan_items, sin_factura, solo_admin, dato_invalido.
 *
 * Un usuario logueado SIN fila activa en `usuarios` recibe 42501 `sin_permiso` (o un rechazo de RLS).
 * Decisión: se mapea a `solo_admin`, para la app es lo mismo: "no podés hacer esto", pero con un
 * mensaje propio ("tu usuario no tiene permiso") para no decirle a un usuario desactivado que
 * "solo el administrador" puede.
 */

export type CodigoError =
  | 'sin_conexion'
  | 'entrega_cerrada'
  | 'faltan_items'
  | 'sin_factura'
  | 'solo_admin'
  | 'dato_invalido'
  | 'desconocido';

export class ErrorApp extends Error {
  constructor(
    readonly codigo: CodigoError,
    readonly mensaje: string,
    /** Para diagnosticar (código y mensaje originales). No se muestra al usuario. */
    readonly detalle?: string
  ) {
    super(mensaje);
    this.name = 'ErrorApp';
  }
}

export const MENSAJES: Record<CodigoError, string> = {
  sin_conexion: 'No hay conexión. Revisá la señal y probá de nuevo.',
  entrega_cerrada: 'Esta entrega ya está cerrada y no se puede modificar.',
  faltan_items: 'Faltan marcar renglones de la entrega antes de cerrarla.',
  sin_factura: 'Falta cargar la factura de la entrega.',
  solo_admin: 'Esto lo puede hacer solo el administrador.',
  dato_invalido: 'Hay un dato que no es válido. Revisalo y probá de nuevo.',
  desconocido: 'Algo salió mal. Probá de nuevo; si sigue, avisale al administrador.',
};

const MENSAJE_SIN_PERMISO = 'Tu usuario no tiene permiso para esto. Si creés que es un error, avisale al administrador.';
const MENSAJE_SESION = 'Tu sesión venció. Cerrá sesión y volvé a entrar.';

const CODIGOS_DE_LA_BASE = ['entrega_cerrada', 'faltan_items', 'sin_factura', 'solo_admin', 'dato_invalido'] as const;

/** Forma común de los errores de Supabase (PostgREST, Auth) y de cualquier Error. */
interface ErrorCrudo {
  message?: string;
  code?: string;
  details?: string;
  status?: number;
  name?: string;
}

/** Traduce cualquier cosa que se haya lanzado (Supabase, red, la app) a un ErrorApp. */
export function interpretarError(error: unknown): ErrorApp {
  if (error instanceof ErrorApp) return error;

  const crudo: ErrorCrudo =
    error instanceof Error
      ? { message: error.message, name: error.name, ...(error as ErrorCrudo) }
      : typeof error === 'object' && error
        ? (error as ErrorCrudo)
        : { message: String(error) };

  const texto = `${crudo.message ?? ''} ${crudo.details ?? ''}`;
  const codigo = crudo.code ?? '';
  const detalle = [codigo && `código ${codigo}`, crudo.status && `HTTP ${crudo.status}`, crudo.message]
    .filter(Boolean)
    .join(' · ');
  const hacer = (c: CodigoError, mensaje = MENSAJES[c]) => new ErrorApp(c, mensaje, detalle);

  // Códigos levantados por las funciones de la base: el mensaje ES el código.
  const propio = CODIGOS_DE_LA_BASE.find((c) => new RegExp(`(^|[^a-z_])${c}($|[^a-z_])`).test(texto));
  if (propio) return hacer(propio);

  // Sin fila activa en `usuarios`, o rechazo de RLS.
  if (codigo === '42501' || /sin_permiso|row-level security|permission denied/i.test(texto)) {
    return hacer('solo_admin', MENSAJE_SIN_PERMISO);
  }

  // El servidor llegó a responder: el timeout de una consulta de Postgres (57014, "statement
  // timeout") NO es falta de señal, aunque diga "timeout".
  if (codigo === '57014' || /statement timeout|canceling statement/i.test(texto)) {
    return hacer('desconocido');
  }

  // Sin señal / no se llegó al servidor.
  if (
    crudo.status === 0 ||
    crudo.name === 'AuthRetryableFetchError' ||
    /failed to fetch|network ?error|load failed|fetcherror|networkerror|timed? ?out|err_internet/i.test(texto)
  ) {
    return hacer('sin_conexion');
  }

  // Datos que la base no acepta (formato, nulos, reglas, duplicados, referencias).
  if (/^(22|23)/.test(codigo) || crudo.status === 409 || crudo.status === 422) {
    return hacer('dato_invalido');
  }

  // Sesión vencida o inválida.
  if (crudo.status === 401 || /^PGRST30[1-3]$/.test(codigo) || /jwt/i.test(texto)) {
    return hacer('desconocido', MENSAJE_SESION);
  }

  return hacer('desconocido');
}

/**
 * Espera una consulta de Supabase y devuelve `data`, o lanza ErrorApp.
 * Sirve para `.from(...)`, `.rpc(...)` y cualquier PromiseLike con forma `{ data, error }`.
 */
export async function ejecutar<T>(p: PromiseLike<{ data: T; error: any }>): Promise<T> {
  let r: { data: T; error: any };
  try {
    r = await p;
  } catch (e) {
    throw interpretarError(e);
  }
  if (r.error) throw interpretarError(r.error);
  return r.data;
}
