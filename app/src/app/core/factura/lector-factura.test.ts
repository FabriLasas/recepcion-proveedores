import { describe, expect, it, vi } from 'vitest';
import {
  LectorMlKit,
  type LineaPlugin,
  type MotorLectura,
  lineasDePagina,
  primerQrDe,
  propuestasVacias,
  textoDeFilas,
} from './lector-factura';
import type { Alias, ItemEntrega } from './tipos';

// QR de ARCA válido: URL con `p` = base64 del JSON.
function qrArca(datos: Record<string, unknown>): string {
  return `https://www.afip.gob.ar/fe/qr/?p=${btoa(JSON.stringify(datos))}`;
}
const DATOS_QR = { ver: 1, fecha: '2026-10-21', cuit: 30712345678, ptoVta: 3, tipoCmp: 1, nroCmp: 1234, importe: 15000 };

function lp(texto: string, x: number, y: number, ancho = 80, alto = 20): LineaPlugin {
  return { texto, x, y, ancho, alto };
}

function item(id: string, nombre: string, cantidad: number, unidad: ItemEntrega['unidad'] = 'kg'): ItemEntrega {
  return { id, producto_id: `p-${id}`, nombre, unidad, cantidad_pedida: cantidad, estado: 'pendiente', cantidad_recibida: null };
}

/** Motor falso: cada página es una clave con sus QR y sus líneas; registra lo que se pidió. */
function motorFalso(paginas: Record<string, { qrs?: string[] | Error; lineas?: LineaPlugin[] | Error }>) {
  const pedidosQr: string[] = [];
  const pedidosOcr: string[] = [];
  const motor: MotorLectura = {
    async qrs(ruta) {
      pedidosQr.push(ruta);
      const r = paginas[ruta]?.qrs ?? [];
      if (r instanceof Error) throw r;
      return r;
    },
    async lineas(ruta) {
      pedidosOcr.push(ruta);
      const r = paginas[ruta]?.lineas ?? [];
      if (r instanceof Error) throw r;
      return r;
    },
  };
  return { motor, pedidosQr, pedidosOcr };
}

describe('lineasDePagina', () => {
  it('pasa cada línea del plugin a Linea con su rectángulo y su página', () => {
    expect(lineasDePagina([lp('TOMATE PERITA', 10, 100, 120, 18)], 2)).toEqual([
      { texto: 'TOMATE PERITA', rect: { x: 10, y: 100, ancho: 120, alto: 18 }, pagina: 2 },
    ]);
  });

  it('descarta líneas vacías o con rectángulo inválido', () => {
    const r = lineasDePagina(
      [lp('   ', 0, 0), lp('OK', 1, 2), { texto: 'NaN', x: Number.NaN, y: 0, ancho: 1, alto: 1 }, lp('sin alto', 0, 0, 10, 0)],
      1,
    );
    expect(r.map((l) => l.texto)).toEqual(['OK']);
  });

  it('tolera una respuesta sin lista de líneas', () => {
    expect(lineasDePagina(undefined as unknown as LineaPlugin[], 1)).toEqual([]);
  });
});

describe('primerQrDe', () => {
  it('toma el primer contenido que es un QR de ARCA válido', () => {
    const qr = primerQrDe(['https://otra.cosa/?x=1', 'texto suelto', qrArca(DATOS_QR), qrArca({ ...DATOS_QR, nroCmp: 9 })]);
    expect(qr?.nroCmp).toBe(1234);
    expect(qr?.cuit).toBe('30712345678');
  });

  it('sin ningún QR válido devuelve null', () => {
    expect(primerQrDe([])).toBeNull();
    expect(primerQrDe(['https://www.afip.gob.ar/fe/qr/?p=basura'])).toBeNull();
  });
});

describe('textoDeFilas', () => {
  it('une las filas con salto de línea', () => {
    expect(
      textoDeFilas([
        { texto: 'FACTURA A', pagina: 1, indice: 0 },
        { texto: 'TOMATE  10,00', pagina: 1, indice: 1 },
      ]),
    ).toBe('FACTURA A\nTOMATE  10,00');
  });
});

describe('propuestasVacias', () => {
  it('cada renglón queda como no encontrado', () => {
    expect(propuestasVacias([item('a', 'Tomate', 10), item('b', 'Lechuga', 5)])).toEqual([
      { item_id: 'a', filas: [], cantidad: null, confianza: null },
      { item_id: 'b', filas: [], cantidad: null, confianza: null },
    ]);
  });
});

describe('LectorMlKit', () => {
  const items = [item('t', 'Tomate perita', 10), item('l', 'Lechuga', 5, 'unidad')];

  it('sin motor (preview web) devuelve todo vacío y cada renglón no encontrado', async () => {
    const r = await new LectorMlKit(null).leer(['cola/a.jpg'], items, []);
    expect(r).toEqual({ qr: null, texto: '', filas: [], propuestas: propuestasVacias(items) });
  });

  it('lee QR y texto de cada página, arma filas por página y propone', async () => {
    const { motor } = motorFalso({
      p1: {
        qrs: [qrArca(DATOS_QR)],
        lineas: [lp('FACTURA A', 10, 10), lp('10,00', 300, 100), lp('TOMATE PERITA', 10, 100), lp('KG', 200, 100)],
      },
      p2: { lineas: [lp('LECHUGA', 10, 50), lp('5', 300, 50)] },
    });
    const r = await new LectorMlKit(motor).leer(['p1', 'p2'], items, []);

    expect(r.qr?.nroCmp).toBe(1234);
    expect(r.filas).toEqual([
      { texto: 'FACTURA A', pagina: 1, indice: 0 },
      { texto: 'TOMATE PERITA  KG  10,00', pagina: 1, indice: 1 },
      { texto: 'LECHUGA  5', pagina: 2, indice: 2 },
    ]);
    expect(r.texto).toBe('FACTURA A\nTOMATE PERITA  KG  10,00\nLECHUGA  5');
    const tomate = r.propuestas.find((p) => p.item_id === 't');
    expect(tomate).toMatchObject({ filas: [1], cantidad: 10 });
    const lechuga = r.propuestas.find((p) => p.item_id === 'l');
    expect(lechuga).toMatchObject({ filas: [2], cantidad: 5 });
  });

  it('usa los alias del proveedor', async () => {
    const { motor } = motorFalso({ p1: { lineas: [lp('XJ ROJO GRANDE', 10, 100), lp('10', 300, 100)] } });
    const alias: Alias[] = [{ producto_id: 'p-t', texto: 'xj rojo grande' }];
    const r = await new LectorMlKit(motor).leer(['p1'], items, alias);
    expect(r.propuestas.find((p) => p.item_id === 't')).toMatchObject({ filas: [0], cantidad: 10, confianza: 'alta' });
  });

  it('XJ-44 reconoce su fila (a lo sumo media: el 44 es un número suelto de la clave) y no la de XJ-45', async () => {
    const alias: Alias[] = [{ producto_id: 'p-t', texto: 'xj 44 rojo' }];
    const propio = motorFalso({ p1: { lineas: [lp('XJ-44 ROJO', 10, 100), lp('10', 300, 100)] } }).motor;
    const r = await new LectorMlKit(propio).leer(['p1'], items, alias);
    expect(r.propuestas.find((p) => p.item_id === 't')).toMatchObject({ filas: [0], cantidad: 10, confianza: 'media' });
    const otro = motorFalso({ p1: { lineas: [lp('XJ-45 ROJO', 10, 100), lp('10', 300, 100)] } }).motor;
    const r2 = await new LectorMlKit(otro).leer(['p1'], items, alias);
    expect(r2.propuestas.find((p) => p.item_id === 't')?.confianza).not.toBe('alta');
  });

  it('el QR es el primero válido entre las páginas: no se buscan más QR después de encontrarlo', async () => {
    const { motor, pedidosQr, pedidosOcr } = motorFalso({
      p1: { qrs: ['https://no.es/arca'] },
      p2: { qrs: [qrArca({ ...DATOS_QR, nroCmp: 77 })] },
      p3: { qrs: [qrArca({ ...DATOS_QR, nroCmp: 88 })] },
    });
    const r = await new LectorMlKit(motor).leer(['p1', 'p2', 'p3'], items, []);
    expect(r.qr?.nroCmp).toBe(77);
    expect(pedidosQr).toEqual(['p1', 'p2']);
    expect(pedidosOcr).toEqual(['p1', 'p2', 'p3']);
  });

  it('si leer el QR falla en una página, se sigue sin él (y queda un aviso en el log)', async () => {
    const { motor } = motorFalso({
      p1: { qrs: new Error('load_image_failed'), lineas: [lp('FACTURA', 10, 10)] },
      p2: { qrs: [qrArca(DATOS_QR)] },
    });
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const r = await new LectorMlKit(motor).leer(['p1', 'p2'], items, []);
      expect(r.qr?.nroCmp).toBe(1234);
      expect(r.texto).toBe('FACTURA');
      expect(aviso).toHaveBeenCalledTimes(1);
      expect(String(aviso.mock.calls[0][0])).toContain('página 1');
    } finally {
      aviso.mockRestore();
    }
  });

  it('si el OCR falla, la lectura falla con ocr_fallo (la pantalla ofrece seguir sin lectura)', async () => {
    const { motor } = motorFalso({ p1: { lineas: new Error('ocr_fallo') } });
    await expect(new LectorMlKit(motor).leer(['p1'], items, [])).rejects.toMatchObject({ detalle: expect.stringContaining('ocr_fallo') });
  });

  it('sin páginas no llama al motor y devuelve todo no encontrado', async () => {
    const { motor, pedidosQr, pedidosOcr } = motorFalso({});
    const r = await new LectorMlKit(motor).leer([], items, []);
    expect(r).toEqual({ qr: null, texto: '', filas: [], propuestas: propuestasVacias(items) });
    expect(pedidosQr).toEqual([]);
    expect(pedidosOcr).toEqual([]);
  });
});
