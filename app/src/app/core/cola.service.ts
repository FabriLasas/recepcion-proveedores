import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { App } from '@capacitor/app';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Network } from '@capacitor/network';
import {
  AVISO_GUARDADO_INICIAL,
  Cambio,
  CambioDescartado,
  CambioNuevo,
  InfoEntrega,
  TEXTO_COLA_SIN_GUARDAR,
  aDescartar,
  alcanceDescarte,
  cambioTrabado,
  cerrarAvisoGuardado,
  EstadoLocal,
  ItemMarcable,
  archivosDe,
  clasificarError,
  codigoPorTimeout,
  contarFalla,
  cuentaComoFalla,
  delUsuario,
  encolar,
  estadoLocal as aplicarCola,
  proximoIntento,
  rechazoDeArchivo,
  resolver,
  rutaFoto,
  rutasPaginas,
  siguiente,
  textoDescartarCambio,
  textoEntregaCambio,
  textoErrorSubida,
  toca,
  trasGuardarCola,
  yaExiste,
} from './cola.logica';
import { escribirConLugar, limpiarCache } from './cache.logica';
import { CacheService } from './cache.service';
import { CatalogoService } from './catalogo.service';
import { ErrorApp, MENSAJES, interpretarError } from './errores';
import { HapticaService } from './haptica.service';
import { SesionService } from './sesion.service';
import { ejecutar, supabase } from './supabase';

const CLAVE_COLA = 'recepcion_cola';
const CLAVE_DESCARTADOS = 'recepcion_cola_descartados';
/** Cada cuánto se reintenta aunque no haya pasado nada (red que vuelve sin avisar, servidor que se recupera). */
const REINTENTO_MS = 2 * 60 * 1000;
/** Tope para un envío: sin señal real un fetch puede colgarse y trabar la cola. Pasado el tiempo, se reintenta. */
const LIMITE_ENVIO_MS = 90 * 1000;
/** Cuántos descartados se guardan como mucho (los avisa la barra; los usan Hoy y la recepción para no plegarlos). */
const MAXIMO_DESCARTADOS = 200;

/** El storage no dejó subir un archivo (RLS o "not found"): puede ser que la entrega ya no exista. */
class RechazoDeArchivo extends Error {
  constructor(readonly error: ErrorApp) {
    super(error.mensaje);
    this.name = 'RechazoDeArchivo';
  }
}

/** UUID v4 (la base usa uuid para `id_cliente`). */
export function nuevoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Cola offline. Toda acción del receptor (marcar un renglón, reportar un problema, cargar una
 * factura, cerrar la entrega) entra acá primero y se manda en orden apenas hay red.
 *
 *  - Persiste en localStorage (`recepcion_cola`); fotos y páginas, en `Directory.Data` del teléfono.
 *    Los archivos se borran cuando el cambio se confirma (o se descarta).
 *  - Procesa al agregar, al volver la red, al volver la app al frente y cada 2 minutos. Esos disparadores
 *    respetan la espera creciente de un cambio que viene fallando; solo "Reintentar" se la salta. Mientras
 *    una entrega espera, las demás siguen subiendo (ver `siguiente`). Desde la 5.ª falla seguida, la barra
 *    ofrece "Descartar este cambio" (`descartarCambio`).
 *  - Cada cambio lleva el `usuario_id` de quien lo hizo y solo se manda con ese usuario en sesión.
 *  - Cada envío es idempotente (`id_cliente` en la base, nombres de archivo deterministas), así que
 *    reintentar tras un corte a mitad de camino no duplica nada.
 */
@Injectable({ providedIn: 'root' })
export class ColaService {
  private readonly sesion = inject(SesionService);
  private readonly haptica = inject(HapticaService);
  private readonly catalogo = inject(CatalogoService);
  private readonly cache = inject(CacheService);

  private readonly _cambios = signal<Cambio[]>(this.leer(CLAVE_COLA));
  /** La cola tal como está (para pintar el estado optimista). */
  readonly cambios = this._cambios.asReadonly();
  /** Cuántos cambios del usuario en sesión faltan subir. */
  readonly pendientes = computed(() => {
    const u = this.sesion.usuario();
    return u ? delUsuario(this._cambios(), u.id).length : 0;
  });

  private readonly _descartados = signal<CambioDescartado[]>(this.leer(CLAVE_DESCARTADOS));
  /**
   * Cambios que salieron de la cola sin subir: los que rechazó el servidor (p. ej. la entrega se cerró o se
   * reabrió: hay que revisarlos) y los que el receptor descartó a mano.
   */
  readonly descartados = this._descartados.asReadonly();
  /** "La entrega de <proveedor> del <fecha> cambió, revisala" si el servidor rechazó algo; si no, null. */
  readonly avisoEntrega = computed(() => textoEntregaCambio(this._descartados()));

  private readonly _conRed = signal(true);
  private readonly _fallaRed = signal(false);
  /** true si no hay red, o el último intento de subir no llegó al servidor. */
  readonly sinConexion = computed(() => !this._conRed() || this._fallaRed());

  /** Fallas seguidas por cambio (en memoria: al reabrir la app se vuelve a empezar). */
  private readonly _fallas = signal<Record<string, number>>({});
  /** El último error de cada cambio que viene fallando (se cambia junto con `_fallas`). */
  private readonly mensajes = new Map<string, string>();

  /** El cambio del usuario en sesión que falló 5 veces seguidas o más (error desconocido o de permiso), o null. */
  readonly trabado = computed(() => {
    const u = this.sesion.usuario();
    return u ? cambioTrabado(this._cambios(), this._fallas(), u.id) : null;
  });
  /** "No se pudo subir un cambio: …" para el cambio trabado (con señal); si no, null. */
  readonly errorSubida = computed(() => {
    const t = this.trabado();
    if (!t || this.sinConexion()) return null;
    return textoErrorSubida(this.mensajes.get(t.id) ?? MENSAJES.desconocido);
  });

  private readonly _avisoGuardado = signal(AVISO_GUARDADO_INICIAL);
  /** "No se pudo guardar la cola en el teléfono…" si la cola no entró ni vaciando la caché (una vez por apertura); si no, null. */
  readonly avisoGuardado = computed(() => (this._avisoGuardado().visible ? TEXTO_COLA_SIN_GUARDAR : null));

  /** Hora (ms) antes de la cual los disparadores automáticos no reintentan ese cambio. */
  private readonly espera = new Map<string, number>();
  private reloj: ReturnType<typeof setTimeout> | null = null;

  private procesando = false;
  /** Llegó un disparador mientras se estaba procesando: al terminar se da otra vuelta ('forzar' = fue "Reintentar"). */
  private otraVuelta: boolean | 'forzar' = false;
  private enVuelo: string | null = null;
  private iniciada = false;

  constructor() {
    // Apenas hay un usuario (al abrir la app o después de loguearse), se manda lo que haya quedado.
    effect(() => {
      if (this.sesion.usuario()) untracked(() => void this.procesar());
    });
  }

  /** Engancha los disparadores (red, app al frente, reloj). Se llama una vez al abrir la app. */
  iniciar(): void {
    if (this.iniciada) return;
    this.iniciada = true;

    Network.getStatus()
      .then((s) => this._conRed.set(s.connected))
      .catch(() => undefined);
    void Network.addListener('networkStatusChange', (s) => {
      this._conRed.set(s.connected);
      if (s.connected) void this.procesar();
    }).catch(() => undefined);

    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void this.procesar();
    }).catch(() => undefined);

    setInterval(() => void this.procesar(), REINTENTO_MS);
    void this.procesar();
  }

  /** Mete un cambio en la cola y trata de mandarlo ya. La pantalla no espera: ve el estado optimista. */
  agregar(nuevo: CambioNuevo): void {
    const usuario = this.sesion.usuario();
    if (!usuario) throw new ErrorApp('desconocido', 'No hay una sesión iniciada.');
    const c = { ...nuevo, usuario_id: usuario.id } as Cambio;
    const antes = this._cambios();
    const despues = encolar(antes, c, this.enVuelo);
    this.fijarCola(despues);
    // Un marcar que reemplazó a otro: la foto del reemplazado ya no hace falta.
    this.soltarArchivos(antes.filter((x) => !despues.some((y) => y.id === x.id)));
    void this.procesar();
  }

  /** Botón "Reintentar" de la barra de error: prueba ya, sin esperar. */
  reintentarAhora(): void {
    this.cancelarReloj();
    void this.procesar(true);
  }

  /** El receptor vio el aviso de que la cola no se pudo guardar en el teléfono. */
  cerrarAvisoGuardado(): void {
    this._avisoGuardado.update(cerrarAvisoGuardado);
  }

  /** El receptor vio el aviso "La entrega cambió": se limpia. */
  descartarAviso(): void {
    this._descartados.set([]);
    this.guardar(CLAVE_DESCARTADOS, []);
  }

  /**
   * Texto de la hoja "¿Descartar este cambio?" para el cambio `id`: qué se pierde y de qué entrega.
   * null si ese cambio ya no está en la cola.
   */
  textoDescarte(id: string): string | null {
    const cola = this._cambios();
    const c = cola.find((x) => x.id === id);
    return c ? textoDescartarCambio(c, aDescartar(cola, c, 'manual'), this.infoEntrega(c)) : null;
  }

  /**
   * "Descartar este cambio" (desde la 5.ª falla seguida, con la confirmación de la hoja): saca el cambio
   * (y, si es una factura, el cierre que espera detrás: ver `aDescartar`) por el mismo camino que un rechazo
   * del servidor, pero sin el aviso "La entrega cambió" (lo decidió el receptor). Devuelve false si no se
   * pudo porque justo se está mandando (o ya no está).
   */
  descartarCambio(id: string): boolean {
    const cola = this._cambios();
    const c = cola.find((x) => x.id === id);
    if (!c || c.id === this.enVuelo) return false;
    this.descartar(c, aDescartar(cola, c, 'manual'), 'receptor');
    void this.procesar(); // lo de esa entrega que venía detrás ya puede salir
    return true;
  }

  /** Estado que ve el receptor: lo del servidor con la cola de esa entrega aplicada encima. */
  estadoLocal<I extends ItemMarcable>(entregaId: string, servidor: { items: I[] }): EstadoLocal<I> {
    return aplicarCola(servidor, this._cambios(), entregaId, this.sesion.usuario()?.id);
  }

  /**
   * Guarda una foto o página en el teléfono y devuelve la ruta para poner en `foto_local` /
   * `paginas_locales`. Acepta base64 (con o sin prefijo `data:`) o un Blob.
   */
  async guardarArchivo(datos: string | Blob): Promise<string> {
    const ruta = `cola/${nuevoId()}.jpg`;
    const base64 = typeof datos === 'string' ? datos.replace(/^data:[^,]*,/, '') : await blobABase64(datos);
    await Filesystem.writeFile({ path: ruta, data: base64, directory: Directory.Data, recursive: true });
    return ruta;
  }

  /**
   * Manda lo del usuario en sesión: entrega por entrega, y dentro de cada una en orden (ver `siguiente`).
   * Una sola corrida a la vez (un disparador que llega en medio pide otra vuelta al terminar). Sin `forzar`,
   * un cambio que viene fallando y todavía no cumplió su espera no se intenta, y su entrega espera con él;
   * las otras entregas siguen. En una corrida, cada cambio se intenta una vez como mucho.
   */
  async procesar(forzar = false): Promise<void> {
    const usuario = this.sesion.usuario();
    if (!usuario || !this._conRed()) return;
    if (this.procesando) {
      this.otraVuelta = forzar ? 'forzar' : this.otraVuelta || true;
      return;
    }
    this.procesando = true;
    this.otraVuelta = false;
    const intentados = new Set<string>();
    const esperando = (c: Cambio) => intentados.has(c.id) || (!forzar && !toca(Date.now(), this.espera.get(c.id)));
    try {
      for (let c = siguiente(this._cambios(), usuario.id, esperando); c; c = siguiente(this._cambios(), usuario.id, esperando)) {
        intentados.add(c.id);
        this.enVuelo = c.id;
        try {
          await conLimite(this.enviar(c), LIMITE_ENVIO_MS, () => codigoPorTimeout(this._conRed()));
        } catch (e) {
          this.enVuelo = null;
          if ((await this.trasFalla(c, e)) === 'cortar') return;
          continue; // esta entrega espera; las demás pueden seguir
        }
        this.enVuelo = null;
        this._fallaRed.set(false);
        this.olvidarFallas([c]);
        this.fijarCola(resolver(this._cambios(), c.id, 'ok'));
        this.soltarArchivos([c]);
      }
    } finally {
      this.enVuelo = null;
      this.procesando = false;
      this.programarProximo(usuario.id);
      const otra = this.otraVuelta;
      this.otraVuelta = false;
      if (otra) void this.procesar(otra === 'forzar');
    }
  }

  /**
   * Qué hacer con un envío que falló. `cortar` = no tiene sentido seguir con nada ahora (sin señal); `seguir` =
   * el cambio quedó descartado o esperando su reintento, y las otras entregas pueden seguir.
   */
  private async trasFalla(c: Cambio, e: unknown): Promise<'seguir' | 'cortar'> {
    let error: ErrorApp;
    if (e instanceof RechazoDeArchivo) {
      // El storage no dejó subir a la carpeta de la entrega: si la entrega ya no existe, nada de ella va a subir.
      if (await this.entregaYaNoEsta(c.entrega_id)) {
        this.descartar(c, aDescartar(this._cambios(), c, 'entrega'), 'servidor');
        return 'seguir';
      }
      error = e.error;
    } else {
      error = interpretarError(e);
    }

    if (clasificarError(error) === 'descartar') {
      this.descartar(c, aDescartar(this._cambios(), c, alcanceDescarte(c, error.codigo)), 'servidor');
      return 'seguir';
    }
    this._fallaRed.set(error.codigo === 'sin_conexion');
    if (!cuentaComoFalla(error.codigo)) return 'cortar'; // sin señal: lo dice la barra de conexión
    // Ni los errores desconocidos ni los de permiso descartan el cambio solos (son datos del receptor): se
    // cuentan, se espera cada vez más y desde la 5.ª falla la barra avisa y deja descartarlo a mano.
    const n = contarFalla(this._fallas()[c.id] ?? 0, error.codigo);
    this.mensajes.set(c.id, error.mensaje);
    this._fallas.update((f) => ({ ...f, [c.id]: n }));
    this.espera.set(c.id, proximoIntento(Date.now(), n));
    return 'seguir';
  }

  /**
   * ¿La entrega ya no existe (o el receptor ya no la puede ver)? Solo true si el servidor contestó de verdad: la
   * entrega no vino y el usuario sí tiene rol (con una sesión vencida la base ve un anónimo, que no ve ninguna
   * entrega: eso nunca descarta nada). Ante cualquier error, false (se sigue reintentando).
   */
  private async entregaYaNoEsta(entregaId: string): Promise<boolean> {
    try {
      const filas = await ejecutar(supabase.from('entregas').select('id').eq('id', entregaId).limit(1));
      if ((filas ?? []).length > 0) return false;
      const rol = await ejecutar(supabase.rpc('rol_actual'));
      return rol === 'receptor' || rol === 'admin';
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- Envío

  private async enviar(c: Cambio): Promise<void> {
    switch (c.tipo) {
      case 'marcar': {
        let foto: string | null = null;
        if (c.foto_local) {
          foto = rutaFoto(c);
          await this.subir('problemas', foto, c.foto_local, 'la foto');
        }
        await ejecutar(
          supabase.rpc('marcar_item', {
            p_item: c.item_id,
            p_estado: c.estado,
            p_tipo: c.tipo_problema ?? null,
            p_cantidad: c.cantidad ?? null,
            p_comentario: c.comentario ?? null,
            p_foto: foto,
            p_id_cliente: c.id,
            p_marcado_en: c.marcado_en,
          })
        );
        return;
      }
      case 'problema':
        await ejecutar(
          supabase.rpc('reportar_problema', {
            p_entrega: c.entrega_id,
            p_tipo: c.tipo_problema,
            p_comentario: c.comentario,
            p_id_cliente: c.id,
          })
        );
        return;
      case 'factura': {
        // Los alias que el receptor eligió sin señal suben junto con la factura (nunca traban el envío).
        await this.catalogo.subirAliasPendientes();
        const rutas = rutasPaginas(c);
        for (let i = 0; i < rutas.length; i++) {
          await this.subir('facturas', rutas[i], c.paginas_locales[i], `la página ${i + 1} de la factura`);
        }
        await ejecutar(
          supabase.rpc('registrar_factura', {
            p_entrega: c.entrega_id,
            p_id_cliente: c.id,
            p_paginas: rutas,
            p_estado: c.estado,
            p_qr: c.qr,
            p_texto_ocr: c.texto_ocr,
            p_emparejado: c.emparejado,
            p_comparacion: c.comparacion,
          })
        );
        return;
      }
      case 'cerrar':
        await ejecutar(
          supabase.rpc('cerrar_entrega', {
            p_entrega: c.entrega_id,
            p_comentario: c.comentario,
            p_cerrado_en: c.cerrado_en,
          })
        );
        return;
    }
  }

  /**
   * Sube un archivo local sin `upsert` (el receptor solo puede insertar). Que ya exista cuenta como
   * subido. Si el archivo no se puede leer del teléfono (o falla la subida) lanza un error que NO
   * descarta el cambio: queda retenido, con el aviso visible, y se reintenta.
   */
  private async subir(bucket: 'facturas' | 'problemas', ruta: string, local: string, que: string): Promise<void> {
    const blob = await this.leerArchivo(local, que);
    let error: unknown;
    try {
      ({ error } = await supabase.storage.from(bucket).upload(ruta, blob, { contentType: 'image/jpeg', upsert: false }));
    } catch (e) {
      error = e;
    }
    if (!error || yaExiste(error)) return;
    // RLS o "not found": `procesar` mira si la entrega todavía existe antes de decidir.
    if (rechazoDeArchivo(error)) throw new RechazoDeArchivo(interpretarError(error));
    throw interpretarError(error);
  }

  private async leerArchivo(ruta: string, que: string): Promise<Blob> {
    try {
      const { data } = await Filesystem.readFile({ path: ruta, directory: Directory.Data });
      return typeof data === 'string' ? base64ABlob(data, 'image/jpeg') : data;
    } catch (e) {
      throw new ErrorApp('desconocido', `No se pudo leer ${que} guardada en el teléfono.`, String(e));
    }
  }

  // ---------------------------------------------------------------- Descartes y limpieza

  /**
   * Saca `afuera` (lo que se lleva `c`, ver `aDescartar`) de la cola, borra sus archivos y lo anota en los
   * descartados con el proveedor y la fecha de la entrega. `servidor`: lo rechazó la base, la barra avisa
   * "La entrega … cambió, revisala"; `receptor`: lo descartó él a mano, no se avisa.
   */
  private descartar(c: Cambio, afuera: Cambio[], motivo: 'servidor' | 'receptor'): void {
    const ids = new Set(afuera.map((x) => x.id));
    this.fijarCola(this._cambios().filter((x) => !ids.has(x.id)));
    const info = this.infoEntrega(c);
    const nuevos: CambioDescartado[] = afuera.map((x) => ({
      ...x,
      motivo,
      proveedor_nombre: info?.proveedor ?? null,
      fecha: info?.fecha ?? null,
    }));
    const descartados = [...this._descartados(), ...nuevos].slice(-MAXIMO_DESCARTADOS);
    this._descartados.set(descartados);
    this.guardar(CLAVE_DESCARTADOS, descartados);
    this.soltarArchivos(afuera);
    this.olvidarFallas(afuera);
    this.haptica.alerta();
  }

  /** De qué entrega es un cambio (proveedor, fecha y, para un marcar, el producto), de lo guardado en el teléfono. */
  private infoEntrega(c: Cambio): InfoEntrega | null {
    const d = this.cache.leerDetalle(c.entrega_id);
    if (d) {
      const producto = c.tipo === 'marcar' ? (d.items.find((i) => i.id === c.item_id)?.nombre ?? null) : null;
      return { proveedor: d.proveedor.nombre, fecha: d.fecha, producto };
    }
    const r = this.cache.leerHoy()?.find((e) => e.id === c.entrega_id);
    return r ? { proveedor: r.proveedor_nombre, fecha: r.fecha } : null;
  }

  private olvidarFallas(cambios: Cambio[]): void {
    const conFallas = cambios.filter((x) => x.id in this._fallas());
    for (const x of cambios) {
      this.mensajes.delete(x.id);
      this.espera.delete(x.id);
    }
    if (!conFallas.length) return;
    this._fallas.update((f) => {
      const resto = { ...f };
      for (const x of conFallas) delete resto[x.id];
      return resto;
    });
  }

  /**
   * Deja programado el próximo intento automático: cuando se cumple la espera más corta de los cambios del
   * usuario que vienen fallando (además del reloj de cada 2 minutos y los demás disparadores).
   */
  private programarProximo(usuarioId: string): void {
    this.cancelarReloj();
    const ahora = Date.now();
    let antes: number | null = null;
    for (const c of this._cambios()) {
      const hasta = this.espera.get(c.id);
      if (c.usuario_id !== usuarioId || hasta === undefined || hasta <= ahora) continue;
      antes = antes === null ? hasta : Math.min(antes, hasta);
    }
    if (antes !== null) this.programarReintento(antes - ahora);
  }

  private programarReintento(ms: number): void {
    this.cancelarReloj();
    this.reloj = setTimeout(() => {
      this.reloj = null;
      void this.procesar();
    }, ms);
  }

  private cancelarReloj(): void {
    if (this.reloj) clearTimeout(this.reloj);
    this.reloj = null;
  }

  /** Borra del teléfono los archivos de cambios que ya no están en la cola (salvo los que otro cambio aún usa). */
  private soltarArchivos(cambios: Cambio[]): void {
    const enUso = new Set(this._cambios().flatMap(archivosDe));
    for (const ruta of new Set(cambios.flatMap(archivosDe))) {
      if (enUso.has(ruta)) continue;
      Filesystem.deleteFile({ path: ruta, directory: Directory.Data }).catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------- Persistencia

  private fijarCola(cola: Cambio[]): void {
    this._cambios.set(cola);
    const guardada = this.guardar(CLAVE_COLA, cola);
    const antes = this._avisoGuardado();
    const despues = trasGuardarCola(antes, guardada, cola.length);
    if (despues === antes) return;
    this._avisoGuardado.set(despues);
    if (despues.visible && !antes.visible) this.haptica.alerta();
  }

  /**
   * La cola nunca se queda sin guardar por culpa de la caché: si falta lugar, se vacía la caché (se vuelve a armar
   * con la red) y se prueba una vez más. Devuelve si quedó guardada (si no, la barra avisa: ver `fijarCola`).
   */
  private guardar(clave: string, valor: Cambio[]): boolean {
    try {
      const almacen = localStorage;
      return escribirConLugar(almacen, clave, JSON.stringify(valor), () => limpiarCache(almacen));
    } catch {
      // sin almacenamiento (bloqueado): la cola sigue en memoria mientras la app esté abierta
      return false;
    }
  }

  private leer(clave: string): Cambio[] {
    try {
      const crudo = JSON.parse(localStorage.getItem(clave) ?? '[]');
      return Array.isArray(crudo) ? crudo.filter((c) => c && typeof c.id === 'string' && typeof c.tipo === 'string') : [];
    } catch {
      return [];
    }
  }
}

/**
 * Corta la espera de un envío colgado. El código del error lo decide `codigo` al vencer el tiempo
 * (con red es desconocido, sin red es falta de conexión); el reintento es idempotente.
 */
function conLimite<T>(p: Promise<T>, ms: number, codigo: () => ErrorApp['codigo']): Promise<T> {
  let reloj: ReturnType<typeof setTimeout>;
  const limite = new Promise<never>((_, rechazar) => {
    reloj = setTimeout(() => rechazar(new ErrorApp(codigo(), 'El envío tardó demasiado.')), ms);
  });
  return Promise.race([p, limite]).finally(() => clearTimeout(reloj));
}

function base64ABlob(base64: string, tipo: string): Blob {
  const binario = atob(base64);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return new Blob([bytes], { type: tipo });
}

function blobABase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(String(lector.result).replace(/^data:[^,]*,/, ''));
    lector.onerror = () => reject(lector.error);
    lector.readAsDataURL(blob);
  });
}
