import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import type { Fila, ItemEntrega } from '../../../core/factura/tipos';
import { HapticaService } from '../../../core/haptica.service';
import { CLASE_BOTON_PRIMARIO, CLASE_BOTON_SECUNDARIO } from '../../../shared/estilos';
import { HojaComponent } from '../../../shared/hoja/hoja.component';
import { IconoComponent } from '../../../shared/icono/icono.component';

/** Un producto del pedido en la lista "Es un producto del pedido", con cómo está. */
export interface ProductoElegible {
  item: ItemEntrega;
  /** "Confirmado" / "Por revisar". */
  estado: string;
}

/**
 * Hoja de un renglón de la factura que no se asignó a nada: *Es un producto del pedido* (elegir cuál) ·
 * *Es algo que no estaba en el pedido* (va a la hoja del extra, precargada) · *Ignorar*.
 */
@Component({
  selector: 'app-hoja-renglon',
  standalone: true,
  imports: [HojaComponent, IconoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-hoja [abierta]="fila() !== null" titulo="Renglón de la factura" (cerrar)="cerrar.emit()">
      @if (fila(); as f) {
        <p class="-mt-1 mb-5 break-all rounded-xl bg-white px-3 py-2.5 font-mono text-sm shadow-sm dark:bg-white/5">{{ f.texto }}</p>
        @if (modo() === 'acciones') {
          <div class="space-y-3">
            <button type="button" [class]="botonSecundario" (click)="elegirProducto()">
              <app-icono nombre="check" class="h-5 w-5" /> Es un producto del pedido
            </button>
            <button type="button" [class]="botonPrimario" (click)="extra.emit()">
              <app-icono nombre="mas" class="h-5 w-5" /> Es algo que no estaba en el pedido
            </button>
            <button type="button" class="tocable flex w-full items-center justify-center rounded-2xl px-5 py-3.5 text-base font-bold text-stone-500" (click)="ignorar.emit()">
              Ignorar (encabezado, total, otra cosa)
            </button>
          </div>
        } @else {
          <p class="mb-3 text-sm text-stone-500">¿Cuál de los productos del pedido es? La próxima vez se reconoce solo.</p>
          <ul class="space-y-2">
            @for (p of productos(); track p.item.id) {
              <li>
                <button
                  type="button"
                  class="tocable flex w-full items-center justify-between gap-3 rounded-xl border border-stone-300 bg-white px-4 py-3 text-left dark:border-stone-500/40 dark:bg-white/5"
                  (click)="asignar.emit(p.item.id)"
                >
                  <span class="font-semibold">{{ p.item.nombre }}</span>
                  <span class="shrink-0 text-xs font-semibold text-stone-500">{{ p.estado }}</span>
                </button>
              </li>
            }
          </ul>
          <button type="button" [class]="botonSecundario + ' mt-4'" (click)="modo.set('acciones')">Volver</button>
        }
      }
    </app-hoja>
  `,
})
export class HojaRenglonComponent {
  readonly fila = input<Fila | null>(null);
  readonly productos = input<ProductoElegible[]>([]);

  readonly asignar = output<string>();
  readonly extra = output<void>();
  readonly ignorar = output<void>();
  readonly cerrar = output<void>();

  private readonly haptica = inject(HapticaService);

  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly botonSecundario = CLASE_BOTON_SECUNDARIO;
  protected readonly modo = signal<'acciones' | 'productos'>('acciones');

  private readonly abierta = computed(() => this.fila()?.indice ?? null);

  constructor() {
    effect(
      () => {
        this.abierta();
        untracked(() => this.modo.set('acciones'));
      },
      { allowSignalWrites: true }
    );
  }

  protected elegirProducto(): void {
    this.haptica.toque();
    this.modo.set('productos');
  }
}
