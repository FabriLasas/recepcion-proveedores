import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ajustarCantidad, parsearCantidad } from '../../../core/catalogo.logica';
import { UNIDADES, type Producto, type Unidad } from '../../../core/dominio';
import { type BorradorExtra, borradorDesdeProducto, validarExtra } from '../../../core/factura/confirmacion';
import { normalizar } from '../../../core/factura/emparejar';
import type { Extra } from '../../../core/factura/tipos';
import { nombreUnidad } from '../../../core/formato';
import { HapticaService } from '../../../core/haptica.service';
import { cantidadParaCampo } from '../../../core/recepcion.logica';
import { CLASE_BOTON_PELIGRO, CLASE_BOTON_PRIMARIO, CLASE_BOTON_SECUNDARIO, CLASE_CAMPO, CLASE_CAMPO_ERROR } from '../../../shared/estilos';
import { HojaComponent } from '../../../shared/hoja/hoja.component';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { RepetirApretadoDirective } from '../../../shared/repetir-apretado.directive';

/** Con qué se abre la hoja. */
export interface PedidoExtra {
  borrador: BorradorExtra;
  /** Posición del extra que se edita, o null si es nuevo. */
  en: number | null;
  /** 'buscar' = elegir del catálogo o escribir uno; 'datos' = nombre, unidad y cantidad. */
  modo: 'buscar' | 'datos';
  /** Texto de la fila de la factura de la que sale (si sale de una). */
  filaTexto: string | null;
}

/**
 * "Agregar algo de la factura": un producto del catálogo del proveedor que no estaba en el pedido, o uno
 * escrito a mano (nombre + unidad), y la cantidad facturada. Queda como extra (`origen: 'manual'`); un
 * producto escrito acá no se agrega al catálogo. También edita y borra los extras ya cargados.
 */
@Component({
  selector: 'app-hoja-extra',
  standalone: true,
  imports: [HojaComponent, IconoComponent, RepetirApretadoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-hoja [abierta]="pedido() !== null" [titulo]="titulo()" (cerrar)="cerrar.emit()">
      @if (pedido(); as p) {
        @if (p.filaTexto) {
          <p class="-mt-1 mb-4 break-all rounded-xl bg-white px-3 py-2 font-mono text-sm shadow-sm dark:bg-white/5">{{ p.filaTexto }}</p>
        }

        @if (modo() === 'buscar') {
          <label class="sr-only" for="buscar-producto">Buscar en el catálogo</label>
          <input
            id="buscar-producto"
            [class]="campo"
            type="search"
            placeholder="Buscar en los productos del proveedor"
            autocomplete="off"
            enterkeyhint="search"
            [value]="busqueda()"
            (input)="busqueda.set($any($event.target).value)"
          />

          <button
            type="button"
            class="tocable mt-3 flex w-full items-center gap-3 rounded-xl border-2 border-dashed border-primary-500/60 px-4 py-3 text-left font-bold text-primary-700 dark:text-primary-300"
            (click)="escribirOtro()"
          >
            <app-icono nombre="editar" class="h-5 w-5" />
            <span>
              Escribir otro producto
              @if (busqueda().trim()) {
                <span class="block text-sm font-semibold">“{{ busqueda().trim() }}”</span>
              }
            </span>
          </button>

          <div class="mt-4">
            @if (cargando()) {
              <div class="space-y-2" aria-busy="true" aria-label="Cargando el catálogo">
                @for (n of [1, 2, 3]; track n) {
                  <div class="h-12 animate-pulse rounded-xl bg-stone-200/70 dark:bg-white/5"></div>
                }
              </div>
            } @else if (productos() === null) {
              <p class="rounded-xl bg-stone-200/70 px-4 py-3 text-sm dark:bg-white/10">Sin conexión no se puede ver el catálogo. Escribí el producto a mano.</p>
            } @else {
              <p class="mb-2 px-1 text-xs font-extrabold uppercase tracking-wide text-stone-500">Del catálogo (no estaban en el pedido)</p>
              <ul class="space-y-2">
                @for (pr of filtrados(); track pr.id) {
                  <li>
                    <button
                      type="button"
                      class="tocable flex w-full items-center justify-between gap-3 rounded-xl border border-stone-300 bg-white px-4 py-3 text-left dark:border-stone-500/40 dark:bg-white/5"
                      (click)="elegir(pr)"
                    >
                      <span class="font-semibold">{{ pr.nombre }}</span>
                      <span class="shrink-0 text-sm text-stone-500">{{ pr.unidad }}</span>
                    </button>
                  </li>
                } @empty {
                  <li class="px-1 text-sm text-stone-500">
                    {{ busqueda().trim() ? 'No hay ninguno con ese nombre.' : 'No hay otros productos en el catálogo.' }}
                  </li>
                }
              </ul>
            }
          </div>
        } @else {
          @if (borrador().producto_id) {
            <div class="mb-5 flex items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5">
              <div class="min-w-0">
                <p class="font-bold">{{ borrador().nombre }}</p>
                <p class="text-sm text-stone-500">Del catálogo · {{ borrador().unidad }}</p>
              </div>
              <button type="button" class="tocable shrink-0 rounded-full px-3 py-2 text-sm font-bold text-marca-700 dark:text-marca-300" (click)="irABuscar()">Cambiar</button>
            </div>
          } @else {
            <div class="mb-5">
              <label class="mb-2 block text-base font-bold text-stone-500" for="nombre-extra">Producto</label>
              <input
                id="nombre-extra"
                [class]="errores().nombre ? campoError : campo"
                autocomplete="off"
                autocapitalize="sentences"
                enterkeyhint="next"
                placeholder="Como dice la factura"
                [value]="borrador().nombre"
                (input)="cambiar({ nombre: $any($event.target).value })"
                [attr.aria-invalid]="errores().nombre ? 'true' : null"
              />
              @if (errores().nombre; as e) {
                <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
              }
              @if (hayCatalogo()) {
                <button type="button" class="tocable mt-2 rounded-full px-1 py-1 text-sm font-bold text-marca-700 dark:text-marca-300" (click)="irABuscar()">Elegir del catálogo</button>
              }
            </div>
            <fieldset class="mb-5">
              <legend class="mb-2 text-base font-bold text-stone-500">Unidad</legend>
              <div class="flex flex-wrap gap-2" role="radiogroup" aria-label="Unidad">
                @for (u of unidades; track u) {
                  <button
                    type="button"
                    role="radio"
                    [attr.aria-checked]="borrador().unidad === u"
                    class="tocable min-h-11 rounded-full border px-4 py-2 text-sm font-bold"
                    [class]="borrador().unidad === u ? 'border-marca-500 bg-marca-600 text-white dark:bg-marca-500' : 'border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5'"
                    (click)="elegirUnidad(u)"
                  >
                    {{ u }}
                  </button>
                }
              </div>
              @if (errores().unidad; as e) {
                <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
              }
            </fieldset>
          }

          <div class="mb-6">
            <label class="mb-2 block text-base font-bold text-stone-500" for="cantidad-extra">¿Cuánto dice la factura?</label>
            <div class="flex items-center gap-2">
              <button type="button" class="tocable flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5" aria-label="Menos" appRepetir (appRepetir)="paso(-1)">
                <app-icono nombre="menos" class="h-5 w-5" />
              </button>
              <input
                id="cantidad-extra"
                [class]="errores().cantidad ? campoError : campo"
                class="min-w-0 text-center text-lg font-bold tabular-nums"
                inputmode="decimal"
                autocomplete="off"
                enterkeyhint="done"
                [value]="borrador().cantidad"
                (input)="cambiar({ cantidad: $any($event.target).value })"
                (keydown.enter)="guardarExtra()"
                [attr.aria-invalid]="errores().cantidad ? 'true' : null"
              />
              <button type="button" class="tocable flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5" aria-label="Más" appRepetir (appRepetir)="paso(1)">
                <app-icono nombre="mas" class="h-5 w-5" />
              </button>
              <span class="w-16 shrink-0 text-sm text-stone-500">{{ unidadTexto() }}</span>
            </div>
            @if (errores().cantidad; as e) {
              <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
            }
          </div>

          <div class="space-y-3">
            <button type="button" [class]="botonPrimario" (click)="guardarExtra()">
              {{ p.en === null ? 'Agregar' : 'Guardar cambios' }}
            </button>
            @if (p.en !== null) {
              <button type="button" [class]="botonPeligro" (click)="borrar.emit(p.en)">
                <app-icono nombre="borrar" class="h-5 w-5" /> Borrar
              </button>
            } @else if (!p.filaTexto) {
              <button type="button" [class]="botonSecundario" (click)="irABuscar()">Volver</button>
            }
          </div>
        }
      }
    </app-hoja>
  `,
})
export class HojaExtraComponent {
  readonly pedido = input<PedidoExtra | null>(null);
  /** Productos del proveedor que no están en el pedido; null = sin señal y sin nada guardado. */
  readonly productos = input<Producto[] | null>([]);
  readonly cargando = input(false);

  readonly guardar = output<{ extra: Extra; en: number | null }>();
  readonly borrar = output<number>();
  readonly cerrar = output<void>();

  private readonly haptica = inject(HapticaService);

  protected readonly campo = CLASE_CAMPO;
  protected readonly campoError = CLASE_CAMPO_ERROR;
  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly botonSecundario = CLASE_BOTON_SECUNDARIO;
  protected readonly botonPeligro = CLASE_BOTON_PELIGRO;
  protected readonly unidades = UNIDADES;

  protected readonly modo = signal<'buscar' | 'datos'>('buscar');
  protected readonly borrador = signal<BorradorExtra>({ nombre: '', unidad: null, cantidad: '', producto_id: null, fila: null });
  protected readonly busqueda = signal('');
  protected readonly intentado = signal(false);

  protected readonly titulo = computed(() => {
    const p = this.pedido();
    if (p?.en !== null && p?.en !== undefined) return 'Editar lo agregado';
    return p?.filaTexto ? 'Algo que no estaba en el pedido' : 'Agregar algo de la factura';
  });
  protected readonly hayCatalogo = computed(() => (this.productos()?.length ?? 0) > 0);
  protected readonly filtrados = computed(() => {
    const q = normalizar(this.busqueda()).split(' ').filter(Boolean);
    const lista = this.productos() ?? [];
    return q.length ? lista.filter((p) => q.every((t) => normalizar(p.nombre).includes(t))) : lista;
  });
  protected readonly errores = computed(() => (this.intentado() ? validarExtra(this.borrador()).errores : {}));
  protected readonly unidadTexto = computed(() => {
    const u = this.borrador().unidad;
    return u ? nombreUnidad(u, parsearCantidad(this.borrador().cantidad) ?? 2) : '';
  });

  constructor() {
    // Solo al abrir: lo que se está escribiendo no se pisa.
    effect(
      () => {
        const p = this.pedido();
        untracked(() => {
          if (!p) return;
          this.borrador.set({ ...p.borrador });
          this.modo.set(p.modo);
          this.busqueda.set('');
          this.intentado.set(false);
        });
      },
      { allowSignalWrites: true }
    );
  }

  protected cambiar(c: Partial<BorradorExtra>): void {
    this.borrador.update((b) => ({ ...b, ...c }));
  }

  protected elegirUnidad(u: Unidad): void {
    this.haptica.toque();
    this.cambiar({ unidad: u });
  }

  protected elegir(pr: Producto): void {
    this.haptica.toque();
    const b = this.borrador();
    this.borrador.set(borradorDesdeProducto(pr, b.cantidad, b.fila));
    this.intentado.set(false);
    this.modo.set('datos');
  }

  protected escribirOtro(): void {
    this.haptica.toque();
    const b = this.borrador();
    const nombre = this.busqueda().trim() || (b.producto_id ? '' : b.nombre);
    this.borrador.set({ nombre, unidad: b.producto_id ? null : b.unidad, cantidad: b.cantidad, producto_id: null, fila: b.fila });
    this.intentado.set(false);
    this.modo.set('datos');
  }

  protected irABuscar(): void {
    this.haptica.toque();
    this.modo.set('buscar');
  }

  protected paso(dir: 1 | -1): void {
    this.haptica.toque();
    const b = this.borrador();
    this.cambiar({ cantidad: cantidadParaCampo(ajustarCantidad(parsearCantidad(b.cantidad) ?? 0, dir, b.unidad ?? 'unidad')) });
  }

  protected guardarExtra(): void {
    this.intentado.set(true);
    const r = validarExtra(this.borrador());
    if (!r.extra) {
      this.haptica.alerta();
      return;
    }
    this.guardar.emit({ extra: r.extra, en: this.pedido()?.en ?? null });
  }
}
