import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ajustarCantidad, pasoDe, parsearCantidad } from '../../../core/catalogo.logica';
import { TEXTO_PROBLEMA_ITEM } from '../../../core/entregas.logica';
import { ErrorApp, interpretarError } from '../../../core/errores';
import { cantidadConUnidad, nombreUnidad } from '../../../core/formato';
import { HapticaService } from '../../../core/haptica.service';
import {
  type ItemVista,
  type MarcaProblema,
  TIPOS_PROBLEMA_ITEM,
  borradorInicial,
  cantidadParaCampo,
  validarProblemaItem,
} from '../../../core/recepcion.logica';
import type { TipoProblemaItem } from '../../../core/dominio';
import { CLASE_BOTON_PELIGRO, CLASE_BOTON_PRIMARIO, CLASE_BOTON_SECUNDARIO, CLASE_CAMPO, CLASE_CAMPO_ERROR } from '../../../shared/estilos';
import { FotoService } from '../../../shared/foto.service';
import { HojaComponent } from '../../../shared/hoja/hoja.component';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { RepetirApretadoDirective } from '../../../shared/repetir-apretado.directive';

/** La foto que muestra la hoja: una recién sacada, una que ya estaba en el teléfono o una ya subida. */
type FotoSeleccionada =
  | { origen: 'nueva' | 'local'; ruta: string; vista: string }
  | { origen: 'remota'; url: string; vista: string };

export interface ProblemaGuardado {
  marca: MarcaProblema;
  /** Ruta en el teléfono de la foto (va en `foto_local` del cambio), o null si no hay. */
  foto_local: string | null;
}

/**
 * Hoja de problema de un renglón: tipo, cantidad recibida (precargada con la pedida; en `faltante` queda
 * en 0), comentario (obligatorio en `otro`) y foto opcional. Valida lo mismo que la base para que la cola
 * nunca reciba un `dato_invalido`. Se abre con un renglón y se cierra con `null`.
 */
@Component({
  selector: 'app-hoja-problema',
  standalone: true,
  imports: [HojaComponent, IconoComponent, RepetirApretadoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-hoja [abierta]="item() !== null" [titulo]="titulo()" (cerrar)="pedirCierre()">
      @if (item(); as it) {
        <p class="-mt-2 mb-4 text-sm text-stone-500">Pedido: {{ pedida() }}</p>

        <fieldset class="mb-5">
          <legend class="mb-2 text-base font-bold text-stone-500">¿Qué pasó?</legend>
          <div class="space-y-2" role="radiogroup" aria-label="Qué pasó con este producto">
            @for (t of tipos; track t) {
              <button
                type="button"
                role="radio"
                [attr.aria-checked]="tipo() === t"
                class="tocable flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 py-3 text-left font-semibold"
                [class]="tipo() === t ? 'border-primary-500 bg-primary-50 text-primary-900 dark:bg-primary-500/15 dark:text-primary-100' : 'border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5'"
                (click)="elegirTipo(t)"
              >
                <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2" [class]="tipo() === t ? 'border-primary-600' : 'border-stone-400'">
                  @if (tipo() === t) {
                    <span class="h-2.5 w-2.5 rounded-full bg-primary-600"></span>
                  }
                </span>
                {{ textoTipo[t] }}
              </button>
            }
          </div>
          @if (errores().tipo; as e) {
            <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
          }
        </fieldset>

        @if (tipo() === 'faltante') {
          <p class="mb-5 rounded-xl bg-stone-200/70 px-4 py-3 text-sm dark:bg-white/5">No llegó nada: se anota 0 {{ unidad() }}.</p>
        } @else {
          <div class="mb-5">
            <label class="mb-2 block text-base font-bold text-stone-500" for="cantidad-problema">¿Cuánto llegó?</label>
            <div class="flex items-center gap-2">
              <button type="button" class="tocable flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5" aria-label="Menos" appRepetir (appRepetir)="paso(-1)">
                <app-icono nombre="menos" class="h-5 w-5" />
              </button>
              <input
                id="cantidad-problema"
                [class]="errores().cantidad ? campoError : campo"
                class="min-w-0 text-center text-lg font-bold tabular-nums"
                inputmode="decimal"
                autocomplete="off"
                enterkeyhint="done"
                [value]="cantidad()"
                (input)="cantidad.set($any($event.target).value)"
                [attr.aria-invalid]="errores().cantidad ? 'true' : null"
              />
              <button type="button" class="tocable flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white dark:border-stone-500/40 dark:bg-white/5" aria-label="Más" appRepetir (appRepetir)="paso(1)">
                <app-icono nombre="mas" class="h-5 w-5" />
              </button>
              <span class="w-14 shrink-0 text-sm text-stone-500">{{ unidad() }}</span>
            </div>
            @if (errores().cantidad; as e) {
              <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
            }
          </div>
        }

        <div class="mb-5">
          <label class="mb-2 block text-base font-bold text-stone-500" for="comentario-problema">
            Comentario <span class="font-semibold normal-case tracking-normal">{{ tipo() === 'otro' ? '(obligatorio)' : '(opcional)' }}</span>
          </label>
          <textarea
            id="comentario-problema"
            rows="2"
            [class]="errores().comentario ? campoError : campo"
            placeholder="Contá qué pasó"
            [value]="comentario()"
            (input)="comentario.set($any($event.target).value)"
            [attr.aria-invalid]="errores().comentario ? 'true' : null"
          ></textarea>
          @if (errores().comentario; as e) {
            <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
          }
        </div>

        <div class="mb-5">
          <p class="mb-2 text-base font-bold text-stone-500">Foto <span class="font-semibold normal-case tracking-normal">(opcional)</span></p>
          @if (foto(); as f) {
            <div class="flex items-center gap-3">
              <img [src]="f.vista" alt="Foto del problema" class="h-20 w-20 rounded-xl object-cover" />
              <div class="flex flex-col items-start gap-1">
                <button type="button" class="tocable rounded-full px-3 py-2 text-sm font-bold text-marca-700 dark:text-marca-300" [disabled]="ocupado()" (click)="sacarFoto()">Sacar otra</button>
                <button type="button" class="tocable rounded-full px-3 py-2 text-sm font-bold text-stone-500" [disabled]="ocupado()" (click)="quitarFoto()">Quitar foto</button>
              </div>
            </div>
          } @else {
            <button type="button" [class]="botonSecundario" [disabled]="ocupado()" (click)="sacarFoto()">
              <app-icono nombre="camara" class="h-5 w-5" /> {{ sacandoFoto() ? 'Abriendo la cámara…' : 'Sacar foto' }}
            </button>
          }
          @if (errorFoto(); as e) {
            <p class="mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300" role="alert">{{ e }}</p>
          }
        </div>

        <div class="space-y-3">
          <button type="button" [class]="botonPrimario" [disabled]="ocupado()" (click)="guardarProblema()">
            {{ guardando() ? 'Guardando…' : 'Guardar problema' }}
          </button>
          @if (it.estado === 'problema') {
            <button type="button" [class]="botonSecundario" [disabled]="ocupado()" (click)="llegoBien()">
              <app-icono nombre="check" class="h-5 w-5" /> En realidad llegó bien
            </button>
          }
          @if (it.estado !== 'pendiente') {
            <button type="button" [class]="botonPeligro" [disabled]="ocupado()" (click)="volverAPendiente()">Sacar la marca (volver a pendiente)</button>
          }
        </div>
      }
    </app-hoja>
  `,
})
export class HojaProblemaComponent {
  /** El renglón que se está marcando, o null con la hoja cerrada. */
  readonly item = input<ItemVista | null>(null);

  readonly guardar = output<ProblemaGuardado>();
  readonly llegoBienPedido = output<void>();
  readonly pendientePedido = output<void>();
  readonly cerrar = output<void>();

  private readonly haptica = inject(HapticaService);
  private readonly fotos = inject(FotoService);

  protected readonly tipos = TIPOS_PROBLEMA_ITEM;
  protected readonly textoTipo = TEXTO_PROBLEMA_ITEM;
  protected readonly campo = CLASE_CAMPO;
  protected readonly campoError = CLASE_CAMPO_ERROR;
  protected readonly botonPrimario = CLASE_BOTON_PRIMARIO;
  protected readonly botonSecundario = CLASE_BOTON_SECUNDARIO;
  protected readonly botonPeligro = CLASE_BOTON_PELIGRO;

  protected readonly tipo = signal<TipoProblemaItem | null>(null);
  protected readonly cantidad = signal('');
  protected readonly comentario = signal('');
  protected readonly foto = signal<FotoSeleccionada | null>(null);
  protected readonly intentado = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly sacandoFoto = signal(false);
  protected readonly guardando = signal(false);
  protected readonly errorFoto = signal<string | null>(null);

  private readonly idAbierto = computed(() => this.item()?.id ?? null);

  protected readonly titulo = computed(() => `Problema: ${this.item()?.nombre ?? ''}`);
  protected readonly unidad = computed(() => {
    const it = this.item();
    return it ? nombreUnidad(it.unidad, parsearCantidad(this.cantidad()) ?? 2) : '';
  });
  protected readonly pedida = computed(() => {
    const it = this.item();
    return it ? cantidadConUnidad(it.cantidad_pedida, it.unidad) : '';
  });
  /** Los errores se muestran recién después de intentar guardar. */
  protected readonly errores = computed(() =>
    this.intentado() ? validarProblemaItem({ tipo: this.tipo(), cantidad: this.cantidad(), comentario: this.comentario() }).errores : {}
  );

  /** Ruta de la foto nueva que ya se mandó a guardar con el problema (esa no se borra al cerrar). */
  private rutaUsada: string | null = null;

  constructor() {
    // Solo cuando se abre o cambia de renglón: si el renglón se actualiza por debajo (llega un cambio de la
    // base) no se pisa lo que el receptor está escribiendo.
    effect(
      () => {
        this.idAbierto();
        untracked(() => this.reiniciar(this.item()));
      },
      { allowSignalWrites: true }
    );
    inject(DestroyRef).onDestroy(() => this.soltarFoto());
  }

  protected elegirTipo(t: TipoProblemaItem): void {
    this.haptica.toque();
    this.tipo.set(t);
  }

  protected paso(dir: 1 | -1): void {
    const it = this.item();
    if (!it) return;
    const actual = parsearCantidad(this.cantidad()) ?? 0;
    this.haptica.toque();
    this.cantidad.set(cantidadParaCampo(ajustarCantidad(actual, dir, it.unidad)));
  }

  protected async sacarFoto(): Promise<void> {
    if (this.ocupado()) return;
    this.haptica.toque();
    this.errorFoto.set(null);
    this.ocupado.set(true);
    this.sacandoFoto.set(true);
    try {
      const nueva = await this.fotos.tomar();
      if (!nueva) return; // canceló
      this.soltarFoto();
      this.foto.set({ origen: 'nueva', ruta: nueva.ruta, vista: nueva.vista });
    } catch (e) {
      this.errorFoto.set(interpretarError(e).mensaje);
      this.haptica.error();
    } finally {
      this.sacandoFoto.set(false);
      this.ocupado.set(false);
    }
  }

  protected quitarFoto(): void {
    this.haptica.toque();
    this.soltarFoto();
    this.foto.set(null);
  }

  protected async guardarProblema(): Promise<void> {
    if (this.ocupado()) return;
    this.intentado.set(true);
    const r = validarProblemaItem({ tipo: this.tipo(), cantidad: this.cantidad(), comentario: this.comentario() });
    if (!r.marca) {
      this.haptica.alerta();
      return;
    }
    this.ocupado.set(true);
    this.guardando.set(true);
    this.errorFoto.set(null);
    try {
      const fotoLocal = await this.rutaDeLaFoto();
      this.rutaUsada = fotoLocal;
      this.guardar.emit({ marca: r.marca, foto_local: fotoLocal });
    } catch (e) {
      this.errorFoto.set(
        e instanceof ErrorApp && e.codigo === 'desconocido' && e.detalle === 'foto_remota'
          ? 'No se pudo conservar la foto que ya estaba. Con señal, probá de nuevo; o sacá otra foto, o tocá “Quitar foto” para guardar sin ella.'
          : interpretarError(e).mensaje
      );
      this.haptica.error();
    } finally {
      this.guardando.set(false);
      this.ocupado.set(false);
    }
  }

  protected llegoBien(): void {
    this.llegoBienPedido.emit();
  }

  protected volverAPendiente(): void {
    this.pendientePedido.emit();
  }

  protected pedirCierre(): void {
    if (!this.ocupado()) this.cerrar.emit();
  }

  /**
   * La base borra la foto al marcar de nuevo si el envío no trae una, así que al editar un problema que ya
   * tenía foto subida se la baja y se la guarda de nuevo en el teléfono para que viaje otra vez.
   */
  private async rutaDeLaFoto(): Promise<string | null> {
    const f = this.foto();
    if (!f) return null;
    if (f.origen !== 'remota') return f.ruta;
    try {
      const respuesta = await fetch(f.url);
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
      const guardada = await this.fotos.guardar(await respuesta.blob());
      URL.revokeObjectURL(guardada.vista);
      return guardada.ruta;
    } catch (e) {
      throw new ErrorApp('desconocido', 'No se pudo conservar la foto.', 'foto_remota');
    }
  }

  private reiniciar(it: ItemVista | null): void {
    this.soltarFoto();
    this.rutaUsada = null;
    this.intentado.set(false);
    this.ocupado.set(false);
    this.guardando.set(false);
    this.errorFoto.set(null);
    this.foto.set(null);
    if (!it) return;
    const b = borradorInicial(it);
    this.tipo.set(b.tipo);
    this.cantidad.set(b.cantidad);
    this.comentario.set(b.comentario);
    if (it.estado !== 'problema') return;
    if (it.foto_local) {
      const ruta = it.foto_local;
      void this.fotos.vistaDe(ruta).then((vista) => {
        if (vista && this.item()?.id === it.id && !this.foto()) this.foto.set({ origen: 'local', ruta, vista });
        else if (vista) URL.revokeObjectURL(vista);
      });
    } else if (it.foto_url) {
      this.foto.set({ origen: 'remota', url: it.foto_url, vista: it.foto_url });
    }
  }

  /** Suelta la foto que había: libera la miniatura y borra del teléfono la que se sacó y no se usó. */
  private soltarFoto(): void {
    const f = this.foto();
    if (!f || f.origen === 'remota') return;
    URL.revokeObjectURL(f.vista);
    if (f.origen === 'nueva' && f.ruta !== this.rutaUsada) void this.fotos.descartar(f.ruta);
  }
}
