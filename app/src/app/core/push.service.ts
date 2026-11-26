import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { rutaDeNotificacion } from './avisos.logica';
import { AvisosService } from './avisos.service';
import { HapticaService } from './haptica.service';
import { SesionService } from './sesion.service';
import { supabase } from './supabase';

export type PermisoPush = 'sin_pedir' | 'concedido' | 'denegado' | 'no_disponible' | 'sin_firebase' | 'error';

/** Plugin nativo propio (app/android/.../ConfigPushPlugin.java): ¿el APK trae google-services.json? */
interface ConfigPushPlugin {
  firebaseListo(): Promise<{ listo: boolean }>;
}
const ConfigPush = registerPlugin<ConfigPushPlugin>('ConfigPush');

/**
 * Canales de Android (ids que usa la Edge Function `notificar`). Android no deja cambiar un canal ya
 * creado: si se quiere otro sonido o importancia, hay que usar otro id.
 *  - recepcion: "llegó bien", silencioso (importancia 2 = baja, sin sonido).
 *  - problemas: faltantes, problemas y diferencias, con el sonido por defecto (importancia 4 = alta).
 *  - entregas: al receptor, cuando el admin carga o cambia una entrega (importancia 4 = alta).
 */
const CANALES = [
  {
    id: 'recepcion',
    name: 'Recepción',
    description: 'Productos que llegaron bien y entregas cerradas sin diferencias',
    importance: 2 as const,
    vibration: false,
  },
  {
    id: 'problemas',
    name: 'Problemas',
    description: 'Faltantes, problemas con la entrega y cierres con diferencias',
    importance: 4 as const,
    vibration: true,
  },
  {
    id: 'entregas',
    name: 'Cambios en las entregas',
    description: 'El administrador cargó, cambió, canceló o reabrió una entrega',
    importance: 4 as const,
    vibration: true,
  },
];

/**
 * Notificaciones push (Firebase Cloud Messaging vía @capacitor/push-notifications).
 *
 * Para los dos roles y solo en el teléfono (en el navegador no hace nada): el admin recibe lo que pasa en
 * la recepción; el receptor, cuando el admin carga, cambia, cancela o reabre una entrega. Pasos de `iniciar`: crea los
 * canales, pide el permiso (Android 13+), registra el teléfono y guarda su token en `dispositivos`.
 * Tocar una notificación abre la entrega. Al cerrar sesión se borra el token de este teléfono.
 *
 * Nada de acá puede romper la app: si falta la configuración de Firebase (`google-services.json`) o algo
 * falla, se anota en el log y la app sigue (los avisos igual aparecen en la campanita). Ojo: sin esa
 * configuración, `register()` y `unregister()` del plugin NO devuelven un error: tiran una excepción en
 * el hilo de plugins de Capacitor y la app se cierra. Por eso antes se pregunta al código nativo
 * (`ConfigPush.firebaseListo`) y, si no está, no se llama a nada de Firebase.
 */
@Injectable({ providedIn: 'root' })
export class PushService {
  private readonly router = inject(Router);
  private readonly sesion = inject(SesionService);
  private readonly haptica = inject(HapticaService);
  private readonly avisos = inject(AvisosService);

  private readonly _permiso = signal<PermisoPush>('sin_pedir');
  /** Para explicarle al admin por qué no le suena el teléfono. */
  readonly permiso = this._permiso.asReadonly();

  private usuarioId: string | null = null;
  private token: string | null = null;
  private escuchando = false;

  constructor() {
    // Al salir a mano: borrar el token mientras todavía hay sesión (después la base no deja).
    this.sesion.alSalir(() => this.detener());
  }

  /** Arranca el push para este usuario. Se puede llamar más de una vez; nunca lanza ni bloquea el login. */
  async iniciar(usuarioId: string): Promise<void> {
    if (this.usuarioId === usuarioId && this.escuchando) return;
    this.usuarioId = usuarioId;
    if (!Capacitor.isNativePlatform()) {
      this._permiso.set('no_disponible');
      return;
    }
    try {
      if (!(await this.firebaseListo())) {
        this._permiso.set('sin_firebase');
        console.warn('[push] este APK no trae google-services.json: sin push (la campanita anda igual)');
        return;
      }
      await this.escuchar();
      await this.crearCanales();
      if (this.usuarioId !== usuarioId) return; // se cerró la sesión mientras tanto

      let estado = (await PushNotifications.checkPermissions()).receive;
      if (estado.startsWith('prompt')) estado = (await PushNotifications.requestPermissions()).receive;
      // El diálogo del permiso puede quedar abierto un rato: si mientras tanto se cerró la sesión, no se registra.
      if (this.usuarioId !== usuarioId) return;
      if (estado !== 'granted') {
        this._permiso.set('denegado');
        return;
      }
      this._permiso.set('concedido');
      // El token llega por el evento `registration`. Sin google-services.json esto falla acá o en
      // `registrationError`: se anota y se sigue.
      await PushNotifications.register();
    } catch (e) {
      this._permiso.set('error');
      console.warn('[push] no se pudo activar el push:', e);
    }
  }

  /** Cierra sesión: borra el token de este teléfono (ya no recibe los avisos de este usuario). */
  async detener(): Promise<void> {
    const token = this.token;
    const habiaUsuario = this.usuarioId !== null;
    this.usuarioId = null;
    this.token = null;
    if (!habiaUsuario || !Capacitor.isNativePlatform()) return;
    try {
      if (token) {
        const { error } = await supabase.from('dispositivos').delete().eq('token_fcm', token);
        if (error) console.warn('[push] no se pudo borrar el token:', error.message);
      }
      // Solo si hubo token (o sea, Firebase estaba configurado): sin configuración, unregister() cierra la app.
      if (token) await PushNotifications.unregister(); // el teléfono deja de recibir hasta el próximo login
    } catch (e) {
      console.warn('[push] no se pudo dar de baja el push:', e);
    }
  }

  private async firebaseListo(): Promise<boolean> {
    try {
      return (await ConfigPush.firebaseListo()).listo === true;
    } catch {
      return false; // sin poder confirmarlo, es más seguro no tocar Firebase
    }
  }

  private async escuchar(): Promise<void> {
    if (this.escuchando) return;
    this.escuchando = true;
    try {
      await PushNotifications.addListener('registration', (t) => {
        this.token = t.value;
        void this.guardarToken(t.value);
      });
      await PushNotifications.addListener('registrationError', (e) => {
        this._permiso.set('error');
        console.warn('[push] registro falló (¿falta google-services.json?):', e.error);
      });
      // App abierta: Android no muestra la notificación, pero la campanita se actualiza sola (Realtime).
      await PushNotifications.addListener('pushNotificationReceived', () => {
        this.haptica.alerta();
        void this.avisos.recargar();
      });
      // Tocar la notificación (con la app abierta, en segundo plano o cerrada) abre la entrega.
      await PushNotifications.addListener('pushNotificationActionPerformed', (accion) => {
        const ruta = rutaDeNotificacion(accion.notification.data, this.sesion.usuario()?.rol ?? 'admin');
        if (ruta) void this.router.navigateByUrl(ruta);
      });
    } catch (e) {
      this.escuchando = false; // que el próximo intento vuelva a probar
      throw e;
    }
  }

  private async crearCanales(): Promise<void> {
    for (const canal of CANALES) {
      try {
        await PushNotifications.createChannel(canal);
      } catch (e) {
        console.warn(`[push] no se pudo crear el canal ${canal.id}:`, e);
      }
    }
  }

  /** Un teléfono = una fila (token único). Si el token ya estaba, se reasigna a este usuario. */
  private async guardarToken(token: string): Promise<void> {
    const usuarioId = this.usuarioId;
    if (!usuarioId) return;
    try {
      const { error } = await supabase
        .from('dispositivos')
        .upsert({ usuario_id: usuarioId, token_fcm: token, actualizado_en: new Date().toISOString() }, { onConflict: 'token_fcm' });
      if (error) console.warn('[push] no se pudo guardar el token:', error.message);
    } catch (e) {
      console.warn('[push] no se pudo guardar el token:', e);
    }
  }
}
