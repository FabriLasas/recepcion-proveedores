import { describe, expect, it } from 'vitest';
import {
  Cambio,
  cuentaComoFalla,
  codigoPorTimeout,
  delUsuario,
  proximoIntento,
  toca,
  LIMITE_FALLAS,
  contarFalla,
  debeMostrarError,
  esperaReintento,
  textoErrorSubida,
  archivosDe,
  rutaFoto,
  rutasPaginas,
  descartarEntrega,
  clasificarError,
  encolar,
  estadoLocal,
  resolver,
  siguiente,
  textoSinConexion,
  yaExiste,
  AVISO_GUARDADO_INICIAL,
  TEXTO_COLA_SIN_GUARDAR,
  cerrarAvisoGuardado,
  trasGuardarCola,
  alcanceDescarte,
  aDescartar,
  cambioTrabado,
  rechazoDeArchivo,
  textoDescartarCambio,
  textoEntregaCambio,
} from './cola.logica';
import { ErrorApp } from './errores';

const marcar = (id: string, item_id: string, extra: Partial<Extract<Cambio, { tipo: 'marcar' }>> = {}): Cambio => ({
  id,
  tipo: 'marcar',
  usuario_id: 'U1',
  item_id,
  entrega_id: 'E1',
  estado: 'ok',
  marcado_en: '2026-10-22T10:00:00.000Z',
  ...extra,
});
const problema = (id: string, entrega_id = 'E1'): Cambio => ({
  id,
  tipo: 'problema',
  usuario_id: 'U1',
  entrega_id,
  tipo_problema: 'fuera_horario',
  comentario: null,
});
const factura = (id: string, entrega_id = 'E1'): Cambio => ({
  id,
  tipo: 'factura',
  usuario_id: 'U1',
  entrega_id,
  paginas_locales: ['cola/a.jpg'],
  estado: 'sin_lectura',
  qr: null,
  texto_ocr: '',
  emparejado: null,
  comparacion: null,
});
const cerrar = (id: string, entrega_id = 'E1'): Cambio => ({
  id,
  tipo: 'cerrar',
  usuario_id: 'U1',
  entrega_id,
  comentario: null,
  cerrado_en: '2026-10-22T11:00:00.000Z',
});
const ids = (cola: Cambio[]) => cola.map((c) => c.id);

describe('encolar', () => {
  it('agrega al final', () => {
    expect(ids(encolar([marcar('a', 'i1')], problema('b')))).toEqual(['a', 'b']);
  });

  it('dos marcar del mismo renglón: queda el último', () => {
    const cola = encolar(encolar([], marcar('a', 'i1', { estado: 'ok' })), marcar('b', 'i1', { estado: 'problema' }));
    expect(ids(cola)).toEqual(['b']);
    expect(cola[0]).toMatchObject({ estado: 'problema' });
  });

  it('marcar de renglones distintos no se reemplazan', () => {
    const cola = encolar(encolar([], marcar('a', 'i1')), marcar('b', 'i2'));
    expect(ids(cola)).toEqual(['a', 'b']);
  });

  it('el reemplazo ocupa el mismo lugar que el reemplazado', () => {
    let cola: Cambio[] = [];
    cola = encolar(cola, marcar('a', 'i1'));
    cola = encolar(cola, problema('p'));
    cola = encolar(cola, marcar('b', 'i1'));
    expect(ids(cola)).toEqual(['b', 'p']);
  });

  it('un marcar reemplazado nunca queda detrás de un cerrar de la misma entrega', () => {
    const cola = encolar([marcar('A', 'i1'), cerrar('C')], marcar('B', 'i1'));
    expect(ids(cola)).toEqual(['B', 'C']);
  });

  it('no pisa el marcar de otro usuario', () => {
    const cola = encolar([marcar('a', 'i1', { usuario_id: 'U2' })], marcar('b', 'i1', { usuario_id: 'U1' }));
    expect(ids(cola)).toEqual(['a', 'b']);
  });

  it('con uno en vuelo y otro esperando, el nuevo reemplaza al que espera en su lugar', () => {
    const cola = encolar([marcar('a', 'i1'), marcar('b', 'i1'), problema('p')], marcar('c', 'i1'), 'a');
    expect(ids(cola)).toEqual(['a', 'c', 'p']);
  });

  it('factura y cerrar no se reemplazan', () => {
    let cola: Cambio[] = [];
    cola = encolar(cola, factura('f1'));
    cola = encolar(cola, factura('f2'));
    cola = encolar(cola, cerrar('c1'));
    cola = encolar(cola, cerrar('c2'));
    expect(ids(cola)).toEqual(['f1', 'f2', 'c1', 'c2']);
  });

  it('un marcar del mismo item_id pero de otra entrega no pisa', () => {
    const cola = encolar([marcar('a', 'i1', { entrega_id: 'E1' })], marcar('b', 'i1', { entrega_id: 'E2' }));
    expect(ids(cola)).toEqual(['a', 'b']);
  });

  it('no reemplaza al que se está enviando ahora', () => {
    const cola = encolar([marcar('a', 'i1')], marcar('b', 'i1'), 'a');
    expect(ids(cola)).toEqual(['a', 'b']);
  });

  it('no muta la cola original', () => {
    const original = [marcar('a', 'i1')];
    encolar(original, marcar('b', 'i1'));
    expect(ids(original)).toEqual(['a']);
  });
});

describe('siguiente', () => {
  it('es FIFO', () => {
    const cola = [marcar('a', 'i1'), problema('b'), factura('c')];
    expect(siguiente(cola)?.id).toBe('a');
  });

  it('cola vacía → null', () => {
    expect(siguiente([])).toBeNull();
  });

  it('con usuario: manda solo lo suyo y deja intacto lo de los demás', () => {
    const cola = [marcar('a', 'i1', { usuario_id: 'U2' }), marcar('b', 'i2', { usuario_id: 'U1' }), problema('p')];
    expect(siguiente(cola, 'U1')?.id).toBe('b');
    expect(siguiente(cola, 'U2')?.id).toBe('a');
    expect(siguiente(cola, 'U3')).toBeNull();
    expect(ids(cola)).toEqual(['a', 'b', 'p']);
  });

  it('delUsuario filtra la cola', () => {
    const cola = [marcar('a', 'i1', { usuario_id: 'U2' }), marcar('b', 'i2'), problema('p')];
    expect(ids(delUsuario(cola, 'U1'))).toEqual(['b', 'p']);
  });
});

describe('resolver', () => {
  const cola = [marcar('a', 'i1'), problema('b'), factura('c')];

  it('ok saca el cambio', () => {
    expect(ids(resolver(cola, 'a', 'ok'))).toEqual(['b', 'c']);
  });

  it('descartar saca solo ese cambio (las demás de la entrega las saca descartarEntrega)', () => {
    expect(ids(resolver(cola, 'b', 'descartar'))).toEqual(['a', 'c']);
  });

  it('reintentar deja todo como estaba, en el mismo orden', () => {
    const r = resolver(cola, 'a', 'reintentar');
    expect(ids(r)).toEqual(['a', 'b', 'c']);
    expect(siguiente(r)?.id).toBe('a');
  });

  it('un id que no está no cambia nada', () => {
    expect(ids(resolver(cola, 'zzz', 'ok'))).toEqual(['a', 'b', 'c']);
  });
});

describe('clasificarError', () => {
  const codigo = (c: ErrorApp['codigo']) => clasificarError({ codigo: c } as ErrorApp);

  it('entrega_cerrada → descartar (RF 2)', () => {
    expect(codigo('entrega_cerrada')).toBe('descartar');
  });

  it('sin_conexion → reintentar', () => {
    expect(codigo('sin_conexion')).toBe('reintentar');
  });

  it('desconocido → reintentar (puede ser el servidor o la sesión: se prueba de nuevo)', () => {
    expect(codigo('desconocido')).toBe('reintentar');
  });

  it('solo_admin → reintentar: un token vencido sin renovar también da 42501; nunca se tira trabajo por eso', () => {
    expect(codigo('solo_admin')).toBe('reintentar');
  });

  it('los rechazos del negocio no se reintentan', () => {
    for (const c of ['faltan_items', 'sin_factura', 'dato_invalido'] as const) {
      expect(codigo(c)).toBe('descartar');
    }
  });
});

describe('descartarEntrega', () => {
  it('saca factura y cerrar de esa entrega y deja las de otras', () => {
    const cola = [factura('f1', 'E1'), factura('f2', 'E2'), cerrar('c1', 'E1'), cerrar('c2', 'E2')];
    expect(ids(descartarEntrega(cola, 'E1'))).toEqual(['f2', 'c2']);
  });

  it('también saca los marcar y problemas de esa entrega', () => {
    const cola = [marcar('a', 'i1', { entrega_id: 'E1' }), problema('p', 'E1'), marcar('b', 'i9', { entrega_id: 'E2' })];
    expect(ids(descartarEntrega(cola, 'E1'))).toEqual(['b']);
  });

  it('con usuario: solo saca los de ese usuario', () => {
    const cola = [marcar('a', 'i1', { usuario_id: 'U1' }), marcar('b', 'i2', { usuario_id: 'U2' }), cerrar('c')];
    expect(ids(descartarEntrega(cola, 'E1', 'U1'))).toEqual(['b']);
  });

  it('una entrega sin cambios no toca nada', () => {
    expect(ids(descartarEntrega([problema('p', 'E1')], 'E9'))).toEqual(['p']);
  });
});

describe('yaExiste (subida de archivos sin upsert)', () => {
  it('HTTP 409 / statusCode "409" cuenta como ya subido', () => {
    expect(yaExiste({ status: 409 })).toBe(true);
    expect(yaExiste({ statusCode: '409', message: 'x' })).toBe(true);
    expect(yaExiste({ statusCode: 409 })).toBe(true);
  });

  it('mensajes "Duplicate" / "The resource already exists"', () => {
    expect(yaExiste({ message: 'The resource already exists' })).toBe(true);
    expect(yaExiste({ error: 'Duplicate', message: 'x' })).toBe(true);
    expect(yaExiste(new Error('Duplicate'))).toBe(true);
  });

  it('otros errores no', () => {
    expect(yaExiste({ status: 400, message: 'Bucket not found' })).toBe(false);
    expect(yaExiste({ message: 'Failed to fetch' })).toBe(false);
    expect(yaExiste(null)).toBe(false);
    expect(yaExiste(undefined)).toBe(false);
  });
});

describe('textoSinConexion', () => {
  it('singular y plural', () => {
    expect(textoSinConexion(1)).toBe('Sin conexión · 1 cambio por subir');
    expect(textoSinConexion(2)).toBe('Sin conexión · 2 cambios por subir');
    expect(textoSinConexion(12)).toBe('Sin conexión · 12 cambios por subir');
  });
});

describe('estadoLocal (estado optimista)', () => {
  const servidor = {
    items: [
      { id: 'i1', estado: 'pendiente' as const, tipo_problema: null, cantidad_recibida: null, comentario: null },
      { id: 'i2', estado: 'pendiente' as const, tipo_problema: null, cantidad_recibida: null, comentario: null },
      { id: 'i3', estado: 'ok' as const, tipo_problema: null, cantidad_recibida: null, comentario: null },
    ],
  };

  it('sin cola devuelve lo del servidor, todo sincronizado', () => {
    const r = estadoLocal(servidor, [], 'E1');
    expect(r.items.map((i) => i.estado)).toEqual(['pendiente', 'pendiente', 'ok']);
    expect(r.items.every((i) => !i.sinSubir)).toBe(true);
    expect(r.hayCambios).toBe(false);
  });

  it('un marcar ok se ve ya', () => {
    const r = estadoLocal(servidor, [marcar('a', 'i1')], 'E1');
    expect(r.items[0]).toMatchObject({ estado: 'ok', sinSubir: true });
    expect(r.items[1]).toMatchObject({ estado: 'pendiente', sinSubir: false });
    expect(r.hayCambios).toBe(true);
  });

  it('un marcar con problema lleva tipo, cantidad, comentario y foto local', () => {
    const c = marcar('a', 'i2', {
      estado: 'problema',
      tipo_problema: 'cantidad_distinta',
      cantidad: 3,
      comentario: 'vinieron menos',
      foto_local: 'cola/x.jpg',
    });
    const r = estadoLocal(servidor, [c], 'E1');
    expect(r.items[1]).toMatchObject({
      estado: 'problema',
      tipo_problema: 'cantidad_distinta',
      cantidad_recibida: 3,
      comentario: 'vinieron menos',
      foto_local: 'cola/x.jpg',
      sinSubir: true,
    });
  });

  it('un faltante deja la cantidad en 0 como hace la base', () => {
    const c = marcar('a', 'i1', { estado: 'problema', tipo_problema: 'faltante' });
    expect(estadoLocal(servidor, [c], 'E1').items[0]).toMatchObject({ estado: 'problema', cantidad_recibida: 0 });
  });

  it('deshacer (pendiente) limpia todo', () => {
    const c = marcar('a', 'i3', { estado: 'pendiente' });
    expect(estadoLocal(servidor, [c], 'E1').items[2]).toMatchObject({
      estado: 'pendiente',
      tipo_problema: null,
      cantidad_recibida: null,
      comentario: null,
    });
  });

  it('ignora los cambios de otras entregas', () => {
    const r = estadoLocal(servidor, [marcar('a', 'i1', { entrega_id: 'E2' })], 'E1');
    expect(r.items[0].estado).toBe('pendiente');
    expect(r.hayCambios).toBe(false);
  });

  it('cuenta problemas, facturas y cierre sin subir', () => {
    const r = estadoLocal(servidor, [problema('p'), factura('f1'), factura('f2'), cerrar('c')], 'E1');
    expect(r).toMatchObject({ problemasSinSubir: 1, facturasSinSubir: 2, cierreSinSubir: true, hayCambios: true });
  });

  it('sin cierre en la cola, cierreSinSubir es false', () => {
    expect(estadoLocal(servidor, [factura('f')], 'E1').cierreSinSubir).toBe(false);
  });

  it('con usuario: ignora lo de otros usuarios', () => {
    const r = estadoLocal(servidor, [marcar('a', 'i1', { usuario_id: 'U2' }), marcar('b', 'i2')], 'E1', 'U1');
    expect(r.items.map((i) => i.estado)).toEqual(['pendiente', 'ok', 'ok']);
  });

  it('no muta los items del servidor', () => {
    estadoLocal(servidor, [marcar('a', 'i1')], 'E1');
    expect(servidor.items[0].estado).toBe('pendiente');
  });
});

describe('archivos y rutas del storage', () => {
  it('rutas deterministas por cambio', () => {
    expect(rutaFoto({ entrega_id: 'E1', id: 'x' })).toBe('E1/x.jpg');
    const f = { ...(factura('f') as Extract<Cambio, { tipo: 'factura' }>), paginas_locales: ['a', 'b'] };
    expect(rutasPaginas(f)).toEqual(['E1/f-1.jpg', 'E1/f-2.jpg']);
  });

  it('archivosDe: foto del marcar, páginas de la factura, nada en el resto', () => {
    expect(archivosDe(marcar('a', 'i1', { foto_local: 'cola/x.jpg' }))).toEqual(['cola/x.jpg']);
    expect(archivosDe(marcar('a', 'i1'))).toEqual([]);
    expect(archivosDe(factura('f'))).toEqual(['cola/a.jpg']);
    expect(archivosDe(cerrar('c'))).toEqual([]);
    expect(archivosDe(problema('p'))).toEqual([]);
  });
});

describe('fallas y reintentos con espera creciente', () => {
  it('cuentaComoFalla: desconocido y solo_admin sí; sin_conexion y los rechazos del negocio no', () => {
    expect(cuentaComoFalla('desconocido')).toBe(true);
    expect(cuentaComoFalla('solo_admin')).toBe(true);
    expect(cuentaComoFalla('sin_conexion')).toBe(false);
    expect(cuentaComoFalla('entrega_cerrada')).toBe(false);
  });

  it('contarFalla: desconocido y solo_admin suman; sin_conexion no cuenta ni borra lo que hay', () => {
    expect(contarFalla(0, 'desconocido')).toBe(1);
    expect(contarFalla(3, 'desconocido')).toBe(4);
    expect(contarFalla(3, 'solo_admin')).toBe(4);
    expect(contarFalla(3, 'sin_conexion')).toBe(3);
    expect(contarFalla(0, 'sin_conexion')).toBe(0);
  });

  it('esperaReintento: 10 s, 30 s, 1 min y después cada 2 min', () => {
    expect(esperaReintento(1)).toBe(10_000);
    expect(esperaReintento(2)).toBe(30_000);
    expect(esperaReintento(3)).toBe(60_000);
    expect(esperaReintento(4)).toBe(120_000);
    expect(esperaReintento(5)).toBe(120_000);
    expect(esperaReintento(50)).toBe(120_000);
  });

  it('debeMostrarError: recién desde la 5.ª falla seguida', () => {
    expect(LIMITE_FALLAS).toBe(5);
    expect(debeMostrarError(0)).toBe(false);
    expect(debeMostrarError(4)).toBe(false);
    expect(debeMostrarError(5)).toBe(true);
    expect(debeMostrarError(9)).toBe(true);
  });

  it('textoErrorSubida', () => {
    expect(textoErrorSubida('Algo salió mal.')).toBe('No se pudo subir un cambio: Algo salió mal.');
  });

  it('un cambio que falla con desconocido nunca se descarta, por muchas veces que falle', () => {
    let fallas = 0;
    for (let i = 0; i < 20; i++) {
      expect(clasificarError({ codigo: 'desconocido' } as ErrorApp)).toBe('reintentar');
      fallas = contarFalla(fallas, 'desconocido');
    }
    expect(debeMostrarError(fallas)).toBe(true);
  });
});

describe('espera de los disparadores automáticos', () => {
  it('proximoIntento suma la espera de esa falla', () => {
    expect(proximoIntento(1000, 1)).toBe(11_000);
    expect(proximoIntento(1000, 3)).toBe(61_000);
    expect(proximoIntento(1000, 9)).toBe(121_000);
  });

  it('toca: sin espera pendiente siempre; con espera, recién cuando se cumple', () => {
    expect(toca(500, undefined)).toBe(true);
    expect(toca(500, 11_000)).toBe(false);
    expect(toca(11_000, 11_000)).toBe(true);
    expect(toca(12_000, 11_000)).toBe(true);
  });
});

describe('codigoPorTimeout', () => {
  it('con red, un envío colgado es un error desconocido (cuenta para la barra de error)', () => {
    expect(codigoPorTimeout(true)).toBe('desconocido');
  });

  it('sin red, es falta de conexión', () => {
    expect(codigoPorTimeout(false)).toBe('sin_conexion');
  });
});

describe('aviso de cola sin guardar en el teléfono', () => {
  it('el texto pide no cerrar la app', () => {
    expect(TEXTO_COLA_SIN_GUARDAR).toBe('No se pudo guardar la cola en el teléfono: no cierres la app hasta que suba');
  });

  it('si no se pudo guardar y hay cambios, se muestra', () => {
    expect(trasGuardarCola(AVISO_GUARDADO_INICIAL, false, 2)).toEqual({ visible: true, avisado: true });
  });

  it('si se guardó, o la cola está vacía, no se muestra', () => {
    expect(trasGuardarCola(AVISO_GUARDADO_INICIAL, true, 2)).toEqual(AVISO_GUARDADO_INICIAL);
    expect(trasGuardarCola(AVISO_GUARDADO_INICIAL, false, 0)).toEqual(AVISO_GUARDADO_INICIAL);
  });

  it('una sola vez por apertura: cerrado con Entendido, otra falla no lo vuelve a mostrar', () => {
    const mostrado = trasGuardarCola(AVISO_GUARDADO_INICIAL, false, 1);
    const cerrado = cerrarAvisoGuardado(mostrado);
    expect(cerrado).toEqual({ visible: false, avisado: true });
    expect(trasGuardarCola(cerrado, false, 3)).toEqual(cerrado);
  });

  it('si después se guarda bien, se va solo (la cola ya está a salvo) y no vuelve', () => {
    const mostrado = trasGuardarCola(AVISO_GUARDADO_INICIAL, false, 1);
    const guardado = trasGuardarCola(mostrado, true, 1);
    expect(guardado).toEqual({ visible: false, avisado: true });
    expect(trasGuardarCola(guardado, false, 1).visible).toBe(false);
  });
});

// ---------------------------------------------------------------- Cola por entrega y rechazos del servidor

describe('siguiente por entrega: una entrega trabada no frena a las demás', () => {
  const m2 = (id: string, item: string) => marcar(id, item, { entrega_id: 'E2' });

  it('si el primero de la entrega A espera un reintento, sale el primero de la entrega B', () => {
    const cola = [marcar('a1', 'i1'), marcar('a2', 'i2'), m2('b1', 'j1'), m2('b2', 'j2')];
    const espera = new Set(['a1']);
    expect(siguiente(cola, 'U1', (c) => espera.has(c.id))?.id).toBe('b1');
  });

  it('dentro de una entrega sigue siendo FIFO: lo que viene detrás del trabado no se adelanta', () => {
    const cola = [marcar('a1', 'i1'), factura('af'), cerrar('ac')];
    expect(siguiente(cola, 'U1', (c) => c.id === 'a1')).toBeNull();
  });

  it('la entrega más vieja (la de su primer cambio en la cola) va primero', () => {
    const cola = [m2('b1', 'j1'), marcar('a1', 'i1'), m2('b2', 'j2')];
    expect(siguiente(cola, 'U1')?.id).toBe('b1');
    expect(siguiente(cola, 'U1', (c) => c.id === 'b1')?.id).toBe('a1');
  });

  it('con todas las entregas esperando, no hay nada para mandar', () => {
    const cola = [marcar('a1', 'i1'), m2('b1', 'j1')];
    expect(siguiente(cola, 'U1', () => true)).toBeNull();
  });

  it('respeta el usuario: lo de otro no cuenta ni como cabeza de una entrega', () => {
    const cola = [marcar('x', 'i1', { usuario_id: 'U2' }), marcar('a1', 'i2')];
    expect(siguiente(cola, 'U1', (c) => c.id === 'x')?.id).toBe('a1');
  });
});

describe('alcance de un rechazo del servidor', () => {
  it('dato_invalido en un marcar descarta solo ese cambio', () => {
    expect(alcanceDescarte(marcar('a', 'i1'), 'dato_invalido')).toBe('cambio');
  });

  it('dato_invalido en un problema general también es solo ese cambio', () => {
    expect(alcanceDescarte(problema('p'), 'dato_invalido')).toBe('cambio');
  });

  it('factura y cerrar siguen descartando toda la entrega', () => {
    for (const c of [factura('f'), cerrar('c')]) {
      expect(alcanceDescarte(c, 'dato_invalido')).toBe('entrega');
      expect(alcanceDescarte(c, 'entrega_cerrada')).toBe('entrega');
    }
  });

  it('una entrega cerrada o reabierta descarta toda la entrega, también desde un marcar', () => {
    expect(alcanceDescarte(marcar('a', 'i1'), 'entrega_cerrada')).toBe('entrega');
    expect(alcanceDescarte(cerrar('c'), 'faltan_items')).toBe('entrega');
  });

  it('aDescartar con alcance cambio saca solo ese; con entrega, todo lo del usuario en esa entrega', () => {
    const cola = [
      marcar('a', 'i1'),
      marcar('b', 'i2'),
      marcar('x', 'i3', { usuario_id: 'U2' }),
      marcar('e2', 'i1', { entrega_id: 'E2' }),
      cerrar('c'),
    ];
    expect(ids(aDescartar(cola, cola[0], 'cambio'))).toEqual(['a']);
    expect(ids(aDescartar(cola, cola[0], 'entrega'))).toEqual(['a', 'b', 'c']);
  });
});

describe('"Descartar este cambio"', () => {
  it('se ofrece recién desde la 5.ª falla, para el primero que llegó al límite', () => {
    const cola = [marcar('a', 'i1'), marcar('b', 'i2', { entrega_id: 'E2' })];
    expect(cambioTrabado(cola, { a: LIMITE_FALLAS - 1 }, 'U1')).toBeNull();
    expect(cambioTrabado(cola, { a: LIMITE_FALLAS - 1, b: LIMITE_FALLAS }, 'U1')?.id).toBe('b');
    expect(cambioTrabado(cola, { a: LIMITE_FALLAS, b: LIMITE_FALLAS + 2 }, 'U1')?.id).toBe('a');
  });

  it('solo cuenta lo del usuario en sesión', () => {
    const cola = [marcar('a', 'i1', { usuario_id: 'U2' })];
    expect(cambioTrabado(cola, { a: 9 }, 'U1')).toBeNull();
  });

  it('descartar a mano un marcar, un problema o un cierre saca solo ese cambio', () => {
    const cola = [marcar('a', 'i1'), problema('p'), factura('f'), cerrar('c')];
    expect(ids(aDescartar(cola, cola[0], 'manual'))).toEqual(['a']);
    expect(ids(aDescartar(cola, cola[1], 'manual'))).toEqual(['p']);
    expect(ids(aDescartar(cola, cola[3], 'manual'))).toEqual(['c']);
  });

  it('descartar a mano una factura se lleva el cierre que espera detrás (se confirmó sobre esa factura)', () => {
    const cola = [cerrar('c0'), factura('f'), marcar('a', 'i1'), cerrar('c'), cerrar('otra', 'E2')];
    expect(ids(aDescartar(cola, cola[1], 'manual'))).toEqual(['f', 'c']);
  });

  it('la hoja dice qué se pierde y de qué entrega', () => {
    const info = { proveedor: 'Verdulería López', fecha: '2026-10-22', producto: 'Tomate perita' };
    const t1 = textoDescartarCambio(marcar('a', 'i1'), [marcar('a', 'i1')], info);
    expect(t1).toContain('Tomate perita');
    expect(t1).toContain('Verdulería López del 22/10');

    const f = factura('f');
    const t2 = textoDescartarCambio(f, [f, cerrar('c')], info);
    expect(t2).toContain('factura');
    expect(t2).toContain('cierre');

    expect(textoDescartarCambio(cerrar('c'), [cerrar('c')], null)).toContain('de esta entrega');
  });
});

describe('aviso "La entrega cambió" con proveedor y fecha', () => {
  const desc = (id: string, entrega_id: string, extra: object = {}) => ({ ...marcar(id, 'i1', { entrega_id }), ...extra });

  it('una entrega: nombra proveedor y fecha', () => {
    expect(textoEntregaCambio([desc('a', 'E1', { proveedor_nombre: 'Verdulería López', fecha: '2026-10-22' })])).toBe(
      'La entrega de Verdulería López del 22/10 cambió, revisala'
    );
  });

  it('sin datos de la entrega, el texto de siempre', () => {
    expect(textoEntregaCambio([desc('a', 'E1')])).toBe('La entrega cambió, revisala');
  });

  it('varias entregas: las nombra a todas una vez', () => {
    const t = textoEntregaCambio([
      desc('a', 'E1', { proveedor_nombre: 'López', fecha: '2026-10-22' }),
      desc('b', 'E1', { proveedor_nombre: 'López', fecha: '2026-10-22' }),
      desc('c', 'E2', { proveedor_nombre: 'Carnicería Sur', fecha: '2026-10-23' }),
    ]);
    expect(t).toBe('Cambiaron 2 entregas (López del 22/10 y Carnicería Sur del 23/10), revisalas');
  });

  it('lo que descartó el receptor a mano no se avisa como "la entrega cambió"', () => {
    expect(textoEntregaCambio([desc('a', 'E1', { motivo: 'receptor' })])).toBeNull();
  });
});

describe('rechazoDeArchivo: el storage no deja subir a esa carpeta', () => {
  it('RLS (403 / row-level security) y "not found" sí', () => {
    expect(rechazoDeArchivo({ statusCode: '403', message: 'new row violates row-level security policy' })).toBe(true);
    expect(rechazoDeArchivo({ status: 404, message: 'Not Found' })).toBe(true);
    expect(rechazoDeArchivo({ statusCode: '404', error: 'not_found', message: 'Bucket not found' })).toBe(true);
  });

  it('falta de señal, ya existe u otros errores no', () => {
    expect(rechazoDeArchivo(new TypeError('Failed to fetch'))).toBe(false);
    expect(rechazoDeArchivo({ statusCode: '409', message: 'The resource already exists' })).toBe(false);
    expect(rechazoDeArchivo({ statusCode: '500', message: 'Internal' })).toBe(false);
    expect(rechazoDeArchivo(null)).toBe(false);
  });
});
