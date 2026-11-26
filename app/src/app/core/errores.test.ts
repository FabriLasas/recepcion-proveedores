import { describe, expect, it } from 'vitest';
import { ErrorApp, MENSAJES, ejecutar, interpretarError } from './errores';

describe('interpretarError', () => {
  it.each(['entrega_cerrada', 'faltan_items', 'sin_factura', 'solo_admin', 'dato_invalido'] as const)(
    'P0001 %s se conserva como código',
    (codigo) => {
      const e = interpretarError({ code: 'P0001', message: codigo });
      expect(e).toBeInstanceOf(ErrorApp);
      expect(e.codigo).toBe(codigo);
      expect(e.mensaje).toBe(MENSAJES[codigo]);
    }
  );

  it('42501 sin_permiso se mapea a solo_admin con mensaje propio', () => {
    const e = interpretarError({ code: '42501', message: 'sin_permiso' });
    expect(e.codigo).toBe('solo_admin');
    expect(e.mensaje).not.toBe(MENSAJES['solo_admin']);
  });

  it('un rechazo de RLS también es solo_admin', () => {
    expect(interpretarError({ code: '42501', message: 'new row violates row-level security policy' }).codigo).toBe('solo_admin');
  });

  it('sin señal', () => {
    expect(interpretarError(new TypeError('Failed to fetch')).codigo).toBe('sin_conexion');
    expect(interpretarError({ name: 'AuthRetryableFetchError', message: 'x', status: 0 }).codigo).toBe('sin_conexion');
  });

  it('datos que la base no acepta', () => {
    expect(interpretarError({ code: '22P02', message: 'invalid input syntax' }).codigo).toBe('dato_invalido');
    expect(interpretarError({ code: '23505', message: 'duplicate key' }).codigo).toBe('dato_invalido');
  });

  it('sesión vencida y errores sin clasificar son desconocido', () => {
    expect(interpretarError({ code: 'PGRST301', message: 'JWT expired' }).codigo).toBe('desconocido');
    expect(interpretarError({ code: 'XX000', message: 'boom' }).codigo).toBe('desconocido');
    expect(interpretarError('algo').codigo).toBe('desconocido');
  });

  it('el timeout de una consulta de Postgres (57014) no es falta de señal', () => {
    expect(interpretarError({ code: '57014', message: 'canceling statement due to statement timeout' }).codigo).toBe('desconocido');
    expect(interpretarError({ message: 'statement timeout' }).codigo).toBe('desconocido');
    expect(interpretarError(new Error('request timed out')).codigo).toBe('sin_conexion');
  });

  it('un P0001 con mensaje desconocido no se inventa un código', () => {
    expect(interpretarError({ code: 'P0001', message: 'otra_cosa' }).codigo).toBe('desconocido');
  });

  it('un ErrorApp pasa tal cual', () => {
    const e = new ErrorApp('sin_factura', 'x');
    expect(interpretarError(e)).toBe(e);
  });
});

describe('ejecutar', () => {
  it('devuelve data', async () => {
    expect(await ejecutar(Promise.resolve({ data: [1, 2], error: null }))).toEqual([1, 2]);
  });

  it('lanza ErrorApp si viene error', async () => {
    await expect(ejecutar(Promise.resolve({ data: null, error: { code: 'P0001', message: 'entrega_cerrada' } }))).rejects.toMatchObject({
      codigo: 'entrega_cerrada',
    });
  });

  it('lanza ErrorApp si la promesa se rechaza (sin señal)', async () => {
    await expect(ejecutar(Promise.reject(new TypeError('Failed to fetch')))).rejects.toMatchObject({ codigo: 'sin_conexion' });
  });
});
