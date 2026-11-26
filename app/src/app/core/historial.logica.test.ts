import { describe, expect, it } from 'vitest';
import type { EstadoEntrega, EstadoItem, TipoProblemaEntrega } from './dominio';
import {
  agruparHistorial,
  armarPedido,
  contarResultados,
  filtrarHistorial,
  frasePeriodo,
  type FilaHistorial,
} from './historial.logica';

const HOY = '2026-11-01';

function fila(
  estado: EstadoEntrega,
  items: EstadoItem[],
  extra: { fecha?: string; problemas?: TipoProblemaEntrega[]; proveedor?: string; id?: string } = {},
): FilaHistorial {
  return {
    id: extra.id ?? 'e1',
    fecha: extra.fecha ?? '2026-10-30',
    estado,
    proveedor_id: 'p1',
    proveedores: [{ nombre: extra.proveedor ?? 'Distribuidora Norte' }],
    entrega_items: items.map((e) => ({ estado: e })),
    problemas_entrega: (extra.problemas ?? []).map((tipo) => ({ tipo })),
  };
}

describe('qué pasó con cada pedido', () => {
  it('cerrada OK: llegó todo bien', () => {
    expect(armarPedido(fila('cerrada_ok', ['ok', 'ok', 'ok']), HOY)).toMatchObject({
      resultado: 'bien',
      tono: 'bien',
      texto: 'Llegó todo bien',
      detalle: '3 productos',
      proveedor_nombre: 'Distribuidora Norte',
      notas: [],
    });
  });

  it('con diferencias: cuenta los productos con problema, o culpa a la factura', () => {
    expect(armarPedido(fila('cerrada_con_diferencias', ['ok', 'problema', 'problema']), HOY)).toMatchObject({
      resultado: 'diferencias',
      tono: 'mal',
      detalle: '2 productos con problema',
    });
    expect(armarPedido(fila('cerrada_con_diferencias', ['ok', 'problema']), HOY).detalle).toBe('1 producto con problema');
    expect(armarPedido(fila('cerrada_con_diferencias', ['ok', 'ok']), HOY).detalle).toBe('Diferencias con la factura');
  });

  it('no vino: manda sobre el estado, salvo que algo haya llegado', () => {
    expect(armarPedido(fila('cerrada_con_diferencias', ['problema', 'problema'], { problemas: ['no_vino'] }), HOY)).toMatchObject({
      resultado: 'no_vino',
      texto: 'No vino',
      detalle: 'Se esperaban 2 productos',
    });
    const llego = armarPedido(fila('cerrada_ok', ['ok'], { problemas: ['no_vino'] }), HOY);
    expect(llego.resultado).toBe('bien');
    expect(llego.notas).toEqual(['Avisaron que no vino']);
  });

  it('de un día pasado y sin cerrar', () => {
    expect(armarPedido(fila('programada', ['pendiente', 'pendiente']), HOY)).toMatchObject({
      resultado: 'sin_cerrar',
      tono: 'mal',
      detalle: 'No se marcó nada',
    });
    expect(armarPedido(fila('en_recepcion', ['ok', 'pendiente', 'pendiente']), HOY).detalle).toBe('1 de 3 marcados');
  });

  it('lo de hoy que sigue abierto está en curso', () => {
    expect(armarPedido(fila('programada', ['pendiente'], { fecha: HOY }), HOY)).toMatchObject({
      resultado: 'en_curso',
      tono: 'neutro',
      texto: 'Por recibir',
      detalle: '1 producto',
    });
    expect(armarPedido(fila('en_recepcion', ['ok', 'pendiente'], { fecha: HOY }), HOY)).toMatchObject({
      texto: 'Recibiendo',
      detalle: '1 de 2 marcados',
    });
  });

  it('finalizada por el admin: lo dice, y cuenta lo que quedó sin controlar', () => {
    const f = (estado: EstadoEntrega, items: EstadoItem[]) => ({ ...fila(estado, items), finalizada_por_admin: true });
    expect(armarPedido(f('cerrada_con_diferencias', ['ok', 'pendiente', 'pendiente']), HOY)).toMatchObject({
      resultado: 'diferencias',
      detalle: '2 sin controlar',
      porAdmin: true,
    });
    expect(armarPedido(f('cerrada_con_diferencias', ['pendiente']), HOY).detalle).toBe('No se controló nada');
    expect(armarPedido(f('cerrada_ok', ['ok']), HOY)).toMatchObject({ resultado: 'bien', porAdmin: true });
    expect(armarPedido(fila('cerrada_ok', ['ok']), HOY).porAdmin).toBe(false);
  });

  it('anota lo que avisaron de la entrega en general', () => {
    expect(armarPedido(fila('cerrada_ok', ['ok'], { problemas: ['fuera_horario', 'otro'] }), HOY).notas).toEqual([
      'Llegó fuera de horario',
      'Avisaron un problema con la entrega',
    ]);
  });
});

describe('contar, filtrar y agrupar', () => {
  const pedidos = [
    armarPedido(fila('cerrada_ok', ['ok'], { id: 'a', proveedor: 'Panadería Sol', fecha: '2026-10-31' }), HOY),
    armarPedido(fila('cerrada_ok', ['ok'], { id: 'b', proveedor: 'Distribuidora Norte', fecha: '2026-10-31' }), HOY),
    armarPedido(fila('cerrada_con_diferencias', ['problema'], { id: 'c', proveedor: 'Lácteos del Valle' }), HOY),
    armarPedido(fila('programada', ['pendiente'], { id: 'd', proveedor: 'Plásticos Oeste' }), HOY),
    armarPedido(fila('programada', ['pendiente'], { id: 'e', proveedor: 'Bimbo', fecha: HOY }), HOY),
  ];

  it('cuenta por resultado (lo de hoy abierto solo suma en Todos)', () => {
    expect(contarResultados(pedidos)).toEqual({ todos: 5, bien: 2, diferencias: 1, no_vino: 0, sin_cerrar: 1 });
  });

  it('la frase de arriba no cuenta lo que sigue abierto', () => {
    expect(frasePeriodo(contarResultados(pedidos))).toBe('2 de 4 llegaron bien');
    expect(frasePeriodo(contarResultados([pedidos[4]]))).toBe('Todavía no hay pedidos terminados en estos días');
  });

  it('filtra por resultado y por proveedor', () => {
    expect(filtrarHistorial(pedidos, 'bien', '').map((p) => p.id)).toEqual(['a', 'b']);
    expect(filtrarHistorial(pedidos, 'todos', 'panaderia').map((p) => p.id)).toEqual(['a']);
    expect(filtrarHistorial(pedidos, 'diferencias', 'distribuidora')).toEqual([]);
  });

  it('agrupa por día, del más nuevo al más viejo, y por proveedor dentro del día', () => {
    const dias = agruparHistorial(pedidos, HOY);
    expect(dias.map((d) => d.titulo)).toEqual(['Hoy', 'Ayer', 'viernes 30 de octubre']);
    expect(dias[1].subtitulo).toBe('sábado 31 de octubre');
    expect(dias[1].pedidos.map((p) => p.proveedor_nombre)).toEqual(['Distribuidora Norte', 'Panadería Sol']);
    expect(dias[2].pedidos.map((p) => p.id)).toEqual(['c', 'd']);
  });
});
