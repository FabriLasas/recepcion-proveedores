import { Component, computed, effect, inject, untracked } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { AtrasService } from './core/atras.service';
import { AvisosService } from './core/avisos.service';
import { ColaService } from './core/cola.service';
import { PushService } from './core/push.service';
import { SesionService } from './core/sesion.service';
import { TemaService } from './core/tema.service';
import { VersionService } from './core/version.service';
import { AvisoSincronizacionComponent } from './shared/aviso-sincronizacion/aviso-sincronizacion.component';
import { AvisoVersionComponent } from './shared/aviso-version/aviso-version.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, AvisoSincronizacionComponent, AvisoVersionComponent],
  template: `
    <app-aviso-sincronizacion />
    <app-aviso-version />
    <router-outlet />
  `,
})
export class AppComponent {
  constructor() {
    inject(TemaService); // aplica el tema guardado apenas abre la app
    inject(AtrasService).iniciar();
    inject(ColaService).iniciar(); // retoma lo que haya quedado sin subir

    const usuario = inject(SesionService).usuario;
    const push = inject(PushService);
    const avisos = inject(AvisosService);
    const version = inject(VersionService);
    // Se miran los ids (no el objeto): el efecto corre solo cuando entra o sale alguien, no en cada refresco del perfil.
    const adminId = computed(() => (usuario()?.rol === 'admin' ? usuario()!.id : null));
    const logueadoId = computed(() => usuario()?.id ?? null);

    // Solo el administrador: campanita (avisos en vivo). Nada de esto frena el login ni la app si falla.
    effect(() => {
      const id = adminId();
      untracked(() => (id ? avisos.iniciar(id) : avisos.detener()));
    });
    // Push para los dos roles: el admin recibe lo de la recepción; el receptor, los cambios en las entregas.
    effect(() => {
      const id = logueadoId();
      untracked(() => void (id ? push.iniciar(id) : push.detener()));
    });
    // Cualquier rol, en el teléfono: aviso de versión nueva (la versión web no se actualiza con el APK).
    const nativo = Capacitor.isNativePlatform();
    effect(() => {
      const id = logueadoId();
      untracked(() => (id && nativo ? version.iniciar() : version.detener()));
    });
  }
}
