import { ChangeDetectionStrategy, Component, OnDestroy, Signal, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CacheService } from '../../../core/cache.service';
import { resumenOptimista, salieronAceptados } from '../../../core/cache.logica';
import type { Cambio } from '../../../core/cola.logica';
import { ColaService } from '../../../core/cola.service';
import type { EntregaResumen } from '../../../core/dominio';
import { EntregasService } from '../../../core/entregas.service';
import { agruparPorDia, fechaLarga, hoyISO, tonoEntrega } from '../../../core/entregas.logica';
import { CLASE_FRANJA_TONO } from '../../../shared/estilos';
import { HapticaService } from '../../../core/haptica.service';
import { paraHoy } from '../../../core/recepcion.logica';
import { SesionService } from '../../../core/sesion.service';
import { EstadoChipComponent } from '../../../shared/estado-chip/estado-chip.component';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { ProgresoAnimadoComponent } from '../../../shared/progreso-animado/progreso-animado.component';
import { PullRefreshComponent } from '../../../shared/pull-refresh/pull-refresh.component';

/**
 * Hoy (receptor): las entregas de hoy y las atrasadas que siguen abiertas, con estado y progreso ("3/8").
 * Las atrasadas van arriba, resaltadas. Se actualiza solo (Realtime) y al tirar hacia abajo.
 */
@Component({
  selector: 'app-hoy',
  standalone: true,
  imports: [RouterLink, EstadoChipComponent, IconoComponent, ProgresoAnimadoComponent, PullRefreshComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-pull-refresh [refrescando]="entregas.cargando()" (refrescar)="tirar()">
      <div class="mx-auto min-h-[100dvh] max-w-md px-5 pb-12 pt-6">
        <header class="entrar mb-6 flex items-start justify-between gap-3">
          <div>
            <p class="text-sm text-stone-500">Hola, {{ sesion.usuario()?.nombre }}</p>
            <h1 class="text-2xl">Hoy</h1>
            <p class="text-sm text-stone-500 first-letter:uppercase">{{ fechaHoy() }}</p>
          </div>
          <a
            routerLink="/ajustes"
            class="tocable -mr-2 flex h-11 w-11 items-center justify-center rounded-full text-stone-500"
            aria-label="Ajustes"
            (click)="haptica.toque()"
          >
            <app-icono nombre="ajustes" class="h-5 w-5" />
          </a>
        </header>

        @if (entregas.error(); as error) {
          @if (error.codigo === 'sin_conexion' && datosListos()) {
            <p class="entrar mb-5 rounded-2xl bg-stone-200/70 px-4 py-3 text-sm font-semibold dark:bg-white/10" role="status">
              Sin conexión. Se ve lo último que se cargó.
            </p>
          } @else {
          <div class="entrar mb-5 flex items-start justify-between gap-3 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
            <span>{{ error.mensaje }}</span>
            <button type="button" class="tocable shrink-0 rounded-full bg-white/60 px-3 py-1.5 font-bold dark:bg-white/10" (click)="reintentar()">Reintentar</button>
          </div>
          }
        }

        @if (!datosListos() && !entregas.error()) {
          <div class="space-y-3" aria-busy="true" aria-label="Cargando entregas">
            @for (n of [1, 2, 3]; track n) {
              <div class="h-[88px] animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
            }
          </div>
        } @else if (datosListos() && grupos().length === 0) {
          <div class="entrar rounded-2xl bg-white p-6 text-center shadow-sm dark:bg-white/5">
            <p class="font-display text-lg font-extrabold">Hoy no hay entregas</p>
            <p class="mt-1 text-stone-500">Cuando el administrador cargue una para hoy, aparece acá. Tirá hacia abajo para actualizar.</p>
          </div>
        } @else {
          @for (g of grupos(); track g.clave) {
            <section class="mb-6">
              <div class="entrar mb-2 flex items-baseline justify-between px-1" [style.animation-delay.ms]="g.retraso">
                <h2 class="text-base font-bold" [class]="g.atrasadas ? 'text-primary-600 dark:text-primary-300' : 'text-stone-500'">
                  {{ g.titulo }}
                </h2>
                @if (g.atrasadas) {
                  <span class="text-xs text-stone-500">{{ g.entregas.length }} sin cerrar</span>
                }
              </div>
              <ul class="space-y-3">
                @for (c of g.tarjetas; track c.entrega.id) {
                  <li class="entrar" [style.animation-delay.ms]="c.retraso">
                    <a
                      [routerLink]="['/receptor/entrega', c.entrega.id]"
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
                        @if (sinSubir().has(c.entrega.id)) {
                          <p class="mt-2 text-xs font-semibold text-amber-700 dark:text-amber-300">Hay cambios sin subir</p>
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
        }
      </div>
    </app-pull-refresh>
  `,
})
export class HoyComponent implements OnDestroy {
  readonly sesion = inject(SesionService);
  readonly entregas = inject(EntregasService);
  readonly haptica = inject(HapticaService);
  private readonly cola = inject(ColaService);
  private readonly cache = inject(CacheService);

  /** Día que se está mostrando (cambia si la app queda abierta pasada la medianoche). */
  private readonly hoy = signal(hoyISO());
  private readonly lista: Signal<EntregaResumen[]>;

  protected readonly fechaHoy = computed(() => fechaLarga(this.hoy(), this.hoy()));

  /** Llegó la lista de la red (en esta pantalla). Hasta entonces se ve la última guardada, si hay. */
  private readonly fresca = signal(false);
  private readonly guardada = signal<EntregaResumen[] | null>(this.cache.leerHoy());
  protected readonly datosListos = computed(() => this.fresca() || this.guardada() !== null);

  protected readonly grupos = computed(() => {
    const hoy = this.hoy();
    const usuario = this.sesion.usuario()?.id;
    const cambios = this.cola.cambios();
    this.cache.version(); // los detalles guardados cambian el progreso que se calcula
    const base = this.fresca() ? this.lista() : (this.guardada() ?? []);
    // Lo hecho sin señal (todavía en la cola) ya se ve en el progreso y el estado; lo recién subido, también
    // (hasta que vuelva la lista), así no se ve un instante el estado viejo.
    const encima = [...this.subidos(), ...cambios];
    const vistas = base.map((e) => resumenOptimista(e, this.cache.leerDetalle(e.id), encima, usuario, hoy));
    let n = 0;
    return agruparPorDia(paraHoy(vistas, hoy), hoy).map((g) => {
      const retraso = Math.min(n * 45, 400);
      const tarjetas = g.entregas.map((entrega) => ({ entrega, retraso: Math.min(++n * 45, 400) }));
      return { ...g, retraso, tarjetas };
    });
  });

  /** Entregas con cambios del receptor que todavía no se subieron (la lista del servidor no los refleja). */
  protected readonly sinSubir = computed(() => {
    const u = this.sesion.usuario()?.id;
    return new Set(this.cola.cambios().filter((c) => c.usuario_id === u).map((c) => c.entrega_id));
  });

  private cargandoAntes = true;

  /** Lo que el servidor acaba de aceptar de la cola: se sigue aplicando encima hasta que llegue la lista nueva. */
  private readonly subidos = signal<Cambio[]>([]);
  private previos: Cambio[] = [];
  private relojRecarga: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.lista = this.entregas.delDia(this.hoy(), this.hoy());
    this.previos = this.cola.cambios().filter((c) => c.usuario_id === this.sesion.usuario()?.id);
    effect(() => {
      const actuales = this.cola.cambios();
      const descartados = this.cola.descartados();
      untracked(() => this.plegarSubidos(actuales, descartados));
    });
    // Cada vez que termina bien una carga se guarda la lista para poder abrir la app sin señal.
    effect(
      () => {
        const cargando = this.entregas.cargando();
        const error = this.entregas.error();
        untracked(() => {
          if (this.cargandoAntes && !cargando && !error && this.entregas.cargadaUnaVez()) {
            this.fresca.set(true);
            this.guardada.set(this.lista());
            this.cache.guardarHoy(this.lista());
          }
          this.cargandoAntes = cargando;
        });
      },
      { allowSignalWrites: true }
    );
  }

  ngOnDestroy(): void {
    if (this.relojRecarga) clearTimeout(this.relojRecarga);
    this.entregas.detener();
  }

  /**
   * Cuando el servidor acepta algo de la cola (p. ej. el cierre), la lista que se ve puede ser de antes:
   * esos cambios se siguen aplicando encima (en orden, antes de lo que queda en la cola) y se vuelve a pedir
   * la lista (Realtime puede tardar al volver la señal). Así, entre que sube la factura y sube el cierre, la
   * fila no pasa un instante a "con diferencias".
   */
  private plegarSubidos(actuales: Cambio[], descartados: Cambio[]): void {
    const usuario = this.sesion.usuario()?.id;
    const propios = actuales.filter((c) => c.usuario_id === usuario);
    const salieron = this.previos.filter((p) => !propios.some((c) => c.id === p.id));
    const aceptados = salieronAceptados(this.previos, propios, descartados);
    this.previos = propios;
    if (!salieron.length) return;
    if (aceptados.length) this.subidos.update((s) => [...s, ...aceptados]);
    if (this.relojRecarga) clearTimeout(this.relojRecarga);
    this.relojRecarga = setTimeout(() => {
      this.relojRecarga = null;
      // Si de esas entregas queda algo en la cola (el cierre después de la factura), se espera a que salga.
      const enCola = new Set(this.previos.map((c) => c.entrega_id));
      if (this.subidos().some((c) => enCola.has(c.entrega_id))) return;
      void this.entregas.refrescar().then(() => {
        if (!this.entregas.error()) this.subidos.set([]);
      });
    }, 500);
  }

  protected async tirar(): Promise<void> {
    this.actualizarDia();
    await this.entregas.refrescar();
    if (this.entregas.error()) this.haptica.error();
  }

  protected franja(e: EntregaResumen): string {
    return CLASE_FRANJA_TONO[tonoEntrega(e)];
  }

  protected reintentar(): void {
    this.haptica.toque();
    this.actualizarDia();
    void this.entregas.refrescar();
  }

  /** Si cambió el día, se vuelve a pedir la lista de hoy. */
  private actualizarDia(): void {
    const hoy = hoyISO();
    if (hoy === this.hoy()) return;
    this.hoy.set(hoy);
    this.entregas.delDia(hoy, hoy);
  }
}
