import { describe, expect, it } from 'vitest';
import { URL_APK, compararVersiones, evaluarVersion, parsearVersion } from './version.logica';

describe('versiones (semver)', () => {
  it('parsea mayor.menor.parche', () => {
    expect(parsearVersion('1.2.3')).toEqual([1, 2, 3]);
    expect(parsearVersion(' 10.0.25 ')).toEqual([10, 0, 25]);
  });
  it('lo que no tiene esa forma es null', () => {
    for (const v of ['1.2', '1.2.3.4', 'v1.2.3', '1.2.x', '', null, undefined, 3]) expect(parsearVersion(v)).toBeNull();
  });
  it('compara número por número, no como texto', () => {
    expect(compararVersiones('1.0.0', '1.0.1')).toBe(-1);
    expect(compararVersiones('1.9.0', '1.10.0')).toBe(-1);
    expect(compararVersiones('2.0.0', '1.99.99')).toBe(1);
    expect(compararVersiones('1.2.3', '1.2.3')).toBe(0);
    expect(compararVersiones('1.2.10', '1.2.9')).toBe(1);
  });
  it('si alguna no se entiende, se tratan como iguales (no se avisa)', () => {
    expect(compararVersiones('1.0.0', 'rara')).toBe(0);
    expect(compararVersiones(undefined, '1.0.0')).toBe(0);
  });
});

describe('aviso de versión nueva', () => {
  it('el link es el fijo del bucket público apk', () => {
    expect(URL_APK).toMatch(/\/storage\/v1\/object\/public\/apk\/RecepcionProveedores\.apk$/);
  });
  it('misma versión o más vieja publicada: nada', () => {
    expect(evaluarVersion('1.0.0', { ultima_version: '1.0.0', obligatoria: false, notas: null })).toBeNull();
    expect(evaluarVersion('1.2.0', { ultima_version: '1.1.9', obligatoria: true, notas: null })).toBeNull();
  });
  it('publicada más nueva: avisa con el link fijo', () => {
    expect(evaluarVersion('1.0.0', { ultima_version: '1.1.0', obligatoria: false, notas: 'Mejor lector de facturas ' })).toEqual({
      version: '1.1.0',
      obligatoria: false,
      notas: 'Mejor lector de facturas',
      url: URL_APK,
    });
  });
  it('obligatoria solo cuenta si hay versión más nueva', () => {
    expect(evaluarVersion('1.0.0', { ultima_version: '2.0.0', obligatoria: true, notas: null })?.obligatoria).toBe(true);
    expect(evaluarVersion('2.0.0', { ultima_version: '2.0.0', obligatoria: true, notas: null })).toBeNull();
  });
  it('sin fila o con versión rota: nada', () => {
    expect(evaluarVersion('1.0.0', null)).toBeNull();
    expect(evaluarVersion('1.0.0', undefined)).toBeNull();
    expect(evaluarVersion('1.0.0', { ultima_version: 'abc', obligatoria: true, notas: null })).toBeNull();
  });
});
