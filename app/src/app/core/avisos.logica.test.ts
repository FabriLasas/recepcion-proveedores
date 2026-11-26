import { describe, expect, it } from 'vitest';
import {
  aplicarCambio,
  contarNoLeidos,
  etiquetaCampanita,
  marcarLeidos,
  ordenarAvisos,
  rutaDeAviso,
  rutaDeNotificacion,
  textoContador,
  tiempoRelativo,
  type Aviso,
} from './avisos.logica';

const ENTREGA = '3f2b8c1e-5a47-4d6e-9b1c-0a2d4e6f8a10';

function aviso(id: string, creado_en: string, extra: Partial<Aviso> = {}): Aviso {
  return {
    id,
    usuario_id: 'u1',
    entrega_id: ENTREGA,
    titulo: `Aviso ${id}`,
    cuerpo: '',
    prioridad: 'normal',
    leido: false,
    creado_en,
    ...extra,
  };
}

describe('contador de no leídos', () => {
  it('cuenta solo los leido = false', () => {
    const l = [aviso('a', '2026-10-22T10:00:00Z'), aviso('b', '2026-10-22T11:00:00Z', { leido: true }), aviso('c', '2026-10-22T12:00:00Z')];
    expect(contarNoLeidos(l)).toBe(2);
  });
  it('lista vacía: 0', () => {
    expect(contarNoLeidos([])).toBe(0);
  });
  it('texto del globito: hasta 9 el número, después 9+', () => {
    expect(textoContador(1)).toBe('1');
    expect(textoContador(9)).toBe('9');
    expect(textoContador(10)).toBe('9+');
    expect(textoContador(120)).toBe('9+');
  });
  it('etiqueta para el lector de pantalla', () => {
    expect(etiquetaCampanita(0)).toBe('Avisos');
    expect(etiquetaCampanita(1)).toBe('Avisos, 1 sin leer');
    expect(etiquetaCampanita(4)).toBe('Avisos, 4 sin leer');
  });
});

describe('orden de la lista', () => {
  it('los más nuevos primero, sin tocar el original', () => {
    const original = [aviso('a', '2026-10-22T10:00:00Z'), aviso('c', '2026-10-22T12:00:00Z'), aviso('b', '2026-10-22T11:00:00Z')];
    const copia = [...original];
    expect(ordenarAvisos(original).map((a) => a.id)).toEqual(['c', 'b', 'a']);
    expect(original).toEqual(copia);
  });
  it('a igual hora desempata por id (orden estable)', () => {
    const l = [aviso('a', '2026-10-22T10:00:00Z'), aviso('b', '2026-10-22T10:00:00Z')];
    expect(ordenarAvisos(l).map((a) => a.id)).toEqual(['b', 'a']);
    expect(ordenarAvisos([...l].reverse()).map((a) => a.id)).toEqual(['b', 'a']);
  });
});

describe('cambios de Realtime', () => {
  const base = [aviso('b', '2026-10-22T11:00:00Z'), aviso('a', '2026-10-22T10:00:00Z')];

  it('un aviso nuevo entra arriba', () => {
    const r = aplicarCambio(base, { tipo: 'INSERT', fila: aviso('c', '2026-10-22T12:00:00Z') });
    expect(r.map((a) => a.id)).toEqual(['c', 'b', 'a']);
  });
  it('un INSERT repetido (llegó dos veces) no duplica', () => {
    const r = aplicarCambio(base, { tipo: 'INSERT', fila: aviso('b', '2026-10-22T11:00:00Z') });
    expect(r.map((a) => a.id)).toEqual(['b', 'a']);
  });
  it('UPDATE reemplaza la fila (marcado como leído desde otro teléfono)', () => {
    const r = aplicarCambio(base, { tipo: 'UPDATE', fila: aviso('a', '2026-10-22T10:00:00Z', { leido: true }) });
    expect(contarNoLeidos(r)).toBe(1);
    expect(r.map((a) => a.id)).toEqual(['b', 'a']);
  });
  it('DELETE saca el aviso', () => {
    expect(aplicarCambio(base, { tipo: 'DELETE', id: 'b' }).map((a) => a.id)).toEqual(['a']);
  });
  it('respeta el límite: se cae el más viejo', () => {
    const r = aplicarCambio(base, { tipo: 'INSERT', fila: aviso('c', '2026-10-22T12:00:00Z') }, 2);
    expect(r.map((a) => a.id)).toEqual(['c', 'b']);
  });
  it('no modifica la lista original', () => {
    const copia = [...base];
    aplicarCambio(base, { tipo: 'DELETE', id: 'a' });
    expect(base).toEqual(copia);
  });
});

describe('marcar como leído', () => {
  const l = [aviso('a', '2026-10-22T10:00:00Z'), aviso('b', '2026-10-22T11:00:00Z'), aviso('c', '2026-10-22T12:00:00Z', { leido: true })];
  it('uno solo', () => {
    const r = marcarLeidos(l, ['a']);
    expect(r.find((x) => x.id === 'a')!.leido).toBe(true);
    expect(r.find((x) => x.id === 'b')!.leido).toBe(false);
    expect(l[0].leido).toBe(false);
  });
  it('todos si no se indica ninguno', () => {
    expect(contarNoLeidos(marcarLeidos(l))).toBe(0);
  });
});

describe('a dónde lleva tocar una notificación', () => {
  it('con entrega_id válido: al detalle del admin', () => {
    expect(rutaDeNotificacion({ entrega_id: ENTREGA })).toBe(`/admin/entregas/${ENTREGA}`);
  });
  it('ignora otros datos', () => {
    expect(rutaDeNotificacion({ entrega_id: ENTREGA, otra: 'cosa' })).toBe(`/admin/entregas/${ENTREGA}`);
  });
  it('sin datos, sin id o con algo raro: null (nunca se arma una ruta con texto sin revisar)', () => {
    expect(rutaDeNotificacion(undefined)).toBeNull();
    expect(rutaDeNotificacion(null)).toBeNull();
    expect(rutaDeNotificacion('x')).toBeNull();
    expect(rutaDeNotificacion({})).toBeNull();
    expect(rutaDeNotificacion({ entrega_id: 12 })).toBeNull();
    expect(rutaDeNotificacion({ entrega_id: '../../ajustes' })).toBeNull();
    expect(rutaDeNotificacion({ entrega_id: `${ENTREGA}/editar` })).toBeNull();
  });
  it('el receptor va a recibir la entrega; si se canceló, o sin id válido, a Hoy', () => {
    expect(rutaDeNotificacion({ entrega_id: ENTREGA, accion: 'nueva' }, 'receptor')).toBe(`/receptor/entrega/${ENTREGA}`);
    expect(rutaDeNotificacion({ entrega_id: ENTREGA, accion: 'borrada' }, 'receptor')).toBe('/receptor');
    expect(rutaDeNotificacion({ entrega_id: '../../ajustes' }, 'receptor')).toBe('/receptor');
  });
  it('un aviso de la lista lleva a su entrega; sin entrega, a ningún lado', () => {
    expect(rutaDeAviso({ entrega_id: ENTREGA })).toBe(`/admin/entregas/${ENTREGA}`);
    expect(rutaDeAviso({ entrega_id: null })).toBeNull();
  });
});

describe('tiempo relativo', () => {
  const ahora = new Date(2026, 9, 22, 15, 0, 0); // jueves 22/10, 15:00 (hora local)
  const hace = (min: number) => new Date(ahora.getTime() - min * 60_000).toISOString();

  it('menos de un minuto: recién', () => {
    expect(tiempoRelativo(hace(0), ahora)).toBe('recién');
  });
  it('minutos', () => {
    expect(tiempoRelativo(hace(5), ahora)).toBe('hace 5 min');
    expect(tiempoRelativo(hace(59), ahora)).toBe('hace 59 min');
  });
  it('horas', () => {
    expect(tiempoRelativo(hace(60), ahora)).toBe('hace 1 h');
    expect(tiempoRelativo(hace(3 * 60 + 10), ahora)).toBe('hace 3 h');
  });
  it('ayer y días', () => {
    expect(tiempoRelativo(new Date(2026, 9, 21, 9, 0).toISOString(), ahora)).toBe('ayer');
    expect(tiempoRelativo(new Date(2026, 9, 19, 9, 0).toISOString(), ahora)).toBe('hace 3 días');
  });
  it('más de una semana: la fecha', () => {
    expect(tiempoRelativo(new Date(2026, 9, 10, 9, 0).toISOString(), ahora)).toBe('10/10');
  });
  it('fecha rota: texto vacío; un reloj adelantado no da negativos', () => {
    expect(tiempoRelativo('no es una fecha', ahora)).toBe('');
    expect(tiempoRelativo(new Date(ahora.getTime() + 5 * 60_000).toISOString(), ahora)).toBe('recién');
  });
});
