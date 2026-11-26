import { describe, it, expect } from 'vitest';
import { leerQrArca } from './qr-arca';

const json = {
  ver: 1,
  fecha: '2026-10-20',
  cuit: 30712345678,
  ptoVta: 3,
  tipoCmp: 6,
  nroCmp: 1234,
  importe: 15200.5,
  moneda: 'PES',
  ctz: 1,
  tipoDocRec: 80,
  nroDocRec: 20123456789,
  tipoCodAut: 'E',
  codAut: 70417054367476,
};

const esperado = {
  cuit: '30712345678',
  ptoVta: 3,
  tipoCmp: 6,
  nroCmp: 1234,
  fecha: '2026-10-20',
  importe: 15200.5,
};

const base64 = (o: unknown) => btoa(JSON.stringify(o));
const base64url = (o: unknown) =>
  base64(o).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

describe('leerQrArca', () => {
  it('lee una URL con base64 estándar', () => {
    expect(leerQrArca(`https://www.afip.gob.ar/fe/qr/?p=${base64(json)}`)).toEqual(esperado);
  });

  it('lee base64url sin padding', () => {
    expect(leerQrArca(`https://www.afip.gob.ar/fe/qr/?p=${base64url(json)}`)).toEqual(esperado);
  });

  it('acepta otro dominio', () => {
    expect(leerQrArca(`https://serviciosweb.arca.gob.ar/fe/qr/?p=${base64url(json)}`)).toEqual(
      esperado,
    );
  });

  it('acepta base64 con "+" o "/" sin codificar en la URL', () => {
    const o = { ...json, extra: '???>>>' };
    const b64 = base64(o);
    expect(b64).toMatch(/[+/]/);
    expect(leerQrArca(`https://www.afip.gob.ar/fe/qr/?p=${b64}`)).toEqual(esperado);
  });

  it('URL sin parámetro p da null', () => {
    expect(leerQrArca('https://www.afip.gob.ar/fe/qr/?x=1')).toBeNull();
  });

  it('p con JSON roto da null', () => {
    const roto = btoa('{"cuit": 3071');
    expect(leerQrArca(`https://www.afip.gob.ar/fe/qr/?p=${roto}`)).toBeNull();
  });

  it('p que no es base64 da null', () => {
    expect(leerQrArca('https://www.afip.gob.ar/fe/qr/?p=%%%')).toBeNull();
  });

  it('texto que no es URL da null', () => {
    expect(leerQrArca('hola mundo')).toBeNull();
    expect(leerQrArca('')).toBeNull();
  });

  it('JSON sin campos obligatorios da null', () => {
    const { importe: _importe, ...sinImporte } = json;
    expect(leerQrArca(`https://www.afip.gob.ar/fe/qr/?p=${base64(sinImporte)}`)).toBeNull();
  });

  it('CUIT que no tiene 11 dígitos da null', () => {
    expect(
      leerQrArca(`https://www.afip.gob.ar/fe/qr/?p=${base64({ ...json, cuit: 123 })}`),
    ).toBeNull();
  });
});
