import { Injectable, inject } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { INICIO_POR_ROL } from './modelos';
import { SesionService } from './sesion.service';

/**
 * Botón "atrás" de Android.
 *  1) Si hay una hoja o diálogo abierto, lo cierra (las pantallas lo registran con `alAtras`).
 *  2) Si no, vuelve a la pantalla anterior.
 *  3) En la pantalla de inicio del rol (o en el login), sale de la app.
 */
@Injectable({ providedIn: 'root' })
export class AtrasService {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly sesion = inject(SesionService);

  private readonly pila: Array<() => void> = [];

  /** Registra qué hacer con "atrás" mientras algo está abierto. Devuelve la función para sacarlo. */
  alAtras(cerrar: () => void): () => void {
    this.pila.push(cerrar);
    return () => {
      const i = this.pila.lastIndexOf(cerrar);
      if (i >= 0) this.pila.splice(i, 1);
    };
  }

  iniciar(): void {
    if (!Capacitor.isNativePlatform()) return;
    void App.addListener('backButton', () => this.atras());
  }

  /** Lo que hace "atrás". Expuesto para poder probarlo sin un teléfono. */
  atras(): void {
    const cerrar = this.pila.pop();
    if (cerrar) {
      cerrar();
      return;
    }
    const url = this.router.url.split('?')[0].split('#')[0];
    const u = this.sesion.usuario();
    const raiz = u ? INICIO_POR_ROL[u.rol] : '/login';
    if (url === '/login' || url === '/' || url === raiz) {
      void App.exitApp();
    } else if (window.history.length > 1) {
      this.location.back();
    } else {
      void this.router.navigateByUrl(raiz);
    }
  }
}
