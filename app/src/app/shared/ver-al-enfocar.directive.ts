import { Directive, HostListener } from '@angular/core';

/**
 * El teclado no tapa lo que se escribe: al enfocar un campo (con el teclado ya subiendo) se lo trae al centro
 * de la zona visible. Se pone en el contenedor del formulario o de la hoja y escucha a todos sus campos.
 */
@Directive({ selector: '[appVerAlEnfocar]', standalone: true })
export class VerAlEnfocarDirective {
  @HostListener('focusin', ['$event'])
  alEnfocar(evento: FocusEvent): void {
    const campo = evento.target;
    if (!(campo instanceof HTMLInputElement || campo instanceof HTMLTextAreaElement || campo instanceof HTMLSelectElement)) return;
    const reducido = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    // El teclado tarda en subir y achica la pantalla: se espera a que termine para centrar el campo.
    setTimeout(() => campo.scrollIntoView({ block: 'center', behavior: reducido ? 'auto' : 'smooth' }), 320);
  }
}
