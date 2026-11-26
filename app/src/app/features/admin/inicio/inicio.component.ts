import { ChangeDetectionStrategy, Component, OnDestroy, Signal, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EntregaResumen } from '../../../core/dominio';
import { EntregasService } from '../../../core/entregas.service';
import { agruparPorDia, fechaLarga, hoyISO, sumarDias, tonoEntrega } from '../../../core/entregas.logica';
import { CLASE_FRANJA_TONO } from '../../../shared/estilos';
import { HapticaService } from '../../../core/haptica.service';
import { SesionService } from '../../../core/sesion.service';
import { BarraAdminComponent } from '../barra-admin/barra-admin.component';
import { EstadoChipComponent } from '../../../shared/estado-chip/estado-chip.component';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { ProgresoAnimadoComponent } from '../../../shared/progreso-animado/progreso-animado.component';
import { PullRefreshComponent } from '../../../shared/pull-refresh/pull-refresh.component';

/** Cuántos días hacia adelante se muestran de entrada, y cuántos más suma "Ver más días". */
const DIAS_VISIBLES = 14;

/**
 * Inicio del administrador: entregas de hoy y próximas, agrupadas por día, con estado y progreso ("3/8").
 * Las atrasadas van arriba, resaltadas. Se actualiza solo (Realtime) y al tirar hacia abajo.
 */
@Component({
  selector: 'app-inicio-admin',
  standalone: true,
  imports: [RouterLink, BarraAdminComponent, EstadoChipComponent, IconoComponent, ProgresoAnimadoComponent, PullRefreshComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-pull-refresh [refrescando]="entregas.cargando()" (refrescar)="tirar()">
      <div class="mx-auto min-h-[100dvh] max-w-md px-5 pb-32 pt-6 md:max-w-3xl">
        <header class="entrar mb-6 flex items-start justify-between gap-3">
          <div>
            <p class="text-sm text-stone-500">Hola, {{ sesion.usuario()?.nombre }}</p>
            <h1 class="text-2xl">Entregas</h1>
          </div>
          <a
            routerLink="/ajustes"
            class="tocable flex h-11 w-11 items-center justify-center rounded-full bg-marca-100 font-display text-lg font-extrabold text-marca-800 dark:bg-marca-500/20 dark:text-marca-200"
            aria-label="Tu cuenta y ajustes"
            (click)="haptica.toque()"
          >
            {{ inicial() }}
          </a>
        </header>

        @if (entregas.error(); as error) {
          <div class="entrar mb-5 flex items-start justify-between gap-3 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
            <span>{{ error.mensaje }}</span>
            <button type="button" class="tocable shrink-0 rounded-full bg-white/60 px-3 py-1.5 font-bold dark:bg-white/10" (click)="reintentar()">Reintentar</button>
          </div>
        }

        @if (!entregas.cargadaUnaVez() && !entregas.error()) {
          <div class="space-y-3" aria-busy="true" aria-label="Cargando entregas">
            @for (n of [1, 2, 3]; track n) {
              <div class="h-[88px] animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
            }
          </div>
        } @else if (entregas.cargadaUnaVez() && grupos().length === 0) {
          <div class="entrar rounded-2xl bg-white p-6 text-center shadow-sm dark:bg-white/5">
            <p class="font-display text-lg font-extrabold">No hay entregas</p>
            <p class="mt-1 text-stone-500">No hay nada programado para hoy ni para los próximos días. Tocá el + para cargar una.</p>
          </div>
        } @else {
          @for (g of grupos(); track g.clave) {
            <section class="mb-6">
              <div class="entrar mb-2 flex items-baseline justify-between px-1" [style.animation-delay.ms]="g.retraso">
                <h2 class="text-base font-bold" [class]="g.atrasadas ? 'text-primary-600 dark:text-primary-300' : 'text-stone-500'">
                  {{ g.titulo }}
                </h2>
                <span class="text-xs text-stone-500">{{ g.subtitulo }}</span>
              </div>
              <ul class="space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0">
                @for (c of g.tarjetas; track c.entrega.id) {
                  <li class="entrar" [style.animation-delay.ms]="c.retraso">
                    <a
                      [routerLink]="['/admin/entregas', c.entrega.id]"
                      class="tocable flex items-center justify-between gap-4 rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5"
                      [class]="franja(c.entrega)"
                      (click)="haptica.toque()"
                    >
                      <div class="min-w-0">
                        <p class="truncate text-base font-bold">{{ c.entrega.proveedor_nombre }}</p>
                        <app-estado-chip class="mt-2" [estado]="c.entrega.estado" [atrasada]="c.entrega.atrasada" />
                        @if (c.entrega.tieneNota) {
                          <p class="mt-2 flex items-center gap-1 text-xs font-semibold text-marca-700 dark:text-marca-300">
                            <app-icono nombre="editar" class="h-3.5 w-3.5" />
                            Tiene una nota
                          </p>
                        }
                        @if (c.entrega.conProblema > 0) {
                          <p class="mt-2 flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-300">
                            <app-icono nombre="alerta" class="h-3.5 w-3.5" />
                            {{ c.entrega.conProblema === 1 ? '1 con problema' : c.entrega.conProblema + ' con problema' }}
                          </p>
                        }
                      </div>
                      @if (c.entrega.total > 0) {
                        <app-progreso-animado [marcados]="c.entrega.marcados" [total]="c.entrega.total" />
                      } @else {
                        <span class="text-xs text-stone-500">Sin productos</span>
                      }
                    </a>
                  </li>
                }
              </ul>
            </section>
          }
          @if (entregas.cargadaUnaVez()) {
            <button type="button" class="tocable mx-auto block rounded-full px-4 py-2 text-sm font-semibold text-marca-600 dark:text-marca-300" (click)="verMas()">
              Ver más días
            </button>
          }
        }
      </div>
    </app-pull-refresh>

    <!-- Afuera del tirar-para-actualizar: un gesto hacia abajo en la hoja de avisos no tiene que actualizar la pantalla. -->
    <app-barra-admin />

    <div class="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center">
      <div class="flex w-full max-w-md justify-end px-5 md:max-w-3xl" style="padding-bottom: calc(5rem + env(safe-area-inset-bottom, 0px))">
        <a
          routerLink="/admin/entregas/nueva"
          class="tocable pointer-events-auto flex h-14 items-center gap-2 rounded-full bg-marca-600 pl-4 pr-5 font-bold text-white shadow-lg shadow-marca-600/30 dark:bg-marca-500"
          (click)="haptica.toque()"
        >
          <app-icono nombre="mas" class="h-6 w-6" />
          Nueva entrega
        </a>
      </div>
    </div>
  `,
})
export class InicioAdminComponent implements OnDestroy {
  readonly sesion = inject(SesionService);
  readonly entregas = inject(EntregasService);
  readonly haptica = inject(HapticaService);

  protected readonly inicial = computed(() => (this.sesion.usuario()?.nombre ?? '?').trim().charAt(0).toUpperCase() || '?');

  private readonly dias = signal(DIAS_VISIBLES);
  private readonly lista: Signal<EntregaResumen[]>;

  protected readonly grupos = computed(() => {
    const hoy = hoyISO();
    let n = 0;
    return agruparPorDia(this.lista(), hoy).map((g) => {
      const retraso = Math.min(n * 45, 400);
      const tarjetas = g.entregas.map((entrega) => ({ entrega, retraso: Math.min(++n * 45, 400) }));
      const subtitulo = g.atrasadas
        ? `${g.entregas.length} sin cerrar`
        : g.titulo === 'Hoy' || g.titulo === 'Mañana' || g.titulo === 'Ayer'
          ? fechaLarga(g.clave, hoy)
          : '';
      return { ...g, retraso, subtitulo, tarjetas };
    });
  });

  constructor() {
    this.lista = this.entregas.delDia(...this.rango());
  }

  ngOnDestroy(): void {
    this.entregas.detener();
  }

  protected async tirar(): Promise<void> {
    await this.entregas.refrescar();
    if (this.entregas.error()) this.haptica.error();
  }

  protected reintentar(): void {
    this.haptica.toque();
    void this.entregas.refrescar();
  }

  protected franja(e: EntregaResumen): string {
    return CLASE_FRANJA_TONO[tonoEntrega(e)];
  }

  protected verMas(): void {
    this.haptica.toque();
    this.dias.update((d) => d + DIAS_VISIBLES);
    this.entregas.delDia(...this.rango());
  }

  private rango(): [string, string] {
    const hoy = hoyISO();
    return [hoy, sumarDias(hoy, this.dias())];
  }
}
