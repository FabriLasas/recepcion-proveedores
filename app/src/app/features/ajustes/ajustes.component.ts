import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { HapticaService } from '../../core/haptica.service';
import { INICIO_POR_ROL } from '../../core/modelos';
import { SesionService } from '../../core/sesion.service';
import { Tema, TemaService } from '../../core/tema.service';
import { VERSION_APP } from '../../version';

@Component({
  selector: 'app-ajustes',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mx-auto min-h-[100dvh] max-w-md px-5 pb-10">
      <header class="sticky top-0 z-10 -mx-5 flex items-center gap-2 bg-cream/90 px-3 py-3 backdrop-blur dark:bg-carbon/90">
        <button
          type="button"
          class="tocable flex h-11 w-11 items-center justify-center rounded-full text-2xl"
          aria-label="Volver"
          (click)="volver()"
        >
          &#8592;
        </button>
        <h1 class="text-xl">Ajustes</h1>
      </header>

      <section class="entrar mt-4">
        <h2 class="mb-2 px-1 text-sm font-bold text-stone-500">Cuenta</h2>
        <div class="rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5">
          <p class="text-lg font-bold">{{ usuario()?.nombre }}</p>
          <p class="text-sm text-stone-500">{{ rolTexto() }}</p>
          <button
            type="button"
            class="tocable mt-4 w-full rounded-xl border border-primary-600/40 py-3 font-semibold text-primary-600 dark:text-primary-300"
            [disabled]="saliendo()"
            (click)="salir()"
          >
            {{ saliendo() ? 'Saliendo…' : 'Cerrar sesión' }}
          </button>
        </div>
      </section>

      @if (nativo) {
      <section class="entrar mt-6" style="animation-delay: 50ms">
        <h2 class="mb-2 px-1 text-sm font-bold text-stone-500">Vibración</h2>
        <div class="flex items-center justify-between gap-4 rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5">
          <div>
            <p class="font-semibold" id="lbl-haptica">Vibración al tocar</p>
            <p class="text-sm text-stone-500">Un toque suave al marcar, guardar o cuando algo sale mal.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-labelledby="lbl-haptica"
            [attr.aria-checked]="haptica.activa()"
            class="relative h-8 w-14 shrink-0 rounded-full transition-colors"
            [class.bg-sage-600]="haptica.activa()"
            [class.bg-stone-400]="!haptica.activa()"
            (click)="haptica.establecer(!haptica.activa())"
          >
            <span
              class="absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow transition-transform"
              [class.translate-x-6]="haptica.activa()"
            ></span>
          </button>
        </div>
      </section>
      }

      <section class="entrar mt-6" style="animation-delay: 100ms">
        <h2 class="mb-2 px-1 text-sm font-bold text-stone-500">Tema</h2>
        <div role="radiogroup" aria-label="Tema" class="grid grid-cols-3 gap-1 rounded-2xl bg-stone-200 p-1 dark:bg-white/10">
          @for (op of temas; track op.valor) {
            <button
              type="button"
              role="radio"
              [attr.aria-checked]="temaActual() === op.valor"
              class="tocable rounded-xl py-2.5 text-sm font-semibold transition-colors"
              [class]="temaActual() === op.valor ? 'bg-white shadow-sm dark:bg-carbon' : ''"
              (click)="elegirTema(op.valor)"
            >
              {{ op.texto }}
            </button>
          }
        </div>
      </section>

      @if (usuario()?.rol === 'admin' && nativo) {
        <section class="entrar mt-6" style="animation-delay: 125ms">
          <h2 class="mb-2 px-1 text-sm font-bold text-stone-500">Diagnóstico</h2>
          <a
            routerLink="/admin/probar-lector"
            class="tocable flex items-center justify-between gap-4 rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5"
            (click)="haptica.toque()"
          >
            <div>
              <p class="font-semibold">Probar lector</p>
              <p class="text-sm text-stone-500">Escanear una factura y ver el QR, las filas y lo que propone.</p>
            </div>
            <span class="text-2xl text-stone-400" aria-hidden="true">&#8250;</span>
          </a>
        </section>
      }

      <section class="entrar mt-6" style="animation-delay: 150ms">
        <h2 class="mb-2 px-1 text-sm font-bold text-stone-500">Acerca de</h2>
        <div class="flex items-center justify-between rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5">
          <span class="font-semibold">Versión</span>
          <span class="text-stone-500">{{ version }}</span>
        </div>
      </section>
    </div>
  `,
})
export class AjustesComponent {
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly temaServicio = inject(TemaService);
  readonly haptica = inject(HapticaService);

  readonly version = VERSION_APP;
  /** En la versión web no hay vibración ni lector de facturas: esas secciones no se muestran. */
  readonly nativo = Capacitor.isNativePlatform();
  readonly usuario = this.sesion.usuario;
  readonly rolTexto = computed(() => (this.usuario()?.rol === 'admin' ? 'Administrador' : 'Receptor'));
  readonly temaActual = this.temaServicio.tema;
  readonly saliendo = signal(false);

  readonly temas: ReadonlyArray<{ valor: Tema; texto: string }> = [
    { valor: 'claro', texto: 'Claro' },
    { valor: 'oscuro', texto: 'Oscuro' },
    { valor: 'sistema', texto: 'Sistema' },
  ];

  elegirTema(tema: Tema): void {
    this.haptica.toque();
    this.temaServicio.establecer(tema);
  }

  volver(): void {
    this.haptica.toque();
    const u = this.usuario();
    if (window.history.length > 1) window.history.back();
    else void this.router.navigateByUrl(u ? INICIO_POR_ROL[u.rol] : '/login');
  }

  async salir(): Promise<void> {
    this.haptica.toque();
    this.saliendo.set(true);
    await this.sesion.salir();
    await this.router.navigateByUrl('/login', { replaceUrl: true });
  }
}
