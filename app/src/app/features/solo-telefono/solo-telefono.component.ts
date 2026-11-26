import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SesionService } from '../../core/sesion.service';
import { CLASE_BOTON_SECUNDARIO } from '../../shared/estilos';

/** El receptor entró a la versión web: la recepción (marcar y cerrar con la factura) se hace solo desde la app. */
@Component({
  selector: 'app-solo-telefono',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-6 py-10 text-center">
      <img src="logo.png" alt="" class="entrar mx-auto mb-6 h-20 w-20 rounded-[1.2rem] shadow-lg shadow-amber-500/30" />
      <h1 class="entrar text-2xl">La recepción se hace desde el teléfono</h1>
      <p class="entrar mt-3 text-stone-500" style="animation-delay: 40ms">
        Esta versión web es para que el administrador cargue las entregas. Para marcar los productos y cerrar con la
        factura, usá la app en el teléfono.
      </p>
      <button type="button" [class]="boton + ' entrar mt-8'" style="animation-delay: 80ms" [disabled]="saliendo()" (click)="salir()">
        {{ saliendo() ? 'Saliendo…' : 'Entrar con otro usuario' }}
      </button>
    </div>
  `,
})
export class SoloTelefonoComponent {
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);

  protected readonly boton = CLASE_BOTON_SECUNDARIO;
  protected readonly saliendo = signal(false);

  protected async salir(): Promise<void> {
    this.saliendo.set(true);
    await this.sesion.salir();
    await this.router.navigateByUrl('/login', { replaceUrl: true });
  }
}
