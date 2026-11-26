// Tipos del administrador: filas de la base tal como las usa la app (sin dependencias de Angular).
import type { Comparacion, DatosQr, Unidad } from './factura/tipos';

export type { Unidad };

export type EstadoEntrega = 'programada' | 'en_recepcion' | 'cerrada_ok' | 'cerrada_con_diferencias';
export type EstadoItem = 'pendiente' | 'ok' | 'problema';
export type TipoProblemaItem = 'faltante' | 'cantidad_distinta' | 'mal_estado' | 'producto_equivocado' | 'otro';
export type TipoProblemaEntrega = 'no_vino' | 'fuera_horario' | 'otro';

export const UNIDADES: readonly Unidad[] = ['kg', 'g', 'unidad', 'caja', 'bulto', 'litro', 'docena'];

export interface Proveedor {
  id: string;
  nombre: string;
  cuit: string | null;
  telefono: string | null;
  nota: string | null;
  activo: boolean;
  /** Siempre manda remito (sin factura ni QR): el cierre no pide que el papel parezca una factura. */
  llega_con_remito: boolean;
}

/** Lo que se escribe para crear (sin id) o editar (con id) un proveedor. */
export interface ProveedorEntrada {
  id?: string;
  nombre: string;
  cuit?: string | null;
  telefono?: string | null;
  nota?: string | null;
  llega_con_remito?: boolean;
}

export interface Producto {
  id: string;
  proveedor_id: string;
  nombre: string;
  unidad: Unidad;
  activo: boolean;
}

export interface ProductoEntrada {
  id?: string;
  proveedor_id: string;
  nombre: string;
  unidad: Unidad;
  activo?: boolean;
}

/** Una fila de la lista de entregas (Inicio del administrador). */
export interface EntregaResumen {
  id: string;
  fecha: string; // AAAA-MM-DD
  estado: EstadoEntrega;
  proveedor_id: string;
  proveedor_nombre: string;
  /** Renglones ya tildados (ok o con problema) y renglones totales. */
  marcados: number;
  total: number;
  conProblema: number;
  /** El admin le dejó una anotación (012). Puede faltar en listas guardadas antes de la 1.0.7. */
  tieneNota?: boolean;
  /** fecha < hoy y sin cerrar. Se calcula, no se guarda. */
  atrasada: boolean;
}

export interface ItemDetalle {
  id: string;
  producto_id: string;
  nombre: string;
  unidad: Unidad;
  cantidad_pedida: number;
  estado: EstadoItem;
  tipo_problema: TipoProblemaItem | null;
  cantidad_recibida: number | null;
  comentario: string | null;
  /** URL firmada de 1 hora, o null si no hay foto. */
  foto_url: string | null;
  marcado_por: string | null; // nombre
  marcado_en: string | null;
}

export interface ProblemaDetalle {
  id: string;
  tipo: TipoProblemaEntrega;
  comentario: string | null;
  creado_por: string | null; // nombre
  creado_en: string;
}

export interface FacturaDetalle {
  id: string;
  estado_lectura: 'leida' | 'sin_lectura';
  qr: DatosQr | null;
  /** Las páginas escaneadas, con URL firmada de 1 hora. */
  paginas_urls: string[];
  comparacion: (Comparacion & { diferencias?: number }) | null;
  creada_en: string;
}

export interface EntregaDetalle {
  id: string;
  fecha: string;
  estado: EstadoEntrega;
  comentario_cierre: string | null;
  /** Anotación del admin (012). Puede faltar en entregas guardadas en el teléfono antes de la 1.0.7. */
  nota?: string | null;
  creada_en: string;
  cerrada_en: string | null;
  cerrada_por: string | null; // nombre
  /** La cerró el admin por su cuenta (013), no el receptor. Puede faltar en entregas guardadas antes de la 1.0.8. */
  finalizada_por_admin?: boolean;
  reabierta_en: string | null;
  atrasada: boolean;
  /** `llega_con_remito` puede faltar en entregas guardadas en el teléfono antes de la versión que lo agregó. */
  proveedor: { id: string; nombre: string; cuit: string | null; telefono: string | null; llega_con_remito?: boolean };
  items: ItemDetalle[];
  problemas: ProblemaDetalle[];
  /** De la más nueva a la más vieja. */
  facturas: FacturaDetalle[];
}

export interface ItemEntradaEntrega {
  producto_id: string;
  cantidad: number;
}

export interface EntregaEntrada {
  proveedor_id: string;
  fecha: string;
  items: ItemEntradaEntrega[];
  /** Anotación del admin para el receptor (012). Vacía = sin anotación. */
  nota?: string | null;
}
