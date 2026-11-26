// Cuentas de los gestos (tirar para actualizar, contador animado). Sin Angular ni DOM.

/** Hasta dónde se puede estirar la lista al tirar (px). */
export const TIRO_MAXIMO = 96;
/** Cuánto hay que tirar (ya con resistencia) para que suelte y actualice (px). */
export const TIRO_UMBRAL = 64;

/** Lo que baja la lista según cuánto se arrastró el dedo: con resistencia, hasta TIRO_MAXIMO. */
export function distanciaTiro(arrastre: number): number {
  if (arrastre <= 0) return 0;
  // Curva suave: al principio sigue al dedo y se va frenando.
  return TIRO_MAXIMO * (1 - Math.exp(-arrastre / (TIRO_MAXIMO * 1.4)));
}

export function alcanzoUmbral(distancia: number): boolean {
  return distancia >= TIRO_UMBRAL;
}

/** Valor intermedio de un contador animado (entero), con salida suave. `t` va de 0 a 1. */
export function valorAnimado(desde: number, hasta: number, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  const suave = 1 - Math.pow(1 - x, 3);
  return Math.round(desde + (hasta - desde) * suave);
}
