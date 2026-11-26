import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { Router } from '@angular/router';
import { HapticaService } from '../../core/haptica.service';
import { IconoComponent } from '../icono/icono.component';

/**
 * Cabecera de las pantallas internas: botón de volver, título y (a la derecha) lo que se ponga adentro.
 * Queda pegada arriba; la barra de sincronización la corre si está visible (ver styles.css).
 */
@Component({
  selector: 'app-cabecera',
  standalone: true,
  imports: [IconoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'sticky top-0 z-20 -mx-5 mb-4 block bg-cream/90 px-3 py-2 backdrop-blur dark:bg-carbon/90' },
  template: `
    <div class="flex items-center gap-1">
      <button type="button" class="tocable flex h-11 w-11 shrink-0 items-center justify-center rounded-full" aria-label="Volver" (click)="volver()">
        <app-icono nombre="atras" class="h-6 w-6" />
      </button>
      <h1 class="min-w-0 flex-1 truncate text-xl">{{ titulo() }}</h1>
      <ng-content />
    </div>
  `,
})
export class CabeceraComponent {
  readonly titulo = input.required<string>();
  /** A dónde ir si no hay historial (se abrió la pantalla directo). */
  readonly alternativa = input('/admin');
  /** true: el botón no navega, avisa con `(volverPedido)` (p. ej. para preguntar antes de perder lo cargado). */
  readonly interceptar = input(false);
  readonly volverPedido = output<void>();

  private readonly location = inject(Location);
  private readonly router = inject(Router);
  private readonly haptica = inject(HapticaService);

  protected volver(): void {
    this.haptica.toque();
    if (this.interceptar()) {
      this.volverPedido.emit();
      return;
    }
    if (window.history.length > 1) this.location.back();
    else void this.router.navigateByUrl(this.alternativa());
  }
}
