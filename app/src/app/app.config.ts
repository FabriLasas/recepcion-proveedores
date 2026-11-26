import { APP_INITIALIZER, ApplicationConfig, inject, provideZoneChangeDetection } from '@angular/core';
import { provideRouter, withRouterConfig } from '@angular/router';
import { routes } from './app.routes';
import { SesionService } from './core/sesion.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    // 'computed': si un guard cancela un "atrás", el historial vuelve a su lugar.
    provideRouter(routes, withRouterConfig({ canceledNavigationResolution: 'computed' })),
    // Recupera la sesión guardada antes de mostrar nada (los guards también la esperan).
    { provide: APP_INITIALIZER, multi: true, useFactory: () => { const s = inject(SesionService); return () => s.restaurar(); } },
  ],
};
