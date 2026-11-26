import { Injectable, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

const CLAVE = 'recepcion_haptica';

/**
 * Vibración con significado: toque (tocar algo), exito (se guardó / se cerró bien),
 * alerta (hay que mirar algo) y error (no se pudo). Todo respeta el interruptor de Ajustes.
 */
@Injectable({ providedIn: 'root' })
export class HapticaService {
  private readonly _activa = signal(this.leer());
  readonly activa = this._activa.asReadonly();

  establecer(valor: boolean): void {
    this._activa.set(valor);
    try {
      localStorage.setItem(CLAVE, valor ? '1' : '0');
    } catch {
      // sin almacenamiento: vale para esta sesión nada más
    }
    if (valor) this.toque(); // al prenderlo, se siente
  }

  toque(): void {
    this.correr(() => Haptics.impact({ style: ImpactStyle.Light }));
  }

  exito(): void {
    this.correr(() => Haptics.notification({ type: NotificationType.Success }));
  }

  alerta(): void {
    this.correr(() => Haptics.notification({ type: NotificationType.Warning }));
  }

  error(): void {
    this.correr(() => Haptics.notification({ type: NotificationType.Error }));
  }

  private correr(accion: () => Promise<void>): void {
    if (!this._activa() || !Capacitor.isNativePlatform()) return;
    accion().catch(() => undefined); // un teléfono sin vibrador no es un error
  }

  private leer(): boolean {
    try {
      return localStorage.getItem(CLAVE) !== '0';
    } catch {
      return true;
    }
  }
}
