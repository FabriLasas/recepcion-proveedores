import { describe, it, expect } from 'vitest';
import { comparar, contarDiferencias } from './comparar';
import type { Comparacion, Confirmado, Emparejado, Extra, ItemEntrega } from './tipos';

function item(id: string, pedida: number, over: Partial<ItemEntrega> = {}): ItemEntrega {
  return {
    id,
    producto_id: `p-${id}`,
    nombre: `Producto ${id}`,
    unidad: 'kg',
    cantidad_pedida: pedida,
    estado: 'ok',
    cantidad_recibida: pedida,
    ...over,
  };
}

function conf(item_id: string, cantidad: number | null, over: Partial<Confirmado> = {}): Confirmado {
  return { item_id, cantidad, origen: 'auto', filas: cantidad === null ? [] : [0], ...over };
}

function extra(over: Partial<Extra> = {}): Extra {
  return {
    nombre: 'Zanahoria',
    unidad: 'kg',
    cantidad: 3,
    producto_id: null,
    fila: null,
    origen: 'manual',
    ...over,
  };
}

function emp(confirmados: Confirmado[], extras: Extra[] = []): Emparejado {
  return { confirmados, extras };
}

describe('comparar', () => {
  it('todo coincide: sin diferencias', () => {
    const c = comparar([item('a', 10), item('b', 5)], emp([conf('a', 10), conf('b', 5)]), true, true);
    expect(c.renglones.map((r) => r.resultado)).toEqual(['coincide', 'coincide']);
    expect(c.extras).toEqual([]);
    expect(c.hay_diferencias).toBe(false);
  });

  it('copia al renglón nombre, unidad, pedida, recibida, facturada y origen', () => {
    const c = comparar(
      [item('a', 10, { unidad: 'caja' })],
      emp([conf('a', 10, { origen: 'manual' })]),
      true,
      true,
    );
    expect(c.renglones[0]).toEqual({
      item_id: 'a',
      nombre: 'Producto a',
      unidad: 'caja',
      pedida: 10,
      recibida: 10,
      facturada: 10,
      origen: 'manual',
      resultado: 'coincide',
    });
  });

  it('recibida 0 y facturada 5 -> facturado_no_recibido', () => {
    const c = comparar(
      [item('a', 5, { estado: 'problema', cantidad_recibida: 0 })],
      emp([conf('a', 5)]),
      true,
      true,
    );
    expect(c.renglones[0].recibida).toBe(0);
    expect(c.renglones[0].resultado).toBe('facturado_no_recibido');
    expect(c.hay_diferencias).toBe(true);
  });

  it('recibida 4 y no está en la factura -> no_facturado', () => {
    const c = comparar(
      [item('a', 5, { estado: 'problema', cantidad_recibida: 4 })],
      emp([conf('a', null)]),
      true,
      true,
    );
    expect(c.renglones[0].facturada).toBeNull();
    expect(c.renglones[0].resultado).toBe('no_facturado');
    expect(c.hay_diferencias).toBe(true);
  });

  it('10 vs 8 -> difiere', () => {
    const c = comparar([item('a', 10)], emp([conf('a', 8)]), true, true);
    expect(c.renglones[0].resultado).toBe('difiere');
    expect(c.hay_diferencias).toBe(true);
  });

  it('2.0004 vs 2 -> coincide (tolerancia 0,001)', () => {
    const c = comparar([item('a', 2)], emp([conf('a', 2.0004)]), true, true);
    expect(c.renglones[0].resultado).toBe('coincide');
    expect(c.hay_diferencias).toBe(false);
  });

  it('un item ok usa cantidad_pedida como recibida', () => {
    // cantidad_recibida desactualizada: manda el estado ok
    const c = comparar([item('a', 7, { estado: 'ok', cantidad_recibida: null })], emp([conf('a', 7)]), true, true);
    expect(c.renglones[0].recibida).toBe(7);
    expect(c.renglones[0].resultado).toBe('coincide');
  });

  it('un item problema usa cantidad_recibida', () => {
    const c = comparar(
      [item('a', 10, { estado: 'problema', cantidad_recibida: 8 })],
      emp([conf('a', 8)]),
      true,
      true,
    );
    expect(c.renglones[0].pedida).toBe(10);
    expect(c.renglones[0].recibida).toBe(8);
    expect(c.renglones[0].resultado).toBe('coincide');
  });

  it('un item problema sin cantidad_recibida cuenta como 0', () => {
    const c = comparar(
      [item('a', 10, { estado: 'problema', cantidad_recibida: null })],
      emp([conf('a', 3)]),
      true,
      true,
    );
    expect(c.renglones[0].recibida).toBe(0);
    expect(c.renglones[0].resultado).toBe('facturado_no_recibido');
  });

  it('no recibido y no facturado -> coincide', () => {
    const c = comparar(
      [item('a', 10, { estado: 'problema', cantidad_recibida: 0 })],
      emp([conf('a', null)]),
      true,
      true,
    );
    expect(c.renglones[0].resultado).toBe('coincide');
  });

  it('un extra se copia tal cual (producto_id null, origen) y marca diferencias', () => {
    const e = extra({ producto_id: null, origen: 'manual' });
    const e2 = extra({ nombre: 'Apio', producto_id: 'p-apio', fila: 4, origen: 'auto' });
    const c = comparar([item('a', 1)], emp([conf('a', 1)], [e, e2]), true, true);
    expect(c.extras).toEqual([e, e2]);
    expect(c.extras[0].producto_id).toBeNull();
    expect(c.extras[1].origen).toBe('auto');
    expect(c.hay_diferencias).toBe(true);
  });

  it('cuit_coincide false -> hay diferencias', () => {
    const c = comparar([item('a', 1)], emp([conf('a', 1)]), false, true);
    expect(c.cuit_coincide).toBe(false);
    expect(c.hay_diferencias).toBe(true);
  });

  it('cuit_coincide null no es diferencia', () => {
    const c = comparar([item('a', 1)], emp([conf('a', 1)]), null, true);
    expect(c.cuit_coincide).toBeNull();
    expect(c.hay_diferencias).toBe(false);
  });

  it('es_factura false -> hay diferencias', () => {
    const c = comparar([item('a', 1)], emp([conf('a', 1)]), true, false);
    expect(c.es_factura).toBe(false);
    expect(c.hay_diferencias).toBe(true);
  });

  it('item sin confirmar lanza error', () => {
    expect(() => comparar([item('a', 1), item('b', 2)], emp([conf('a', 1)]), true, true)).toThrow(
      'item sin confirmar: b',
    );
  });
});

describe('contarDiferencias', () => {
  it('2 difieren + 1 extra + CUIT false -> 4', () => {
    const c = comparar(
      [item('a', 10), item('b', 5), item('c', 3)],
      emp([conf('a', 8), conf('b', 6), conf('c', 3)], [extra()]),
      false,
      true,
    );
    expect(contarDiferencias(c)).toBe(4);
  });

  it('sin diferencias -> 0', () => {
    const c = comparar([item('a', 1)], emp([conf('a', 1)]), true, true);
    expect(contarDiferencias(c)).toBe(0);
  });

  it('cuit null no suma; es_factura false suma 1 (así la cuenta del aviso coincide con hay_diferencias)', () => {
    const c: Comparacion = {
      renglones: [],
      extras: [],
      cuit_coincide: null,
      es_factura: false,
      hay_diferencias: true,
    };
    expect(contarDiferencias(c)).toBe(1);
    expect(contarDiferencias({ ...c, es_factura: true, hay_diferencias: false })).toBe(0);
  });

  it('es_factura false + CUIT false + 1 difiere -> 3', () => {
    const c = comparar([item('a', 10)], emp([conf('a', 8)]), false, false);
    expect(c.hay_diferencias).toBe(true);
    expect(contarDiferencias(c)).toBe(3);
  });
});
