export type Rol = 'admin' | 'receptor';

/** El usuario logueado, tal como lo necesita la app (fila de `usuarios`). */
export interface UsuarioSesion {
  id: string;
  nombre: string;
  rol: Rol;
}

/** Dominio de los mails de login: el usuario escribe "juan" y se entra como juan@usuarios.recepcion.invalid. */
export const DOMINIO_USUARIOS = 'usuarios.recepcion.invalid';

/** Pantalla de inicio de cada rol. */
export const INICIO_POR_ROL: Record<Rol, string> = {
  admin: '/admin',
  receptor: '/receptor',
};
