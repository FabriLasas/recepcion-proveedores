import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TIRO_UMBRAL, alcanzoUmbral, distanciaTiro } from '../../core/gestos.logica';
import { HapticaService } from '../../core/haptica.service';

/** Cuánto queda bajada la lista mientras actualiza (px). */
const REPOSO = 52;
/** Aunque la respuesta llegue al toque, el indicador se queda un instante para que se note. */
const MINIMO_VISIBLE_MS = 600;

/**
 * Tirar para actualizar. Envuelve una pantalla que scrollea con la ventana: si se tira hacia abajo estando
 * arriba de todo, aparece el indicador, vibra al llegar al umbral y al soltar emite `(refrescar)`.
 * `refrescando` es true mientras la pantalla está pidiendo los datos.
 */
@Component({
  selector: 'app-pull-refresh',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="relative">
      <div
        class="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center overflow-hidden"
        style="height: 52px; margin-top: -52px"
        [style.transform]="'translateY(' + desplazamiento() + 'px)'"
        [style.transition]="arrastrando() ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'"
        [style.opacity]="opacidad()"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 24 24"
          class="h-6 w-6 text-marca-700 dark:text-marca-300"
          [class.animate-spin]="activo()"
          [style.transform]="activo() ? null : 'rotate(' + giro() + 'deg)'"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
        >
          <path d="M21 12a9 9 0 1 1-6.2-8.55" />
          <path d="M21 3v6h-6" />
        </svg>
      </div>
      <div
        [style.transform]="desplazamiento() > 0 ? 'translateY(' + desplazamiento() + 'px)' : null"
        [style.transition]="arrastrando() ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'"
      >
        <ng-content />
      </div>
    </div>
  `,
})
export class PullRefreshComponent {
  readonly refrescando = input(false);
  readonly refrescar = output<void>();

  private readonly haptica = inject(HapticaService);

  protected readonly tiro = signal(0);
  protected readonly arrastrando = signal(false);
  /** Ya se soltó y se está esperando a que termine de actualizar. */
  protected readonly activo = signal(false);

  protected readonly desplazamiento = computed(() => (this.arrastrando() ? this.tiro() : this.activo() ? REPOSO : 0));
  protected readonly opacidad = computed(() => (this.activo() ? 1 : Math.min(1, this.tiro() / (TIRO_UMBRAL * 0.8))));
  protected readonly giro = computed(() => Math.round((this.tiro() / TIRO_UMBRAL) * 270));

  private inicioX = 0;
  private inicioY: number | null = null;
  private listo = false;
  private minimoCumplido = true;
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      this.refrescando();
      untracked(() => this.revisarFin());
    });
    inject(DestroyRef).onDestroy(() => this.temporizador && clearTimeout(this.temporizador));
  }

  @HostListener('touchstart', ['$event'])
  alTocar(e: TouchEvent): void {
    if (this.activo() || e.touches.length !== 1 || window.scrollY > 0) {
      this.inicioY = null;
      return;
    }
    this.inicioX = e.touches[0].clientX;
    this.inicioY = e.touches[0].clientY;
    this.listo = false;
  }

  @HostListener('touchmove', ['$event'])
  alMover(e: TouchEvent): void {
    if (this.inicioY === null) return;
    const dy = e.touches[0].clientY - this.inicioY;
    const dx = Math.abs(e.touches[0].clientX - this.inicioX);
    if (window.scrollY > 0 || dy <= 0 || dx > dy) {
      // Scrolleo normal (o gesto de costado): no es un tiro.
      if (this.arrastrando()) this.cancelar();
      return;
    }
    const d = distanciaTiro(dy);
    this.arrastrando.set(true);
    this.tiro.set(d);
    const llego = alcanzoUmbral(d);
    if (llego && !this.listo) this.haptica.toque(); // se siente cuando ya va a actualizar al soltar
    this.listo = llego;
  }

  @HostListener('touchend')
  @HostListener('touchcancel')
  alSoltar(): void {
    if (this.inicioY === null) return;
    this.inicioY = null;
    if (!this.arrastrando()) return;
    const actualiza = this.listo;
    this.arrastrando.set(false);
    this.tiro.set(0);
    this.listo = false;
    if (!actualiza) return;
    this.activo.set(true);
    this.minimoCumplido = false;
    this.temporizador = setTimeout(() => {
      this.minimoCumplido = true;
      this.revisarFin();
    }, MINIMO_VISIBLE_MS);
    this.refrescar.emit();
  }

  private cancelar(): void {
    this.arrastrando.set(false);
    this.tiro.set(0);
    this.listo = false;
    this.inicioY = null;
  }

  private revisarFin(): void {
    if (this.activo() && this.minimoCumplido && !this.refrescando()) this.activo.set(false);
  }
}
