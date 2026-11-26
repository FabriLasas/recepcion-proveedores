import { describe, it, expect } from 'vitest';
import { armarAviso, cuandoEs, type Evento } from './mensajes.ts';

type EventoItem = Extract<Evento, { tipo: 'item' }>;

function item(over: Partial<EventoItem> = {}): EventoItem {
  return {
    tipo: 'item',
    proveedor: 'Verdulería López',
    producto: 'Tomate',
    unidad: 'kg',
    cantidad_pedida: 10,
    estado: 'ok',
    tipo_problema: null,
    cantidad_recibida: null,
    item_id: 'item-1',
    entrega_id: 'entrega-1',
    ...over,
  };
}

function problema(tipo_problema: string, cantidad_recibida: number | null = null): EventoItem {
  return item({ producto: 'Lechuga', unidad: 'unidad', estado: 'problema', tipo_problema, cantidad_recibida });
}

describe('armarAviso: renglones', () => {
  it('llegó bien: texto con la cantidad pedida, normal, canal recepcion, tag = id del renglón', () => {
    expect(armarAviso(item())).toEqual({
      destino: 'admin',
      titulo: 'Verdulería López · Tomate 10 kg ✓',
      cuerpo: '',
      prioridad: 'normal',
      canal: 'recepcion',
      tag: 'item-1',
      entrega_id: 'entrega-1',
    });
  });

  it('pendiente (marca deshecha) no avisa', () => {
    expect(armarAviso(item({ estado: 'pendiente' }))).toBeNull();
  });

  it('números sin ceros de más', () => {
    expect(armarAviso(item({ cantidad_pedida: 2.5 }))!.titulo).toBe('Verdulería López · Tomate 2.5 kg ✓');
    expect(armarAviso(item({ cantidad_pedida: 10.0 }))!.titulo).toBe('Verdulería López · Tomate 10 kg ✓');
    expect(armarAviso(item({ cantidad_pedida: 0.25 }))!.titulo).toBe('Verdulería López · Tomate 0.25 kg ✓');
  });

  it('la unidad "unidad" se abrevia "u"', () => {
    expect(armarAviso(item({ unidad: 'unidad', cantidad_pedida: 12 }))!.titulo).toBe('Verdulería López · Tomate 12 u ✓');
  });

  it('faltante: alta, canal problemas, tag = id del renglón', () => {
    expect(armarAviso(problema('faltante', 0))).toEqual({
      destino: 'admin',
      titulo: 'Verdulería López · Lechuga: faltante',
      cuerpo: '',
      prioridad: 'alta',
      canal: 'problemas',
      tag: 'item-1',
      entrega_id: 'entrega-1',
    });
  });

  it('cantidad distinta dice cuánto llegó', () => {
    expect(armarAviso(problema('cantidad_distinta', 8))!.titulo).toBe(
      'Verdulería López · Lechuga: cantidad distinta (llegaron 8 u)',
    );
    expect(armarAviso({ ...problema('cantidad_distinta', 7.5), unidad: 'kg' })!.titulo).toBe(
      'Verdulería López · Lechuga: cantidad distinta (llegaron 7.5 kg)',
    );
  });

  it('las demás etiquetas', () => {
    expect(armarAviso(problema('mal_estado', 10))!.titulo).toBe('Verdulería López · Lechuga: mal estado');
    expect(armarAviso(problema('producto_equivocado', 10))!.titulo).toBe(
      'Verdulería López · Lechuga: producto equivocado',
    );
    expect(armarAviso(problema('otro', 10))!.titulo).toBe('Verdulería López · Lechuga: otro');
  });

  it('todo problema de renglón es alta en el canal problemas', () => {
    for (const t of ['faltante', 'cantidad_distinta', 'mal_estado', 'producto_equivocado', 'otro']) {
      const aviso = armarAviso(problema(t, 1))!;
      expect(aviso.prioridad).toBe('alta');
      expect(aviso.canal).toBe('problemas');
    }
  });
});

describe('armarAviso: problemas generales', () => {
  const base = { tipo: 'problema_general', proveedor: 'Verdulería López', entrega_id: 'entrega-1' } as const;

  it('el proveedor no vino: alta, canal problemas, tag = id de la entrega', () => {
    expect(armarAviso({ ...base, tipo_problema: 'no_vino', comentario: null })).toEqual({
      destino: 'admin',
      titulo: 'Verdulería López · El proveedor no vino',
      cuerpo: '',
      prioridad: 'alta',
      canal: 'problemas',
      tag: 'entrega-1',
      entrega_id: 'entrega-1',
    });
  });

  it('llegó fuera de horario', () => {
    expect(armarAviso({ ...base, tipo_problema: 'fuera_horario', comentario: null })!.titulo).toBe(
      'Verdulería López · Llegó fuera de horario',
    );
  });

  it('otro: el comentario va en el texto', () => {
    const aviso = armarAviso({ ...base, tipo_problema: 'otro', comentario: 'Vino sin remito' })!;
    expect(aviso.titulo).toBe('Verdulería López · Problema: Vino sin remito');
    expect(aviso.prioridad).toBe('alta');
    expect(aviso.canal).toBe('problemas');
  });

  it('el comentario de no vino / fuera de horario va en el cuerpo', () => {
    const aviso = armarAviso({ ...base, tipo_problema: 'fuera_horario', comentario: 'Llegó 14:30' })!;
    expect(aviso.titulo).toBe('Verdulería López · Llegó fuera de horario');
    expect(aviso.cuerpo).toBe('Llegó 14:30');
  });
});

describe('armarAviso: cierre', () => {
  const base = { tipo: 'cierre', proveedor: 'Verdulería López', entrega_id: 'entrega-1' } as const;

  it('cerrada OK: normal, canal recepcion, tag = id de la entrega', () => {
    expect(armarAviso({ ...base, estado: 'cerrada_ok', diferencias: 0 })).toEqual({
      destino: 'admin',
      titulo: 'Verdulería López cerrada OK',
      cuerpo: '',
      prioridad: 'normal',
      canal: 'recepcion',
      tag: 'entrega-1',
      entrega_id: 'entrega-1',
    });
  });

  it('cerrada con diferencias: plural, alta, canal problemas', () => {
    const aviso = armarAviso({ ...base, estado: 'cerrada_con_diferencias', diferencias: 3 })!;
    expect(aviso.titulo).toBe('Verdulería López cerrada con 3 diferencias');
    expect(aviso.prioridad).toBe('alta');
    expect(aviso.canal).toBe('problemas');
    expect(aviso.tag).toBe('entrega-1');
  });

  it('una sola diferencia, en singular', () => {
    expect(armarAviso({ ...base, estado: 'cerrada_con_diferencias', diferencias: 1 })!.titulo).toBe(
      'Verdulería López cerrada con 1 diferencia',
    );
  });

  it('sin cuenta (0) pero con diferencias: no dice "0 diferencias"', () => {
    expect(armarAviso({ ...base, estado: 'cerrada_con_diferencias', diferencias: 0 })!.titulo).toBe(
      'Verdulería López cerrada con diferencias',
    );
  });
});

describe('armarAviso: avisos al receptor (cambios del admin en las entregas)', () => {
  const base = { tipo: 'entrega_admin', proveedor: 'Distribuidora Norte', hoy: '2026-10-28', productos: 5, entrega_id: 'entrega-1' } as const;

  it('entrega nueva para hoy: al receptor, alta, canal entregas, tag por entrega', () => {
    expect(armarAviso({ ...base, accion: 'nueva', fecha: '2026-10-28' })).toEqual({
      destino: 'receptor',
      titulo: 'Nueva entrega: Distribuidora Norte',
      cuerpo: 'Llega hoy · 5 productos',
      prioridad: 'alta',
      canal: 'entregas',
      accion: 'nueva',
      tag: 'entrega-entrega-1',
      entrega_id: 'entrega-1',
    });
  });

  it('para otro día suena igual (canal entregas) pero con prioridad normal', () => {
    const aviso = armarAviso({ ...base, accion: 'editada', fecha: '2026-10-29', productos: 1 })!;
    expect(aviso.titulo).toBe('Cambió la entrega de Distribuidora Norte');
    expect(aviso.cuerpo).toBe('Llega mañana · 1 producto');
    expect(aviso.prioridad).toBe('normal');
    expect(aviso.canal).toBe('entregas');
  });

  it('borrada y reabierta', () => {
    expect(armarAviso({ ...base, accion: 'borrada', fecha: '2026-10-28' })).toMatchObject({
      titulo: 'Se canceló la entrega de Distribuidora Norte',
      cuerpo: 'Era para hoy',
      destino: 'receptor',
    });
    expect(armarAviso({ ...base, accion: 'reabierta', fecha: '2026-10-27' })).toMatchObject({
      titulo: 'Se reabrió la entrega de Distribuidora Norte',
      prioridad: 'normal',
    });
  });

  it('nota del admin: el texto va en la notificación (recortado si es largo); sin texto, nada', () => {
    expect(armarAviso({ ...base, accion: 'nota', fecha: '2026-10-28', nota: '  Viene con\n2 cajas de más ' })).toMatchObject({
      titulo: 'Nota sobre la entrega de Distribuidora Norte',
      cuerpo: 'Viene con 2 cajas de más',
      prioridad: 'alta',
      accion: 'nota',
    });
    const larga = armarAviso({ ...base, accion: 'nota', fecha: '2026-10-28', nota: 'x'.repeat(300) })!;
    expect(larga.cuerpo).toHaveLength(160);
    expect(larga.cuerpo.endsWith('…')).toBe(true);
    expect(armarAviso({ ...base, accion: 'nota', fecha: '2026-10-28', nota: ' ' })).toBeNull();
  });

  it('finalizada por el admin', () => {
    expect(armarAviso({ ...base, accion: 'finalizada', fecha: '2026-10-28' })).toMatchObject({
      titulo: 'Se finalizó la entrega de Distribuidora Norte',
      cuerpo: 'La cerró el administrador',
      prioridad: 'alta',
      accion: 'finalizada',
    });
  });

  it('cuándo es: hoy, mañana, ayer o el día con fecha', () => {
    expect(cuandoEs('2026-10-28', '2026-10-28')).toBe('hoy');
    expect(cuandoEs('2026-10-29', '2026-10-28')).toBe('mañana');
    expect(cuandoEs('2026-10-27', '2026-10-28')).toBe('ayer');
    expect(cuandoEs('2026-11-02', '2026-10-28')).toBe('el lunes 2/11');
  });
});
