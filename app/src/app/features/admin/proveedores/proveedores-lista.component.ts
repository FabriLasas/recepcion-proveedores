import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatalogoService } from '../../../core/catalogo.service';
import { formatearCuit } from '../../../core/catalogo.logica';
import type { Proveedor } from '../../../core/dominio';
import { ErrorApp, interpretarError } from '../../../core/errores';
import { HapticaService } from '../../../core/haptica.service';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { PullRefreshComponent } from '../../../shared/pull-refresh/pull-refresh.component';
import { BarraAdminComponent } from '../barra-admin/barra-admin.component';

/** Lista de proveedores: de acá se entra a cada uno (datos y catálogo) o se da de alta uno nuevo. */
@Component({
  selector: 'app-proveedores-lista',
  standalone: true,
  imports: [RouterLink, BarraAdminComponent, IconoComponent, PullRefreshComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-pull-refresh [refrescando]="cargando()" (refrescar)="cargar()">
      <div class="mx-auto min-h-[100dvh] max-w-md px-5 pb-28 pt-6 md:max-w-3xl">
        <header class="entrar mb-6 flex items-center justify-between gap-3">
          <h1 class="text-2xl">Proveedores</h1>
          <a
            routerLink="/admin/proveedores/nuevo"
            class="tocable flex h-11 items-center gap-1.5 rounded-full bg-marca-600 pl-3 pr-4 text-sm font-bold text-white dark:bg-marca-500"
            (click)="haptica.toque()"
          >
            <app-icono nombre="mas" class="h-5 w-5" />
            Nuevo
          </a>
        </header>

        @if (error(); as e) {
          <div class="entrar mb-5 flex items-start justify-between gap-3 rounded-2xl bg-primary-100 p-4 text-sm text-primary-900 dark:bg-primary-900/40 dark:text-primary-100" role="alert">
            <span>{{ e.mensaje }}</span>
            <button type="button" class="tocable shrink-0 rounded-full bg-white/60 px-3 py-1.5 font-bold dark:bg-white/10" (click)="cargar()">Reintentar</button>
          </div>
        }

        @if (!cargada() && !error()) {
          <div class="space-y-3" aria-busy="true" aria-label="Cargando proveedores">
            @for (n of [1, 2, 3]; track n) {
              <div class="h-[72px] animate-pulse rounded-2xl bg-stone-200/70 dark:bg-white/5"></div>
            }
          </div>
        } @else if (cargada() && lista().length === 0) {
          <div class="entrar rounded-2xl bg-white p-6 text-center shadow-sm dark:bg-white/5">
            <p class="font-display text-lg font-extrabold">Todavía no hay proveedores</p>
            <p class="mt-1 text-stone-500">Cargá el primero con el botón Nuevo y después sus productos.</p>
          </div>
        } @else {
          <ul class="space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0">
            @for (p of lista(); track p.id; let i = $index) {
              <li class="entrar" [style.animation-delay.ms]="retraso(i)">
                <a
                  [routerLink]="['/admin/proveedores', p.id]"
                  class="tocable flex items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5"
                  (click)="haptica.toque()"
                >
                  <div class="min-w-0">
                    <p class="truncate text-base font-bold">{{ p.nombre }}</p>
                    <p class="truncate text-sm text-stone-500">
                      {{ p.cuit ? 'CUIT ' + cuit(p.cuit) : 'Sin CUIT' }}@if (p.telefono) { · {{ p.telefono }} }
                    </p>
                  </div>
                  <app-icono nombre="chevron" class="h-5 w-5 text-stone-400" />
                </a>
              </li>
            }
          </ul>
        }
      </div>
    </app-pull-refresh>

    <app-barra-admin />
  `,
})
export class ProveedoresListaComponent implements OnInit {
  private readonly catalogo = inject(CatalogoService);
  protected readonly haptica = inject(HapticaService);

  protected readonly cargando = signal(false);
  protected readonly cargada = signal(false);
  protected readonly error = signal<ErrorApp | null>(null);
  private readonly proveedores = signal<Proveedor[]>([]);
  protected readonly lista = computed(() => this.proveedores().filter((p) => p.activo));

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      this.proveedores.set(await this.catalogo.proveedores());
      this.error.set(null);
      this.cargada.set(true);
    } catch (e) {
      this.error.set(interpretarError(e));
      this.haptica.error();
    } finally {
      this.cargando.set(false);
    }
  }

  protected cuit(c: string): string {
    return formatearCuit(c);
  }

  protected retraso(i: number): number {
    return Math.min(i * 45, 400);
  }
}
