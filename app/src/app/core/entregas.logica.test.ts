import { describe, expect, it } from 'vitest';
import type { EntregaResumen, FacturaDetalle, ItemDetalle } from './dominio';
import {
  agruparPorDia,
  chipEntrega,
  tonoEntrega,
  armarRenglones,
  armarResumen,
  describirComprobante,
  diffItems,
  esAtrasada,
  limpiarNota,
  estaCerrada,
  etiquetaDia,
  facturaVigente,
  facturasVigentes,
  fechaISO,
  fraseRenglon,
  renglonConDiferencia,
  renglonEnOrden,
  resumenDetalle,
  fechaLarga,
  recibidaDeItem,
  resumenItems,
  sumarDias,
  textoProductos,
} from './entregas.logica';
import type { Comparacion } from './factura/tipos';

const HOY = '2026-10-22'; // jueves

describe('fechas', () => {
  it('fechaISO usa la fecha local', () => {
    expect(fechaISO(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
  it('sumarDias cruza mes y año', () => {
    expect(sumarDias('2026-10-22', 1)).toBe('2026-10-23');
    expect(sumarDias('2026-10-31', 1)).toBe('2026-11-01');
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('etiquetas: Hoy, Mañana, Ayer y la fecha larga', () => {
    expect(etiquetaDia(HOY, HOY)).toBe('Hoy');
    expect(etiquetaDia('2026-10-23', HOY)).toBe('Mañana');
    expect(etiquetaDia('2026-10-21', HOY)).toBe('Ayer');
    expect(etiquetaDia('2026-10-28', HOY)).toBe('miércoles 28 de octubre');
    expect(fechaLarga('2027-01-04', HOY)).toBe('lunes 4 de enero de 2027');
  });
});

describe('atrasada (se calcula, no se guarda)', () => {
  it('fecha < hoy y sin cerrar', () => {
    expect(esAtrasada('2026-10-21', 'programada', HOY)).toBe(true);
    expect(esAtrasada('2026-10-21', 'en_recepcion', HOY)).toBe(true);
  });
  it('hoy, futuras y cerradas no son atrasadas', () => {
    expect(esAtrasada(HOY, 'programada', HOY)).toBe(false);
    expect(esAtrasada('2026-10-23', 'programada', HOY)).toBe(false);
    expect(esAtrasada('2026-10-01', 'cerrada_ok', HOY)).toBe(false);
    expect(esAtrasada('2026-10-01', 'cerrada_con_diferencias', HOY)).toBe(false);
  });
  it('estaCerrada', () => {
    expect(estaCerrada('cerrada_ok')).toBe(true);
    expect(estaCerrada('en_recepcion')).toBe(false);
  });
});

describe('resumen de una entrega', () => {
  it('cuenta marcados (ok o problema), total y con problema', () => {
    expect(resumenItems([{ estado: 'ok' }, { estado: 'problema' }, { estado: 'pendiente' }, { estado: 'ok' }])).toEqual({
      marcados: 3,
      total: 4,
      conProblema: 1,
    });
    expect(resumenItems([])).toEqual({ marcados: 0, total: 0, conProblema: 0 });
  });
  it('una entrega nueva con 3 productos es 0/3', () => {
    const r = armarResumen(
      {
        id: 'e1',
        fecha: HOY,
        estado: 'programada',
        proveedor_id: 'p',
        proveedores: { nombre: 'López' },
        entrega_items: [{ estado: 'pendiente' }, { estado: 'pendiente' }, { estado: 'pendiente' }],
      },
      HOY
    );
    expect(r).toMatchObject({ marcados: 0, total: 3, proveedor_nombre: 'López', atrasada: false });
  });
  it('acepta el proveedor embebido como lista y marca la atrasada', () => {
    const r = armarResumen(
      { id: 'e', fecha: '2026-10-20', estado: 'en_recepcion', proveedor_id: 'p', proveedores: [{ nombre: 'Díaz' }], entrega_items: null },
      HOY
    );
    expect(r.proveedor_nombre).toBe('Díaz');
    expect(r.total).toBe(0);
    expect(r.atrasada).toBe(true);
  });
});

function entrega(id: string, fecha: string, nombre: string, estado: EntregaResumen['estado'] = 'programada'): EntregaResumen {
  return {
    id,
    fecha,
    estado,
    proveedor_id: 'p-' + id,
    proveedor_nombre: nombre,
    marcados: 0,
    total: 1,
    conProblema: 0,
    atrasada: esAtrasada(fecha, estado, HOY),
  };
}

describe('agruparPorDia', () => {
  it('atrasadas arriba (la más vieja primero), después los días en orden con su etiqueta', () => {
    const grupos = agruparPorDia(
      [
        entrega('1', '2026-10-24', 'Zeta'),
        entrega('2', HOY, 'Verdulería'),
        entrega('3', '2026-10-19', 'Lácteos', 'en_recepcion'),
        entrega('4', '2026-10-21', 'Carnes'),
        entrega('5', HOY, 'Almacén'),
        entrega('6', '2026-10-23', 'Pan'),
      ],
      HOY
    );
    expect(grupos.map((g) => g.titulo)).toEqual(['Atrasadas', 'Hoy', 'Mañana', 'sábado 24 de octubre']);
    expect(grupos[0].atrasadas).toBe(true);
    expect(grupos[0].entregas.map((e) => e.id)).toEqual(['3', '4']);
    expect(grupos[1].entregas.map((e) => e.proveedor_nombre)).toEqual(['Almacén', 'Verdulería']);
  });
  it('una cerrada de un día pasado no es atrasada: va en su día', () => {
    const grupos = agruparPorDia([entrega('1', '2026-10-21', 'Carnes', 'cerrada_ok')], HOY);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]).toMatchObject({ clave: '2026-10-21', titulo: 'Ayer', atrasadas: false });
  });
  it('sin entregas, sin grupos', () => {
    expect(agruparPorDia([], HOY)).toEqual([]);
  });
});

// ------------------------------------------------------------ detalle

function item(p: Partial<ItemDetalle> & { id: string }): ItemDetalle {
  return {
    producto_id: 'prod-' + p.id,
    nombre: 'Producto ' + p.id,
    unidad: 'kg',
    cantidad_pedida: 10,
    estado: 'pendiente',
    tipo_problema: null,
    cantidad_recibida: null,
    comentario: null,
    foto_url: null,
    marcado_por: null,
    marcado_en: null,
    ...p,
  };
}

describe('recibidaDeItem', () => {
  it('ok = lo pedido; problema = lo anotado (0 si falta); pendiente = sin dato', () => {
    expect(recibidaDeItem({ estado: 'ok', cantidad_pedida: 10, cantidad_recibida: null })).toBe(10);
    expect(recibidaDeItem({ estado: 'problema', cantidad_pedida: 10, cantidad_recibida: 7 })).toBe(7);
    expect(recibidaDeItem({ estado: 'problema', cantidad_pedida: 10, cantidad_recibida: null })).toBe(0);
    expect(recibidaDeItem({ estado: 'pendiente', cantidad_pedida: 10, cantidad_recibida: null })).toBeNull();
  });
});

describe('armarRenglones', () => {
  const items = [item({ id: 'a', estado: 'ok' }), item({ id: 'b', estado: 'problema', cantidad_recibida: 6 }), item({ id: 'c' })];

  it('sin factura: pedido y recibido de las marcas, sin facturado ni resultado', () => {
    const r = armarRenglones(items, null);
    expect(r.map((x) => x.recibida)).toEqual([10, 6, null]);
    expect(r.every((x) => x.facturada === null && x.resultado === null && !x.facturadaManual)).toBe(true);
  });

  it('con comparación: toma recibido, facturado, resultado y origen del renglón', () => {
    const comparacion: Comparacion = {
      renglones: [
        { item_id: 'a', nombre: 'Producto a', unidad: 'kg', pedida: 10, recibida: 10, facturada: 10, origen: 'auto', resultado: 'coincide' },
        { item_id: 'b', nombre: 'Producto b', unidad: 'kg', pedida: 10, recibida: 6, facturada: 10, origen: 'manual', resultado: 'difiere' },
        { item_id: 'c', nombre: 'Producto c', unidad: 'kg', pedida: 10, recibida: 10, facturada: null, origen: 'manual', resultado: 'no_facturado' },
      ],
      extras: [],
      cuit_coincide: true,
      es_factura: true,
      hay_diferencias: true,
    };
    const r = armarRenglones(items, comparacion);
    expect(r.map((x) => x.resultado)).toEqual(['coincide', 'difiere', 'no_facturado']);
    expect(r.map((x) => x.facturada)).toEqual([10, 10, null]);
    expect(r.map((x) => x.facturadaManual)).toEqual([false, true, true]);
    expect(r[2].recibida).toBe(10); // la comparación manda sobre la marca
  });

  it('un renglón que la comparación no trae se arma con la marca', () => {
    const c: Comparacion = { renglones: [], extras: [], cuit_coincide: null, es_factura: true, hay_diferencias: false };
    expect(armarRenglones([items[0]], c)[0]).toMatchObject({ recibida: 10, resultado: null });
  });
});

describe('facturaVigente', () => {
  const f = (id: string, creada_en: string): FacturaDetalle => ({
    id,
    estado_lectura: 'leida',
    qr: null,
    paginas_urls: [],
    comparacion: null,
    creada_en,
  });
  it('la más nueva', () => {
    expect(facturaVigente([f('vieja', '2026-10-20T10:00:00Z'), f('nueva', '2026-10-21T10:00:00Z')], null)?.id).toBe('nueva');
    expect(facturaVigente([], null)).toBeNull();
  });
  it('si se reabrió, una factura anterior a la reapertura ya no vale', () => {
    const reabierta = '2026-10-22T09:00:00Z';
    expect(facturaVigente([f('vieja', '2026-10-21T10:00:00Z')], reabierta)).toBeNull();
    expect(facturaVigente([f('vieja', '2026-10-21T10:00:00Z'), f('nueva', '2026-10-22T11:00:00Z')], reabierta)?.id).toBe('nueva');
  });
});

describe('facturasVigentes (como cerrar_entrega)', () => {
  const f = (id: string, creada_en: string): FacturaDetalle => ({ id, estado_lectura: 'leida', qr: null, paginas_urls: [], comparacion: null, creada_en });
  it('sin reapertura, todas', () => {
    expect(facturasVigentes([f('a', '2026-10-20T10:00:00Z'), f('b', '2026-10-21T10:00:00Z')], null).map((x) => x.id)).toEqual(['a', 'b']);
  });
  it('con reapertura, solo las creadas desde la reapertura (la del mismo instante cuenta)', () => {
    const reabierta = '2026-10-22T09:00:00Z';
    const lista = [f('vieja', '2026-10-21T10:00:00Z'), f('justo', reabierta), f('nueva', '2026-10-22T11:00:00Z')];
    expect(facturasVigentes(lista, reabierta).map((x) => x.id)).toEqual(['justo', 'nueva']);
  });
});

describe('describirComprobante', () => {
  it('nombre del tipo y número con ceros', () => {
    expect(describirComprobante({ tipoCmp: 1, ptoVta: 3, nroCmp: 1234 })).toEqual({ titulo: 'Factura A', numero: '0003-00001234' });
    expect(describirComprobante({ tipoCmp: 11, ptoVta: 12, nroCmp: 5 }).titulo).toBe('Factura C');
    expect(describirComprobante({ tipoCmp: 99, ptoVta: 1, nroCmp: 1 }).titulo).toBe('Comprobante tipo 99');
  });
});

describe('diffItems (editar una entrega programada)', () => {
  const actuales = [
    { id: 'i1', producto_id: 'tomate', cantidad_pedida: 10 },
    { id: 'i2', producto_id: 'lechuga', cantidad_pedida: 5 },
    { id: 'i3', producto_id: 'papa', cantidad_pedida: 20 },
  ];
  it('inserta lo nuevo, actualiza lo que cambió de cantidad y borra lo que ya no está', () => {
    const d = diffItems(actuales, [
      { producto_id: 'tomate', cantidad: 12 },
      { producto_id: 'papa', cantidad: 20 },
      { producto_id: 'zanahoria', cantidad: 3 },
    ]);
    expect(d).toEqual({
      insertar: [{ producto_id: 'zanahoria', cantidad: 3 }],
      actualizar: [{ id: 'i1', cantidad: 12 }],
      borrar: ['i2'],
    });
  });
  it('sin cambios no hace nada', () => {
    const d = diffItems(actuales, actuales.map((a) => ({ producto_id: a.producto_id, cantidad: a.cantidad_pedida })));
    expect(d).toEqual({ insertar: [], actualizar: [], borrar: [] });
  });
  it('texto de productos', () => {
    expect(textoProductos(0)).toBe('Sin productos');
    expect(textoProductos(1)).toBe('1 producto');
    expect(textoProductos(3)).toBe('3 productos');
  });
});

describe('resumen con items de ejemplo', () => {
  it('resumenItems sobre ItemDetalle', () => {
    expect(resumenItems([item({ id: 'a', estado: 'ok' }), item({ id: 'b' })]).marcados).toBe(1);
  });
});

describe('tres colores de estado (P2)', () => {
  it('rojo para atrasadas, con diferencias o con algún problema abierto', () => {
    expect(tonoEntrega({ estado: 'en_recepcion', atrasada: true })).toBe('mal');
    expect(tonoEntrega({ estado: 'cerrada_con_diferencias', atrasada: false })).toBe('mal');
    expect(tonoEntrega({ estado: 'en_recepcion', atrasada: false, conProblema: 1 })).toBe('mal');
  });
  it('verde solo para cerrada OK; gris para lo que falta hacer', () => {
    expect(tonoEntrega({ estado: 'cerrada_ok', atrasada: false })).toBe('bien');
    expect(tonoEntrega({ estado: 'programada', atrasada: false })).toBe('neutro');
    expect(tonoEntrega({ estado: 'en_recepcion', atrasada: false, conProblema: 0 })).toBe('neutro');
  });
  it('el chip dice "Atrasada" antes que el estado', () => {
    expect(chipEntrega({ estado: 'en_recepcion', atrasada: true })).toEqual({ texto: 'Atrasada', tono: 'mal' });
    expect(chipEntrega({ estado: 'programada', atrasada: false })).toEqual({ texto: 'Por recibir', tono: 'neutro' });
    expect(chipEntrega({ estado: 'en_recepcion', atrasada: false })).toEqual({ texto: 'Recibiendo', tono: 'neutro' });
    expect(chipEntrega({ estado: 'cerrada_con_diferencias', atrasada: false })).toEqual({ texto: 'Con diferencias', tono: 'mal' });
    expect(chipEntrega({ estado: 'cerrada_ok', atrasada: false })).toEqual({ texto: 'Cerrada OK', tono: 'bien' });
  });
});

describe('el detalle en frases (P3)', () => {
  const r = (p: Partial<Parameters<typeof fraseRenglon>[0]> = {}) => ({
    pedida: 10,
    recibida: 10 as number | null,
    facturada: null as number | null,
    resultado: null as Parameters<typeof fraseRenglon>[0]['resultado'],
    unidad: 'kg' as const,
    ...p,
  });

  it('pedido, lo que llegó y lo facturado en una frase', () => {
    expect(fraseRenglon(r({ recibida: 8.5, facturada: 10, resultado: 'difiere' }))).toBe('Pediste 10 kg · llegaron 8,5 · facturaron 10');
    expect(fraseRenglon(r())).toBe('Pediste 10 kg · llegaron 10');
    expect(fraseRenglon(r({ recibida: 1 }))).toBe('Pediste 10 kg · llegó 1');
  });
  it('lo que no llegó, lo que no se marcó y lo que no está en la factura', () => {
    expect(fraseRenglon(r({ recibida: 0, facturada: 10, resultado: 'facturado_no_recibido' }))).toBe('Pediste 10 kg · no llegó · facturaron 10');
    expect(fraseRenglon(r({ recibida: null }))).toBe('Pediste 10 kg · sin marcar');
    expect(fraseRenglon(r({ resultado: 'no_facturado' }))).toBe('Pediste 10 kg · llegaron 10 · no está en la factura');
  });
  it('en orden = llegó bien y coincide (o todavía sin factura); diferencia = problema o no coincide', () => {
    expect(renglonEnOrden({ estado: 'ok', resultado: null })).toBe(true);
    expect(renglonEnOrden({ estado: 'ok', resultado: 'coincide' })).toBe(true);
    expect(renglonEnOrden({ estado: 'ok', resultado: 'difiere' })).toBe(false);
    expect(renglonConDiferencia({ estado: 'ok', resultado: 'no_facturado' })).toBe(true);
    expect(renglonConDiferencia({ estado: 'problema', resultado: null })).toBe(true);
    expect(renglonConDiferencia({ estado: 'pendiente', resultado: null })).toBe(false);
  });
  it('la línea de resumen', () => {
    const lista = [
      { estado: 'ok' as const, resultado: 'coincide' as const },
      { estado: 'ok' as const, resultado: 'coincide' as const },
      { estado: 'problema' as const, resultado: 'difiere' as const },
      { estado: 'ok' as const, resultado: 'no_facturado' as const },
    ];
    expect(resumenDetalle(lista, 0, 'con')).toBe('2 de 4 bien · 2 diferencias · con factura');
    expect(resumenDetalle([{ estado: 'pendiente', resultado: null }, { estado: 'ok', resultado: null }], 1, null)).toBe(
      '1 de 2 bien · 1 sin marcar · 1 facturado sin pedir',
    );
    expect(resumenDetalle([], 0, 'sin')).toBe('Sin productos');
  });
});

describe('anotación del admin', () => {
  it('recorta los bordes; vacía o solo espacios es null', () => {
    expect(limpiarNota('  Viene con 2 cajas de más \n')).toBe('Viene con 2 cajas de más');
    expect(limpiarNota('   ')).toBeNull();
    expect(limpiarNota(null)).toBeNull();
    expect(limpiarNota(undefined)).toBeNull();
  });
  it('hasta 1000 letras', () => {
    expect(limpiarNota('x'.repeat(1000))).toHaveLength(1000);
    expect(() => limpiarNota('x'.repeat(1001))).toThrow(/1000/);
  });
});
