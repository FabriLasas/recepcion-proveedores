import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { Cambio, CambioNuevo, ItemMarcable } from '../../../core/cola.logica';
import { resumenOptimista } from '../../../core/cache.logica';
import { CacheService } from '../../../core/cache.service';
import { ColaService, nuevoId } from '../../../core/cola.service';
import type { EntregaDetalle } from '../../../core/dominio';
import { EntregasService } from '../../../core/entregas.service';
import { TEXTO_PROBLEMA_ENTREGA, estaCerrada, fechaLarga, hoyISO, resumenItems } from '../../../core/entregas.logica';
import { ErrorApp, interpretarError } from '../../../core/errores';
import { cantidadConUnidad, formatearFechaCorta } from '../../../core/formato';
import { HapticaService } from '../../../core/haptica.service';
import { SesionService } from '../../../core/sesion.service';
import {
  type ItemVista,
  cambioOk,
  cambioPendiente,
  cambioProblema,
  cambioRestaurar,
  cambiosNoVino,
  contarFaltantes,
  describirProblema,
  plegarConfirmados,
  problemasVista,
  puedeEscanear,
  textoFaltan,
} from '../../../core/recepcion.logica';
import { CabeceraComponent } from '../../../shared/cabecera/cabecera.component';
import { EstadoChipComponent } from '../../../shared/estado-chip/estado-chip.component';
import { CLASE_BOTON_PRIMARIO, CLASE_TARJETA } from '../../../shared/estilos';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { ProgresoAnimadoComponent } from '../../../shared/progreso-animado/progreso-animado.component';
import { PullRefreshComponent } from '../../../shared/pull-refresh/pull-refresh.component';
import { SwipeRenglonComponent } from '../../../shared/swipe-renglon/swipe-renglon.component';
import { HojaProblemaGeneralComponent, type ProblemaGeneralPedido } from '../hoja-problema/hoja-problema-general.component';
import { HojaProblemaComponent, type ProblemaGuardado } from '../hoja-problema/hoja-problema.component';

/** Cuánto dura el "Deshacer" después de marcar un renglón. */
const DESHACER_MS = 4000;
/** Espera antes de volver a pedir la entrega cuando la cola subió algo (se juntan varios cambios en una recarga). */
const RECARGA_MS = 500;

interface Deshacer {
  /** Cambia en cada marca: el cartel se vuelve a armar y la barra de tiempo arranca de nuevo. */
  n: number;
  itemId: string;
  anterior: ItemMarcable;
  texto: string;
}

/**
 * Recepción de una entrega, producto por producto (primer chequeo del doble chequeo).
 * Cada renglón sin marcar tiene dos botones, "Llegó bien" y "Problema" (deslizar a la derecha / izquierda es el
 * atajo); uno marcado se achica y muestra "Cambiar". Tocar el renglón no marca nada, para no marcar sin querer.
 * "Deshacer" 4 s. Todo entra a la cola offline y la pantalla muestra el estado optimista
 * (`ColaService.estadoLocal`). "¿Pasó algo con la entrega?" (problema general) va al final de la lista.
 * "Escanear factura" se habilita con todos los renglones marcados y lleva al cierre.
 */
@Component({
  selector: 'app-recepcion',
  standalone: true,
  imports: [
    RouterLink,
    CabeceraComponent,
    EstadoChipComponent,
    IconoComponent,
    ProgresoAnimadoComponent,
    PullRefreshComponent,
    SwipeRenglonComponent,
    HojaProblemaComponent,
    HojaProblemaGeneralComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-pull-refresh [refrescando]="cargando()" (refrescar)="tirar()">
      <div class="mx-auto min-h-[100dvh] max-w-md px-5 pt-3" [class]="cerrada() ? 'pb-12' : 'pb-48'">
        <app-cabecera [titulo]="d()?.proveedor?.nombre ?? 'Entrega'" alternativa="/receptor" />

        @if (error(); as e) {
          <div class="entrar mb-5 flex items-start justify-between gap-3 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
            <span>{{ e.mensaje }}</span>
            <button type="button" class="tocable shrink-0 rounded-full bg-white/60 px-3 py-1.5 font-bold dark:bg-white/10" (click)="reintentar()">Reintentar</button>
          </div>
        }
        @if (datosViejos()) {
          <p class="entrar mb-5 rounded-2xl bg-stone-200/70 px-4 py-3 text-sm font-semibold dark:bg-white/10" role="status">
            Sin conexión. Se ve lo último que se cargó; lo que marques se sube cuando vuelva la señal.
          </p>
        }
        @if (errorAccion(); as e) {
          <div class="entrar mb-5 flex items-start justify-between gap-3 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
            <span>{{ e.mensaje }}</span>
            <button type="button" class="tocable shrink-0 rounded-full bg-white/60 px-3 py-1.5 font-bold dark:bg-white/10" (click)="errorAccion.set(null)">Entendido</button>
          </div>
        }

        @if (d(); as e) {
          <section [class]="tarjeta + ' entrar'">
            <div class="flex items-start justify-between gap-4">
              <div class="min-w-0">
                <p class="text-sm text-stone-500 first-letter:uppercase">{{ fechaLegible() }}</p>
                <app-estado-chip class="mt-2" [estado]="estadoVisto().estado" [atrasada]="estadoVisto().atrasada" />
              </div>
              @if (resumen().total > 0) {
                <app-progreso-animado [marcados]="resumen().marcados" [total]="resumen().total" />
              }
            </div>
            @if (e.atrasada) {
              <p class="mt-3 rounded-xl bg-primary-100 px-3 py-2 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100">
                Tenía que llegar el {{ fechaCorta(e.fecha) }} y todavía no se cerró.
              </p>
            }
            @if (cerrada()) {
              <p class="mt-3 rounded-xl bg-stone-200/70 px-3 py-2 text-sm font-semibold dark:bg-white/10">{{ textoCierre() }}</p>
              @if (e.comentario_cierre) {
                <p class="mt-2 text-sm text-stone-600 dark:text-stone-300">“{{ e.comentario_cierre }}”</p>
              }
            }
          </section>

          @if (e.nota) {
            <section class="entrar mt-4 rounded-2xl border-l-4 border-marca-500 bg-marca-100/60 p-4 dark:bg-marca-500/15" data-nota>
              <p class="text-xs font-bold uppercase tracking-wide text-marca-800 dark:text-marca-200">Nota del administrador</p>
              <p class="mt-1 whitespace-pre-line break-words">{{ e.nota }}</p>
            </section>
          }

          <ul class="mt-5 space-y-3">
            @for (i of items(); track i.id; let n = $index) {
              <li class="entrar" [style.animation-delay.ms]="retraso(n)" [attr.data-estado]="i.estado">
                <app-swipe-renglon
                  [habilitado]="!cerrada()"
                  [conToque]="false"
                  [permiteDerecha]="i.estado !== 'ok'"
                  [etiqueta]="etiqueta(i)"
                  (derecha)="llegoBien(i)"
                  (izquierda)="abrirProblema(i)"
                >
                  <div class="border-l-4" [class]="clasesFila(i)">
                    <div class="flex items-center gap-3 py-3 pl-3 pr-2">
                      @switch (i.estado) {
                        @case ('ok') {
                          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sage-600 text-white" [class.marca-pop]="animar()"><app-icono nombre="check" class="h-5 w-5" /></span>
                        }
                        @case ('problema') {
                          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-600 text-white" [class.marca-pop]="animar()"><app-icono nombre="alerta" class="h-5 w-5" /></span>
                        }
                      }
                      <div class="min-w-0 flex-1">
                        <p class="font-bold leading-tight">{{ i.nombre }}</p>
                        <p class="text-sm text-stone-500">Pedido: {{ pedida(i) }}</p>
                        @if (i.estado === 'ok') {
                          <p class="text-sm font-semibold text-sage-700 dark:text-emerald-300">Llegó bien</p>
                        }
                        @if (i.estado === 'problema') {
                          <p class="mt-1 text-sm font-semibold text-primary-700 dark:text-primary-300">{{ problema(i) }}</p>
                          @if (i.comentario) {
                            <p class="text-sm text-stone-600 dark:text-stone-300">“{{ i.comentario }}”</p>
                          }
                        }
                        @if (i.foto_local || i.foto_url) {
                          <p class="mt-0.5 flex items-center gap-1 text-xs text-stone-500"><app-icono nombre="camara" class="h-3.5 w-3.5" /> Con foto</p>
                        }
                        @if (i.sinSubir && cola.sinConexion()) {
                          <p class="mt-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">Sin subir</p>
                        }
                      </div>
                      @if (!cerrada() && i.estado !== 'pendiente') {
                        <button
                          type="button"
                          class="tocable shrink-0 self-start rounded-full px-3 py-2.5 text-sm font-bold text-marca-700 dark:text-marca-300"
                          [attr.aria-label]="'Cambiar la marca de ' + i.nombre"
                          (click)="abrirProblema(i)"
                        >
                          Cambiar
                        </button>
                      }
                    </div>
                    @if (!cerrada() && i.estado === 'pendiente') {
                      <div class="grid grid-cols-2 gap-2 px-3 pb-3">
                        <button
                          type="button"
                          class="tocable flex h-12 items-center justify-center gap-1.5 rounded-xl bg-sage-600 font-bold text-white"
                          [attr.aria-label]="i.nombre + ': llegó bien'"
                          (click)="llegoBien(i)"
                        >
                          <app-icono nombre="check" class="h-5 w-5" /> Llegó bien
                        </button>
                        <button
                          type="button"
                          class="tocable flex h-12 items-center justify-center gap-1.5 rounded-xl border border-primary-500/50 font-bold text-primary-700 dark:text-primary-300"
                          [attr.aria-label]="i.nombre + ': hay un problema'"
                          (click)="abrirProblema(i)"
                        >
                          <app-icono nombre="alerta" class="h-5 w-5" /> Problema
                        </button>
                      </div>
                    }
                  </div>
                </app-swipe-renglon>
              </li>
            }
          </ul>
          @if (items().length === 0) {
            <p [class]="tarjeta + ' mt-5 text-stone-500'">Esta entrega no tiene productos.</p>
          }

          @if (!cerrada()) {
            <button
              type="button"
              class="tocable mt-6 flex w-full items-center gap-3 rounded-2xl bg-stone-200/70 px-4 py-3.5 text-left dark:bg-white/10"
              (click)="abrirGeneral()"
            >
              <app-icono nombre="alerta" class="h-5 w-5 shrink-0 text-stone-500" />
              <span>
                <span class="block font-bold">¿Pasó algo con la entrega?</span>
                <span class="block text-sm text-stone-500">No vino, llegó tarde u otra cosa</span>
              </span>
            </button>
          }

          @if (problemas().length > 0) {
            <section class="entrar mt-8">
              <h2 class="mb-2 px-1 text-base font-bold text-stone-500">Problemas de la entrega</h2>
              <ul class="space-y-3">
                @for (p of problemas(); track p.id) {
                  <li [class]="tarjeta">
                    <p class="font-bold text-primary-600 dark:text-primary-300">{{ textoProblemaEntrega[p.tipo] }}</p>
                    @if (p.comentario) {
                      <p class="mt-1 text-sm text-stone-600 dark:text-stone-300">“{{ p.comentario }}”</p>
                    }
                    @if (p.sinSubir) {
                      <p class="mt-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">Sin subir</p>
                    }
                  </li>
                }
              </ul>
            </section>
          }

          @if (cerrada()) {
            <a routerLink="/receptor" [class]="botonPrimario + ' mt-8'" (click)="haptica.toque()">Volver a Hoy</a>
          }
        } @else if (!error()) {
          <div class="space-y-3" aria-busy="true" aria-label="Cargando la entrega">
            <div class="h-28 animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
            @for (n of [1, 2, 3, 4]; track n) {
              <div class="h-[76px] animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
            }
          </div>
        }
      </div>
    </app-pull-refresh>

    @if (d() && !cerrada()) {
      <div class="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center bg-gradient-to-t from-cream via-cream/95 to-transparent pt-8 dark:from-carbon dark:via-carbon/95">
        <div class="pointer-events-auto w-full max-w-md px-5" style="padding-bottom: calc(1rem + env(safe-area-inset-bottom, 0px))">
          <button
            type="button"
            class="tocable flex w-full flex-col items-center justify-center rounded-2xl px-5 py-3 text-base font-bold"
            [class]="puedeEscanear() ? 'bg-marca-600 text-white shadow-lg shadow-marca-600/25 dark:bg-marca-500' : 'cursor-not-allowed bg-stone-300 text-stone-600 dark:bg-white/10 dark:text-stone-300'"
            [disabled]="!puedeEscanear()"
            (click)="escanear()"
          >
            <span class="flex items-center gap-2"><app-icono nombre="factura" class="h-5 w-5" /> Escanear factura</span>
            @if (!puedeEscanear()) {
              <span class="text-sm font-semibold">{{ textoFaltan() }}</span>
            }
          </button>
        </div>
      </div>
    }

    <div class="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-5" style="bottom: calc(6.5rem + env(safe-area-inset-bottom, 0px))" aria-live="polite">
      @for (t of cartel(); track t.n) {
        <div class="entrar pointer-events-auto relative flex w-full max-w-md items-center justify-between gap-3 overflow-hidden rounded-2xl bg-carbon py-1 pl-4 pr-1 text-sm font-semibold text-cream shadow-xl dark:bg-cream dark:text-carbon" role="status">
          <span class="min-w-0 truncate">{{ t.texto }}</span>
          <button type="button" class="tocable shrink-0 rounded-full px-4 py-3 font-extrabold text-marca-300 dark:text-marca-600" (click)="deshacerUltimo()">Deshacer</button>
          <span class="barra-deshacer absolute inset-x-0 bottom-0 h-1 bg-marca-400" aria-hidden="true"></span>
        </div>
      }
    </div>

    <app-hoja-problema
      [item]="itemProblema()"
      (guardar)="guardarProblema($event)"
      (llegoBienPedido)="llegoBienDesdeHoja()"
      (pendientePedido)="pendienteDesdeHoja()"
      (cerrar)="itemProblema.set(null)"
    />
    <app-hoja-problema-general
      [abierta]="general()"
      (reportar)="reportarGeneral($event)"
      (noVino)="noVino($event)"
      (cerrar)="general.set(false)"
    />
  `,
})
export class RecepcionComponent {
  private readonly entregas = inject(EntregasService);
  private readonly cache = inject(CacheService);
  protected readonly cola = inject(ColaService);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly haptica = inject(HapticaService);

  protected readonly tarjeta = CLASE_TARJETA;
  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly textoProblemaEntrega = TEXTO_PROBLEMA_ENTREGA;

  private readonly id = this.ruta.snapshot.paramMap.get('id') ?? '';

  /** Lo que sabe el servidor (con lo ya confirmado de la cola plegado encima). */
  protected readonly d = signal<EntregaDetalle | null>(this.cache.leerDetalle(this.id));
  /** Lo que se ve es lo último guardado: no se pudo pedir la entrega por falta de señal. */
  protected readonly datosViejos = signal(false);
  protected readonly cargando = signal(false);
  protected readonly error = signal<ErrorApp | null>(null);
  protected readonly errorAccion = signal<ErrorApp | null>(null);

  protected readonly itemProblema = signal<ItemVista | null>(null);
  protected readonly general = signal(false);
  private readonly deshacer = signal<Deshacer | null>(null);
  protected readonly cartel = computed(() => {
    const t = this.deshacer();
    return t ? [t] : [];
  });
  /** Las marcas hacen "pop" solo después del primer toque (no al cargar la pantalla). */
  protected readonly animar = signal(false);

  /** Los renglones con la cola encima: lo que el receptor ve ya, sin esperar al servidor. */
  private readonly local = computed(() => {
    const d = this.d();
    return d ? this.cola.estadoLocal(this.id, { items: d.items }) : null;
  });
  protected readonly items = computed<ItemVista[]>(() => this.local()?.items ?? []);
  protected readonly resumen = computed(() => resumenItems(this.items()));
  /** Estado de la entrega con lo que espera en la cola encima (marcar la primera la pasa a "En recepción" sin esperar). */
  protected readonly estadoVisto = computed(() => {
    const d = this.d();
    const r = this.resumen();
    const base = { id: this.id, fecha: d?.fecha ?? '', estado: d?.estado ?? 'programada', proveedor_id: '', proveedor_nombre: '', ...r, atrasada: d?.atrasada ?? false };
    return resumenOptimista(base, d, this.cola.cambios(), this.sesion.usuario()?.id, hoyISO());
  });
  protected readonly faltan = computed(() => contarFaltantes(this.items()));
  protected readonly puedeEscanear = computed(() => puedeEscanear(this.items()));
  protected readonly textoFaltan = computed(() => textoFaltan(this.faltan()));
  protected readonly cerrada = computed(() => {
    const d = this.d();
    return !!d && (estaCerrada(d.estado) || !!this.local()?.cierreSinSubir);
  });
  protected readonly problemas = computed(() => {
    const d = this.d();
    return d ? problemasVista(d.problemas, this.cola.cambios(), this.id, this.sesion.usuario()?.id) : [];
  });
  protected readonly fechaLegible = computed(() => (this.d() ? fechaLarga(this.d()!.fecha) : ''));
  protected readonly textoCierre = computed(() => {
    const d = this.d();
    if (!d) return '';
    if (this.local()?.cierreSinSubir && !estaCerrada(d.estado)) return 'Entrega cerrada. Se manda cuando haya señal.';
    if (d.finalizada_por_admin) return 'El administrador finalizó esta entrega.';
    return d.estado === 'cerrada_ok' ? 'Entrega cerrada, todo en orden.' : 'Entrega cerrada con diferencias.';
  });

  private pedido = 0;
  /** Cuántas veces se plegó algo a `d`: una respuesta que salió antes de un pliegue puede venir vieja. */
  private pliegues = 0;
  private reloj: ReturnType<typeof setTimeout> | null = null;
  private relojDeshacer: ReturnType<typeof setTimeout> | null = null;
  private secuencia = 0;
  /** Lo que había en la cola de esta entrega la última vez que se miró. */
  private previos: Cambio[] = this.propios();

  constructor() {
    void this.cargar(true);
    // Lo último que se vio queda guardado para abrir la entrega sin señal.
    effect(() => {
      const d = this.d();
      if (d) untracked(() => this.cache.guardarDetalle(d));
    });
    const baja = this.entregas.suscribir(() => void this.cargar(false));

    // Cuando un cambio sale de la cola, o el servidor lo aceptó (se pliega a lo que ya se ve y se recarga)
    // o lo rechazó (se recarga para mostrar lo que hay de verdad; el aviso ya lo da la barra de arriba).
    effect(() => {
      const actuales = this.propios();
      const descartados = this.cola.descartados();
      untracked(() => {
        const salieron = this.previos.filter((p) => !actuales.some((a) => a.id === p.id));
        this.previos = actuales;
        if (!salieron.length) return;
        const confirmados = salieron.filter((s) => !descartados.some((x) => x.id === s.id));
        const base = this.d();
        if (confirmados.length && base) {
          this.pliegues++;
          this.d.set(plegarConfirmados(base, confirmados, new Date().toISOString()));
        }
        this.programarRecarga();
      });
    });

    inject(DestroyRef).onDestroy(() => {
      baja();
      if (this.reloj) clearTimeout(this.reloj);
      if (this.relojDeshacer) clearTimeout(this.relojDeshacer);
      this.pedido++;
    });
  }

  // ---------------------------------------------------------------- Carga

  protected async tirar(): Promise<void> {
    await this.cargar(true);
    if (this.error()) this.haptica.error();
  }

  protected reintentar(): void {
    this.haptica.toque();
    void this.cargar(true);
  }

  /** Pide la entrega. En segundo plano (`conError` = false) un fallo no muestra nada: se sigue con lo que hay. */
  protected async cargar(conError: boolean): Promise<void> {
    const numero = ++this.pedido;
    const pliegues = this.pliegues;
    this.cargando.set(true);
    try {
      const d = await this.entregas.detalle(this.id);
      if (numero !== this.pedido) return; // llegó una respuesta más nueva
      if (pliegues !== this.pliegues) {
        // Salió algo de la cola mientras se pedía: esta respuesta puede no traerlo. Se pide de nuevo.
        this.programarRecarga();
        return;
      }
      this.d.set(d);
      this.error.set(null);
      this.datosViejos.set(false);
    } catch (e) {
      if (numero !== this.pedido) return;
      const error = interpretarError(e);
      if (error.codigo === 'sin_conexion' && this.d()) {
        // Sin señal pero con lo guardado: se sigue con eso (la barra de arriba avisa si hay cambios sin subir).
        this.datosViejos.set(true);
        this.error.set(null);
      } else if (conError || !this.d()) {
        this.error.set(error);
      }
    } finally {
      if (numero === this.pedido) this.cargando.set(false);
    }
  }

  private programarRecarga(): void {
    if (this.reloj) clearTimeout(this.reloj);
    this.reloj = setTimeout(() => {
      this.reloj = null;
      void this.cargar(false);
    }, RECARGA_MS);
  }

  private propios(): Cambio[] {
    const u = this.sesion.usuario()?.id;
    return this.cola.cambios().filter((c) => c.entrega_id === this.id && (u === undefined || c.usuario_id === u));
  }

  // ---------------------------------------------------------------- Renglones

  protected retraso(n: number): number {
    return Math.min(n * 45, 400);
  }

  protected pedida(i: ItemVista): string {
    return cantidadConUnidad(i.cantidad_pedida, i.unidad);
  }

  protected problema(i: ItemVista): string {
    return describirProblema(i);
  }

  protected fechaCorta(iso: string): string {
    return formatearFechaCorta(iso);
  }

  protected etiqueta(i: ItemVista): string {
    const estado = i.estado === 'ok' ? 'llegó bien' : i.estado === 'problema' ? describirProblema(i) : 'sin marcar';
    return `${i.nombre}, pedido ${this.pedida(i)}, ${estado}`;
  }

  protected clasesFila(i: ItemVista): string {
    if (i.estado === 'ok') return 'border-l-sage-500';
    if (i.estado === 'problema') return 'border-l-primary-500';
    return 'border-l-stone-300 dark:border-l-stone-500/40';
  }

  protected llegoBien(i: ItemVista): void {
    if (this.cerrada() || i.estado === 'ok') return;
    this.haptica.exito();
    this.marcar(cambioOk(nuevoId(), i.id, this.id, ahora()), i, `${i.nombre}: llegó bien`);
  }

  protected abrirProblema(i: ItemVista): void {
    if (this.cerrada()) return;
    this.haptica.toque();
    this.errorAccion.set(null);
    this.itemProblema.set(i);
  }

  // ---------------------------------------------------------------- Hoja de problema

  protected guardarProblema(p: ProblemaGuardado): void {
    const i = this.itemProblema();
    if (!i) return;
    this.haptica.alerta();
    this.itemProblema.set(null);
    this.marcar(cambioProblema(nuevoId(), i.id, this.id, p.marca, ahora(), p.foto_local), i, `${i.nombre}: problema anotado`);
  }

  protected llegoBienDesdeHoja(): void {
    const i = this.itemProblema();
    this.itemProblema.set(null);
    if (i) this.llegoBien(i);
  }

  protected pendienteDesdeHoja(): void {
    const i = this.itemProblema();
    if (!i) return;
    this.haptica.toque();
    this.itemProblema.set(null);
    this.marcar(cambioPendiente(nuevoId(), i.id, this.id, ahora()), i, `${i.nombre}: sin marca`);
  }

  // ---------------------------------------------------------------- Problema general

  protected abrirGeneral(): void {
    this.haptica.toque();
    this.errorAccion.set(null);
    this.general.set(true);
  }

  protected reportarGeneral(p: ProblemaGeneralPedido): void {
    if (this.cerrada()) return; // ya cerrada acá (o en cola): no se suma nada más
    if (!this.encolarVarios([{ id: nuevoId(), tipo: 'problema', entrega_id: this.id, tipo_problema: p.tipo_problema, comentario: p.comentario }])) return;
    this.haptica.alerta();
    this.general.set(false);
  }

  /** "El proveedor no vino" (ya confirmado): se reporta y se cierra la entrega, la única que cierra sin doble chequeo. */
  protected noVino(p: ProblemaGeneralPedido): void {
    if (this.cerrada()) return; // un segundo toque o una entrega ya cerrada: no se encola otro cierre
    const cambios = cambiosNoVino({ problema: nuevoId(), cierre: nuevoId() }, this.id, p.comentario, ahora());
    if (!this.encolarVarios(cambios)) return;
    this.haptica.exito();
    this.general.set(false);
    this.limpiarDeshacer();
  }

  // ---------------------------------------------------------------- Escanear factura

  protected escanear(): void {
    if (!this.puedeEscanear() || this.cerrada()) return;
    this.haptica.toque();
    void this.router.navigate(['/receptor/entrega', this.id, 'cierre']);
  }

  // ---------------------------------------------------------------- Deshacer

  protected deshacerUltimo(): void {
    const t = this.deshacer();
    if (!t) return;
    this.limpiarDeshacer();
    if (this.cerrada()) return;
    this.haptica.toque();
    this.encolarVarios([cambioRestaurar(nuevoId(), t.itemId, this.id, t.anterior, ahora())]);
  }

  /** Encola una marca y ofrece "Deshacer" por 4 s. */
  private marcar(cambio: CambioNuevo, previo: ItemVista, texto: string): void {
    if (!this.encolarVarios([cambio])) return;
    this.animar.set(true);
    this.limpiarDeshacer();
    this.deshacer.set({
      n: ++this.secuencia,
      itemId: previo.id,
      anterior: {
        id: previo.id,
        estado: previo.estado,
        tipo_problema: previo.tipo_problema,
        cantidad_recibida: previo.cantidad_recibida,
        comentario: previo.comentario,
      },
      texto,
    });
    this.relojDeshacer = setTimeout(() => this.deshacer.set(null), DESHACER_MS);
  }

  private limpiarDeshacer(): void {
    if (this.relojDeshacer) clearTimeout(this.relojDeshacer);
    this.relojDeshacer = null;
    this.deshacer.set(null);
  }

  /** Mete cambios en la cola; si no hay sesión, avisa y devuelve false. */
  private encolarVarios(cambios: CambioNuevo[]): boolean {
    try {
      for (const c of cambios) this.cola.agregar(c);
      this.errorAccion.set(null);
      return true;
    } catch (e) {
      this.errorAccion.set(interpretarError(e));
      this.haptica.error();
      return false;
    }
  }
}

function ahora(): string {
  return new Date().toISOString();
}
