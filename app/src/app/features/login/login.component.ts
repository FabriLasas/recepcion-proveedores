import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { ErrorApp } from '../../core/supabase';
import { HapticaService } from '../../core/haptica.service';
import { INICIO_POR_ROL } from '../../core/modelos';
import { SesionService } from '../../core/sesion.service';
import { VERSION_APP } from '../../version';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-6 py-10">
      <header class="entrar mb-10">
        <img src="logo.png" alt="" width="96" height="96" class="mb-5 h-24 w-24 rounded-[1.4rem] shadow-lg shadow-amber-500/30" />

        <h1 class="text-3xl leading-tight">Recepción de Proveedores</h1>
        <p class="mt-2 text-stone-500">{{ nativo ? 'Entrá con tu usuario y tu clave.' : 'Versión web para el administrador: cargá las entregas desde la compu.' }}</p>
      </header>

      <form
        class="entrar space-y-4"
        style="animation-delay: 60ms"
        (ngSubmit)="entrar()"
      >
        <div [class.sacudir]="sacudida()" (animationend)="alTerminarAnimacion($event)" class="space-y-4">
        <div>
          <label for="usuario" class="mb-1.5 block text-sm font-semibold">Usuario</label>
          <input
            id="usuario"
            name="usuario"
            type="text"
            inputmode="text"
            autocomplete="username"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint="next"
            class="w-full rounded-xl border border-stone-300 bg-white px-4 py-3.5 text-base outline-none transition focus:border-marca-500 focus:ring-2 focus:ring-marca-500/30 dark:border-stone-500/40 dark:bg-white/5"
            [ngModel]="usuario()"
            (ngModelChange)="usuario.set($event); error.set(null)"
            [disabled]="cargando()"
            required
          />
        </div>

        <div>
          <label for="clave" class="mb-1.5 block text-sm font-semibold">Clave</label>
          <div class="relative">
            <input
              id="clave"
              name="clave"
              [type]="verClave() ? 'text' : 'password'"
              autocomplete="current-password"
              autocapitalize="none"
              autocorrect="off"
              spellcheck="false"
              enterkeyhint="go"
              class="w-full rounded-xl border border-stone-300 bg-white py-3.5 pl-4 pr-20 text-base outline-none transition focus:border-marca-500 focus:ring-2 focus:ring-marca-500/30 dark:border-stone-500/40 dark:bg-white/5"
              [ngModel]="clave()"
              (ngModelChange)="clave.set($event); error.set(null)"
              [disabled]="cargando()"
              required
            />
            <button
              type="button"
              class="tocable absolute inset-y-0 right-0 px-4 text-sm font-semibold text-marca-700 dark:text-marca-300"
              [attr.aria-pressed]="verClave()"
              (click)="alternarClave()"
            >
              {{ verClave() ? 'Ocultar' : 'Ver' }}
            </button>
          </div>
        </div>
        </div>

        @if (error(); as msg) {
          <p role="alert" class="entrar rounded-xl bg-primary-50 px-4 py-3 text-sm font-medium text-primary-700 dark:bg-primary-900/40 dark:text-primary-200">
            {{ msg }}
          </p>
        }

        <button
          type="submit"
          class="tocable flex w-full items-center justify-center gap-2 rounded-xl bg-marca-600 px-4 py-4 text-base font-bold text-white shadow-md shadow-marca-600/25 disabled:opacity-60"
          [disabled]="cargando() || !usuario().trim() || !clave()"
        >
          @if (cargando()) {
            <span class="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true"></span>
            Entrando…
          } @else {
            Entrar
          }
        </button>
      </form>

      <p class="mt-10 text-center text-xs text-stone-500">Versión {{ version }}</p>
    </main>
  `,
})
export class LoginComponent {
  /** En la compu (versión web) el login aclara que es para el administrador. */
  protected readonly nativo = Capacitor.isNativePlatform();
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly haptica = inject(HapticaService);

  readonly version = VERSION_APP;
  readonly usuario = signal('');
  readonly clave = signal('');
  readonly verClave = signal(false);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly sacudida = signal(false);

  alTerminarAnimacion(e: AnimationEvent): void {
    // solo el sacudón de este contenedor (no la entrada del mensaje de error, que burbujea)
    if (e.target === e.currentTarget) this.sacudida.set(false);
  }

  alternarClave(): void {
    this.haptica.toque();
    this.verClave.update((v) => !v);
  }

  async entrar(): Promise<void> {
    if (this.cargando() || !this.usuario().trim() || !this.clave()) return;
    this.cargando.set(true);
    this.error.set(null);
    try {
      await this.sesion.entrar(this.usuario(), this.clave());
      this.haptica.exito();
      const u = this.sesion.usuario();
      // replaceUrl: el "atrás" desde el inicio sale de la app en vez de volver al login.
      await this.router.navigateByUrl(u ? INICIO_POR_ROL[u.rol] : '/', { replaceUrl: true });
    } catch (e) {
      this.haptica.error();
      this.error.set(e instanceof ErrorApp ? e.mensaje : 'No se pudo iniciar sesión. Probá de nuevo.');
      this.sacudida.set(true);
    } finally {
      this.cargando.set(false);
    }
  }
}
