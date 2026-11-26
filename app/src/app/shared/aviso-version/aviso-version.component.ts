import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { AtrasService } from '../../core/atras.service';
import { HapticaService } from '../../core/haptica.service';
import { VersionService } from '../../core/version.service';
import { IconoComponent } from '../icono/icono.component';

/**
 * Aviso de versión nueva de la app.
 *  - Normal: barra arriba con "Actualizar" (baja el APK por el link fijo) y "Ahora no" (vuelve a la próxima vez
 *    que se abra la app).
 *  - Obligatoria: pantalla completa que no se puede cerrar; "atrás" saca de la app en vez de cerrarla.
 */
@Component({
  selector: 'app-aviso-version',
  standalone: true,
  imports: [IconoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (version.aviso(); as aviso) {
      @if (aviso.obligatoria) {
        <div
          class="fixed inset-0 z-[70] flex items-center justify-center bg-cream px-6 dark:bg-carbon"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="version-titulo"
          style="padding-top: env(safe-area-inset-top, 0px); padding-bottom: env(safe-area-inset-bottom, 0px)"
        >
          <div class="entrar w-full max-w-sm text-center">
            <span class="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-marca-100 text-marca-700 dark:bg-marca-500/15 dark:text-marca-300">
              <app-icono nombre="descargar" class="h-8 w-8" />
            </span>
            <h2 id="version-titulo" class="mt-5 text-2xl">Hay que actualizar la app</h2>
            <p class="mt-2 text-stone-500">
              Salió la versión {{ aviso.version }} y hace falta instalarla para seguir usando la app.
            </p>
            @if (aviso.notas) {
              <p class="mt-3 rounded-2xl bg-white p-4 text-left text-sm shadow-sm dark:bg-white/5">{{ aviso.notas }}</p>
            }
            <a
              [href]="aviso.url"
              target="_blank"
              rel="noopener"
              class="tocable mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-marca-600 px-5 py-4 text-base font-bold text-white shadow-lg shadow-marca-600/25 dark:bg-marca-500"
              (click)="haptica.toque()"
            >
              <app-icono nombre="descargar" class="h-5 w-5" />
              Descargar versión {{ aviso.version }}
            </a>
            <p class="mt-3 text-xs text-stone-500">Cuando termine de bajar, abrí el archivo para instalarla.</p>
          </div>
        </div>
      } @else if (!version.descartado()) {
        <div
          class="entrar flex items-start gap-3 bg-sage-600 px-4 py-3 text-sm text-white dark:bg-sage-700"
          role="status"
          aria-live="polite"
        >
          <app-icono nombre="descargar" class="mt-0.5 h-5 w-5" />
          <div class="min-w-0 flex-1">
            <p class="font-bold">Hay una versión nueva: {{ aviso.version }}</p>
            @if (aviso.notas) {
              <p class="mt-0.5 text-white/90">{{ aviso.notas }}</p>
            }
            <div class="mt-2 flex items-center gap-2">
              <a
                [href]="aviso.url"
                target="_blank"
                rel="noopener"
                class="tocable rounded-full bg-white px-4 py-1.5 font-bold text-sage-700"
                (click)="haptica.toque()"
              >
                Actualizar
              </a>
              <button type="button" class="tocable rounded-full px-3 py-1.5 font-semibold underline underline-offset-2" (click)="ahoraNo()">
                Ahora no
              </button>
            </div>
          </div>
        </div>
      }
    }
  `,
})
export class AvisoVersionComponent {
  protected readonly version = inject(VersionService);
  protected readonly haptica = inject(HapticaService);
  private readonly atras = inject(AtrasService);

  constructor() {
    // Con la obligatoria abierta, "atrás" no la cierra ni vuelve a la pantalla de abajo: saca de la app.
    effect((alLimpiar) => {
      if (!this.version.aviso()?.obligatoria) return;
      alLimpiar(
        this.atras.alAtras(() => {
          if (Capacitor.isNativePlatform()) void App.exitApp();
        })
      );
    });
  }

  protected ahoraNo(): void {
    this.haptica.toque();
    this.version.descartar();
  }
}
