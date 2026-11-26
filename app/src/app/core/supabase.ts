import { createClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';

export { ejecutar, ErrorApp } from './errores';
export type { CodigoError } from './errores';

/** Cliente único de Supabase. La sesión queda guardada en el teléfono (sigue logueado al reabrir). */
export const supabase = createClient(environment.supabaseUrl, environment.supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storageKey: 'recepcion-auth',
  },
});
