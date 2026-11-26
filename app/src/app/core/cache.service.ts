import { Injectable, inject, signal } from '@angular/core';
import {
  bytesDe,
  claveDetalle,
  claveHoy,
  clavesParaLiberar,
  entradasCache,
  escribirConLugar,
  leerEntrada,
  podaDeUsuario,
  prefijoUsuario,
  serializar,
} from './cache.logica';
import type { EntregaDetalle, EntregaResumen } from './dominio';
import { SesionService } from './sesion.service';

/**
 * Caché del receptor en localStorage, por usuario: la última lista de Hoy y el detalle de cada entrega que
 * abrió, para poder abrir la app y seguir sin señal. Todo con try/catch (sin almacenamiento no pasa nada: se
 * ve lo de la red). Al cerrar sesión se borra (ver `SesionService`).
 *
 * Comparte localStorage con la cola offline, que no se puede perder: la caché tiene un presupuesto
 * (`PRESUPUESTO_CACHE_BYTES`) y, si igual falta lugar al escribir, borra lo más viejo (catálogos y lo ajeno antes que
 * las entregas propias; nunca lo que se está guardando ni Hoy) y prueba una vez
 * más; si tampoco entra, no se guarda (la cola, si le falta lugar, vacía la caché: ver `ColaService`).
 */
@Injectable({ providedIn: 'root' })
export class CacheService {
  private readonly sesion = inject(SesionService);

  /** Sube cada vez que se guarda un detalle: para que lo que depende de la caché (Hoy) se recalcule. */
  readonly version = signal(0);

  leerHoy(): EntregaResumen[] | null {
    const u = this.sesion.usuario()?.id;
    return u ? (this.leer<EntregaResumen[]>(claveHoy(u))?.datos ?? null) : null;
  }

  guardarHoy(lista: EntregaResumen[]): void {
    const u = this.sesion.usuario()?.id;
    if (u) this.escribir(u, claveHoy(u), lista);
  }

  leerDetalle(entregaId: string): EntregaDetalle | null {
    const u = this.sesion.usuario()?.id;
    return u ? (this.leer<EntregaDetalle>(claveDetalle(u, entregaId))?.datos ?? null) : null;
  }

  guardarDetalle(d: EntregaDetalle): void {
    const u = this.sesion.usuario()?.id;
    if (!u) return;
    this.escribir(u, claveDetalle(u, d.id), d);
    this.podar(u, claveDetalle(u, d.id));
    this.version.update((v) => v + 1);
  }

  private leer<T>(clave: string) {
    try {
      return leerEntrada<T>(localStorage.getItem(clave));
    } catch {
      return null;
    }
  }

  private escribir(usuarioId: string, clave: string, datos: unknown): void {
    try {
      const texto = serializar(datos, new Date().toISOString());
      const almacen = localStorage;
      // Sin lugar: fuera lo más viejo (catálogos y lo ajeno primero, nunca esta entrada ni Hoy) y un solo reintento; si tampoco entra, la próxima vez sin señal no
      // habrá nada guardado.
      escribirConLugar(almacen, clave, texto, () => {
        const o = { propio: prefijoUsuario(usuarioId), protegidas: [clave, claveHoy(usuarioId)] };
        for (const k of clavesParaLiberar(entradasCache(almacen), bytesDe(clave, texto), o)) almacen.removeItem(k);
      });
    } catch {
      // sin almacenamiento
    }
  }

  /** Poda después de guardar `recien`: las entregas de más y, si pasa el presupuesto, lo más viejo (nunca `recien`). */
  private podar(usuarioId: string, recien: string): void {
    try {
      for (const k of podaDeUsuario(entradasCache(localStorage), usuarioId, recien)) localStorage.removeItem(k);
    } catch {
      // nada
    }
  }
}
