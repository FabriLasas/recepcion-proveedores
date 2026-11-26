// Formato de números, fechas y unidades en español rioplatense (sin Intl: igual en todos los teléfonos).
import type { Unidad } from './factura/tipos';

/** 2.5 → "2,5"; 1200 → "1.200"; 0.125 → "0,125". Hasta 3 decimales (las cantidades son numeric(12,3)). */
export function formatearCantidad(n: number): string {
  return formatearNumero(n, 3, false);
}

/** 1234.5 → "1.234,50" (importes, siempre con 2 decimales). */
export function formatearImporte(n: number): string {
  return formatearNumero(n, 2, true);
}

function formatearNumero(n: number, decimales: number, fijos: boolean): string {
  if (!Number.isFinite(n)) return '—';
  const negativo = n < 0;
  const [entera, frac = ''] = Math.abs(n).toFixed(decimales).split('.');
  const miles = entera.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimal = fijos ? frac : frac.replace(/0+$/, '');
  return `${negativo ? '-' : ''}${miles}${decimal ? ',' + decimal : ''}`;
}

/** "kg", "g", "unidad(es)", "caja(s)"… según la cantidad. */
export function nombreUnidad(unidad: Unidad, cantidad = 1): string {
  const uno = Math.abs(cantidad) === 1;
  switch (unidad) {
    case 'kg':
      return 'kg';
    case 'g':
      return 'g';
    case 'unidad':
      return uno ? 'unidad' : 'unidades';
    case 'caja':
      return uno ? 'caja' : 'cajas';
    case 'bulto':
      return uno ? 'bulto' : 'bultos';
    case 'litro':
      return uno ? 'litro' : 'litros';
    case 'docena':
      return uno ? 'docena' : 'docenas';
  }
}

/** "10 kg", "1 caja", "2,5 litros". */
export function cantidadConUnidad(cantidad: number, unidad: Unidad): string {
  return `${formatearCantidad(cantidad)} ${nombreUnidad(unidad, cantidad)}`;
}

/** "2026-10-22" → "22/10/2026". */
export function formatearFechaCorta(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** Marca de tiempo ISO → "22/10 14:35" (hora del teléfono). */
export function formatearFechaHora(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
}

/** Marca de tiempo ISO → "14:35". */
export function formatearHora(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
