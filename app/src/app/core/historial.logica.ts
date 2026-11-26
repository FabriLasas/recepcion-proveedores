// Lógica pura del Historial del administrador: qué pasó con cada pedido (llegó bien, con diferencias,
// no vino, quedó sin cerrar), cuántos hay de cada uno, filtro y agrupado por día. Sin Angular ni red.
import { coincideBusqueda } from './armado.logica';
import type { EstadoEntrega, EstadoItem, TipoProblemaEntrega } from './dominio';
import { etiquetaDia, fechaLarga, hoyISO, resumenItems, type Tono } from './entregas.logica';

/** Lo que vuelve de la base para cada entrega del historial. */
export interface FilaHistorial {
  id: string;
  fecha: string;
  estado: EstadoEntrega;
  proveedor_id: string;
  proveedores: { nombre: string } | { nombre: string }[] | null;
  entrega_items: { estado: EstadoItem }[] | null;
  problemas_entrega: { tipo: TipoProblemaEntrega }[] | null;
  /** La cerró el admin por su cuenta (013). */
  finalizada_por_admin?: boolean;
}

/** En qué terminó el pedido. `en_curso` es solo lo de hoy que todavía no se cerró. */
export type Resultado = 'bien' | 'diferencias' | 'no_vino' | 'sin_cerrar' | 'en_curso';

export interface PedidoHistorial {
  id: string;
  fecha: string;
  proveedor_nombre: string;
  resultado: Resultado;
  tono: Tono;
  /** "Llegó todo bien", "Con diferencias", "No vino", "Sin cerrar", "Por recibir"... */
  texto: string;
  /** La explicación corta: "2 productos con problema", "3 de 8 marcados", "5 productos". */
  detalle: string;
  /** Lo que avisó el receptor de la entrega en general: "Llegó fuera de horario". */
  notas: string[];
  /** La finalizó el admin por su cuenta, no el receptor. */
  porAdmin: boolean;
}

const TONO: Record<Resultado, Tono> = {
  bien: 'bien',
  diferencias: 'mal',
  no_vino: 'mal',
  sin_cerrar: 'mal',
  en_curso: 'neutro',
};

function productos(n: number): string {
  return n === 1 ? '1 producto' : `${n} productos`;
}

/** Qué pasó con una entrega, en palabras. */
export function armarPedido(fila: FilaHistorial, hoy: string = hoyISO()): PedidoHistorial {
  const prov = Array.isArray(fila.proveedores) ? fila.proveedores[0] : fila.proveedores;
  const items = fila.entrega_items ?? [];
  const { marcados, total, conProblema } = resumenItems(items);
  const tipos = (fila.problemas_entrega ?? []).map((p) => p.tipo);
  const llegoAlgo = items.some((i) => i.estado === 'ok');

  let resultado: Resultado;
  let texto: string;
  let detalle: string;
  if (tipos.includes('no_vino') && !llegoAlgo) {
    resultado = 'no_vino';
    texto = 'No vino';
    detalle = total > 0 ? `Se esperaban ${productos(total)}` : '';
  } else if (fila.estado === 'cerrada_ok') {
    resultado = 'bien';
    texto = 'Llegó todo bien';
    detalle = productos(total);
  } else if (fila.estado === 'cerrada_con_diferencias') {
    resultado = 'diferencias';
    texto = 'Con diferencias';
    const sinControlar = total - marcados;
    if (fila.finalizada_por_admin && sinControlar > 0) {
      // Finalizada por el admin: lo que quedó sin marcar nadie lo controló.
      detalle = marcados === 0 ? 'No se controló nada' : `${sinControlar} sin controlar`;
    } else {
      detalle = conProblema > 0 ? `${conProblema === 1 ? '1 producto' : `${conProblema} productos`} con problema` : 'Diferencias con la factura';
    }
  } else if (fila.fecha < hoy) {
    resultado = 'sin_cerrar';
    texto = 'Sin cerrar';
    detalle = marcados === 0 ? 'No se marcó nada' : `${marcados} de ${total} marcados`;
  } else {
    resultado = 'en_curso';
    texto = fila.estado === 'en_recepcion' ? 'Recibiendo' : 'Por recibir';
    detalle = fila.estado === 'en_recepcion' ? `${marcados} de ${total} marcados` : productos(total);
  }

  const notas: string[] = [];
  if (tipos.includes('fuera_horario')) notas.push('Llegó fuera de horario');
  if (tipos.includes('otro')) notas.push('Avisaron un problema con la entrega');
  if (resultado !== 'no_vino' && tipos.includes('no_vino')) notas.push('Avisaron que no vino');

  return {
    id: fila.id,
    fecha: fila.fecha,
    proveedor_nombre: prov?.nombre ?? 'Proveedor',
    resultado,
    tono: TONO[resultado],
    texto,
    detalle,
    notas,
    porAdmin: !!fila.finalizada_por_admin,
  };
}

/** Los filtros de arriba del historial, en este orden. */
export type FiltroHistorial = 'todos' | Exclude<Resultado, 'en_curso'>;
export const FILTROS: { clave: FiltroHistorial; texto: string }[] = [
  { clave: 'todos', texto: 'Todos' },
  { clave: 'bien', texto: 'Bien' },
  { clave: 'diferencias', texto: 'Con diferencias' },
  { clave: 'no_vino', texto: 'No vino' },
  { clave: 'sin_cerrar', texto: 'Sin cerrar' },
];

/** Cuántos pedidos hay de cada filtro. */
export function contarResultados(pedidos: PedidoHistorial[]): Record<FiltroHistorial, number> {
  const c: Record<FiltroHistorial, number> = { todos: pedidos.length, bien: 0, diferencias: 0, no_vino: 0, sin_cerrar: 0 };
  for (const p of pedidos) if (p.resultado !== 'en_curso') c[p.resultado]++;
  return c;
}

export function filtrarHistorial(pedidos: PedidoHistorial[], filtro: FiltroHistorial, busqueda: string): PedidoHistorial[] {
  return pedidos.filter(
    (p) => (filtro === 'todos' || p.resultado === filtro) && coincideBusqueda(p.proveedor_nombre, busqueda),
  );
}

export interface DiaHistorial {
  fecha: string;
  titulo: string;
  subtitulo: string;
  pedidos: PedidoHistorial[];
}

/** Un grupo por día, del más nuevo al más viejo; dentro del día, por proveedor. */
export function agruparHistorial(pedidos: PedidoHistorial[], hoy: string = hoyISO()): DiaHistorial[] {
  const porDia = new Map<string, PedidoHistorial[]>();
  for (const p of pedidos) porDia.set(p.fecha, [...(porDia.get(p.fecha) ?? []), p]);
  return [...porDia.keys()]
    .sort((a, b) => b.localeCompare(a))
    .map((fecha) => {
      const titulo = etiquetaDia(fecha, hoy);
      return {
        fecha,
        titulo,
        subtitulo: titulo === 'Hoy' || titulo === 'Ayer' ? fechaLarga(fecha, hoy) : '',
        pedidos: porDia
          .get(fecha)!
          .sort((a, b) => a.proveedor_nombre.localeCompare(b.proveedor_nombre, 'es', { sensitivity: 'base' })),
      };
    });
}

/** Para el resumen de arriba: "18 de 20 llegaron bien" (sin contar lo de hoy que sigue abierto). */
export function frasePeriodo(c: Record<FiltroHistorial, number>): string {
  const cerrados = c.bien + c.diferencias + c.no_vino + c.sin_cerrar;
  if (cerrados === 0) return 'Todavía no hay pedidos terminados en estos días';
  return `${c.bien} de ${cerrados} ${c.bien === 1 ? 'llegó' : 'llegaron'} bien`;
}
