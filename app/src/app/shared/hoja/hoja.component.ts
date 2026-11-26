import { ChangeDetectionStrategy, Component, HostListener, effect, inject, input, output } from '@angular/core';
import { AtrasService } from '../../core/atras.service';
import { HapticaService } from '../../core/haptica.service';
import { IconoComponent } from '../icono/icono.component';
import { VerAlEnfocarDirective } from '../ver-al-enfocar.directive';

/**
 * Hoja inferior (también sirve de confirmación). Se cierra con el botón atrás de Android, tocando afuera,
 * con la X o con Escape. Si tiene campos, el teclado no los tapa: el contenido scrollea dentro de la hoja.
 */
@Component({
  selector: 'app-hoja',
  standalone: true,
  imports: [IconoComponent, VerAlEnfocarDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (abierta()) {
      <div class="fixed inset-0 z-[60] flex items-end justify-center" role="dialog" aria-modal="true" [attr.aria-label]="titulo()">
        <button type="button" class="hoja-fondo absolute inset-0 bg-black/50" aria-label="Cerrar" tabindex="-1" (click)="pedirCierre()"></button>
        <div
          appVerAlEnfocar
          class="hoja-panel relative max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-cream p-5 shadow-2xl dark:bg-carbon"
          style="padding-bottom: calc(1.25rem + env(safe-area-inset-bottom, 0px))"
        >
          <div class="mb-4 flex items-center justify-between gap-3">
            <h2 class="text-lg">{{ titulo() }}</h2>
            <button type="button" class="tocable -mr-2 flex h-10 w-10 items-center justify-center rounded-full text-stone-500" aria-label="Cerrar" (click)="pedirCierre()">
              <app-icono nombre="cerrar" class="h-5 w-5" />
            </button>
          </div>
          <ng-content />
        </div>
      </div>
    }
  `,
})
export class HojaComponent {
  readonly abierta = input.required<boolean>();
  readonly titulo = input.required<string>();
  /** El usuario quiere cerrarla (atrás, afuera, X, Escape): quien la usa decide si `abierta` pasa a false. */
  readonly cerrar = output<void>();

  private readonly atras = inject(AtrasService);
  private readonly haptica = inject(HapticaService);

  constructor() {
    effect((alLimpiar) => {
      if (!this.abierta()) return;
      alLimpiar(this.atras.alAtras(() => this.cerrar.emit()));
    });
  }

  /** Escape cierra una sola hoja: la primera que lo atiende lo marca como atendido (si no, cerrar una abriría la otra y se cerraría también). */
  @HostListener('document:keydown.escape', ['$event'])
  alEscape(evento: Event): void {
    if (!this.abierta() || evento.defaultPrevented) return;
    evento.preventDefault();
    this.cerrar.emit();
  }

  protected pedirCierre(): void {
    this.haptica.toque();
    this.cerrar.emit();
  }
}
