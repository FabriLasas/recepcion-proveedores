// Clases de Tailwind que se repiten en los formularios y botones.
// Color: `marca` (naranja del logo) para acciones; `primary` (rojo) solo para problemas y errores.

export const CLASE_CAMPO =
  'w-full rounded-xl border border-stone-300 bg-white px-4 py-3.5 text-base outline-none transition focus:border-marca-500 focus:ring-2 focus:ring-marca-500/30 dark:border-stone-500/40 dark:bg-white/5';

export const CLASE_CAMPO_ERROR =
  'w-full rounded-xl border border-primary-500 bg-white px-4 py-3.5 text-base outline-none transition focus:ring-2 focus:ring-primary-500/30 dark:bg-white/5';

export const CLASE_BOTON_PRIMARIO =
  'tocable flex w-full items-center justify-center gap-2 rounded-2xl bg-marca-600 px-5 py-4 text-base font-bold text-white shadow-lg shadow-marca-600/25 disabled:opacity-50 dark:bg-marca-500';

/** Botón lleno para una acción que no tiene vuelta (descartar, cerrar sin lectura). */
export const CLASE_BOTON_PELIGRO_LLENO =
  'tocable flex w-full items-center justify-center gap-2 rounded-2xl bg-primary-700 px-5 py-4 text-base font-bold text-white shadow-lg shadow-primary-700/25 disabled:opacity-50';

export const CLASE_BOTON_SECUNDARIO =
  'tocable flex w-full items-center justify-center gap-2 rounded-2xl border border-stone-300 bg-white px-5 py-3.5 text-base font-bold disabled:opacity-50 dark:border-stone-500/40 dark:bg-white/5';

export const CLASE_BOTON_PELIGRO =
  'tocable flex w-full items-center justify-center gap-2 rounded-2xl border border-primary-500/50 px-5 py-3.5 text-base font-bold text-primary-600 disabled:opacity-50 dark:text-primary-300';

export const CLASE_TARJETA = 'rounded-2xl bg-white p-4 shadow-sm dark:bg-white/5';

/** Los tres colores de estado (ver `tonoEntrega`): chips y la franja de la izquierda de cada tarjeta. */
export const CLASE_CHIP_TONO = {
  mal: 'bg-primary-100 text-primary-800 dark:bg-primary-500/20 dark:text-primary-200',
  bien: 'bg-sage-500/15 text-sage-700 dark:bg-sage-500/25 dark:text-emerald-200',
  neutro: 'bg-stone-200 text-stone-500 dark:bg-stone-500/25',
} as const;

export const CLASE_FRANJA_TONO = {
  mal: 'border-l-4 border-primary-500',
  bien: 'border-l-4 border-sage-500',
  neutro: 'border-l-4 border-stone-300 dark:border-stone-500/40',
} as const;
