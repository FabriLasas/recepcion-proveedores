// Comparación pedido / recibido / facturado. Código puro, sin dependencias de Angular.

import type {
  Comparacion,
  ComparacionRenglon,
  Emparejado,
  ItemEntrega,
  ResultadoRenglon,
} from './tipos';

const TOLERANCIA = 0.001;

function iguales(a: number, b: number): boolean {
  return Math.abs(a - b) <= TOLERANCIA;
}

/** Lo recibido: lo pedido si el renglón está ok; si no, lo cargado (un faltante puede ser 0). */
function recibidaDe(item: ItemEntrega): number {
  return item.estado === 'ok' ? item.cantidad_pedida : (item.cantidad_recibida ?? 0);
}

function resultadoDe(recibida: number, facturada: number | null): ResultadoRenglon {
  if (facturada === null) {
    return recibida > TOLERANCIA ? 'no_facturado' : 'coincide';
  }
  if (iguales(recibida, facturada)) return 'coincide';
  if (iguales(recibida, 0)) return 'facturado_no_recibido';
  return 'difiere';
}

/**
 * Compara cada renglón de la entrega contra lo confirmado de la factura.
 * Un renglón sin `Confirmado` es un error de programación: la pantalla no deja llegar acá.
 */
export function comparar(
  items: ItemEntrega[],
  emparejado: Emparejado,
  cuitCoincide: boolean | null,
  esFactura: boolean,
): Comparacion {
  const renglones: ComparacionRenglon[] = items.map((item) => {
    const confirmado = emparejado.confirmados.find((c) => c.item_id === item.id);
    if (!confirmado) throw new Error(`item sin confirmar: ${item.id}`);
    const recibida = recibidaDe(item);
    const facturada = confirmado.cantidad;
    return {
      item_id: item.id,
      nombre: item.nombre,
      unidad: item.unidad,
      pedida: item.cantidad_pedida,
      recibida,
      facturada,
      origen: confirmado.origen,
      resultado: resultadoDe(recibida, facturada),
    };
  });

  const extras = [...emparejado.extras];
  const hay_diferencias =
    renglones.some((r) => r.resultado !== 'coincide') ||
    extras.length > 0 ||
    cuitCoincide === false ||
    !esFactura;

  return { renglones, extras, cuit_coincide: cuitCoincide, es_factura: esFactura, hay_diferencias };
}

/**
 * Renglones distintos de `coincide` + extras + 1 si el CUIT no coincide + 1 si no parece una factura
 * (así la cuenta del aviso de cierre coincide con `hay_diferencias`).
 * Los problemas generales y la factura `sin_lectura` los suma el trigger en SQL.
 */
export function contarDiferencias(c: Comparacion): number {
  const renglones = c.renglones.filter((r) => r.resultado !== 'coincide').length;
  return renglones + c.extras.length + (c.cuit_coincide === false ? 1 : 0) + (c.es_factura === false ? 1 : 0);
}
