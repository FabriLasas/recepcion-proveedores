import { describe, expect, it } from 'vitest';
import { SIN_ZOOM, dobleToque, limitar, mover, nombreArchivo, zoomEn } from './zoom.logica';

// Visor de 400x800 con una factura vertical que, sin zoom, ocupa 400x600.
const visor = { ancho: 400, alto: 800 };
const imagen = { ancho: 400, alto: 600 };

describe('zoom del visor', () => {
  it('sin zoom no se mueve: queda centrada', () => {
    expect(mover(SIN_ZOOM, 50, -30, imagen, visor)).toEqual({ escala: 1, x: 0, y: 0 });
  });

  it('acercar hacia un punto deja ese punto quieto', () => {
    // Punto a 100 px a la derecha y 100 arriba del centro.
    const foco = { x: 100, y: -100 };
    const v = zoomEn(SIN_ZOOM, 2, foco, imagen, visor);
    expect(v.escala).toBe(2);
    // Lo que estaba en (100,-100) de la imagen (sin zoom) ahora está en x + 100*2 → sigue en 100.
    expect(v.x + 100 * 2).toBe(100);
    expect(v.y + -100 * 2).toBe(-100);
  });

  it('no se pasa de los bordes al moverse', () => {
    const v = zoomEn(SIN_ZOOM, 2, { x: 0, y: 0 }, imagen, visor); // 800x1200 en un visor de 400x800
    expect(mover(v, 10_000, 10_000, imagen, visor)).toEqual({ escala: 2, x: 200, y: 200 });
    expect(mover(v, -10_000, -10_000, imagen, visor)).toEqual({ escala: 2, x: -200, y: -200 });
  });

  it('la escala va de 1 a 6', () => {
    expect(zoomEn(SIN_ZOOM, 50, { x: 0, y: 0 }, imagen, visor).escala).toBe(6);
    expect(zoomEn({ escala: 3, x: 100, y: 100 }, 0.2, { x: 0, y: 0 }, imagen, visor)).toEqual(SIN_ZOOM);
  });

  it('doble toque: acerca hacia el punto, y con zoom vuelve a la imagen entera', () => {
    const v = dobleToque(SIN_ZOOM, { x: 40, y: 0 }, imagen, visor);
    expect(v.escala).toBe(2.5);
    expect(v.x).toBe(40 - 40 * 2.5);
    expect(dobleToque(v, { x: 0, y: 0 }, imagen, visor)).toEqual(SIN_ZOOM);
  });

  it('limitar centra el eje donde la imagen es más chica que el visor', () => {
    expect(limitar({ escala: 1.2, x: 30, y: 300 }, imagen, visor)).toEqual({ escala: 1.2, x: 30, y: 0 });
  });
});

describe('nombre del archivo descargado', () => {
  it('extensión según el tipo y sin caracteres raros', () => {
    expect(nombreArchivo('Distribuidora Norte 2026-11-07 factura 1', 'image/jpeg')).toBe('Distribuidora Norte 2026-11-07 factura 1.jpg');
    expect(nombreArchivo('Lácteos/Sur: foto', 'image/png')).toBe('Lácteos Sur foto.png');
    expect(nombreArchivo('  ', 'image/webp')).toBe('imagen.webp');
  });
});
