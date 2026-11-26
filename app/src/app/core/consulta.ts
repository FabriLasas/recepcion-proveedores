import { ejecutar } from './errores';

/**
 * Como `ejecutar`, pero para consultas con el tipo que escribimos nosotros (el cliente de Supabase no
 * tiene los tipos de la base generados, así que no puede deducir la forma de `data`).
 */
export function consulta<T>(p: PromiseLike<{ data: unknown; error: any }>): Promise<T> {
  return ejecutar<T>(p as PromiseLike<{ data: T; error: any }>);
}
