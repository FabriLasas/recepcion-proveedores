import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { formatearCuit } from '../../../core/catalogo.logica';
import type { EntregaDetalle, FacturaDetalle } from '../../../core/dominio';
import { EntregasService } from '../../../core/entregas.service';
import {
  TEXTO_PROBLEMA_ENTREGA,
  TEXTO_PROBLEMA_ITEM,
  TEXTO_RESULTADO,
  type RenglonDetalle,
  armarRenglones,
  describirComprobante,
  MAX_NOTA,
  estaCerrada,
  facturaVigente,
  fechaLarga,
  fraseRenglon,
  renglonConDiferencia,
  renglonEnOrden,
  resumenDetalle,
  resumenItems,
} from '../../../core/entregas.logica';
import { ErrorApp, interpretarError } from '../../../core/errores';
import {
  cantidadConUnidad,
  formatearCantidad,
  formatearFechaCorta,
  formatearFechaHora,
  formatearImporte,
} from '../../../core/formato';
import { HapticaService } from '../../../core/haptica.service';
import { CabeceraComponent } from '../../../shared/cabecera/cabecera.component';
import { EstadoChipComponent } from '../../../shared/estado-chip/estado-chip.component';
import {
  CLASE_BOTON_PELIGRO,
  CLASE_BOTON_PRIMARIO,
  CLASE_BOTON_SECUNDARIO,
  CLASE_CAMPO,
  CLASE_CHIP_TONO,
  CLASE_FRANJA_TONO,
  CLASE_TARJETA,
} from '../../../shared/estilos';
import { HojaComponent } from '../../../shared/hoja/hoja.component';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { ProgresoAnimadoComponent } from '../../../shared/progreso-animado/progreso-animado.component';
import { PullRefreshComponent } from '../../../shared/pull-refresh/pull-refresh.component';
import { VisorImagenComponent } from '../../../shared/visor-imagen/visor-imagen.component';

/**
 * Detalle de una entrega, para leer de un vistazo: arriba una línea de resumen ("2 de 4 bien · 2 diferencias"),
 * después "Para revisar" (problemas y diferencias con la factura, en frases, con foto y comentario), lo que falta
 * marcar y, plegado, lo que llegó bien. Luego los problemas de la entrega, la factura (páginas ampliables y datos
 * del QR), el comentario de cierre y quién marcó qué y cuándo. Acciones: editar y borrar (Programada),
 * reabrir (cerrada). Se actualiza solo (Realtime) y al tirar hacia abajo.
 */
@Component({
  selector: 'app-entrega-detalle',
  standalone: true,
  imports: [
    RouterLink,
    CabeceraComponent,
    EstadoChipComponent,
    HojaComponent,
    IconoComponent,
    ProgresoAnimadoComponent,
    PullRefreshComponent,
    VisorImagenComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-pull-refresh [refrescando]="cargando()" (refrescar)="cargar(false)">
      <div class="mx-auto min-h-[100dvh] max-w-md px-5 md:max-w-2xl pb-12 pt-3">
        <app-cabecera titulo="Entrega" />

        @if (error(); as e) {
          <div class="entrar mb-5 flex items-start justify-between gap-3 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
            <span>{{ e.mensaje }}</span>
            <button type="button" class="tocable shrink-0 rounded-full bg-white/60 px-3 py-1.5 font-bold dark:bg-white/10" (click)="cargar(true)">Reintentar</button>
          </div>
        }

        @if (d(); as e) {
          <!-- Encabezado -->
          <section [class]="tarjeta + ' entrar'">
            <div class="flex items-start justify-between gap-4">
              <div class="min-w-0">
                <h2 class="truncate text-xl">{{ e.proveedor.nombre }}</h2>
                <p class="mt-0.5 text-sm text-stone-500 first-letter:uppercase">{{ fechaLegible() }}</p>
                <app-estado-chip class="mt-3" [estado]="e.estado" [atrasada]="e.atrasada" />
              </div>
              @if (resumen().total > 0) {
                <app-progreso-animado [marcados]="resumen().marcados" [total]="resumen().total" />
              }
            </div>
            <p class="mt-3 text-sm font-semibold" data-resumen>{{ resumenTexto() }}</p>
            @if (e.proveedor.cuit || e.proveedor.telefono) {
              <p class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-stone-500">
                @if (e.proveedor.cuit) {
                  <span>CUIT {{ cuit(e.proveedor.cuit) }}</span>
                }
                @if (e.proveedor.telefono) {
                  <a [href]="'tel:' + e.proveedor.telefono" class="inline-flex items-center gap-1 font-semibold text-marca-700 dark:text-marca-300">
                    <app-icono nombre="telefono" class="h-4 w-4" />
                    {{ e.proveedor.telefono }}
                  </a>
                }
              </p>
            }
            @if (e.atrasada) {
              <p class="mt-3 rounded-xl bg-primary-100 px-3 py-2 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100">
                Tenía que llegar el {{ fechaCorta(e.fecha) }} y todavía no se cerró.
              </p>
            }
            @if (e.reabierta_en) {
              <p class="mt-3 text-xs text-stone-500">Reabierta el {{ fechaHora(e.reabierta_en) }}</p>
            }
          </section>

          <!-- Tu anotación: se puede escribir o cambiar en cualquier estado -->
          <section class="entrar mt-4" style="animation-delay: 30ms">
            @if (e.nota) {
              <div [class]="tarjeta + ' border-l-4 border-marca-500'">
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <p class="text-xs font-bold uppercase tracking-wide text-marca-700 dark:text-marca-300">Tu anotación</p>
                    <p class="mt-1 whitespace-pre-line break-words" data-nota>{{ e.nota }}</p>
                  </div>
                  <button type="button" class="tocable flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-stone-500" aria-label="Cambiar la anotación" (click)="abrirNota()">
                    <app-icono nombre="editar" class="h-5 w-5" />
                  </button>
                </div>
              </div>
            } @else {
              <button type="button" class="tocable flex items-center gap-1.5 rounded-full px-1 py-1 text-sm font-bold text-marca-700 dark:text-marca-300" (click)="abrirNota()">
                <app-icono nombre="mas" class="h-4 w-4" />
                Agregar una anotación
              </button>
            }
          </section>

          @if (e.facturas.length > 0 && !vigente()) {
            <p class="entrar mt-4 rounded-xl bg-stone-200/70 px-3 py-2 text-sm text-stone-600 dark:bg-white/5 dark:text-stone-300">
              La factura es anterior a la reapertura: cuando el receptor cargue la nueva, se vuelve a comparar.
            </p>
          }

          <!-- Primero lo que hay que mirar: problemas y diferencias con la factura, en frases -->
          @if (aRevisar().length > 0 || extras().length > 0) {
            <section class="entrar mt-6" style="animation-delay: 60ms">
              <h2 class="mb-2 px-1 text-base font-bold">Para revisar</h2>
              <ul class="space-y-3">
                @for (x of aRevisar(); track x.r.item_id) {
                  <li [class]="tarjeta + ' ' + franjaMal" [attr.data-resultado]="x.r.resultado">
                    <div class="flex items-start justify-between gap-3">
                      <div class="min-w-0">
                        <p class="font-bold leading-tight">{{ x.r.nombre }}</p>
                        <p class="mt-0.5 text-sm font-semibold text-primary-700 dark:text-primary-300">{{ x.motivo }}</p>
                      </div>
                      @if (x.foto) {
                        <button type="button" class="tocable relative shrink-0 overflow-hidden rounded-xl" [attr.aria-label]="'Ver la foto de ' + x.r.nombre" (click)="verFotos([x.foto], 0, x.r.nombre)">
                          <img [src]="x.foto" alt="" class="h-16 w-16 object-cover" loading="lazy" />
                        </button>
                      }
                    </div>
                    <p class="mt-2 text-sm">{{ x.frase }}</p>
                    @if (x.r.facturadaManual) {
                      <p class="mt-0.5 text-xs text-stone-500">Lo de la factura lo confirmó a mano el receptor</p>
                    }
                    @if (x.comentario) {
                      <p class="mt-1 text-sm text-stone-600 dark:text-stone-300">“{{ x.comentario }}”</p>
                    }
                    @if (marca(x.r.item_id); as m) {
                      <p class="mt-1.5 text-xs text-stone-500">{{ m }}</p>
                    }
                  </li>
                }
                @for (x of extras(); track $index) {
                  <li [class]="tarjeta + ' ' + franjaMal">
                    <p class="font-bold leading-tight">{{ x.nombre }}</p>
                    <p class="mt-0.5 text-sm font-semibold text-primary-700 dark:text-primary-300">Facturado y no pedido</p>
                    <p class="mt-2 text-sm">
                      Facturaron {{ cantidadUnidad(x.cantidad, x.unidad) }}@if (x.origen === 'manual') { · cargado a mano }
                    </p>
                  </li>
                }
              </ul>
            </section>
          }

          <!-- Lo que falta marcar (mientras se recibe) -->
          @if (sinMarcar().length > 0) {
            <section class="entrar mt-6" style="animation-delay: 90ms">
              <h2 class="mb-2 px-1 text-base font-bold text-stone-500">Falta marcar ({{ sinMarcar().length }})</h2>
              <ul class="overflow-hidden rounded-2xl bg-white shadow-sm dark:bg-white/5">
                @for (r of sinMarcar(); track r.item_id) {
                  <li class="flex items-baseline justify-between gap-3 border-b border-black/5 px-4 py-3 last:border-b-0 dark:border-white/5">
                    <span class="min-w-0 font-semibold leading-tight">{{ r.nombre }}</span>
                    <span class="shrink-0 text-sm tabular-nums text-stone-500">{{ cantidadUnidad(r.pedida, r.unidad) }}</span>
                  </li>
                }
              </ul>
            </section>
          }

          <!-- Lo que está en orden, plegado -->
          @if (enOrden().length > 0) {
            <details class="entrar group mt-6" style="animation-delay: 110ms" [open]="aRevisar().length === 0 && sinMarcar().length === 0 && extras().length === 0">
              <summary class="tocable flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3.5 shadow-sm dark:bg-white/5 [&::-webkit-details-marker]:hidden">
                <span class="flex items-center gap-2 font-bold">
                  <span class="flex h-6 w-6 items-center justify-center rounded-full bg-sage-600 text-white"><app-icono nombre="check" class="h-4 w-4" /></span>
                  {{ enOrden().length === 1 ? '1 producto llegó bien' : enOrden().length + ' productos llegaron bien' }}
                </span>
                <span class="text-sm font-semibold text-marca-700 group-open:hidden dark:text-marca-300">Ver</span>
                <span class="hidden text-sm font-semibold text-marca-700 group-open:inline dark:text-marca-300">Ocultar</span>
              </summary>
              <ul class="mt-2 overflow-hidden rounded-2xl bg-white shadow-sm dark:bg-white/5">
                @for (r of enOrden(); track r.item_id) {
                  <li class="border-b border-black/5 px-4 py-3 last:border-b-0 dark:border-white/5">
                    <p class="font-semibold leading-tight">{{ r.nombre }}</p>
                    <p class="text-sm text-stone-500">{{ frase(r) }}@if (r.facturadaManual) { · cargado a mano }</p>
                  </li>
                }
              </ul>
            </details>
          }
          @if (renglones().length === 0) {
            <p [class]="tarjeta + ' mt-6 text-stone-500'">Esta entrega no tiene productos.</p>
          }

          <!-- Problemas generales -->
          @if (e.problemas.length > 0) {
            <section class="entrar mt-6" style="animation-delay: 130ms">
              <h2 class="mb-2 px-1 text-base font-bold text-stone-500">Problemas de la entrega</h2>
              <ul class="space-y-3">
                @for (p of e.problemas; track p.id) {
                  <li [class]="tarjeta">
                    <p class="font-bold text-primary-600 dark:text-primary-300">{{ textoProblemaEntrega[p.tipo] }}</p>
                    @if (p.comentario) {
                      <p class="mt-1 text-sm text-stone-600 dark:text-stone-300">“{{ p.comentario }}”</p>
                    }
                    <p class="mt-1.5 text-xs text-stone-500">{{ p.creado_por ?? 'Alguien' }} · {{ fechaHora(p.creado_en) }}</p>
                  </li>
                }
              </ul>
            </section>
          }

          <!-- Factura -->
          @if (e.facturas.length > 0) {
            <section class="entrar mt-6" style="animation-delay: 150ms">
              <h2 class="mb-2 px-1 text-base font-bold text-stone-500">{{ e.facturas.length > 1 ? 'Facturas' : 'Factura' }}</h2>
              <div class="space-y-3">
                @for (f of e.facturas; track f.id; let k = $index) {
                  <div [class]="tarjeta">
                    @if (e.facturas.length > 1) {
                      <p class="mb-2 text-xs font-bold text-stone-500">
                        {{ fechaHora(f.creada_en) }}@if (!esVigente(f)) { · anterior a la reapertura }
                      </p>
                    }
                    <div class="flex flex-wrap gap-1.5">
                      @for (c of avisosFactura(f); track c.texto) {
                        <span class="rounded-full px-2.5 py-1 text-xs font-bold" [class]="c.mal ? chipTono.mal : chipTono.bien">
                          {{ c.texto }}
                        </span>
                      }
                    </div>
                    @if (f.qr; as qr) {
                      <dl class="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                        <dt class="text-stone-500">Comprobante</dt>
                        <dd class="font-semibold">{{ comprobante(qr).titulo }} {{ comprobante(qr).numero }}</dd>
                        <dt class="text-stone-500">Fecha</dt>
                        <dd class="font-semibold">{{ fechaCorta(qr.fecha) }}</dd>
                        <dt class="text-stone-500">CUIT</dt>
                        <dd class="font-semibold">{{ cuit(qr.cuit) }}</dd>
                        <dt class="text-stone-500">Importe</dt>
                        <dd class="font-semibold tabular-nums">$ {{ importe(qr.importe) }}</dd>
                      </dl>
                    } @else {
                      <p class="mt-3 text-sm text-stone-500">Sin datos de QR.</p>
                    }
                    @if (f.paginas_urls.length > 0) {
                      <div class="mt-3 flex gap-2 overflow-x-auto pb-1">
                        @for (url of f.paginas_urls; track url; let n = $index) {
                          <button type="button" class="tocable relative shrink-0 overflow-hidden rounded-xl border border-stone-300 dark:border-stone-500/40" [attr.aria-label]="'Ver la página ' + (n + 1) + ' de la factura'" (click)="verFotos(f.paginas_urls, n, 'factura')">
                            <img [src]="url" alt="" class="h-28 w-20 object-cover" loading="lazy" />
                            <span class="absolute bottom-1 right-1 rounded-full bg-black/60 px-1.5 text-[10px] font-bold text-white">{{ n + 1 }}</span>
                          </button>
                        }
                      </div>
                    } @else {
                      <p class="mt-3 text-sm text-stone-500">No se pudieron cargar las páginas.</p>
                    }
                  </div>
                }
              </div>
            </section>
          }

          <!-- Cierre -->
          @if (e.cerrada_en || e.comentario_cierre) {
            <section class="entrar mt-6" style="animation-delay: 170ms">
              <h2 class="mb-2 px-1 text-base font-bold text-stone-500">Cierre</h2>
              <div [class]="tarjeta">
                @if (e.comentario_cierre) {
                  <p>“{{ e.comentario_cierre }}”</p>
                }
                @if (e.cerrada_en) {
                  <p class="text-xs text-stone-500" [class.mt-2]="e.comentario_cierre">
                    @if (e.finalizada_por_admin) {
                      <span class="font-bold text-marca-700 dark:text-marca-300">Finalizada por vos</span>
                    } @else {
                      Cerrada{{ e.cerrada_por ? ' por ' + e.cerrada_por : '' }}
                    }
                    · {{ fechaHora(e.cerrada_en) }}
                  </p>
                }
              </div>
            </section>
          }

          <!-- Acciones -->
          <section class="entrar mt-8 space-y-3" style="animation-delay: 190ms">
            @if (e.estado === 'programada') {
              <a [routerLink]="['/admin/entregas', e.id, 'editar']" [class]="botonPrimario" (click)="haptica.toque()">
                <app-icono nombre="editar" class="h-5 w-5" /> Editar entrega
              </a>
              <button type="button" [class]="botonSecundario" (click)="pedirFinalizar()">
                <app-icono nombre="check" class="h-5 w-5" /> Finalizar yo
              </button>
              <button type="button" [class]="botonPeligro" (click)="pedirBorrar()">
                <app-icono nombre="borrar" class="h-5 w-5" /> Borrar entrega
              </button>
            } @else if (cerrada()) {
              <button type="button" [class]="botonPrimario" (click)="pedirReabrir()">
                <app-icono nombre="reabrir" class="h-5 w-5" /> Reabrir entrega
              </button>
            } @else {
              <p class="rounded-2xl bg-stone-200/70 p-4 text-center text-sm font-semibold dark:bg-white/10">
                El receptor la está controlando. Si no puede terminarla, la podés finalizar vos.
              </p>
              <button type="button" [class]="botonSecundario" (click)="pedirFinalizar()">
                <app-icono nombre="check" class="h-5 w-5" /> Finalizar yo
              </button>
            }
            @if (errorAccion(); as ea) {
              <p class="rounded-xl bg-primary-100 p-3 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">{{ ea.mensaje }}</p>
            }
          </section>
        } @else if (!error()) {
          <div class="space-y-3" aria-busy="true" aria-label="Cargando la entrega">
            <div class="h-32 animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
            <div class="h-56 animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
          </div>
        }
      </div>
    </app-pull-refresh>

    <app-hoja [abierta]="confirmando() === 'borrar'" titulo="¿Borrar la entrega?" (cerrar)="cancelarConfirmacion()">
      <p class="mb-5 text-stone-600 dark:text-stone-300">
        Se borra la entrega de {{ d()?.proveedor?.nombre }} con todos sus productos. No se puede deshacer.
      </p>
      <div class="space-y-3">
        <button type="button" [class]="botonPeligro" [disabled]="trabajando()" (click)="confirmarBorrar()">{{ trabajando() ? 'Borrando…' : 'Sí, borrar' }}</button>
        <button type="button" [class]="botonSecundario" [disabled]="trabajando()" (click)="cancelarConfirmacion()">Cancelar</button>
      </div>
    </app-hoja>

    <app-hoja [abierta]="confirmando() === 'finalizar'" titulo="¿Finalizar la entrega?" (cerrar)="cancelarConfirmacion()">
      <p class="mb-4 text-stone-600 dark:text-stone-300">
        Para una emergencia: la entrega de {{ d()?.proveedor?.nombre }} queda cerrada y en el historial dice que la
        finalizaste vos.
        @if (pendientes() > 0) {
          {{ pendientes() === 1 ? 'El producto sin marcar queda' : 'Los ' + pendientes() + ' productos sin marcar quedan' }} sin
          controlar.
        }
        El receptor ya no la va a poder controlar (podés reabrirla después).
      </p>
      <label for="motivo-finalizar" class="mb-1.5 block text-sm font-semibold">Motivo (opcional)</label>
      <textarea
        id="motivo-finalizar"
        rows="2"
        maxlength="500"
        placeholder="Ej.: el receptor no estaba, lo recibí yo"
        [class]="campo + ' mb-5 resize-none'"
        [value]="motivo()"
        (input)="motivo.set($any($event.target).value)"
        [disabled]="trabajando()"
      ></textarea>
      <div class="space-y-3">
        <button type="button" [class]="botonPrimario" [disabled]="trabajando()" (click)="confirmarFinalizar()">{{ trabajando() ? 'Finalizando…' : 'Sí, finalizar' }}</button>
        <button type="button" [class]="botonSecundario" [disabled]="trabajando()" (click)="cancelarConfirmacion()">Cancelar</button>
      </div>
    </app-hoja>

    <app-hoja [abierta]="confirmando() === 'reabrir'" titulo="¿Reabrir la entrega?" (cerrar)="cancelarConfirmacion()">
      <p class="mb-5 text-stone-600 dark:text-stone-300">
        Vuelve a “En recepción”: el receptor puede cambiar las marcas, cargar la factura de nuevo y cerrarla otra vez.
      </p>
      <div class="space-y-3">
        <button type="button" [class]="botonPrimario" [disabled]="trabajando()" (click)="confirmarReabrir()">{{ trabajando() ? 'Reabriendo…' : 'Sí, reabrir' }}</button>
        <button type="button" [class]="botonSecundario" [disabled]="trabajando()" (click)="cancelarConfirmacion()">Cancelar</button>
      </div>
    </app-hoja>

    <app-hoja [abierta]="editandoNota()" titulo="Anotación" (cerrar)="cerrarNota()">
      <textarea
        id="nota-detalle"
        rows="5"
        [maxLength]="maxNota"
        aria-label="Anotación"
        placeholder="Ej.: viene con 2 cajas de más, revisar vencimientos…"
        [class]="campo + ' resize-none'"
        [value]="borradorNota()"
        (input)="borradorNota.set($any($event.target).value)"
        [disabled]="guardandoNota()"
      ></textarea>
      <p class="mb-5 mt-1 text-xs text-stone-500">
        {{ cerrada() ? 'La entrega ya se cerró: queda como registro.' : 'El receptor la ve al recibir la entrega y le llega una notificación.' }}
      </p>
      @if (errorNota(); as en) {
        <p class="mb-4 rounded-xl bg-primary-100 p-3 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">{{ en.mensaje }}</p>
      }
      <div class="space-y-3">
        <button type="button" [class]="botonPrimario" [disabled]="guardandoNota()" (click)="guardarNota()">{{ guardandoNota() ? 'Guardando…' : 'Guardar' }}</button>
        @if (d()?.nota) {
          <button type="button" [class]="botonPeligro" [disabled]="guardandoNota()" (click)="borradorNota.set(''); guardarNota()">Borrar la anotación</button>
        }
      </div>
    </app-hoja>

    <app-visor-imagen [urls]="visorUrls()" [indice]="visorIndice()" [nombre]="visorNombre()" (cambio)="visorIndice.set($event)" (cerrar)="cerrarVisor()" />
  `,
})
export class EntregaDetalleComponent implements OnInit, OnDestroy {
  private readonly entregas = inject(EntregasService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  protected readonly haptica = inject(HapticaService);

  protected readonly tarjeta = CLASE_TARJETA;
  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly botonSecundario = CLASE_BOTON_SECUNDARIO;
  protected readonly botonPeligro = CLASE_BOTON_PELIGRO;
  protected readonly chipTono = CLASE_CHIP_TONO;
  protected readonly franjaMal = CLASE_FRANJA_TONO.mal;
  protected readonly textoProblemaEntrega = TEXTO_PROBLEMA_ENTREGA;

  private readonly id = this.ruta.snapshot.paramMap.get('id') ?? '';

  protected readonly d = signal<EntregaDetalle | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<ErrorApp | null>(null);
  protected readonly errorAccion = signal<ErrorApp | null>(null);

  protected readonly campo = CLASE_CAMPO;
  protected readonly maxNota = MAX_NOTA;
  protected readonly editandoNota = signal(false);
  protected readonly borradorNota = signal('');
  protected readonly guardandoNota = signal(false);
  protected readonly errorNota = signal<ErrorApp | null>(null);

  protected readonly vigente = computed(() => {
    const e = this.d();
    return e ? facturaVigente(e.facturas, e.reabierta_en) : null;
  });
  protected readonly renglones = computed(() => armarRenglones(this.d()?.items ?? [], this.vigente()?.comparacion ?? null));
  protected readonly resumen = computed(() => resumenItems(this.d()?.items ?? []));
  protected readonly extras = computed(() => this.vigente()?.comparacion?.extras ?? []);
  /** Problemas y diferencias con la factura, con lo que anotó el receptor al lado. */
  protected readonly aRevisar = computed(() => {
    const items = this.d()?.items ?? [];
    return this.renglones()
      .filter(renglonConDiferencia)
      .map((r) => {
        const i = items.find((x) => x.id === r.item_id);
        const motivo =
          r.estado === 'problema' ? TEXTO_PROBLEMA_ITEM[i?.tipo_problema ?? 'otro'] : r.resultado ? TEXTO_RESULTADO[r.resultado] : '';
        return { r, motivo, frase: fraseRenglon(r), comentario: i?.comentario ?? null, foto: i?.foto_url ?? null };
      });
  });
  protected readonly enOrden = computed(() => this.renglones().filter(renglonEnOrden));
  protected readonly sinMarcar = computed(() => this.renglones().filter((r) => r.estado === 'pendiente' && !renglonConDiferencia(r)));
  protected readonly resumenTexto = computed(() => {
    const e = this.d();
    const factura = this.vigente() ? 'con' : e && estaCerrada(e.estado) && !e.problemas.some((p) => p.tipo === 'no_vino') ? 'sin' : null;
    return resumenDetalle(this.renglones(), this.extras().length, factura);
  });
  protected readonly cerrada = computed(() => {
    const e = this.d();
    return !!e && estaCerrada(e.estado);
  });
  protected readonly fechaLegible = computed(() => {
    const e = this.d();
    return e ? fechaLarga(e.fecha) : '';
  });

  protected readonly confirmando = signal<'borrar' | 'reabrir' | 'finalizar' | null>(null);
  protected readonly motivo = signal('');
  /** Renglones que nadie marcó: si el admin finaliza, quedan sin controlar. */
  protected readonly pendientes = computed(() => (this.d()?.items ?? []).filter((i) => i.estado === 'pendiente').length);
  protected readonly trabajando = signal(false);

  protected readonly visorUrls = signal<string[]>([]);
  protected readonly visorIndice = signal<number | null>(null);
  protected readonly visorNombre = signal('foto');

  private bajaRealtime: (() => void) | null = null;
  private pedido = 0;

  ngOnInit(): void {
    void this.cargar(true);
    this.bajaRealtime = this.entregas.suscribir(() => void this.cargar(false));
  }

  ngOnDestroy(): void {
    this.bajaRealtime?.();
  }

  /** `reintento` = viene del botón Reintentar (si falla, se vuelve a mostrar el error). */
  protected async cargar(reintento: boolean): Promise<void> {
    const numero = ++this.pedido;
    this.cargando.set(true);
    try {
      const detalle = await this.entregas.detalle(this.id);
      if (numero !== this.pedido) return;
      this.d.set(detalle);
      this.error.set(null);
    } catch (e) {
      if (numero !== this.pedido) return;
      // Una recarga automática que falla no tapa lo que ya se ve.
      if (reintento || !this.d()) this.error.set(interpretarError(e));
      if (reintento) this.haptica.error();
    } finally {
      if (numero === this.pedido) this.cargando.set(false);
    }
  }

  // ---------------------------------------------------------------- Formato para la plantilla

  protected num(n: number): string {
    return formatearCantidad(n);
  }
  protected cantidadUnidad(n: number, u: Parameters<typeof cantidadConUnidad>[1]): string {
    return cantidadConUnidad(n, u);
  }
  protected cuit(c: string): string {
    return formatearCuit(c);
  }
  protected fechaCorta(f: string): string {
    return formatearFechaCorta(f);
  }
  protected fechaHora(f: string): string {
    return formatearFechaHora(f);
  }
  protected importe(n: number): string {
    return formatearImporte(n);
  }
  protected comprobante(qr: Parameters<typeof describirComprobante>[0]) {
    return describirComprobante(qr);
  }
  protected frase(r: RenglonDetalle): string {
    return fraseRenglon(r);
  }

  /** "Ana · 22/10 14:35" del renglón (quién lo marcó y cuándo), o vacío si todavía no se marcó. */
  protected marca(itemId: string): string {
    const i = this.d()?.items.find((x) => x.id === itemId);
    if (!i || i.estado === 'pendiente' || !i.marcado_en) return '';
    return `${i.estado === 'ok' ? 'Llegó bien' : 'Problema'} · ${i.marcado_por ?? 'Alguien'} · ${formatearFechaHora(i.marcado_en)}`;
  }

  protected esVigente(f: FacturaDetalle): boolean {
    return this.vigente()?.id === f.id;
  }

  /** Avisos de lectura de una factura: sin lectura, no parece factura, CUIT, diferencias. */
  protected avisosFactura(f: FacturaDetalle): { texto: string; mal: boolean }[] {
    const lista: { texto: string; mal: boolean }[] = [];
    if (f.estado_lectura === 'sin_lectura') lista.push({ texto: 'Factura sin lectura', mal: true });
    const c = f.comparacion;
    if (c) {
      if (!c.es_factura) lista.push({ texto: 'No parece una factura', mal: true });
      if (c.cuit_coincide === true) lista.push({ texto: 'CUIT coincide', mal: false });
      else if (c.cuit_coincide === false) lista.push({ texto: 'CUIT distinto al del proveedor', mal: true });
      else lista.push({ texto: 'CUIT sin verificar', mal: false });
      const n = c.diferencias;
      if (typeof n === 'number') {
        lista.push({ texto: n === 0 ? 'Sin diferencias' : n === 1 ? '1 diferencia' : `${n} diferencias`, mal: n > 0 });
      }
    }
    return lista;
  }

  // ---------------------------------------------------------------- Fotos

  /** `que` dice qué es ("factura", el producto) para el nombre del archivo al descargarla. */
  protected verFotos(urls: string[], indice = 0, que = 'foto'): void {
    this.haptica.toque();
    const e = this.d();
    this.visorNombre.set(e ? `${e.proveedor.nombre} ${e.fecha} ${que}` : que);
    this.visorUrls.set(urls);
    this.visorIndice.set(indice);
  }

  protected cerrarVisor(): void {
    this.visorIndice.set(null);
  }

  // ---------------------------------------------------------------- Anotación

  protected abrirNota(): void {
    this.haptica.toque();
    this.borradorNota.set(this.d()?.nota ?? '');
    this.errorNota.set(null);
    this.editandoNota.set(true);
  }

  protected cerrarNota(): void {
    if (!this.guardandoNota()) this.editandoNota.set(false);
  }

  protected async guardarNota(): Promise<void> {
    this.guardandoNota.set(true);
    try {
      const nota = await this.entregas.anotar(this.id, this.borradorNota());
      this.d.update((e) => (e ? { ...e, nota } : e));
      this.haptica.exito();
      this.editandoNota.set(false);
    } catch (e) {
      this.errorNota.set(interpretarError(e));
      this.haptica.error();
    } finally {
      this.guardandoNota.set(false);
    }
  }

  // ---------------------------------------------------------------- Acciones

  protected pedirBorrar(): void {
    this.haptica.alerta();
    this.errorAccion.set(null);
    this.confirmando.set('borrar');
  }

  protected pedirReabrir(): void {
    this.haptica.alerta();
    this.errorAccion.set(null);
    this.confirmando.set('reabrir');
  }

  protected pedirFinalizar(): void {
    this.haptica.alerta();
    this.errorAccion.set(null);
    this.motivo.set('');
    this.confirmando.set('finalizar');
  }

  protected async confirmarFinalizar(): Promise<void> {
    this.trabajando.set(true);
    try {
      await this.entregas.finalizar(this.id, this.motivo());
      this.haptica.exito();
      this.confirmando.set(null);
      await this.cargar(false);
    } catch (e) {
      this.confirmando.set(null);
      this.errorAccion.set(interpretarError(e));
      this.haptica.error();
    } finally {
      this.trabajando.set(false);
    }
  }

  protected cancelarConfirmacion(): void {
    if (!this.trabajando()) this.confirmando.set(null);
  }

  protected async confirmarBorrar(): Promise<void> {
    this.trabajando.set(true);
    try {
      await this.entregas.borrar(this.id);
      this.haptica.exito();
      this.confirmando.set(null);
      if (window.history.length > 1) this.location.back();
      else await this.router.navigate(['/admin'], { replaceUrl: true });
    } catch (e) {
      this.confirmando.set(null);
      this.errorAccion.set(interpretarError(e));
      this.haptica.error();
      void this.cargar(false);
    } finally {
      this.trabajando.set(false);
    }
  }

  protected async confirmarReabrir(): Promise<void> {
    this.trabajando.set(true);
    try {
      await this.entregas.reabrir(this.id);
      this.haptica.exito();
      this.confirmando.set(null);
      await this.cargar(false);
    } catch (e) {
      this.confirmando.set(null);
      this.errorAccion.set(interpretarError(e));
      this.haptica.error();
    } finally {
      this.trabajando.set(false);
    }
  }
}
