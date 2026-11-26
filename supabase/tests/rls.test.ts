import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { comoUsuario, crearBase, crearUsuario } from './pglite';

// Permisos (002): el receptor lee, pero solo cambia estados vía las funciones de 003.
describe('permisos (RLS)', () => {
  let db: PGlite;
  let admin: string;
  let receptor: string;
  let proveedorId: string;
  let productoId: string;

  beforeAll(async () => {
    db = await crearBase();
    admin = await crearUsuario(db, 'admin');
    receptor = await crearUsuario(db, 'receptor');
    const prov = await db.query<{ id: string }>(`insert into proveedores (nombre) values ('Verdulería López') returning id`);
    proveedorId = prov.rows[0].id;
    const prod = await db.query<{ id: string }>(
      `insert into productos (proveedor_id, nombre, unidad) values ($1, 'Tomate perita', 'kg') returning id`,
      [proveedorId],
    );
    productoId = prod.rows[0].id;
  });
  afterAll(async () => {
    await db.close();
  });

  /** Entrega (con un renglón) a `dias` de hoy, creada como dueño de la base. */
  async function entregaEnDias(dias: number) {
    const e = await db.query<{ id: string }>(
      `insert into entregas (proveedor_id, fecha, creada_por) values ($1, current_date + $2::int, $3) returning id`,
      [proveedorId, dias, admin],
    );
    const i = await db.query<{ id: string }>(
      `insert into entrega_items (entrega_id, producto_id, cantidad_pedida) values ($1, $2, 10) returning id`,
      [e.rows[0].id, productoId],
    );
    return { entregaId: e.rows[0].id, itemId: i.rows[0].id };
  }

  describe('receptor', () => {
    it('lee proveedores y productos, pero no los crea', async () => {
      await comoUsuario(db, receptor, async () => {
        const p = await db.query(`select * from proveedores where id = $1`, [proveedorId]);
        expect(p.rows).toHaveLength(1);
        const pr = await db.query(`select * from productos where id = $1`, [productoId]);
        expect(pr.rows).toHaveLength(1);
        await expect(db.query(`insert into proveedores (nombre) values ('Otro')`)).rejects.toThrow(/row-level security/);
        await expect(
          db.query(`insert into productos (proveedor_id, nombre, unidad) values ($1, 'Lechuga', 'unidad')`, [proveedorId]),
        ).rejects.toThrow(/row-level security/);
      });
    });

    it('no crea entregas', async () => {
      await comoUsuario(db, receptor, async () => {
        await expect(
          db.query(`insert into entregas (proveedor_id, fecha, creada_por) values ($1, current_date, $2)`, [proveedorId, receptor]),
        ).rejects.toThrow(/row-level security/);
      });
    });

    it('ve las entregas hasta mañana (con sus renglones), no las de más adelante', async () => {
      const manana = await entregaEnDias(1);
      const pasado = await entregaEnDias(2);
      await comoUsuario(db, receptor, async () => {
        const e = await db.query<{ id: string }>(`select id from entregas where id in ($1, $2)`, [manana.entregaId, pasado.entregaId]);
        expect(e.rows.map((r) => r.id)).toEqual([manana.entregaId]);
        const i = await db.query<{ id: string }>(`select id from entrega_items where id in ($1, $2)`, [manana.itemId, pasado.itemId]);
        expect(i.rows.map((r) => r.id)).toEqual([manana.itemId]);
      });
    });

    it('un update directo de entrega_items no afecta filas', async () => {
      const { itemId } = await entregaEnDias(0);
      const r = await comoUsuario(db, receptor, () => db.query(`update entrega_items set estado = 'ok' where id = $1`, [itemId]));
      expect(r.affectedRows).toBe(0);
      const despues = await db.query<{ estado: string }>(`select estado from entrega_items where id = $1`, [itemId]);
      expect(despues.rows[0].estado).toBe('pendiente');
    });

    it('un update directo de entregas.estado no afecta filas', async () => {
      const { entregaId } = await entregaEnDias(0);
      const r = await comoUsuario(db, receptor, () =>
        db.query(`update entregas set estado = 'cerrada_ok' where id = $1`, [entregaId]),
      );
      expect(r.affectedRows).toBe(0);
    });

    it('no puede reabrir una entrega', async () => {
      const { entregaId } = await entregaEnDias(0);
      await db.query(`update entregas set estado = 'cerrada_ok' where id = $1`, [entregaId]);
      await expect(comoUsuario(db, receptor, () => db.query(`select reabrir_entrega($1)`, [entregaId]))).rejects.toMatchObject({
        code: 'P0001',
        message: 'solo_admin',
      });
    });

    it('crea alias pero no los borra ni los edita', async () => {
      const texto = `tom per ${randomUUID().slice(0, 8)}`;
      await comoUsuario(db, receptor, async () => {
        await db.query(`insert into alias_productos (proveedor_id, producto_id, texto) values ($1, $2, $3)`, [
          proveedorId,
          productoId,
          texto,
        ]);
        const visto = await db.query(`select * from alias_productos where texto = $1`, [texto]);
        expect(visto.rows).toHaveLength(1);
        const upd = await db.query(`update alias_productos set texto = 'otro' where texto = $1`, [texto]);
        expect(upd.affectedRows).toBe(0);
        const del = await db.query(`delete from alias_productos where texto = $1`, [texto]);
        expect(del.affectedRows).toBe(0);
      });
      const n = await db.query(`select * from alias_productos where texto = $1`, [texto]);
      expect(n.rows).toHaveLength(1);
    });

    it('sube archivos a facturas/<entrega_id>/ pero no los borra', async () => {
      const { entregaId } = await entregaEnDias(0);
      const nombre = `${entregaId}/pagina-1.jpg`;
      await comoUsuario(db, receptor, async () => {
        await db.query(`insert into storage.objects (bucket_id, name) values ('facturas', $1)`, [nombre]);
        await db.query(`insert into storage.objects (bucket_id, name) values ('problemas', $1)`, [`${entregaId}/foto.jpg`]);
        const visto = await db.query(`select * from storage.objects where name = $1`, [nombre]);
        expect(visto.rows).toHaveLength(1);
        const del = await db.query(`delete from storage.objects where name = $1`, [nombre]);
        expect(del.affectedRows).toBe(0);
        const upd = await db.query(`update storage.objects set name = 'x' where name = $1`, [nombre]);
        expect(upd.affectedRows).toBe(0);
      });
      const n = await db.query(`select * from storage.objects where name = $1`, [nombre]);
      expect(n.rows).toHaveLength(1);
    });

    it('no sube archivos fuera de facturas/problemas ni fuera de la carpeta de una entrega', async () => {
      const { entregaId } = await entregaEnDias(0);
      await comoUsuario(db, receptor, async () => {
        await expect(
          db.query(`insert into storage.objects (bucket_id, name) values ('apk', $1)`, [`${entregaId}/x.apk`]),
        ).rejects.toThrow(/row-level security/);
        await expect(
          db.query(`insert into storage.objects (bucket_id, name) values ('facturas', 'suelta.jpg')`),
        ).rejects.toThrow(/row-level security/);
        await expect(
          db.query(`insert into storage.objects (bucket_id, name) values ('facturas', $1)`, [`${randomUUID()}/x.jpg`]),
        ).rejects.toThrow(/row-level security/);
      });
    });

    it('no ve avisos, dispositivos ni la fila de otros usuarios', async () => {
      await db.query(`insert into avisos (usuario_id, titulo) values ($1, 'Hola')`, [admin]);
      await comoUsuario(db, receptor, async () => {
        expect((await db.query(`select * from avisos`)).rows).toHaveLength(0);
        expect((await db.query(`select * from dispositivos`)).rows).toHaveLength(0);
        const u = await db.query<{ id: string }>(`select id from usuarios`);
        expect(u.rows.map((r) => r.id)).toEqual([receptor]);
      });
    });

    it('guarda y borra el token de su teléfono, pero no el de otro (011)', async () => {
      await db.query(`insert into dispositivos (usuario_id, token_fcm) values ($1, 'tel-admin')`, [admin]);
      await comoUsuario(db, receptor, async () => {
        await db.query(
          `insert into dispositivos (usuario_id, token_fcm) values ($1, 'tel-receptor')
           on conflict (token_fcm) do update set usuario_id = excluded.usuario_id, actualizado_en = now()`,
          [receptor],
        );
        const r = await db.query<{ token_fcm: string }>(`select token_fcm from dispositivos`);
        expect(r.rows.map((x) => x.token_fcm)).toEqual(['tel-receptor']);
        await expect(
          db.query(`insert into dispositivos (usuario_id, token_fcm) values ($1, 'otro')`, [admin]),
        ).rejects.toThrow(/row-level security/);
        await db.query(`delete from dispositivos where token_fcm = 'tel-admin'`);
        await db.query(`delete from dispositivos where token_fcm = 'tel-receptor'`);
      });
      const quedan = await db.query<{ token_fcm: string }>(`select token_fcm from dispositivos`);
      expect(quedan.rows.map((x) => x.token_fcm)).toEqual(['tel-admin']);
      await db.query(`delete from dispositivos`);
    });
  });

  describe('usuario logueado sin fila en usuarios', () => {
    it('no ve nada ni puede usar las funciones', async () => {
      const id = randomUUID();
      await db.query(`insert into auth.users (id, email) values ($1, 'suelto@prueba.local')`, [id]);
      const { entregaId } = await entregaEnDias(0);
      await comoUsuario(db, id, async () => {
        expect((await db.query(`select * from proveedores`)).rows).toHaveLength(0);
        expect((await db.query(`select * from entregas`)).rows).toHaveLength(0);
        await expect(
          db.query(`select registrar_factura($1, null, '{}', 'sin_lectura', null, null, null, null)`, [entregaId]),
        ).rejects.toMatchObject({ code: '42501' });
      });
    });
  });

  describe('admin', () => {
    it('ve y edita todo', async () => {
      const lejana = await entregaEnDias(30);
      await comoUsuario(db, admin, async () => {
        const prov = await db.query<{ id: string }>(`insert into proveedores (nombre) values ('Carnicería') returning id`);
        const prod = await db.query<{ id: string }>(
          `insert into productos (proveedor_id, nombre, unidad) values ($1, 'Lomo', 'kg') returning id`,
          [prov.rows[0].id],
        );
        const e = await db.query<{ id: string }>(
          `insert into entregas (proveedor_id, fecha, creada_por) values ($1, current_date + 10, $2) returning id`,
          [prov.rows[0].id, admin],
        );
        await db.query(`insert into entrega_items (entrega_id, producto_id, cantidad_pedida) values ($1, $2, 3)`, [
          e.rows[0].id,
          prod.rows[0].id,
        ]);
        expect((await db.query(`select * from entregas where id = $1`, [lejana.entregaId])).rows).toHaveLength(1);
        const upd = await db.query(`update entrega_items set cantidad_pedida = 12 where id = $1`, [lejana.itemId]);
        expect(upd.affectedRows).toBe(1);
        const ali = await db.query<{ id: string }>(
          `insert into alias_productos (proveedor_id, producto_id, texto) values ($1, $2, 'lomo') returning id`,
          [prov.rows[0].id, prod.rows[0].id],
        );
        expect((await db.query(`delete from alias_productos where id = $1`, [ali.rows[0].id])).affectedRows).toBe(1);
        const nombre = `${lejana.entregaId}/pagina-1.jpg`;
        await db.query(`insert into storage.objects (bucket_id, name) values ('facturas', $1)`, [nombre]);
        expect((await db.query(`delete from storage.objects where name = $1`, [nombre])).affectedRows).toBe(1);
        await db.query(`insert into avisos (usuario_id, titulo) values ($1, 'Aviso del admin')`, [admin]);
        expect((await db.query(`select * from avisos where titulo = 'Aviso del admin'`)).rows).toHaveLength(1);
        expect((await db.query(`select * from usuarios`)).rows.length).toBeGreaterThanOrEqual(2);
        expect((await db.query(`update version_app set notas = 'ok'`)).affectedRows).toBe(1);
      });
    });
  });

  it('los dos roles leen version_app', async () => {
    for (const id of [admin, receptor]) {
      const r = await comoUsuario(db, id, () => db.query(`select ultima_version from version_app`));
      expect(r.rows).toHaveLength(1);
    }
  });
});
