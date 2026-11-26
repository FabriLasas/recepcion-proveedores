import { describe, expect, it } from 'vitest';
import {
  agregarPendiente,
  aliasParaLeer,
  ajustarCantidad,
  formatearCuit,
  intervaloRepeticion,
  parsearCantidad,
  pasoDe,
  quitarSubidos,
  validarCuit,
  validarProducto,
  validarProveedor,
} from './catalogo.logica';

describe('CUIT', () => {
  it('acepta 11 dígitos (el CUIT de la verificación, aunque su dígito verificador no cierre)', () => {
    expect(validarCuit('30712345678')).toEqual({ ok: true, cuit: '30712345678' });
  });
  it('acepta guiones y espacios y los saca', () => {
    expect(validarCuit(' 30-71234567-8 ')).toEqual({ ok: true, cuit: '30712345678' });
  });
  it('vacío o nulo es válido (el CUIT es opcional) y queda en null', () => {
    expect(validarCuit('')).toEqual({ ok: true, cuit: null });
    expect(validarCuit('   ')).toEqual({ ok: true, cuit: null });
    expect(validarCuit(null)).toEqual({ ok: true, cuit: null });
    expect(validarCuit(undefined)).toEqual({ ok: true, cuit: null });
  });
  it('"123" es un error que dice cuántos dígitos tiene', () => {
    const r = validarCuit('123');
    expect(r.ok).toBe(false);
    expect(r.cuit).toBeNull();
    expect(r.error).toContain('11');
    expect(r.error).toContain('3');
  });
  it('12 dígitos o letras también son error', () => {
    expect(validarCuit('307123456789').ok).toBe(false);
    expect(validarCuit('30-7123456-AB').ok).toBe(false);
  });
  it('lo que acepta cumple lo que exige la base (^\\d{11}$)', () => {
    for (const t of ['30712345678', '20-12345678-9', ' 27 12345678 4']) {
      const r = validarCuit(t);
      expect(r.ok).toBe(true);
      expect(r.cuit).toMatch(/^\d{11}$/);
    }
  });
  it('formatearCuit separa en 2-8-1 y deja intacto lo que no tiene 11 dígitos', () => {
    expect(formatearCuit('30712345678')).toBe('30-71234567-8');
    expect(formatearCuit('123')).toBe('123');
    expect(formatearCuit(null)).toBe('');
  });
});

describe('validarProveedor', () => {
  it('sin nombre falla; con nombre y CUIT bien pasa y limpia los campos', () => {
    expect(validarProveedor({ nombre: '  ' }).errores.nombre).toBeDefined();
    const r = validarProveedor({ nombre: ' Verdulería López ', cuit: '30-71234567-8', telefono: ' ', nota: ' entrega 7 hs ' });
    expect(r.errores).toEqual({});
    expect(r.limpio).toMatchObject({ nombre: 'Verdulería López', cuit: '30712345678', telefono: null, nota: 'entrega 7 hs' });
  });
  it('CUIT 123 da error en cuit, no en nombre', () => {
    const r = validarProveedor({ nombre: 'López', cuit: '123' });
    expect(Object.keys(r.errores)).toEqual(['cuit']);
  });
});

describe('validarProducto', () => {
  const existentes = [
    { id: 'a', nombre: 'Tomate perita', activo: true },
    { id: 'b', nombre: 'Lechuga', activo: false },
  ];
  it('nombre vacío, repetido (sin importar mayúsculas) y sin unidad dan error', () => {
    expect(validarProducto({ nombre: ' ', unidad: 'kg' }, existentes).errores.nombre).toBeDefined();
    expect(validarProducto({ nombre: 'tomate PERITA', unidad: 'kg' }, existentes).errores.nombre).toContain('Ya hay');
    expect(validarProducto({ nombre: 'Papa', unidad: '' as never }, existentes).errores.unidad).toBeDefined();
  });
  it('editar el mismo producto o repetir un desactivado está bien; el nombre sale sin espacios de más', () => {
    expect(validarProducto({ id: 'a', nombre: 'Tomate perita', unidad: 'kg' }, existentes).errores).toEqual({});
    expect(validarProducto({ nombre: 'Lechuga', unidad: 'unidad' }, existentes).errores).toEqual({});
    expect(validarProducto({ nombre: '  Papa   negra ', unidad: 'kg' }, existentes).nombre).toBe('Papa negra');
  });
});

describe('stepper de cantidad', () => {
  it('el paso depende de la unidad', () => {
    expect(pasoDe('kg')).toBe(0.5);
    expect(pasoDe('litro')).toBe(0.5);
    expect(pasoDe('g')).toBe(100);
    for (const u of ['unidad', 'caja', 'bulto', 'docena'] as const) expect(pasoDe(u)).toBe(1);
  });
  it('sube y baja un paso sin errores de coma flotante', () => {
    expect(ajustarCantidad(1, 1, 'unidad')).toBe(2);
    expect(ajustarCantidad(1.5, 1, 'kg')).toBe(2);
    expect(ajustarCantidad(0.1 + 0.2, 1, 'litro')).toBe(0.8);
  });
  it('no baja de 0 ni pasa el tope', () => {
    expect(ajustarCantidad(0, -1, 'unidad')).toBe(0);
    expect(ajustarCantidad(0.5, -1, 'kg')).toBe(0);
    expect(ajustarCantidad(999999, 1, 'unidad')).toBe(999999);
    expect(ajustarCantidad(Number.NaN, 1, 'unidad')).toBe(1);
  });
  it('parsearCantidad acepta coma o punto y rechaza lo demás', () => {
    expect(parsearCantidad('2,5')).toBe(2.5);
    expect(parsearCantidad(' 2.5 ')).toBe(2.5);
    expect(parsearCantidad('10')).toBe(10);
    expect(parsearCantidad('0')).toBe(0);
    expect(parsearCantidad('1,2345')).toBe(1.235);
    for (const malo of ['', 'abc', '-1', '1,2,3', '1.000.000', '2 kg']) expect(parsearCantidad(malo)).toBeNull();
  });
  it('mantener apretado: tarda en empezar y después acelera', () => {
    expect(intervaloRepeticion(0)).toBeGreaterThan(intervaloRepeticion(1));
    expect(intervaloRepeticion(1)).toBeGreaterThan(intervaloRepeticion(6));
    expect(intervaloRepeticion(6)).toBeGreaterThan(intervaloRepeticion(20));
    expect(intervaloRepeticion(500)).toBe(intervaloRepeticion(20));
  });
});

describe('alias pendientes', () => {
  const a = { proveedor_id: 'p1', producto_id: 'x', texto: 'tom per' };
  it('agrega sin repetir; el mismo proveedor y texto se queda con el último producto', () => {
    let l = agregarPendiente([], a);
    l = agregarPendiente(l, { ...a, texto: 'lech' });
    l = agregarPendiente(l, { ...a, producto_id: 'y' });
    expect(l).toHaveLength(2);
    expect(l.find((x) => x.texto === 'tom per')?.producto_id).toBe('y');
  });
  it('el mismo texto en otro proveedor es otro alias', () => {
    expect(agregarPendiente([a], { ...a, proveedor_id: 'p2' })).toHaveLength(2);
  });
  it('quitarSubidos saca solo lo que subió', () => {
    const b = { ...a, texto: 'lech' };
    expect(quitarSubidos([a, b], [a])).toEqual([b]);
    expect(quitarSubidos([a, b], [])).toEqual([a, b]);
  });
});

describe('alias para leer la factura', () => {
  const guardados = [
    { producto_id: 'x', texto: 'tom per' },
    { producto_id: 'z', texto: 'zana' },
  ];
  it('suma los pendientes de ese proveedor (sin señal todavía no subieron) y gana el pendiente', () => {
    const pendientes = [
      { proveedor_id: 'p1', producto_id: 'y', texto: 'tom per' },
      { proveedor_id: 'p1', producto_id: 'w', texto: 'lech crio' },
      { proveedor_id: 'p2', producto_id: 'q', texto: 'otro' },
    ];
    expect(aliasParaLeer(guardados, pendientes, 'p1')).toEqual([
      { producto_id: 'z', texto: 'zana' },
      { producto_id: 'y', texto: 'tom per' },
      { producto_id: 'w', texto: 'lech crio' },
    ]);
  });
  it('sin pendientes quedan los guardados', () => {
    expect(aliasParaLeer(guardados, [], 'p1')).toEqual(guardados);
  });
});
