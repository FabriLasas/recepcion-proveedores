import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EntregasService } from '../../../core/entregas.service';
import { hoyISO, sumarDias } from '../../../core/entregas.logica';
import { ErrorApp, interpretarError } from '../../../core/errores';
import { HapticaService } from '../../../core/haptica.service';
import {
  FILTROS,
  agruparHistorial,
  contarResultados,
  filtrarHistorial,
  frasePeriodo,
  type FiltroHistorial,
  type PedidoHistorial,
} from '../../../core/historial.logica';
import { CLASE_CAMPO, CLASE_CHIP_TONO, CLASE_FRANJA_TONO } from '../../../shared/estilos';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { PullRefreshComponent } from '../../../shared/pull-refresh/pull-refresh.component';
import { BarraAdminComponent } from '../barra-admin/barra-admin.component';

/** Cuántos días hacia atrás se muestran de entrada, y cuántos más suma "Ver días anteriores". */
const DIAS_ATRAS = 30;

/**
 * Historial de pedidos del administrador: qué pasó con cada entrega de los últimos días (llegó bien, con
 * diferencias, no vino, quedó sin cerrar), con filtros por resultado y búsqueda por proveedor. Tocar uno
 * abre su detalle (el mismo de Inicio, con la tabla pedido · recibido · facturado).
 */
@Component({
  selector: 'app-historial',
  standalone: true,
  imports: [RouterLink, BarraAdminComponent, IconoComponent, PullRefreshComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-pull-refresh [refrescando]="cargando()" (refrescar)="cargar()">
      <div class="mx-auto min-h-[100dvh] max-w-md px-5 pb-28 pt-6 md:max-w-3xl">
        <header class="entrar mb-4">
          <h1 class="text-2xl">Historial</h1>
          <p class="mt-1 text-sm text-stone-500">
            Últimos {{ dias() }} días@if (cargada()) { · {{ frase() }} }
          </p>
        </header>

        <input
          type="search"
          name="buscar-proveedor"
          autocomplete="off"
          enterkeyhint="search"
          placeholder="Buscar proveedor…"
          aria-label="Buscar proveedor"
          [class]="campo"
          [value]="busqueda()"
          (input)="busqueda.set($any($event.target).value)"
        />

        <div class="-mx-5 mb-5 mt-3 flex gap-2 overflow-x-auto px-5 pb-1" style="scrollbar-width: none" role="group" aria-label="Filtrar por resultado">
          @for (f of filtros; track f.clave) {
            <button
              type="button"
              class="tocable shrink-0 rounded-full px-3.5 py-2 text-sm font-bold"
              [class]="filtro() === f.clave ? chipActivo : chipInactivo"
              [attr.aria-pressed]="filtro() === f.clave"
              (click)="elegir(f.clave)"
            >
              {{ f.texto }}
              <span class="ml-1 opacity-70">{{ cuentas()[f.clave] }}</span>
            </button>
          }
        </div>

        @if (error(); as e) {
          <div class="entrar mb-5 flex items-start justify-between gap-3 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
            <span>{{ e.mensaje }}</span>
            <button type="button" class="tocable shrink-0 rounded-full bg-white/60 px-3 py-1.5 font-bold dark:bg-white/10" (click)="cargar()">Reintentar</button>
          </div>
        }

        @if (!cargada() && !error()) {
          <div class="space-y-3" aria-busy="true" aria-label="Cargando historial">
            @for (n of [1, 2, 3, 4]; track n) {
              <div class="h-[76px] animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
            }
          </div>
        } @else if (cargada() && grupos().length === 0) {
          <div class="entrar rounded-2xl bg-white p-6 text-center shadow-sm dark:bg-white/5">
            <p class="font-display text-lg font-extrabold">{{ pedidos().length === 0 ? 'No hay pedidos' : 'Nada con ese filtro' }}</p>
            <p class="mt-1 text-stone-500">
              {{ pedidos().length === 0 ? 'No se cargaron entregas en estos días.' : 'Probá con otro filtro o buscá otro proveedor.' }}
            </p>
          </div>
        } @else {
          @for (g of grupos(); track g.fecha) {
            <section class="mb-6">
              <div class="mb-2 flex items-baseline justify-between px-1">
                <h2 class="text-base font-bold text-stone-500">{{ g.titulo }}</h2>
                <span class="text-xs text-stone-500">{{ g.subtitulo }}</span>
              </div>
              <ul class="space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0">
                @for (p of g.pedidos; track p.id) {
                  <li>
                    <a
                      [routerLink]="['/admin/entregas', p.id]"
                      class="tocable flex items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5"
                      [class]="franja[p.tono]"
                      (click)="haptica.toque()"
                    >
                      <div class="min-w-0">
                        <p class="truncate text-base font-bold">{{ p.proveedor_nombre }}</p>
                        <div class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span class="rounded-full px-2.5 py-1 text-xs font-bold" [class]="chip[p.tono]">{{ p.texto }}</span>
                          @if (p.detalle) {
                            <span class="text-sm text-stone-500">{{ p.detalle }}</span>
                          }
                        </div>
                        @if (p.porAdmin) {
                          <p class="mt-1.5 flex items-center gap-1 text-xs font-semibold text-marca-700 dark:text-marca-300" data-por-admin>
                            <app-icono nombre="check" class="h-3.5 w-3.5" />
                            La finalizaste vos
                          </p>
                        }
                        @for (n of p.notas; track n) {
                          <p class="mt-1.5 flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-300">
                            <app-icono nombre="alerta" class="h-3.5 w-3.5" />
                            {{ n }}
                          </p>
                        }
                      </div>
                      <app-icono nombre="chevron" class="h-5 w-5 text-stone-400" />
                    </a>
                  </li>
                }
              </ul>
            </section>
          }
        }

        @if (cargada()) {
          <button type="button" class="tocable mx-auto block rounded-full px-4 py-2 text-sm font-semibold text-marca-600 dark:text-marca-300" (click)="verMas()">
            Ver días anteriores
          </button>
        }
      </div>
    </app-pull-refresh>

    <app-barra-admin />
  `,
})
export class HistorialComponent implements OnInit {
  private readonly entregas = inject(EntregasService);
  protected readonly haptica = inject(HapticaService);

  protected readonly campo = CLASE_CAMPO;
  protected readonly chip = CLASE_CHIP_TONO;
  protected readonly franja = CLASE_FRANJA_TONO;
  protected readonly filtros = FILTROS;
  protected readonly chipActivo = 'bg-marca-600 text-white dark:bg-marca-500';
  protected readonly chipInactivo = 'bg-white text-stone-600 shadow-sm dark:bg-white/5 dark:text-stone-300';

  protected readonly dias = signal(DIAS_ATRAS);
  protected readonly cargando = signal(false);
  protected readonly cargada = signal(false);
  protected readonly error = signal<ErrorApp | null>(null);
  protected readonly pedidos = signal<PedidoHistorial[]>([]);
  protected readonly filtro = signal<FiltroHistorial>('todos');
  protected readonly busqueda = signal('');

  /** Las cuentas siguen la búsqueda (no el filtro), así cada chip dice cuántos va a mostrar. */
  private readonly buscados = computed(() => filtrarHistorial(this.pedidos(), 'todos', this.busqueda()));
  protected readonly cuentas = computed(() => contarResultados(this.buscados()));
  protected readonly frase = computed(() => frasePeriodo(contarResultados(this.pedidos())));
  protected readonly grupos = computed(() => agruparHistorial(filtrarHistorial(this.buscados(), this.filtro(), '')));

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const hoy = hoyISO();
      this.pedidos.set(await this.entregas.historial(sumarDias(hoy, -(this.dias() - 1)), hoy));
      this.error.set(null);
      this.cargada.set(true);
    } catch (e) {
      this.error.set(interpretarError(e));
      this.haptica.error();
    } finally {
      this.cargando.set(false);
    }
  }

  protected elegir(f: FiltroHistorial): void {
    this.haptica.toque();
    this.filtro.set(f);
  }

  protected verMas(): void {
    this.haptica.toque();
    this.dias.update((d) => d + DIAS_ATRAS);
    void this.cargar();
  }
}
