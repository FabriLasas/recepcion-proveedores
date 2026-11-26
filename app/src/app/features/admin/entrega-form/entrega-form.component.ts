import { Location, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { coincideBusqueda, proveedoresParaElegir, repetirPedido } from '../../../core/armado.logica';
import { CatalogoService } from '../../../core/catalogo.service';
import { ajustarCantidad, pasoDe, parsearCantidad } from '../../../core/catalogo.logica';
import { UNIDADES, type Producto, type Proveedor, type Unidad } from '../../../core/dominio';
import { EntregasService } from '../../../core/entregas.service';
import { MAX_NOTA, fechaLarga, hoyISO, sumarDias, textoProductos } from '../../../core/entregas.logica';
import { ErrorApp, interpretarError } from '../../../core/errores';
import { cantidadConUnidad, formatearCantidad, formatearFechaCorta } from '../../../core/formato';
import { HapticaService } from '../../../core/haptica.service';
import { CabeceraComponent } from '../../../shared/cabecera/cabecera.component';
import { CLASE_BOTON_PRIMARIO, CLASE_CAMPO } from '../../../shared/estilos';
import { HojaComponent } from '../../../shared/hoja/hoja.component';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { RepetirApretadoDirective } from '../../../shared/repetir-apretado.directive';
import { VerAlEnfocarDirective } from '../../../shared/ver-al-enfocar.directive';

interface FilaProducto {
  producto: Producto;
  /** 0 = no va en la entrega. */
  cantidad: number;
}

const porNombre = (a: FilaProducto, b: FilaProducto) =>
  a.producto.nombre.localeCompare(b.producto.nombre, 'es', { sensitivity: 'base' });

/**
 * Nueva entrega y edición (solo si sigue Programada): proveedor (hoja con buscador, los más usados arriba) →
 * fecha (por defecto mañana) → productos del catálogo con stepper (mantener apretado repite). Arriba de la
 * lista: "Repetir la última entrega", lo que ya va en el pedido y un buscador; los productos del último pedido
 * van primero. "Producto nuevo" lo crea en el catálogo y lo suma.
 */
@Component({
  selector: 'app-entrega-form',
  standalone: true,
  imports: [FormsModule, NgTemplateOutlet, RouterLink, CabeceraComponent, HojaComponent, IconoComponent, RepetirApretadoDirective, VerAlEnfocarDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div appVerAlEnfocar class="mx-auto min-h-[100dvh] max-w-md px-5 pt-3 md:max-w-3xl">
      <app-cabecera [titulo]="editando() ? 'Editar entrega' : 'Nueva entrega'" [alternativa]="editando() ? '/admin/entregas/' + id() : '/admin'" />

      @if (bloqueo(); as b) {
        <div class="entrar rounded-2xl bg-white p-6 text-center shadow-sm dark:bg-white/5" role="alert">
          <p class="font-display text-lg font-extrabold">No se puede editar</p>
          <p class="mt-1 text-stone-500">{{ b }}</p>
          <a [routerLink]="['/admin/entregas', id()]" class="tocable mt-4 inline-block rounded-full px-4 py-2 font-bold text-marca-700 dark:text-marca-300">Ver la entrega</a>
        </div>
      } @else {
        @if (errorCarga(); as e) {
          <div class="entrar mb-5 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
            {{ e.mensaje }}
            <button type="button" class="tocable ml-2 rounded-full bg-white/60 px-3 py-1 font-bold dark:bg-white/10" (click)="iniciar()">Reintentar</button>
          </div>
        }

        <section class="entrar mb-6">
          <label for="proveedor" class="mb-1.5 block text-sm font-semibold">Proveedor</label>
          @if (editando()) {
            <p class="rounded-xl bg-stone-200/60 px-4 py-3.5 font-semibold dark:bg-white/5">{{ proveedorNombre() }}</p>
          } @else if (proveedoresCargados() && proveedores().length === 0) {
            <p class="rounded-xl bg-white p-4 text-stone-500 shadow-sm dark:bg-white/5">
              Primero cargá un proveedor.
              <a routerLink="/admin/proveedores/nuevo" class="font-bold text-marca-700 dark:text-marca-300">Crear proveedor</a>
            </p>
          } @else {
            <button
              id="proveedor"
              type="button"
              class="tocable flex w-full items-center justify-between gap-3 rounded-xl border border-stone-300 bg-white px-4 py-3.5 text-left text-base dark:border-stone-500/40 dark:bg-white/5"
              [disabled]="guardando() || !proveedoresCargados()"
              (click)="abrirProveedores()"
            >
              <span class="min-w-0 truncate" [class]="proveedorId() ? 'font-semibold' : 'text-stone-500'">{{ proveedorNombre() || 'Elegí un proveedor…' }}</span>
              <span class="shrink-0 text-sm font-bold text-marca-700 dark:text-marca-300">{{ proveedorId() ? 'Cambiar' : 'Elegir' }}</span>
            </button>
          }
        </section>

        <section class="entrar mb-6" style="animation-delay: 50ms">
          <label for="fecha" class="mb-1.5 block text-sm font-semibold">Fecha de entrega</label>
          <input id="fecha" name="fecha" type="date" [class]="campo" [ngModel]="fecha()" (ngModelChange)="fecha.set($event)" [disabled]="guardando()" />
          <div class="mt-2 flex items-center gap-2">
            <button type="button" class="tocable rounded-full border px-3.5 py-1.5 text-sm font-bold" [class]="fecha() === hoy ? chipActivo : chipInactivo" (click)="fijarFecha(hoy)">Hoy</button>
            <button type="button" class="tocable rounded-full border px-3.5 py-1.5 text-sm font-bold" [class]="fecha() === manana ? chipActivo : chipInactivo" (click)="fijarFecha(manana)">Mañana</button>
            @if (fecha()) {
              <span class="ml-1 text-sm text-stone-500">{{ fechaLegible() }}</span>
            }
          </div>
        </section>

        <!-- Anotación para el receptor: escondida hasta que se pide (o si ya hay una) -->
        <section class="entrar mb-6" style="animation-delay: 75ms">
          @if (conNota()) {
            <label for="nota" class="mb-1.5 block text-sm font-semibold">Anotación para el receptor</label>
            <textarea
              id="nota"
              name="nota"
              rows="3"
              [maxLength]="maxNota"
              placeholder="Ej.: viene con 2 cajas de más, revisar vencimientos…"
              [class]="campo + ' resize-none'"
              [ngModel]="nota()"
              (ngModelChange)="nota.set($event)"
              [disabled]="guardando()"
            ></textarea>
            <p class="mt-1 text-xs text-stone-500">La ve al recibir la entrega.</p>
          } @else {
            <button type="button" class="tocable flex items-center gap-1.5 rounded-full px-1 py-1 text-sm font-bold text-marca-700 dark:text-marca-300" (click)="abrirNota()">
              <app-icono nombre="mas" class="h-4 w-4" />
              Agregar una anotación para el receptor
            </button>
          }
        </section>

        @if (proveedorId()) {
          <section class="entrar pb-6" style="animation-delay: 100ms">
            <div class="mb-2 flex items-center justify-between">
              <h2 class="text-lg">Productos</h2>
              <button type="button" class="tocable flex h-10 items-center gap-1.5 rounded-full border border-stone-300 bg-white pl-3 pr-4 text-sm font-bold dark:border-stone-500/40 dark:bg-white/5" (click)="abrirNuevo()">
                <app-icono nombre="mas" class="h-5 w-5" />
                Producto nuevo
              </button>
            </div>
            @if (!editando() && ultima(); as u) {
              @if (cantidadProductos() === 0 && u.items.length > 0) {
                <button
                  type="button"
                  class="tocable mb-3 flex w-full items-center gap-3 rounded-2xl border border-marca-500/40 bg-marca-50 px-4 py-3 text-left dark:bg-marca-500/10"
                  (click)="repetir()"
                >
                  <app-icono nombre="reabrir" class="h-5 w-5 shrink-0 text-marca-700 dark:text-marca-300" />
                  <span>
                    <span class="block font-bold">Repetir la última entrega</span>
                    <span class="block text-sm text-stone-500">{{ textoUltima() }}</span>
                  </span>
                </button>
              }
            }

            @if (avisoRepetir(); as a) {
              <p class="mb-3 rounded-xl bg-stone-200/70 px-3 py-2 text-sm dark:bg-white/10" role="status">{{ a }}</p>
            }

            @if (elegidas().length > 0) {
              <div class="mb-3 rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5" data-en-pedido>
                <p class="mb-1.5 text-sm font-bold">En este pedido ({{ elegidas().length }})</p>
                <ul class="space-y-0.5 text-sm">
                  @for (f of elegidas(); track f.producto.id) {
                    <li class="flex justify-between gap-3">
                      <span class="min-w-0 truncate">{{ f.producto.nombre }}</span>
                      <span class="shrink-0 font-semibold tabular-nums">{{ conUnidad(f) }}</span>
                    </li>
                  }
                </ul>
              </div>
            }

            @if (filas().length > 6) {
              <input
                type="search"
                name="buscar-producto"
                autocomplete="off"
                enterkeyhint="search"
                placeholder="Buscar producto…"
                aria-label="Buscar producto"
                class="mb-3"
                [class]="campo"
                [ngModel]="busquedaProducto()"
                (ngModelChange)="busquedaProducto.set($event)"
              />
            }

            @if (cargandoProductos()) {
              <div class="space-y-2" aria-busy="true">
                @for (n of [1, 2, 3]; track n) {
                  <div class="h-[70px] animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
                }
              </div>
            } @else if (filas().length === 0) {
              <p class="rounded-2xl bg-white p-4 text-stone-500 shadow-sm dark:bg-white/5">Este proveedor todavía no tiene productos. Tocá Producto nuevo para agregar el primero.</p>
            } @else {
              @for (g of grupos(); track g.titulo) {
                @if (g.titulo) {
                  <h3 class="mb-2 mt-4 px-1 font-sans text-sm font-bold text-stone-500 first:mt-0">{{ g.titulo }}</h3>
                }
                <ul class="space-y-2 md:grid md:grid-cols-2 md:gap-2 md:space-y-0">
                  @for (f of g.filas; track f.producto.id) {
                    <ng-container *ngTemplateOutlet="fila; context: { $implicit: f }" />
                  }
                </ul>
              }
              @if (grupos().length === 0) {
                <p class="rounded-2xl bg-white p-4 text-stone-500 shadow-sm dark:bg-white/5">
                  No hay ningún producto con “{{ busquedaProducto() }}”. Si no está en la lista, cargalo con Producto nuevo.
                </p>
              }
            }
          </section>
        }

        @if (errorGuardar(); as e) {
          <p class="mb-4 rounded-xl bg-primary-100 p-3 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">{{ e.mensaje }}</p>
        }
      }
    </div>

    @if (!bloqueo()) {
      <div class="sticky bottom-0 z-20 mx-auto max-w-md bg-cream/90 md:max-w-3xl px-5 pt-3 backdrop-blur dark:bg-carbon/90" style="padding-bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px))">
        <button type="button" [class]="botonPrimario" [disabled]="!puedeGuardar() || guardando()" (click)="guardar()">
          {{ guardando() ? 'Guardando…' : editando() ? 'Guardar cambios' : 'Crear entrega' }}
          @if (!guardando()) {
            <span class="font-normal opacity-80">· {{ resumen() }}</span>
          }
        </button>
      </div>
    }

    <ng-template #fila let-f>
      <li
        class="flex items-center gap-3 rounded-2xl p-3 shadow-sm transition-colors"
        [class]="f.cantidad > 0 ? 'bg-white ring-2 ring-marca-500/40 dark:bg-white/5' : 'bg-white/60 dark:bg-white/[0.03]'"
      >
        <div class="min-w-0 flex-1">
          <p class="font-semibold leading-tight">{{ f.producto.nombre }}</p>
          <p class="mt-0.5 text-xs text-stone-500">{{ f.producto.unidad }}</p>
        </div>
        <div class="flex items-center gap-1">
          <button
            type="button"
            class="tocable flex h-11 w-11 items-center justify-center rounded-full bg-stone-200 disabled:opacity-40 dark:bg-white/10"
            [attr.aria-label]="'Menos ' + f.producto.nombre"
            [disabled]="f.cantidad <= 0 || guardando()"
            appRepetir
            (appRepetir)="paso(f, -1)"
          >
            <app-icono nombre="menos" class="h-5 w-5" />
          </button>
          <input
            type="text"
            inputmode="decimal"
            class="h-11 w-16 rounded-xl border border-transparent bg-transparent text-center text-base font-bold tabular-nums outline-none focus:border-marca-500 focus:bg-white dark:focus:bg-white/10"
            [class.text-stone-500]="f.cantidad === 0"
            [attr.aria-label]="'Cantidad de ' + f.producto.nombre"
            [value]="texto(f.cantidad)"
            (change)="escribir(f, $event)"
            (focus)="seleccionar($event)"
            [disabled]="guardando()"
          />
          <button
            type="button"
            class="tocable flex h-11 w-11 items-center justify-center rounded-full bg-marca-600 text-white disabled:opacity-40 dark:bg-marca-500"
            [attr.aria-label]="'Más ' + f.producto.nombre"
            [disabled]="guardando()"
            appRepetir
            (appRepetir)="paso(f, 1)"
          >
            <app-icono nombre="mas" class="h-5 w-5" />
          </button>
        </div>
      </li>
    </ng-template>

    <app-hoja [abierta]="hojaProveedores()" titulo="Elegí el proveedor" (cerrar)="hojaProveedores.set(false)">
      <input
        type="search"
        name="buscar-proveedor"
        autocomplete="off"
        enterkeyhint="search"
        placeholder="Buscar proveedor…"
        aria-label="Buscar proveedor"
        [class]="campo"
        [ngModel]="busquedaProveedor()"
        (ngModelChange)="busquedaProveedor.set($event)"
      />
      @if (paraElegir().frecuentes.length > 0) {
        <p class="mb-1 mt-4 px-1 text-sm font-bold text-stone-500">Los que más usás</p>
        <ul>
          @for (p of paraElegir().frecuentes; track p.id) {
            <li>
              <button type="button" class="tocable flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left font-semibold" [class.bg-marca-50]="p.id === proveedorId()" (click)="elegirDeLista(p.id)">
                <span class="min-w-0 truncate">{{ p.nombre }}</span>
                @if (p.id === proveedorId()) {
                  <app-icono nombre="check" class="h-5 w-5 shrink-0 text-marca-700" />
                }
              </button>
            </li>
          }
        </ul>
      }
      @if (paraElegir().resto.length > 0) {
        @if (paraElegir().frecuentes.length > 0) {
          <p class="mb-1 mt-4 px-1 text-sm font-bold text-stone-500">Todos</p>
        }
        <ul [class.mt-3]="paraElegir().frecuentes.length === 0">
          @for (p of paraElegir().resto; track p.id) {
            <li>
              <button type="button" class="tocable flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left font-semibold" [class.bg-marca-50]="p.id === proveedorId()" (click)="elegirDeLista(p.id)">
                <span class="min-w-0 truncate">{{ p.nombre }}</span>
                @if (p.id === proveedorId()) {
                  <app-icono nombre="check" class="h-5 w-5 shrink-0 text-marca-700" />
                }
              </button>
            </li>
          }
        </ul>
      } @else if (paraElegir().frecuentes.length === 0) {
        <p class="mt-4 px-1 text-stone-500">No hay ningún proveedor con “{{ busquedaProveedor() }}”.</p>
      }
    </app-hoja>

    <app-hoja [abierta]="hojaNuevo()" titulo="Producto nuevo" (cerrar)="cerrarNuevo()">
      <form class="space-y-4" (ngSubmit)="crearProducto()" novalidate>
        <p class="text-sm text-stone-500">Se agrega al catálogo de {{ proveedorNombre() }} y a esta entrega.</p>
        <div>
          <label for="nuevo-nombre" class="mb-1.5 block text-sm font-semibold">Nombre</label>
          <input
            id="nuevo-nombre"
            name="nuevo-nombre"
            type="text"
            autocomplete="off"
            enterkeyhint="done"
            [class]="campo"
            [ngModel]="nuevoNombre()"
            (ngModelChange)="nuevoNombre.set($event); errorNuevo.set(null)"
            [disabled]="guardandoNuevo()"
          />
        </div>
        <fieldset>
          <legend class="mb-1.5 text-sm font-semibold">Unidad</legend>
          <div class="flex flex-wrap gap-2">
            @for (u of unidades; track u) {
              <button
                type="button"
                class="tocable rounded-full border px-4 py-2 text-sm font-bold"
                [class]="nuevaUnidad() === u ? chipActivo : chipInactivo"
                [attr.aria-pressed]="nuevaUnidad() === u"
                (click)="elegirUnidad(u)"
              >
                {{ u }}
              </button>
            }
          </div>
        </fieldset>
        @if (errorNuevo(); as e) {
          <p class="rounded-xl bg-primary-100 p-3 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">{{ e }}</p>
        }
        <button type="submit" [class]="botonPrimario" [disabled]="guardandoNuevo()">{{ guardandoNuevo() ? 'Guardando…' : 'Agregar a la entrega' }}</button>
      </form>
    </app-hoja>
  `,
})
export class EntregaFormComponent implements OnInit {
  private readonly catalogo = inject(CatalogoService);
  private readonly entregas = inject(EntregasService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly haptica = inject(HapticaService);

  protected readonly campo = CLASE_CAMPO;
  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly unidades = UNIDADES;
  protected readonly chipActivo = 'border-marca-600 bg-marca-600 text-white dark:border-marca-500 dark:bg-marca-500';
  protected readonly chipInactivo = 'border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5';

  protected readonly hoy = hoyISO();
  protected readonly manana = sumarDias(hoyISO(), 1);

  /** Id de la entrega que se edita; null si es nueva. */
  protected readonly id = signal<string | null>(this.ruta.snapshot.paramMap.get('id'));
  protected readonly editando = computed(() => this.id() !== null);

  protected readonly proveedores = signal<Proveedor[]>([]);
  protected readonly proveedoresCargados = signal(false);
  protected readonly proveedorId = signal('');
  protected readonly proveedorNombre = signal('');
  protected readonly fecha = signal(sumarDias(hoyISO(), 1));
  protected readonly fechaLegible = computed(() => (this.fecha() ? fechaLarga(this.fecha()) : ''));
  protected readonly nota = signal('');
  protected readonly conNota = signal(false);
  protected readonly maxNota = MAX_NOTA;

  protected readonly hojaProveedores = signal(false);
  protected readonly busquedaProveedor = signal('');
  private readonly uso = signal(new Map<string, number>());
  protected readonly paraElegir = computed(() => proveedoresParaElegir(this.proveedores(), this.uso(), this.busquedaProveedor()));

  protected readonly filas = signal<FilaProducto[]>([]);
  protected readonly busquedaProducto = signal('');
  /** Lo que se pidió la última vez a este proveedor (para "Repetir" y para mostrar esos productos primero). */
  protected readonly ultima = signal<{ fecha: string; items: { producto_id: string; cantidad: number }[] } | null>(null);
  protected readonly textoUltima = computed(() => {
    const u = this.ultima();
    return u ? `Del ${formatearFechaCorta(u.fecha)} · ${textoProductos(u.items.length)}` : '';
  });
  protected readonly avisoRepetir = signal<string | null>(null);
  protected readonly elegidas = computed(() => this.filas().filter((f) => f.cantidad > 0));
  /** Con búsqueda, una sola lista; sin búsqueda, los del último pedido primero y después el resto. */
  protected readonly grupos = computed(() => {
    const filas = this.filas();
    const q = this.busquedaProducto();
    if (q.trim()) {
      const r = filas.filter((f) => coincideBusqueda(f.producto.nombre, q));
      return r.length ? [{ titulo: '', filas: r }] : [];
    }
    const ids = new Set((this.ultima()?.items ?? []).map((i) => i.producto_id));
    const primero = filas.filter((f) => ids.has(f.producto.id));
    if (!primero.length || this.editando()) return [{ titulo: '', filas }];
    const resto = filas.filter((f) => !ids.has(f.producto.id));
    return resto.length
      ? [
          { titulo: 'Del último pedido', filas: primero },
          { titulo: 'Todos los productos', filas: resto },
        ]
      : [{ titulo: 'Del último pedido', filas: primero }];
  });
  protected readonly cargandoProductos = signal(false);
  protected readonly cantidadProductos = computed(() => this.filas().filter((f) => f.cantidad > 0).length);
  protected readonly resumen = computed(() => textoProductos(this.cantidadProductos()));
  protected readonly puedeGuardar = computed(() => !!this.proveedorId() && !!this.fecha() && this.cantidadProductos() > 0);

  protected readonly errorCarga = signal<ErrorApp | null>(null);
  protected readonly errorGuardar = signal<ErrorApp | null>(null);
  protected readonly bloqueo = signal<string | null>(null);
  protected readonly guardando = signal(false);

  protected readonly hojaNuevo = signal(false);
  protected readonly nuevoNombre = signal('');
  protected readonly nuevaUnidad = signal<Unidad>('kg');
  protected readonly guardandoNuevo = signal(false);
  protected readonly errorNuevo = signal<string | null>(null);

  /** Evita que una respuesta lenta de un proveedor pise a la del que se eligió después. */
  private pedidoProductos = 0;

  ngOnInit(): void {
    void this.iniciar();
  }

  protected async iniciar(): Promise<void> {
    this.errorCarga.set(null);
    try {
      const id = this.id();
      if (id) await this.cargarParaEditar(id);
      else {
        this.proveedores.set((await this.catalogo.proveedores()).filter((p) => p.activo));
        this.proveedoresCargados.set(true);
        // Sin el conteo se puede elegir igual (de la A a la Z).
        this.entregas.usoPorProveedor().then(
          (uso) => this.uso.set(uso),
          () => undefined
        );
        const preseleccion = this.ruta.snapshot.queryParamMap.get('proveedor');
        if (preseleccion && this.proveedores().some((p) => p.id === preseleccion)) await this.elegirProveedor(preseleccion);
      }
    } catch (e) {
      this.errorCarga.set(interpretarError(e));
      this.haptica.error();
    }
  }

  private async cargarParaEditar(id: string): Promise<void> {
    const d = await this.entregas.detalle(id);
    if (d.estado !== 'programada') {
      this.bloqueo.set('Solo se puede editar una entrega que todavía no empezó. Si ya se cerró, reabrila desde el detalle.');
      return;
    }
    this.proveedorId.set(d.proveedor.id);
    this.proveedorNombre.set(d.proveedor.nombre);
    this.fecha.set(d.fecha);
    this.nota.set(d.nota ?? '');
    this.conNota.set(!!d.nota);
    this.cargandoProductos.set(true);
    try {
      const catalogo = await this.catalogo.productos(d.proveedor.id);
      const enEntrega = new Map(d.items.map((i) => [i.producto_id, i]));
      const filas = catalogo.map((p): FilaProducto => ({ producto: p, cantidad: enEntrega.get(p.id)?.cantidad_pedida ?? 0 }));
      // Un producto que se desactivó después de cargar la entrega sigue en ella: no se pierde al editar.
      for (const i of d.items) {
        if (!catalogo.some((p) => p.id === i.producto_id)) {
          filas.push({
            producto: { id: i.producto_id, proveedor_id: d.proveedor.id, nombre: i.nombre, unidad: i.unidad, activo: false },
            cantidad: i.cantidad_pedida,
          });
        }
      }
      this.filas.set(filas.sort(porNombre));
    } finally {
      this.cargandoProductos.set(false);
    }
  }

  protected async elegirProveedor(id: string): Promise<void> {
    this.haptica.toque();
    this.proveedorId.set(id);
    this.proveedorNombre.set(this.proveedores().find((p) => p.id === id)?.nombre ?? '');
    this.filas.set([]);
    this.ultima.set(null);
    this.avisoRepetir.set(null);
    this.busquedaProducto.set('');
    if (!id) return;
    const pedido = ++this.pedidoProductos;
    this.cargandoProductos.set(true);
    try {
      const [productos, ultima] = await Promise.all([
        this.catalogo.productos(id),
        // Sin la última entrega se arma igual, sin "Repetir".
        this.entregas.ultimaDelProveedor(id).catch(() => null),
      ]);
      if (pedido !== this.pedidoProductos) return;
      this.filas.set(productos.map((producto) => ({ producto, cantidad: 0 })).sort(porNombre));
      this.ultima.set(ultima);
      this.errorCarga.set(null);
    } catch (e) {
      if (pedido !== this.pedidoProductos) return;
      this.errorCarga.set(interpretarError(e));
      this.haptica.error();
    } finally {
      if (pedido === this.pedidoProductos) this.cargandoProductos.set(false);
    }
  }

  protected abrirProveedores(): void {
    this.haptica.toque();
    this.busquedaProveedor.set('');
    this.hojaProveedores.set(true);
  }

  protected elegirDeLista(id: string): void {
    this.hojaProveedores.set(false);
    if (id !== this.proveedorId()) void this.elegirProveedor(id);
  }

  protected repetir(): void {
    const u = this.ultima();
    if (!u) return;
    const r = repetirPedido(this.filas(), u.items);
    this.filas.set(r.filas);
    this.haptica.exito();
    if (r.faltan > 0) {
      this.avisoRepetir.set(r.faltan === 1 ? '1 producto de esa entrega ya no está en el catálogo.' : `${r.faltan} productos de esa entrega ya no están en el catálogo.`);
    }
  }

  protected conUnidad(f: FilaProducto): string {
    return cantidadConUnidad(f.cantidad, f.producto.unidad);
  }

  protected fijarFecha(f: string): void {
    this.haptica.toque();
    this.fecha.set(f);
  }

  protected abrirNota(): void {
    this.haptica.toque();
    this.conNota.set(true);
    setTimeout(() => document.getElementById('nota')?.focus());
  }

  // ---------------------------------------------------------------- Cantidades

  protected texto(cantidad: number): string {
    return formatearCantidad(cantidad);
  }

  protected paso(fila: FilaProducto, dir: 1 | -1): void {
    const nueva = ajustarCantidad(this.cantidadActual(fila), dir, fila.producto.unidad);
    if (nueva === this.cantidadActual(fila)) return;
    this.haptica.toque();
    this.fijarCantidad(fila, nueva);
  }

  protected escribir(fila: FilaProducto, evento: Event): void {
    const campo = evento.target as HTMLInputElement;
    const n = parsearCantidad(campo.value);
    if (n === null) {
      campo.value = formatearCantidad(this.cantidadActual(fila)); // lo que no es un número vuelve a lo anterior
      this.haptica.alerta();
      return;
    }
    this.fijarCantidad(fila, n);
    campo.value = formatearCantidad(n);
  }

  protected seleccionar(evento: Event): void {
    (evento.target as HTMLInputElement).select();
  }

  private cantidadActual(fila: FilaProducto): number {
    return this.filas().find((f) => f.producto.id === fila.producto.id)?.cantidad ?? 0;
  }

  private fijarCantidad(fila: FilaProducto, cantidad: number): void {
    this.filas.update((l) => l.map((f) => (f.producto.id === fila.producto.id ? { ...f, cantidad } : f)));
  }

  // ---------------------------------------------------------------- Producto nuevo

  protected abrirNuevo(): void {
    this.haptica.toque();
    this.nuevoNombre.set('');
    this.nuevaUnidad.set('kg');
    this.errorNuevo.set(null);
    this.hojaNuevo.set(true);
  }

  protected cerrarNuevo(): void {
    if (!this.guardandoNuevo()) this.hojaNuevo.set(false);
  }

  protected elegirUnidad(u: Unidad): void {
    this.haptica.toque();
    this.nuevaUnidad.set(u);
  }

  protected async crearProducto(): Promise<void> {
    this.guardandoNuevo.set(true);
    this.errorNuevo.set(null);
    try {
      const producto = await this.catalogo.guardarProducto({
        proveedor_id: this.proveedorId(),
        nombre: this.nuevoNombre(),
        unidad: this.nuevaUnidad(),
      });
      // Queda en el catálogo y ya va en la entrega (con un paso de cantidad).
      this.filas.update((l) => [...l, { producto, cantidad: pasoDe(producto.unidad) }].sort(porNombre));
      this.haptica.exito();
      this.hojaNuevo.set(false);
    } catch (e) {
      this.errorNuevo.set(interpretarError(e).mensaje);
      this.haptica.error();
    } finally {
      this.guardandoNuevo.set(false);
    }
  }

  // ---------------------------------------------------------------- Guardar

  /** Vuelve a la pantalla de donde se vino (que se recarga sola); si se abrió directo, va a la indicada. */
  private async volver(alternativa: string[]): Promise<void> {
    if (window.history.length > 1) this.location.back();
    else await this.router.navigate(alternativa, { replaceUrl: true });
  }

  protected async guardar(): Promise<void> {
    if (!this.puedeGuardar()) return;
    this.guardando.set(true);
    this.errorGuardar.set(null);
    const items = this.filas()
      .filter((f) => f.cantidad > 0)
      .map((f) => ({ producto_id: f.producto.id, cantidad: f.cantidad }));
    try {
      const id = this.id();
      if (id) {
        await this.entregas.editar(id, { fecha: this.fecha(), items, nota: this.nota() });
        this.haptica.exito();
        await this.volver(['/admin/entregas', id]);
      } else {
        await this.entregas.crear({ proveedor_id: this.proveedorId(), fecha: this.fecha(), items, nota: this.nota() });
        this.haptica.exito();
        await this.volver(['/admin']);
      }
    } catch (e) {
      this.errorGuardar.set(interpretarError(e));
      this.haptica.error();
    } finally {
      this.guardando.set(false);
    }
  }
}
