// Armar una entrega nueva: buscar proveedores y productos, los proveedores más usados arriba y
// "repetir la última entrega". Lógica pura, sin Angular ni red.

/** "  Pan  Pebete " → "pan pebete"; sin tildes ni mayúsculas. */
export function normalizarBusqueda(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cada palabra buscada tiene que aparecer en el nombre, en cualquier orden ("queso tybo" encuentra "Tybo queso"). */
export function coincideBusqueda(nombre: string, busqueda: string): boolean {
  const palabras = normalizarBusqueda(busqueda).split(' ').filter(Boolean);
  if (palabras.length === 0) return true;
  const n = normalizarBusqueda(nombre);
  return palabras.every((p) => n.includes(p));
}

/** Cuántas entregas tuvo cada proveedor. */
export function contarUso(filas: { proveedor_id: string }[]): Map<string, number> {
  const uso = new Map<string, number>();
  for (const f of filas) uso.set(f.proveedor_id, (uso.get(f.proveedor_id) ?? 0) + 1);
  return uso;
}

const porNombre = (a: { nombre: string }, b: { nombre: string }) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });

/**
 * Lista para elegir proveedor. Sin búsqueda: arriba los más usados (hasta `maxFrecuentes`, de más a menos
 * entregas) y abajo el resto de la A a la Z. Con búsqueda: solo los que coinciden, de la A a la Z.
 */
export function proveedoresParaElegir<T extends { id: string; nombre: string }>(
  lista: T[],
  uso: Map<string, number>,
  busqueda: string,
  maxFrecuentes = 5,
): { frecuentes: T[]; resto: T[] } {
  if (normalizarBusqueda(busqueda)) {
    return { frecuentes: [], resto: lista.filter((p) => coincideBusqueda(p.nombre, busqueda)).sort(porNombre) };
  }
  const frecuentes = lista
    .filter((p) => (uso.get(p.id) ?? 0) > 0)
    .sort((a, b) => (uso.get(b.id) ?? 0) - (uso.get(a.id) ?? 0) || porNombre(a, b))
    .slice(0, maxFrecuentes);
  const elegidos = new Set(frecuentes.map((p) => p.id));
  return { frecuentes, resto: lista.filter((p) => !elegidos.has(p.id)).sort(porNombre) };
}

/**
 * Pone en cada fila la cantidad que tuvo en la última entrega (las demás en 0). `faltan` = productos de
 * esa entrega que ya no están en el catálogo (se desactivaron): no se pueden volver a pedir.
 */
export function repetirPedido<F extends { producto: { id: string }; cantidad: number }>(
  filas: F[],
  ultima: { producto_id: string; cantidad: number }[],
): { filas: F[]; faltan: number } {
  const cantidades = new Map(ultima.map((i) => [i.producto_id, i.cantidad]));
  const ids = new Set(filas.map((f) => f.producto.id));
  return {
    filas: filas.map((f) => ({ ...f, cantidad: cantidades.get(f.producto.id) ?? 0 })),
    faltan: ultima.filter((i) => !ids.has(i.producto_id)).length,
  };
}
