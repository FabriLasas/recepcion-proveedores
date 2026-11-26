import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import type { Producto } from '../../../core/dominio';
import {
  type EstadoConfirmacion,
  agregarExtra,
  asignarFila,
  borradorDeExtra,
  borradorDesdeFila,
  confirmarPropuesta,
  corregirCantidad,
  decidir,
  filasLibres,
  ignorarFila,
  noEstaEnLaFactura,
  porRevisar,
  propuestaDe,
  quitarExtra,
  recibidaDe,
  textoAlias,
  textoPorRevisar,
  volverAConsiderar,
} from '../../../core/factura/confirmacion';
import type { Alias, Confianza, Extra, Fila, ItemEntrega } from '../../../core/factura/tipos';
import { cantidadConUnidad } from '../../../core/formato';
import { HapticaService } from '../../../core/haptica.service';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { SwipeRenglonComponent } from '../../../shared/swipe-renglon/swipe-renglon.component';
import { HojaExtraComponent, type PedidoExtra } from './hoja-extra.component';
import { type FilaElegible, HojaProductoComponent, type RespuestaProducto } from './hoja-producto.component';
import { HojaRenglonComponent, type ProductoElegible } from './hoja-renglon.component';

const DESHACER_MS = 4000;

const TEXTO_CONFIANZA: Record<Confianza | 'ninguna', string> = {
  alta: 'Lectura segura',
  media: 'Revisá',
  baja: 'Lectura dudosa',
  ninguna: 'No se encontró',
};
const COLOR_CONFIANZA: Record<Confianza | 'ninguna', string> = {
  alta: 'bg-sage-500/15 text-sage-700 dark:text-emerald-300',
  media: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  baja: 'bg-primary-100 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300',
  ninguna: 'bg-stone-200 text-stone-600 dark:bg-white/10 dark:text-stone-300',
};

interface Cartel {
  n: number;
  texto: string;
  /** Cómo deshacerlo sobre el estado de ese momento (no se vuelve a una foto vieja: no se pierde lo que se hizo después). */
  deshacer: ((e: EstadoConfirmacion) => EstadoConfirmacion) | null;
}

/**
 * Confirmación de la factura: una tarjeta por producto con lo que leyó el teléfono,
 * "Faltan N por revisar", los renglones sin asignar, lo agregado a mano y el botón fijo "Agregar algo de la
 * factura". El estado vive en quien lo usa (`estado` / `cambio`); las tres hojas son de acá.
 */
@Component({
  selector: 'app-confirmar-factura',
  standalone: true,
  imports: [IconoComponent, SwipeRenglonComponent, HojaProductoComponent, HojaRenglonComponent, HojaExtraComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pb-56">
      <!-- Contador -->
      <div class="entrar mb-4 flex items-center justify-between gap-3 px-1" aria-live="polite">
        @if (faltan() > 0) {
          <p class="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300">
            <span class="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-xs font-extrabold text-white tabular-nums">{{ faltan() }}</span>
            {{ textoFaltan() }}
          </p>
        } @else {
          <p class="flex items-center gap-2 font-bold text-sage-700 dark:text-emerald-300">
            <app-icono nombre="check" class="h-5 w-5" /> Todo revisado
          </p>
        }
        <p class="text-sm text-stone-500 tabular-nums">{{ estado().items.length - faltan() }}/{{ estado().items.length }}</p>
      </div>
      <p class="entrar mb-3 px-1 text-xs text-stone-500" style="animation-delay: 30ms">
        Tocá cada producto para confirmar lo que dice la factura. Lo que falte en la lista, cargalo con “Agregar algo de la factura”.
      </p>

      <!-- Productos -->
      <ul class="space-y-3">
        @for (it of estado().items; track it.id; let n = $index) {
          <li class="entrar" [style.animation-delay.ms]="retraso(n)">
            <button
              type="button"
              class="tocable flex w-full items-start gap-3 rounded-2xl border-l-4 bg-white p-4 text-left shadow-sm dark:bg-white/5"
              [class]="decidido(it) ? (difiere(it) ? 'border-l-primary-600' : 'border-l-sage-600') : 'border-l-amber-500 ring-1 ring-amber-500/40'"
              (click)="abrirProducto(it)"
            >
              @if (decidido(it)) {
                <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sage-600 text-white marca-pop"><app-icono nombre="check" class="h-5 w-5" /></span>
              } @else {
                <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-amber-500 text-sm font-extrabold text-amber-600">!</span>
              }
              <span class="min-w-0 flex-1">
                <span class="flex items-start justify-between gap-2">
                  <span class="font-bold leading-tight">{{ it.nombre }}</span>
                  <span class="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold" [class]="colorConfianza(it)">{{ textoConfianza(it) }}</span>
                </span>
                <span class="mt-1 block text-sm text-stone-500">Recibiste {{ recibida(it) }}</span>
                <span class="block text-sm" [class]="difiere(it) ? 'font-semibold text-primary-700 dark:text-primary-300' : ''">
                  Factura: {{ factura(it) }}
                  @if (manual(it)) {
                    <app-icono nombre="mano" class="ml-1 inline-block h-3.5 w-3.5 align-[-2px] text-stone-500" /><span class="sr-only">(a mano)</span>
                  }
                </span>
                @if (filaLeida(it); as t) {
                  <span class="mt-1.5 block truncate rounded-lg bg-stone-100 px-2 py-1 font-mono text-xs text-stone-600 dark:bg-white/10 dark:text-stone-300">{{ t }}</span>
                }
                @if (!decidido(it)) {
                  <span class="mt-1.5 block text-xs font-bold text-amber-700 dark:text-amber-300">Tocá para revisarlo</span>
                }
              </span>
            </button>
          </li>
        }
      </ul>

      <!-- Renglones sin asignar -->
      @if (libres().length > 0) {
        <section class="entrar mt-7">
          <button
            type="button"
            class="tocable flex w-full items-center justify-between gap-3 rounded-xl px-1 py-2 text-left"
            [attr.aria-expanded]="verLibres()"
            (click)="alternarLibres()"
          >
            <h2 class="text-base font-bold text-stone-500">Renglones de la factura sin asignar ({{ libres().length }})</h2>
            <app-icono nombre="chevron" class="h-5 w-5 text-stone-500 transition-transform" [class.rotate-90]="verLibres()" />
          </button>
          @if (verLibres()) {
            <p class="mb-2 px-1 text-xs text-stone-500">Si alguno es un producto, tocalo. Revisarlos no es obligatorio.</p>
            <ul class="space-y-2">
              @for (f of libres(); track f.indice) {
                <li>
                  <button type="button" class="tocable flex w-full items-center justify-between gap-3 rounded-xl bg-white px-3 py-2.5 text-left shadow-sm dark:bg-white/5" (click)="abrirRenglon(f)">
                    <span class="min-w-0 break-all font-mono text-sm">{{ f.texto }}</span>
                    <app-icono nombre="chevron" class="h-4 w-4 shrink-0 text-stone-400" />
                  </button>
                </li>
              }
            </ul>
          }
        </section>
      }

      <!-- Agregado a mano -->
      @if (estado().extras.length > 0) {
        <section class="entrar mt-7">
          <h2 class="mb-1 px-1 text-base font-bold text-stone-500">Agregado a mano ({{ estado().extras.length }})</h2>
          <p class="mb-2 px-1 text-xs text-stone-500">Tocá para corregir; deslizá a la izquierda para borrar.</p>
          <ul class="space-y-2">
            @for (x of estado().extras; track $index; let i = $index) {
              <li>
                <app-swipe-renglon
                  [permiteDerecha]="false"
                  textoIzquierda="Borrar"
                  iconoIzquierda="borrar"
                  [etiqueta]="x.nombre + ', ' + cantidad(x)"
                  (izquierda)="borrarExtra(i)"
                  (toque)="editarExtra(i)"
                >
                  <div class="flex items-center gap-3 px-4 py-3">
                    <app-icono nombre="mano" class="h-5 w-5 shrink-0 text-stone-500" />
                    <div class="min-w-0 flex-1">
                      <p class="font-bold leading-tight">{{ x.nombre }}</p>
                      <p class="text-sm text-stone-500">{{ cantidad(x) }} · {{ x.producto_id ? 'del catálogo' : 'escrito a mano' }}</p>
                    </div>
                    <button type="button" class="tocable flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-stone-500" [attr.aria-label]="'Borrar ' + x.nombre" (click)="borrarExtra(i)">
                      <app-icono nombre="borrar" class="h-5 w-5" />
                    </button>
                  </div>
                </app-swipe-renglon>
              </li>
            }
          </ul>
        </section>
      }

      @if (ignoradas().length > 0) {
        <p class="mt-4 px-1 text-xs text-stone-500">
          {{ ignoradas().length === 1 ? '1 renglón ignorado' : ignoradas().length + ' renglones ignorados' }} ·
          <button type="button" class="tocable font-bold text-marca-700 underline dark:text-marca-300" (click)="volverAVerIgnoradas()">volver a verlos</button>
        </p>
      }

      <div class="mt-8 border-t border-stone-200 pt-5 dark:border-white/10">
        <button type="button" class="tocable mx-auto flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-bold text-primary-600 dark:text-primary-300" (click)="sinLectura.emit()">
          No se puede leer: cerrar sin lectura
        </button>
      </div>
    </div>

    <!-- Pie fijo: agregar a mano siempre a la vista, y continuar -->
    <div class="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center bg-gradient-to-t from-cream via-cream/95 to-transparent pt-8 dark:from-carbon dark:via-carbon/95">
      <div class="pointer-events-auto w-full max-w-md space-y-2 px-5" style="padding-bottom: calc(1rem + env(safe-area-inset-bottom, 0px))">
        <button
          type="button"
          class="tocable flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-primary-600 bg-white px-5 py-3 text-base font-bold text-primary-700 dark:border-primary-400 dark:bg-carbon dark:text-primary-200"
          (click)="agregar()"
        >
          <app-icono nombre="mas" class="h-5 w-5" /> Agregar algo de la factura
        </button>
        <button
          type="button"
          class="tocable flex w-full flex-col items-center justify-center rounded-2xl px-5 py-3 text-base font-bold"
          [class]="faltan() === 0 ? 'bg-marca-600 text-white shadow-lg shadow-marca-600/25 dark:bg-marca-500' : 'cursor-not-allowed bg-stone-300 text-stone-600 dark:bg-white/10 dark:text-stone-300'"
          [disabled]="faltan() > 0"
          (click)="seguir()"
        >
          <span>Continuar</span>
          @if (faltan() > 0) {
            <span class="text-sm font-semibold">{{ textoFaltan() }}</span>
          }
        </button>
      </div>
    </div>

    <div class="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-5" style="bottom: calc(10rem + env(safe-area-inset-bottom, 0px))" aria-live="polite">
      @for (t of carteles(); track t.n) {
        <div class="entrar pointer-events-auto relative flex w-full max-w-md items-center justify-between gap-3 overflow-hidden rounded-2xl bg-carbon py-1 pl-4 pr-1 text-sm font-semibold text-cream shadow-xl dark:bg-cream dark:text-carbon" role="status">
          <span class="min-w-0 truncate py-3">{{ t.texto }}</span>
          @if (t.deshacer) {
            <button type="button" class="tocable shrink-0 rounded-full px-4 py-3 font-extrabold text-marca-300 dark:text-marca-600" (click)="deshacer()">Deshacer</button>
            <span class="barra-deshacer absolute inset-x-0 bottom-0 h-1 bg-marca-400" aria-hidden="true"></span>
          }
        </div>
      }
    </div>

    <app-hoja-producto
      [item]="itemAbierto()"
      [propuesta]="propuestaAbierta()"
      [decision]="decisionAbierta()"
      [filas]="filasElegibles()"
      (responde)="responderProducto($event)"
      (cerrar)="itemAbierto.set(null)"
    />
    <app-hoja-renglon
      [fila]="filaAbierta()"
      [productos]="productosElegibles()"
      (asignar)="asignarDesdeRenglon($event)"
      (extra)="extraDesdeRenglon()"
      (ignorar)="ignorar()"
      (cerrar)="filaAbierta.set(null)"
    />
    <app-hoja-extra
      [pedido]="pedidoExtra()"
      [productos]="catalogo()"
      [cargando]="cargandoCatalogo()"
      (guardar)="guardarExtra($event)"
      (borrar)="borrarDesdeHoja($event)"
      (cerrar)="pedidoExtra.set(null)"
    />
  `,
})
export class ConfirmarFacturaComponent {
  readonly estado = input.required<EstadoConfirmacion>();
  /** Productos del catálogo del proveedor que no están en el pedido (null = sin señal y nada guardado). */
  readonly catalogo = input<Producto[] | null>([]);
  readonly cargandoCatalogo = input(false);

  readonly cambio = output<EstadoConfirmacion>();
  /** Un alias que se acaba de guardar (para que una nueva lectura ya lo use). */
  readonly aliasNuevo = output<Alias>();
  readonly continuar = output<void>();
  readonly sinLectura = output<void>();

  private readonly haptica = inject(HapticaService);

  protected readonly itemAbierto = signal<ItemEntrega | null>(null);
  protected readonly filaAbierta = signal<Fila | null>(null);
  protected readonly pedidoExtra = signal<PedidoExtra | null>(null);
  protected readonly verLibres = signal(true);
  private readonly cartel = signal<Cartel | null>(null);
  protected readonly carteles = computed(() => {
    const c = this.cartel();
    return c ? [c] : [];
  });
  private secuencia = 0;
  private reloj: ReturnType<typeof setTimeout> | null = null;

  protected readonly faltan = computed(() => porRevisar(this.estado()));
  protected readonly textoFaltan = computed(() => textoPorRevisar(this.faltan()));
  protected readonly libres = computed(() => filasLibres(this.estado()));
  protected readonly ignoradas = computed(() => this.estado().ignoradas);

  protected readonly propuestaAbierta = computed(() => {
    const it = this.itemAbierto();
    return it ? propuestaDe(this.estado(), it.id) : null;
  });
  protected readonly decisionAbierta = computed(() => {
    const it = this.itemAbierto();
    return it ? (this.estado().decisiones[it.id] ?? null) : null;
  });
  protected readonly filasElegibles = computed<FilaElegible[]>(() => {
    const e = this.estado();
    const abierto = this.itemAbierto()?.id;
    return e.filas.map((fila) => {
      const de = e.propuestas.find((p) => p.item_id !== abierto && p.filas.includes(fila.indice));
      const nombre = de ? e.items.find((i) => i.id === de.item_id)?.nombre : null;
      let nota: string | null = null;
      if (nombre) nota = `Ya es de: ${nombre}`;
      else if (e.extras.some((x) => x.fila === fila.indice)) nota = 'Agregado a mano';
      else if (e.ignoradas.includes(fila.indice)) nota = 'Ignorado';
      return { fila, nota };
    });
  });
  protected readonly productosElegibles = computed<ProductoElegible[]>(() =>
    this.estado().items.map((item) => ({ item, estado: this.estado().decisiones[item.id] ? 'Confirmado' : 'Por revisar' }))
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.reloj) clearTimeout(this.reloj);
    });
  }

  // ---------------------------------------------------------------- Tarjetas

  protected retraso(n: number): number {
    return Math.min(n * 45, 400);
  }

  protected decidido(it: ItemEntrega): boolean {
    return !!this.estado().decisiones[it.id];
  }

  protected manual(it: ItemEntrega): boolean {
    return this.estado().decisiones[it.id]?.origen === 'manual';
  }

  protected recibida(it: ItemEntrega): string {
    return cantidadConUnidad(recibidaDe(it), it.unidad);
  }

  /** Lo confirmado; si todavía no, lo leído; o qué falta. */
  protected factura(it: ItemEntrega): string {
    const d = this.estado().decisiones[it.id];
    if (d) return d.cantidad === null ? 'no está' : cantidadConUnidad(d.cantidad, it.unidad);
    const p = propuestaDe(this.estado(), it.id);
    if (p.cantidad !== null) return `${cantidadConUnidad(p.cantidad, it.unidad)} (sin confirmar)`;
    return p.filas.length ? 'sin cantidad leída' : 'no se encontró';
  }

  protected difiere(it: ItemEntrega): boolean {
    const d = this.estado().decisiones[it.id];
    const c = d ? d.cantidad : propuestaDe(this.estado(), it.id).cantidad;
    if (c === null) return d !== null && d !== undefined && recibidaDe(it) > 0.001;
    return Math.abs(c - recibidaDe(it)) > 0.001;
  }

  protected filaLeida(it: ItemEntrega): string | null {
    const e = this.estado();
    const indices = propuestaDe(e, it.id).filas;
    const textos = e.filas.filter((f) => indices.includes(f.indice)).map((f) => f.texto);
    return textos.length ? textos.join(' + ') : null;
  }

  private clave(it: ItemEntrega): Confianza | 'ninguna' {
    return propuestaDe(this.estado(), it.id).confianza ?? 'ninguna';
  }

  /** Ya resuelto: cómo quedó. Por revisar: qué tan segura fue la lectura. */
  protected textoConfianza(it: ItemEntrega): string {
    const d = this.estado().decisiones[it.id];
    if (d) return d.origen === 'auto' ? 'Confirmado' : 'Confirmado a mano';
    return TEXTO_CONFIANZA[this.clave(it)];
  }

  protected colorConfianza(it: ItemEntrega): string {
    return this.estado().decisiones[it.id] ? COLOR_CONFIANZA.alta : COLOR_CONFIANZA[this.clave(it)];
  }

  protected cantidad(x: Extra): string {
    return cantidadConUnidad(x.cantidad, x.unidad);
  }

  // ---------------------------------------------------------------- Producto

  protected abrirProducto(it: ItemEntrega): void {
    this.haptica.toque();
    this.itemAbierto.set(it);
  }

  protected responderProducto(r: RespuestaProducto): void {
    const it = this.itemAbierto();
    if (!it) return;
    const e = this.estado();
    const p = propuestaDe(e, it.id);
    if (r.tipo === 'fila') {
      const { estado, autoConfirmado } = asignarFila(e, it.id, r.indice);
      this.usarAlias(it, r.indice);
      this.cambio.emit(estado);
      if (autoConfirmado) {
        this.haptica.exito();
        this.itemAbierto.set(null);
        this.avisar(`${it.nombre}: confirmado`);
      } else {
        this.haptica.toque(); // la hoja sigue abierta con la cantidad nueva para confirmarla
      }
      return;
    }
    const previa = e.decisiones[it.id];
    let decision;
    if (r.tipo === 'confirmar') {
      // Volver a confirmar lo que ya estaba confirmado solo (misma cantidad) no lo pasa a "a mano".
      decision = previa && previa.origen === 'auto' && previa.cantidad === p.cantidad ? previa : confirmarPropuesta(p);
    } else if (r.tipo === 'corregir') {
      decision = corregirCantidad(p, r.cantidad);
    } else {
      decision = noEstaEnLaFactura(it.id);
    }
    if (!decision) return;
    this.cambio.emit(decidir(e, it.id, decision));
    this.haptica.exito();
    this.itemAbierto.set(null);
  }

  // ---------------------------------------------------------------- Renglones sin asignar

  protected alternarLibres(): void {
    this.haptica.toque();
    this.verLibres.update((v) => !v);
  }

  protected abrirRenglon(f: Fila): void {
    this.haptica.toque();
    this.filaAbierta.set(f);
  }

  protected asignarDesdeRenglon(itemId: string): void {
    const f = this.filaAbierta();
    const it = this.estado().items.find((i) => i.id === itemId);
    if (!f || !it) return;
    const { estado, autoConfirmado } = asignarFila(this.estado(), itemId, f.indice);
    this.usarAlias(it, f.indice);
    this.cambio.emit(estado);
    this.filaAbierta.set(null);
    if (autoConfirmado) {
      this.haptica.exito();
      this.avisar(`${it.nombre}: confirmado`);
    } else {
      // La cantidad de ese renglón no es lo recibido: se confirma en la hoja del producto.
      this.haptica.toque();
      this.itemAbierto.set(it);
    }
  }

  protected extraDesdeRenglon(): void {
    const f = this.filaAbierta();
    if (!f) return;
    this.filaAbierta.set(null);
    this.pedidoExtra.set({ borrador: borradorDesdeFila(f), en: null, modo: 'datos', filaTexto: f.texto });
  }

  protected ignorar(): void {
    const f = this.filaAbierta();
    if (!f) return;
    this.haptica.toque();
    this.filaAbierta.set(null);
    this.cambio.emit(ignorarFila(this.estado(), f.indice));
    this.avisar('Renglón ignorado', (e) => volverAConsiderar(e, f.indice));
  }

  protected volverAVerIgnoradas(): void {
    this.haptica.toque();
    let e = this.estado();
    for (const j of e.ignoradas) e = volverAConsiderar(e, j);
    this.verLibres.set(true);
    this.cambio.emit(e);
  }

  // ---------------------------------------------------------------- Extras

  protected agregar(): void {
    this.haptica.toque();
    this.pedidoExtra.set({ borrador: { nombre: '', unidad: null, cantidad: '', producto_id: null, fila: null }, en: null, modo: 'buscar', filaTexto: null });
  }

  protected editarExtra(i: number): void {
    const x = this.estado().extras[i];
    if (!x) return;
    this.haptica.toque();
    const filaTexto = x.fila === null ? null : (this.estado().filas.find((f) => f.indice === x.fila)?.texto ?? null);
    this.pedidoExtra.set({ borrador: borradorDeExtra(x), en: i, modo: 'datos', filaTexto });
  }

  protected guardarExtra(r: { extra: Extra; en: number | null }): void {
    this.haptica.exito();
    this.pedidoExtra.set(null);
    this.cambio.emit(agregarExtra(this.estado(), r.extra, r.en ?? undefined));
    this.avisar(r.en === null ? `${r.extra.nombre}: agregado` : `${r.extra.nombre}: corregido`);
  }

  protected borrarDesdeHoja(i: number): void {
    this.pedidoExtra.set(null);
    this.borrarExtra(i);
  }

  protected borrarExtra(i: number): void {
    const x = this.estado().extras[i];
    if (!x) return;
    this.haptica.alerta();
    this.cambio.emit(quitarExtra(this.estado(), i));
    this.avisar(`${x.nombre}: borrado`, (e) => ({ ...e, extras: [...e.extras.slice(0, i), x, ...e.extras.slice(i)] }));
  }

  // ---------------------------------------------------------------- Continuar, alias y carteles

  protected seguir(): void {
    if (this.faltan() > 0) {
      this.haptica.alerta();
      return;
    }
    this.haptica.toque();
    this.continuar.emit();
  }

  /**
   * Elegir un renglón a mano: el alias solo se usa en esta pantalla (para que una nueva lectura ya lo reconozca).
   * Se guarda en la base recién al confirmar el cierre, con las asignaciones finales (`aliasAlCerrar`).
   */
  private usarAlias(it: ItemEntrega, indice: number): void {
    const fila = this.estado().filas.find((f) => f.indice === indice);
    const texto = fila ? textoAlias(fila.texto) : '';
    if (!texto) return;
    this.aliasNuevo.emit({ producto_id: it.producto_id, texto });
  }

  private avisar(texto: string, deshacer: Cartel['deshacer'] = null): void {
    if (this.reloj) clearTimeout(this.reloj);
    this.cartel.set({ n: ++this.secuencia, texto, deshacer });
    this.reloj = setTimeout(() => this.cartel.set(null), DESHACER_MS);
  }

  protected deshacer(): void {
    const c = this.cartel();
    if (!c?.deshacer) return;
    this.haptica.toque();
    this.cambio.emit(c.deshacer(this.estado()));
    this.cartel.set(null);
  }
}
