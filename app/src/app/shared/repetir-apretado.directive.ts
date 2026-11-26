import { Directive, ElementRef, HostListener, OnDestroy, inject, output } from '@angular/core';
import { intervaloRepeticion } from '../core/catalogo.logica';

/**
 * Para botones de + y −: `(appRepetir)` se dispara al apretar y, si se mantiene apretado, sigue
 * repitiéndose cada vez más rápido hasta soltar. Con teclado (Enter o espacio) dispara una vez por pulsación.
 * Adaptada de la directiva de apretar y mantener de Control de Stock, que dispara una sola vez.
 */
@Directive({
  selector: '[appRepetir]',
  standalone: true,
  host: { style: 'touch-action: manipulation; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none' },
})
export class RepetirApretadoDirective implements OnDestroy {
  readonly appRepetir = output<void>();

  private temporizador: ReturnType<typeof setTimeout> | null = null;
  private repeticiones = 0;
  private apretado = false;
  private readonly el: HTMLElement = inject(ElementRef).nativeElement;

  @HostListener('pointerdown', ['$event'])
  alApretar(evento: PointerEvent): void {
    if (evento.button !== 0 && evento.pointerType === 'mouse') return;
    this.apretado = true;
    this.repeticiones = 0;
    this.appRepetir.emit();
    this.programar();
  }

  @HostListener('pointerup')
  @HostListener('pointercancel')
  @HostListener('pointerleave')
  @HostListener('blur')
  alSoltar(): void {
    this.apretado = false;
    this.parar();
  }

  /** Enter o espacio sobre el botón: `click` sin puntero (detail = 0). Con el puntero ya se disparó en pointerdown. */
  @HostListener('click', ['$event'])
  alClic(evento: MouseEvent): void {
    if (evento.detail === 0) this.appRepetir.emit();
    evento.preventDefault();
  }

  /** Apretar un rato en Android abre el menú contextual: acá no. */
  @HostListener('contextmenu', ['$event'])
  alMenu(evento: Event): void {
    evento.preventDefault();
  }

  ngOnDestroy(): void {
    this.parar();
  }

  private programar(): void {
    this.parar();
    this.temporizador = setTimeout(() => {
      // Si el botón se deshabilitó mientras estaba apretado (llegó al mínimo), no llega el pointerup: se corta acá.
      if (!this.apretado || !this.el.isConnected || (this.el as HTMLButtonElement).disabled) {
        this.apretado = false;
        return;
      }
      this.appRepetir.emit();
      this.repeticiones++;
      this.programar();
    }, intervaloRepeticion(this.repeticiones));
  }

  private parar(): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
  }
}
