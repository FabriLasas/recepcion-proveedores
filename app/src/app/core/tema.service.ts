import { Injectable, signal } from '@angular/core';

export type Tema = 'claro' | 'oscuro' | 'sistema';

const CLAVE = 'recepcion_tema';

/** Tema claro (por defecto), oscuro o el del sistema. Se aplica como clase `dark` en <html>. */
@Injectable({ providedIn: 'root' })
export class TemaService {
  private readonly _tema = signal<Tema>(this.leer());
  readonly tema = this._tema.asReadonly();

  private readonly sistemaOscuro = window.matchMedia('(prefers-color-scheme: dark)');

  constructor() {
    this.aplicar();
    this.sistemaOscuro.addEventListener('change', () => this.aplicar());
  }

  establecer(tema: Tema): void {
    this._tema.set(tema);
    try {
      localStorage.setItem(CLAVE, tema);
    } catch {
      // vale para esta sesión nada más
    }
    this.aplicar();
  }

  private aplicar(): void {
    const t = this._tema();
    const oscuro = t === 'oscuro' || (t === 'sistema' && this.sistemaOscuro.matches);
    document.documentElement.classList.toggle('dark', oscuro);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', oscuro ? '#1C1B1A' : '#FAF7F2');
  }

  /** Sin elección guardada, claro: en el depósito, con luz, se lee mejor. */
  private leer(): Tema {
    try {
      const v = localStorage.getItem(CLAVE);
      return v === 'oscuro' || v === 'sistema' ? v : 'claro';
    } catch {
      return 'claro';
    }
  }
}
