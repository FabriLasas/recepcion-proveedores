import { describe, expect, it } from 'vitest';
import type { Cambio } from './cola.logica';
import { estadoLocal } from './cola.logica';
import type { EntregaDetalle, EntregaResumen, ItemDetalle } from './dominio';
import {
  HOLGURA_GESTO,
  borradorInicial,
  cambioOk,
  cambioPendiente,
  cambioProblema,
  cambioRestaurar,
  cambiosNoVino,
  cantidadParaCampo,
  cierraLaEntrega,
  contarFaltantes,
  desplazamientoDeslizar,
  describirProblema,
  intencionGesto,
  paraHoy,
  pasoElUmbral,
  plegarConfirmados,
  problemasVista,
  puedeEscanear,
  resolverDeslizar,
  tamanoReducido,
  textoFaltan,
  umbralDeslizar,
  validarProblemaGeneral,
  validarProblemaItem,
} from './recepcion.logica';

const HOY = '2026-10-22';
const AHORA = '2026-10-22T14:00:00.000Z';

function entrega(id: string, fecha: string, estado: EntregaResumen['estado'], atrasada = false): EntregaResumen {
  return { id, fecha, estado, proveedor_id: 'p', proveedor_nombre: 'Prov ' + id, marcados: 0, total: 3, conProblema: 0, atrasada };
}

describe('Hoy: hoy + atrasadas abiertas', () => {
  it('deja las de hoy (en cualquier estado) y las atrasadas abiertas; saca mañana y las cerradas viejas', () => {
    const lista = [
      entrega('a', '2026-10-20', 'en_recepcion'),
      entrega('b', '2026-10-21', 'cerrada_ok'),
      entrega('c', HOY, 'programada'),
      entrega('d', HOY, 'cerrada_con_diferencias'),
      entrega('e', '2026-10-23', 'programada'),
      entrega('f', '2026-10-01', 'programada'),
    ];
    expect(paraHoy(lista, HOY).map((e) => e.id)).toEqual(['a', 'c', 'd', 'f']);
  });
  it('recalcula "atrasada" con la fecha de hoy que se pasa', () => {
    const r = paraHoy([entrega('a', '2026-10-21', 'programada', false), entrega('b', HOY, 'programada', true)], HOY);
    expect(r.find((e) => e.id === 'a')?.atrasada).toBe(true);
    expect(r.find((e) => e.id === 'b')?.atrasada).toBe(false);
  });
  it('no toca la lista que recibe', () => {
    const lista = [entrega('a', '2026-10-21', 'programada', false)];
    paraHoy(lista, HOY);
    expect(lista[0].atrasada).toBe(false);
  });
});

describe('Escanear factura: "Faltan N productos" / "Falta 1 producto"', () => {
  const items = (...e: ('ok' | 'problema' | 'pendiente')[]) => e.map((estado) => ({ estado }));
  it('cuenta los pendientes', () => {
    expect(contarFaltantes(items('ok', 'problema', 'pendiente', 'pendiente'))).toBe(2);
    expect(contarFaltantes(items('ok', 'ok'))).toBe(0);
    expect(contarFaltantes([])).toBe(0);
  });
  it('singular y plural', () => {
    expect(textoFaltan(1)).toBe('Falta 1 producto');
    expect(textoFaltan(2)).toBe('Faltan 2 productos');
    expect(textoFaltan(12)).toBe('Faltan 12 productos');
  });
  it('se habilita solo con todo marcado (ok o problema)', () => {
    expect(puedeEscanear(items('ok', 'ok', 'problema'))).toBe(true);
    expect(puedeEscanear(items('ok', 'pendiente'))).toBe(false);
  });
});

describe('deslizar un renglón', () => {
  it('el umbral es el 30 % del ancho, entre 72 y 120 px', () => {
    expect(umbralDeslizar(200)).toBe(72);
    expect(umbralDeslizar(360)).toBeCloseTo(108);
    expect(umbralDeslizar(1000)).toBe(120);
  });
  it('derecha = llegó bien, izquierda = problema, poco arrastre = nada', () => {
    expect(resolverDeslizar(150, 360)).toBe('ok');
    expect(resolverDeslizar(-150, 360)).toBe('problema');
    expect(resolverDeslizar(100, 360)).toBe(null);
    expect(resolverDeslizar(-30, 360)).toBe(null);
    expect(resolverDeslizar(0, 360)).toBe(null);
  });
  it('justo en el umbral cuenta', () => {
    const u = umbralDeslizar(360);
    expect(resolverDeslizar(u, 360)).toBe('ok');
    expect(resolverDeslizar(-u, 360)).toBe('problema');
    expect(pasoElUmbral(u - 1, 360)).toBe(false);
    expect(pasoElUmbral(-u, 360)).toBe(true);
  });
  it('un chicotazo rápido cuenta aunque sea corto, pero no uno rápido de menos de 40 px', () => {
    expect(resolverDeslizar(50, 360, 0.8)).toBe('ok');
    expect(resolverDeslizar(-50, 360, -0.8)).toBe('problema');
    expect(resolverDeslizar(30, 360, 0.9)).toBe(null);
    expect(resolverDeslizar(50, 360, 0.2)).toBe(null);
  });
  it('intención del gesto: espera, horizontal o vertical (scrolleo)', () => {
    expect(intencionGesto(HOLGURA_GESTO - 1, 3)).toBe(null);
    expect(intencionGesto(30, 4)).toBe('horizontal');
    expect(intencionGesto(-30, 10)).toBe('horizontal');
    expect(intencionGesto(5, 30)).toBe('vertical');
    expect(intencionGesto(20, 20)).toBe('vertical');
    expect(intencionGesto(20, 16)).toBe(null); // diagonal: todavía no se sabe
  });
  it('el desplazamiento sigue al dedo hasta el umbral y después frena, sin pasar el tope', () => {
    const u = umbralDeslizar(360);
    expect(desplazamientoDeslizar(40, 360)).toBe(40);
    expect(desplazamientoDeslizar(-u, 360)).toBe(-u);
    const mas = desplazamientoDeslizar(u + 100, 360);
    expect(mas).toBeGreaterThan(u);
    expect(mas).toBeLessThan(u + 100);
    expect(desplazamientoDeslizar(5000, 360)).toBeLessThanOrEqual(360 * 0.55);
    expect(desplazamientoDeslizar(-5000, 360)).toBeLessThan(0);
  });
});

describe('hoja de problema: reglas de la base', () => {
  const borrador = (o: Partial<{ tipo: any; cantidad: string; comentario: string }>) => ({ tipo: null, cantidad: '10', comentario: '', ...o });

  it('sin tipo no se puede guardar', () => {
    const r = validarProblemaItem(borrador({}));
    expect(r.marca).toBeNull();
    expect(r.errores.tipo).toBeTruthy();
  });
  it('faltante fuerza la cantidad en 0, aunque haya otra escrita o esté vacía o rota', () => {
    for (const cantidad of ['10', '', 'abc']) {
      const r = validarProblemaItem(borrador({ tipo: 'faltante', cantidad }));
      expect(r.errores).toEqual({});
      expect(r.marca).toEqual({ tipo_problema: 'faltante', cantidad: 0 });
    }
  });
  it('los demás tipos necesitan la cantidad recibida', () => {
    for (const tipo of ['cantidad_distinta', 'mal_estado', 'producto_equivocado'] as const) {
      const vacia = validarProblemaItem(borrador({ tipo, cantidad: '  ' }));
      expect(vacia.marca).toBeNull();
      expect(vacia.errores.cantidad).toBe('Poné cuánto llegó.');
      const mala = validarProblemaItem(borrador({ tipo, cantidad: '2 kilos' }));
      expect(mala.errores.cantidad).toContain('no es válida');
      const negativa = validarProblemaItem(borrador({ tipo, cantidad: '-3' }));
      expect(negativa.marca).toBeNull();
      const ok = validarProblemaItem(borrador({ tipo, cantidad: '7,5' }));
      expect(ok.marca).toEqual({ tipo_problema: tipo, cantidad: 7.5 });
    }
  });
  it('0 es una cantidad recibida válida (llegó todo mal)', () => {
    expect(validarProblemaItem(borrador({ tipo: 'mal_estado', cantidad: '0' })).marca?.cantidad).toBe(0);
  });
  it('"otro" necesita comentario (no alcanza con espacios)', () => {
    const sin = validarProblemaItem(borrador({ tipo: 'otro', comentario: '   ' }));
    expect(sin.marca).toBeNull();
    expect(sin.errores.comentario).toBeTruthy();
    const con = validarProblemaItem(borrador({ tipo: 'otro', comentario: '  Vino otro envase  ' }));
    expect(con.marca).toEqual({ tipo_problema: 'otro', cantidad: 10, comentario: 'Vino otro envase' });
  });
  it('el comentario es opcional en los otros tipos y se recorta; vacío no se manda', () => {
    expect(validarProblemaItem(borrador({ tipo: 'mal_estado', comentario: ' golpeado ' })).marca?.comentario).toBe('golpeado');
    expect('comentario' in validarProblemaItem(borrador({ tipo: 'mal_estado', comentario: ' ' })).marca!).toBe(false);
  });
  it('junta los errores de cantidad y comentario de "otro"', () => {
    const r = validarProblemaItem(borrador({ tipo: 'otro', cantidad: '', comentario: '' }));
    expect(Object.keys(r.errores).sort()).toEqual(['cantidad', 'comentario']);
  });

  it('arranca con la cantidad pedida precargada y sin tipo', () => {
    expect(borradorInicial({ estado: 'pendiente', cantidad_pedida: 2.5 })).toEqual({ tipo: null, cantidad: '2,5', comentario: '' });
    expect(borradorInicial({ estado: 'ok', cantidad_pedida: 1200 }).cantidad).toBe('1200'); // sin separador de miles
  });
  it('si ya tenía un problema, arranca con lo anotado', () => {
    expect(
      borradorInicial({ estado: 'problema', cantidad_pedida: 25, tipo_problema: 'mal_estado', cantidad_recibida: 20, comentario: 'Golpes' })
    ).toEqual({ tipo: 'mal_estado', cantidad: '20', comentario: 'Golpes' });
    // en un faltante la cantidad guardada es 0: al cambiar de tipo conviene volver a la pedida
    expect(borradorInicial({ estado: 'problema', cantidad_pedida: 6, tipo_problema: 'faltante', cantidad_recibida: 0 }).cantidad).toBe('6');
  });
  it('cantidadParaCampo va con coma y sin ruido de decimales', () => {
    expect(cantidadParaCampo(0.1 + 0.2)).toBe('0,3');
    expect(cantidadParaCampo(3)).toBe('3');
  });
  it('lo que arma la hoja se lee de vuelta con la cantidad pedida', () => {
    const b = borradorInicial({ estado: 'pendiente', cantidad_pedida: 12.5 });
    expect(validarProblemaItem({ ...b, tipo: 'cantidad_distinta' }).marca?.cantidad).toBe(12.5);
  });

  it('describe el problema para el renglón', () => {
    expect(describirProblema({ unidad: 'kg', tipo_problema: 'faltante', cantidad_recibida: 0 })).toBe('Faltante');
    expect(describirProblema({ unidad: 'kg', tipo_problema: 'mal_estado', cantidad_recibida: 20 })).toBe('Mal estado · llegaron 20 kg');
    expect(describirProblema({ unidad: 'caja', tipo_problema: 'cantidad_distinta', cantidad_recibida: 1 })).toBe('Cantidad distinta · llegó 1 caja');
    expect(describirProblema({ unidad: 'kg', tipo_problema: null, cantidad_recibida: null })).toBe('Problema');
  });
});

describe('problema general', () => {
  it('hace falta elegir un tipo', () => {
    expect(validarProblemaGeneral(null, '').problema).toBeNull();
  });
  it('"otro" necesita comentario', () => {
    const r = validarProblemaGeneral('otro', '  ');
    expect(r.problema).toBeNull();
    expect(r.errores.comentario).toBeTruthy();
    expect(validarProblemaGeneral('otro', ' Faltó el remito ').problema).toEqual({ tipo_problema: 'otro', comentario: 'Faltó el remito' });
  });
  it('los demás aceptan comentario vacío (queda null)', () => {
    expect(validarProblemaGeneral('fuera_horario', '').problema).toEqual({ tipo_problema: 'fuera_horario', comentario: null });
    expect(validarProblemaGeneral('no_vino', 'Avisaron que no salía').problema?.comentario).toBe('Avisaron que no salía');
  });
  it('solo "no vino" cierra la entrega (y pide confirmación)', () => {
    expect(cierraLaEntrega('no_vino')).toBe(true);
    expect(cierraLaEntrega('fuera_horario')).toBe(false);
    expect(cierraLaEntrega('otro')).toBe(false);
  });
});

describe('cambios para la cola', () => {
  it('ok y pendiente', () => {
    expect(cambioOk('c1', 'i1', 'e1', AHORA)).toEqual({ id: 'c1', tipo: 'marcar', item_id: 'i1', entrega_id: 'e1', estado: 'ok', marcado_en: AHORA });
    expect(cambioPendiente('c2', 'i1', 'e1', AHORA).estado).toBe('pendiente');
  });
  it('problema: faltante siempre con cantidad 0; foto y comentario solo si hay', () => {
    const f = cambioProblema('c', 'i', 'e', { tipo_problema: 'faltante', cantidad: 7 }, AHORA);
    expect(f.cantidad).toBe(0);
    expect('foto_local' in f).toBe(false);
    expect('comentario' in f).toBe(false);
    const m = cambioProblema('c', 'i', 'e', { tipo_problema: 'mal_estado', cantidad: 20, comentario: 'Golpes' }, AHORA, 'cola/x.jpg');
    expect(m).toMatchObject({ estado: 'problema', tipo_problema: 'mal_estado', cantidad: 20, comentario: 'Golpes', foto_local: 'cola/x.jpg' });
  });
  it('restaurar devuelve el renglón a como estaba', () => {
    expect(cambioRestaurar('c', 'i', 'e', { id: 'i', estado: 'pendiente' }, AHORA).estado).toBe('pendiente');
    expect(cambioRestaurar('c', 'i', 'e', { id: 'i', estado: 'ok' }, AHORA).estado).toBe('ok');
    expect(
      cambioRestaurar('c', 'i', 'e', { id: 'i', estado: 'problema', tipo_problema: 'mal_estado', cantidad_recibida: 20, comentario: 'Golpes' }, AHORA)
    ).toMatchObject({ estado: 'problema', tipo_problema: 'mal_estado', cantidad: 20, comentario: 'Golpes' });
  });
  it('"no vino" = problema no_vino y después cerrar, con la hora', () => {
    const [p, c] = cambiosNoVino({ problema: 'p1', cierre: 'c1' }, 'e1', null, AHORA);
    expect(p).toEqual({ id: 'p1', tipo: 'problema', entrega_id: 'e1', tipo_problema: 'no_vino', comentario: null });
    expect(c).toEqual({ id: 'c1', tipo: 'cerrar', entrega_id: 'e1', comentario: null, cerrado_en: AHORA });
  });
});

function item(id: string, estado: ItemDetalle['estado'] = 'pendiente', extra: Partial<ItemDetalle> = {}): ItemDetalle {
  return {
    id,
    producto_id: 'prod-' + id,
    nombre: 'Producto ' + id,
    unidad: 'kg',
    cantidad_pedida: 10,
    estado,
    tipo_problema: null,
    cantidad_recibida: null,
    comentario: null,
    foto_url: null,
    marcado_por: null,
    marcado_en: null,
    ...extra,
  };
}

function detalle(items: ItemDetalle[], extra: Partial<EntregaDetalle> = {}): EntregaDetalle {
  return {
    id: 'e1',
    fecha: HOY,
    estado: 'programada',
    comentario_cierre: null,
    creada_en: AHORA,
    cerrada_en: null,
    cerrada_por: null,
    reabierta_en: null,
    atrasada: false,
    proveedor: { id: 'p', nombre: 'Prov', cuit: null, telefono: null },
    items,
    problemas: [],
    facturas: [],
    ...extra,
  };
}

const propio = (c: Omit<Cambio, 'usuario_id'>): Cambio => ({ ...c, usuario_id: 'u1' }) as Cambio;

describe('lo que se ve con la cola encima (3/3 y botón)', () => {
  it('2 ok + 1 faltante → 3 marcados y se puede escanear; deshacer uno → falta 1', () => {
    const servidor = { items: [item('i1'), item('i2'), item('i3')] };
    const cola: Cambio[] = [
      propio(cambioOk('c1', 'i1', 'e1', AHORA)),
      propio(cambioOk('c2', 'i2', 'e1', AHORA)),
      propio(cambioProblema('c3', 'i3', 'e1', { tipo_problema: 'faltante', cantidad: 0 }, AHORA)),
    ];
    const lleno = estadoLocal(servidor, cola, 'e1', 'u1');
    expect(contarFaltantes(lleno.items)).toBe(0);
    expect(puedeEscanear(lleno.items)).toBe(true);
    expect(lleno.items.find((i) => i.id === 'i3')).toMatchObject({ estado: 'problema', tipo_problema: 'faltante', cantidad_recibida: 0 });

    const deshecho = estadoLocal(servidor, [...cola, propio(cambioPendiente('c4', 'i2', 'e1', AHORA))], 'e1', 'u1');
    expect(contarFaltantes(deshecho.items)).toBe(1);
    expect(textoFaltan(contarFaltantes(deshecho.items))).toBe('Falta 1 producto');
    expect(puedeEscanear(deshecho.items)).toBe(false);
  });
});

describe('problemas generales a la vista', () => {
  it('junta los del servidor con los que esperan en la cola (solo los del usuario y la entrega)', () => {
    const servidor = [{ id: 'pe1', tipo: 'fuera_horario' as const, comentario: 'Llegó a las 11', creado_por: 'Ana', creado_en: AHORA }];
    const cola: Cambio[] = [
      propio({ id: 'q1', tipo: 'problema', entrega_id: 'e1', tipo_problema: 'otro', comentario: 'Sin remito' }),
      propio({ id: 'q2', tipo: 'problema', entrega_id: 'otra', tipo_problema: 'no_vino', comentario: null }),
      { id: 'q3', usuario_id: 'u2', tipo: 'problema', entrega_id: 'e1', tipo_problema: 'no_vino', comentario: null },
      propio(cambioOk('q4', 'i1', 'e1', AHORA)),
    ];
    const v = problemasVista(servidor, cola, 'e1', 'u1');
    expect(v.map((p) => [p.id, p.sinSubir])).toEqual([
      ['pe1', false],
      ['q1', true],
    ]);
    expect(v[1]).toMatchObject({ tipo: 'otro', comentario: 'Sin remito' });
  });
});

describe('plegar lo confirmado sobre lo del servidor', () => {
  it('un ok confirmado queda ok (no vuelve a pendiente) y arranca la recepción', () => {
    const base = detalle([item('i1'), item('i2')]);
    const r = plegarConfirmados(base, [propio(cambioOk('c1', 'i1', 'e1', AHORA))], AHORA);
    expect(r.items.find((i) => i.id === 'i1')).toMatchObject({ estado: 'ok', marcado_en: AHORA, foto_url: null });
    expect(r.items.find((i) => i.id === 'i2')?.estado).toBe('pendiente');
    expect(r.estado).toBe('en_recepcion');
    expect(base.items[0].estado).toBe('pendiente'); // no muta
  });
  it('un problema confirmado conserva tipo, cantidad y comentario; faltante deja 0', () => {
    const base = detalle([item('i1'), item('i2')], { estado: 'en_recepcion' });
    const r = plegarConfirmados(
      base,
      [
        propio(cambioProblema('c1', 'i1', 'e1', { tipo_problema: 'mal_estado', cantidad: 8, comentario: 'Golpes' }, AHORA)),
        propio(cambioProblema('c2', 'i2', 'e1', { tipo_problema: 'faltante', cantidad: 0 }, AHORA)),
      ],
      AHORA
    );
    expect(r.items[0]).toMatchObject({ estado: 'problema', tipo_problema: 'mal_estado', cantidad_recibida: 8, comentario: 'Golpes' });
    expect(r.items[1]).toMatchObject({ estado: 'problema', tipo_problema: 'faltante', cantidad_recibida: 0 });
  });
  it('un deshacer confirmado limpia todo; aplicados en orden gana el último', () => {
    const base = detalle([item('i1', 'problema', { tipo_problema: 'mal_estado', cantidad_recibida: 5, comentario: 'x', foto_url: 'http://f' })], { estado: 'en_recepcion' });
    const r = plegarConfirmados(base, [propio(cambioPendiente('c1', 'i1', 'e1', AHORA))], AHORA);
    expect(r.items[0]).toMatchObject({ estado: 'pendiente', tipo_problema: null, cantidad_recibida: null, comentario: null, foto_url: null });
    const orden = plegarConfirmados(
      detalle([item('i1')]),
      [propio(cambioOk('c1', 'i1', 'e1', AHORA)), propio(cambioPendiente('c2', 'i1', 'e1', AHORA))],
      AHORA
    );
    expect(orden.items[0].estado).toBe('pendiente');
  });
  it('un problema general confirmado se suma una sola vez', () => {
    const c = propio({ id: 'q1', tipo: 'problema', entrega_id: 'e1', tipo_problema: 'fuera_horario', comentario: 'Tarde' });
    const una = plegarConfirmados(detalle([item('i1')], { estado: 'en_recepcion' }), [c], AHORA);
    expect(una.problemas).toHaveLength(1);
    expect(una.problemas[0]).toMatchObject({ id: 'q1', tipo: 'fuera_horario', comentario: 'Tarde' });
    expect(plegarConfirmados(una, [c], AHORA).problemas).toHaveLength(1);
    expect(una.estado).toBe('en_recepcion');
  });
  it('"no vino" confirmado (problema + cierre) deja la entrega cerrada con diferencias', () => {
    const cambios = cambiosNoVino({ problema: 'p1', cierre: 'c1' }, 'e1', null, AHORA).map((c) => propio(c as any));
    const r = plegarConfirmados(detalle([item('i1')]), cambios, AHORA);
    expect(r.estado).toBe('cerrada_con_diferencias');
    expect(r.cerrada_en).toBe(AHORA);
    expect(r.problemas.map((p) => p.tipo)).toEqual(['no_vino']);
  });
  it('un cierre sin "no vino" no inventa el estado (lo trae la recarga)', () => {
    const r = plegarConfirmados(detalle([item('i1', 'ok')], { estado: 'en_recepcion' }), [propio({ id: 'c', tipo: 'cerrar', entrega_id: 'e1', comentario: null, cerrado_en: AHORA })], AHORA);
    expect(r.estado).toBe('en_recepcion');
  });
});

describe('foto del problema: 1600 px', () => {
  it('no toca lo que ya es chico', () => {
    expect(tamanoReducido(1200, 800)).toEqual({ ancho: 1200, alto: 800 });
    expect(tamanoReducido(1600, 1600)).toEqual({ ancho: 1600, alto: 1600 });
  });
  it('achica por el lado mayor y mantiene la proporción', () => {
    expect(tamanoReducido(4000, 3000)).toEqual({ ancho: 1600, alto: 1200 });
    expect(tamanoReducido(3000, 4000)).toEqual({ ancho: 1200, alto: 1600 });
  });
  it('nunca da cero', () => {
    expect(tamanoReducido(100000, 10).alto).toBe(1);
  });
});
