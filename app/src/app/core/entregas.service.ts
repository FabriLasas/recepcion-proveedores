import { Injectable, Signal, inject, signal } from '@angular/core';
import { contarUso } from './armado.logica';
import { diffItems, esAtrasada, estaCerrada, hoyISO, armarResumen, limpiarNota, FilaEntrega } from './entregas.logica';
import type {
  EntregaDetalle,
  EntregaEntrada,
  EntregaResumen,
  EstadoEntrega,
  EstadoItem,
  FacturaDetalle,
  ItemDetalle,
  ProblemaDetalle,
  TipoProblemaEntrega,
  TipoProblemaItem,
} from './dominio';
import { ErrorApp, interpretarError } from './errores';
import { armarPedido, type FilaHistorial, type PedidoHistorial } from './historial.logica';
import type { Comparacion, DatosQr, Unidad } from './factura/tipos';
import { SesionService } from './sesion.service';
import { consulta } from './consulta';
import { ejecutar, supabase } from './supabase';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
/** Lo que dura una URL firmada de una foto o página de factura. */
const VIGENCIA_URL_S = 60 * 60;
/** Cambios seguidos en la base se juntan en una sola recarga. */
const ESPERA_REALTIME_MS = 400;

const SELECT_RESUMEN = 'id, fecha, estado, nota, proveedor_id, proveedores(nombre), entrega_items(estado)';

/** Entregas del administrador: lista de Inicio (con Realtime), detalle, crear, editar, borrar y reabrir. */
@Injectable({ providedIn: 'root' })
export class EntregasService {
  private readonly sesion = inject(SesionService);

  // ---------------------------------------------------------------- Lista (Inicio)

  private readonly _lista = signal<EntregaResumen[]>([]);
  private readonly _cargando = signal(false);
  private readonly _error = signal<ErrorApp | null>(null);
  private readonly _cargadaUnaVez = signal(false);

  readonly cargando = this._cargando.asReadonly();
  readonly error = this._error.asReadonly();
  /** false hasta que llegó la primera respuesta (para mostrar el esqueleto de carga y no "no hay entregas"). */
  readonly cargadaUnaVez = this._cargadaUnaVez.asReadonly();

  private rango: { desde: string; hasta: string } | null = null;
  private bajaRealtime: (() => void) | null = null;
  private pedido = 0;

  /**
   * Las entregas de `desde` a `hasta` (AAAA-MM-DD) más todas las atrasadas (de antes de hoy y sin cerrar),
   * con `marcados`/`total` y `atrasada`. La señal se mantiene al día con Realtime (entregas, renglones y
   * facturas) hasta que se llame a `detener()`. Llamarla de nuevo cambia el rango.
   */
  delDia(desde: string, hasta: string): Signal<EntregaResumen[]> {
    if (!FECHA.test(desde) || !FECHA.test(hasta)) throw new ErrorApp('dato_invalido', 'La fecha no es válida.');
    this.rango = { desde, hasta };
    if (!this.bajaRealtime) this.bajaRealtime = this.suscribir(() => void this.refrescar());
    void this.refrescar();
    return this._lista.asReadonly();
  }

  /** Vuelve a pedir la lista (tirar para actualizar, o un cambio en la base). */
  async refrescar(): Promise<void> {
    const rango = this.rango;
    if (!rango) return;
    const numero = ++this.pedido;
    this._cargando.set(true);
    try {
      const hoy = hoyISO();
      // Atrasadas: cualquier día anterior a hoy que siga sin cerrar, esté o no en el rango pedido.
      const filtro =
        `and(fecha.gte.${rango.desde},fecha.lte.${rango.hasta}),` +
        `and(fecha.lt.${hoy},estado.in.(programada,en_recepcion))`;
      const filas = await consulta<FilaEntrega[]>(
        supabase.from('entregas').select(SELECT_RESUMEN).or(filtro).order('fecha')
      );
      if (numero !== this.pedido) return; // llegó una respuesta más nueva
      this._lista.set(filas.map((f) => armarResumen(f, hoy)));
      this._error.set(null);
      this._cargadaUnaVez.set(true);
    } catch (e) {
      if (numero !== this.pedido) return;
      this._error.set(interpretarError(e));
    } finally {
      if (numero === this.pedido) this._cargando.set(false);
    }
  }

  /** Corta el Realtime de la lista (al salir de Inicio). La lista queda como estaba. */
  detener(): void {
    this.bajaRealtime?.();
    this.bajaRealtime = null;
    this.rango = null;
    this.pedido++;
    this._cargando.set(false);
  }

  /**
   * Avisa (`alCambiar`) cuando cambia algo en entregas, renglones, problemas o facturas. Devuelve la
   * función para dejar de escuchar. Si Realtime falla, las pantallas igual se actualizan al tirar.
   */
  suscribir(alCambiar: () => void): () => void {
    let espera: ReturnType<typeof setTimeout> | null = null;
    const disparar = () => {
      if (espera) clearTimeout(espera);
      espera = setTimeout(() => {
        espera = null;
        alCambiar();
      }, ESPERA_REALTIME_MS);
    };
    const canal = supabase.channel(`admin-entregas-${Math.random().toString(36).slice(2)}`);
    for (const table of ['entregas', 'entrega_items', 'problemas_entrega', 'facturas']) {
      canal.on('postgres_changes', { event: '*', schema: 'public', table }, disparar);
    }
    canal.subscribe();
    return () => {
      if (espera) clearTimeout(espera);
      void supabase.removeChannel(canal);
    };
  }

  // ---------------------------------------------------------------- Historial

  /** Las entregas de `desde` a `hasta` (AAAA-MM-DD), de la más nueva a la más vieja, con lo que pasó en cada una. */
  async historial(desde: string, hasta: string): Promise<PedidoHistorial[]> {
    if (!FECHA.test(desde) || !FECHA.test(hasta)) throw new ErrorApp('dato_invalido', 'La fecha no es válida.');
    const filas = await consulta<FilaHistorial[]>(
      supabase
        .from('entregas')
        .select(`${SELECT_RESUMEN}, finalizada_por_admin, problemas_entrega(tipo)`)
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha', { ascending: false }),
    );
    const hoy = hoyISO();
    return filas.map((f) => armarPedido(f, hoy));
  }

  // ---------------------------------------------------------------- Detalle

  async detalle(id: string): Promise<EntregaDetalle> {
    const [entrega, items, problemas, facturas, usuarios] = await Promise.all([
      consulta<FilaEntregaDetalle>(
        supabase
          .from('entregas')
          .select(
            'id, fecha, estado, comentario_cierre, nota, creada_en, cerrada_en, cerrada_por, finalizada_por_admin, reabierta_en, proveedores(id, nombre, cuit, telefono, llega_con_remito)'
          )
          .eq('id', id)
          .single()
      ),
      consulta<FilaItem[]>(
        supabase
          .from('entrega_items')
          .select(
            'id, producto_id, cantidad_pedida, estado, tipo_problema, cantidad_recibida, comentario, foto_path, marcado_por, marcado_en, productos(nombre, unidad)'
          )
          .eq('entrega_id', id)
      ),
      consulta<FilaProblema[]>(
        supabase
          .from('problemas_entrega')
          .select('id, tipo, comentario, creado_por, creado_en')
          .eq('entrega_id', id)
          .order('creado_en')
      ),
      consulta<FilaFactura[]>(
        supabase
          .from('facturas')
          .select('id, estado_lectura, qr, paginas, comparacion, creada_en')
          .eq('entrega_id', id)
          .order('creada_en', { ascending: false })
      ),
      consulta<{ id: string; nombre: string }[]>(supabase.from('usuarios').select('id, nombre')),
    ]);

    const nombres = new Map(usuarios.map((u) => [u.id, u.nombre]));
    const nombreDe = (uid: string | null) => (uid ? (nombres.get(uid) ?? null) : null);

    const fotos = await this.firmar(
      'problemas',
      items.map((i) => i.foto_path).filter((p): p is string => !!p)
    );
    const paginas = await this.firmar(
      'facturas',
      facturas.flatMap((f) => f.paginas ?? [])
    );

    const proveedor = Array.isArray(entrega.proveedores) ? entrega.proveedores[0] : entrega.proveedores;
    return {
      id: entrega.id,
      fecha: entrega.fecha,
      estado: entrega.estado,
      comentario_cierre: entrega.comentario_cierre,
      nota: entrega.nota ?? null,
      creada_en: entrega.creada_en,
      cerrada_en: entrega.cerrada_en,
      cerrada_por: nombreDe(entrega.cerrada_por),
      finalizada_por_admin: entrega.finalizada_por_admin ?? false,
      reabierta_en: entrega.reabierta_en,
      atrasada: esAtrasada(entrega.fecha, entrega.estado),
      proveedor: proveedor ?? { id: '', nombre: 'Proveedor', cuit: null, telefono: null, llega_con_remito: false },
      items: items
        .map(
          (i): ItemDetalle => ({
            id: i.id,
            producto_id: i.producto_id,
            nombre: unico(i.productos)?.nombre ?? 'Producto',
            unidad: unico(i.productos)?.unidad ?? 'unidad',
            cantidad_pedida: Number(i.cantidad_pedida),
            estado: i.estado,
            tipo_problema: i.tipo_problema,
            cantidad_recibida: i.cantidad_recibida === null ? null : Number(i.cantidad_recibida),
            comentario: i.comentario,
            foto_url: i.foto_path ? (fotos.get(i.foto_path) ?? null) : null,
            marcado_por: nombreDe(i.marcado_por),
            marcado_en: i.marcado_en,
          })
        )
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' })),
      problemas: problemas.map(
        (p): ProblemaDetalle => ({
          id: p.id,
          tipo: p.tipo,
          comentario: p.comentario,
          creado_por: nombreDe(p.creado_por),
          creado_en: p.creado_en,
        })
      ),
      facturas: facturas.map(
        (f): FacturaDetalle => ({
          id: f.id,
          estado_lectura: f.estado_lectura,
          qr: f.qr,
          paginas_urls: (f.paginas ?? []).map((p) => paginas.get(p)).filter((u): u is string => !!u),
          comparacion: f.comparacion,
          creada_en: f.creada_en,
        })
      ),
    };
  }

  /** URLs firmadas de 1 hora de archivos de un bucket privado. Si la firma falla, esos archivos no se muestran. */
  private async firmar(bucket: 'facturas' | 'problemas', rutas: string[]): Promise<Map<string, string>> {
    const mapa = new Map<string, string>();
    if (!rutas.length) return mapa;
    try {
      const { data } = await supabase.storage.from(bucket).createSignedUrls([...new Set(rutas)], VIGENCIA_URL_S);
      for (const f of data ?? []) if (f.path && f.signedUrl) mapa.set(f.path, f.signedUrl);
    } catch {
      // sin las fotos igual se ve el resto de la entrega
    }
    return mapa;
  }

  // ---------------------------------------------------------------- Para armar una entrega nueva

  /** Cuántas entregas tuvo cada proveedor (de las últimas 500): los más usados van arriba al elegir. */
  async usoPorProveedor(): Promise<Map<string, number>> {
    const filas = await consulta<{ proveedor_id: string }[]>(
      supabase.from('entregas').select('proveedor_id').order('fecha', { ascending: false }).limit(500)
    );
    return contarUso(filas);
  }

  /** Lo que se pidió en la última entrega del proveedor (para repetirla); null si nunca tuvo una. */
  async ultimaDelProveedor(proveedorId: string): Promise<{ fecha: string; items: { producto_id: string; cantidad: number }[] } | null> {
    const filas = await consulta<{ fecha: string; entrega_items: { producto_id: string; cantidad_pedida: number | string }[] | null }[]>(
      supabase
        .from('entregas')
        .select('fecha, entrega_items(producto_id, cantidad_pedida)')
        .eq('proveedor_id', proveedorId)
        .order('fecha', { ascending: false })
        .order('creada_en', { ascending: false })
        .limit(1)
    );
    const f = filas[0];
    if (!f) return null;
    return { fecha: f.fecha, items: (f.entrega_items ?? []).map((i) => ({ producto_id: i.producto_id, cantidad: Number(i.cantidad_pedida) })) };
  }

  // ---------------------------------------------------------------- Crear, editar, borrar, reabrir

  /**
   * Notificación al teléfono del receptor de que se cargó, cambió, canceló o reabrió una entrega (función
   * `avisar_receptor`, 010). Va aparte y sin esperar: si falla, lo guardado ya está guardado y no se avisa
   * ningún error (el receptor igual ve el cambio al abrir la app).
   */
  private avisarReceptor(
    accion: 'nueva' | 'editada' | 'borrada' | 'reabierta' | 'nota' | 'finalizada',
    id: string,
    extra: { p_proveedor?: string; p_fecha?: string } = {}
  ): void {
    void ejecutar(supabase.rpc('avisar_receptor', { p_accion: accion, p_entrega: id, ...extra })).catch((e) =>
      console.warn('[avisos] no se pudo avisar al receptor:', interpretarError(e).mensaje)
    );
  }

  /** Crea la entrega (estado `programada`) con sus renglones. Devuelve el id. */
  async crear(entrada: EntregaEntrada): Promise<string> {
    const usuario = this.sesion.usuario();
    if (!usuario) throw new ErrorApp('desconocido', 'No hay una sesión iniciada.');
    validarEntrada(entrada, true);
    const fila = await consulta<{ id: string }>(
      supabase
        .from('entregas')
        .insert({ proveedor_id: entrada.proveedor_id, fecha: entrada.fecha, nota: limpiarNota(entrada.nota), creada_por: usuario.id })
        .select('id')
        .single()
    );
    try {
      await ejecutar(
        supabase
          .from('entrega_items')
          .insert(entrada.items.map((i) => ({ entrega_id: fila.id, producto_id: i.producto_id, cantidad_pedida: i.cantidad })))
      );
    } catch (e) {
      // No queda una entrega vacía a medias.
      await supabase.from('entregas').delete().eq('id', fila.id);
      throw e;
    }
    this.avisarReceptor('nueva', fila.id);
    return fila.id;
  }

  /** Cambia la fecha, la anotación y los renglones de una entrega `programada` (el proveedor no se cambia). */
  async editar(id: string, entrada: Pick<EntregaEntrada, 'fecha' | 'items' | 'nota'>): Promise<void> {
    validarEntrada(entrada, false);
    const nota = limpiarNota(entrada.nota);
    // Primero se confirma que sigue programada (si el receptor ya empezó, no se toca nada).
    const filas = await consulta<{ id: string }[]>(
      supabase.from('entregas').update({ fecha: entrada.fecha, nota }).eq('id', id).eq('estado', 'programada').select('id')
    );
    if (!filas.length) {
      throw new ErrorApp('entrega_cerrada', 'La entrega ya empezó a recibirse y no se puede editar.');
    }
    const actuales = await consulta<{ id: string; producto_id: string; cantidad_pedida: number }[]>(
      supabase.from('entrega_items').select('id, producto_id, cantidad_pedida').eq('entrega_id', id)
    );
    const cambios = diffItems(
      actuales.map((a) => ({ ...a, cantidad_pedida: Number(a.cantidad_pedida) })),
      entrada.items
    );
    // Cada paso solo toca renglones todavía pendientes: si el receptor marcó alguno mientras tanto, ese paso
    // afecta menos filas de las esperadas y se avisa en vez de pisar lo que marcó.
    const yaEmpezo = () => new ErrorApp('entrega_cerrada', 'La entrega ya empezó a recibirse y no se puede editar.');
    if (cambios.borrar.length) {
      const borradas = await consulta<{ id: string }[]>(
        supabase.from('entrega_items').delete().in('id', cambios.borrar).eq('estado', 'pendiente').select('id')
      );
      if (borradas.length < cambios.borrar.length) throw yaEmpezo();
    }
    for (const a of cambios.actualizar) {
      const cambiadas = await consulta<{ id: string }[]>(
        supabase.from('entrega_items').update({ cantidad_pedida: a.cantidad }).eq('id', a.id).eq('estado', 'pendiente').select('id')
      );
      if (!cambiadas.length) throw yaEmpezo();
    }
    if (cambios.insertar.length) {
      await ejecutar(
        supabase
          .from('entrega_items')
          .insert(cambios.insertar.map((i) => ({ entrega_id: id, producto_id: i.producto_id, cantidad_pedida: i.cantidad })))
      );
    }
    this.avisarReceptor('editada', id);
  }

  /** Borra una entrega, solo si sigue `programada` (sus renglones se van con ella). */
  async borrar(id: string): Promise<void> {
    const filas = await consulta<{ id: string; proveedor_id: string; fecha: string }[]>(
      supabase.from('entregas').delete().eq('id', id).eq('estado', 'programada').select('id, proveedor_id, fecha')
    );
    if (!filas.length) {
      throw new ErrorApp('entrega_cerrada', 'Solo se pueden borrar entregas que todavía no empezaron.');
    }
    this.avisarReceptor('borrada', id, { p_proveedor: filas[0].proveedor_id, p_fecha: filas[0].fecha });
  }

  /**
   * Guarda la anotación del admin, en cualquier estado (con la entrega cerrada queda como registro). Si la
   * entrega sigue abierta y la anotación no quedó vacía, le llega al receptor. Devuelve lo guardado.
   */
  async anotar(id: string, texto: string): Promise<string | null> {
    const nota = limpiarNota(texto);
    const filas = await consulta<{ id: string; estado: EstadoEntrega }[]>(
      supabase.from('entregas').update({ nota }).eq('id', id).select('id, estado')
    );
    if (!filas.length) throw new ErrorApp('dato_invalido', 'La entrega ya no está.');
    if (nota && !estaCerrada(filas[0].estado)) this.avisarReceptor('nota', id);
    return nota;
  }

  /**
   * El admin cierra la entrega por su cuenta, en una emergencia (función `finalizar_entrega`, 013): sin
   * pedir marcas ni factura, y queda anotado que la finalizó él. Al receptor le llega el aviso.
   */
  async finalizar(id: string, motivo: string): Promise<void> {
    await ejecutar(supabase.rpc('finalizar_entrega', { p_entrega: id, p_motivo: motivo.trim() || null }));
    this.avisarReceptor('finalizada', id);
  }

  /** Vuelve una entrega cerrada a `en_recepcion` (función `reabrir_entrega`, solo admin). */
  async reabrir(id: string): Promise<void> {
    await ejecutar(supabase.rpc('reabrir_entrega', { p_entrega: id }));
    this.avisarReceptor('reabierta', id);
  }
}

// ---------------------------------------------------------------- Filas crudas de la base

const unico = <T>(x: T | T[] | null): T | null => (Array.isArray(x) ? (x[0] ?? null) : x);

function validarEntrada(e: Pick<EntregaEntrada, 'fecha' | 'items'> & { proveedor_id?: string }, conProveedor: boolean): void {
  if (conProveedor && !e.proveedor_id) throw new ErrorApp('dato_invalido', 'Elegí el proveedor.');
  if (!FECHA.test(e.fecha)) throw new ErrorApp('dato_invalido', 'Elegí la fecha de la entrega.');
  if (!e.items.length) throw new ErrorApp('dato_invalido', 'Agregá al menos un producto.');
  if (e.items.some((i) => !(i.cantidad > 0))) {
    throw new ErrorApp('dato_invalido', 'Todas las cantidades tienen que ser mayores que cero.');
  }
  if (new Set(e.items.map((i) => i.producto_id)).size !== e.items.length) {
    throw new ErrorApp('dato_invalido', 'Hay un producto repetido.');
  }
}

interface FilaEntregaDetalle {
  id: string;
  fecha: string;
  estado: EstadoEntrega;
  comentario_cierre: string | null;
  nota?: string | null;
  creada_en: string;
  cerrada_en: string | null;
  cerrada_por: string | null;
  finalizada_por_admin?: boolean;
  reabierta_en: string | null;
  proveedores: EntregaDetalle['proveedor'] | EntregaDetalle['proveedor'][] | null;
}

interface FilaItem {
  id: string;
  producto_id: string;
  cantidad_pedida: number | string;
  estado: EstadoItem;
  tipo_problema: TipoProblemaItem | null;
  cantidad_recibida: number | string | null;
  comentario: string | null;
  foto_path: string | null;
  marcado_por: string | null;
  marcado_en: string | null;
  productos: { nombre: string; unidad: Unidad } | { nombre: string; unidad: Unidad }[] | null;
}

interface FilaProblema {
  id: string;
  tipo: TipoProblemaEntrega;
  comentario: string | null;
  creado_por: string | null;
  creado_en: string;
}

interface FilaFactura {
  id: string;
  estado_lectura: 'leida' | 'sin_lectura';
  qr: DatosQr | null;
  paginas: string[] | null;
  comparacion: (Comparacion & { diferencias?: number }) | null;
  creada_en: string;
}
