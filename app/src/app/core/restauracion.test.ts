import { describe, expect, it } from 'vitest';
import { UsuarioSesion } from './modelos';
import { ErrorSinRed, ErrorTiempoAgotado, arrancarSinRed, decidirSinSesion, esErrorDeRed, hayRefreshToken } from './restauracion';

const perfil: UsuarioSesion = { id: 'u1', nombre: 'Receptor', rol: 'receptor' };
const errorDeRed = { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 };

describe('decidirSinSesion (qué pasa con el perfil guardado al abrir la app)', () => {
  it('error de red + perfil guardado → se conserva (receptor abriendo sin señal con el token vencido)', () => {
    expect(decidirSinSesion({ error: errorDeRed, refreshTokenGuardado: false, perfilGuardado: perfil })).toEqual({
      usuario: perfil,
      limpiar: false,
    });
  });

  it('sesión null sin error pero con refresh token guardado → se conserva', () => {
    expect(decidirSinSesion({ error: null, refreshTokenGuardado: true, perfilGuardado: perfil })).toEqual({
      usuario: perfil,
      limpiar: false,
    });
  });

  it('sesión realmente inexistente (sin error, sin refresh token) → se limpia', () => {
    expect(decidirSinSesion({ error: null, refreshTokenGuardado: false, perfilGuardado: perfil })).toEqual({
      usuario: null,
      limpiar: true,
    });
  });

  it('error que no es de red (token revocado) y sin refresh token → se limpia', () => {
    const revocado = { code: 'refresh_token_not_found', message: 'Invalid Refresh Token: Refresh Token Not Found', status: 400 };
    expect(decidirSinSesion({ error: revocado, refreshTokenGuardado: false, perfilGuardado: perfil }).limpiar).toBe(true);
  });

  it('excepción sin sesión → se limpia', () => {
    expect(decidirSinSesion({ error: new Error('boom'), refreshTokenGuardado: false, perfilGuardado: perfil })).toEqual({
      usuario: null,
      limpiar: true,
    });
  });

  it('excepción pero con refresh token guardado → se conserva', () => {
    expect(decidirSinSesion({ error: new Error('boom'), refreshTokenGuardado: true, perfilGuardado: perfil }).usuario).toEqual(perfil);
  });

  it('límite de tiempo → se trata como falta de señal y se conserva', () => {
    expect(decidirSinSesion({ error: new ErrorTiempoAgotado(), refreshTokenGuardado: false, perfilGuardado: perfil })).toEqual({
      usuario: perfil,
      limpiar: false,
    });
  });

  it('arranque sin red → mismas reglas que la falta de señal: se conserva el perfil, nunca se limpia', () => {
    expect(decidirSinSesion({ error: new ErrorSinRed(), refreshTokenGuardado: false, perfilGuardado: perfil })).toEqual({
      usuario: perfil,
      limpiar: false,
    });
    expect(decidirSinSesion({ error: new ErrorSinRed(), refreshTokenGuardado: true, perfilGuardado: null })).toEqual({
      usuario: null,
      limpiar: false,
    });
  });

  it('conservar sin perfil guardado → no hay usuario, pero tampoco hay nada que limpiar', () => {
    expect(decidirSinSesion({ error: errorDeRed, refreshTokenGuardado: true, perfilGuardado: null })).toEqual({
      usuario: null,
      limpiar: false,
    });
  });
});

describe('arrancarSinRed (no esperar 6 s sin señal)', () => {
  it('solo si la red dice que no hay conexión', () => {
    expect(arrancarSinRed({ connected: false })).toBe(true);
    expect(arrancarSinRed({ connected: true })).toBe(false);
    expect(arrancarSinRed(null)).toBe(false);
    expect(arrancarSinRed(undefined)).toBe(false);
  });
});

describe('esErrorDeRed', () => {
  it('reconoce los errores de red y el límite de tiempo, no los demás', () => {
    expect(esErrorDeRed(errorDeRed)).toBe(true);
    expect(esErrorDeRed(new TypeError('Failed to fetch'))).toBe(true);
    expect(esErrorDeRed(new ErrorTiempoAgotado())).toBe(true);
    expect(esErrorDeRed(new ErrorSinRed())).toBe(true);
    expect(esErrorDeRed(null)).toBe(false);
    expect(esErrorDeRed(new Error('boom'))).toBe(false);
    expect(esErrorDeRed({ code: '57014', message: 'canceling statement due to statement timeout' })).toBe(false);
  });
});

describe('hayRefreshToken', () => {
  it('lee el refresh token de la sesión guardada por Supabase', () => {
    expect(hayRefreshToken(JSON.stringify({ access_token: 'a', refresh_token: 'r' }))).toBe(true);
    expect(hayRefreshToken(JSON.stringify({ access_token: 'a', refresh_token: '' }))).toBe(false);
    expect(hayRefreshToken(JSON.stringify({ access_token: 'a' }))).toBe(false);
    expect(hayRefreshToken('no es json')).toBe(false);
    expect(hayRefreshToken(null)).toBe(false);
  });
});
