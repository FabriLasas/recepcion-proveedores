import { Injectable } from '@angular/core';
import {
  AliasPendiente,
  agregarPendiente,
  aliasParaLeer,
  quitarSubidos,
  validarProducto,
  validarProveedor,
} from './catalogo.logica';
import type { Producto, ProductoEntrada, Proveedor, ProveedorEntrada } from './dominio';
import { ErrorApp, interpretarError } from './errores';
import { normalizar } from './factura/emparejar';
import type { Alias } from './factura/tipos';
import { PREFIJO_CACHE, escribirConLugar, leerEntrada, limpiarCache, serializar } from './cache.logica';
import { consulta } from './consulta';
import { ejecutar, supabase } from './supabase';

const CLAVE_ALIAS_PENDIENTES = 'recepcion_alias_pendientes';

/** Un alias tal como lo ve el admin en la pantalla del proveedor. */
export interface AliasAdmin {
  id: string;
  texto: string;
  producto_id: string;
  /** Nombre del producto. */
  producto: string;
}
const COLUMNAS_PROVEEDOR = 'id, nombre, cuit, telefono, nota, activo, llega_con_remito';
const COLUMNAS_PRODUCTO = 'id, proveedor_id, nombre, unidad, activo';
/** Tope para pedir alias y catálogo al cerrar: con señal mala se sigue con lo guardado. */
const LIMITE_CATALOGO_MS = 6000;
/** Con el prefijo de la caché: se borra al cerrar sesión. */
const claveCatalogo = (proveedorId: string, que: 'alias' | 'productos') => `${PREFIJO_CACHE}catalogo:${proveedorId}:${que}`;

/**
 * Proveedores, productos y alias (cómo aparece cada producto en la factura de cada proveedor).
 * El admin escribe directo en las tablas (RLS le da permiso a todo); el receptor solo lee y crea alias.
 */
@Injectable({ providedIn: 'root' })
export class CatalogoService {
  // ---------------------------------------------------------------- Proveedores

  /** Todos los proveedores, por nombre. */
  proveedores(): Promise<Proveedor[]> {
    return consulta<Proveedor[]>(supabase.from('proveedores').select(COLUMNAS_PROVEEDOR).order('nombre'));
  }

  proveedor(id: string): Promise<Proveedor> {
    return consulta<Proveedor>(supabase.from('proveedores').select(COLUMNAS_PROVEEDOR).eq('id', id).single());
  }

  /** Crea (sin `id`) o edita (con `id`) un proveedor. Valida antes de ir a la base. */
  async guardarProveedor(p: ProveedorEntrada): Promise<Proveedor> {
    const { errores, limpio } = validarProveedor(p);
    const primero = errores.nombre ?? errores.cuit;
    if (primero) throw new ErrorApp('dato_invalido', primero);
    const datos = {
      nombre: limpio.nombre,
      cuit: limpio.cuit,
      telefono: limpio.telefono,
      nota: limpio.nota,
      ...(p.llega_con_remito === undefined ? {} : { llega_con_remito: p.llega_con_remito }),
    };
    if (p.id) {
      return consulta<Proveedor>(supabase.from('proveedores').update(datos).eq('id', p.id).select(COLUMNAS_PROVEEDOR).single());
    }
    return consulta<Proveedor>(supabase.from('proveedores').insert(datos).select(COLUMNAS_PROVEEDOR).single());
  }

  // ---------------------------------------------------------------- Productos

  /** Productos de un proveedor, por nombre. Por defecto solo los activos. */
  productos(proveedorId: string, incluirInactivos = false): Promise<Producto[]> {
    let q = supabase.from('productos').select(COLUMNAS_PRODUCTO).eq('proveedor_id', proveedorId);
    if (!incluirInactivos) q = q.eq('activo', true);
    return consulta<Producto[]>(q.order('nombre'));
  }

  /** Crea (sin `id`) o edita (con `id`) un producto. */
  async guardarProducto(p: ProductoEntrada): Promise<Producto> {
    const existentes = await this.productos(p.proveedor_id, true);
    const { errores, nombre } = validarProducto(p, existentes);
    const primero = errores.nombre ?? errores.unidad;
    if (primero) throw new ErrorApp('dato_invalido', primero);
    const datos = { nombre, unidad: p.unidad, ...(p.activo === undefined ? {} : { activo: p.activo }) };
    if (p.id) {
      return consulta<Producto>(supabase.from('productos').update(datos).eq('id', p.id).select(COLUMNAS_PRODUCTO).single());
    }
    return consulta<Producto>(
      supabase.from('productos').insert({ ...datos, proveedor_id: p.proveedor_id }).select(COLUMNAS_PRODUCTO).single()
    );
  }

  /** Los productos no se borran (las entregas viejas los usan): se desactivan. */
  async desactivarProducto(id: string): Promise<void> {
    await ejecutar(supabase.from('productos').update({ activo: false }).eq('id', id));
  }

  async reactivarProducto(id: string): Promise<void> {
    await ejecutar(supabase.from('productos').update({ activo: true }).eq('id', id));
  }

  // ---------------------------------------------------------------- Alias

  /** Los alias de un proveedor, para el emparejado de la factura. */
  alias(proveedorId: string): Promise<Alias[]> {
    return consulta<Alias[]>(supabase.from('alias_productos').select('producto_id, texto').eq('proveedor_id', proveedorId));
  }

  /**
   * Los alias con los que se lee la factura en el cierre: los de la base (y se guardan en el teléfono); sin
   * señal, los últimos guardados. Siempre suma los que el receptor eligió sin señal y todavía no subieron.
   * Nunca lanza: sin nada guardado, se lee sin alias.
   */
  async aliasParaLeer(proveedorId: string): Promise<Alias[]> {
    const guardados = await this.conCache(claveCatalogo(proveedorId, 'alias'), () => this.alias(proveedorId));
    return aliasParaLeer(guardados ?? [], this.leerPendientes(), proveedorId);
  }

  /**
   * Productos activos del proveedor para "Agregar algo de la factura": de la base (y se guardan); sin señal,
   * los últimos guardados. null si no hay ni red ni nada guardado (queda "Escribir otro producto").
   */
  productosParaCierre(proveedorId: string): Promise<Producto[] | null> {
    return this.conCache(claveCatalogo(proveedorId, 'productos'), () => this.productos(proveedorId));
  }

  /** Admin: los alias de un proveedor (texto → producto), por texto. Para revisarlos y borrar los que estén mal. */
  async aliasDelProveedor(proveedorId: string): Promise<AliasAdmin[]> {
    const filas = await consulta<{ id: string; texto: string; producto_id: string; productos: { nombre: string } | null }[]>(
      supabase.from('alias_productos').select('id, texto, producto_id, productos(nombre)').eq('proveedor_id', proveedorId).order('texto')
    );
    return filas.map((f) => ({ id: f.id, texto: f.texto, producto_id: f.producto_id, producto: f.productos?.nombre ?? '' }));
  }

  /** Admin: borra un alias (RLS: solo el admin puede borrar). La próxima factura se empareja sin él. */
  async borrarAlias(id: string): Promise<void> {
    const borrados = await consulta<{ id: string }[]>(supabase.from('alias_productos').delete().eq('id', id).select('id'));
    if (!borrados.length) throw new ErrorApp('solo_admin', 'No se pudo borrar el alias.');
  }

  /**
   * Los alias de un cierre confirmado. Se anotan YA como pendientes en el
   * teléfono (así suben con la factura aunque no haya señal: la cola los sube antes de mandarla) y se intenta
   * subirlos enseguida. Nunca lanza ni traba el cierre.
   */
  guardarAliasAlCerrar(proveedorId: string, alias: { producto_id: string; texto: string }[]): void {
    let lista = this.leerPendientes();
    for (const a of alias) {
      const texto = normalizar(a.texto);
      if (texto) lista = agregarPendiente(lista, { proveedor_id: proveedorId, producto_id: a.producto_id, texto });
    }
    if (!alias.length) return;
    this.fijarPendientes(lista);
    void this.subirAliasPendientes();
  }

  /** Cuántos alias están esperando señal. */
  get aliasPendientes(): number {
    return this.leerPendientes().length;
  }

  /**
   * Intenta subir los alias que quedaron pendientes. Nunca lanza: lo que no sube se queda para la próxima
   * (y lo que la base rechaza por otra razón, como un producto que ya no existe, se descarta).
   */
  async subirAliasPendientes(): Promise<void> {
    const pendientes = this.leerPendientes();
    const hechos: AliasPendiente[] = [];
    for (const a of pendientes) {
      try {
        await this.insertarAlias(a);
        hechos.push(a);
      } catch (e) {
        if (interpretarError(e).codigo === 'sin_conexion') break; // sin señal: no tiene sentido seguir
        hechos.push(a); // rechazado de verdad: reintentar no lo arregla
      }
    }
    if (hechos.length) this.fijarPendientes(quitarSubidos(this.leerPendientes(), hechos));
  }

  /** Insert sin upsert (el receptor solo puede insertar). Que ya exista (único por proveedor y texto) cuenta como hecho. */
  private async insertarAlias(a: AliasPendiente): Promise<void> {
    let error: { code?: string } | null;
    try {
      ({ error } = await supabase.from('alias_productos').insert(a));
    } catch (e) {
      throw interpretarError(e);
    }
    if (error && error.code !== '23505') throw interpretarError(error);
  }

  /** Pide algo con tope de tiempo y lo guarda; si falla o tarda, devuelve lo último guardado (o null). */
  private async conCache<T>(clave: string, pedir: () => Promise<T>): Promise<T | null> {
    let reloj: ReturnType<typeof setTimeout> | undefined;
    try {
      const tope = new Promise<never>((_, rechazar) => (reloj = setTimeout(() => rechazar(new Error('tope')), LIMITE_CATALOGO_MS)));
      const datos = await Promise.race([pedir(), tope]);
      try {
        localStorage.setItem(clave, serializar(datos, new Date().toISOString()));
      } catch {
        // sin lugar: la próxima vez sin señal no habrá nada guardado
      }
      return datos;
    } catch {
      try {
        return leerEntrada<T>(localStorage.getItem(clave))?.datos ?? null;
      } catch {
        return null;
      }
    } finally {
      clearTimeout(reloj);
    }
  }

  private leerPendientes(): AliasPendiente[] {
    try {
      const v = JSON.parse(localStorage.getItem(CLAVE_ALIAS_PENDIENTES) ?? '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  private fijarPendientes(lista: AliasPendiente[]): void {
    try {
      // Como la cola: son datos del receptor; si falta lugar se vacía la caché y se prueba otra vez.
      const almacen = localStorage;
      escribirConLugar(almacen, CLAVE_ALIAS_PENDIENTES, JSON.stringify(lista), () => limpiarCache(almacen));
    } catch {
      // sin almacenamiento: se pierde el alias pendiente, la próxima vez que lo elija se guarda
    }
  }
}
