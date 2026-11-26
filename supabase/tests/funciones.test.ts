import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { comoUsuario, crearBase, crearUsuario } from './pglite';

// Funciones de estado (003). Todas se llaman como el receptor, salvo reabrir (admin).
describe('funciones de estado', () => {
  let db: PGlite;
  let admin: string;
  let receptor: string;
  let proveedorId: string;
  let productoId: string;

  beforeAll(async () => {
    db = await crearBase();
    admin = await crearUsuario(db, 'admin');
    receptor = await crearUsuario(db, 'receptor');
    const prov = await db.query<{ id: string }>(
      `insert into proveedores (nombre, cuit) values ('Verdulería López', '20123456789') returning id`,
    );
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

  // ------------------------------------------------------------------ ayudantes

  type Item = {
    id: string;
    estado: string;
    tipo_problema: string | null;
    cantidad_recibida: string | null;
    comentario: string | null;
    foto_path: string | null;
    marcado_por: string | null;
    marcado_en: Date | null;
    id_cliente: string | null;
  };
  type Entrega = { id: string; estado: string; cerrada_por: string | null; cerrada_en: Date | null; comentario_cierre: string | null; reabierta_en: Date | null };

  /** Entrega de hoy con `n` renglones pendientes (creada como dueño de la base). */
  async function entregaCon(n: number, fecha = 'current_date') {
    const e = await db.query<{ id: string }>(
      `insert into entregas (proveedor_id, fecha, creada_por) values ($1, ${fecha}, $2) returning id`,
      [proveedorId, admin],
    );
    const items: string[] = [];
    for (let k = 0; k < n; k++) {
      const i = await db.query<{ id: string }>(
        `insert into entrega_items (entrega_id, producto_id, cantidad_pedida) values ($1, $2, 10) returning id`,
        [e.rows[0].id, productoId],
      );
      items.push(i.rows[0].id);
    }
    return { entregaId: e.rows[0].id, items };
  }

  type Marca = { tipo?: string; cantidad?: number; comentario?: string; foto?: string; idCliente?: string; marcadoEn?: string };

  /** `marcadoEn` es una expresión SQL (p. ej. `now() - interval '1 hour'`); por omisión, now(). */
  async function marcar(itemId: string, estado: string, m: Marca = {}): Promise<Item> {
    const r = await comoUsuario(db, receptor, () =>
      db.query<Item>(
        `select * from marcar_item(p_item => $1, p_estado => $2::estado_item, p_tipo => $3::tipo_problema_item,
           p_cantidad => $4, p_comentario => $5, p_foto => $6, p_id_cliente => $7::uuid,
           p_marcado_en => ${m.marcadoEn ?? 'now()'})`,
        [itemId, estado, m.tipo ?? null, m.cantidad ?? null, m.comentario ?? null, m.foto ?? null, m.idCliente ?? null],
      ),
    );
    return r.rows[0];
  }

  async function marcarTodos(items: string[], estado = 'ok') {
    for (const id of items) await marcar(id, estado);
  }

  type Factura = { id: string; estado_lectura: string; comparacion: unknown };

  async function registrarFactura(
    entregaId: string,
    f: { estado?: 'leida' | 'sin_lectura'; hayDiferencias?: boolean; idCliente?: string; qr?: object } = {},
  ): Promise<Factura> {
    const estado = f.estado ?? 'leida';
    const comparacion = estado === 'leida' ? { hay_diferencias: f.hayDiferencias ?? false, diferencias: f.hayDiferencias ? 1 : 0 } : null;
    const r = await comoUsuario(db, receptor, () =>
      db.query<Factura>(
        `select * from registrar_factura($1, $2::uuid, $3::text[], $4::estado_lectura, $5::jsonb, $6, $7::jsonb, $8::jsonb)`,
        [
          entregaId,
          f.idCliente ?? null,
          `{${entregaId}/pagina-1.jpg}`,
          estado,
          f.qr ? JSON.stringify(f.qr) : null,
          'texto leído',
          JSON.stringify({ confirmados: [], extras: [] }),
          comparacion ? JSON.stringify(comparacion) : null,
        ],
      ),
    );
    return r.rows[0];
  }

  async function reportarProblema(entregaId: string, tipo: string, comentario: string | null = null, idCliente: string | null = null) {
    const r = await comoUsuario(db, receptor, () =>
      db.query<{ id: string }>(`select * from reportar_problema($1, $2::tipo_problema_entrega, $3, $4::uuid)`, [
        entregaId,
        tipo,
        comentario,
        idCliente,
      ]),
    );
    return r.rows[0];
  }

  /** `cerradoEn`: hora del cierre en el teléfono; por omisión, now(). */
  async function cerrar(entregaId: string, comentario: string | null = null, cerradoEn: Date | null = null): Promise<Entrega> {
    const r = await comoUsuario(db, receptor, () =>
      db.query<Entrega>(`select * from cerrar_entrega($1, $2, coalesce($3::timestamptz, now()))`, [entregaId, comentario, cerradoEn]),
    );
    return r.rows[0];
  }

  async function reabrir(entregaId: string): Promise<Entrega> {
    const r = await comoUsuario(db, admin, () => db.query<Entrega>(`select * from reabrir_entrega($1)`, [entregaId]));
    return r.rows[0];
  }

  async function estadoDe(entregaId: string) {
    const r = await db.query<{ estado: string }>(`select estado from entregas where id = $1`, [entregaId]);
    return r.rows[0].estado;
  }

  async function item(itemId: string): Promise<Item> {
    const r = await db.query<Item>(`select * from entrega_items where id = $1`, [itemId]);
    return r.rows[0];
  }

  async function falla(p: Promise<unknown>, codigo: string) {
    await expect(p).rejects.toMatchObject({ code: 'P0001', message: codigo });
  }

  // ------------------------------------------------------------------ transiciones

  it('el primer renglón marcado pasa la entrega a en_recepcion', async () => {
    const { entregaId, items } = await entregaCon(2);
    expect(await estadoDe(entregaId)).toBe('programada');
    const i = await marcar(items[0], 'ok');
    expect(i.estado).toBe('ok');
    expect(i.marcado_por).toBe(receptor);
    expect(i.marcado_en).not.toBeNull();
    expect(await estadoDe(entregaId)).toBe('en_recepcion');
  });

  it('un problema general o una factura también pasan la entrega a en_recepcion', async () => {
    const a = await entregaCon(1);
    await reportarProblema(a.entregaId, 'fuera_horario');
    expect(await estadoDe(a.entregaId)).toBe('en_recepcion');
    const b = await entregaCon(1);
    await registrarFactura(b.entregaId);
    expect(await estadoDe(b.entregaId)).toBe('en_recepcion');
  });

  it('cerrar con un renglón pendiente → faltan_items', async () => {
    const { entregaId, items } = await entregaCon(2);
    await marcar(items[0], 'ok');
    await registrarFactura(entregaId);
    await falla(cerrar(entregaId), 'faltan_items');
    expect(await estadoDe(entregaId)).toBe('en_recepcion');
  });

  it('cerrar sin factura → sin_factura', async () => {
    const { entregaId, items } = await entregaCon(2);
    await marcarTodos(items);
    await falla(cerrar(entregaId), 'sin_factura');
  });

  it('todo ok + factura leída sin diferencias → cerrada_ok', async () => {
    const { entregaId, items } = await entregaCon(2);
    await marcarTodos(items);
    await registrarFactura(entregaId);
    const e = await cerrar(entregaId, 'Todo bien');
    expect(e.estado).toBe('cerrada_ok');
    expect(e.cerrada_por).toBe(receptor);
    expect(e.cerrada_en).not.toBeNull();
    expect(e.comentario_cierre).toBe('Todo bien');
  });

  it('un renglón con problema → cerrada_con_diferencias', async () => {
    const { entregaId, items } = await entregaCon(2);
    await marcar(items[0], 'ok');
    await marcar(items[1], 'problema', { tipo: 'mal_estado', cantidad: 10 });
    await registrarFactura(entregaId);
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
  });

  it('factura sin_lectura → cerrada_con_diferencias', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await registrarFactura(entregaId, { estado: 'sin_lectura' });
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
  });

  it('factura leída con diferencias → cerrada_con_diferencias', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await registrarFactura(entregaId, { hayDiferencias: true });
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
  });

  it('factura leída sin comparación guardada → cerrada_con_diferencias', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await comoUsuario(db, receptor, () =>
      db.query(`select registrar_factura($1, null, '{}', 'leida', null, null, null, null)`, [entregaId]),
    );
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
  });

  it('un problema general (que no es no_vino) → cerrada_con_diferencias', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await registrarFactura(entregaId);
    await reportarProblema(entregaId, 'fuera_horario');
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
  });

  it('no_vino → cierra sin renglones marcados ni factura, con diferencias', async () => {
    const { entregaId } = await entregaCon(2);
    await reportarProblema(entregaId, 'no_vino');
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
  });

  // ------------------------------------------------------------------ RF 1: reintentos de la cola

  it('(RF 1) marcar_item dos veces con el mismo id_cliente → una fila, sin cambios la segunda vez', async () => {
    const { items } = await entregaCon(1);
    const idCliente = randomUUID();
    const primera = await marcar(items[0], 'problema', { tipo: 'faltante', idCliente, marcadoEn: `now() - interval '1 minute'` });
    const segunda = await marcar(items[0], 'problema', { tipo: 'faltante', idCliente });
    expect(segunda).toEqual(primera);
    const n = await db.query(`select * from entrega_items where id_cliente = $1`, [idCliente]);
    expect(n.rows).toHaveLength(1);
  });

  it('(RF 1) registrar_factura dos veces con el mismo id_cliente → una fila', async () => {
    const { entregaId } = await entregaCon(1);
    const idCliente = randomUUID();
    const a = await registrarFactura(entregaId, { idCliente });
    const b = await registrarFactura(entregaId, { idCliente });
    expect(b.id).toBe(a.id);
    const n = await db.query(`select * from facturas where entrega_id = $1`, [entregaId]);
    expect(n.rows).toHaveLength(1);
  });

  it('(RF 1) reportar_problema dos veces con el mismo id_cliente → una fila', async () => {
    const { entregaId } = await entregaCon(1);
    const idCliente = randomUUID();
    const a = await reportarProblema(entregaId, 'fuera_horario', null, idCliente);
    const b = await reportarProblema(entregaId, 'fuera_horario', null, idCliente);
    expect(b.id).toBe(a.id);
    const n = await db.query(`select * from problemas_entrega where entrega_id = $1`, [entregaId]);
    expect(n.rows).toHaveLength(1);
  });

  it('(RF 1) cerrar_entrega dos veces → mismo resultado, sin error', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await registrarFactura(entregaId);
    const a = await cerrar(entregaId);
    const b = await cerrar(entregaId, 'otro comentario');
    expect(b).toEqual(a);
    expect(b.estado).toBe('cerrada_ok');
  });

  it('(RF 1) un reintento de algo ya aplicado no falla aunque la entrega se haya cerrado después', async () => {
    const { entregaId, items } = await entregaCon(1);
    const idMarca = randomUUID();
    const idFactura = randomUUID();
    const m = await marcar(items[0], 'ok', { idCliente: idMarca });
    const f = await registrarFactura(entregaId, { idCliente: idFactura });
    await cerrar(entregaId);
    expect((await marcar(items[0], 'ok', { idCliente: idMarca })).id).toBe(m.id);
    expect((await registrarFactura(entregaId, { idCliente: idFactura })).id).toBe(f.id);
  });

  // ------------------------------------------------------------------ RF 2: entrega cerrada y reapertura

  it('(RF 2) no se marca, ni se reporta, ni se registra factura en una entrega cerrada', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await registrarFactura(entregaId);
    await cerrar(entregaId);
    await falla(marcar(items[0], 'problema', { tipo: 'mal_estado', cantidad: 10 }), 'entrega_cerrada');
    await falla(reportarProblema(entregaId, 'fuera_horario'), 'entrega_cerrada');
    await falla(registrarFactura(entregaId), 'entrega_cerrada');
    expect((await item(items[0])).estado).toBe('ok');
  });

  it('(RF 2) tras reabrir: marca vieja no pisa, marca nueva aplica, marca de antes de reabrir → entrega_cerrada', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcar(items[0], 'ok', { marcadoEn: `now() - interval '2 hours'` }); // antes de cerrar y de reabrir
    await registrarFactura(entregaId);
    await cerrar(entregaId);
    const reabierta = await reabrir(entregaId);
    expect(reabierta.estado).toBe('en_recepcion');
    expect(reabierta.reabierta_en).not.toBeNull();
    expect(reabierta.cerrada_en).toBeNull();
    expect(reabierta.cerrada_por).toBeNull();
    // Hacemos como que la reapertura fue hace una hora, para que las horas de las marcas de abajo
    // queden en el pasado (marcar_item no acepta horas futuras).
    await db.query(`update entregas set reabierta_en = now() - interval '1 hour' where id = $1`, [entregaId]);

    const desde = (min: number) =>
      `(select reabierta_en from entregas where id = '${entregaId}') + interval '${min} minutes'`;

    // Marca vigente, hecha después de reabrir.
    const vigente = await marcar(items[0], 'problema', { tipo: 'mal_estado', cantidad: 10, marcadoEn: desde(10) });
    expect(vigente.estado).toBe('problema');
    // Llega tarde una marca hecha antes que la vigente (pero después de reabrir): no pisa.
    const vieja = await marcar(items[0], 'ok', { marcadoEn: desde(5) });
    expect(vieja.estado).toBe('problema');
    expect((await item(items[0])).estado).toBe('problema');
    // Una marca posterior a la vigente sí aplica.
    const nueva = await marcar(items[0], 'ok', { marcadoEn: desde(20) });
    expect(nueva.estado).toBe('ok');
    expect(nueva.tipo_problema).toBeNull();
    // Una marca hecha antes de la reapertura (cuando estaba cerrada) se rechaza.
    await falla(marcar(items[0], 'problema', { tipo: 'faltante', marcadoEn: desde(-1) }), 'entrega_cerrada');
    expect((await item(items[0])).estado).toBe('ok');
  });

  it('(RF 2) tras reabrir, un cierre de antes de la reapertura → entrega_cerrada; uno posterior cierra', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await registrarFactura(entregaId);
    // El cierre se aplicó pero el teléfono no recibió la respuesta; el admin reabre.
    const primero = await cerrar(entregaId, 'Primer cierre');
    await reabrir(entregaId);
    // La cola reintenta el cierre viejo: no deshace la reapertura.
    await falla(cerrar(entregaId, 'Primer cierre', primero.cerrada_en), 'entrega_cerrada');
    const sigue = await db.query<Entrega>(`select * from entregas where id = $1`, [entregaId]);
    expect(sigue.rows[0].estado).toBe('en_recepcion');
    expect(sigue.rows[0].cerrada_por).toBeNull();
    expect(sigue.rows[0].cerrada_en).toBeNull();
    // Un cierre hecho después de reabrir, con la factura nueva, sí cierra.
    await registrarFactura(entregaId);
    const nuevo = await cerrar(entregaId, 'Segundo cierre');
    expect(nuevo.estado).toBe('cerrada_ok');
    expect(nuevo.comentario_cierre).toBe('Segundo cierre');
  });

  it('reabrir tras cerrar sin lectura: una factura nueva leída sin diferencias cierra cerrada_ok', async () => {
    const { entregaId, items } = await entregaCon(2);
    await marcarTodos(items);
    await registrarFactura(entregaId, { estado: 'sin_lectura' });
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
    await reabrir(entregaId);
    // La factura vieja queda claramente antes de la reapertura (sin depender de la resolución del reloj).
    await db.query(`update facturas set creada_en = creada_en - interval '1 minute' where entrega_id = $1`, [entregaId]);
    await registrarFactura(entregaId, { estado: 'leida', hayDiferencias: false });
    expect((await cerrar(entregaId, 'Ahora sí')).estado).toBe('cerrada_ok');
  });

  it('reabrir y cerrar sin cargar una factura nueva → sin_factura', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await registrarFactura(entregaId);
    expect((await cerrar(entregaId)).estado).toBe('cerrada_ok');
    await reabrir(entregaId);
    await db.query(`update facturas set creada_en = creada_en - interval '1 minute' where entrega_id = $1`, [entregaId]);
    await falla(cerrar(entregaId), 'sin_factura');
    expect(await estadoDe(entregaId)).toBe('en_recepcion');
  });

  it('reportar_problema "otro" sin comentario → dato_invalido', async () => {
    const { entregaId } = await entregaCon(1);
    await falla(reportarProblema(entregaId, 'otro'), 'dato_invalido');
    await falla(reportarProblema(entregaId, 'otro', '  '), 'dato_invalido');
    const p = await reportarProblema(entregaId, 'otro', 'Vino otro chofer');
    expect(p.id).toBeTruthy();
  });

  it('reabrir una entrega que no está cerrada la devuelve sin cambios', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcar(items[0], 'ok');
    const e = await reabrir(entregaId);
    expect(e.estado).toBe('en_recepcion');
    expect(e.reabierta_en).toBeNull();
  });

  // ------------------------------------------------------------------ validaciones de la marca

  it('faltante deja la cantidad recibida en 0', async () => {
    const { items } = await entregaCon(1);
    const i = await marcar(items[0], 'problema', { tipo: 'faltante', cantidad: 5 });
    expect(Number(i.cantidad_recibida)).toBe(0);
    expect(i.tipo_problema).toBe('faltante');
  });

  it('otro sin comentario → dato_invalido', async () => {
    const { items } = await entregaCon(1);
    await falla(marcar(items[0], 'problema', { tipo: 'otro', cantidad: 10 }), 'dato_invalido');
    await falla(marcar(items[0], 'problema', { tipo: 'otro', cantidad: 10, comentario: '   ' }), 'dato_invalido');
    const i = await marcar(items[0], 'problema', { tipo: 'otro', cantidad: 10, comentario: 'Vino otra marca' });
    expect(i.comentario).toBe('Vino otra marca');
  });

  it('problema sin tipo → dato_invalido', async () => {
    const { items } = await entregaCon(1);
    await falla(marcar(items[0], 'problema', { cantidad: 10 }), 'dato_invalido');
  });

  it('problema sin cantidad recibida → dato_invalido en todo tipo salvo faltante', async () => {
    const { items } = await entregaCon(1);
    for (const tipo of ['cantidad_distinta', 'mal_estado', 'producto_equivocado']) {
      await falla(marcar(items[0], 'problema', { tipo }), 'dato_invalido');
    }
    await falla(marcar(items[0], 'problema', { tipo: 'otro', comentario: 'Vino otra marca' }), 'dato_invalido');
    const i = await marcar(items[0], 'problema', { tipo: 'cantidad_distinta', cantidad: 7.5 });
    expect(Number(i.cantidad_recibida)).toBe(7.5);
    const f = await marcar(items[0], 'problema', { tipo: 'faltante' });
    expect(Number(f.cantidad_recibida)).toBe(0);
  });

  it('una marca con la hora del teléfono en el futuro se guarda con la hora del servidor', async () => {
    const { items } = await entregaCon(1);
    const adelantada = await marcar(items[0], 'ok', { marcadoEn: `now() + interval '1 day'` });
    const ahora = await db.query<{ ahora: Date }>(`select now() as ahora`);
    expect(adelantada.marcado_en!.getTime()).toBeLessThanOrEqual(ahora.rows[0].ahora.getTime());
    // La marca siguiente, con hora real, no queda bloqueada por la adelantada.
    const siguiente = await marcar(items[0], 'problema', { tipo: 'faltante' });
    expect(siguiente.estado).toBe('problema');
  });

  it('pendiente (deshacer) limpia tipo, cantidad, comentario y foto', async () => {
    const { items } = await entregaCon(1);
    await marcar(items[0], 'problema', {
      tipo: 'cantidad_distinta',
      cantidad: 3,
      comentario: 'Vinieron 3',
      foto: 'x/foto.jpg',
      marcadoEn: `now() - interval '1 minute'`,
    });
    // Aunque lleguen datos, deshacer los ignora.
    const i = await marcar(items[0], 'pendiente', { tipo: 'mal_estado', cantidad: 1, comentario: 'resto', foto: 'x/otra.jpg' });
    expect(i.estado).toBe('pendiente');
    expect(i.tipo_problema).toBeNull();
    expect(i.cantidad_recibida).toBeNull();
    expect(i.comentario).toBeNull();
    expect(i.foto_path).toBeNull();
  });

  it('un renglón que no existe → dato_invalido', async () => {
    await falla(marcar(randomUUID(), 'ok'), 'dato_invalido');
  });

  // ------------------------------------------------------------------ factura repetida

  it('factura_ya_usada devuelve la fecha de otra entrega con el mismo CUIT/pto/nro, y null para la misma', async () => {
    const qr = { cuit: '20123456789', ptoVta: 3, tipoCmp: 1, nroCmp: 1234, fecha: '2026-10-19', importe: 1500 };
    const a = await entregaCon(1, `'2026-10-19'`);
    await registrarFactura(a.entregaId, { qr });
    const b = await entregaCon(1);

    const usada = (cuit: string, pto: number, nro: number, entrega: string) =>
      comoUsuario(db, receptor, () =>
        db.query<{ f: string | null }>(`select factura_ya_usada($1, $2, $3, $4)::text as f`, [cuit, pto, nro, entrega]),
      ).then((r) => r.rows[0].f);

    expect(await usada('20123456789', 3, 1234, b.entregaId)).toBe('2026-10-19');
    expect(await usada('20123456789', 3, 1234, a.entregaId)).toBeNull();
    expect(await usada('20123456789', 3, 1235, b.entregaId)).toBeNull();
  });
  // ------------------------------------------------------------------ 008: problemas y facturas tras reabrir, tipoCmp

  it('(008a) un problema general de antes de reabrir ya no cuenta: con todo ok y factura nueva cierra cerrada_ok', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await reportarProblema(entregaId, 'fuera_horario');
    await registrarFactura(entregaId);
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
    await reabrir(entregaId);
    await db.query(`update facturas set creada_en = creada_en - interval '1 minute' where entrega_id = $1`, [entregaId]);
    await db.query(`update problemas_entrega set creado_en = creado_en - interval '1 minute' where entrega_id = $1`, [entregaId]);
    await registrarFactura(entregaId);
    expect((await cerrar(entregaId)).estado).toBe('cerrada_ok');
  });

  it('(008a) un problema general anotado después de reabrir sí cuenta', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await registrarFactura(entregaId);
    expect((await cerrar(entregaId)).estado).toBe('cerrada_ok');
    await reabrir(entregaId);
    await db.query(`update facturas set creada_en = creada_en - interval '1 minute' where entrega_id = $1`, [entregaId]);
    await reportarProblema(entregaId, 'otro', 'Faltó el remito');
    await registrarFactura(entregaId);
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
  });

  it('(008a) un "no vino" de antes de reabrir no cierra solo: hace falta marcar y cargar la factura', async () => {
    const { entregaId, items } = await entregaCon(1);
    await reportarProblema(entregaId, 'no_vino');
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
    await reabrir(entregaId);
    await db.query(`update problemas_entrega set creado_en = creado_en - interval '1 minute' where entrega_id = $1`, [entregaId]);
    await falla(cerrar(entregaId), 'faltan_items');
    await marcarTodos(items);
    await falla(cerrar(entregaId), 'sin_factura');
    await registrarFactura(entregaId);
    expect((await cerrar(entregaId)).estado).toBe('cerrada_ok');
  });

  it('(008a) un "no vino" anotado después de reabrir sí cierra sin más', async () => {
    const { entregaId, items } = await entregaCon(1);
    await marcarTodos(items);
    await registrarFactura(entregaId);
    await cerrar(entregaId);
    await reabrir(entregaId);
    await db.query(`update facturas set creada_en = creada_en - interval '1 minute' where entrega_id = $1`, [entregaId]);
    await reportarProblema(entregaId, 'no_vino');
    expect((await cerrar(entregaId)).estado).toBe('cerrada_con_diferencias');
  });

  it('(008b) factura_ya_usada también compara el tipo de comprobante; con 4 argumentos sigue andando', async () => {
    const qr = { cuit: '20123456789', ptoVta: 7, tipoCmp: 1, nroCmp: 555, fecha: '2026-10-18', importe: 900 };
    const a = await entregaCon(1, `'2026-10-18'`);
    await registrarFactura(a.entregaId, { qr });
    const b = await entregaCon(1);
    const usada5 = (tipo: number | null) =>
      comoUsuario(db, receptor, () =>
        db.query<{ f: string | null }>(`select factura_ya_usada($1, $2, $3, $4, $5)::text as f`, ['20123456789', 7, 555, b.entregaId, tipo]),
      ).then((r) => r.rows[0].f);
    expect(await usada5(1)).toBe('2026-10-18');
    expect(await usada5(3)).toBeNull(); // nota de crédito con el mismo número: otro comprobante
    expect(await usada5(null)).toBe('2026-10-18');
    const usada4 = await comoUsuario(db, receptor, () =>
      db.query<{ f: string | null }>(`select factura_ya_usada(p_cuit => $1, p_pto_vta => $2, p_nro => $3, p_entrega => $4)::text as f`, [
        '20123456789', 7, 555, b.entregaId,
      ]),
    );
    expect(usada4.rows[0].f).toBe('2026-10-18');
  });

  it('(008c) facturas.creada_en y problemas_entrega.creado_en usan clock_timestamp()', async () => {
    const r = await db.query<{ tabla: string; d: string }>(
      `select table_name as tabla, column_default as d from information_schema.columns
       where (table_name, column_name) in (('facturas', 'creada_en'), ('problemas_entrega', 'creado_en'))`,
    );
    expect(r.rows.map((x) => x.d)).toEqual(['clock_timestamp()', 'clock_timestamp()']);
  });

  // ------------------------------------------------------------------ 013: finalizar desde el admin

  type Finalizada = Entrega & { finalizada_por_admin: boolean };

  async function finalizar(entregaId: string, motivo: string | null = null): Promise<Finalizada> {
    const r = await comoUsuario(db, admin, () =>
      db.query<Finalizada>(`select * from finalizar_entrega($1, $2)`, [entregaId, motivo]),
    );
    return r.rows[0];
  }

  it('(013) el admin finaliza sin marcar nada ni factura: con diferencias, marcada como suya', async () => {
    const { entregaId, items } = await entregaCon(2);
    await marcar(items[0], 'ok');
    const e = await finalizar(entregaId, '  El receptor se quedó sin batería  ');
    expect(e).toMatchObject({ estado: 'cerrada_con_diferencias', finalizada_por_admin: true, cerrada_por: admin });
    expect(e.comentario_cierre).toBe('El receptor se quedó sin batería');
    expect(e.cerrada_en).not.toBeNull();
    expect((await item(items[1])).estado).toBe('pendiente');
  });

  it('(013) con todo ok y nada para revisar queda cerrada_ok aunque no haya factura', async () => {
    const { entregaId, items } = await entregaCon(2);
    await marcarTodos(items);
    const e = await finalizar(entregaId);
    expect(e.estado).toBe('cerrada_ok');
    expect(e.comentario_cierre).toBeNull();
  });

  it('(013) una entrega programada sin tocar también se puede finalizar', async () => {
    const { entregaId } = await entregaCon(1);
    expect((await finalizar(entregaId)).estado).toBe('cerrada_con_diferencias');
  });

  it('(013) solo el admin; una ya cerrada se devuelve sin cambios', async () => {
    const { entregaId, items } = await entregaCon(1);
    await expect(
      comoUsuario(db, receptor, () => db.query(`select * from finalizar_entrega($1)`, [entregaId])),
    ).rejects.toMatchObject({ code: 'P0001', message: 'solo_admin' });
    await marcar(items[0], 'ok');
    await registrarFactura(entregaId);
    await cerrar(entregaId);
    const e = await finalizar(entregaId, 'no debería quedar');
    expect(e).toMatchObject({ estado: 'cerrada_ok', finalizada_por_admin: false, cerrada_por: receptor });
  });

  it('(013) reabrir limpia la marca; el receptor ya no puede marcar en una finalizada', async () => {
    const { entregaId, items } = await entregaCon(1);
    await finalizar(entregaId);
    await falla(marcar(items[0], 'ok'), 'entrega_cerrada');
    const r = (await reabrir(entregaId)) as Finalizada;
    expect(r).toMatchObject({ estado: 'en_recepcion', finalizada_por_admin: false, cerrada_por: null });
  });
});
