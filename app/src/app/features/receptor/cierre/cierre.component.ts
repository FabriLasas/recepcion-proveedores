import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { AtrasService } from '../../../core/atras.service';
import { resumenOptimista } from '../../../core/cache.logica';
import { CacheService } from '../../../core/cache.service';
import { CatalogoService } from '../../../core/catalogo.service';
import type { Cambio, CambioNuevo } from '../../../core/cola.logica';
import { ColaService, nuevoId } from '../../../core/cola.service';
import type { EntregaDetalle, Producto } from '../../../core/dominio';
import { EntregasService } from '../../../core/entregas.service';
import { TEXTO_RESULTADO, estaCerrada, hoyISO } from '../../../core/entregas.logica';
import { ErrorApp, interpretarError } from '../../../core/errores';
import {
  type Advertencia,
  type ComparacionCierre,
  type EstadoConfirmacion,
  advertencias,
  aliasAlCerrar,
  cambiosCierre,
  cambiosSinLectura,
  comparacionDe,
  comprobanteValido,
  emparejadoDe,
  iniciar,
  puedeContinuar,
} from '../../../core/factura/confirmacion';
import { cuitCoincide } from '../../../core/factura/emparejar';
import { FacturaService } from '../../../core/factura/factura.service';
import { propuestasVacias } from '../../../core/factura/lector-factura';
import type { Alias, ComparacionRenglon, DatosQr, Extra, Fila, ItemEntrega } from '../../../core/factura/tipos';
import { cantidadConUnidad, formatearCantidad, nombreUnidad } from '../../../core/formato';
import { HapticaService } from '../../../core/haptica.service';
import { SesionService } from '../../../core/sesion.service';
import { CabeceraComponent } from '../../../shared/cabecera/cabecera.component';
import { CLASE_BOTON_PELIGRO, CLASE_BOTON_PELIGRO_LLENO, CLASE_BOTON_PRIMARIO, CLASE_BOTON_SECUNDARIO, CLASE_CAMPO, CLASE_TARJETA } from '../../../shared/estilos';
import { FotoService } from '../../../shared/foto.service';
import { HojaComponent } from '../../../shared/hoja/hoja.component';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { VerAlEnfocarDirective } from '../../../shared/ver-al-enfocar.directive';
import { VisorImagenComponent } from '../../../shared/visor-imagen/visor-imagen.component';
import { ConfirmarFacturaComponent } from '../confirmar-factura/confirmar-factura.component';

type Paso = 'cargando' | 'no_se_puede' | 'escanear' | 'leyendo' | 'confirmar' | 'comparar';

interface Lectura {
  qr: DatosQr | null;
  texto: string;
  filas: Fila[];
  /** No se leyó ningún texto (foto ilegible, OCR que falló o vista web sin OCR). */
  sinTexto: boolean;
}

/**
 * Cierre de la entrega (segundo chequeo del doble chequeo): escanear la factura, leerla
 * en el teléfono, advertir si no parece factura / es de otro CUIT / ya se usó, confirmar producto por producto
 * (con la carga a mano de lo que falte), comparar pedido · tildado · factura y cerrar. Todo va a la cola
 * offline (`factura` y después `cerrar`): funciona sin señal.
 */
@Component({
  selector: 'app-cierre',
  standalone: true,
  imports: [RouterLink, CabeceraComponent, HojaComponent, IconoComponent, VerAlEnfocarDirective, VisorImagenComponent, ConfirmarFacturaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mx-auto min-h-[100dvh] max-w-md px-5 pt-3" [class]="paso() === 'comparar' ? 'pb-12' : 'pb-8'" appVerAlEnfocar>
      <app-cabecera [titulo]="titulo()" [alternativa]="'/receptor/entrega/' + id" [interceptar]="conLectura()" (volverPedido)="atras()" />

      @if (errorAccion(); as e) {
        <div class="entrar mb-5 flex items-start justify-between gap-3 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
          <span>{{ e }}</span>
          <button type="button" class="tocable shrink-0 rounded-full bg-white/60 px-3 py-1.5 font-bold dark:bg-white/10" (click)="errorAccion.set(null)">Entendido</button>
        </div>
      }

      @switch (paso()) {
        @case ('cargando') {
          <div class="space-y-3" aria-busy="true" aria-label="Cargando la entrega">
            <div class="h-40 animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
            <div class="h-14 animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
          </div>
        }

        @case ('no_se_puede') {
          <div [class]="tarjeta + ' entrar p-6 text-center'">
            <p class="font-display text-lg font-extrabold">{{ motivo().titulo }}</p>
            <p class="mt-1 text-stone-500">{{ motivo().texto }}</p>
          </div>
          @if (motivo().reintentar) {
            <button type="button" [class]="botonPrimario + ' mt-6'" (click)="reintentarCarga()">Reintentar</button>
          }
          <a [routerLink]="motivo().volverA" [class]="botonSecundario + ' mt-3'" (click)="haptica.toque()">{{ motivo().volverTexto }}</a>
        }

        @case ('escanear') {
          <section [class]="tarjeta + ' entrar p-6 text-center'">
            <span class="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-marca-100 text-marca-700 dark:bg-marca-500/15 dark:text-marca-300">
              <app-icono nombre="factura" class="h-8 w-8" />
            </span>
            <p class="mt-4 font-display text-lg font-extrabold">Escaneá la factura</p>
            <p class="mt-1 text-sm text-stone-500">Apoyala sobre algo liso y con buena luz. Si tiene varias hojas, sacalas todas (hasta 5).</p>
          </section>
          @if (errorEscaner(); as e) {
            <p class="entrar mt-4 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">{{ e }}</p>
          }
          <button type="button" [class]="botonPrimario + ' mt-6'" [disabled]="escaneando()" (click)="escanear()">
            <app-icono nombre="camara" class="h-5 w-5" /> {{ escaneando() ? 'Abriendo el escáner…' : 'Escanear factura' }}
          </button>
          <button type="button" class="tocable mx-auto mt-6 flex min-h-11 items-center rounded-full px-3 text-sm font-bold text-primary-600 dark:text-primary-300" (click)="abrirSinLectura()">
            No tengo factura o no se puede escanear: cerrar sin lectura
          </button>
        }

        @case ('leyendo') {
          <div [class]="tarjeta + ' entrar p-8 text-center'" role="status" aria-live="polite">
            <span class="mx-auto block h-10 w-10 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" aria-hidden="true"></span>
            <p class="mt-4 font-bold">Leyendo la factura…</p>
            <p class="mt-1 text-sm text-stone-500">Se lee en el teléfono, no hace falta señal.</p>
          </div>
        }

        @case ('confirmar') {
          @if (lectura(); as l) {
            <!-- Páginas -->
            <section class="entrar mb-5">
              <div class="flex gap-2 overflow-x-auto pb-1">
                @for (v of vistas(); track $index; let i = $index) {
                  <button type="button" class="tocable h-20 w-16 shrink-0 overflow-hidden rounded-xl bg-stone-200 shadow-sm dark:bg-white/10" [attr.aria-label]="'Ver la página ' + (i + 1)" (click)="verPagina(i)">
                    @if (v) {
                      <img [src]="v" alt="" class="h-full w-full object-cover" />
                    }
                  </button>
                }
                <button type="button" class="tocable flex h-20 w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-stone-300 text-xs font-bold text-stone-500 dark:border-stone-500/50" [disabled]="escaneando()" (click)="agregarFactura()">
                  <app-icono nombre="mas" class="h-5 w-5" /> Otra
                </button>
              </div>
              <div class="mt-1 flex flex-wrap gap-x-4 px-1 text-sm font-bold text-marca-700 dark:text-marca-300">
                <button type="button" class="tocable min-h-11" [disabled]="escaneando()" (click)="agregarFactura()">Agregar otra factura</button>
                <button type="button" class="tocable min-h-11" [disabled]="escaneando()" (click)="reescanear()">Reescanear</button>
              </div>
            </section>

            @if (l.sinTexto) {
              <section class="entrar mb-5 rounded-2xl bg-amber-100 p-4 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200" role="status">
                <p class="font-bold">No se pudo leer el texto de la factura</p>
                <p class="mt-1 text-sm">
                  {{ nativo ? 'Podés reescanearla, confirmar a mano cada producto mirando el papel, o cerrar sin lectura.' : 'En esta vista no hay lectura automática: confirmá a mano cada producto mirando el papel, o cerrá sin lectura.' }}
                </p>
                <div class="mt-3 flex flex-wrap gap-2">
                  <button type="button" class="tocable rounded-full bg-white/70 px-4 py-2 text-sm font-bold dark:bg-white/10" [disabled]="escaneando()" (click)="reescanear()">Reescanear</button>
                  <button type="button" class="tocable rounded-full bg-white/70 px-4 py-2 text-sm font-bold dark:bg-white/10" (click)="abrirSinLectura()">Cerrar sin lectura</button>
                </div>
              </section>
            }
            @if (aceptadasVista().length > 0) {
              <ul class="entrar mb-5 space-y-1">
                @for (a of aceptadasVista(); track a.tipo) {
                  <li class="flex items-center gap-2 px-1 text-sm font-semibold text-primary-700 dark:text-primary-300">
                    <app-icono nombre="alerta" class="h-4 w-4" /> {{ a.titulo }}
                  </li>
                }
              </ul>
            }

            @if (conf(); as e) {
              <app-confirmar-factura
                [estado]="e"
                [catalogo]="catalogoParaExtras()"
                [cargandoCatalogo]="cargandoCatalogo()"
                (cambio)="conf.set($event)"
                (aliasNuevo)="sumarAlias($event)"
                (continuar)="continuar()"
                (sinLectura)="abrirSinLectura()"
              />
            }
          }
        }

        @case ('comparar') {
          @if (comparacion(); as c) {
            <section [class]="tarjeta + ' entrar'" aria-live="polite">
              @if (seCierraOk()) {
                <p class="flex items-center gap-2 font-display text-lg font-extrabold text-sage-700 dark:text-emerald-300"><app-icono nombre="check" class="h-6 w-6" /> Todo coincide</p>
                <p class="mt-1 text-sm text-stone-500">La entrega se cierra en orden.</p>
              } @else {
                <p class="flex items-center gap-2 font-display text-lg font-extrabold text-primary-700 dark:text-primary-300"><app-icono nombre="alerta" class="h-6 w-6" /> {{ textoDiferencias(c) }}</p>
                <p class="mt-1 text-sm text-stone-500">La entrega se cierra con diferencias y le llega el aviso al administrador.</p>
              }
            </section>

            @if (avisosComparacion().length > 0) {
              <ul class="entrar mt-4 space-y-2">
                @for (a of avisosComparacion(); track a) {
                  <li class="flex items-start gap-2 rounded-xl bg-primary-100/70 px-3 py-2 text-sm font-semibold text-primary-800 dark:bg-primary-500/15 dark:text-primary-200">
                    <app-icono nombre="alerta" class="mt-0.5 h-4 w-4" /> {{ a }}
                  </li>
                }
              </ul>
            }

            <section class="entrar mt-6" style="animation-delay: 40ms">
              <div class="mb-2 grid grid-cols-[1fr_repeat(3,3.6rem)] gap-1 px-3 text-[11px] font-extrabold uppercase tracking-wide text-stone-500">
                <span>Producto</span><span class="text-right">Pedido</span><span class="text-right">Tildado</span><span class="text-right">Factura</span>
              </div>
              <ul class="space-y-2">
                @for (r of c.renglones; track r.item_id) {
                  <li class="rounded-2xl px-3 py-3 shadow-sm" [class]="r.resultado === 'coincide' ? 'bg-white dark:bg-white/5' : 'bg-primary-100/70 ring-1 ring-primary-500/40 dark:bg-primary-500/15'">
                    <div class="grid grid-cols-[1fr_repeat(3,3.6rem)] items-baseline gap-1">
                      <span class="min-w-0 font-bold leading-tight">
                        {{ r.nombre }}
                        @if (r.origen === 'manual') {
                          <app-icono nombre="mano" class="ml-1 inline-block h-3.5 w-3.5 align-[-2px] text-stone-500" /><span class="sr-only">(confirmado a mano)</span>
                        }
                      </span>
                      <span class="text-right tabular-nums">{{ numero(r.pedida) }}</span>
                      <span class="text-right tabular-nums">{{ numero(r.recibida) }}</span>
                      <span class="text-right font-bold tabular-nums" [class]="r.resultado === 'coincide' ? '' : 'text-primary-700 dark:text-primary-300'">{{ r.facturada === null ? '—' : numero(r.facturada) }}</span>
                    </div>
                    <p class="mt-0.5 text-xs" [class]="r.resultado === 'coincide' ? 'text-stone-500' : 'font-bold text-primary-700 dark:text-primary-300'">
                      {{ unidadDe(r) }} · {{ textoResultado[r.resultado] }}
                    </p>
                  </li>
                }
              </ul>
            </section>

            @if (c.extras.length > 0) {
              <section class="entrar mt-6" style="animation-delay: 80ms">
                <h2 class="mb-2 px-1 text-base font-bold text-stone-500">Facturado y no pedido</h2>
                <ul class="space-y-2">
                  @for (x of c.extras; track $index) {
                    <li class="flex items-center gap-3 rounded-2xl bg-primary-100/70 px-3 py-3 ring-1 ring-primary-500/40 dark:bg-primary-500/15">
                      <app-icono nombre="mano" class="h-5 w-5 shrink-0 text-stone-500" /><span class="sr-only">Cargado a mano:</span>
                      <span class="min-w-0 flex-1 font-bold">{{ x.nombre }}</span>
                      <span class="shrink-0 font-bold tabular-nums text-primary-700 dark:text-primary-300">{{ extraCantidad(x) }}</span>
                    </li>
                  }
                </ul>
              </section>
            }

            @if (hayManuales()) {
              <p class="mt-3 flex items-center gap-1.5 px-1 text-xs text-stone-500"><app-icono nombre="mano" class="h-3.5 w-3.5" /> Confirmado o cargado a mano.</p>
            }

            <div class="entrar mt-7" style="animation-delay: 120ms">
              <label class="mb-2 block text-base font-bold text-stone-500" for="comentario-cierre">
                Comentario <span class="font-semibold normal-case tracking-normal">(opcional)</span>
              </label>
              <textarea id="comentario-cierre" rows="3" [class]="campo" placeholder="Algo que tenga que saber el administrador" [value]="comentario()" (input)="comentario.set($any($event.target).value)"></textarea>
            </div>

            <div class="mt-6 space-y-3">
              <button type="button" [class]="botonPrimario" [disabled]="enviando()" (click)="confirmarCierre()">
                <app-icono nombre="check" class="h-5 w-5" /> {{ enviando() ? 'Cerrando…' : 'Confirmar cierre' }}
              </button>
              <button type="button" [class]="botonSecundario" (click)="volverAConfirmar()">Volver a la factura</button>
            </div>
          }
        }
      }
    </div>

    <!-- Advertencias antes de comparar -->
    <app-hoja [abierta]="hojaAdvertencias()" titulo="Revisá la factura" (cerrar)="hojaAdvertencias.set(false)">
      <ul class="mb-5 space-y-3">
        @for (a of pendientes(); track a.tipo) {
          <li class="rounded-2xl bg-primary-100/70 p-4 dark:bg-primary-500/15">
            <p class="flex items-center gap-2 font-bold text-primary-800 dark:text-primary-200"><app-icono nombre="alerta" class="h-5 w-5" /> {{ a.titulo }}</p>
            <p class="mt-1 text-sm">{{ a.texto }}</p>
          </li>
        }
      </ul>
      <p class="mb-4 text-sm text-stone-500">
        {{ cuentaComoDiferencia() ? 'Si la usás igual, cuenta como diferencia y lo ve el administrador.' : 'Si la usás igual, se guarda igual y lo ve el administrador.' }}
      </p>
      <div class="space-y-3">
        <button type="button" [class]="botonPrimario" [disabled]="escaneando()" (click)="reescanearDesdeAdvertencia()"><app-icono nombre="camara" class="h-5 w-5" /> Reescanear</button>
        <button type="button" [class]="botonSecundario" (click)="usarIgual()">Usar igual</button>
      </div>
    </app-hoja>

    <!-- Cerrar sin lectura -->
    <app-hoja [abierta]="hojaSinLectura()" titulo="Cerrar sin lectura" (cerrar)="hojaSinLectura.set(false)">
      <p class="mb-4">La entrega se cierra <b>con diferencias</b> y al administrador le llega el aviso de que la factura no se leyó.</p>
      @if (paginas().length > 0) {
        <p class="mb-4 text-sm text-stone-500">Las páginas escaneadas se guardan igual para que las vea.</p>
      }
      <label class="mb-2 block text-base font-bold text-stone-500" for="comentario-sin-lectura">
        Comentario <span class="font-semibold normal-case tracking-normal">(opcional)</span>
      </label>
      <textarea id="comentario-sin-lectura" rows="2" [class]="campo + ' mb-5'" placeholder="Por qué no se pudo leer" [value]="comentario()" (input)="comentario.set($any($event.target).value)"></textarea>
      <div class="space-y-3">
        <button type="button" [class]="botonPeligroLleno" [disabled]="enviando()" (click)="cerrarSinLectura()">Cerrar sin lectura</button>
        <button type="button" [class]="botonSecundario" (click)="hojaSinLectura.set(false)">Volver</button>
      </div>
    </app-hoja>

    <!-- Salir sin cerrar -->
    <app-hoja [abierta]="hojaSalir()" titulo="¿Salir sin cerrar?" (cerrar)="hojaSalir.set(false)">
      <p class="mb-5">Lo que leíste y cargaste de esta factura se pierde. La entrega sigue abierta y la podés cerrar después.</p>
      <div class="space-y-3">
        <button type="button" [class]="botonPrimario" (click)="hojaSalir.set(false)">Seguir con la factura</button>
        <button type="button" [class]="botonPeligro" (click)="salir()">Salir</button>
      </div>
    </app-hoja>

    <app-visor-imagen [urls]="vistasListas()" [indice]="visor()" [descargable]="false" (cambio)="visor.set($event)" (cerrar)="visor.set(null)" />
  `,
})
export class CierreComponent {
  private readonly entregas = inject(EntregasService);
  private readonly cache = inject(CacheService);
  private readonly cola = inject(ColaService);
  private readonly catalogoService = inject(CatalogoService);
  private readonly factura = inject(FacturaService);
  private readonly fotos = inject(FotoService);
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly atrasService = inject(AtrasService);
  protected readonly haptica = inject(HapticaService);

  protected readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  protected readonly nativo = Capacitor.isNativePlatform();

  protected readonly tarjeta = CLASE_TARJETA;
  protected readonly campo = CLASE_CAMPO;
  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly botonSecundario = CLASE_BOTON_SECUNDARIO;
  protected readonly botonPeligro = CLASE_BOTON_PELIGRO;
  protected readonly botonPeligroLleno = CLASE_BOTON_PELIGRO_LLENO;
  protected readonly textoResultado = TEXTO_RESULTADO;

  protected readonly d = signal<EntregaDetalle | null>(this.cache.leerDetalle(this.id));
  protected readonly paso = signal<Paso>('cargando');
  private readonly errorCarga = signal<ErrorApp | null>(null);
  protected readonly errorAccion = signal<string | null>(null);

  protected readonly escaneando = signal(false);
  protected readonly errorEscaner = signal<string | null>(null);
  protected readonly paginas = signal<string[]>([]);
  protected readonly vistas = signal<(string | null)[]>([]);
  protected readonly vistasListas = computed(() => this.vistas().filter((v): v is string => !!v));
  protected readonly visor = signal<number | null>(null);

  protected readonly lectura = signal<Lectura | null>(null);
  /** Los renglones contra los que se leyó (fijos durante el cierre). */
  private readonly itemsLeidos = signal<ItemEntrega[]>([]);
  protected readonly conf = signal<EstadoConfirmacion | null>(null);
  private readonly yaUsada = signal<string | null>(null);
  private readonly aceptadas = signal<Advertencia['tipo'][]>([]);
  protected readonly hojaAdvertencias = signal(false);
  protected readonly hojaSinLectura = signal(false);
  protected readonly hojaSalir = signal(false);
  protected readonly comparacion = signal<ComparacionCierre | null>(null);
  protected readonly comentario = signal('');
  /** Ya se tocó "Confirmar cierre" / "Cerrar sin lectura": un segundo toque no encola otra factura. */
  protected readonly enviando = signal(false);

  private readonly alias = signal<Alias[]>([]);
  private aliasListos: Promise<void> | null = null;
  private readonly catalogo = signal<Producto[] | null>([]);
  protected readonly cargandoCatalogo = signal(true);

  /** Ya entró a la cola: las páginas no se borran al salir. */
  private enCola = false;
  private vivo = true;
  private readonly vecesAtras = signal(0);
  private numeroLectura = 0;

  // ---------------------------------------------------------------- Derivados

  protected readonly titulo = computed(() => {
    if (this.paso() === 'comparar') return 'Comparación';
    const d = this.d();
    const papel = d?.proveedor.llega_con_remito ? 'Remito' : 'Factura';
    return d?.proveedor.nombre ? `${papel} · ${d.proveedor.nombre}` : papel;
  });
  /** Ya hay algo leído o cargado que se perdería al salir. */
  protected readonly conLectura = computed(() => this.paso() === 'confirmar' || this.paso() === 'comparar');

  private readonly itemsActuales = computed<ItemEntrega[]>(() => {
    const d = this.d();
    if (!d) return [];
    return this.cola.estadoLocal(this.id, { items: d.items }).items.map((i) => ({
      id: i.id,
      producto_id: i.producto_id,
      nombre: i.nombre,
      unidad: i.unidad,
      cantidad_pedida: i.cantidad_pedida,
      estado: i.estado,
      cantidad_recibida: i.cantidad_recibida,
    }));
  });

  private readonly esFacturaLeida = computed(() => {
    const l = this.lectura();
    if (!l) return true;
    return comprobanteValido(l.texto, l.qr, l.sinTexto, this.d()?.proveedor.llega_con_remito ?? false);
  });
  private readonly cuit = computed(() => {
    const l = this.lectura();
    return l ? cuitCoincide(this.d()?.proveedor.cuit ?? null, l.qr, l.texto) : null;
  });
  private readonly todas = computed(() => advertencias(this.esFacturaLeida(), this.cuit(), this.yaUsada()));
  protected readonly pendientes = computed(() => this.todas().filter((a) => !this.aceptadas().includes(a.tipo)));
  protected readonly aceptadasVista = computed(() => this.todas().filter((a) => this.aceptadas().includes(a.tipo)));
  /** "No parece una factura" y "CUIT distinto" cuentan como diferencia; la factura repetida solo queda a la vista. */
  protected readonly cuentaComoDiferencia = computed(() => this.pendientes().some((a) => a.tipo !== 'ya_usada'));

  protected readonly catalogoParaExtras = computed(() => {
    const lista = this.catalogo();
    if (lista === null) return null;
    const enPedido = new Set(this.itemsLeidos().map((i) => i.producto_id));
    const agregados = new Set((this.conf()?.extras ?? []).map((x) => x.producto_id).filter(Boolean));
    return lista.filter((p) => p.activo && !enPedido.has(p.id) && !agregados.has(p.id));
  });

  protected readonly motivo = computed(() => {
    const d = this.d();
    if (!d) {
      return {
        titulo: 'No se pudo cargar la entrega',
        texto: this.errorCarga()?.mensaje ?? 'Probá de nuevo.',
        reintentar: true,
        volverA: '/receptor',
        volverTexto: 'Volver a Hoy',
      };
    }
    if (this.cerrada()) {
      return { titulo: 'Esta entrega ya está cerrada', texto: 'No hace falta escanear la factura otra vez.', reintentar: false, volverA: '/receptor', volverTexto: 'Volver a Hoy' };
    }
    return {
      titulo: 'Faltan productos por marcar',
      texto: 'Marcá todos los productos de la entrega antes de escanear la factura.',
      reintentar: false,
      volverA: `/receptor/entrega/${this.id}`,
      volverTexto: 'Volver a la entrega',
    };
  });

  private readonly cerrada = computed(() => {
    const d = this.d();
    return !!d && (estaCerrada(d.estado) || this.cola.estadoLocal(this.id, { items: d.items }).cierreSinSubir);
  });

  /** Con qué estado va a quedar la entrega si se confirma (el mismo criterio que la base). */
  protected readonly seCierraOk = computed(() => {
    const c = this.comparacion();
    const d = this.d();
    if (!c || !d) return false;
    const usuario = this.sesion.usuario()?.id ?? '';
    const simulados = this.armarCierre(c, { factura: 'simulado-f', cierre: 'simulado-c' }).map((x) => ({ ...x, usuario_id: usuario }) as Cambio);
    const items = this.itemsLeidos();
    const base = {
      id: this.id,
      fecha: d.fecha,
      estado: d.estado,
      proveedor_id: d.proveedor.id,
      proveedor_nombre: d.proveedor.nombre,
      marcados: items.filter((i) => i.estado !== 'pendiente').length,
      total: items.length,
      conProblema: items.filter((i) => i.estado === 'problema').length,
      atrasada: d.atrasada,
    };
    return resumenOptimista(base, d, [...this.cola.cambios(), ...simulados], usuario || undefined, hoyISO()).estado === 'cerrada_ok';
  });
  protected readonly avisosComparacion = computed(() => {
    const c = this.comparacion();
    const r: string[] = [];
    if (!c) return r;
    if (!c.es_factura) r.push('No parece una factura.');
    if (c.cuit_coincide === false) r.push('El CUIT de la factura no es el de este proveedor.');
    const ya = this.todas().find((a) => a.tipo === 'ya_usada');
    if (ya) r.push(`${ya.titulo}.`);
    const items = this.itemsLeidos();
    if (items.some((i) => i.estado === 'problema')) r.push('Hubo productos con problemas en la recepción.');
    if ((this.d()?.problemas.length ?? 0) > 0 || this.cola.cambios().some((x) => x.tipo === 'problema' && x.entrega_id === this.id)) {
      r.push('Hay problemas generales anotados en la entrega.');
    }
    return r;
  });
  protected readonly hayManuales = computed(() => {
    const c = this.comparacion();
    return !!c && (c.renglones.some((r) => r.origen === 'manual') || c.extras.length > 0);
  });

  constructor() {
    void this.cargar();

    // Atrás de Android: de la comparación vuelve a la factura; de la factura, pregunta antes de perderla.
    // Las hojas que se abren después quedan arriba en la pila y se cierran primero.
    // Cada vez que se usa, el registro se consume: `vecesAtras` hace que se vuelva a registrar. Si una hoja de
    // esta pantalla quedó abierta, atrás la cierra primero.
    effect((alLimpiar) => {
      const p = this.paso();
      this.vecesAtras();
      if (p !== 'confirmar' && p !== 'comparar') return;
      alLimpiar(
        this.atrasService.alAtras(() =>
          untracked(() => {
            this.vecesAtras.update((n) => n + 1);
            if (this.hojaSalir()) this.hojaSalir.set(false);
            else if (this.hojaAdvertencias()) this.hojaAdvertencias.set(false);
            else if (this.hojaSinLectura()) this.hojaSinLectura.set(false);
            else if (this.visor() !== null) this.visor.set(null);
            else this.atras();
          })
        )
      );
    });

    // La factura repetida llega después de la lectura (consulta con red): si aparece, se avisa.
    effect(() => {
      const ya = this.yaUsada();
      untracked(() => {
        if (ya && this.paso() === 'confirmar' && !this.aceptadas().includes('ya_usada')) {
          this.haptica.alerta();
          this.hojaAdvertencias.set(true);
        }
      });
    });

    inject(DestroyRef).onDestroy(() => {
      this.vivo = false;
      this.soltarVistas(this.vistas());
      if (!this.enCola) void this.factura.descartar(this.paginas());
    });
  }

  // ---------------------------------------------------------------- Carga

  private async cargar(): Promise<void> {
    if (this.d()) this.empezar();
    try {
      const fresco = await this.entregas.detalle(this.id);
      if (!this.vivo) return;
      this.d.set(fresco);
      this.cache.guardarDetalle(fresco);
      this.errorCarga.set(null);
      if (this.paso() === 'cargando' || this.paso() === 'no_se_puede') this.empezar();
    } catch (e) {
      if (!this.vivo) return;
      this.errorCarga.set(interpretarError(e));
      if (!this.d()) this.paso.set('no_se_puede'); // sin señal y sin nada guardado
    }
  }

  protected reintentarCarga(): void {
    this.haptica.toque();
    this.paso.set('cargando');
    void this.cargar();
  }

  /** Con la entrega a mano: ¿se puede cerrar? Si sí, se piden alias y catálogo y (en el teléfono) se abre el escáner. */
  private empezar(): void {
    const items = this.itemsActuales();
    if (this.cerrada() || items.some((i) => i.estado === 'pendiente')) {
      this.paso.set('no_se_puede');
      return;
    }
    if (this.paso() !== 'cargando' && this.paso() !== 'no_se_puede') return;
    this.paso.set('escanear');
    const proveedor = this.d()!.proveedor.id;
    if (!this.aliasListos) {
      this.aliasListos = this.catalogoService.aliasParaLeer(proveedor).then((a) => {
        if (this.vivo) this.alias.update((propios) => [...a, ...propios]);
      });
      void this.catalogoService.productosParaCierre(proveedor).then((p) => {
        if (!this.vivo) return;
        this.catalogo.set(p);
        this.cargandoCatalogo.set(false);
      });
    }
    if (this.nativo) void this.escanear();
  }

  // ---------------------------------------------------------------- Escaneo y lectura

  /** Primera vez (o desde el botón): escanea y lee. Si cancela, se queda en "Escaneá la factura". */
  protected async escanear(): Promise<void> {
    const nuevas = await this.tomarPaginas();
    if (!nuevas.length) return;
    await this.reemplazarPaginas(nuevas);
    await this.leer([]);
  }

  /** Reescanear: las páginas nuevas reemplazan a las anteriores (lo agregado a mano se conserva). */
  protected async reescanear(): Promise<void> {
    const nuevas = await this.tomarPaginas();
    if (!nuevas.length) return;
    const extras = this.conf()?.extras ?? [];
    await this.reemplazarPaginas(nuevas);
    await this.leer(extras);
  }

  protected reescanearDesdeAdvertencia(): void {
    this.hojaAdvertencias.set(false);
    void this.reescanear();
  }

  /** "Agregar otra factura": suma páginas y vuelve a leer todo junto. */
  protected async agregarFactura(): Promise<void> {
    const nuevas = await this.tomarPaginas();
    if (!nuevas.length) return;
    const extras = this.conf()?.extras ?? [];
    this.paginas.update((p) => [...p, ...nuevas]);
    void this.cargarVistas(nuevas, true);
    await this.leer(extras);
  }

  private async tomarPaginas(): Promise<string[]> {
    if (this.escaneando()) return [];
    this.haptica.toque();
    this.escaneando.set(true);
    this.errorEscaner.set(null);
    this.errorAccion.set(null);
    try {
      return await this.factura.escanear();
    } catch (e) {
      const m = interpretarError(e).mensaje;
      if (this.paso() === 'escanear') this.errorEscaner.set(m);
      else this.errorAccion.set(m);
      this.haptica.error();
      return [];
    } finally {
      this.escaneando.set(false);
    }
  }

  private async reemplazarPaginas(nuevas: string[]): Promise<void> {
    const viejas = this.paginas();
    this.paginas.set(nuevas);
    void this.factura.descartar(viejas);
    await this.cargarVistas(nuevas, false);
  }

  private async cargarVistas(rutas: string[], sumar: boolean): Promise<void> {
    const vistas = await Promise.all(rutas.map((r) => this.fotos.vistaDe(r).catch(() => null)));
    if (!this.vivo) return this.soltarVistas(vistas);
    if (sumar) this.vistas.update((v) => [...v, ...vistas]);
    else {
      this.soltarVistas(this.vistas());
      this.vistas.set(vistas);
    }
  }

  private soltarVistas(vistas: (string | null)[]): void {
    for (const v of vistas) if (v) URL.revokeObjectURL(v);
  }

  private async leer(extrasPrevios: Extra[]): Promise<void> {
    const n = ++this.numeroLectura;
    this.paso.set('leyendo');
    this.comparacion.set(null);
    const items = this.itemsActuales();
    await this.aliasListos?.catch(() => undefined);
    let lectura: Lectura;
    let propuestas;
    try {
      const r = await this.factura.leer(this.paginas(), items, this.alias());
      lectura = { qr: r.qr, texto: r.texto, filas: r.filas, sinTexto: r.filas.length === 0 };
      propuestas = r.propuestas;
    } catch (e) {
      // OCR que falló (`ocr_fallo`) u otro error: como si no se hubiera leído nada (queda en consola).
      console.warn('leer factura', interpretarError(e).detalle ?? e);
      lectura = { qr: null, texto: '', filas: [], sinTexto: true };
      propuestas = propuestasVacias(items);
    }
    if (!this.vivo || n !== this.numeroLectura) return;

    this.itemsLeidos.set(items);
    this.lectura.set(lectura);
    // Las elecciones a mano de la lectura anterior se conservan: sus alias se guardan al cerrar si siguen en pie.
    this.conf.set(iniciar(items, lectura.filas, propuestas, extrasPrevios, this.conf()?.elecciones ?? []));
    this.yaUsada.set(null);
    this.aceptadas.set([]);
    this.paso.set('confirmar');
    window.scrollTo({ top: 0 });

    if (this.pendientes().length > 0) {
      this.haptica.alerta();
      this.hojaAdvertencias.set(true);
    } else {
      this.haptica.exito();
    }
    if (lectura.qr) {
      void this.factura.facturaYaUsada(lectura.qr, this.id).then((fecha) => {
        if (this.vivo && n === this.numeroLectura) this.yaUsada.set(fecha);
      });
    }
  }

  protected sumarAlias(a: Alias): void {
    this.alias.update((lista) => [...lista.filter((x) => x.texto !== a.texto), a]);
  }

  protected verPagina(i: number): void {
    this.haptica.toque();
    const v = this.vistas();
    if (!v[i]) return;
    this.visor.set(v.slice(0, i).filter(Boolean).length);
  }

  // ---------------------------------------------------------------- Advertencias y comparación

  protected usarIgual(): void {
    this.haptica.toque();
    this.aceptadas.update((a) => [...new Set([...a, ...this.pendientes().map((p) => p.tipo)])]);
    this.hojaAdvertencias.set(false);
  }

  protected continuar(): void {
    const e = this.conf();
    if (!e || !puedeContinuar(e)) return;
    if (this.pendientes().length > 0) {
      this.haptica.alerta();
      this.hojaAdvertencias.set(true);
      return;
    }
    this.comparacion.set(comparacionDe(e, this.cuit(), this.esFacturaLeida()));
    this.paso.set('comparar');
    window.scrollTo({ top: 0 });
  }

  protected volverAConfirmar(): void {
    this.haptica.toque();
    this.paso.set('confirmar');
    window.scrollTo({ top: 0 });
  }

  protected textoDiferencias(c: ComparacionCierre): string {
    if (c.diferencias === 0) return 'Hay diferencias';
    return c.diferencias === 1 ? '1 diferencia' : `${c.diferencias} diferencias`;
  }

  protected numero(n: number): string {
    return formatearCantidad(n);
  }

  protected unidadDe(r: ComparacionRenglon): string {
    return nombreUnidad(r.unidad, 2);
  }

  protected extraCantidad(x: Extra): string {
    return cantidadConUnidad(x.cantidad, x.unidad);
  }

  // ---------------------------------------------------------------- Cierre

  private armarCierre(c: ComparacionCierre, ids: { factura: string; cierre: string }): CambioNuevo[] {
    const l = this.lectura();
    return cambiosCierre({
      ids,
      entregaId: this.id,
      paginas: this.paginas(),
      qr: l?.qr ?? null,
      texto: l?.texto ?? '',
      emparejado: emparejadoDe(this.conf()!),
      comparacion: c,
      comentario: this.comentario(),
      ahora: new Date().toISOString(),
    });
  }

  protected confirmarCierre(): void {
    const c = this.comparacion();
    const e = this.conf();
    if (!c || !e || this.enviando()) return;
    const cambios = this.armarCierre(c, { factura: nuevoId(), cierre: nuevoId() });
    // Los alias se guardan recién al confirmar el cierre, de las asignaciones finales (uno por
    // producto, la última elección). Antes de encolar, para que suban con esta factura aunque no haya señal.
    const proveedor = this.d()?.proveedor.id;
    if (proveedor) this.catalogoService.guardarAliasAlCerrar(proveedor, aliasAlCerrar(e));
    this.encolarYSalir(cambios);
  }

  protected abrirSinLectura(): void {
    this.haptica.toque();
    this.hojaSinLectura.set(true);
  }

  protected cerrarSinLectura(): void {
    if (this.enviando()) return;
    const l = this.lectura();
    this.hojaSinLectura.set(false);
    this.encolarYSalir(
      cambiosSinLectura({
        ids: { factura: nuevoId(), cierre: nuevoId() },
        entregaId: this.id,
        paginas: this.paginas(),
        qr: l?.qr ?? null,
        texto: l?.texto ?? '',
        comentario: this.comentario(),
        ahora: new Date().toISOString(),
      })
    );
  }

  /** `factura` y después `cerrar` a la cola (se suben en orden, con o sin señal), y a Hoy. */
  /** Devuelve si quedó en la cola. */
  private encolarYSalir(cambios: CambioNuevo[]): boolean {
    if (this.enviando()) return false;
    this.enviando.set(true);
    try {
      for (const c of cambios) this.cola.agregar(c);
    } catch (e) {
      this.enviando.set(false);
      this.errorAccion.set(interpretarError(e).mensaje);
      this.haptica.error();
      return false;
    }
    this.enCola = true;
    this.haptica.exito();
    void this.router.navigate(['/receptor'], { replaceUrl: true });
    return true;
  }

  // ---------------------------------------------------------------- Salir

  /** Botón volver de la cabecera (solo con algo leído). */
  protected atras(): void {
    if (this.paso() === 'comparar') this.volverAConfirmar();
    else this.hojaSalir.set(true);
  }

  protected salir(): void {
    this.haptica.toque();
    this.hojaSalir.set(false);
    void this.factura.descartar(this.paginas());
    this.paginas.set([]);
    if (window.history.length > 1) this.location.back();
    else void this.router.navigate(['/receptor/entrega', this.id], { replaceUrl: true });
  }
}
