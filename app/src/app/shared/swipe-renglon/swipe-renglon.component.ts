import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import {
  desplazamientoDeslizar,
  intencionGesto,
  pasoElUmbral,
  resolverDeslizar,
} from '../../core/recepcion.logica';
import { HapticaService } from '../../core/haptica.service';
import { IconoComponent, type NombreIcono } from '../icono/icono.component';

/**
 * Renglón que se desliza: a la derecha = "Llegó bien" (verde), a la izquierda = "Problema" (rojo).
 * Tocarlo emite `(toque)` (salvo con `conToque` en false: ahí se marca con los botones de adentro). Si el gesto va más vertical que horizontal, se deja scrollear la lista.
 * Vibra una vez al pasar el umbral y el renglón vuelve a su lugar con un resorte al soltar (quien lo usa
 * cambia el estado en `(derecha)` / `(izquierda)`). Con "reducir movimiento" vuelve sin animar.
 * Con el teclado: Enter o espacio = toque.
 */
@Component({
  selector: 'app-swipe-renglon',
  standalone: true,
  imports: [IconoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block overflow-hidden rounded-2xl shadow-sm' },
  template: `
    <div class="absolute inset-0 flex items-center justify-start gap-2 bg-sage-600 px-5 font-bold text-white" aria-hidden="true" [style.opacity]="fondoDerecha()">
      <app-icono [nombre]="iconoDerecha()" class="h-6 w-6" /> {{ textoDerecha() }}
    </div>
    <div class="absolute inset-0 flex items-center justify-end gap-2 bg-primary-600 px-5 font-bold text-white" aria-hidden="true" [style.opacity]="fondoIzquierda()">
      {{ textoIzquierda() }} <app-icono [nombre]="iconoIzquierda()" class="h-6 w-6" />
    </div>
    <div
      class="relative touch-pan-y select-none bg-white dark:bg-[#262524]"
      [class.cursor-pointer]="tocable()"
      [style.transform]="desplazamiento() === 0 ? null : 'translateX(' + desplazamiento() + 'px)'"
      [style.transition]="arrastrando() ? 'none' : 'transform 320ms cubic-bezier(0.34, 1.4, 0.64, 1)'"
      [attr.role]="tocable() ? 'button' : null"
      [attr.tabindex]="tocable() ? 0 : null"
      [attr.aria-label]="etiqueta() || null"
      (pointerdown)="alBajar($event)"
      (pointermove)="alMover($event)"
      (pointerup)="alSoltar($event)"
      (pointercancel)="cancelar()"
      (lostpointercapture)="cancelar()"
      (click)="alClic($event)"
      (keydown.enter)="alTeclado($event)"
      (keydown.space)="alTeclado($event)"
    >
      <ng-content />
    </div>
  `,
})
export class SwipeRenglonComponent {
  /** false con la entrega cerrada: ni se desliza ni se toca. */
  readonly habilitado = input(true);
  readonly permiteDerecha = input(true);
  readonly permiteIzquierda = input(true);
  /** false: tocar el renglón no hace nada (lo hacen sus botones); deslizar sigue valiendo. */
  readonly conToque = input(true);
  /** Texto para lectores de pantalla (qué renglón es y cómo está). */
  readonly etiqueta = input('');
  /** Lo que se ve detrás al deslizar (por defecto, los de la recepción). */
  readonly textoDerecha = input('Llegó bien');
  readonly iconoDerecha = input<NombreIcono>('check');
  readonly textoIzquierda = input('Problema');
  readonly iconoIzquierda = input<NombreIcono>('alerta');

  readonly derecha = output<void>();
  readonly izquierda = output<void>();
  readonly toque = output<void>();

  private readonly haptica = inject(HapticaService);
  private readonly el: HTMLElement = inject(ElementRef).nativeElement;

  protected readonly tocable = computed(() => this.habilitado() && this.conToque());
  protected readonly desplazamiento = signal(0);
  protected readonly arrastrando = signal(false);
  protected readonly fondoDerecha = computed(() => (this.desplazamiento() > 0 ? 1 : 0));
  protected readonly fondoIzquierda = computed(() => (this.desplazamiento() < 0 ? 1 : 0));

  private id: number | null = null;
  private x0 = 0;
  private y0 = 0;
  private dxCrudo = 0;
  private velocidad = 0;
  private ultimoX = 0;
  private ultimoT = 0;
  private horizontal = false;
  private pasado = false;
  private suprimirClic = false;

  protected alBajar(e: PointerEvent): void {
    if (!this.habilitado() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.suprimirClic = false;
    this.id = e.pointerId;
    this.x0 = this.ultimoX = e.clientX;
    this.y0 = e.clientY;
    this.ultimoT = e.timeStamp;
    this.dxCrudo = 0;
    this.velocidad = 0;
    this.horizontal = false;
    this.pasado = false;
  }

  protected alMover(e: PointerEvent): void {
    if (this.id !== e.pointerId) return;
    const dx = e.clientX - this.x0;
    const dy = e.clientY - this.y0;
    if (!this.horizontal) {
      const intencion = intencionGesto(dx, dy);
      if (intencion === null) return;
      if (intencion === 'vertical') {
        this.id = null; // es un scrolleo: el navegador sigue con la lista
        return;
      }
      this.horizontal = true;
      this.arrastrando.set(true);
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // sin captura el gesto sigue mientras el dedo esté sobre el renglón
      }
    }
    const dt = e.timeStamp - this.ultimoT;
    if (dt > 0) this.velocidad = 0.6 * this.velocidad + 0.4 * ((e.clientX - this.ultimoX) / dt);
    this.ultimoX = e.clientX;
    this.ultimoT = e.timeStamp;

    // Hacia un lado que no vale (p. ej. a la derecha en un renglón que ya está "bien") no se mueve.
    const limitado = (dx > 0 && !this.permiteDerecha()) || (dx < 0 && !this.permiteIzquierda()) ? 0 : dx;
    this.dxCrudo = limitado;
    const ancho = this.el.clientWidth || 360;
    this.desplazamiento.set(Math.round(desplazamientoDeslizar(limitado, ancho)));
    const paso = pasoElUmbral(limitado, ancho);
    if (paso && !this.pasado) this.haptica.toque(); // se siente cuando ya va a valer al soltar
    this.pasado = paso;
  }

  protected alSoltar(e: PointerEvent): void {
    if (this.id !== e.pointerId) return;
    this.id = null;
    if (!this.horizontal) return;
    const resultado = resolverDeslizar(this.dxCrudo, this.el.clientWidth || 360, this.velocidad);
    this.terminar();
    this.suprimirClic = true; // el navegador puede mandar un click después de arrastrar: no es un toque
    if (resultado === 'ok' && this.permiteDerecha()) this.derecha.emit();
    else if (resultado === 'problema' && this.permiteIzquierda()) this.izquierda.emit();
  }

  protected cancelar(): void {
    if (this.id === null && !this.horizontal) return;
    this.id = null;
    this.terminar();
  }

  protected alClic(e: Event): void {
    if (this.suprimirClic) {
      this.suprimirClic = false;
      e.stopPropagation();
      return;
    }
    if (!this.tocable()) return;
    // Los botones de adentro (p. ej. "Problema") hacen lo suyo.
    if ((e.target as Element | null)?.closest('button, a, input, textarea, select')) return;
    this.toque.emit();
  }

  protected alTeclado(e: Event): void {
    if (!this.tocable() || e.target !== e.currentTarget) return;
    e.preventDefault();
    this.toque.emit();
  }

  private terminar(): void {
    this.horizontal = false;
    this.pasado = false;
    this.arrastrando.set(false);
    this.desplazamiento.set(0);
  }
}
