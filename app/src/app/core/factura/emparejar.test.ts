import { describe, it, expect } from 'vitest';
import {
  normalizar,
  parecido,
  esFactura,
  cuitCoincide,
  proponer,
  cantidadDeFila,
  filasSinAsignar,
  extraDesdeFila,
  claveAlias,
} from './emparejar';
import type { Alias, DatosQr, Fila, ItemEntrega, Propuesta, Unidad } from './tipos';

function item(nombre: string, cantidad_pedida: number, id = nombre, producto_id = `p-${id}`): ItemEntrega {
  return {
    id,
    producto_id,
    nombre,
    unidad: 'kg',
    cantidad_pedida,
    estado: 'ok',
    cantidad_recibida: cantidad_pedida,
  };
}

function filas(...textos: string[]): Fila[] {
  return textos.map((texto, indice) => ({ texto, pagina: 1, indice }));
}

function qr(cuit: string): DatosQr {
  return { cuit, ptoVta: 1, tipoCmp: 6, nroCmp: 123, fecha: '2026-10-22', importe: 1000 };
}

describe('normalizar', () => {
  it('minúsculas, sin tildes, sin signos y espacios colapsados', () => {
    expect(normalizar('  Ñoquis  DE  Papá — 1,5 KG. ')).toBe('noquis de papa 1 5 kg');
  });
});

describe('proponer', () => {
  it('"Tomate perita" con la fila completa y pedida 10 → 10, media (no da alta)', () => {
    const r = proponer([item('Tomate perita', 10)], filas('TOMATE PERITA KG 10,00 1.200,00'), []);
    expect(r).toEqual([{ item_id: 'Tomate perita', filas: [0], cantidad: 10, confianza: 'media' }]);
  });

  it('una abreviatura "TOM. PER. KG 10" se encuentra (parecido ≥ 0.5)', () => {
    expect(parecido('Tomate perita', 'TOM. PER. KG 10')).toBeGreaterThanOrEqual(0.5);
    const [p] = proponer([item('Tomate perita', 10)], filas('TOM. PER. KG 10'), []);
    expect(p.filas).toEqual([0]);
    expect(p.cantidad).toBe(10);
    expect(p.confianza).not.toBeNull();
  });

  it('un alias guardado da puntaje 1 → alta aunque el nombre no se parezca', () => {
    const it1 = item('Verdura de hoja', 10, 'v', 'p-tom');
    const alias: Alias[] = [{ producto_id: 'p-tom', texto: 'tom per kg' }];
    expect(proponer([it1], filas('TOM PER KG 10'), [])[0].confianza).toBeNull();
    expect(proponer([it1], filas('TOM PER KG 10'), alias)).toEqual([
      { item_id: 'v', filas: [0], cantidad: 10, confianza: 'alta' },
    ]);
  });

  it('el alias de otro producto no cuenta', () => {
    const alias: Alias[] = [{ producto_id: 'otro', texto: 'tom per' }];
    expect(proponer([item('Verdura de hoja', 10)], filas('TOM PER KG 10'), alias)[0].confianza).toBeNull();
  });

  it('pedida 10, fila "LECHUGA 8 KG 800,00" → 8, media (pegado a la unidad)', () => {
    const [p] = proponer([item('Lechuga', 10)], filas('LECHUGA 8 KG 800,00'), []);
    expect(p).toMatchObject({ cantidad: 8, confianza: 'media' });
  });

  it('fila sin unidad ni coincidencia "LECHUGA 8 800,00" → 8, baja (el primero)', () => {
    const [p] = proponer([item('Lechuga', 10)], filas('LECHUGA 8 800,00'), []);
    expect(p).toMatchObject({ cantidad: 8, confianza: 'baja' });
  });

  describe('números ambiguos y códigos (RF 5)', () => {
    it('"0012345 PAPA 25,00" con pedida 25 → 25 (el código no se usa)', () => {
      const [p] = proponer([item('Papa', 25)], filas('0012345 PAPA 25,00'), []);
      expect(p).toMatchObject({ cantidad: 25, confianza: 'alta' });
    });

    it('"PAPA 1.500" con pedida 1.5 → 1.5 por la lectura ambigua, con la confianza del nombre', () => {
      const [p] = proponer([item('Papa', 1.5)], filas('PAPA 1.500'), []);
      expect(p).toMatchObject({ cantidad: 1.5, confianza: 'alta' });
    });

    it('"PAPA 1.500" con pedida 3 → baja', () => {
      const [p] = proponer([item('Papa', 3)], filas('PAPA 1.500'), []);
      expect(p.confianza).toBe('baja');
    });

    it('un ambiguo pegado a la unidad también queda baja', () => {
      const [p] = proponer([item('Papa', 3)], filas('PAPA 1.500 KG'), []);
      expect(p.confianza).toBe('baja');
    });

    it('un código solo no se toma como cantidad', () => {
      const [p] = proponer([item('Papa', 3)], filas('0012345 PAPA'), []);
      expect(p).toMatchObject({ filas: [0], cantidad: null, confianza: 'baja' });
    });

    it('un entero de 5 dígitos sin unidad que no es la pedida no gana alta', () => {
      const [p] = proponer([item('Papa', 25)], filas('12345 PAPA'), []);
      expect(p.confianza).not.toBe('alta');
    });
  });

  it('el mismo producto en dos filas (2 y 3) → se suman: 5', () => {
    const [p] = proponer([item('Tomate', 5)], filas('TOMATE 2 KG', 'TOMATE 3 KG'), []);
    expect(p.filas).toEqual([0, 1]);
    expect(p.cantidad).toBe(5);
  });

  it('sin filas → todos no encontrados, confianza null (RF 4)', () => {
    const r = proponer([item('Tomate', 5), item('Papa', 3)], [], []);
    expect(r).toEqual([
      { item_id: 'Tomate', filas: [], cantidad: null, confianza: null },
      { item_id: 'Papa', filas: [], cantidad: null, confianza: null },
    ]);
  });

  it('dos productos parecidos se quedan cada uno con su fila', () => {
    const r = proponer(
      [item('Papa negra', 3), item('Papa blanca', 5)],
      filas('PAPA BLANCA 5', 'PAPA NEGRA 3'),
      [],
    );
    expect(r).toEqual([
      { item_id: 'Papa negra', filas: [1], cantidad: 3, confianza: 'alta' },
      { item_id: 'Papa blanca', filas: [0], cantidad: 5, confianza: 'alta' },
    ]);
  });
});

describe('esFactura', () => {
  it('con QR es factura', () => {
    expect(esFactura('', qr('30712345678'))).toBe(true);
  });
  it('el texto "FACTURA B" es factura', () => {
    expect(esFactura('FACTURA B', null)).toBe(true);
  });
  it('"lista de precios" sin QR no es factura', () => {
    expect(esFactura('lista de precios', null)).toBe(false);
  });
});

describe('filasSinAsignar', () => {
  it('solo las filas sin asignar que tienen algún número que no es código', () => {
    const f = filas('TOMATE 10', 'ACELGA 3 KG', 'FACTURA B', '0012345678');
    const propuestas: Propuesta[] = [{ item_id: 't', filas: [0], cantidad: 10, confianza: 'alta' }];
    expect(filasSinAsignar(f, propuestas)).toEqual([{ texto: 'ACELGA 3 KG', pagina: 1, indice: 1 }]);
  });
});

describe('extraDesdeFila', () => {
  it('"ACELGA  3  KG  450,00" → Acelga, 3, kg', () => {
    expect(extraDesdeFila({ texto: 'ACELGA  3  KG  450,00', pagina: 1, indice: 0 })).toEqual({
      nombre: 'Acelga',
      cantidad: 3,
      unidad: 'kg',
    });
  });

  it('sin unidad → unidad null y el primer número', () => {
    expect(extraDesdeFila({ texto: 'ACELGA 3 450,00', pagina: 1, indice: 0 })).toEqual({
      nombre: 'Acelga',
      cantidad: 3,
      unidad: null,
    });
  });
});

describe('cuitCoincide (RF 3)', () => {
  it('sin QR: el CUIT del proveedor aparece en el texto (con guiones) → true', () => {
    expect(cuitCoincide('30712345678', null, 'CUIT: 30-99999999-1 ... 30-71234567-8')).toBe(true);
  });

  it('sin QR: solo aparece otro CUIT (el propio) → null, nunca false', () => {
    expect(cuitCoincide('30712345678', null, 'CUIT 30-99999999-1')).toBeNull();
  });

  it('con QR de otro CUIT → false', () => {
    expect(cuitCoincide('30712345678', qr('30999999991'), 'CUIT 30-71234567-8')).toBe(false);
  });

  it('con QR del mismo CUIT → true', () => {
    expect(cuitCoincide('30712345678', qr('30712345678'), '')).toBe(true);
  });

  it('proveedor sin CUIT → null', () => {
    expect(cuitCoincide(null, qr('30712345678'), '30-71234567-8')).toBeNull();
  });
});

describe('nunca un alta equivocado', () => {
  it('(a) el prefijo va en un solo sentido: "Pan" no es PANCETA', () => {
    expect(parecido('Pan', 'PANCETA AHUMADA 2 KG')).toBeLessThan(0.5);
    const [p] = proponer([item('Pan', 2)], filas('PANCETA AHUMADA 2 KG'), []);
    expect(p.confianza).toBeNull();
  });

  it('(a) "Sal" contra SALSA no queda alta', () => {
    const [p] = proponer([item('Sal', 2)], filas('SALSA DE TOMATE 2 KG'), []);
    expect(p.confianza).not.toBe('alta');
  });

  it('(b) un item con varias filas no pasa de media', () => {
    const [p] = proponer([item('Tomate', 10)], filas('TOMATE PERITA 10 KG', 'TOMATE REDONDO 10 KG'), []);
    expect(p.filas).toEqual([0, 1]);
    expect(p.cantidad).toBe(20);
    expect(p.confianza).toBe('media');
  });

  it('(b) dos filas que se suman (2 y 3) quedan media', () => {
    const [p] = proponer([item('Tomate', 5)], filas('TOMATE 2 KG', 'TOMATE 3 KG'), []);
    expect(p).toMatchObject({ cantidad: 5, confianza: 'media' });
  });

  it('(b) la fila extra del paso 3 no usa "igual a lo pedido"', () => {
    // Con la regla (a), "1.500" se leería 1,5; sin ella es el primer número (1500, ambiguo → baja).
    const [p] = proponer([item('Tomate', 1.5)], filas('TOMATE 3 KG', 'TOMATE 1.500'), []);
    expect(p).toMatchObject({ filas: [0, 1], cantidad: 1503, confianza: 'baja' });
  });

  it('(c) un número del nombre que no está en la fila → media ("Coca Cola 2.25" vs 1,5)', () => {
    const [p] = proponer([item('Coca Cola 2.25', 6)], filas('COCA COLA 1,5 LT 6'), []);
    expect(p.confianza).toBe('media');
  });

  it('(c) con el número del nombre en la fila sigue alta', () => {
    const [p] = proponer([item('Coca Cola 2.25', 6)], filas('COCA COLA 2,25 LT 6'), []);
    expect(p).toMatchObject({ cantidad: 6, confianza: 'alta' });
  });

  it('(d) un precio que justo vale lo pedido no se toma: 3 KG es la cantidad (item en kg) → 3, alta', () => {
    const [p] = proponer([item('Papa', 10)], filas('PAPA 3 KG 10,00 30,00'), []);
    expect(p).toMatchObject({ cantidad: 3, confianza: 'alta' });
  });

  it('(e) el alias se compara sin números: palabras con un número en el medio', () => {
    const it1 = item('Gaseosa grande', 8, 'g', 'p-coca');
    const alias: Alias[] = [{ producto_id: 'p-coca', texto: 'coca cola lt un' }];
    expect(proponer([it1], filas('COCA COLA 2,25 LT  8  UN  1.234,00'), alias)).toEqual([
      { item_id: 'g', filas: [0], cantidad: 8, confianza: 'media' },
    ]);
  });

  it('(g) alias guardado a mano que termina en la unidad: el único número, entre las palabras del alias, es la cantidad', () => {
    // El receptor eligió "PAP. NEG. CEPILLADA  15 KG" → alias "pap neg cepillada kg" (sin los números).
    const it1 = item('Papa negra', 15, 'p', 'p-papa');
    const alias: Alias[] = [{ producto_id: 'p-papa', texto: 'pap neg cepillada kg' }];
    expect(proponer([it1], filas('PAP. NEG. CEPILLADA  15 KG'), alias)).toEqual([
      { item_id: 'p', filas: [0], cantidad: 15, confianza: 'alta' },
    ]);
    // Con otra cantidad en la factura se lee igual (y la confirmación no la da por buena sola).
    expect(proponer([it1], filas('PAP. NEG. CEPILLADA  12 KG'), alias)[0]).toMatchObject({ cantidad: 12 });
  });

  it('(h) clave = palabras (con las de unidad), presentaciones y códigos; sin "x", columnas ni cantidades', () => {
    expect(claveAlias('PAP. NEG. CEPILLADA 15 KG 850,00')).toEqual(['pap', 'neg', 'cepillada', 'kg']);
    expect(claveAlias('1 4521 LAVANDINA 3 UN')).toEqual(['lavandina', 'un']);
    expect(claveAlias('PAPA X KG 850,00')).toEqual(['papa', 'kg']);
    expect(claveAlias('10 1.200,00')).toEqual([]);
    expect(claveAlias('YERBA X 1 KG PLAYADITO 10')).toEqual(['yerba', '1', 'kg', 'playadito']);
    expect(claveAlias('LAVANDINA 0451 AYUDIN 3 UN')).toEqual(['lavandina', '0451', 'ayudin', 'un']);
    expect(claveAlias('QUESO 1/2 HORMA CREMOSO 4 KG')).toEqual(['queso', '1', '2', 'horma', 'cremoso', 'kg']);
    expect(claveAlias('COD 0451 TOMATE 10 KG')).toEqual(['cod', '0451', 'tomate', 'kg']);
    expect(claveAlias('XJ-44 ROJO 10')).toEqual(['xj', '44', 'rojo']);
    // Columnas fuera, unidades nuevas adentro; la cantidad pegada a la unidad (o a una columna) nunca.
    expect(claveAlias('PAP. NEG. CEPILLADA 15 KG C/U 12.000')).toEqual(['pap', 'neg', 'cepillada', 'kg', 'u']);
    expect(claveAlias('TOMATE 6 KG BONIF 10,00')).toEqual(['tomate', 'kg']);
    expect(claveAlias('TOMATE PERITA 6,00 kilogramos 10,00')).toEqual(['tomate', 'perita', 'kilogramos']);
    expect(claveAlias('TOMATE 15KG 12.000')).toEqual(['tomate', 'kg']);
    // Presentaciones y códigos aunque estén después de la última palabra.
    expect(claveAlias('ACEITE X 900 12')).toEqual(['aceite', '900']);
    expect(claveAlias('YERBA PLAYADITO X 1/2 KG 10')).toEqual(['yerba', 'playadito', '1', '2', 'kg']);
    expect(claveAlias('TOMATE 0451 10 KG')).toEqual(['tomate', '0451', 'kg']);
  });

  describe('(k) el alias de un producto no agarra la fila de otro', () => {
    const casos: [string, string, string, number][] = [
      ['Yerba Playadito', 'YERBA X 1 KG PLAYADITO 10', 'YERBA X 1 KG TARAGUI 10', 10],
      ['Yerba Playadito', 'YERBA X 1KG PLAYADITO 10', 'YERBA X 1KG TARAGUI 10', 10],
      ['Lavandina Ayudín', 'LAVANDINA 0451 AYUDIN 3 UN', 'LAVANDINA 0452 CLOROX 3 UN', 3],
      ['Galletitas Oreo', 'GALLETITAS X 24 OREO 10', 'GALLETITAS X 24 PEPITOS 10', 10],
      ['Aceite girasol', 'ACEITE X 900 GIRASOL 12', 'ACEITE X 900 OLIVA 12', 12],
      ['Queso cremoso', 'QUESO 1/2 HORMA CREMOSO 4 KG', 'QUESO 1/2 HORMA BARRA 4 KG', 4],
      ['Harina 000', 'HARINA 000 PUREZA 10', 'HARINA 000 BLANCAFLOR 10', 10],
      ['Tomate', 'COD 0451 TOMATE 10 KG', 'COD 0452 LECHUGA 10 KG', 10],
      ['Tomate', 'ART 7790002 TOMATE 10 KG', 'ART 7790001 LECHUGA 10 KG', 10],
      ['Tomate', 'XJ-44 ROJO 10', 'XJ-45 ROJO 10', 10],
    ];
    for (const [nombre, deAlias, otra, pedida] of casos) {
      it(`${deAlias} no reconoce ${otra}`, () => {
        const it1 = { ...item(nombre, pedida, 'a', 'p-a'), cantidad_recibida: pedida };
        const [p] = proponer([it1], filas(otra), [{ producto_id: 'p-a', texto: claveAlias(deAlias).join(' ') }]);
        expect(p.confianza).not.toBe('alta');
      });
    }
    it('con su propia fila el alias sí vale, y la cantidad sale de afuera del nombre', () => {
      const it1 = { ...item('Yerba Playadito', 10, 'a', 'p-a'), unidad: 'unidad' as const };
      // El alias es la clave de la fila (con el "kg"); sin alias, el "1" de la presentación que no está en
      // el nombre del producto deja la fila en media.
      const [p] = proponer([it1], filas('YERBA X 1 KG PLAYADITO 10'), [{ producto_id: 'p-a', texto: claveAlias('YERBA X 1 KG PLAYADITO 10').join(' ') }]);
      expect(p).toMatchObject({ cantidad: 10, confianza: 'alta' });
      expect(proponer([it1], filas('YERBA X 1 KG PLAYADITO 10'), [])[0]).toMatchObject({ cantidad: 10, confianza: 'media' });
    });
    it('dos productos cruzados: Playadito (con alias) no se queda con la fila de Taragüí', () => {
      const play = { ...item('Yerba Playadito', 10, 'play', 'p-play'), unidad: 'unidad' as const };
      const tara = { ...item('Yerba Taragui', 5, 'tara', 'p-tara'), unidad: 'unidad' as const };
      const ps = proponer([play, tara], filas('YERBA X 1 KG TARAGUI 10', 'YERBA X 1 KG PLAYADITO 5'), [
        { producto_id: 'p-play', texto: claveAlias('YERBA X 1 KG PLAYADITO 10').join(' ') },
      ]);
      const p = ps.find((x) => x.item_id === 'play')!;
      expect(p.filas).toEqual([1]);
      expect(p.cantidad).toBe(5);
      expect(p.confianza === 'alta' && p.cantidad === 10).toBe(false);
    });
  });

  describe('(i) alias guardado de la fila', () => {
    const papa = item('Papa negra', 0, 'p', 'p-papa');
    const tomate = item('Tomate perita', 0, 't', 'p-tom');
    const con = (it: ItemEntrega, pedida: number, filaAlias: string, filaNueva: string) =>
      proponer([{ ...it, cantidad_pedida: pedida, cantidad_recibida: pedida }], filas(filaNueva), [
        { producto_id: it.producto_id, texto: claveAlias(filaAlias).join(' ') },
      ])[0];
    it('la factura dice 15: no es 12 alta por ser lo pedido', () => {
      const p = con(papa, 12, 'PAP. NEG. CEPILLADA 15 KG 12.000', 'PAP. NEG. CEPILLADA 15 KG 12.000');
      expect(p.cantidad).toBe(15);
      expect(p.confianza === 'alta' && p.cantidad === 12).toBe(false);
    });
    it('la factura dice 8: no es 10 alta (el 10,00 es el precio)', () => {
      const p = con(tomate, 10, 'TOMATE PERITA 8 KG 10,00', 'TOMATE PERITA 8 KG 10,00');
      expect(p.cantidad).toBe(8);
    });
    it('con precio y total: la cantidad es 10, no el precio', () => {
      expect(con(tomate, 10, 'TOMATE PERITA 10 KG 1.500,00 15.000,00', 'TOMATE PERITA 10 KG 1.500,00 15.000,00')).toMatchObject({ cantidad: 10 });
    });
    it('con precio y total: la cantidad es 15, no el precio', () => {
      expect(con(papa, 15, 'PAP. NEG. CEPILLADA 15 KG 850,00 12.750,00', 'PAP. NEG. CEPILLADA 15 KG 850,00 12.750,00')).toMatchObject({ cantidad: 15 });
    });
  });

  describe('(l) una palabra después de la cantidad no la mete en el nombre', () => {
    const casos: [string, string, number, 'kg' | 'unidad' | 'g', number][] = [
      ['Papa negra', 'PAP. NEG. CEPILLADA 15 KILOS 12.000', 12, 'kg', 15],
      ['Papa negra', 'PAP. NEG. CEPILLADA 15 KG C/U 12.000', 12, 'kg', 15],
      ['Tomate', 'TOMATE 6 KILOS 10.000', 10, 'kg', 6],
      ['Lechuga', 'LECHUGA 6 UNIDAD 10.000', 10, 'unidad', 6],
      ['Queso cremoso', 'QUESO CREMOSO 4 GRAMOS 12.000', 12, 'g', 4],
      ['Lechuga', 'LECHUGA 6 UN C/U 10,00', 10, 'unidad', 6],
      ['Tomate', 'TOMATE 6 KG BONIF 10,00', 10, 'kg', 6],
      ['Tomate', 'TOMATE 6 KG ESP 10', 10, 'kg', 6],
      ['Tomate perita', 'TOMATE PERITA 6,00 kilogramos 10,00', 10, 'kg', 6],
      ['Tomate', 'TOMATE 15KG 12.000', 12, 'kg', 15],
    ];
    for (const [nombre, fila, pedida, unidad, real] of casos) {
      it(`${fila} (pedida ${pedida}) no da ${pedida} alta`, () => {
        const it1 = { ...item(nombre, pedida, 'a', 'p-a'), unidad, cantidad_recibida: pedida };
        const [p] = proponer([it1], filas(fila), [{ producto_id: 'p-a', texto: claveAlias(fila).join(' ') }]);
        expect(p.filas).toEqual([0]);
        expect(p.confianza === 'alta' && p.cantidad === pedida).toBe(false);
        expect(p.cantidad).toBe(real);
      });
    }
    it('TOMATE 6 KG C/U 1.500,00 9.000,00: la cuenta que cierra da 6 (alta)', () => {
      const it1 = { ...item('Tomate', 10, 'a', 'p-a'), cantidad_recibida: 10 };
      const fila = 'TOMATE 6 KG C/U 1.500,00 9.000,00';
      expect(proponer([it1], filas(fila), [{ producto_id: 'p-a', texto: claveAlias(fila).join(' ') }])[0]).toMatchObject({ cantidad: 6, confianza: 'alta' });
    });
    const pares: [string, string, string, number][] = [
      ['Aceite', 'ACEITE X 900 12', 'ACEITE X 1500 12', 12],
      ['Yerba Playadito', 'YERBA PLAYADITO X 1 KG 10', 'YERBA PLAYADITO X 1/2 KG 10', 10],
      ['Leche', 'LECHE 1 L ENTERA 12', 'LECHE 1 KG ENTERA 12', 12],
    ];
    for (const [, deAlias, otra, pedida] of pares) {
      it(`${deAlias} no reconoce ${otra}`, () => {
        // Nombre neutro: solo el alias podría reconocer la fila.
        const it1 = { ...item('Producto A', pedida, 'a', 'p-a'), unidad: 'unidad' as const, cantidad_recibida: pedida };
        expect(claveAlias(otra)).not.toEqual(claveAlias(deAlias));
        const [p] = proponer([it1], filas(otra), [{ producto_id: 'p-a', texto: claveAlias(deAlias).join(' ') }]);
        expect(p.confianza).toBeNull();
        // Con su propia fila, el alias sí la reconoce.
        expect(proponer([it1], filas(deAlias), [{ producto_id: 'p-a', texto: claveAlias(deAlias).join(' ') }])[0].filas).toEqual([0]);
      });
    }
    it('red de seguridad: un número suelto que quedó en la clave (no código, no presentación, no del nombre) → media', () => {
      const it1 = { ...item('Tomate', 10, 't', 'p-t'), cantidad_recibida: 10 };
      expect(proponer([it1], filas('XJ-44 ROJO 10'), [{ producto_id: 'p-t', texto: 'xj 44 rojo' }])[0]).toMatchObject({ cantidad: 10, confianza: 'media' });
      const conNumero = { ...item('Harina 000', 10, 'h', 'p-h'), unidad: 'unidad' as const, cantidad_recibida: 10 };
      expect(proponer([conNumero], filas('HARINA 000 PUREZA 10'), [{ producto_id: 'p-h', texto: claveAlias('HARINA 000 PUREZA 10').join(' ') }])[0]).toMatchObject({
        cantidad: 10,
        confianza: 'alta',
      });
    });
  });

  describe('(m) un número pegado a letras se separa antes de armar la clave', () => {
    const casos: [string, string, 'kg' | 'unidad', string][] = [
      ['Panceta', 'PANCETA 6PZA 10,00', 'unidad', 'panceta 6 pza'],
      ['Lechuga', 'LECHUGA 12UNI 10,00', 'unidad', 'lechuga 12 uni'],
      ['Tomate', 'TOMATE 6C/U 10,00', 'kg', 'tomate u'],
      ['Tomate', 'TOMATE 6KGC/U 10,00', 'kg', 'tomate kg u'],
      ['Lechuga', 'LECHUGA 6BONIF 10,00', 'unidad', 'lechuga'],
    ];
    for (const [nombre, fila, unidad, clave] of casos) {
      it(`${fila} (pedida 10, precio 10) no da 10 alta`, () => {
        expect(claveAlias(fila).join(' ')).toBe(clave);
        const it1 = { ...item(nombre, 10, 'a', 'p-a'), unidad, cantidad_recibida: 10 };
        const [p] = proponer([it1], filas(fila), [{ producto_id: 'p-a', texto: claveAlias(fila).join(' ') }]);
        expect(p.filas).toEqual([0]);
        expect(p.confianza === 'alta' && p.cantidad === 10).toBe(false);
      });
    }
    it('QUESO CREMOSO 1,5KG 10,00: la clave no se queda con el 1 y 1,5 es la cantidad', () => {
      const fila = 'QUESO CREMOSO 1,5KG 10,00';
      expect(claveAlias(fila)).toEqual(['queso', 'cremoso', 'kg']);
      const it1 = { ...item('Queso cremoso', 10, 'a', 'p-a'), cantidad_recibida: 10 };
      const [p] = proponer([it1], filas(fila), [{ producto_id: 'p-a', texto: claveAlias(fila).join(' ') }]);
      expect(p).toMatchObject({ cantidad: 1.5, confianza: 'media' });
    });
    it('ACEITE 1,5LT 12: la clave no tiene el 1', () => {
      expect(claveAlias('ACEITE 1,5LT 12')).toEqual(['aceite', 'lt']);
    });
  });

  describe('(n) un token que empieza con dígitos se separa aunque mezcle letras y dígitos', () => {
    const casos: [string, string, 'kg' | 'unidad', string][] = [
      ['Pollo', 'POLLO 6X1KG 10,00', 'unidad', 'pollo 6 1 kg'],
      ['Pollo', 'POLLO 6X1KG 10,00', 'kg', 'pollo 6 1 kg'],
      ['Gaseosa', 'COCA 2X6 10,00', 'unidad', 'coca 2 6'],
    ];
    for (const [nombre, fila, unidad, clave] of casos) {
      it(`${fila} (${unidad}, pedida 10, precio 10) no da 10 alta`, () => {
        expect(claveAlias(fila).join(' ')).toBe(clave);
        const it1 = { ...item(nombre, 10, 'a', 'p-a'), unidad, cantidad_recibida: 10 };
        const [p] = proponer([it1], filas(fila), [{ producto_id: 'p-a', texto: claveAlias(fila).join(' ') }]);
        expect(p.filas).toEqual([0]);
        expect(p.confianza === 'alta' && p.cantidad === 10).toBe(false);
      });
    }
  });

  it('(o) "Harina 000" y "Harina 0000" se quedan cada una con la suya, sin alta cruzada', () => {
    const a = { ...item('Harina 000 25kg', 10, 'a', 'p-a'), unidad: 'unidad' as const };
    const b = { ...item('Harina 0000 25kg', 10, 'b', 'p-b'), unidad: 'unidad' as const };
    const [pa, pb] = proponer([a, b], filas('HARINA 0000 25KG 10', 'HARINA 000 25KG 10'), []);
    expect(pa.filas).toEqual([1]);
    expect(pb.filas).toEqual([0]);
    // Contra la fila de la otra, nunca alta.
    expect(proponer([a], filas('HARINA 0000 25KG 10'), [])[0].confianza).not.toBe('alta');
    expect(proponer([b], filas('HARINA 000 25KG 10'), [])[0].confianza).not.toBe('alta');
  });

  describe('(p) un producto sin código no se queda en alta con la fila de una variante con código', () => {
    const u = (nombre: string, id: string) => ({ ...item(nombre, 10, id, `p-${id}`), unidad: 'unidad' as const });

    it('Harina 25kg + Harina 0000 25kg en HARINA 0000 25KG 10 | HARINA 000 25KG 10: la 0000 es de la 0000; Harina 25kg nunca alta', () => {
      const ps = proponer([u('Harina 25kg', 'a'), u('Harina 0000 25kg', 'b')], filas('HARINA 0000 25KG 10', 'HARINA 000 25KG 10'), []);
      expect(ps[1]).toMatchObject({ filas: [0], cantidad: 10, confianza: 'alta' });
      expect(ps[0].filas).toEqual([1]);
      expect(ps[0].confianza).not.toBe('alta');
    });

    it('con los items al revés y las filas al revés tampoco hay alta cruzada', () => {
      const ps1 = proponer([u('Harina 0000 25kg', 'b'), u('Harina 25kg', 'a')], filas('HARINA 0000 25KG 10', 'HARINA 000 25KG 10'), []);
      expect(ps1[0]).toMatchObject({ filas: [0], confianza: 'alta' });
      expect(ps1[1].confianza).not.toBe('alta');
      const ps2 = proponer([u('Harina 25kg', 'a'), u('Harina 0000 25kg', 'b')], filas('HARINA 000 25KG 10', 'HARINA 0000 25KG 10'), []);
      expect(ps2[1]).toMatchObject({ filas: [1], confianza: 'alta' });
      expect(ps2[0].confianza).not.toBe('alta');
    });

    it('Harina + Harina 0000 en HARINA 0000 10 | HARINA 000 10', () => {
      const ps = proponer([u('Harina', 'a'), u('Harina 0000', 'b')], filas('HARINA 0000 10', 'HARINA 000 10'), []);
      expect(ps[1]).toMatchObject({ filas: [0], cantidad: 10, confianza: 'alta' });
      expect(ps[0]).toMatchObject({ filas: [1], cantidad: 10 });
      expect(ps[0].confianza).not.toBe('alta');
    });

    it('Lavandina + Lavandina 0451 en LAVANDINA 0451 10 | LAVANDINA 10: cada una con la suya, alta', () => {
      const ps = proponer([u('Lavandina', 'a'), u('Lavandina 0451', 'b')], filas('LAVANDINA 0451 10', 'LAVANDINA 10'), []);
      expect(ps).toEqual([
        { item_id: 'a', filas: [1], cantidad: 10, confianza: 'alta' },
        { item_id: 'b', filas: [0], cantidad: 10, confianza: 'alta' },
      ]);
    });

    it('con una sola fila HARINA 0000 25KG 10, Harina 25kg la toma pero no en alta', () => {
      const ps = proponer([u('Harina 25kg', 'a'), u('Harina 0000 25kg', 'b')], filas('HARINA 0000 25KG 10'), []);
      expect(ps[1]).toMatchObject({ filas: [0], confianza: 'alta' });
      expect(proponer([u('Harina 25kg', 'a')], filas('HARINA 0000 25KG 10'), [])[0]).toMatchObject({ filas: [0], cantidad: 10, confianza: 'media' });
    });

    it('el código de la columna de antes del nombre no cuenta: "0012345 PAPA 25,00" sigue alta', () => {
      expect(proponer([item('Papa', 25)], filas('0012345 PAPA 25,00'), [])[0]).toMatchObject({ cantidad: 25, confianza: 'alta' });
    });

    it('la cantidad no cuenta como número del nombre: "Coca" en COCA 10 UN sigue alta', () => {
      expect(proponer([u('Coca', 'c')], filas('COCA 10 UN'), [])[0]).toMatchObject({ cantidad: 10, confianza: 'alta' });
    });

    it('con el alias guardado de la fila con código vuelve a ser alta', () => {
      const a = u('Harina 25kg', 'a');
      const alias: Alias[] = [{ producto_id: 'p-a', texto: claveAlias('HARINA 0000 25KG 10').join(' ') }];
      expect(proponer([a], filas('HARINA 0000 25KG 10'), alias)[0]).toMatchObject({ cantidad: 10, confianza: 'alta' });
    });
  });

  describe('(q) un código antes del nombre que es el de un producto pedido cuenta como nombre', () => {
    const u = (nombre: string, id: string) => ({ ...item(nombre, 10, id, `p-${id}`), unidad: 'unidad' as const });
    /** Corre en los dos órdenes de items y de filas: cada producto con su fila (si existe), nunca un alta cruzada. */
    const sinAltaCruzada = (productos: [string, string][], textos: string[], suya: Record<string, string | null>) => {
      for (const ps of [productos, [...productos].reverse()]) {
        for (const ts of [textos, [...textos].reverse()]) {
          const r = proponer(ps.map(([n, id]) => u(n, id)), filas(...ts), []);
          for (const p of r) {
            const esperada = suya[p.item_id];
            if (esperada === null) {
              // Su fila no existe: puede tomar otra, pero nunca en alta.
              expect(p.confianza, `${p.item_id} en ${ts.join(' | ')}`).not.toBe('alta');
            } else {
              expect(p.filas.map((k) => ts[k]), `${p.item_id} en ${ts.join(' | ')}`).toEqual([esperada]);
              expect(p).toMatchObject({ cantidad: 10, confianza: 'alta' });
            }
          }
        }
      }
    };

    it('Lavandina + Lavandina 0451 en 0451 LAVANDINA 10 | LAVANDINA 10', () => {
      sinAltaCruzada([['Lavandina', 'a'], ['Lavandina 0451', 'b']], ['0451 LAVANDINA 10', 'LAVANDINA 10'], {
        a: 'LAVANDINA 10',
        b: '0451 LAVANDINA 10',
      });
    });

    it('Harina 25kg + Harina 0000 25kg en 0000 HARINA 25KG 10 | 000 HARINA 25KG 10', () => {
      // El "000" de adelante no es de ningún producto pedido: es columna, así que esa fila es la de
      // Harina 25kg. Lo que importa: la 0000 nunca va a Harina 25kg.
      sinAltaCruzada([['Harina 25kg', 'a'], ['Harina 0000 25kg', 'b']], ['0000 HARINA 25KG 10', '000 HARINA 25KG 10'], {
        a: '000 HARINA 25KG 10',
        b: '0000 HARINA 25KG 10',
      });
    });

    it('una sola fila 0000 HARINA 25KG 10: es de Harina 0000 25kg; Harina 25kg nunca alta', () => {
      sinAltaCruzada([['Harina 25kg', 'a'], ['Harina 0000 25kg', 'b']], ['0000 HARINA 25KG 10'], { a: null, b: '0000 HARINA 25KG 10' });
      expect(proponer([u('Harina 25kg', 'a'), u('Harina 0000 25kg', 'b')], filas('0000 HARINA 25KG 10'), [])[0].filas).toEqual([]);
    });

    it('un código adelante que no es de ningún producto sigue siendo columna: 0012345 PAPA 25,00 alta', () => {
      expect(proponer([item('Papa', 25), item('Harina 0000', 3)], filas('0012345 PAPA 25,00'), [])[0]).toMatchObject({ cantidad: 25, confianza: 'alta' });
      expect(proponer([u('Lavandina', 'a')], filas('0451 LAVANDINA 10'), [])[0]).toMatchObject({ cantidad: 10, confianza: 'alta' });
    });

    it('el desempate por números no depende del orden: Lavandina + Lavandina 451, Coca + Coca 2', () => {
      sinAltaCruzada([['Lavandina', 'a'], ['Lavandina 451', 'b']], ['LAVANDINA 451 10', 'LAVANDINA 10'], {
        a: 'LAVANDINA 10',
        b: 'LAVANDINA 451 10',
      });
      sinAltaCruzada([['Coca', 'a'], ['Coca 2', 'b']], ['COCA 2 10', 'COCA 10'], { a: 'COCA 10', b: 'COCA 2 10' });
    });
  });

  it('(j) los códigos de la clave nunca son la cantidad; "2L" sin "x" sí es un candidato', () => {
    const lav = { ...item('Lavandina', 3, 'l', 'p-lav'), unidad: 'unidad' as const };
    expect(proponer([lav], filas('LAVANDINA 0451 AYUDIN 3 UN'), [{ producto_id: 'p-lav', texto: claveAlias('LAVANDINA 0451 AYUDIN 3 UN').join(' ') }])[0]).toMatchObject({
      cantidad: 3,
      confianza: 'alta',
    });
    const coca = { ...item('Gaseosa', 12, 'g', 'p-coca'), unidad: 'unidad' as const };
    const p = proponer([coca], filas('COCA 2L 12 UN'), [{ producto_id: 'p-coca', texto: claveAlias('COCA 2L 12 UN').join(' ') }])[0];
    expect(p.cantidad).toBe(12);
    expect(p.confianza).not.toBe('baja');
  });

  it('(f) cantidadDeFila suelto: un solo número, igual a lo pedido, conserva la confianza dada', () => {
    const fila: Fila = { texto: 'LECHUGA 10 KG', pagina: 1, indice: 0 };
    expect(cantidadDeFila(item('Lechuga', 10), fila, 'alta')).toEqual({ cantidad: 10, confianza: 'alta' });
  });

  it('(f) cantidadDeFila suelto: pegado a la unidad → media', () => {
    const fila: Fila = { texto: '8 KG 800,00', pagina: 1, indice: 0 };
    expect(cantidadDeFila(item('Lechuga', 10), fila, 'alta')).toEqual({ cantidad: 8, confianza: 'media' });
  });
});

describe('alta solo con evidencia estructural', () => {
  const una = (nombre: string, pedida: number, texto: string) => proponer([item(nombre, pedida)], filas(texto), [])[0];

  describe('la presentación del producto no es la cantidad', () => {
    it('"QUESO RALLADO 1/2 KG  4  UN  2.000,00" → 4, no la fracción', () => {
      const p = una('Queso rallado', 2, 'QUESO RALLADO 1/2 KG  4  UN  2.000,00');
      expect(p.cantidad).toBe(4);
      expect(p.confianza).not.toBe('alta');
    });

    it('"PAN PEBETE X 24 U  3  CJ" → 3, no el 24', () => {
      const p = una('Pan pebete', 24, 'PAN PEBETE X 24 U  3  CJ');
      expect(p.cantidad).toBe(3);
      expect(p.confianza).not.toBe('alta');
    });

    it('"HARINA 000 X 25 KG  2  BOLSA  9.000,00  18.000,00" → 2 (2 × 9000 = 18000)', () => {
      expect(una('Harina', 25, 'HARINA 000 X 25 KG  2  BOLSA  9.000,00  18.000,00').cantidad).toBe(2);
    });

    it('"TOMATE PERITA CAJON 18 KG  2  15.000,00  30.000,00" → 2', () => {
      expect(una('Tomate perita', 18, 'TOMATE PERITA CAJON 18 KG  2  15.000,00  30.000,00').cantidad).toBe(2);
    });

    it('"AZUCAR LEDESMA X 1 KG  10  UN  1.200,00  12.000,00" → 10', () => {
      expect(una('Azucar', 1, 'AZUCAR LEDESMA X 1 KG  10  UN  1.200,00  12.000,00').cantidad).toBe(10);
    });
  });

  describe('número de renglón o código corto igual a lo pedido', () => {
    it('"1  4521  LAVANDINA  3  UN  1.200,00  3.600,00" con pedida 1 → 3', () => {
      expect(una('Lavandina', 1, '1  4521  LAVANDINA  3  UN  1.200,00  3.600,00').cantidad).toBe(3);
    });

    it('"2  4530  DETERGENTE  5  UN  900,00  4.500,00" con pedida 2 → 5', () => {
      expect(una('Detergente', 2, '2  4530  DETERGENTE  5  UN  900,00  4.500,00').cantidad).toBe(5);
    });

    it('"125  10  PAPA  850,00  8.500,00" con pedida 125 → 10', () => {
      expect(una('Papa', 125, '125  10  PAPA  850,00  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'media' });
    });
  });

  describe('variantes del mismo producto', () => {
    it('Cebolla y Cebolla morada se quedan cada una con la suya, aunque la morada esté primero', () => {
      const r = proponer(
        [item('Cebolla', 5), item('Cebolla morada', 3)],
        filas('CEBOLLA MORADA 5 KG', 'CEBOLLA 3 KG'),
        [],
      );
      expect(r.map((p) => p.filas)).toEqual([[1], [0]]);
      expect(r.map((p) => p.cantidad)).toEqual([3, 5]);
      expect(r.every((p) => p.confianza !== 'alta')).toBe(true);
    });

    it('Lechuga sola contra "LECHUGA MORADA 2 KG" no queda alta', () => {
      expect(una('Lechuga', 2, 'LECHUGA MORADA 2 KG').confianza).not.toBe('alta');
    });

    it('con Lechuga y Lechuga morada, la fila es de la morada', () => {
      const r = proponer([item('Lechuga', 2), item('Lechuga morada', 2)], filas('LECHUGA MORADA 2 KG'), []);
      expect(r[0].confianza).toBeNull();
      expect(r[1].filas).toEqual([0]);
    });
  });

  describe('abreviaturas de 3 letras de otro producto', () => {
    it('"Panceta" contra "PAN FRANCES 2 KG 3.000,00" no queda alta', () => {
      expect(una('Panceta', 2, 'PAN FRANCES 2 KG 3.000,00').confianza).not.toBe('alta');
    });

    it('"Salchicha" contra "SAL GRUESA 1 KG 900,00" no queda alta', () => {
      expect(una('Salchicha', 1, 'SAL GRUESA 1 KG 900,00').confianza).not.toBe('alta');
    });

    it('"Pan de hamburguesa" y "Panceta" contra "PAN PEBETE X 24 U 3 CJ": ninguno alta', () => {
      const r = proponer([item('Pan de hamburguesa', 3), item('Panceta', 3)], filas('PAN PEBETE X 24 U 3 CJ'), []);
      expect(r.every((p) => p.confianza !== 'alta')).toBe(true);
    });
  });

  it('la cuenta no tiene margen de 1 para números chicos ("ACEITE 2 3 5" no es 2 × 3 ≈ 5)', () => {
    expect(una('Aceite', 2, 'ACEITE 2 3 5').confianza).not.toBe('alta');
  });

  it('la ventana de Dice no incluye la cantidad: "Tomate perita" vs "TOMATE 10 KG" se encuentra, media', () => {
    const p = una('Tomate perita', 10, 'TOMATE 10 KG');
    expect(p).toMatchObject({ filas: [0], cantidad: 10, confianza: 'media' });
  });
});

describe('el factor de la cantidad se elige por evidencia', () => {
  const una = (nombre: string, pedida: number, texto: string) => proponer([item(nombre, pedida)], filas(texto), [])[0];

  it('precio, cantidad, total: "PAPA  850,00  10  8.500,00" con pedida 10 → 10, media (sin unidad)', () => {
    expect(una('Papa', 10, 'PAPA  850,00  10  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'media' });
  });

  it('precio, cantidad con unidad, total: "PAPA  850,00  10 KG  8.500,00" → 10, media (10 es el segundo factor)', () => {
    expect(una('Papa', 10, 'PAPA  850,00  10 KG  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'media' });
  });

  it('"LOMO  9.000,00  2,5 KG  22.500,00" con pedida 2.5 → 2.5, media (2,5 es el segundo factor)', () => {
    expect(una('Lomo', 2.5, 'LOMO  9.000,00  2,5 KG  22.500,00')).toMatchObject({ cantidad: 2.5, confianza: 'media' });
  });

  it('"PAPA  850,00  10  8.500,00" con pedida 12: ningún factor con evidencia → media', () => {
    expect(una('Papa', 12, 'PAPA  850,00  10  8.500,00').confianza).toBe('media');
  });

  it('"HUEVOS 30 U  2" con pedida 30: queda otro número sin explicar → media', () => {
    expect(una('Huevos', 30, 'HUEVOS 30 U  2').confianza).toBe('media');
  });

  it('"MEDALLON CARNE 20 U  4" con pedida 20 → media', () => {
    expect(una('Medallon carne', 20, 'MEDALLON CARNE 20 U  4').confianza).toBe('media');
  });

  it('LAVANDINA y DETERGENTE (items por unidad) siguen dando su cantidad por la unidad', () => {
    const lav = { ...item('Lavandina', 1), unidad: 'unidad' as const };
    const det = { ...item('Detergente', 2), unidad: 'unidad' as const };
    expect(proponer([lav], filas('1  4521  LAVANDINA  3  UN  1.200,00  3.600,00'), [])[0]).toMatchObject({ cantidad: 3, confianza: 'alta' });
    expect(proponer([det], filas('2  4530  DETERGENTE  5  UN  900,00  4.500,00'), [])[0]).toMatchObject({ cantidad: 5, confianza: 'alta' });
  });
});

describe('alta solo con una unidad compatible con la del item', () => {
  const con = (nombre: string, pedida: number, unidad: Unidad, texto: string) =>
    proponer([{ ...item(nombre, pedida), unidad }], filas(texto), [])[0];

  it('cantidad primero sin unidad y precio igual a lo pedido: "2  PAPA  10,00  20,00" con pedida 10 → no alta', () => {
    expect(con('Papa', 10, 'kg', '2  PAPA  10,00  20,00').confianza).not.toBe('alta');
  });

  it('"PAPA  3  5,00  15,00" con pedida 5 → no alta', () => {
    expect(con('Papa', 5, 'kg', 'PAPA  3  5,00  15,00').confianza).not.toBe('alta');
  });

  it('"PAPA  850,00  10  8.500,00" con pedida 10 → media', () => {
    expect(con('Papa', 10, 'kg', 'PAPA  850,00  10  8.500,00').confianza).toBe('media');
  });

  it('"PAPA  850,00  10 KG  8.500,00" (item kg) con pedida 10 → 10, media', () => {
    expect(con('Papa', 10, 'kg', 'PAPA  850,00  10 KG  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'media' });
  });

  it('"LOMO  9.000,00  2,5 KG  22.500,00" (item kg) → 2.5, media', () => {
    expect(con('Lomo', 2.5, 'kg', 'LOMO  9.000,00  2,5 KG  22.500,00')).toMatchObject({ cantidad: 2.5, confianza: 'media' });
  });

  it('LAVANDINA 3 UN y DETERGENTE 5 UN (items por unidad) → alta', () => {
    expect(con('Lavandina', 1, 'unidad', '1  4521  LAVANDINA  3  UN  1.200,00  3.600,00')).toMatchObject({ cantidad: 3, confianza: 'alta' });
    expect(con('Detergente', 2, 'unidad', '2  4530  DETERGENTE  5  UN  900,00  4.500,00')).toMatchObject({ cantidad: 5, confianza: 'alta' });
  });

  it('POLLO pedido por unidad y facturado en kg → 5.4, no alta', () => {
    const p = con('Pollo', 2, 'unidad', 'POLLO  2 UN  5,4 KG  3.000,00  16.200,00');
    expect(p.cantidad).toBe(5.4);
    expect(p.confianza).not.toBe('alta');
  });

  it('POLLO pedido en kg → 5.4, alta', () => {
    expect(con('Pollo', 2, 'kg', 'POLLO  2 UN  5,4 KG  3.000,00  16.200,00')).toMatchObject({ cantidad: 5.4, confianza: 'alta' });
  });

  it('un solo número igual a lo pedido pero con otra unidad → media', () => {
    expect(con('Papa', 10, 'unidad', 'PAPA 10 KG')).toMatchObject({ cantidad: 10, confianza: 'media' });
  });
});

describe('solo cuenta la unidad a la derecha del número', () => {
  const con = (nombre: string, pedida: number, unidad: Unidad, texto: string) =>
    proponer([{ ...item(nombre, pedida), unidad }], filas(texto), [])[0];

  it('"10  PAPA X KG  850,00  8.500,00" (kg, pedida 10) → 10, no alta', () => {
    expect(con('Papa', 10, 'kg', '10  PAPA X KG  850,00  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'media' });
  });

  it('"10  PAPA X KG  850,00  8.500,00" (kg, pedida 12) → el precio nunca alta', () => {
    expect(con('Papa', 12, 'kg', '10  PAPA X KG  850,00  8.500,00').confianza).not.toBe('alta');
  });

  it('"2,5  LOMO X KG  9.000,00  22.500,00" (kg, pedida 2) → no alta', () => {
    expect(con('Lomo', 2, 'kg', '2,5  LOMO X KG  9.000,00  22.500,00').confianza).not.toBe('alta');
  });

  it('"4,5  QUESO CREMOSO KG  6.000,00  27.000,00" (kg, pedida 4) → no alta', () => {
    expect(con('Queso cremoso', 4, 'kg', '4,5  QUESO CREMOSO KG  6.000,00  27.000,00').confianza).not.toBe('alta');
  });

  it('"5  LAVANDINA UN  1.200,00  6.000,00" (unidad, pedida 3) → no alta', () => {
    expect(con('Lavandina', 3, 'unidad', '5  LAVANDINA UN  1.200,00  6.000,00').confianza).not.toBe('alta');
  });

  it('"00123  10  PAPA KG  850,00  8.500,00" (kg, pedida 10) → 10, no alta', () => {
    expect(con('Papa', 10, 'kg', '00123  10  PAPA KG  850,00  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'media' });
  });

  it('"PAPA  10  $/KG 850,00  8.500,00" (kg, pedida 10) → 10, no alta', () => {
    expect(con('Papa', 10, 'kg', 'PAPA  10  $/KG 850,00  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'media' });
  });

  it('sigue alta con la unidad a la derecha: "PAPA  10  KG  850,00  8.500,00" → 10', () => {
    expect(con('Papa', 10, 'kg', 'PAPA  10  KG  850,00  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'alta' });
  });
});

describe('la unidad del precio no da alta', () => {
  const con = (nombre: string, pedida: number, unidad: Unidad, texto: string) =>
    proponer([{ ...item(nombre, pedida), unidad }], filas(texto), [])[0];

  it('"PAPA  10  850,00 KG  8.500,00" (kg, pedida 10) → 10, media', () => {
    expect(con('Papa', 10, 'kg', 'PAPA  10  850,00 KG  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'media' });
  });

  it('"PAPA  10  850,00 KG  8.500,00" (kg, pedida 12) → no alta', () => {
    expect(con('Papa', 12, 'kg', 'PAPA  10  850,00 KG  8.500,00').confianza).not.toBe('alta');
  });

  it('"LOMO  2,5  9.000,00 KG  22.500,00" (kg, pedida 2.5) → 2.5, media', () => {
    expect(con('Lomo', 2.5, 'kg', 'LOMO  2,5  9.000,00 KG  22.500,00')).toMatchObject({ cantidad: 2.5, confianza: 'media' });
  });

  it('"LAVANDINA  5  1.200,00 UN  6.000,00" (unidad, pedida 5) → 5, media', () => {
    expect(con('Lavandina', 5, 'unidad', 'LAVANDINA  5  1.200,00 UN  6.000,00')).toMatchObject({ cantidad: 5, confianza: 'media' });
  });

  it('"HUEVOS  30  25,00 UN  750,00" (unidad, pedida 30) → 30, media', () => {
    expect(con('Huevos', 30, 'unidad', 'HUEVOS  30  25,00 UN  750,00')).toMatchObject({ cantidad: 30, confianza: 'media' });
  });

  it('sin factor igual a lo pedido, la unidad a la izquierda no elige: "10  PAPA X KG  850,00  8.500,00" (kg, pedida 12) → 10, media', () => {
    expect(con('Papa', 12, 'kg', '10  PAPA X KG  850,00  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'media' });
  });

  it('siguen alta: la unidad compatible está a la derecha del primer factor', () => {
    expect(con('Papa', 10, 'kg', 'PAPA  10  KG  850,00  8.500,00')).toMatchObject({ cantidad: 10, confianza: 'alta' });
    expect(con('Papa', 10, 'kg', 'PAPA 3 KG 10,00 30,00')).toMatchObject({ cantidad: 3, confianza: 'alta' });
    expect(con('Lavandina', 1, 'unidad', 'LAVANDINA 3 UN 1.200,00 3.600,00')).toMatchObject({ cantidad: 3, confianza: 'alta' });
    expect(con('Detergente', 2, 'unidad', 'DETERGENTE 5 UN 900,00 4.500,00')).toMatchObject({ cantidad: 5, confianza: 'alta' });
  });

  // Documentación: "precio KG cantidad". El precio es el primer factor y lleva la unidad a su
  // derecha, así que (b) no lo cubre y queda `alta` con el precio. Se acepta así:
  // 9000 contra 2.5 recibidos siempre es una diferencia y la app obliga a confirmarla.
  it('documenta: "LOMO  9.000,00 KG  2,5  22.500,00" (kg) → 9000, alta', () => {
    expect(con('Lomo', 2.5, 'kg', 'LOMO  9.000,00 KG  2,5  22.500,00')).toMatchObject({ cantidad: 9000, confianza: 'alta' });
    expect(con('Lomo', 2, 'kg', 'LOMO  9.000,00 KG  2,5  22.500,00')).toMatchObject({ cantidad: 9000, confianza: 'alta' });
  });

  it('documenta: "PAPA  850,00 KG  10  8.500,00" (kg, pedida 10) → 850, alta', () => {
    expect(con('Papa', 10, 'kg', 'PAPA  850,00 KG  10  8.500,00')).toMatchObject({ cantidad: 850, confianza: 'alta' });
  });
});

describe('la lectura del número ambiguo es la que cierra la cuenta', () => {
  const con = (nombre: string, pedida: number, unidad: Unidad, texto: string) =>
    proponer([{ ...item(nombre, pedida), unidad }], filas(texto), [])[0];

  it('"VASOS  2.000 UN  15,00  30.000,00" (unidad, pedida 2) → 2000 (la lectura que cierra), media', () => {
    expect(con('Vasos', 2, 'unidad', 'VASOS  2.000 UN  15,00  30.000,00')).toMatchObject({ cantidad: 2000, confianza: 'media' });
  });

  it('"SORBETES  1.000 UN  9,00  9.000,00" (unidad, pedida 1) → 1000 (la lectura que cierra), media', () => {
    expect(con('Sorbetes', 1, 'unidad', 'SORBETES  1.000 UN  9,00  9.000,00')).toMatchObject({ cantidad: 1000, confianza: 'media' });
  });
});
