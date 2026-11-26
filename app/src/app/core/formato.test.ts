import { describe, expect, it } from 'vitest';
import {
  cantidadConUnidad,
  formatearCantidad,
  formatearFechaCorta,
  formatearFechaHora,
  formatearHora,
  formatearImporte,
  nombreUnidad,
} from './formato';

describe('formato', () => {
  it('cantidades con coma decimal, punto de miles y sin ceros de más', () => {
    expect(formatearCantidad(10)).toBe('10');
    expect(formatearCantidad(2.5)).toBe('2,5');
    expect(formatearCantidad(1200)).toBe('1.200');
    expect(formatearCantidad(0.125)).toBe('0,125');
    expect(formatearCantidad(1234567.5)).toBe('1.234.567,5');
    expect(formatearCantidad(0)).toBe('0');
    expect(formatearCantidad(Number.NaN)).toBe('—');
  });
  it('importes siempre con 2 decimales', () => {
    expect(formatearImporte(1234.5)).toBe('1.234,50');
    expect(formatearImporte(0)).toBe('0,00');
    expect(formatearImporte(-15.2)).toBe('-15,20');
  });
  it('unidades en singular y plural', () => {
    expect(nombreUnidad('kg', 3)).toBe('kg');
    expect(nombreUnidad('caja', 1)).toBe('caja');
    expect(nombreUnidad('caja', 2)).toBe('cajas');
    expect(nombreUnidad('unidad', 0)).toBe('unidades');
    expect(cantidadConUnidad(2.5, 'litro')).toBe('2,5 litros');
    expect(cantidadConUnidad(1, 'docena')).toBe('1 docena');
  });
  it('fechas', () => {
    expect(formatearFechaCorta('2026-10-22')).toBe('22/10/2026');
    expect(formatearFechaCorta('rara')).toBe('rara');
    const t = new Date(2026, 9, 22, 14, 5).toISOString();
    expect(formatearFechaHora(t)).toBe('22/10 14:05');
    expect(formatearHora(t)).toBe('14:05');
    expect(formatearFechaHora('basura')).toBe('');
  });
});
