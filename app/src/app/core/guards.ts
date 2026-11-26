import { inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { INICIO_POR_ROL, Rol } from './modelos';
import { SesionService } from './sesion.service';

/** Espera a que se recupere la sesión guardada y devuelve el usuario (o null). */
async function usuarioActual(sesion: SesionService) {
  await sesion.restaurar();
  return sesion.usuario();
}

function exigirRol(rol: Rol): CanActivateFn {
  return async (): Promise<boolean | UrlTree> => {
    const sesion = inject(SesionService);
    const router = inject(Router);
    const u = await usuarioActual(sesion);
    if (!u) return router.parseUrl('/login');
    return u.rol === rol ? true : router.parseUrl(INICIO_POR_ROL[u.rol]);
  };
}

/** /admin/...: solo el administrador. Un receptor va a su pantalla; un anónimo, al login. */
export const guardAdmin: CanActivateFn = exigirRol('admin');

/** /receptor/...: solo el receptor, y solo en el teléfono (la versión web es para el administrador). */
export const guardReceptor: CanActivateFn = async (): Promise<boolean | UrlTree> => {
  const sesion = inject(SesionService);
  const router = inject(Router); // inject() va antes del await: después ya no hay contexto
  const u = await usuarioActual(sesion);
  if (!u) return router.parseUrl('/login');
  if (u.rol !== 'receptor') return router.parseUrl(INICIO_POR_ROL[u.rol]);
  return Capacitor.isNativePlatform() ? true : router.parseUrl('/solo-telefono');
};

/** Pantallas de cualquier rol (ej. Ajustes): hace falta estar logueado. */
export const guardSesion: CanActivateFn = async (): Promise<boolean | UrlTree> => {
  const sesion = inject(SesionService);
  const router = inject(Router); // inject() va antes del await: después ya no hay contexto
  const u = await usuarioActual(sesion);
  return u ? true : router.parseUrl('/login');
};

/** /login: si ya hay sesión, va directo a la pantalla de su rol. */
export const guardLogin: CanActivateFn = async (): Promise<boolean | UrlTree> => {
  const sesion = inject(SesionService);
  const router = inject(Router);
  const u = await usuarioActual(sesion);
  return u ? router.parseUrl(INICIO_POR_ROL[u.rol]) : true;
};

/** Ruta vacía: manda a cada uno a lo suyo. */
export const guardInicio: CanActivateFn = async (): Promise<boolean | UrlTree> => {
  const sesion = inject(SesionService);
  const router = inject(Router);
  const u = await usuarioActual(sesion);
  return router.parseUrl(u ? INICIO_POR_ROL[u.rol] : '/login');
};
