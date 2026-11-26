// Tipos compartidos del núcleo de lectura de facturas (sin dependencias de Angular).

export type Unidad = 'kg' | 'g' | 'unidad' | 'caja' | 'bulto' | 'litro' | 'docena';
export type Confianza = 'alta' | 'media' | 'baja';

export interface Rect {
  x: number;
  y: number;
  ancho: number;
  alto: number;
}

export interface Linea {
  texto: string;
  rect: Rect;
  pagina: number;
}

export interface Fila {
  texto: string;
  pagina: number;
  indice: number;
}

export interface DatosQr {
  cuit: string;
  ptoVta: number;
  tipoCmp: number;
  nroCmp: number;
  fecha: string;
  importe: number;
}

export interface ItemEntrega {
  id: string;
  producto_id: string;
  nombre: string;
  unidad: Unidad;
  cantidad_pedida: number;
  estado: 'pendiente' | 'ok' | 'problema';
  cantidad_recibida: number | null;
}

export interface Alias {
  producto_id: string;
  texto: string;
}

export interface Propuesta {
  item_id: string;
  filas: number[];
  cantidad: number | null;
  confianza: Confianza | null; // confianza null = no encontrado
}

export interface Confirmado {
  item_id: string;
  cantidad: number | null; // cantidad null = no está en la factura
  origen: 'auto' | 'manual';
  filas: number[];
}

export interface Extra {
  nombre: string;
  unidad: Unidad;
  cantidad: number;
  producto_id: string | null; // null = escrito a mano, no está en el catálogo
  fila: number | null; // fila = índice de la fila del OCR si salió de "Renglones sin asignar"
  origen: 'auto' | 'manual';
}

export interface Emparejado {
  confirmados: Confirmado[];
  extras: Extra[];
}

export type ResultadoRenglon = 'coincide' | 'difiere' | 'no_facturado' | 'facturado_no_recibido';

export interface ComparacionRenglon {
  item_id: string;
  nombre: string;
  unidad: Unidad;
  pedida: number;
  recibida: number;
  facturada: number | null;
  origen: 'auto' | 'manual';
  resultado: ResultadoRenglon;
}

export interface Comparacion {
  renglones: ComparacionRenglon[];
  extras: Extra[];
  cuit_coincide: boolean | null;
  es_factura: boolean;
  hay_diferencias: boolean;
}
