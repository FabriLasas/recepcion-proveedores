import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Aviso, rutaDeAviso, tiempoRelativo } from '../../../core/avisos.logica';
import { AvisosService } from '../../../core/avisos.service';
import { HapticaService } from '../../../core/haptica.service';
import { PushService } from '../../../core/push.service';
import { HojaComponent } from '../../../shared/hoja/hoja.component';
import { IconoComponent } from '../../../shared/icono/icono.component';

/**
 * Hoja de la campanita: los últimos avisos, los más nuevos arriba. Tocar uno abre la entrega y lo marca como
 * leído; "Marcar todo como leído" limpia el contador. Va afuera del tirar-para-actualizar de Inicio (si no, un
 * gesto hacia abajo adentro de la hoja dispararía la actualización de la pantalla de atrás).
 */
@Component({
  selector: 'app-avisos-hoja',
  standalone: true,
  imports: [HojaComponent, IconoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-hoja [abierta]="avisos.abierta()" titulo="Avisos" (cerrar)="avisos.cerrar()">
      @if (push.permiso() === 'denegado') {
        <p class="mb-3 rounded-xl bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
          Las notificaciones están desactivadas en el teléfono, así que no te suenan. Los avisos igual aparecen acá.
        </p>
      }

      @if (avisos.lista().length > 0 && avisos.noLeidos() > 0) {
        <div class="mb-2 flex justify-end">
          <button
            type="button"
            class="tocable -mr-2 rounded-full px-3 py-2 text-sm font-bold text-marca-700 disabled:opacity-50 dark:text-marca-300"
            [disabled]="marcando()"
            (click)="marcarTodo()"
          >
            Marcar todo como leído
          </button>
        </div>
      }

      @if (fallo(); as texto) {
        <p class="mb-3 rounded-xl bg-primary-100 p-3 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">{{ texto }}</p>
      }

      @if (!avisos.cargada() && !avisos.error()) {
        <div class="space-y-2" aria-busy="true" aria-label="Cargando avisos">
          @for (n of [1, 2, 3]; track n) {
            <div class="h-[68px] animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
          }
        </div>
      } @else if (avisos.error() && avisos.lista().length === 0) {
        <div class="rounded-2xl bg-white p-5 text-center shadow-sm dark:bg-white/5">
          <p class="text-stone-500">{{ avisos.error()?.mensaje }}</p>
          <button type="button" class="tocable mt-3 rounded-full bg-marca-600 px-5 py-2.5 text-sm font-bold text-white dark:bg-marca-500" (click)="reintentar()">Reintentar</button>
        </div>
      } @else if (avisos.lista().length === 0) {
        <div class="rounded-2xl bg-white p-6 text-center shadow-sm dark:bg-white/5">
          <p class="font-display text-lg font-extrabold">Todavía no hay avisos</p>
          <p class="mt-1 text-sm text-stone-500">Acá van a aparecer los productos que llegan, los faltantes y los cierres de cada entrega.</p>
        </div>
      } @else {
        <ul class="space-y-2">
          @for (a of avisos.lista(); track a.id; let i = $index) {
            <li class="entrar" [style.animation-delay.ms]="retraso(i)">
              <button
                type="button"
                class="tocable flex w-full items-start gap-3 rounded-2xl p-3.5 text-left shadow-sm"
                [class]="a.leido ? 'bg-white/60 dark:bg-white/[0.03]' : 'bg-white dark:bg-white/10'"
                (click)="tocar(a)"
              >
                <span class="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" [class]="a.leido ? 'bg-transparent' : 'bg-marca-600 dark:bg-marca-400'" [attr.aria-label]="a.leido ? null : 'Sin leer'"></span>
                <span class="min-w-0 flex-1">
                  <span class="flex items-start gap-1.5">
                    @if (a.prioridad === 'alta') {
                      <app-icono nombre="alerta" class="mt-0.5 h-4 w-4 text-primary-600 dark:text-primary-300" />
                    }
                    <span class="text-[15px] leading-snug" [class]="a.leido ? 'font-medium text-stone-500' : 'font-bold'">{{ a.titulo }}</span>
                  </span>
                  @if (a.cuerpo) {
                    <span class="mt-0.5 block text-sm text-stone-500">{{ a.cuerpo }}</span>
                  }
                  <span class="mt-1 block text-xs text-stone-500">{{ tiempo(a) }}</span>
                </span>
                @if (tieneRuta(a)) {
                  <app-icono nombre="chevron" class="mt-1 h-4 w-4 text-stone-400" />
                }
              </button>
            </li>
          }
        </ul>
      }
    </app-hoja>
  `,
})
export class AvisosHojaComponent {
  protected readonly avisos = inject(AvisosService);
  protected readonly push = inject(PushService);
  private readonly haptica = inject(HapticaService);
  private readonly router = inject(Router);

  protected readonly marcando = signal(false);
  protected readonly fallo = signal<string | null>(null);
  private readonly ahora = signal(new Date());

  constructor() {
    // Cada vez que se abre, la hora de referencia ("hace 5 min") se pone al día y se borra el error anterior.
    effect(() => {
      if (!this.avisos.abierta()) return;
      untracked(() => {
        this.ahora.set(new Date());
        this.fallo.set(null);
      });
    });
  }

  protected retraso(i: number): number {
    return Math.min(i * 40, 320);
  }

  protected tiempo(a: Aviso): string {
    return tiempoRelativo(a.creado_en, this.ahora());
  }

  protected tieneRuta(a: Aviso): boolean {
    return rutaDeAviso(a) !== null;
  }

  protected async tocar(a: Aviso): Promise<void> {
    this.haptica.toque();
    const ruta = rutaDeAviso(a);
    if (ruta) {
      this.avisos.cerrar();
      void this.router.navigateByUrl(ruta);
    }
    try {
      await this.avisos.marcarLeido(a.id);
    } catch {
      if (!ruta) this.fallo.set('No se pudo marcar como leído. Revisá la señal y probá de nuevo.');
    }
  }

  protected async marcarTodo(): Promise<void> {
    this.haptica.toque();
    this.fallo.set(null);
    this.marcando.set(true);
    try {
      await this.avisos.marcarTodoLeido();
      this.haptica.exito();
    } catch {
      this.haptica.error();
      this.fallo.set('No se pudo marcar todo como leído. Revisá la señal y probá de nuevo.');
    } finally {
      this.marcando.set(false);
    }
  }

  protected reintentar(): void {
    this.haptica.toque();
    void this.avisos.recargar();
  }
}
