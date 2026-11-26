import { Injectable, signal } from '@angular/core';
import { VERSION_APP } from '../version';
import { consulta } from './consulta';
import { AvisoVersion, FilaVersion, evaluarVersion } from './version.logica';
import { supabase } from './supabase';

/** Mientras la app está abierta, no se vuelve a preguntar antes de esto (al volver a primer plano). */
const REVISAR_CADA_MS = 30 * 60 * 1000;

/**
 * Aviso de versión nueva: compara `VERSION_APP` con `version_app.ultima_version`. Si la publicada es más
 * nueva, `aviso` trae el link fijo al APK y si es obligatoria. Sin señal no avisa nada (no se guarda).
 */
@Injectable({ providedIn: 'root' })
export class VersionService {
  private readonly _aviso = signal<AvisoVersion | null>(null);
  private readonly _descartado = signal(false);

  /** Lo que hay que mostrar, o null si no hay nada (o ya se descartó en esta apertura de la app). */
  readonly aviso = this._aviso.asReadonly();
  /** El usuario dijo "Ahora no" (solo si no es obligatoria). Vuelve a aparecer la próxima vez que abra la app. */
  readonly descartado = this._descartado.asReadonly();

  private activo = false;
  private ultimaRevision = 0;
  private pedido = 0;
  private readonly alVolver = () => {
    if (document.visibilityState === 'visible' && Date.now() - this.ultimaRevision > REVISAR_CADA_MS) void this.revisar();
  };

  /** Revisa la versión ahora y cada vez que la app vuelve a primer plano (con un mínimo entre revisiones). */
  iniciar(): void {
    if (this.activo) return;
    this.activo = true;
    document.addEventListener('visibilitychange', this.alVolver);
    void this.revisar();
  }

  /** Al cerrar sesión. */
  detener(): void {
    if (!this.activo) return;
    this.activo = false;
    document.removeEventListener('visibilitychange', this.alVolver);
    this.pedido++;
    this._aviso.set(null);
    this._descartado.set(false);
  }

  descartar(): void {
    if (this._aviso()?.obligatoria) return; // la obligatoria no se cierra
    this._descartado.set(true);
  }

  async revisar(): Promise<void> {
    const numero = ++this.pedido;
    this.ultimaRevision = Date.now();
    try {
      const fila = await consulta<FilaVersion | null>(
        supabase.from('version_app').select('ultima_version, obligatoria, notas').eq('id', 1).maybeSingle()
      );
      if (numero !== this.pedido) return;
      this._aviso.set(evaluarVersion(VERSION_APP, fila));
    } catch {
      // Sin señal o sin permiso: se deja lo que había. Es un aviso, nunca debe molestar.
      this.ultimaRevision = 0; // y se vuelve a intentar la próxima vez que vuelva a primer plano
    }
  }
}
