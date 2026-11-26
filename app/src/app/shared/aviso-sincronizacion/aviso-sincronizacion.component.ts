import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterRender, computed, inject, signal } from '@angular/core';
import { ColaService } from '../../core/cola.service';
import { textoSinConexion } from '../../core/cola.logica';
import { HapticaService } from '../../core/haptica.service';
import { CLASE_BOTON_PELIGRO_LLENO, CLASE_BOTON_PRIMARIO, CLASE_BOTON_SECUNDARIO } from '../estilos';
import { HojaComponent } from '../hoja/hoja.component';

/**
 * Barras de la cola offline, arriba de todo:
 *  - "Sin conexión · N cambios por subir" mientras haya cambios sin subir y no se pueda llegar al servidor.
 *  - "Subiendo N cambios…" si hay red pero todavía se está mandando.
 *  - "No se pudo subir un cambio: …" + "Reintentar" + "Descartar este cambio" si un cambio falló 5 veces seguidas
 *    con un error desconocido (descartar pide confirmación en una hoja que dice qué se pierde y de qué entrega).
 *  - "La entrega de <proveedor> del <fecha> cambió, revisala" si el servidor rechazó cambios (p. ej. el admin
 *    reabrió la entrega).
 *  - "No se pudo guardar la cola en el teléfono…" si la cola no entró en el almacenamiento (una vez por apertura).
 * Las animaciones usan la clase global `entrar`, que se apaga con "reducir movimiento".
 */
@Component({
  selector: 'app-aviso-sincronizacion',
  standalone: true,
  imports: [HojaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Pegada arriba (debajo de la barra de estado) para que no se vaya con el scroll.
  host: { class: 'block sticky z-50', style: 'top: env(safe-area-inset-top, 0px)' },
  template: `
    @if (cola.avisoGuardado(); as aviso) {
      <div
        class="entrar flex items-center justify-between gap-3 bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white dark:bg-primary-700"
        role="alert"
      >
        <span>{{ aviso }}</span>
        <button
          type="button"
          class="tocable -my-1 shrink-0 rounded-full bg-white/20 px-3 py-1.5 font-bold"
          (click)="cerrarAvisoGuardado()"
        >
          Entendido
        </button>
      </div>
    }
    @if (cola.pendientes() > 0 && cola.errorSubida(); as error) {
      <div
        class="entrar flex flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white dark:bg-primary-700"
        role="alert"
      >
        <span class="min-w-0 flex-1 basis-48">{{ error }}</span>
        <span class="flex shrink-0 gap-2">
          <button
            type="button"
            class="tocable -my-1 rounded-full bg-white/20 px-3 py-1.5 font-bold"
            (click)="reintentar()"
          >
            Reintentar
          </button>
          @if (cola.trabado()) {
            <button
              type="button"
              class="tocable -my-1 rounded-full px-3 py-1.5 font-bold underline underline-offset-2"
              (click)="pedirDescarte()"
            >
              Descartar este cambio
            </button>
          }
        </span>
      </div>
    } @else if (cola.pendientes() > 0) {
      <div
        class="entrar flex items-center gap-3 px-4 py-2.5 text-sm font-semibold"
        [class]="cola.sinConexion() ? sinRed : subiendo"
        role="status"
        aria-live="polite"
      >
        <span class="h-2.5 w-2.5 shrink-0 rounded-full bg-current" [class.animate-pulse]="!cola.sinConexion()" aria-hidden="true"></span>
        <span>{{ texto() }}</span>
      </div>
    }
    @if (cola.avisoEntrega(); as aviso) {
      <div
        class="entrar flex items-center justify-between gap-3 bg-primary-100 px-4 py-2.5 text-sm font-semibold text-primary-800 dark:bg-primary-900 dark:text-primary-100"
        role="alert"
      >
        <span>{{ aviso }}</span>
        <button
          type="button"
          class="tocable -my-1 shrink-0 rounded-full px-3 py-1.5 font-bold underline underline-offset-2"
          (click)="entendido()"
        >
          Entendido
        </button>
      </div>
    }

    <!-- "Descartar este cambio": se confirma diciendo qué se pierde y de qué entrega -->
    <app-hoja [abierta]="descarte() !== null" titulo="¿Descartar este cambio?" (cerrar)="descarte.set(null)">
      <p class="mb-3">{{ descarte()?.texto }}</p>
      <p class="mb-5 text-sm text-stone-500">Lo demás que tengas por subir sigue en la cola.</p>
      @if (noSePudo()) {
        <p class="mb-4 rounded-xl bg-primary-100 p-3 text-sm font-semibold text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
          Justo se está intentando subir. Probá de nuevo en un momento.
        </p>
      }
      <div class="space-y-3">
        <button type="button" [class]="botonPeligro" (click)="confirmarDescarte()">Descartar</button>
        <button type="button" [class]="botonSecundario" (click)="descarte.set(null)">Seguir intentando</button>
      </div>
    </app-hoja>
  `,
})
export class AvisoSincronizacionComponent implements OnDestroy {
  readonly cola = inject(ColaService);
  private readonly haptica = inject(HapticaService);

  protected readonly sinRed = 'bg-stone-200 text-carbon dark:bg-stone-500/30 dark:text-cream';
  protected readonly subiendo = 'bg-sage-600 text-white dark:bg-sage-700';
  protected readonly botonPeligro = CLASE_BOTON_PELIGRO_LLENO;
  protected readonly botonSecundario = CLASE_BOTON_SECUNDARIO;

  /** La hoja de "Descartar este cambio" abierta (con el cambio y lo que se pierde), o null. */
  protected readonly descarte = signal<{ id: string; texto: string } | null>(null);
  protected readonly noSePudo = signal(false);

  protected readonly texto = computed(() => {
    const n = this.cola.pendientes();
    return this.cola.sinConexion() ? textoSinConexion(n) : `Subiendo ${n} ${n === 1 ? 'cambio' : 'cambios'}…`;
  });

  private readonly observador: ResizeObserver | null;

  constructor() {
    // Las cabeceras pegadas de cada pantalla (`sticky top-0`) se corren lo que mide la barra (ver styles.css).
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const medir = () => {
      const alto = Math.round(host.getBoundingClientRect().height);
      document.documentElement.style.setProperty(
        '--aviso-alto',
        alto > 0 ? `calc(env(safe-area-inset-top, 0px) + ${alto}px)` : '0px'
      );
    };
    afterRender(medir); // después de cada cambio de la barra
    this.observador = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(medir); // texto que se parte en dos líneas, giro
    this.observador?.observe(host);
  }

  ngOnDestroy(): void {
    this.observador?.disconnect();
    document.documentElement.style.removeProperty('--aviso-alto');
  }

  protected reintentar(): void {
    this.haptica.toque();
    this.cola.reintentarAhora();
  }

  protected pedirDescarte(): void {
    const t = this.cola.trabado();
    const texto = t ? this.cola.textoDescarte(t.id) : null;
    if (!t || !texto) return;
    this.haptica.toque();
    this.noSePudo.set(false);
    this.descarte.set({ id: t.id, texto });
  }

  protected confirmarDescarte(): void {
    const d = this.descarte();
    if (!d) return;
    if (!this.cola.cambios().some((c) => c.id === d.id)) {
      this.descarte.set(null); // mientras tanto subió: no hay nada que descartar
      return;
    }
    if (!this.cola.descartarCambio(d.id)) {
      this.haptica.error();
      this.noSePudo.set(true);
      return;
    }
    this.descarte.set(null);
  }

  protected cerrarAvisoGuardado(): void {
    this.haptica.toque();
    this.cola.cerrarAvisoGuardado();
  }

  protected entendido(): void {
    this.haptica.toque();
    this.cola.descartarAviso();
  }
}
