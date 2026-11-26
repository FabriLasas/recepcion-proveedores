// Zoom del visor de imágenes: acercar hacia el punto que se toca (dos dedos, doble toque, rueda del mouse)
// y moverse sin que la imagen se vaya de la pantalla. Lógica pura, sin DOM.

/** Escala y corrimiento de la imagen. El corrimiento es desde el centro del visor, en píxeles de pantalla. */
export interface Vista {
  escala: number;
  x: number;
  y: number;
}

export interface Tamano {
  ancho: number;
  alto: number;
}

export const ESCALA_MIN = 1;
export const ESCALA_MAX = 6;
/** A cuánto acerca el doble toque. */
export const ESCALA_DOBLE_TOQUE = 2.5;

export const SIN_ZOOM: Vista = { escala: 1, x: 0, y: 0 };

/**
 * Corrige la vista para que la imagen no deje bordes vacíos: en cada eje, si la imagen agrandada es más
 * grande que el visor, se puede mover hasta su borde; si es más chica, queda centrada.
 * `imagen` es lo que mide la imagen sin zoom (ajustada al visor).
 */
export function limitar(v: Vista, imagen: Tamano, visor: Tamano): Vista {
  const escala = Math.min(Math.max(v.escala, ESCALA_MIN), ESCALA_MAX);
  const libreX = Math.max(0, (imagen.ancho * escala - visor.ancho) / 2);
  const libreY = Math.max(0, (imagen.alto * escala - visor.alto) / 2);
  // `+ 0` convierte el -0 en 0 (centrada es centrada).
  return {
    escala,
    x: Math.min(Math.max(v.x, -libreX), libreX) + 0,
    y: Math.min(Math.max(v.y, -libreY), libreY) + 0,
  };
}

/**
 * Cambia la escala a `nueva` dejando quieto el punto `foco` (desde el centro del visor): lo que está bajo
 * el dedo o el mouse sigue bajo el dedo o el mouse.
 */
export function zoomEn(v: Vista, nueva: number, foco: { x: number; y: number }, imagen: Tamano, visor: Tamano): Vista {
  const escala = Math.min(Math.max(nueva, ESCALA_MIN), ESCALA_MAX);
  const k = escala / v.escala;
  return limitar({ escala, x: foco.x - (foco.x - v.x) * k, y: foco.y - (foco.y - v.y) * k }, imagen, visor);
}

/** Doble toque: sin zoom acerca hacia el punto tocado; con zoom vuelve a la imagen entera. */
export function dobleToque(v: Vista, foco: { x: number; y: number }, imagen: Tamano, visor: Tamano): Vista {
  return v.escala > 1.05 ? SIN_ZOOM : zoomEn(v, ESCALA_DOBLE_TOQUE, foco, imagen, visor);
}

/** Mover con un dedo o arrastrando el mouse. */
export function mover(v: Vista, dx: number, dy: number, imagen: Tamano, visor: Tamano): Vista {
  return limitar({ ...v, x: v.x + dx, y: v.y + dy }, imagen, visor);
}

/** Nombre de archivo para descargar: "Distribuidora Norte 2026-11-07 factura 1.jpg" sin caracteres que Android no acepta. */
export function nombreArchivo(base: string, tipo: string): string {
  const ext = tipo.includes('png') ? 'png' : tipo.includes('webp') ? 'webp' : tipo.includes('pdf') ? 'pdf' : 'jpg';
  const limpio = base
    .replace(/[\\/:*?"<>|\n\r\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${limpio || 'imagen'}.${ext}`;
}
