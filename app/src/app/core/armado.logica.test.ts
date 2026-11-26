import { describe, expect, it } from 'vitest';
import { coincideBusqueda, contarUso, normalizarBusqueda, proveedoresParaElegir, repetirPedido } from './armado.logica';

describe('buscar', () => {
  it('sin tildes, sin mayúsculas, sin espacios de más', () => {
    expect(normalizarBusqueda('  Limón  Pebeté ')).toBe('limon pebete');
  });
  it('cada palabra en cualquier orden', () => {
    expect(coincideBusqueda('Queso Tybo en barra', 'tybo QUESO')).toBe(true);
    expect(coincideBusqueda('Queso Tybo', 'queso cremoso')).toBe(false);
    expect(coincideBusqueda('Lechuga', '   ')).toBe(true);
  });
});

describe('proveedores para elegir', () => {
  const lista = [
    { id: 'a', nombre: 'Coto' },
    { id: 'b', nombre: 'Bimbo' },
    { id: 'c', nombre: 'Arcor' },
    { id: 'd', nombre: 'Danone' },
  ];
  const uso = contarUso([{ proveedor_id: 'd' }, { proveedor_id: 'd' }, { proveedor_id: 'a' }]);

  it('cuenta las entregas de cada uno', () => {
    expect(uso.get('d')).toBe(2);
    expect(uso.get('b')).toBeUndefined();
  });
  it('sin búsqueda: los más usados arriba y el resto de la A a la Z', () => {
    const r = proveedoresParaElegir(lista, uso, '');
    expect(r.frecuentes.map((p) => p.nombre)).toEqual(['Danone', 'Coto']);
    expect(r.resto.map((p) => p.nombre)).toEqual(['Arcor', 'Bimbo']);
  });
  it('con búsqueda: solo los que coinciden, sin el bloque de más usados', () => {
    expect(proveedoresParaElegir(lista, uso, 'on')).toEqual({ frecuentes: [], resto: [{ id: 'd', nombre: 'Danone' }] });
  });
  it('respeta el máximo de más usados', () => {
    expect(proveedoresParaElegir(lista, uso, '', 1).frecuentes.map((p) => p.id)).toEqual(['d']);
  });
});

describe('repetir la última entrega', () => {
  const filas = [
    { producto: { id: 'p1' }, cantidad: 3 },
    { producto: { id: 'p2' }, cantidad: 0 },
  ];
  it('copia las cantidades y pone en 0 lo que no estaba', () => {
    const r = repetirPedido(filas, [{ producto_id: 'p2', cantidad: 5 }]);
    expect(r.filas.map((f) => f.cantidad)).toEqual([0, 5]);
    expect(r.faltan).toBe(0);
  });
  it('cuenta lo que ya no está en el catálogo', () => {
    expect(repetirPedido(filas, [{ producto_id: 'p9', cantidad: 1 }]).faltan).toBe(1);
  });
});
