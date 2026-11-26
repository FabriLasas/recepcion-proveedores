import { describe, it, expect } from 'vitest';
import { numerosEn, parsearNumeroAr } from './numeros';

describe('parsearNumeroAr', () => {
  it('miles con punto y decimales con coma', () => {
    expect(parsearNumeroAr('1.234,50')).toEqual({ valor: 1234.5, ambiguo: false });
  });

  it('coma decimal', () => {
    expect(parsearNumeroAr('2,5')).toEqual({ valor: 2.5, ambiguo: false });
  });

  it('entero', () => {
    expect(parsearNumeroAr('10')).toEqual({ valor: 10, ambiguo: false });
  });

  it('punto con 2 decimales es decimal', () => {
    expect(parsearNumeroAr('10.00')).toEqual({ valor: 10, ambiguo: false });
    expect(parsearNumeroAr('2.5')).toEqual({ valor: 2.5, ambiguo: false });
  });

  it('punto con 3 decimales es mil pero ambiguo', () => {
    expect(parsearNumeroAr('1.500')).toEqual({ valor: 1500, ambiguo: true });
  });

  it('varios puntos de miles no son ambiguos', () => {
    expect(parsearNumeroAr('1.234.567')).toEqual({ valor: 1234567, ambiguo: false });
  });

  it('cero inicial con decimales no es mil', () => {
    expect(parsearNumeroAr('0.250')).toEqual({ valor: 0.25, ambiguo: false });
  });

  it('lo que no es número da null', () => {
    expect(parsearNumeroAr('')).toBeNull();
    expect(parsearNumeroAr('abc')).toBeNull();
    expect(parsearNumeroAr('20.10.2026')).toBeNull();
  });
});

describe('numerosEn', () => {
  it('encuentra números con posición', () => {
    const r = numerosEn('Lomo 2,5 kg $1.234,50');
    expect(r.map((n) => n.valor)).toEqual([2.5, 1234.5]);
    expect(r[0]).toMatchObject({ inicio: 5, fin: 8, ambiguo: false, pareceCodigo: false });
    expect(r[1]).toMatchObject({ inicio: 13, fin: 21 });
  });

  it('marca ambiguos', () => {
    expect(numerosEn('Pan 1.500')[0]).toMatchObject({ valor: 1500, ambiguo: true });
  });

  it('cero inicial con más dígitos parece código', () => {
    expect(numerosEn('0012345')[0].pareceCodigo).toBe(true);
  });

  it('7 o más dígitos sin separadores parece código', () => {
    expect(numerosEn('7791234567890')[0].pareceCodigo).toBe(true);
  });

  it('cantidades normales no parecen código', () => {
    expect(numerosEn('10')[0].pareceCodigo).toBe(false);
    expect(numerosEn('0,5')[0].pareceCodigo).toBe(false);
    expect(numerosEn('1.234.567')[0].pareceCodigo).toBe(false);
  });

  it('sin números devuelve vacío', () => {
    expect(numerosEn('solo texto')).toEqual([]);
  });
});
