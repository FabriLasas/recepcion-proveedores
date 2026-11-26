import { describe, expect, it } from 'vitest';
import {
  advertencias,
  agregarExtra,
  aliasAlCerrar,
  asignarFila,
  borradorDesdeFila,
  borradorDesdeProducto,
  cambiosCierre,
  cambiosSinLectura,
  comparacionDe,
  comprobanteValido,
  confirmarPropuesta,
  corregirCantidad,
  decidir,
  emparejadoDe,
  filasLibres,
  ignorarFila,
  iniciar,
  noEstaEnLaFactura,
  porRevisar,
  puedeContinuar,
  quitarExtra,
  recibidaDe,
  seAutoConfirma,
  textoAlias,
  textoPorRevisar,
  validarCantidadFactura,
  validarExtra,
  volverAConsiderar,
} from './confirmacion';
import type { Extra, Fila, ItemEntrega, Propuesta } from './tipos';

function item(id: string, nombre: string, pedida: number, o: Partial<ItemEntrega> = {}): ItemEntrega {
  return { id, producto_id: `p-${id}`, nombre, unidad: 'kg', cantidad_pedida: pedida, estado: 'ok', cantidad_recibida: null, ...o };
}

const prop = (item_id: string, cantidad: number | null, confianza: Propuesta['confianza'], filas: number[] = cantidad === null ? [] : [0]): Propuesta => ({
  item_id,
  filas,
  cantidad,
  confianza,
});

const fila = (indice: number, texto: string): Fila => ({ texto, pagina: 1, indice });

const tomate = item('t', 'Tomate perita', 10);
const lechuga = item('l', 'Lechuga', 6, { unidad: 'unidad' });
const papa = item('p', 'Papa negra', 25, { estado: 'problema', cantidad_recibida: 20 });

describe('lo recibido', () => {
  it('ok = lo pedido; problema = lo anotado (faltante 0)', () => {
    expect(recibidaDe(tomate)).toBe(10);
    expect(recibidaDe(papa)).toBe(20);
    expect(recibidaDe(item('x', 'X', 5, { estado: 'problema', cantidad_recibida: 0 }))).toBe(0);
  });
});

describe('se confirma solo', () => {
  it('alta y la cantidad propuesta igual a la recibida → sí', () => {
    expect(seAutoConfirma(tomate, prop('t', 10, 'alta'))).toBe(true);
    expect(seAutoConfirma(papa, prop('p', 20, 'alta'))).toBe(true);
    expect(seAutoConfirma(tomate, prop('t', 10.0004, 'alta'))).toBe(true); // tolerancia 0,001
  });
  it('alta pero distinta de la recibida → no (una diferencia nunca se confirma sola)', () => {
    expect(seAutoConfirma(tomate, prop('t', 12, 'alta'))).toBe(false);
    // Igual a lo pedido pero no a lo recibido (llegó con problema): tampoco.
    expect(seAutoConfirma(papa, prop('p', 25, 'alta'))).toBe(false);
  });
  it('media, baja o no encontrado → no, aunque coincida', () => {
    expect(seAutoConfirma(tomate, prop('t', 10, 'media'))).toBe(false);
    expect(seAutoConfirma(tomate, prop('t', 10, 'baja'))).toBe(false);
    expect(seAutoConfirma(tomate, prop('t', null, null))).toBe(false);
  });
  it('alta sin cantidad → no', () => {
    expect(seAutoConfirma(tomate, prop('t', null, 'alta', [0]))).toBe(false);
  });
});

describe('estado inicial y contador "Faltan N por revisar"', () => {
  const filas = [fila(0, 'TOMATE PERITA 10 KG'), fila(1, 'LECHUGA 6 UN'), fila(2, 'PAPA NEGRA 25 KG')];
  const e = iniciar([tomate, lechuga, papa], filas, [prop('t', 10, 'alta', [0]), prop('l', 6, 'media', [1]), prop('p', 25, 'alta', [2])]);

  it('solo el alta que coincide queda confirmado, con origen auto', () => {
    expect(e.decisiones['t']).toEqual({ item_id: 't', cantidad: 10, origen: 'auto', filas: [0] });
    expect(e.decisiones['l']).toBeNull();
    expect(e.decisiones['p']).toBeNull(); // 25 facturado contra 20 recibido
    expect(porRevisar(e)).toBe(2);
    expect(puedeContinuar(e)).toBe(false);
  });
  it('todo "no encontrado" (sin OCR) → todos por revisar', () => {
    const vacio = iniciar([tomate, lechuga], [], [prop('t', null, null), prop('l', null, null)]);
    expect(porRevisar(vacio)).toBe(2);
    expect(puedeContinuar(vacio)).toBe(false);
  });
  it('resolver cada uno habilita Continuar', () => {
    let x = decidir(e, 'l', confirmarPropuesta(e.propuestas[1])!);
    expect(porRevisar(x)).toBe(1);
    x = decidir(x, 'p', corregirCantidad(e.propuestas[2], 20));
    expect(porRevisar(x)).toBe(0);
    expect(puedeContinuar(x)).toBe(true);
    // volver a dejarlo por revisar
    expect(porRevisar(decidir(x, 'p', null))).toBe(1);
  });
  it('una entrega sin productos no se traba', () => {
    expect(puedeContinuar(iniciar([], [], []))).toBe(true);
  });
  it('textos', () => {
    expect(textoPorRevisar(1)).toBe('Falta 1 por revisar');
    expect(textoPorRevisar(3)).toBe('Faltan 3 por revisar');
  });
});

describe('las tres respuestas a mano', () => {
  const p = prop('t', 8, 'media', [3]);
  it('Confirmar toma la cantidad leída, marcada como manual', () => {
    expect(confirmarPropuesta(p)).toEqual({ item_id: 't', cantidad: 8, origen: 'manual', filas: [3] });
  });
  it('Confirmar no existe sin cantidad leída', () => {
    expect(confirmarPropuesta(prop('t', null, null))).toBeNull();
    expect(confirmarPropuesta(prop('t', null, 'media', [2]))).toBeNull();
  });
  it('Corregir cantidad conserva las filas', () => {
    expect(corregirCantidad(p, 9.5)).toEqual({ item_id: 't', cantidad: 9.5, origen: 'manual', filas: [3] });
  });
  it('No está en la factura = cantidad null, sin filas', () => {
    expect(noEstaEnLaFactura('t')).toEqual({ item_id: 't', cantidad: null, origen: 'manual', filas: [] });
  });
});

describe('cantidad facturada escrita a mano', () => {
  it('acepta coma o punto, y 0', () => {
    expect(validarCantidadFactura('2,5')).toEqual({ cantidad: 2.5, error: null });
    expect(validarCantidadFactura('0')).toEqual({ cantidad: 0, error: null });
  });
  it('vacía o inválida → error en criollo', () => {
    expect(validarCantidadFactura('  ').error).toBe('Poné cuánto dice la factura.');
    expect(validarCantidadFactura('dos').error).toBe('La cantidad no es válida. Usá solo números, por ejemplo 2,5.');
  });
});

describe('alias de un renglón elegido a mano', () => {
  it('es la misma clave que busca emparejar: palabras (con las de unidad), presentaciones y códigos', () => {
    expect(textoAlias('TOM. PERITA x 10 KG  1.200,00')).toBe('tom perita 10 kg'); // "x 10" es presentación
    expect(textoAlias('Lechuga  Criolla  6  UN')).toBe('lechuga criolla un');
    expect(textoAlias('PAP. NEG. CEPILLADA 15 KG 850,00')).toBe('pap neg cepillada kg');
    expect(textoAlias('1 4521 LAVANDINA 3 UN')).toBe('lavandina un');
    expect(textoAlias('PAPA X KG 850,00')).toBe('papa kg');
    expect(textoAlias('YERBA X 1 KG PLAYADITO 10')).toBe('yerba 1 kg playadito');
    expect(textoAlias('QUESO 1/2 HORMA CREMOSO 4 KG')).toBe('queso 1 2 horma cremoso kg');
    expect(textoAlias('ART 7790002 TOMATE 10 KG')).toBe('art 7790002 tomate kg');
  });
  it('una fila de puros números no da alias', () => {
    expect(textoAlias('10 1.200,00')).toBe('');
  });
});

describe('elegir un renglón para un producto', () => {
  const filas = [fila(0, 'TOMATE PERITA  10 KG'), fila(1, 'TOM PER  12 KG'), fila(2, 'LECHUGA  6 UN'), fila(3, 'ZANAHORIA 4 KG')];

  it('reemplaza la propuesta; con la misma cantidad que lo recibido queda confirmado (a mano)', () => {
    const e = iniciar([tomate, lechuga], filas, [prop('t', null, null), prop('l', 6, 'alta', [2])]);
    const r = asignarFila(e, 't', 0);
    expect(r.estado.propuestas[0]).toMatchObject({ item_id: 't', filas: [0], cantidad: 10 });
    expect(r.autoConfirmado).toBe(true);
    expect(r.estado.decisiones['t']).toEqual({ item_id: 't', cantidad: 10, origen: 'manual', filas: [0] });
  });

  it('con otra cantidad queda por revisar (nunca se confirma sola una diferencia)', () => {
    const e = iniciar([tomate, lechuga], filas, [prop('t', null, null), prop('l', 6, 'alta', [2])]);
    const r = asignarFila(e, 't', 1);
    expect(r.estado.propuestas[0]).toMatchObject({ filas: [1], cantidad: 12 });
    expect(r.autoConfirmado).toBe(false);
    expect(r.estado.decisiones['t']).toBeNull();
  });

  it('un renglón que era de otro producto se lo saca (y ese vuelve a revisarse)', () => {
    const e = iniciar([tomate, lechuga], filas, [prop('t', null, null), prop('l', 6, 'alta', [2])]);
    expect(e.decisiones['l']).not.toBeNull();
    const r = asignarFila(e, 't', 2);
    expect(r.estado.propuestas[1]).toEqual({ item_id: 'l', filas: [], cantidad: null, confianza: null });
    expect(r.estado.decisiones['l']).toBeNull();
  });

  it('si al otro le quedan filas, se recalcula su cantidad con esas (sin pasar de media)', () => {
    const conLechuga = iniciar([tomate, lechuga], filas, [prop('t', 22, 'media', [0, 1]), prop('l', null, null)]);
    const r = asignarFila(conLechuga, 'l', 1);
    expect(r.estado.propuestas[0]).toEqual({ item_id: 't', filas: [0], cantidad: 10, confianza: 'media' });
  });

  it('el renglón deja de figurar como extra o como ignorado', () => {
    let e = iniciar([tomate], filas, [prop('t', null, null)]);
    e = agregarExtra(e, { nombre: 'Tomate', unidad: 'kg', cantidad: 10, producto_id: null, fila: 0, origen: 'manual' });
    e = ignorarFila(e, 1);
    expect(asignarFila(e, 't', 0).estado.extras).toEqual([]);
    expect(asignarFila(e, 't', 1).estado.ignoradas).toEqual([]);
  });
});

describe('renglones de la factura sin asignar', () => {
  const filas = [fila(0, 'TOMATE PERITA 10 KG'), fila(1, 'ZANAHORIA 4 KG'), fila(2, 'TOTAL 12.500,00'), fila(3, 'GRACIAS POR SU COMPRA'), fila(4, 'ACELGA 3 KG')];
  const base = iniciar([tomate], filas, [prop('t', 10, 'alta', [0])]);

  it('las filas con números que no son de ningún producto', () => {
    expect(filasLibres(base).map((f) => f.indice)).toEqual([1, 2, 4]);
  });
  it('ignorar saca una; volver a considerarla la devuelve', () => {
    const e = ignorarFila(base, 2);
    expect(filasLibres(e).map((f) => f.indice)).toEqual([1, 4]);
    expect(filasLibres(volverAConsiderar(e, 2)).map((f) => f.indice)).toEqual([1, 2, 4]);
  });
  it('la que pasó a ser un extra tampoco figura', () => {
    const e = agregarExtra(base, { nombre: 'Zanahoria', unidad: 'kg', cantidad: 4, producto_id: null, fila: 1, origen: 'manual' });
    expect(filasLibres(e).map((f) => f.indice)).toEqual([2, 4]);
  });
});

describe('extras cargados a mano', () => {
  it('desde un renglón: nombre, cantidad y unidad de la fila', () => {
    expect(borradorDesdeFila(fila(4, 'ACELGA  3  KG  450,00'))).toEqual({ nombre: 'Acelga', unidad: 'kg', cantidad: '3', producto_id: null, fila: 4 });
  });
  it('desde un renglón sin unidad: la unidad queda sin elegir', () => {
    expect(borradorDesdeFila(fila(4, 'ACELGA 3 450,00')).unidad).toBeNull();
  });
  it('desde el catálogo: nombre y unidad del producto, la cantidad la pone el receptor', () => {
    expect(borradorDesdeProducto({ id: 'z', nombre: 'Zapallo', unidad: 'kg' })).toEqual({ nombre: 'Zapallo', unidad: 'kg', cantidad: '', producto_id: 'z', fila: null });
  });
  it('válido → Extra manual', () => {
    expect(validarExtra({ nombre: '  Acelga ', unidad: 'kg', cantidad: '3,5', producto_id: null, fila: 4 })).toEqual({
      errores: {},
      extra: { nombre: 'Acelga', unidad: 'kg', cantidad: 3.5, producto_id: null, fila: 4, origen: 'manual' },
    });
  });
  it('sin nombre, sin unidad o sin cantidad → errores', () => {
    const r = validarExtra({ nombre: ' ', unidad: null, cantidad: '', producto_id: null, fila: null });
    expect(r.extra).toBeNull();
    expect(r.errores).toEqual({
      nombre: 'Escribí qué producto es.',
      unidad: 'Elegí la unidad.',
      cantidad: 'Poné cuánto dice la factura.',
    });
  });
  it('cantidad 0 o inválida → error', () => {
    expect(validarExtra({ nombre: 'A', unidad: 'kg', cantidad: '0', producto_id: null, fila: null }).errores.cantidad).toBe('Tiene que ser más que 0.');
    expect(validarExtra({ nombre: 'A', unidad: 'kg', cantidad: 'x', producto_id: null, fila: null }).errores.cantidad).toBe(
      'La cantidad no es válida. Usá solo números, por ejemplo 2,5.'
    );
  });
  it('agregar, editar (reemplazar en su lugar) y borrar', () => {
    const a: Extra = { nombre: 'A', unidad: 'kg', cantidad: 1, producto_id: null, fila: null, origen: 'manual' };
    const b: Extra = { ...a, nombre: 'B' };
    let e = iniciar([], [], []);
    e = agregarExtra(e, a);
    e = agregarExtra(e, b);
    e = agregarExtra(e, { ...a, cantidad: 2 }, 0);
    expect(e.extras.map((x) => [x.nombre, x.cantidad])).toEqual([
      ['A', 2],
      ['B', 1],
    ]);
    expect(quitarExtra(e, 0).extras.map((x) => x.nombre)).toEqual(['B']);
  });
  it('al volver a leer la factura se conservan los extras que no salieron de un renglón', () => {
    const viejo: Extra = { nombre: 'A', unidad: 'kg', cantidad: 1, producto_id: null, fila: null, origen: 'manual' };
    const deFila: Extra = { ...viejo, nombre: 'B', fila: 3 };
    expect(iniciar([], [], [], [viejo, deFila]).extras).toEqual([viejo]);
  });
});

describe('comprobanteValido', () => {
  const planillaLys = 'FECHA DE ENTREGA 02/10/2026\nDESENGRASANTE RAPID X 5 Lts 2 $ 9.965,25 $ 19.930,50';
  it('un proveedor que llega con remito no necesita que el papel diga factura ni traiga QR', () => {
    expect(comprobanteValido(planillaLys, null, false, true)).toBe(true);
  });
  it('sin la marca, la misma planilla no parece una factura', () => {
    expect(comprobanteValido(planillaLys, null, false, false)).toBe(false);
  });
  it('sin la marca valen la palabra factura/remito, el QR, o que no se haya leído nada', () => {
    expect(comprobanteValido('PANADERÍA SOL Remito de entrega de productos', null, false, false)).toBe(true);
    expect(comprobanteValido('', null, true, false)).toBe(true);
  });
});

describe('advertencias antes de comparar', () => {
  it('ninguna con todo en orden (o CUIT desconocido)', () => {
    expect(advertencias(true, true, null)).toEqual([]);
    expect(advertencias(true, null, null)).toEqual([]);
  });
  it('no parece una factura, CUIT distinto y factura repetida', () => {
    expect(advertencias(false, false, '2026-10-15')).toEqual([
      { tipo: 'no_factura', titulo: 'No parece una factura', texto: 'No encontramos el QR de ARCA ni las palabras “factura”, “remito” o “comprobante”.' },
      { tipo: 'cuit', titulo: '¿Es la factura correcta?', texto: 'El CUIT de la factura no es el de este proveedor.' },
      { tipo: 'ya_usada', titulo: 'Esta factura ya se usó en la entrega del 15/10', texto: 'Si es otra copia de la misma factura, reescaneá la que corresponde.' },
    ]);
  });
});

describe('emparejado, comparación y lo que va a la cola', () => {
  const filas = [fila(0, 'TOMATE PERITA 10 KG'), fila(1, 'LECHUGA 6 UN')];
  const items = [tomate, lechuga];
  const listo = (() => {
    let e = iniciar(items, filas, [prop('t', 10, 'alta', [0]), prop('l', 6, 'media', [1])]);
    e = decidir(e, 'l', confirmarPropuesta(e.propuestas[1])!);
    return e;
  })();

  it('emparejadoDe arma los confirmados en el orden de la entrega', () => {
    expect(emparejadoDe(listo)).toEqual({
      confirmados: [
        { item_id: 't', cantidad: 10, origen: 'auto', filas: [0] },
        { item_id: 'l', cantidad: 6, origen: 'manual', filas: [1] },
      ],
      extras: [],
    });
  });
  it('emparejadoDe no deja pasar un producto sin resolver', () => {
    expect(() => emparejadoDe(decidir(listo, 'l', null))).toThrow();
  });

  it('todo coincide → sin diferencias, diferencias = 0', () => {
    const c = comparacionDe(listo, true, true);
    expect(c.hay_diferencias).toBe(false);
    expect(c.diferencias).toBe(0);
  });

  it('un extra cargado a mano → con diferencias', () => {
    const e = agregarExtra(listo, { nombre: 'Zanahoria', unidad: 'kg', cantidad: 4, producto_id: null, fila: null, origen: 'manual' });
    const c = comparacionDe(e, true, true);
    expect(c.hay_diferencias).toBe(true);
    expect(c.diferencias).toBe(1);
    expect(c.extras).toHaveLength(1);
  });

  it('CUIT distinto suma una diferencia', () => {
    expect(comparacionDe(listo, false, true).diferencias).toBe(1);
  });

  it('cambiosCierre: factura leída (con la comparación que se vio) y después el cierre', () => {
    const comparacion = comparacionDe(listo, true, true);
    const cambios = cambiosCierre({
      ids: { factura: 'f1', cierre: 'c1' },
      entregaId: 'e1',
      paginas: ['cola/a.jpg', 'cola/b.jpg'],
      qr: null,
      texto: 'TOMATE PERITA 10 KG\nLECHUGA 6 UN',
      emparejado: emparejadoDe(listo),
      comparacion,
      comentario: '  todo bien  ',
      ahora: '2026-10-22T15:00:00.000Z',
    });
    expect(cambios).toEqual([
      {
        id: 'f1',
        tipo: 'factura',
        entrega_id: 'e1',
        paginas_locales: ['cola/a.jpg', 'cola/b.jpg'],
        estado: 'leida',
        qr: null,
        texto_ocr: 'TOMATE PERITA 10 KG\nLECHUGA 6 UN',
        emparejado: emparejadoDe(listo),
        comparacion,
      },
      { id: 'c1', tipo: 'cerrar', entrega_id: 'e1', comentario: 'todo bien', cerrado_en: '2026-10-22T15:00:00.000Z' },
    ]);
    expect((cambios[0] as { comparacion: { diferencias: number } }).comparacion.diferencias).toBe(0);
  });

  it('comentario vacío → null', () => {
    const cambios = cambiosCierre({
      ids: { factura: 'f1', cierre: 'c1' },
      entregaId: 'e1',
      paginas: [],
      qr: null,
      texto: '',
      emparejado: emparejadoDe(listo),
      comparacion: comparacionDe(listo, null, true),
      comentario: '   ',
      ahora: 'x',
    });
    expect(cambios[1]).toMatchObject({ tipo: 'cerrar', comentario: null });
  });

  it('cerrar sin lectura: factura sin_lectura sin emparejado ni comparación, y el cierre', () => {
    const cambios = cambiosSinLectura({
      ids: { factura: 'f1', cierre: 'c1' },
      entregaId: 'e1',
      paginas: ['cola/a.jpg'],
      qr: null,
      texto: '',
      comentario: 'no se leía nada',
      ahora: '2026-10-22T15:00:00.000Z',
    });
    expect(cambios).toEqual([
      { id: 'f1', tipo: 'factura', entrega_id: 'e1', paginas_locales: ['cola/a.jpg'], estado: 'sin_lectura', qr: null, texto_ocr: '', emparejado: null, comparacion: null },
      { id: 'c1', tipo: 'cerrar', entrega_id: 'e1', comentario: 'no se leía nada', cerrado_en: '2026-10-22T15:00:00.000Z' },
    ]);
  });
});

describe('alias al cerrar', () => {
  const filas = [fila(0, 'TOMATE PERITA  10 KG'), fila(1, 'TOM PER  10 KG'), fila(2, 'LECHUGA  6 UN'), fila(3, 'LECHUGA CRIOLLA 6 UN')];
  const base = () => iniciar([tomate, lechuga], filas, [prop('t', null, null), prop('l', null, null)]);
  const confirmar = (e: ReturnType<typeof base>, id: string) => decidir(e, id, confirmarPropuesta(e.propuestas.find((p) => p.item_id === id)!));

  it('elegir un renglón no guarda nada todavía: queda anotado para el cierre', () => {
    const r = asignarFila(base(), 't', 0);
    expect(r.estado.elecciones).toEqual([{ item_id: 't', producto_id: 'p-t', texto: textoAlias('TOMATE PERITA  10 KG') }]);
  });

  it('al cerrar salen los de las asignaciones finales', () => {
    const e = asignarFila(base(), 't', 0).estado;
    expect(aliasAlCerrar(e)).toEqual([{ producto_id: 'p-t', texto: textoAlias('TOMATE PERITA  10 KG') }]);
  });

  it('la última elección gana y queda uno solo por producto', () => {
    let e = asignarFila(base(), 't', 0).estado;
    e = asignarFila(e, 't', 1).estado;
    e = confirmar(e, 't');
    expect(aliasAlCerrar(e)).toEqual([{ producto_id: 'p-t', texto: textoAlias('TOM PER  10 KG') }]);
  });

  it('un renglón que después pasó a otro producto no deja alias para el primero', () => {
    let e = asignarFila(base(), 't', 2).estado; // por error: la lechuga para el tomate
    e = asignarFila(e, 'l', 2).estado; // se corrige
    expect(aliasAlCerrar(e)).toEqual([{ producto_id: 'p-l', texto: textoAlias('LECHUGA  6 UN') }]);
  });

  it('"No está en la factura" después de elegir: sin alias', () => {
    let e = asignarFila(base(), 't', 1).estado;
    e = decidir(e, 't', noEstaEnLaFactura('t'));
    expect(aliasAlCerrar(e)).toEqual([]);
  });

  it('el mismo texto elegido para dos productos: gana la última elección', () => {
    const dosFilasIguales = [fila(0, 'VERDURA 10'), fila(1, 'VERDURA 6')];
    let e = iniciar([tomate, lechuga], dosFilasIguales, [prop('t', null, null), prop('l', null, null)]);
    e = asignarFila(e, 't', 0).estado;
    e = asignarFila(e, 'l', 1).estado;
    expect(aliasAlCerrar(e)).toEqual([{ producto_id: 'p-l', texto: textoAlias('VERDURA 6') }]);
  });

  it('al reescanear se conservan las elecciones y valen si la nueva lectura asigna una fila con ese texto', () => {
    const e1 = asignarFila(base(), 't', 1).estado;
    const nuevas = [fila(0, 'LECHUGA  6 UN'), fila(1, 'TOM PER  10 KG')];
    let e2 = iniciar([tomate, lechuga], nuevas, [prop('t', 10, 'alta', [1]), prop('l', null, null)], [], e1.elecciones);
    expect(aliasAlCerrar(e2)).toEqual([{ producto_id: 'p-t', texto: textoAlias('TOM PER  10 KG') }]);
    e2 = decidir(e2, 't', noEstaEnLaFactura('t'));
    expect(aliasAlCerrar(e2)).toEqual([]);
  });
});
