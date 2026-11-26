import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { AtrasService } from '../../core/atras.service';
import { interpretarError } from '../../core/errores';
import { HapticaService } from '../../core/haptica.service';
import { SIN_ZOOM, dobleToque, mover, zoomEn, type Tamano, type Vista } from '../../core/zoom.logica';
import { descargarImagen } from '../descargar-imagen';
import { IconoComponent } from '../icono/icono.component';

/** Un dedo (o el mouse) apoyado: dónde está ahora y dónde estaba en el último movimiento. */
interface Puntero {
  x: number;
  y: number;
}

/**
 * Visor de fotos y páginas de factura a pantalla completa. Zoom hacia donde se quiera: pellizcar con dos
 * dedos, doble toque (o doble clic) o la rueda del mouse; con zoom, se arrastra para recorrer la imagen.
 * Sin zoom, deslizar o las flechas pasan de una a otra. "Descargar" la guarda en el teléfono (Documentos ›
 * Recepcion) o la baja en la compu. Atrás de Android lo cierra.
 */
@Component({
  selector: 'app-visor-imagen',
  standalone: true,
  imports: [IconoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (indice() !== null && actual(); as url) {
      <div class="visor fixed inset-0 z-[70] flex flex-col bg-black/95" role="dialog" aria-modal="true" aria-label="Imagen ampliada">
        <div class="flex items-center justify-between gap-2 px-3 py-2 text-white" style="padding-top: calc(0.5rem + env(safe-area-inset-top, 0px))">
          <span class="px-2 text-sm font-semibold tabular-nums">@if (urls().length > 1) { {{ posicion() + 1 }} de {{ urls().length }} }</span>
          <div class="flex items-center gap-1">
            <button type="button" class="tocable hidden h-11 w-11 items-center justify-center rounded-full disabled:opacity-30 md:flex" aria-label="Alejar" [disabled]="vista().escala <= 1" (click)="botonZoom(1 / 1.6)">
              <app-icono nombre="menos" class="h-6 w-6" />
            </button>
            <button type="button" class="tocable hidden h-11 w-11 items-center justify-center rounded-full disabled:opacity-30 md:flex" aria-label="Acercar" [disabled]="vista().escala >= 6" (click)="botonZoom(1.6)">
              <app-icono nombre="mas" class="h-6 w-6" />
            </button>
            @if (descargable()) {
              <button type="button" class="tocable flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-bold disabled:opacity-50" [disabled]="descargando()" (click)="descargar(url)">
                <app-icono nombre="descargar" class="h-5 w-5" />
                {{ descargando() ? 'Bajando…' : 'Descargar' }}
              </button>
            }
            <button type="button" class="tocable flex h-11 w-11 items-center justify-center rounded-full" aria-label="Cerrar" (click)="cerrarVisor()">
              <app-icono nombre="cerrar" class="h-6 w-6" />
            </button>
          </div>
        </div>

        <div
          #escenario
          class="relative min-h-0 flex-1 overflow-hidden"
          style="touch-action: none"
          [class]="vista().escala > 1 ? (arrastrando() ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'"
          (pointerdown)="alApoyar($event)"
          (pointermove)="alMover($event)"
          (pointerup)="alLevantar($event)"
          (pointercancel)="alLevantar($event)"
          (wheel)="alRueda($event)"
        >
          <img
            #imagen
            [src]="url"
            alt="Imagen ampliada"
            class="pointer-events-none absolute inset-0 m-auto max-h-full max-w-full select-none object-contain"
            [class.transition-transform]="!arrastrando()"
            [class.duration-200]="!arrastrando()"
            [style.transform]="transformacion()"
            draggable="false"
          />
          @if (vista().escala <= 1) {
            <p class="pointer-events-none absolute inset-x-0 bottom-3 text-center text-xs text-white/60">{{ ayuda }}</p>
          }
          @if (mensaje(); as m) {
            <p class="pointer-events-none absolute inset-x-0 top-3 mx-auto w-fit rounded-full bg-white/90 px-4 py-2 text-sm font-semibold text-stone-900" role="status">{{ m }}</p>
          }
        </div>

        @if (urls().length > 1) {
          <div class="flex items-center justify-center gap-6 pb-4 pt-2 text-white" style="padding-bottom: calc(1rem + env(safe-area-inset-bottom, 0px))">
            <button type="button" class="tocable flex h-12 w-12 items-center justify-center rounded-full bg-white/15 disabled:opacity-30" aria-label="Anterior" [disabled]="posicion() === 0" (click)="cambiar(-1)">
              <app-icono nombre="izquierda" class="h-6 w-6" />
            </button>
            <button type="button" class="tocable flex h-12 w-12 items-center justify-center rounded-full bg-white/15 disabled:opacity-30" aria-label="Siguiente" [disabled]="posicion() === urls().length - 1" (click)="cambiar(1)">
              <app-icono nombre="derecha" class="h-6 w-6" />
            </button>
          </div>
        }
      </div>
    }
  `,
})
export class VisorImagenComponent {
  readonly urls = input.required<string[]>();
  /** Cuál se muestra, o null con el visor cerrado. */
  readonly indice = input<number | null>(null);
  /** Base del nombre del archivo al descargar ("Distribuidora Norte 2026-11-07 factura"); con varias se le suma el número. */
  readonly nombre = input('imagen');
  readonly descargable = input(true);
  readonly cerrar = output<void>();
  readonly cambio = output<number>();

  private readonly atras = inject(AtrasService);
  private readonly haptica = inject(HapticaService);
  private readonly escenario = viewChild<ElementRef<HTMLElement>>('escenario');
  private readonly imagen = viewChild<ElementRef<HTMLImageElement>>('imagen');

  protected readonly ayuda = Capacitor.isNativePlatform()
    ? 'Pellizcá o tocá dos veces para acercar'
    : 'Doble clic o rueda del mouse para acercar';

  protected readonly vista = signal<Vista>(SIN_ZOOM);
  protected readonly arrastrando = signal(false);
  protected readonly descargando = signal(false);
  protected readonly mensaje = signal<string | null>(null);
  protected readonly posicion = computed(() => Math.min(Math.max(this.indice() ?? 0, 0), Math.max(this.urls().length - 1, 0)));
  protected readonly actual = computed(() => this.urls()[this.posicion()] ?? null);
  protected readonly transformacion = computed(() => {
    const v = this.vista();
    return `translate(${v.x}px, ${v.y}px) scale(${v.escala})`;
  });

  private readonly punteros = new Map<number, Puntero>();
  /** Gesto de un dedo: dónde y cuándo empezó (para deslizar entre imágenes y para el doble toque). */
  private inicio: { x: number; y: number; t: number; conZoom: boolean } | null = null;
  /** Pellizco: distancia y centro iniciales, y la vista de ese momento. */
  private pellizco: { distancia: number; centro: Puntero; vista: Vista } | null = null;
  private ultimoToque: { x: number; y: number; t: number } | null = null;
  private huboPellizco = false;
  private timerMensaje: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect((alLimpiar) => {
      if (this.indice() === null) return;
      alLimpiar(this.atras.alAtras(() => this.cerrar.emit()));
    });
    // Cada imagen arranca entera.
    effect(() => {
      this.actual();
      this.vista.set(SIN_ZOOM);
      this.punteros.clear();
      this.pellizco = null;
    }, { allowSignalWrites: true });
  }

  protected cerrarVisor(): void {
    this.haptica.toque();
    this.cerrar.emit();
  }

  protected cambiar(delta: number): void {
    const n = this.posicion() + delta;
    if (n < 0 || n >= this.urls().length) return;
    this.haptica.toque();
    this.cambio.emit(n);
  }

  // ---------------------------------------------------------------- Zoom

  /** Lo que miden el visor y la imagen sin zoom (el transform no cambia offsetWidth). */
  private medidas(): { imagen: Tamano; visor: Tamano; rect: DOMRect } | null {
    const esc = this.escenario()?.nativeElement;
    const img = this.imagen()?.nativeElement;
    if (!esc || !img || !img.offsetWidth) return null;
    return {
      imagen: { ancho: img.offsetWidth, alto: img.offsetHeight },
      visor: { ancho: esc.clientWidth, alto: esc.clientHeight },
      rect: esc.getBoundingClientRect(),
    };
  }

  /** Un punto de la pantalla, medido desde el centro del visor. */
  private desdeCentro(p: Puntero, rect: DOMRect): Puntero {
    return { x: p.x - rect.left - rect.width / 2, y: p.y - rect.top - rect.height / 2 };
  }

  protected botonZoom(factor: number): void {
    const m = this.medidas();
    if (!m) return;
    this.haptica.toque();
    this.vista.set(zoomEn(this.vista(), this.vista().escala * factor, { x: 0, y: 0 }, m.imagen, m.visor));
  }

  protected alRueda(e: WheelEvent): void {
    const m = this.medidas();
    if (!m) return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0015);
    const foco = this.desdeCentro({ x: e.clientX, y: e.clientY }, m.rect);
    this.vista.set(zoomEn(this.vista(), this.vista().escala * factor, foco, m.imagen, m.visor));
  }

  protected alApoyar(e: PointerEvent): void {
    try {
      // Seguir recibiendo el movimiento aunque el dedo o el mouse salga del visor.
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Puntero que ya no está (o simulado): se sigue igual, sin captura.
    }
    this.punteros.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.punteros.size === 1) {
      this.huboPellizco = false;
      this.inicio = { x: e.clientX, y: e.clientY, t: Date.now(), conZoom: this.vista().escala > 1 };
      if (this.vista().escala > 1) this.arrastrando.set(true);
    } else if (this.punteros.size === 2) {
      const [a, b] = [...this.punteros.values()];
      this.huboPellizco = true;
      this.arrastrando.set(true);
      this.pellizco = {
        distancia: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        centro: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        vista: this.vista(),
      };
    }
  }

  protected alMover(e: PointerEvent): void {
    const antes = this.punteros.get(e.pointerId);
    if (!antes) return;
    const ahora = { x: e.clientX, y: e.clientY };
    this.punteros.set(e.pointerId, ahora);
    const m = this.medidas();
    if (!m) return;

    if (this.punteros.size >= 2 && this.pellizco) {
      const [a, b] = [...this.punteros.values()];
      const p = this.pellizco;
      const escala = (p.vista.escala * Math.hypot(a.x - b.x, a.y - b.y)) / p.distancia;
      const centro = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const v = zoomEn(p.vista, escala, this.desdeCentro(p.centro, m.rect), m.imagen, m.visor);
      this.vista.set(mover(v, centro.x - p.centro.x, centro.y - p.centro.y, m.imagen, m.visor));
    } else if (this.punteros.size === 1 && this.vista().escala > 1) {
      this.vista.set(mover(this.vista(), ahora.x - antes.x, ahora.y - antes.y, m.imagen, m.visor));
    }
  }

  protected alLevantar(e: PointerEvent): void {
    const ultimo = this.punteros.get(e.pointerId);
    this.punteros.delete(e.pointerId);
    if (this.punteros.size === 1) {
      // Queda un dedo después de pellizcar: que siga moviendo desde donde está, sin saltos.
      this.pellizco = null;
      return;
    }
    if (this.punteros.size > 0) return;
    this.arrastrando.set(false);
    this.pellizco = null;
    const inicio = this.inicio;
    this.inicio = null;
    if (!inicio || !ultimo || this.huboPellizco) return;

    const dx = ultimo.x - inicio.x;
    const dy = ultimo.y - inicio.y;
    const ahora = Date.now();

    // Toque corto y quieto: ¿es el segundo de un doble toque?
    if (Math.hypot(dx, dy) < 12 && ahora - inicio.t < 300) {
      const previo = this.ultimoToque;
      if (previo && ahora - previo.t < 320 && Math.hypot(ultimo.x - previo.x, ultimo.y - previo.y) < 40) {
        this.ultimoToque = null;
        const m = this.medidas();
        if (!m) return;
        this.haptica.toque();
        this.vista.set(dobleToque(this.vista(), this.desdeCentro(ultimo, m.rect), m.imagen, m.visor));
      } else {
        this.ultimoToque = { x: ultimo.x, y: ultimo.y, t: ahora };
      }
      return;
    }

    // Sin zoom, deslizar de costado pasa de imagen.
    if (!inicio.conZoom && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) this.cambiar(dx < 0 ? 1 : -1);
  }

  // ---------------------------------------------------------------- Descargar

  protected async descargar(url: string): Promise<void> {
    this.haptica.toque();
    this.descargando.set(true);
    const base = this.urls().length > 1 ? `${this.nombre()} ${this.posicion() + 1}` : this.nombre();
    try {
      this.avisar(await descargarImagen(url, base));
      this.haptica.exito();
    } catch (e) {
      this.avisar(interpretarError(e).mensaje);
      this.haptica.error();
    } finally {
      this.descargando.set(false);
    }
  }

  private avisar(texto: string): void {
    this.mensaje.set(texto);
    if (this.timerMensaje) clearTimeout(this.timerMensaje);
    this.timerMensaje = setTimeout(() => this.mensaje.set(null), 3500);
  }
}
