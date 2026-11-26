// Comparación de versiones de la app (semver mayor.menor.parche) y aviso de actualización.
import { environment } from '../../environments/environment';

/** Link fijo del instalador (bucket público `apk`, ver supabase/migrations/006_bucket_apk.sql). */
export const URL_APK = `${environment.supabaseUrl}/storage/v1/object/public/apk/RecepcionProveedores.apk`;

/** La fila única de `version_app`. */
export interface FilaVersion {
  ultima_version: string;
  obligatoria: boolean;
  notas: string | null;
}

export interface AvisoVersion {
  version: string;
  obligatoria: boolean;
  notas: string;
  url: string;
}

/** "1.2.3" → [1, 2, 3]; null si no tiene esa forma (los números no se comparan como texto: 1.10.0 > 1.9.0). */
export function parsearVersion(v: unknown): [number, number, number] | null {
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d+)\.(\d+)\.(\d+)\s*$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** -1 si a < b, 0 si son iguales (o alguna no se entiende), 1 si a > b. */
export function compararVersiones(a: unknown, b: unknown): -1 | 0 | 1 {
  const pa = parsearVersion(a);
  const pb = parsearVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * ¿Hay que avisar? Solo si la publicada es MÁS NUEVA que la instalada. Una fila rota, o una versión
 * que no se entiende, no muestra nada (mejor no avisar que bloquear la app por un dato malo).
 */
export function evaluarVersion(instalada: string, fila: FilaVersion | null | undefined): AvisoVersion | null {
  if (!fila || compararVersiones(instalada, fila.ultima_version) >= 0) return null;
  return {
    version: fila.ultima_version.trim(),
    obligatoria: fila.obligatoria === true,
    notas: (fila.notas ?? '').trim(),
    url: URL_APK,
  };
}
