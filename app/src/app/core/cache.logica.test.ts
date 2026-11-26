import { describe, expect, it } from 'vitest';
import {
  MAX_DETALLES,
  PREFIJO_CACHE,
  PRESUPUESTO_CACHE_BYTES,
  bytesDe,
  clavesAPodar,
  clavesParaLiberar,
  entradasCache,
  esErrorDeCuota,
  escribirConLugar,
  podaDeUsuario,
  prefijoUsuario,
  claveDetalle,
  claveHoy,
  leerEntrada,
  limpiarCache,
  mostrarCache,
  resumenOptimista,
  salieronAceptados,
  serializar,
} from './cache.logica';
import type { Cambio } from './cola.logica';
import type { EntregaDetalle, EntregaResumen, ItemDetalle } from './dominio';

const HOY = '2026-10-22';
const AHORA = '2026-10-22T14:00:00.000Z';

describe('claves por usuario', () => {
  it('cada usuario tiene las suyas', () => {
    expect(claveHoy('u1')).not.toBe(claveHoy('u2'));
    expect(claveDetalle('u1', 'e1')).not.toBe(claveDetalle('u2', 'e1'));
    expect(claveHoy('u1').startsWith(PREFIJO_CACHE)).toBe(true);
    expect(claveDetalle('u1', 'e1').startsWith(PREFIJO_CACHE)).toBe(true);
  });
});

describe('serializar y leer', () => {
  it('ida y vuelta', () => {
    const e = leerEntrada<{ a: number }>(serializar({ a: 1 }, AHORA));
    expect(e).toEqual({ datos: { a: 1 }, guardado_en: AHORA });
  });
  it('nada, roto, de otra versión o sin datos → null', () => {
    expect(leerEntrada(null)).toBeNull();
    expect(leerEntrada('')).toBeNull();
    expect(leerEntrada('{no es json')).toBeNull();
    expect(leerEntrada(JSON.stringify({ v: 99, guardado_en: AHORA, datos: [] }))).toBeNull();
    expect(leerEntrada(JSON.stringify({ v: 1, guardado_en: AHORA }))).toBeNull();
    expect(leerEntrada(JSON.stringify({ v: 1, guardado_en: AHORA, datos: null }))).toBeNull();
  });
  it('una lista vacía es un dato válido', () => {
    expect(leerEntrada(serializar([], AHORA))?.datos).toEqual([]);
  });
});

describe('poda', () => {
  const entrada = (n: number) => ({ clave: 'k' + n, guardado_en: new Date(Date.UTC(2026, 9, 1, 0, n)).toISOString() });
  it('no toca nada hasta el máximo', () => {
    expect(clavesAPodar([entrada(1), entrada(2)], 2)).toEqual([]);
  });
  it('borra las más viejas', () => {
    expect(clavesAPodar([entrada(3), entrada(1), entrada(2), entrada(4)], 2).sort()).toEqual(['k1', 'k2']);
  });
  it('el máximo por defecto es razonable', () => {
    expect(clavesAPodar(Array.from({ length: MAX_DETALLES + 1 }, (_, i) => entrada(i)))).toEqual(['k0']);
  });
});

/** localStorage de mentira con un tope de caracteres (clave + valor), como el del navegador. */
class AlmacenChico {
  readonly datos = new Map<string, string>();
  constructor(private readonly tope: number) {}
  get length() {
    return this.datos.size;
  }
  key(i: number) {
    return [...this.datos.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.datos.get(k) ?? null;
  }
  removeItem(k: string) {
    this.datos.delete(k);
  }
  setItem(k: string, v: string) {
    let usado = k.length + v.length;
    for (const [ck, cv] of this.datos) if (ck !== k) usado += ck.length + cv.length;
    if (usado > this.tope) throw Object.assign(new Error('lleno'), { name: 'QuotaExceededError', code: 22 });
    this.datos.set(k, v);
  }
}

const hora = (n: number) => new Date(Date.UTC(2026, 9, 1, 0, n)).toISOString();

describe('presupuesto de la caché (la cola nunca se queda sin lugar por la caché)', () => {
  it('el presupuesto es de 1,5 MB y se cuenta en UTF-16', () => {
    expect(PRESUPUESTO_CACHE_BYTES).toBe(1.5 * 1024 * 1024);
    expect(bytesDe('ab', 'cde')).toBe(10);
  });

  it('con presupuesto, borra las más viejas hasta que lo que queda entra (con lo fijo)', () => {
    const e = (n: number, bytes: number) => ({ clave: 'k' + n, guardado_en: hora(n), bytes });
    expect(clavesAPodar([e(1, 40), e(2, 40), e(3, 40)], 10, 100).sort()).toEqual(['k1']);
    expect(clavesAPodar([e(1, 40), e(2, 40), e(3, 40)], 10, 100, 30).sort()).toEqual(['k1', 'k2']);
    // Una más vieja y chica no se cuela: se borra todo lo que sigue a la primera que no entra.
    expect(clavesAPodar([e(1, 1), e(2, 90), e(3, 40)], 10, 100).sort()).toEqual(['k1', 'k2']);
    expect(clavesAPodar([e(1, 40)], 10, 10)).toEqual(['k1']);
  });

  describe('podaDeUsuario (después de guardar una entrega)', () => {
    const catalogo = PREFIJO_CACHE + 'catalogo:p:productos';
    const entradas = [
      { clave: claveHoy('u1'), guardado_en: hora(9), bytes: 50 },
      { clave: catalogo, guardado_en: hora(0), bytes: 20 },
      { clave: claveDetalle('u1', 'a'), guardado_en: hora(1), bytes: 20 },
      { clave: claveDetalle('u1', 'b'), guardado_en: hora(2), bytes: 20 },
      { clave: claveDetalle('u1', 'c'), guardado_en: hora(3), bytes: 20 },
    ];
    const recien = claveDetalle('u1', 'c');

    it('por cantidad: las entregas más viejas que pasan del máximo', () => {
      expect(podaDeUsuario(entradas, 'u1', recien, 2, Infinity)).toEqual([claveDetalle('u1', 'a')]);
      expect(podaDeUsuario(entradas, 'u1', recien)).toEqual([]);
    });

    it('por presupuesto: primero el catálogo, después las entregas propias más viejas; nunca la recién guardada ni Hoy', () => {
      expect(podaDeUsuario(entradas, 'u1', recien, 40, 115)).toEqual([catalogo]);
      expect(podaDeUsuario(entradas, 'u1', recien, 40, 100)).toEqual([catalogo, claveDetalle('u1', 'a')]);
      // Aunque no alcance: la recién guardada y Hoy quedan.
      expect(podaDeUsuario(entradas, 'u1', recien, 40, 10)).toEqual([catalogo, claveDetalle('u1', 'a'), claveDetalle('u1', 'b')]);
    });

    it('la recién guardada, aunque tenga una fecha vieja (reloj del teléfono), no se borra por cantidad', () => {
      const vieja = [...entradas, { clave: claveDetalle('u1', 'z'), guardado_en: hora(-5), bytes: 20 }];
      expect(podaDeUsuario(vieja, 'u1', claveDetalle('u1', 'z'), 2, Infinity).sort()).toEqual([claveDetalle('u1', 'a'), claveDetalle('u1', 'b')]);
    });
  });

  it('entradasCache: solo la caché, con fecha y tamaño', () => {
    const a = new AlmacenChico(1e6);
    a.setItem('recepcion_cola', '[]');
    const texto = serializar({ x: 1 }, hora(5));
    a.setItem(claveDetalle('u1', 'a'), texto);
    expect(entradasCache(a)).toEqual([{ clave: claveDetalle('u1', 'a'), guardado_en: hora(5), bytes: bytesDe(claveDetalle('u1', 'a'), texto) }]);
  });

  it('clavesParaLiberar: lo ajeno primero, después lo propio más viejo, hasta cubrir lo pedido; nunca lo protegido', () => {
    const catalogo = PREFIJO_CACHE + 'catalogo:p:alias';
    const entradas = [
      { clave: claveHoy('u1'), guardado_en: hora(0), bytes: 500 },
      { clave: claveDetalle('u1', 'a'), guardado_en: hora(1), bytes: 30 },
      { clave: claveDetalle('u1', 'b'), guardado_en: hora(2), bytes: 30 },
      { clave: claveDetalle('u1', 'c'), guardado_en: hora(3), bytes: 30 },
      { clave: catalogo, guardado_en: hora(8), bytes: 30 },
      { clave: claveDetalle('u2', 'x'), guardado_en: hora(9), bytes: 30 },
    ];
    const o = { propio: prefijoUsuario('u1'), protegidas: [claveDetalle('u1', 'c'), claveHoy('u1')] };
    expect(clavesParaLiberar(entradas, 50, o)).toEqual([catalogo, claveDetalle('u2', 'x')]);
    expect(clavesParaLiberar(entradas, 70, o)).toEqual([catalogo, claveDetalle('u2', 'x'), claveDetalle('u1', 'a')]);
    expect(clavesParaLiberar(entradas, 1e6, o)).toEqual([catalogo, claveDetalle('u2', 'x'), claveDetalle('u1', 'a'), claveDetalle('u1', 'b')]);
    expect(clavesParaLiberar(entradas, 0, o)).toEqual([]);
  });

  it('esErrorDeCuota reconoce los nombres de cada navegador', () => {
    expect(esErrorDeCuota({ name: 'QuotaExceededError' })).toBe(true);
    expect(esErrorDeCuota({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true);
    expect(esErrorDeCuota({ code: 22 })).toBe(true);
    expect(esErrorDeCuota(new Error('SecurityError'))).toBe(false);
    expect(esErrorDeCuota(null)).toBe(false);
  });

  it('escribirConLugar: si entra, no libera nada', () => {
    const a = new AlmacenChico(100);
    let libero = 0;
    expect(escribirConLugar(a, 'k', 'v', () => libero++)).toBe(true);
    expect(libero).toBe(0);
  });

  it('escribirConLugar: sin lugar libera y prueba una sola vez más; si tampoco entra, false sin lanzar', () => {
    const a = new AlmacenChico(30);
    a.setItem('viejo', 'x'.repeat(20));
    expect(escribirConLugar(a, 'k', 'y'.repeat(10), () => a.removeItem('viejo'))).toBe(true);
    expect(a.getItem('k')).toBe('y'.repeat(10));
    let intentos = 0;
    expect(escribirConLugar(a, 'otra', 'z'.repeat(40), () => intentos++)).toBe(false);
    expect(intentos).toBe(1);
  });

  it('escribirConLugar: otro error no libera ni lanza', () => {
    const roto = {
      setItem: () => {
        throw new Error('SecurityError');
      },
    };
    let libero = 0;
    expect(escribirConLugar(roto, 'k', 'v', () => libero++)).toBe(false);
    expect(libero).toBe(0);
  });

  it('la cola entra aunque la caché llenó el almacén: se vacía la caché y se reintenta', () => {
    const a = new AlmacenChico(520);
    for (let i = 0; i < 5; i++) a.setItem(claveDetalle('u1', 'e' + i), serializar({ i }, hora(i)));
    const cola = JSON.stringify([{ id: 'c1', tipo: 'marcar', relleno: 'x'.repeat(200) }]);
    expect(() => a.setItem('recepcion_cola', cola)).toThrow();
    expect(escribirConLugar(a, 'recepcion_cola', cola, () => limpiarCache(a))).toBe(true);
    expect(a.getItem('recepcion_cola')).toBe(cola);
    expect(entradasCache(a)).toEqual([]);
  });

  it('la caché, sin lugar, borra sus entregas más viejas y deja la cola intacta', () => {
    const a = new AlmacenChico(680);
    a.setItem('recepcion_cola', '[{"id":"c1"}]');
    for (let i = 0; i < 4; i++) a.setItem(claveDetalle('u1', 'e' + i), serializar({ r: 'x'.repeat(60) }, hora(i)));
    const clave = claveDetalle('u1', 'nueva');
    const texto = serializar({ r: 'y'.repeat(60) }, hora(10));
    expect(() => a.setItem(clave, texto)).toThrow();
    const ok = escribirConLugar(a, clave, texto, () => {
      const o = { propio: prefijoUsuario('u1'), protegidas: [clave, claveHoy('u1')] };
      for (const k of clavesParaLiberar(entradasCache(a), bytesDe(clave, texto), o)) a.removeItem(k);
    });
    expect(ok).toBe(true);
    expect(a.getItem('recepcion_cola')).toBe('[{"id":"c1"}]');
    expect(a.getItem(claveDetalle('u1', 'e0'))).toBeNull();
    expect(a.getItem(claveDetalle('u1', 'e3'))).not.toBeNull();
  });
});

describe('cuándo mostrar lo guardado', () => {
  it('sin datos frescos, con caché y sin error o sin señal: sí', () => {
    expect(mostrarCache({ fresco: false, hayCache: true, errorCodigo: null })).toBe(true);
    expect(mostrarCache({ fresco: false, hayCache: true, errorCodigo: 'sin_conexion' })).toBe(true);
  });
  it('con datos frescos o sin caché: no', () => {
    expect(mostrarCache({ fresco: true, hayCache: true, errorCodigo: null })).toBe(false);
    expect(mostrarCache({ fresco: false, hayCache: false, errorCodigo: 'sin_conexion' })).toBe(false);
  });
  it('un error que no es de señal: no (se muestra el error)', () => {
    expect(mostrarCache({ fresco: false, hayCache: true, errorCodigo: 'solo_admin' })).toBe(false);
    expect(mostrarCache({ fresco: false, hayCache: true, errorCodigo: 'desconocido' })).toBe(false);
  });
});

describe('cerrar sesión borra toda la caché', () => {
  it('saca solo lo que empieza con el prefijo', () => {
    const datos = new Map<string, string>([
      [claveHoy('u1'), 'x'],
      [claveDetalle('u2', 'e1'), 'y'],
      ['recepcion_cola', '[]'],
      ['recepcion-auth', '{}'],
    ]);
    const almacen = {
      get length() {
        return datos.size;
      },
      key: (i: number) => [...datos.keys()][i] ?? null,
      removeItem: (k: string) => void datos.delete(k),
    };
    limpiarCache(almacen);
    expect([...datos.keys()].sort()).toEqual(['recepcion-auth', 'recepcion_cola']);
  });
});

function resumen(o: Partial<EntregaResumen> = {}): EntregaResumen {
  return { id: 'e1', fecha: HOY, estado: 'programada', proveedor_id: 'p', proveedor_nombre: 'Prov', marcados: 0, total: 3, conProblema: 0, atrasada: false, ...o };
}
function item(id: string, estado: ItemDetalle['estado'] = 'pendiente'): ItemDetalle {
  return { id, producto_id: 'p' + id, nombre: 'P' + id, unidad: 'kg', cantidad_pedida: 10, estado, tipo_problema: null, cantidad_recibida: null, comentario: null, foto_url: null, marcado_por: null, marcado_en: null };
}
function detalle(items: ItemDetalle[], o: Partial<EntregaDetalle> = {}): EntregaDetalle {
  return { id: 'e1', fecha: HOY, estado: 'programada', comentario_cierre: null, creada_en: AHORA, cerrada_en: null, cerrada_por: null, reabierta_en: null, atrasada: false, proveedor: { id: 'p', nombre: 'Prov', cuit: null, telefono: null }, items, problemas: [], facturas: [], ...o };
}
const c = (x: object): Cambio => ({ usuario_id: 'u1', ...x }) as Cambio;
const marca = (id: string, itemId: string, estado: 'ok' | 'problema' | 'pendiente', extra = {}) =>
  c({ id, tipo: 'marcar', item_id: itemId, entrega_id: 'e1', estado, marcado_en: AHORA, ...extra });

describe('Hoy con la cola offline encima', () => {
  const d = detalle([item('i1'), item('i2'), item('i3')]);
  it('sin cambios en cola (o de otro usuario) queda igual', () => {
    const r = resumen();
    expect(resumenOptimista(r, d, [], 'u1', HOY)).toBe(r);
    expect(resumenOptimista(r, d, [{ ...marca('a', 'i1', 'ok'), usuario_id: 'u2' }], 'u1', HOY)).toBe(r);
  });
  it('recalcula el progreso y pasa a en_recepcion', () => {
    const r = resumenOptimista(resumen(), d, [marca('a', 'i1', 'ok'), marca('b', 'i2', 'problema', { tipo_problema: 'faltante', cantidad: 0 })], 'u1', HOY);
    expect(r).toMatchObject({ marcados: 2, total: 3, conProblema: 1, estado: 'en_recepcion' });
  });
  it('sin detalle guardado solo toca el estado', () => {
    const r = resumenOptimista(resumen({ marcados: 1 }), null, [marca('a', 'i1', 'ok')], 'u1', HOY);
    expect(r).toMatchObject({ marcados: 1, total: 3, estado: 'en_recepcion' });
  });
  it('deshacer en cola vuelve a programada', () => {
    const r = resumenOptimista(resumen(), d, [marca('a', 'i1', 'pendiente')], 'u1', HOY);
    expect(r.estado).toBe('programada');
    expect(r.marcados).toBe(0);
  });
  it('"no vino" en cola: cerrada con diferencias (y deja de ser atrasada)', () => {
    const cola = [
      c({ id: 'p', tipo: 'problema', entrega_id: 'e1', tipo_problema: 'no_vino', comentario: null }),
      c({ id: 'z', tipo: 'cerrar', entrega_id: 'e1', comentario: null, cerrado_en: AHORA }),
    ];
    const r = resumenOptimista(resumen({ fecha: '2026-10-20', atrasada: true }), d, cola, 'u1', HOY);
    expect(r.estado).toBe('cerrada_con_diferencias');
    expect(r.atrasada).toBe(false);
  });
  it('cierre con factura leída sin diferencias y todo ok: cerrada_ok; con diferencias, no', () => {
    const todoOk = detalle([item('i1', 'ok')]);
    const cola = [
      c({ id: 'f', tipo: 'factura', entrega_id: 'e1', estado: 'leida', comparacion: { hay_diferencias: false } }),
      c({ id: 'z', tipo: 'cerrar', entrega_id: 'e1', comentario: null, cerrado_en: AHORA }),
    ];
    const base = resumen({ estado: 'en_recepcion', total: 1, marcados: 1 });
    expect(resumenOptimista(base, todoOk, cola, 'u1', HOY).estado).toBe('cerrada_ok');
    const conDif = [{ ...cola[0], comparacion: { hay_diferencias: true } } as Cambio, cola[1]];
    expect(resumenOptimista(base, todoOk, conDif, 'u1', HOY).estado).toBe('cerrada_con_diferencias');
  });
  describe('cierre en cola: el mismo criterio que cerrar_entrega', () => {
    const base = resumen({ estado: 'en_recepcion', total: 2, marcados: 2 });
    const cierre = c({ id: 'z', tipo: 'cerrar', entrega_id: 'e1', comentario: null, cerrado_en: AHORA });
    const factura = (id: string, o: object) => c({ id, tipo: 'factura', entrega_id: 'e1', paginas_locales: [], qr: null, texto_ocr: '', emparejado: null, ...o });
    const leida = (hay: boolean) => factura('f', { estado: 'leida', comparacion: { renglones: [], extras: [], cuit_coincide: true, es_factura: true, hay_diferencias: hay, diferencias: hay ? 1 : 0 } });
    const todoOk = detalle([item('i1', 'ok'), item('i2', 'ok')]);

    it('factura leída sin diferencias + todo ok → cerrada_ok', () => {
      expect(resumenOptimista(base, todoOk, [leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_ok');
    });
    it('"Cerrar sin lectura" → cerrada_con_diferencias', () => {
      const sinLectura = factura('f', { estado: 'sin_lectura', comparacion: null });
      expect(resumenOptimista(base, todoOk, [sinLectura, cierre], 'u1', HOY).estado).toBe('cerrada_con_diferencias');
    });
    it('un renglón con problema (en cola o del servidor) → con diferencias aunque la factura coincida', () => {
      const marcaProblema = marca('m', 'i2', 'problema', { tipo_problema: 'mal_estado', cantidad: 2 });
      expect(resumenOptimista(base, todoOk, [marcaProblema, leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_con_diferencias');
      expect(resumenOptimista(base, detalle([item('i1', 'ok'), item('i2', 'problema')]), [leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_con_diferencias');
    });
    it('un problema general ya subido → con diferencias', () => {
      const conProblema = detalle([item('i1', 'ok'), item('i2', 'ok')], { problemas: [{ id: 'x', tipo: 'fuera_horario', comentario: null, creado_por: null, creado_en: AHORA }] });
      expect(resumenOptimista(base, conProblema, [leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_con_diferencias');
    });
    it('otra factura (en cola o ya subida) con diferencias o sin lectura → con diferencias, como la base', () => {
      const otra = { ...leida(true), id: 'f0' } as Cambio;
      expect(resumenOptimista(base, todoOk, [otra, leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_con_diferencias');
      const subida = detalle([item('i1', 'ok'), item('i2', 'ok')], {
        facturas: [{ id: 'fs', estado_lectura: 'sin_lectura', qr: null, paginas_urls: [], comparacion: null, creada_en: AHORA }],
      });
      expect(resumenOptimista(base, subida, [leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_con_diferencias');
    });
    it('tras reabrir, una factura subida antes de la reapertura ya no cuenta', () => {
      const reabierta = '2026-10-22T13:00:00.000Z';
      const vieja = { id: 'fv', estado_lectura: 'sin_lectura' as const, qr: null, paginas_urls: [], comparacion: null, creada_en: '2026-10-22T12:00:00.000Z' };
      const reabiertaConVieja = detalle([item('i1', 'ok'), item('i2', 'ok')], { reabierta_en: reabierta, facturas: [vieja] });
      expect(resumenOptimista(base, reabiertaConVieja, [leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_ok');
      // Sin reabrir, esa misma factura sin lectura sí cuenta.
      const sinReabrir = detalle([item('i1', 'ok'), item('i2', 'ok')], { facturas: [vieja] });
      expect(resumenOptimista(base, sinReabrir, [leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_con_diferencias');
    });
    it('una factura vigente ya subida alcanza aunque en la cola solo quede el cierre', () => {
      const subida = { id: 'fs', estado_lectura: 'leida' as const, qr: null, paginas_urls: [], comparacion: { renglones: [], extras: [], cuit_coincide: true, es_factura: true, hay_diferencias: false }, creada_en: AHORA };
      expect(resumenOptimista(base, detalle([item('i1', 'ok'), item('i2', 'ok')], { facturas: [subida] }), [cierre], 'u1', HOY).estado).toBe('cerrada_ok');
    });
    it('sin el detalle guardado usa los contadores de la fila', () => {
      expect(resumenOptimista(base, null, [leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_ok');
      expect(resumenOptimista({ ...base, conProblema: 1 }, null, [leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_con_diferencias');
      expect(resumenOptimista({ ...base, marcados: 1 }, null, [leida(false), cierre], 'u1', HOY).estado).toBe('cerrada_con_diferencias');
    });
  });
  it('un cierre sin factura ni "no vino" no se da por ok', () => {
    const cola = [c({ id: 'z', tipo: 'cerrar', entrega_id: 'e1', comentario: null, cerrado_en: AHORA })];
    expect(resumenOptimista(resumen({ estado: 'en_recepcion' }), detalle([item('i1', 'ok')]), cola, 'u1', HOY).estado).toBe('cerrada_con_diferencias');
  });
});

describe('cambios que salieron de la cola porque se subieron', () => {
  const a = c({ id: 'a', tipo: 'marcar', item_id: 'i1', entrega_id: 'e1', estado: 'ok', marcado_en: AHORA });
  const b = c({ id: 'b', tipo: 'cerrar', entrega_id: 'e1', comentario: null, cerrado_en: AHORA });
  const x = c({ id: 'x', tipo: 'cerrar', entrega_id: 'e2', comentario: null, cerrado_en: AHORA });
  it('los que ya no están y no se descartaron', () => {
    expect(salieronAceptados([a, b, x], [x], []).map((y) => y.id)).toEqual(['a', 'b']);
  });
  it('los descartados por el servidor no cuentan', () => {
    expect(salieronAceptados([a, b], [], [b]).map((y) => y.id)).toEqual(['a']);
  });
  it('sin cambios, nada', () => {
    expect(salieronAceptados([a], [a], [])).toEqual([]);
  });
});
