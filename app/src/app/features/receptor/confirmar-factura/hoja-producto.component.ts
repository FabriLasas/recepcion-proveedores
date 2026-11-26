import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ajustarCantidad, parsearCantidad } from '../../../core/catalogo.logica';
import { recibidaDe, validarCantidadFactura } from '../../../core/factura/confirmacion';
import type { Confirmado, Fila, ItemEntrega, Propuesta } from '../../../core/factura/tipos';
import { cantidadConUnidad, nombreUnidad } from '../../../core/formato';
import { HapticaService } from '../../../core/haptica.service';
import { cantidadParaCampo } from '../../../core/recepcion.logica';
import { CLASE_BOTON_PELIGRO, CLASE_BOTON_PRIMARIO, CLASE_BOTON_SECUNDARIO, CLASE_CAMPO, CLASE_CAMPO_ERROR } from '../../../shared/estilos';
import { HojaComponent } from '../../../shared/hoja/hoja.component';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { RepetirApretadoDirective } from '../../../shared/repetir-apretado.directive';

/** Una fila de la factura en la lista "Elegir renglón", con de quién es ahora. */
export interface FilaElegible {
  fila: Fila;
  /** "Ya es de: Lechuga", "Agregado a mano", "Ignorado", o null si está libre. */
  nota: string | null;
}

/** Lo que eligió el receptor para el producto. */
export type RespuestaProducto =
  | { tipo: 'confirmar' }
  | { tipo: 'corregir'; cantidad: number }
  | { tipo: 'no_esta' }
  | { tipo: 'fila'; indice: number };

type Modo = 'acciones' | 'corregir' | 'renglones';

/**
 * Hoja de un producto en la confirmación de la factura: qué leyó el teléfono y las cuatro respuestas
 * *Confirmar* · *Corregir cantidad* · *Elegir renglón de la factura* · *No está en la factura*.
 * Al elegir un renglón vuelve a las acciones con la cantidad nueva (quien la usa decide si se cierra).
 */
@Component({
  selector: 'app-hoja-producto',
  standalone: true,
  imports: [HojaComponent, IconoComponent, RepetirApretadoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-hoja [abierta]="item() !== null" [titulo]="item()?.nombre ?? ''" (cerrar)="atras()">
      @if (item(); as it) {
        <p class="-mt-2 mb-4 text-sm text-stone-500">Recibiste {{ recibida() }}</p>

        @switch (modo()) {
          @case ('acciones') {
            <div class="mb-5 rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5">
              @if (textoFilas().length) {
                <p class="text-xs font-extrabold uppercase tracking-wide text-stone-500">Lo que leyó el teléfono</p>
                @for (t of textoFilas(); track $index) {
                  <p class="mt-1.5 break-words rounded-lg bg-stone-100 px-2.5 py-1.5 font-mono text-sm dark:bg-white/10">{{ t }}</p>
                }
                <p class="mt-3 text-base">
                  La factura dice:
                  <b class="tabular-nums">{{ propuesta()?.cantidad === null ? 'sin cantidad' : leida() }}</b>
                </p>
                @if (difiere()) {
                  <p class="mt-1 text-sm font-semibold text-primary-700 dark:text-primary-300">No es lo que recibiste: revisalo en la factura.</p>
                }
              } @else {
                <p class="font-semibold">No se encontró en la factura.</p>
                <p class="mt-1 text-sm text-stone-500">
                  {{ filas().length ? 'Buscalo en el papel: elegí el renglón, escribí la cantidad o marcá que no está.' : 'Buscalo en el papel: escribí la cantidad que dice o marcá que no está.' }}
                </p>
              }
            </div>

            <div class="space-y-3">
              @if (propuesta()?.cantidad !== null && propuesta()?.cantidad !== undefined) {
                <button type="button" [class]="botonPrimario" (click)="responder({ tipo: 'confirmar' })">
                  <app-icono nombre="check" class="h-5 w-5" /> Confirmar {{ leida() }}
                </button>
              }
              <button type="button" [class]="botonSecundario" (click)="irA('corregir')">
                <app-icono nombre="editar" class="h-5 w-5" /> Corregir cantidad
              </button>
              @if (filas().length > 0) {
                <button type="button" [class]="botonSecundario" (click)="irA('renglones')">
                  <app-icono nombre="factura" class="h-5 w-5" /> Elegir renglón de la factura
                </button>
              }
              <button type="button" [class]="botonPeligro" (click)="responder({ tipo: 'no_esta' })">No está en la factura</button>
            </div>
          }

          @case ('corregir') {
            <label class="mb-2 block text-base font-bold text-stone-500" for="cantidad-factura">¿Cuánto dice la factura?</label>
            <div class="flex items-center gap-2">
              <button type="button" class="tocable flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5" aria-label="Menos" appRepetir (appRepetir)="paso(-1)">
                <app-icono nombre="menos" class="h-5 w-5" />
              </button>
              <input
                id="cantidad-factura"
                [class]="error() ? campoError : campo"
                class="min-w-0 text-center text-lg font-bold tabular-nums"
                inputmode="decimal"
                autocomplete="off"
                enterkeyhint="done"
                [value]="cantidad()"
                (input)="cantidad.set($any($event.target).value)"
                (keydown.enter)="guardarCorreccion()"
                [attr.aria-invalid]="error() ? 'true' : null"
              />
              <button type="button" class="tocable flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5" aria-label="Más" appRepetir (appRepetir)="paso(1)">
                <app-icono nombre="mas" class="h-5 w-5" />
              </button>
              <span class="w-16 shrink-0 text-sm text-stone-500">{{ unidad() }}</span>
            </div>
            @if (error(); as e) {
              <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
            }
            <p class="mt-3 text-sm text-stone-500">Poné lo que dice el papel, aunque no sea lo que recibiste: la diferencia la ve el administrador.</p>
            <div class="mt-5 space-y-3">
              <button type="button" [class]="botonPrimario" (click)="guardarCorreccion()">Guardar cantidad</button>
              <button type="button" [class]="botonSecundario" (click)="irA('acciones')">Volver</button>
            </div>
          }

          @case ('renglones') {
            <p class="mb-3 text-sm text-stone-500">Tocá el renglón de la factura que es {{ it.nombre }}. La próxima vez se reconoce solo.</p>
            <ul class="space-y-2">
              @for (f of filas(); track f.fila.indice) {
                <li>
                  <button
                    type="button"
                    class="tocable flex w-full flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left"
                    [class]="esDeEste(f.fila.indice) ? 'border-primary-500 bg-primary-50 dark:bg-primary-500/15' : 'border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5'"
                    (click)="elegirFila(f.fila.indice)"
                  >
                    <span class="break-all font-mono text-sm">{{ f.fila.texto }}</span>
                    @if (esDeEste(f.fila.indice)) {
                      <span class="text-xs font-bold text-primary-700 dark:text-primary-300">El que está elegido ahora</span>
                    } @else if (f.nota) {
                      <span class="text-xs font-semibold text-stone-500">{{ f.nota }}</span>
                    }
                  </button>
                </li>
              }
            </ul>
            <button type="button" [class]="botonSecundario + ' mt-4'" (click)="irA('acciones')">Volver</button>
          }
        }
      }
    </app-hoja>
  `,
})
export class HojaProductoComponent {
  /** El producto, o null con la hoja cerrada. */
  readonly item = input<ItemEntrega | null>(null);
  readonly propuesta = input<Propuesta | null>(null);
  readonly decision = input<Confirmado | null>(null);
  /** Todas las filas de la factura (para "Elegir renglón"). */
  readonly filas = input<FilaElegible[]>([]);

  readonly responde = output<RespuestaProducto>();
  readonly cerrar = output<void>();

  private readonly haptica = inject(HapticaService);

  protected readonly campo = CLASE_CAMPO;
  protected readonly campoError = CLASE_CAMPO_ERROR;
  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly botonSecundario = CLASE_BOTON_SECUNDARIO;
  protected readonly botonPeligro = CLASE_BOTON_PELIGRO;

  protected readonly modo = signal<Modo>('acciones');
  protected readonly cantidad = signal('');
  protected readonly intentado = signal(false);

  private readonly idAbierto = computed(() => this.item()?.id ?? null);

  protected readonly recibida = computed(() => {
    const it = this.item();
    return it ? cantidadConUnidad(recibidaDe(it), it.unidad) : '';
  });
  protected readonly leida = computed(() => {
    const it = this.item();
    const c = this.propuesta()?.cantidad;
    return it && c !== null && c !== undefined ? cantidadConUnidad(c, it.unidad) : '';
  });
  protected readonly difiere = computed(() => {
    const it = this.item();
    const c = this.propuesta()?.cantidad;
    return !!it && c !== null && c !== undefined && Math.abs(c - recibidaDe(it)) > 0.001;
  });
  protected readonly textoFilas = computed(() => {
    const indices = this.propuesta()?.filas ?? [];
    return this.filas()
      .filter((f) => indices.includes(f.fila.indice))
      .map((f) => f.fila.texto);
  });
  protected readonly unidad = computed(() => {
    const it = this.item();
    return it ? nombreUnidad(it.unidad, parsearCantidad(this.cantidad()) ?? 2) : '';
  });
  protected readonly error = computed(() => (this.intentado() ? validarCantidadFactura(this.cantidad()).error : null));

  constructor() {
    // Al abrir (o cambiar de producto) arranca en las acciones; no se pisa lo que se está escribiendo.
    effect(
      () => {
        this.idAbierto();
        untracked(() => this.irA('acciones', false));
      },
      { allowSignalWrites: true }
    );
  }

  protected esDeEste(indice: number): boolean {
    return (this.propuesta()?.filas ?? []).includes(indice);
  }

  protected irA(m: Modo, tocar = true): void {
    if (tocar) this.haptica.toque();
    if (m === 'corregir') {
      const it = this.item();
      const actual = this.decision()?.cantidad ?? this.propuesta()?.cantidad ?? (it ? recibidaDe(it) : 0);
      this.cantidad.set(cantidadParaCampo(actual));
      this.intentado.set(false);
    }
    this.modo.set(m);
  }

  protected paso(dir: 1 | -1): void {
    const it = this.item();
    if (!it) return;
    this.haptica.toque();
    this.cantidad.set(cantidadParaCampo(ajustarCantidad(parsearCantidad(this.cantidad()) ?? 0, dir, it.unidad)));
  }

  protected guardarCorreccion(): void {
    this.intentado.set(true);
    const r = validarCantidadFactura(this.cantidad());
    if (r.cantidad === null) {
      this.haptica.alerta();
      return;
    }
    this.responder({ tipo: 'corregir', cantidad: r.cantidad });
  }

  protected elegirFila(indice: number): void {
    this.modo.set('acciones');
    this.responder({ tipo: 'fila', indice });
  }

  protected responder(r: RespuestaProducto): void {
    this.responde.emit(r);
  }

  /** Atrás / afuera / X: cierra (sin decidir nada). "Volver" lleva de una sub-pantalla a las acciones. */
  protected atras(): void {
    this.cerrar.emit();
  }
}
