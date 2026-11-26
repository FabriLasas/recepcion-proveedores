import { Routes } from '@angular/router';
import { guardAdmin, guardInicio, guardLogin, guardReceptor, guardSesion } from './core/guards';

export const routes: Routes = [
  // Cada uno a lo suyo: admin → /admin, receptor → /receptor, anónimo → /login.
  { path: '', pathMatch: 'full', canActivate: [guardInicio], children: [] },
  {
    path: 'login',
    canActivate: [guardLogin],
    loadComponent: () => import('./features/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'admin',
    canActivate: [guardAdmin],
    children: [
      { path: '', loadComponent: () => import('./features/admin/inicio/inicio.component').then((m) => m.InicioAdminComponent) },
      {
        path: 'historial',
        loadComponent: () => import('./features/admin/historial/historial.component').then((m) => m.HistorialComponent),
      },
      {
        path: 'proveedores',
        loadComponent: () => import('./features/admin/proveedores/proveedores-lista.component').then((m) => m.ProveedoresListaComponent),
      },
      // 'nuevo' va antes que ':id' para que no se lo tome por un id.
      {
        path: 'proveedores/nuevo',
        loadComponent: () => import('./features/admin/proveedores/proveedor.component').then((m) => m.ProveedorComponent),
      },
      {
        path: 'proveedores/:id',
        loadComponent: () => import('./features/admin/proveedores/proveedor.component').then((m) => m.ProveedorComponent),
      },
      {
        path: 'entregas/nueva',
        loadComponent: () => import('./features/admin/entrega-form/entrega-form.component').then((m) => m.EntregaFormComponent),
      },
      {
        path: 'entregas/:id/editar',
        loadComponent: () => import('./features/admin/entrega-form/entrega-form.component').then((m) => m.EntregaFormComponent),
      },
      {
        path: 'entregas/:id',
        loadComponent: () => import('./features/admin/entrega-detalle/entrega-detalle.component').then((m) => m.EntregaDetalleComponent),
      },
      // Diagnóstico del lector de facturas (OCR + QR en el teléfono), desde Ajustes.
      {
        path: 'probar-lector',
        loadComponent: () => import('./features/admin/probar-lector/probar-lector.component').then((m) => m.ProbarLectorComponent),
      },
    ],
  },
  {
    path: 'receptor',
    canActivate: [guardReceptor],
    children: [
      { path: '', loadComponent: () => import('./features/receptor/hoy/hoy.component').then((m) => m.HoyComponent) },
      {
        path: 'entrega/:id',
        loadComponent: () => import('./features/receptor/recepcion/recepcion.component').then((m) => m.RecepcionComponent),
      },
      // Cierre: escanear la factura, confirmarla (con la carga a mano de lo que falte), comparar y cerrar.
      {
        path: 'entrega/:id/cierre',
        loadComponent: () => import('./features/receptor/cierre/cierre.component').then((m) => m.CierreComponent),
      },
    ],
  },
  // El receptor que entra a la versión web: la recepción se hace solo desde la app del teléfono.
  {
    path: 'solo-telefono',
    canActivate: [guardSesion],
    loadComponent: () => import('./features/solo-telefono/solo-telefono.component').then((m) => m.SoloTelefonoComponent),
  },
  {
    path: 'ajustes',
    canActivate: [guardSesion],
    loadComponent: () => import('./features/ajustes/ajustes.component').then((m) => m.AjustesComponent),
  },
  { path: '**', redirectTo: '' },
];
