// Textos de los avisos: al admin por lo que hace el receptor, y al receptor cuando el admin
// carga, cambia, borra, reabre o finaliza una entrega (010, 013) o le deja una anotación (012). Código
// puro: lo usan la Edge Function `notificar` (Deno, import relativo) y los tests de Vitest.

/** Lo que pasó, tal como lo arman los triggers de 004_avisos_triggers.sql y `avisar_receptor` (010). */
export type Evento =
  | {
      tipo: 'item';
      proveedor: string;
      producto: string;
      unidad: string;
      cantidad_pedida: number;
      estado: 'pendiente' | 'ok' | 'problema';
      tipo_problema: string | null;
      cantidad_recibida: number | null;
      item_id: string;
      entrega_id: string;
    }
  | {
      tipo: 'problema_general';
      proveedor: string;
      tipo_problema: 'no_vino' | 'fuera_horario' | 'otro';
      comentario: string | null;
      entrega_id: string;
    }
  | {
      tipo: 'cierre';
      proveedor: string;
      estado: 'cerrada_ok' | 'cerrada_con_diferencias';
      diferencias: number;
      entrega_id: string;
    }
  | {
      tipo: 'entrega_admin';
      accion: 'nueva' | 'editada' | 'borrada' | 'reabierta' | 'nota' | 'finalizada';
      proveedor: string;
      /** AAAA-MM-DD: el día de la entrega y el de hoy en Argentina. */
      fecha: string;
      hoy: string;
      productos: number;
      /** La anotación del admin (012); solo importa con accion 'nota'. */
      nota?: string | null;
      entrega_id: string;
    };

export interface Aviso {
  /** A quién va: el admin (queda además en su campanita) o el receptor (solo la notificación). */
  destino: 'admin' | 'receptor';
  titulo: string;
  cuerpo: string;
  prioridad: 'normal' | 'alta';
  /** Canal de notificación de Android: `recepcion` silencioso; `problemas` y `entregas` con sonido. */
  canal: 'recepcion' | 'problemas' | 'entregas';
  /** Lo que se hizo con la entrega (solo avisos al receptor): la app decide a dónde ir al tocarlo. */
  accion?: 'nueva' | 'editada' | 'borrada' | 'reabierta' | 'nota' | 'finalizada';
  /** Una notificación nueva con el mismo tag reemplaza a la anterior (renglón remarcado). */
  tag: string;
  entrega_id: string;
}

const ETIQUETAS_PROBLEMA: Record<string, string> = {
  faltante: 'faltante',
  cantidad_distinta: 'cantidad distinta',
  mal_estado: 'mal estado',
  producto_equivocado: 'producto equivocado',
  otro: 'otro',
};

/** 10 → "10", 2.500 → "2.5" (hasta 3 decimales, como numeric(12,3)). */
function numero(n: number): string {
  return String(Number(Number(n).toFixed(3)));
}

/** Cómo se escribe la unidad al lado de un número. */
function unidadCorta(unidad: string, cantidad: number): string {
  const plural = Number(cantidad) !== 1;
  switch (unidad) {
    case 'unidad':
      return 'u';
    case 'litro':
      return 'l';
    case 'caja':
    case 'bulto':
    case 'docena':
      return plural ? `${unidad}s` : unidad;
    default:
      return unidad; // kg, g
  }
}

function cantidadConUnidad(cantidad: number, unidad: string): string {
  return `${numero(cantidad)} ${unidadCorta(unidad, cantidad)}`;
}

const alta = { destino: 'admin', prioridad: 'alta', canal: 'problemas' } as const;
const normal = { destino: 'admin', prioridad: 'normal', canal: 'recepcion' } as const;

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Días entre dos fechas AAAA-MM-DD (al mediodía UTC: sin líos de horario de verano). */
function diasEntre(desde: string, hasta: string): number {
  const ms = (f: string) => Date.parse(`${f}T12:00:00Z`);
  return Math.round((ms(hasta) - ms(desde)) / 86_400_000);
}

/** "hoy", "mañana", "ayer" o "el lunes 2/11". */
export function cuandoEs(fecha: string, hoy: string): string {
  const n = diasEntre(hoy, fecha);
  if (n === 0) return 'hoy';
  if (n === 1) return 'mañana';
  if (n === -1) return 'ayer';
  const d = new Date(`${fecha}T12:00:00Z`);
  return `el ${DIAS[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
}

function productos(n: number): string {
  const k = Number(n) || 0;
  return k === 1 ? '1 producto' : `${k} productos`;
}

/** Texto, prioridad y canal del aviso; `null` si no hay que avisar (marca deshecha). */
export function armarAviso(e: Evento): Aviso | null {
  switch (e.tipo) {
    case 'item': {
      if (e.estado === 'pendiente') return null;
      const comun = { cuerpo: '', tag: e.item_id, entrega_id: e.entrega_id };
      if (e.estado === 'ok') {
        return {
          titulo: `${e.proveedor} · ${e.producto} ${cantidadConUnidad(e.cantidad_pedida, e.unidad)} ✓`,
          ...normal,
          ...comun,
        };
      }
      let etiqueta = ETIQUETAS_PROBLEMA[e.tipo_problema ?? 'otro'] ?? 'otro';
      if (e.tipo_problema === 'cantidad_distinta' && e.cantidad_recibida !== null) {
        etiqueta += ` (llegaron ${cantidadConUnidad(e.cantidad_recibida, e.unidad)})`;
      }
      return { titulo: `${e.proveedor} · ${e.producto}: ${etiqueta}`, ...alta, ...comun };
    }

    case 'problema_general': {
      const comentario = e.comentario?.trim() || null;
      const comun = { tag: e.entrega_id, entrega_id: e.entrega_id };
      if (e.tipo_problema === 'otro') {
        const titulo = comentario ? `${e.proveedor} · Problema: ${comentario}` : `${e.proveedor} · Problema`;
        return { titulo, cuerpo: '', ...alta, ...comun };
      }
      const que = e.tipo_problema === 'no_vino' ? 'El proveedor no vino' : 'Llegó fuera de horario';
      return { titulo: `${e.proveedor} · ${que}`, cuerpo: comentario ?? '', ...alta, ...comun };
    }

    case 'cierre': {
      const comun = { cuerpo: '', tag: e.entrega_id, entrega_id: e.entrega_id };
      if (e.estado === 'cerrada_ok') {
        return { titulo: `${e.proveedor} cerrada OK`, ...normal, ...comun };
      }
      const n = Number(e.diferencias) || 0;
      const cuantas = n <= 0 ? 'diferencias' : n === 1 ? '1 diferencia' : `${n} diferencias`;
      return { titulo: `${e.proveedor} cerrada con ${cuantas}`, ...alta, ...comun };
    }

    case 'entrega_admin': {
      const cuando = cuandoEs(e.fecha, e.hoy);
      const esHoy = cuando === 'hoy';
      const comun = {
        destino: 'receptor',
        prioridad: esHoy ? 'alta' : 'normal',
        canal: 'entregas',
        accion: e.accion,
        tag: `entrega-${e.entrega_id}`,
        entrega_id: e.entrega_id,
      } as const;
      // "Llega hoy" / "Llega mañana" / "Llega el lunes 2/11"
      const llega = `Llega ${cuando}`;
      switch (e.accion) {
        case 'nueva':
          return { titulo: `Nueva entrega: ${e.proveedor}`, cuerpo: `${llega} · ${productos(e.productos)}`, ...comun };
        case 'editada':
          return { titulo: `Cambió la entrega de ${e.proveedor}`, cuerpo: `${llega} · ${productos(e.productos)}`, ...comun };
        case 'borrada':
          return { titulo: `Se canceló la entrega de ${e.proveedor}`, cuerpo: `Era para ${cuando}`, ...comun };
        case 'reabierta':
          return { titulo: `Se reabrió la entrega de ${e.proveedor}`, cuerpo: 'Revisala y cerrala de nuevo', ...comun };
        case 'finalizada':
          return { titulo: `Se finalizó la entrega de ${e.proveedor}`, cuerpo: 'La cerró el administrador', ...comun };
        case 'nota': {
          const nota = (e.nota ?? '').trim().replace(/\s+/g, ' ');
          if (!nota) return null;
          const corta = nota.length > 160 ? `${nota.slice(0, 159).trimEnd()}…` : nota;
          return { titulo: `Nota sobre la entrega de ${e.proveedor}`, cuerpo: corta, ...comun };
        }
      }
    }
  }
}
