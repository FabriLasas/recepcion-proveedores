import { describe, expect, it } from 'vitest';
import { TIRO_MAXIMO, TIRO_UMBRAL, alcanzoUmbral, distanciaTiro, valorAnimado } from './gestos.logica';

describe('tirar para actualizar', () => {
  it('no se mueve sin arrastre ni hacia arriba', () => {
    expect(distanciaTiro(0)).toBe(0);
    expect(distanciaTiro(-30)).toBe(0);
  });
  it('crece sin pasar el máximo y con resistencia (cada px rinde menos)', () => {
    const a = distanciaTiro(50);
    const b = distanciaTiro(100);
    const c = distanciaTiro(1000);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(b - a).toBeLessThan(a);
    expect(c).toBeLessThanOrEqual(TIRO_MAXIMO);
  });
  it('el umbral se alcanza con un arrastre razonable, no con un roce', () => {
    expect(alcanzoUmbral(distanciaTiro(20))).toBe(false);
    expect(alcanzoUmbral(distanciaTiro(200))).toBe(true);
    expect(TIRO_UMBRAL).toBeLessThan(TIRO_MAXIMO);
  });
});

describe('contador animado', () => {
  it('arranca en el valor de partida, termina en el de llegada y es entero', () => {
    expect(valorAnimado(0, 8, 0)).toBe(0);
    expect(valorAnimado(0, 8, 1)).toBe(8);
    expect(Number.isInteger(valorAnimado(0, 8, 0.37))).toBe(true);
  });
  it('sube y baja, y no se pasa de los extremos', () => {
    expect(valorAnimado(8, 3, 1)).toBe(3);
    expect(valorAnimado(0, 8, 5)).toBe(8);
    expect(valorAnimado(0, 8, -1)).toBe(0);
    const mitad = valorAnimado(0, 10, 0.5);
    expect(mitad).toBeGreaterThan(5); // sale rápido, frena al final
  });
});
