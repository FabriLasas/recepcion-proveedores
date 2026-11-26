import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { crearBase, crearUsuario } from './pglite';

describe('humo: la base arranca con las migraciones', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await crearBase();
  });
  afterAll(async () => {
    await db.close();
  });

  it('public.entregas existe y está vacía', async () => {
    const r = await db.query<{ n: string }>('select count(*) as n from public.entregas');
    expect(Number(r.rows[0].n)).toBe(0);
  });
});

describe('esquema (001) y versión (005)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await crearBase();
  });
  afterAll(async () => {
    await db.close();
  });

  async function proveedorConProducto(cuit: string | null = null) {
    const prov = await db.query<{ id: string }>(
      `insert into proveedores (nombre, cuit) values ('Verdulería López', $1) returning id`,
      [cuit],
    );
    const proveedorId = prov.rows[0].id;
    const prod = await db.query<{ id: string }>(
      `insert into productos (proveedor_id, nombre, unidad) values ($1, 'Tomate perita', 'kg') returning id`,
      [proveedorId],
    );
    return { proveedorId, productoId: prod.rows[0].id };
  }

  it('cadena proveedor -> producto -> entrega -> renglón con sus valores por defecto', async () => {
    const admin = await crearUsuario(db, 'admin');
    const { proveedorId, productoId } = await proveedorConProducto('20123456789');
    const entrega = await db.query<{ id: string; estado: string }>(
      `insert into entregas (proveedor_id, fecha, creada_por) values ($1, '2026-10-23', $2) returning id, estado`,
      [proveedorId, admin],
    );
    expect(entrega.rows[0].estado).toBe('programada');
    const item = await db.query<{ estado: string; tipo_problema: string | null; cantidad_pedida: string }>(
      `insert into entrega_items (entrega_id, producto_id, cantidad_pedida) values ($1, $2, 10.5) returning estado, tipo_problema, cantidad_pedida`,
      [entrega.rows[0].id, productoId],
    );
    expect(item.rows[0].estado).toBe('pendiente');
    expect(item.rows[0].tipo_problema).toBeNull();
    expect(Number(item.rows[0].cantidad_pedida)).toBe(10.5);
  });

  it('rechaza una unidad que no existe', async () => {
    const { proveedorId } = await proveedorConProducto();
    await expect(
      db.query(`insert into productos (proveedor_id, nombre, unidad) values ($1, 'Cable', 'metro')`, [proveedorId]),
    ).rejects.toThrow(/unidad/);
  });

  it('rechaza un CUIT que no tiene 11 dígitos', async () => {
    await expect(db.query(`insert into proveedores (nombre, cuit) values ('Mal CUIT', '123')`)).rejects.toThrow(/cuit/);
  });

  it('rechaza un alias repetido para el mismo proveedor, pero lo permite en otro', async () => {
    const { proveedorId, productoId } = await proveedorConProducto();
    await db.query(`insert into alias_productos (proveedor_id, producto_id, texto) values ($1, $2, 'tom per')`, [
      proveedorId,
      productoId,
    ]);
    await expect(
      db.query(`insert into alias_productos (proveedor_id, producto_id, texto) values ($1, $2, 'tom per')`, [
        proveedorId,
        productoId,
      ]),
    ).rejects.toThrow(/alias_productos/);
    const otro = await proveedorConProducto();
    await db.query(`insert into alias_productos (proveedor_id, producto_id, texto) values ($1, $2, 'tom per')`, [
      otro.proveedorId,
      otro.productoId,
    ]);
  });

  it('id_cliente es único en renglones, problemas y facturas', async () => {
    const admin = await crearUsuario(db, 'admin');
    const { proveedorId, productoId } = await proveedorConProducto();
    const { rows } = await db.query<{ id: string }>(
      `insert into entregas (proveedor_id, fecha, creada_por) values ($1, '2026-10-23', $2) returning id`,
      [proveedorId, admin],
    );
    const entregaId = rows[0].id;
    const idCliente = '11111111-1111-1111-1111-111111111111';
    await db.query(`insert into entrega_items (entrega_id, producto_id, cantidad_pedida, id_cliente) values ($1, $2, 1, $3)`, [
      entregaId,
      productoId,
      idCliente,
    ]);
    await expect(
      db.query(`insert into entrega_items (entrega_id, producto_id, cantidad_pedida, id_cliente) values ($1, $2, 1, $3)`, [
        entregaId,
        productoId,
        idCliente,
      ]),
    ).rejects.toThrow(/id_cliente/);
    await db.query(`insert into problemas_entrega (entrega_id, tipo, creado_por, id_cliente) values ($1, 'no_vino', $2, $3)`, [
      entregaId,
      admin,
      idCliente,
    ]);
    await expect(
      db.query(`insert into problemas_entrega (entrega_id, tipo, creado_por, id_cliente) values ($1, 'otro', $2, $3)`, [
        entregaId,
        admin,
        idCliente,
      ]),
    ).rejects.toThrow(/id_cliente/);
    await db.query(`insert into facturas (entrega_id, id_cliente) values ($1, $2)`, [entregaId, idCliente]);
    await expect(db.query(`insert into facturas (entrega_id, id_cliente) values ($1, $2)`, [entregaId, idCliente])).rejects.toThrow(
      /id_cliente/,
    );
  });

  it('borrar una entrega borra sus renglones, pero no si tiene problemas o facturas; un proveedor con entregas no se puede borrar', async () => {
    const admin = await crearUsuario(db, 'admin');
    const { proveedorId, productoId } = await proveedorConProducto();
    const { rows } = await db.query<{ id: string }>(
      `insert into entregas (proveedor_id, fecha, creada_por) values ($1, '2026-10-23', $2) returning id`,
      [proveedorId, admin],
    );
    await db.query(`insert into entrega_items (entrega_id, producto_id, cantidad_pedida) values ($1, $2, 1)`, [rows[0].id, productoId]);
    await expect(db.query(`delete from proveedores where id = $1`, [proveedorId])).rejects.toThrow(/foreign key/);
    const entregaId = rows[0].id;
    await db.query(`insert into problemas_entrega (entrega_id, tipo, creado_por) values ($1, 'no_vino', $2)`, [entregaId, admin]);
    await db.query(`insert into facturas (entrega_id) values ($1)`, [entregaId]);
    await expect(db.query(`delete from entregas where id = $1`, [entregaId])).rejects.toThrow(/foreign key/);
    await db.query(`delete from problemas_entrega where entrega_id = $1`, [entregaId]);
    await expect(db.query(`delete from entregas where id = $1`, [entregaId])).rejects.toThrow(/foreign key/);
    await db.query(`delete from facturas where entrega_id = $1`, [entregaId]);
    await db.query(`delete from entregas where id = $1`, [entregaId]);
    const n = await db.query<{ n: string }>(`select count(*) as n from entrega_items where entrega_id = $1`, [rows[0].id]);
    expect(Number(n.rows[0].n)).toBe(0);
  });

  it('publica en realtime entregas, renglones, problemas, facturas y avisos', async () => {
    const r = await db.query<{ tablename: string }>(
      `select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`,
    );
    expect(r.rows.map((x) => x.tablename)).toEqual(['avisos', 'entrega_items', 'entregas', 'facturas', 'problemas_entrega']);
  });

  it('version_app es de fila única y valida el formato', async () => {
    const r = await db.query<{ ultima_version: string; obligatoria: boolean }>(`select ultima_version, obligatoria from version_app`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].obligatoria).toBe(false);
    await expect(db.query(`insert into version_app (id, ultima_version) values (2, '1.0.0')`)).rejects.toThrow(/version_app_id_check/);
    await expect(db.query(`update version_app set ultima_version = 'uno'`)).rejects.toThrow(/ultima_version/);
  });

  it('buckets: facturas y problemas privados, apk público (002 y 006)', async () => {
    const r = await db.query<{ id: string; public: boolean }>(`select id, public from storage.buckets order by id`);
    expect(r.rows).toEqual([
      { id: 'apk', public: true },
      { id: 'facturas', public: false },
      { id: 'problemas', public: false },
    ]);
  });
});
