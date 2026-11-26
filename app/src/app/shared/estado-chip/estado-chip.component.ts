import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { EstadoEntrega } from '../../core/dominio';
import { chipEntrega } from '../../core/entregas.logica';
import { CLASE_CHIP_TONO } from '../estilos';

/** El estado de una entrega en un solo chip, con los tres colores de la app ("Atrasada" manda sobre el estado). */
@Component({
  selector: 'app-estado-chip',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex items-center' },
  template: `<span class="rounded-full px-2.5 py-1 text-xs font-bold" [class]="clases()">{{ chip().texto }}</span>`,
})
export class EstadoChipComponent {
  readonly estado = input.required<EstadoEntrega>();
  readonly atrasada = input(false);

  protected readonly chip = computed(() => chipEntrega({ estado: this.estado(), atrasada: this.atrasada() }));
  protected readonly clases = computed(() => CLASE_CHIP_TONO[this.chip().tono]);
}
