import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AvisosService } from '../../../core/avisos.service';
import { etiquetaCampanita, textoContador } from '../../../core/avisos.logica';
import { HapticaService } from '../../../core/haptica.service';
import { IconoComponent } from '../../../shared/icono/icono.component';
import { AvisosHojaComponent } from '../avisos/avisos-hoja.component';

/**
 * Barra de abajo del administrador: Entregas · Historial · Proveedores · Avisos. Avisos abre la hoja de avisos (que va
 * acá mismo, así se abre desde las dos pantallas) y muestra cuántos hay sin leer. Las pantallas que la usan
 * dejan lugar abajo (`pb-28`) y lo que flota va por encima (4rem de la barra + el borde seguro de Android).
 */
@Component({
  selector: 'app-barra-admin',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, IconoComponent, AvisosHojaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav
      class="fixed inset-x-0 bottom-0 z-30 border-t border-black/5 bg-white/95 backdrop-blur dark:border-white/10 dark:bg-[#1f1e1d]/95"
      style="padding-bottom: env(safe-area-inset-bottom, 0px)"
      aria-label="Secciones"
    >
      <div class="mx-auto grid h-16 max-w-md grid-cols-4 md:max-w-3xl">
        <a
          routerLink="/admin"
          routerLinkActive
          #entregas="routerLinkActive"
          [routerLinkActiveOptions]="{ exact: true }"
          [class]="tab + (entregas.isActive && !avisos.abierta() ? activa : inactiva)"
          [attr.aria-current]="entregas.isActive ? 'page' : null"
          (click)="haptica.toque()"
        >
          <app-icono nombre="entregas" class="h-6 w-6" />
          Entregas
        </a>
        <a
          routerLink="/admin/historial"
          routerLinkActive
          #historial="routerLinkActive"
          [routerLinkActiveOptions]="{ exact: true }"
          [class]="tab + (historial.isActive && !avisos.abierta() ? activa : inactiva)"
          [attr.aria-current]="historial.isActive ? 'page' : null"
          (click)="haptica.toque()"
        >
          <app-icono nombre="historial" class="h-6 w-6" />
          Historial
        </a>
        <a
          routerLink="/admin/proveedores"
          routerLinkActive
          #proveedores="routerLinkActive"
          [routerLinkActiveOptions]="{ exact: true }"
          [class]="tab + (proveedores.isActive && !avisos.abierta() ? activa : inactiva)"
          [attr.aria-current]="proveedores.isActive ? 'page' : null"
          (click)="haptica.toque()"
        >
          <app-icono nombre="proveedores" class="h-6 w-6" />
          Proveedores
        </a>
        <button type="button" [class]="tab + (avisos.abierta() ? activa : inactiva)" [attr.aria-label]="etiqueta()" (click)="abrirAvisos()">
          <span class="relative flex">
            <app-icono nombre="campana" class="h-6 w-6" />
            @for (n of contador(); track n) {
              <span
                class="badge-pop absolute -right-2.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary-600 px-1 text-[11px] font-bold leading-none text-white ring-2 ring-white dark:bg-primary-500 dark:ring-[#1f1e1d]"
                aria-hidden="true"
                >{{ texto(n) }}</span
              >
            }
          </span>
          Avisos
        </button>
      </div>
    </nav>
    <app-avisos-hoja />
  `,
})
export class BarraAdminComponent {
  protected readonly avisos = inject(AvisosService);
  protected readonly haptica = inject(HapticaService);

  protected readonly tab = 'tocable flex flex-col items-center justify-center gap-0.5 text-xs font-bold ';
  protected readonly activa = 'text-marca-700 dark:text-marca-300';
  protected readonly inactiva = 'text-stone-500';

  protected readonly etiqueta = computed(() => etiquetaCampanita(this.avisos.noLeidos()));
  /** Un solo elemento mientras haya no leídos (para que @for lo recree y el globito haga "pop" al cambiar). */
  protected readonly contador = computed(() => (this.avisos.noLeidos() > 0 ? [this.avisos.noLeidos()] : []));
  protected readonly texto = textoContador;

  protected abrirAvisos(): void {
    this.haptica.toque();
    this.avisos.abrir();
  }
}
