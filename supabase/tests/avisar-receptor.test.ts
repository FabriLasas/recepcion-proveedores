import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { comoUsuario, crearBase, crearUsuario } from './pglite';

// avisar_receptor (010): el admin avisa al receptor que cargó, cambió, borró o reabrió una entrega.
// avisar() (004, pg_net) no corre en PGlite: acá se reemplaza por una que anota el evento.
describe('avisar_receptor', () => {
  let db: PGlite;
  let admin: string;
  let receptor: string;
  let proveedorId: string;
  let entregaId: string;

  beforeAll(async () => {
    db = await crearBase();
    await db.exec(`
      create table eventos_enviados (evento jsonb);
      create function avisar(evento jsonb) returns void language sql security definer as $$
        insert into eventos_enviados values (evento)
      $$;
    `);
    admin = await crearUsuario(db, 'admin');
    receptor = await crearUsuario(db, 'receptor');
    proveedorId = (await db.query<{ id: string }>(`insert into proveedores (nombre) values ('Distribuidora Norte') returning id`)).rows[0].id;
    const producto = (
      await db.query<{ id: string }>(`insert into productos (proveedor_id, nombre, unidad) values ($1, 'Limón', 'kg') returning id`, [
        proveedorId,
      ])
    ).rows[0].id;
    entregaId = (
      await db.query<{ id: string }>(`insert into entregas (proveedor_id, fecha, creada_por) values ($1, '2026-10-28', $2) returning id`, [
        proveedorId,
        admin,
      ])
    ).rows[0].id;
    await db.query(`insert into entrega_items (entrega_id, producto_id, cantidad_pedida) values ($1, $2, 5)`, [entregaId, producto]);
  });
  afterAll(async () => {
    await db.close();
  });

  async function ultimo(): Promise<Record<string, unknown>> {
    const r = await db.query<{ evento: Record<string, unknown> }>(`select evento from eventos_enviados`);
    return r.rows[r.rows.length - 1].evento;
  }

  it('entrega nueva: manda proveedor, fecha, cantidad de productos y el día de hoy', async () => {
    await comoUsuario(db, admin, () => db.query(`select avisar_receptor('nueva', $1)`, [entregaId]));
    const e = await ultimo();
    expect(e).toMatchObject({ tipo: 'entrega_admin', accion: 'nueva', proveedor: 'Distribuidora Norte', fecha: '2026-10-28', productos: 1, entrega_id: entregaId });
    expect(String(e['hoy'])).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('borrada: el proveedor y la fecha vienen de la app (la entrega ya no está)', async () => {
    const otra = '00000000-0000-4000-8000-000000000001';
    await comoUsuario(db, admin, () => db.query(`select avisar_receptor('borrada', $1, $2, '2026-10-29')`, [otra, proveedorId]));
    expect(await ultimo()).toMatchObject({ accion: 'borrada', proveedor: 'Distribuidora Norte', fecha: '2026-10-29', productos: 0, entrega_id: otra });
  });

  it('una entrega que no existe no avisa', async () => {
    const antes = (await db.query(`select * from eventos_enviados`)).rows.length;
    await comoUsuario(db, admin, () => db.query(`select avisar_receptor('editada', '00000000-0000-4000-8000-000000000002')`));
    expect((await db.query(`select * from eventos_enviados`)).rows.length).toBe(antes);
  });

  it('nota (012): manda el texto; sin texto no avisa', async () => {
    await db.query(`update entregas set nota = 'Viene con 2 cajas de más' where id = $1`, [entregaId]);
    await comoUsuario(db, admin, () => db.query(`select avisar_receptor('nota', $1)`, [entregaId]));
    expect(await ultimo()).toMatchObject({ accion: 'nota', nota: 'Viene con 2 cajas de más', proveedor: 'Distribuidora Norte' });

    await db.query(`update entregas set nota = '  ' where id = $1`, [entregaId]);
    const antes = (await db.query(`select * from eventos_enviados`)).rows.length;
    await comoUsuario(db, admin, () => db.query(`select avisar_receptor('nota', $1)`, [entregaId]));
    expect((await db.query(`select * from eventos_enviados`)).rows.length).toBe(antes);
  });

  it('finalizada (013)', async () => {
    await comoUsuario(db, admin, () => db.query(`select avisar_receptor('finalizada', $1)`, [entregaId]));
    expect(await ultimo()).toMatchObject({ accion: 'finalizada', proveedor: 'Distribuidora Norte' });
  });

  it('la nota tiene un largo máximo', async () => {
    await expect(db.query(`update entregas set nota = repeat('x', 1001) where id = $1`, [entregaId])).rejects.toThrow(/check/);
  });

  it('solo el admin', async () => {
    await expect(comoUsuario(db, receptor, () => db.query(`select avisar_receptor('nueva', $1)`, [entregaId]))).rejects.toThrow(/administrador/);
  });

  it('acción desconocida', async () => {
    await expect(comoUsuario(db, admin, () => db.query(`select avisar_receptor('otra', $1)`, [entregaId]))).rejects.toThrow(/desconocida/);
  });
});
