import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { valorAnimado } from '../../core/gestos.logica';

const DURACION_MS = 650;

/**
 * Progreso "3/8" con el número que cuenta hasta el valor nuevo (y arranca desde 0 al aparecer) y una
 * barra que acompaña. Con "reducir movimiento" salta directo al valor.
 */
@Component({
  selector: 'app-progreso-animado',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', role: 'img', '[attr.aria-label]': 'etiqueta()' },
  template: `
    <div class="flex items-baseline justify-end gap-0.5 font-display text-lg font-extrabold leading-none tabular-nums">
      <span [class]="completo() ? 'text-sage-600 dark:text-emerald-300' : ''">{{ mostrado() }}</span>
      <span class="text-sm text-stone-500">/{{ total() }}</span>
    </div>
    <div class="mt-2 h-1.5 w-16 overflow-hidden rounded-full bg-stone-200 dark:bg-white/10">
      <div
        class="h-full rounded-full bg-sage-600 dark:bg-emerald-400"
        [style.width.%]="porcentaje()"
      ></div>
    </div>
  `,
})
export class ProgresoAnimadoComponent {
  readonly marcados = input.required<number>();
  readonly total = input.required<number>();

  protected readonly mostrado = signal(0);
  protected readonly porcentaje = computed(() => (this.total() > 0 ? Math.round((this.mostrado() / this.total()) * 100) : 0));
  protected readonly completo = computed(() => this.total() > 0 && this.marcados() >= this.total());
  protected readonly etiqueta = computed(() => `${this.marcados()} de ${this.total()} productos marcados`);

  private cuadro = 0;

  constructor() {
    effect(() => {
      const hasta = this.marcados();
      untracked(() => this.animarHasta(hasta));
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.cuadro));
  }

  private animarHasta(hasta: number): void {
    cancelAnimationFrame(this.cuadro);
    const desde = this.mostrado();
    const reducido = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducido || desde === hasta) {
      this.mostrado.set(hasta);
      return;
    }
    const inicio = performance.now();
    const paso = (ahora: number) => {
      const t = (ahora - inicio) / DURACION_MS;
      this.mostrado.set(valorAnimado(desde, hasta, t));
      if (t < 1) this.cuadro = requestAnimationFrame(paso);
    };
    this.cuadro = requestAnimationFrame(paso);
  }
}
