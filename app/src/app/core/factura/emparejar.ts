import { numerosEn, type NumeroEnTexto } from './numeros';
import type { Alias, Confianza, DatosQr, Fila, ItemEntrega, Propuesta, Unidad } from './tipos';

// Emparejado de los productos pedidos con las filas de la factura.
// Un `alta` equivocado es lo peor que puede pasar: el receptor no lo revisa.
// Por eso `alta` exige evidencia estructural (alias, nombre exacto, cuenta que cierra);
// todo lo demás queda a lo sumo en `media` y lo confirma el receptor.

const UMBRAL_ALTA = 0.75;
const UMBRAL_ENCONTRADO = 0.5;
const TOLERANCIA = 0.001;

// ---------- Normalización ----------

const DIACRITICOS = /[̀-ͯ]/g;

interface TextoNormalizado {
  texto: string;
  /** origen[i] = posición en el texto original del carácter i del normalizado. */
  origen: number[];
}

/** Tramo del texto original: [inicio, fin). */
interface Tramo {
  inicio: number;
  fin: number;
}

function normalizarConOrigen(s: string): TextoNormalizado {
  let texto = '';
  const origen: number[] = [];
  let separar = false;
  for (let i = 0; i < s.length; i++) {
    const limpio = s[i].normalize('NFD').replace(DIACRITICOS, '').toLowerCase();
    // Una tilde suelta (texto ya en NFD) desaparece sin cortar la palabra.
    for (const c of limpio) {
      if (/[a-z0-9]/.test(c)) {
        if (separar && texto.length > 0) {
          texto += ' ';
          origen.push(i);
        }
        separar = false;
        texto += c;
        origen.push(i);
      } else {
        separar = true;
      }
    }
  }
  return { texto, origen };
}

export function normalizar(s: string): string {
  return normalizarConOrigen(s).texto;
}

function aOriginal(n: TextoNormalizado, inicio: number, fin: number): Tramo {
  return { inicio: n.origen[inicio], fin: n.origen[fin - 1] + 1 };
}

interface Token {
  texto: string;
  inicio: number;
  fin: number;
}

/**
 * Tokens del texto normalizado. Un token que empieza con dígitos y sigue con letras se separa
 * en el número y las letras ("6pza" → "6" "pza", "5kg" de "1,5kg" → "5" "kg"); si las letras son una unidad
 * seguida de una palabra de columna, también se separan ("6kgc/u" → "6" "kg" "c" "u").
 */
function tokensDe(texto: string): Token[] {
  const tokens: Token[] = [];
  const agregar = (t: string, inicio: number) => tokens.push({ texto: t, inicio, fin: inicio + t.length });
  for (const m of texto.matchAll(/[a-z0-9]+/g)) {
    const inicio = m.index ?? 0;
    // También si lo que sigue mezcla letras y dígitos ("6x1kg" → "6" "x" "1" "kg", "2x6" → "2" "x" "6").
    if (!/^\d/.test(m[0])) {
      agregar(m[0], inicio);
      continue;
    }
    for (const parte of m[0].matchAll(/\d+|[a-z]+/g)) {
      const letras = parte[0];
      const k = inicio + (parte.index ?? 0);
      const unidad = /^\d/.test(letras) || esPalabraDeUnidad(letras) || PALABRAS_DE_COLUMNA.has(letras)
        ? undefined
        : [...UNIDADES.keys(), ...UNIDADES_SIN_TIPO].find((u) => letras.startsWith(u) && PALABRAS_DE_COLUMNA.has(letras.slice(u.length)));
      if (unidad) {
        agregar(unidad, k);
        agregar(letras.slice(unidad.length), k + unidad.length);
      } else {
        agregar(letras, k);
      }
    }
  }
  return tokens;
}

const tieneLetras = (t: string) => /[a-z]/.test(t);
const esNumerico = (t: string) => /^\d+$/.test(t);

// ---------- Unidades ----------

const UNIDADES = new Map<string, Unidad>([
  ['kg', 'kg'], ['kgs', 'kg'], ['k', 'kg'],
  ['kilo', 'kg'], ['kilos', 'kg'], ['kilogramo', 'kg'], ['kilogramos', 'kg'],
  ['g', 'g'], ['gr', 'g'], ['grs', 'g'], ['gramo', 'g'], ['gramos', 'g'],
  ['u', 'unidad'], ['un', 'unidad'], ['unid', 'unidad'], ['unidad', 'unidad'], ['unidades', 'unidad'],
  ['cj', 'caja'], ['caja', 'caja'], ['cajas', 'caja'],
  ['bulto', 'bulto'], ['bultos', 'bulto'],
  ['lt', 'litro'], ['l', 'litro'], ['lts', 'litro'], ['litro', 'litro'], ['litros', 'litro'],
  ['doc', 'docena'], ['docena', 'docena'],
]);

/** Palabras de unidad sin una `Unidad` compatible (cuentan como unidad para el nombre, no para la cantidad). */
const UNIDADES_SIN_TIPO = new Set(['ml', 'cc']);
const esPalabraDeUnidad = (t: string) => UNIDADES.has(t) || UNIDADES_SIN_TIPO.has(t);

/** Palabras de columna, nunca parte de un nombre ("C/U", "BONIF", "ESP", "IVA"…). */
const PALABRAS_DE_COLUMNA = new Set(['c', 'cu', 'bonif', 'bon', 'desc', 'dto', 'esp', 'iva', 'total', 'subtotal', 'precio', 'pu']);

function unidadDe(palabra: string): Unidad | null {
  return UNIDADES.get(normalizar(palabra)) ?? null;
}

/**
 * Unidad inmediatamente a la derecha del número ("10 KG", "10KG", "10 KG."). Es la única
 * que sirve como evidencia para `alta`: una unidad a la izquierda puede ser el final de la
 * descripción ("PAPA X KG  850,00") y quedar pegada al precio.
 */
function unidadADerecha(texto: string, n: NumeroEnTexto): Unidad | null {
  const derecha = /^[\s.]*(\p{L}+)/u.exec(texto.slice(n.fin));
  return derecha ? unidadDe(derecha[1]) : null;
}

/**
 * Unidad pegada al número (a ≤ 1 token): la palabra de al lado, a la derecha o a la izquierda.
 * Una unidad que ya sigue a otro número es de ese número: en "3 KG 10,00" el KG es del 3.
 */
function unidadPegada(texto: string, n: NumeroEnTexto): Unidad | null {
  const porDerecha = unidadADerecha(texto, n);
  if (porDerecha) return porDerecha;
  const izquierda = /(\p{L}+)[\s.]*$/u.exec(texto.slice(0, n.inicio));
  if (!izquierda) return null;
  const porIzquierda = unidadDe(izquierda[1]);
  const antes = texto.slice(0, izquierda.index);
  // "C/U" (cada unidad) es una columna, no la unidad del precio que sigue.
  if (!porIzquierda || /\d[\s.]*$/.test(antes) || /(^|[^\p{L}])c\s*\/\s*$/iu.test(antes)) return null;
  return porIzquierda;
}

/**
 * Número de presentación, no de cantidad: después de una "x" ("X 24", "X24") o
 * parte de una fracción ("1/2 KG").
 */
function esPresentacion(texto: string, n: NumeroEnTexto): boolean {
  const antes = texto.slice(0, n.inicio);
  const despues = texto.slice(n.fin);
  return (
    // La "x" puede venir pegada a un número ("6X1KG", "2X6"), pero no a una palabra.
    /(^|[^\p{L}])[x×]\s*$/iu.test(antes) ||/\d\s*\/\s*$/.test(antes) || /^\s*\/\s*\d/.test(despues)
  );
}

/** Palabras del nombre: tokens con letras que no son unidades ni "x". */
function palabrasDeNombre(tokens: string[]): string[] {
  return tokens.filter((t) => tieneLetras(t) && t !== 'x' && !UNIDADES.has(t));
}

// ---------- Parecido ----------

function trigramas(s: string): Set<string> {
  const t = ` ${s} `;
  const r = new Set<string>();
  for (let i = 0; i + 3 <= t.length; i++) r.add(t.slice(i, i + 3));
  return r;
}

function dice(a: string, b: string): number {
  const ta = trigramas(a);
  const tb = trigramas(b);
  let comunes = 0;
  for (const t of ta) if (tb.has(t)) comunes++;
  return (2 * comunes) / (ta.size + tb.size);
}

const tieneTresLetras = (t: string) => /^[a-z]{3,}$/.test(t);

interface Parecido {
  puntaje: number;
  /** Mejor Dice de la ventana: desempata puntajes iguales. */
  dice: number;
  /** Tokens de la fila que coincidieron con el nombre (en el texto original). */
  tramos: Tramo[];
}

function parecidoDetallado(producto: string, fila: TextoNormalizado): Parecido {
  // Las ventanas de Dice usan solo tokens con letras (la cantidad nunca entra en la ventana).
  const delProductoConLetras = normalizar(producto).split(' ').filter(tieneLetras);
  const conLetras = tokensDe(fila.texto).filter((t) => tieneLetras(t.texto));
  if (delProductoConLetras.length === 0 || conLetras.length === 0) return { puntaje: 0, dice: 0, tramos: [] };
  const p = delProductoConLetras.join(' ');
  const enOriginal = (ts: Token[]) => ts.map((t) => aOriginal(fila, t.inicio, t.fin));

  // (a) Dice de trigramas contra la ventana de la fila con el mismo número de tokens.
  const ancho = Math.min(delProductoConLetras.length, conLetras.length);
  let mejorDice = -1;
  let ventanaDice: Token[] = [];
  for (let i = 0; i + ancho <= conLetras.length; i++) {
    const ventana = conLetras.slice(i, i + ancho);
    const d = dice(p, ventana.map((t) => t.texto).join(' '));
    if (d > mejorDice) {
      mejorDice = d;
      ventanaDice = ventana;
    }
  }

  // (b) Abreviaturas: tokens del producto con un token de la fila igual o prefijo de él
  // (la factura abrevia: "TOM" → "tomate"). Nunca al revés: "Pan" no es PANCETA.
  const delProducto = delProductoConLetras.filter(tieneTresLetras);
  const deLaFila = conLetras.filter((t) => tieneTresLetras(t.texto));
  const encontrados: Token[] = [];
  for (const t of delProducto) {
    const r = deLaFila.find((f) => t.startsWith(f.texto));
    if (r) encontrados.push(r);
  }
  const fraccion = delProducto.length > 0 ? encontrados.length / delProducto.length : 0;

  if (fraccion > mejorDice) return { puntaje: fraccion, dice: mejorDice, tramos: enOriginal(encontrados) };
  return { puntaje: mejorDice, dice: mejorDice, tramos: enOriginal(ventanaDice) };
}

export function parecido(producto: string, fila: string): number {
  return parecidoDetallado(producto, normalizarConOrigen(fila)).puntaje;
}

// ---------- Verificaciones ----------

export function esFactura(texto: string, qr: DatosQr | null): boolean {
  return qr !== null || /factura|remito|comprobante/i.test(texto);
}

export function cuitCoincide(cuitProveedor: string | null, qr: DatosQr | null, texto: string): boolean | null {
  const cuit = (cuitProveedor ?? '').replace(/\D/g, '');
  if (!cuit) return null;
  if (qr) return String(qr.cuit).replace(/\D/g, '') === cuit;
  // Sin QR nunca `false`: el CUIT que aparece puede ser el del propio negocio.
  if (cuit.length !== 11) return null;
  const guion = '\\s*[-–]?\\s*';
  const patron = new RegExp(`(?<!\\d)${cuit.slice(0, 2)}${guion}${cuit.slice(2, 10)}${guion}${cuit.slice(10)}(?!\\d)`);
  return patron.test(texto) ? true : null;
}

// ---------- Confianza ----------

const ORDEN_CONFIANZA: Record<Confianza, number> = { baja: 0, media: 1, alta: 2 };

function menor(a: Confianza, b: Confianza): Confianza {
  return ORDEN_CONFIANZA[a] <= ORDEN_CONFIANZA[b] ? a : b;
}

/** Fracción de las palabras del nombre de la fila que cubre el producto (igual o abreviada). */
function cobertura(producto: string, fila: TextoNormalizado): number {
  const deLaFila = palabrasDeNombre(fila.texto.split(' '));
  if (deLaFila.length === 0) return 0;
  const delProducto = palabrasDeNombre(normalizar(producto).split(' '));
  const cubiertas = deLaFila.filter((r) =>
    delProducto.some((t) => t === r || (r.length >= 3 && t.startsWith(r))),
  );
  return cubiertas.length / deLaFila.length;
}

/**
 * El nombre es exactamente el de la fila: las mismas palabras de nombre, ni más ni menos, y cada
 * palabra de solo dígitos del producto está tal cual en la fila ("000" no es "0000"). También al
 * revés, cada palabra de solo dígitos del nombre en la fila está en el producto ("Harina" no es HARINA 0000).
 */
function nombreExacto(producto: string, fila: TextoNormalizado, filaTexto: string, digitosDeItems: ReadonlySet<string>): boolean {
  const deLaFila = new Set(palabrasDeNombre(fila.texto.split(' ')));
  const delProducto = new Set(palabrasDeNombre(normalizar(producto).split(' ')));
  if (delProducto.size === 0) return false;
  const digitosDeLaFila = new Set(tokensDe(fila.texto).map((t) => t.texto).filter(esNumerico));
  const digitosOk = tokensDe(normalizar(producto)).every((t) => !esNumerico(t.texto) || digitosDeLaFila.has(t.texto));
  return (
    digitosOk &&
    numerosDeLaFilaEnNombre(producto, filaTexto, digitosDeItems) &&
    [...delProducto].every((t) => deLaFila.has(t)) &&
    [...deLaFila].every((r) => delProducto.has(r))
  );
}

/** Las palabras de solo dígitos de un nombre de producto ("Harina 0000 25kg" → 0000, 25). */
function digitosDeNombre(nombre: string): Set<string> {
  return new Set(tokensDe(normalizar(nombre)).map((t) => t.texto).filter(esNumerico));
}

/**
 * Las palabras de solo dígitos del nombre en la fila, tal cual: las que quedan en la clave
 * (códigos, presentaciones y números entre las palabras; nunca la cantidad) desde la primera palabra con
 * letras. Lo que está antes de la primera palabra es la columna de código o el número de renglón, salvo
 * que sea igual a un número del nombre de algún producto de la entrega ("0451 LAVANDINA" con
 * "Lavandina 0451" pedida): entonces es parte del nombre.
 */
function digitosDelNombreDeFila(filaTexto: string, digitosDeItems: ReadonlySet<string>): string[] {
  const clave = nombreEnFila(filaTexto)?.clave ?? [];
  const primera = clave.findIndex(tieneLetras);
  if (primera < 0) return [];
  const tokens = tokensDe(normalizarConOrigen(filaTexto).texto);
  const primeraEnFila = tokens.findIndex((t) => tieneLetras(t.texto));
  const delantera = tokens
    .slice(0, Math.max(primeraEnFila, 0))
    .map((t) => t.texto)
    .filter((t) => esNumerico(t) && digitosDeItems.has(t));
  return [...delantera, ...clave.slice(primera + 1).filter(esNumerico)];
}

/** Cada palabra de solo dígitos del nombre en la fila está en el nombre del producto. */
function numerosDeLaFilaEnNombre(nombre: string, filaTexto: string, digitosDeItems: ReadonlySet<string>): boolean {
  const delProducto = digitosDeNombre(nombre);
  return digitosDelNombreDeFila(filaTexto, digitosDeItems).every((d) => delProducto.has(d));
}

/**
 * Desempate: cuántos números coinciden en los dos sentidos (los del producto que están en la fila,
 * como palabra, y los del nombre en la fila que están en el producto). Más es mejor.
 */
function digitosEnComun(nombre: string, filaTexto: string, digitosDeItems: ReadonlySet<string>): number {
  const delProducto = digitosDeNombre(nombre);
  const deLaFila = new Set(tokensDe(normalizarConOrigen(filaTexto).texto).map((t) => t.texto).filter(esNumerico));
  const delNombreEnFila = new Set(digitosDelNombreDeFila(filaTexto, digitosDeItems));
  let n = 0;
  for (const d of delProducto) if (deLaFila.has(d)) n++;
  for (const d of delNombreEnFila) if (delProducto.has(d)) n++;
  return n;
}

/** Los números como texto (con la coma decimal como punto): "000" no es "0000", aunque valgan lo mismo. */
function numerosComoTexto(texto: string): string[] {
  return numerosEn(texto).map((n) => texto.slice(n.inicio, n.fin).replace(/,/g, '.'));
}

/** Todos los números del nombre del producto están, como texto, en la fila. */
function numerosDelNombreEnFila(nombre: string, filaTexto: string): boolean {
  const deLaFila = numerosComoTexto(filaTexto);
  return numerosComoTexto(nombre).every((n) => deLaFila.includes(n));
}

/**
 * Confianza del nombre: `alta` solo por alias o nombre exacto; si no, `media`.
 * Si el nombre del producto trae números ("Coca Cola 2.25") y alguno no está en la fila,
 * tampoco pasa de `media` (otra variante).
 */
function confianzaDelNombre(
  nombre: string,
  fila: TextoNormalizado,
  filaTexto: string,
  porAlias: boolean,
  digitosDeItems: ReadonlySet<string>,
): Confianza {
  const base: Confianza = porAlias || nombreExacto(nombre, fila, filaTexto, digitosDeItems) ? 'alta' : 'media';
  return numerosDelNombreEnFila(nombre, filaTexto) ? base : menor(base, 'media');
}

// ---------- Cantidad de una fila (paso 4) ----------

export interface CantidadDeFila {
  cantidad: number | null;
  confianza: Confianza;
}

const lecturas = (n: NumeroEnTexto) => (n.ambiguo ? [n.valor, n.valor / 1000] : [n.valor]);

/**
 * Paso 4. Candidatos: ni códigos, ni números dentro del nombre (o iguales a los del
 * nombre del producto), ni números de presentación. `pedida` = null para las filas extra
 * del paso 3, que no usan "igual a lo pedido". `unidad` = la del item: un número pegado
 * a otra unidad nunca es `alta`.
 */
function cantidadConTramos(
  fila: Fila,
  tramos: Tramo[],
  nombreProducto: string,
  pedida: number | null,
  unidad: Unidad,
  nombre: Confianza,
): CantidadDeFila {
  const texto = fila.texto;
  // Un número dentro de los tramos del nombre es parte de él (con un alias, los tramos son solo lo
  // que quedó en la clave, así que la cantidad nunca queda adentro).
  const candidatos = numerosEn(texto).filter(
    (n) =>
      !n.pareceCodigo &&
      !tramos.some((t) => n.inicio < t.fin && n.fin > t.inicio) &&
      !esPresentacion(texto, n),
  );
  for (const delNombre of numerosEn(nombreProducto)) {
    const k = candidatos.findIndex((c) => Math.abs(c.valor - delNombre.valor) <= TOLERANCIA);
    if (k >= 0) candidatos.splice(k, 1);
  }

  const igualAPedida = (n: NumeroEnTexto) =>
    pedida === null ? undefined : lecturas(n).find((v) => Math.abs(v - pedida) <= TOLERANCIA);
  const unidadDistinta = (n: NumeroEnTexto) => {
    const u = unidadADerecha(texto, n);
    return u !== null && u !== unidad;
  };
  const unico = (n: NumeroEnTexto): CantidadDeFila => {
    const igual = igualAPedida(n);
    if (igual !== undefined) {
      return { cantidad: igual, confianza: unidadDistinta(n) ? menor(nombre, 'media') : nombre };
    }
    return { cantidad: n.valor, confianza: n.ambiguo ? 'baja' : menor(nombre, 'media') };
  };

  // 1. Cuenta que cierra: a × b ≈ total, con el total después de los dos factores.
  //    Los factores pueden venir en cualquier orden (cantidad·precio o precio·cantidad).
  //    Solo da `alta` un único factor con una unidad compatible con la del item a su derecha,
  //    y solo si es el primero de los dos en la fila; si no, se elige (igual a lo pedido, con
  //    su unidad a la derecha, el primero) y queda `media`.
  const ternas: CantidadDeFila[] = [];
  for (let a = 0; a < candidatos.length; a++) {
    for (let b = a + 1; b < candidatos.length; b++) {
      for (let c = b + 1; c < candidatos.length; c++) {
        const cierres: [number, number][] = [];
        for (const ra of lecturas(candidatos[a])) {
          for (const rb of lecturas(candidatos[b])) {
            const cierra = lecturas(candidatos[c]).some((rt) => Math.abs(ra * rb - rt) <= Math.max(0.01 * rt, 0.02));
            if (cierra) cierres.push([ra, rb]);
          }
        }
        if (cierres.length === 0) continue;
        // El valor de cada factor es una lectura que cierra la cuenta (la igual a lo pedido si
        // hay). Si otra lectura del número ambiguo es la igual a lo pedido ("2.000" que cierra
        // como 2000 con pedida 2), o cierran las dos, no pasa de `media`.
        const factores = [candidatos[a], candidatos[b]].map((n, k) => {
          const cierran = cierres
            .map((r) => r[k])
            .filter((v, i, vs) => vs.findIndex((o) => Math.abs(o - v) <= TOLERANCIA) === i);
          const igual = pedida === null ? undefined : cierran.find((v) => Math.abs(v - pedida) <= TOLERANCIA);
          const enmascarada = igualAPedida(n) !== undefined && (igual === undefined || cierran.length > 1);
          return { n, v: igual ?? cierran[0], igual: igual !== undefined, enmascarada };
        });
        const conSuUnidad = factores.filter((f) => unidadADerecha(texto, f.n) === unidad);
        // Solo el primer factor de la fila: en "10  850,00 KG  8.500,00" el KG es del precio.
        if (conSuUnidad.length === 1 && conSuUnidad[0] === factores[0]) {
          const f = conSuUnidad[0];
          ternas.push({ cantidad: f.v, confianza: f.enmascarada ? menor(nombre, 'media') : nombre });
        } else {
          const elegido = factores.find((f) => f.igual) ?? conSuUnidad[0] ?? factores[0];
          ternas.push({ cantidad: elegido.v, confianza: menor(nombre, 'media') });
        }
      }
    }
  }
  if (ternas.length > 0) {
    const distintas = ternas.filter(
      (t, i) => ternas.findIndex((o) => Math.abs((o.cantidad ?? 0) - (t.cantidad ?? 0)) <= TOLERANCIA) === i,
    );
    if (distintas.length === 1) {
      return { cantidad: distintas[0].cantidad, confianza: ternas.map((t) => t.confianza).reduce(menor) };
    }
    const igual =
      pedida === null ? undefined : distintas.find((t) => Math.abs((t.cantidad ?? 0) - pedida) <= TOLERANCIA);
    return { cantidad: (igual ?? distintas[0]).cantidad, confianza: menor(nombre, 'media') };
  }

  // 2. Un solo candidato.
  if (candidatos.length === 1) return unico(candidatos[0]);

  // 3. Un solo candidato pegado a una unidad: queda otro número sin explicar, nunca `alta`.
  const pegados = candidatos.filter((n) => unidadPegada(texto, n) !== null);
  if (pegados.length === 1) {
    const r = unico(pegados[0]);
    return { cantidad: r.cantidad, confianza: menor(r.confianza, 'media') };
  }

  // 4. Reglas anteriores, sin pasar de `media`.
  for (const n of candidatos) {
    const igual = igualAPedida(n);
    if (igual !== undefined) return { cantidad: igual, confianza: menor(nombre, 'media') };
  }
  if (pegados.length > 0) {
    const n = pegados[0];
    return { cantidad: n.valor, confianza: n.ambiguo ? 'baja' : menor(nombre, 'media') };
  }
  if (candidatos.length > 0) return { cantidad: candidatos[0].valor, confianza: 'baja' };
  return { cantidad: null, confianza: 'baja' };
}

/**
 * Paso 4 suelto, para cuando el receptor elige el renglón a mano: los tokens del nombre
 * salen del parecido (solo si llega a "encontrado"; si no, no se descarta ningún número).
 */
export function cantidadDeFila(item: ItemEntrega, fila: Fila, confianzaNombre: Confianza): CantidadDeFila {
  const p = parecidoDetallado(item.nombre, normalizarConOrigen(fila.texto));
  const tramos = p.puntaje >= UMBRAL_ENCONTRADO ? p.tramos : [];
  return cantidadConTramos(fila, tramos, item.nombre, item.cantidad_pedida, item.unidad, confianzaNombre);
}

// ---------- Propuesta ----------

interface Coincidencia {
  puntaje: number;
  porAlias: boolean;
  /** Quedó en la clave un número suelto (no código, no presentación, no del nombre) → a lo sumo media. */
  numeroEnAlias: boolean;
  /**
   * Desempates: los números del nombre del producto están en la fila, los del nombre en la fila
   * están en el producto, cobertura, Dice.
   */
  numerosDelNombre: boolean;
  numerosDeLaFila: boolean;
  /** Números que coinciden en los dos sentidos (desempate determinista, no depende del orden). */
  digitosEnComun: number;
  cobertura: number;
  dice: number;
  tramos: Tramo[];
}

type TipoToken = 'palabra' | 'unidad' | 'columna' | 'x' | 'numero';

interface NombreEnFila {
  /** La clave del alias: tokens normalizados. */
  clave: string[];
  /** Tramos (en el texto original) de lo que quedó en la clave: lo de adentro nunca es la cantidad. */
  tramos: Tramo[];
  /** Números sueltos que quedaron en la clave (ni código ni presentación). */
  sueltos: NumeroEnTexto[];
}

/**
 * El nombre del producto en la fila, con su clave de alias:
 *  - de la primera a la última palabra (token con letras), sin "x" ni palabras de columna;
 *  - las palabras de unidad quedan como palabras ("kg", "kilos"; "15KG" se separa en "15" "kg");
 *  - un número de presentación (después de "x", las dos partes de n/n) o un código queda siempre, esté
 *    donde esté en la fila;
 *  - un número suelto queda solo si está entre las palabras y no lo sigue una unidad o una columna (eso es
 *    la cantidad: "15 KG", "6 UN C/U").
 * Todo número que no queda en la clave es candidato a cantidad.
 */
function nombreEnFila(original: string): NombreEnFila | null {
  const n = normalizarConOrigen(original);
  const numeros = numerosEn(original);
  const tokens = tokensDe(n.texto).map((t) => {
    const orig = aOriginal(n, t.inicio, t.fin);
    let tipo: TipoToken;
    if (!tieneLetras(t.texto)) tipo = 'numero';
    else if (t.texto === 'x') tipo = 'x';
    else if (PALABRAS_DE_COLUMNA.has(t.texto)) tipo = 'columna';
    else if (esPalabraDeUnidad(t.texto)) tipo = 'unidad';
    else tipo = 'palabra';
    const numero = numeros.find((m) => m.inicio <= orig.inicio && orig.fin <= m.fin) ?? null;
    return { ...t, orig, tipo, numero };
  });
  const conLetras = tokens.map((t, i) => (t.tipo === 'numero' ? -1 : i)).filter((i) => i >= 0);
  if (conLetras.length === 0) return null;
  const desde = conLetras[0];
  const hasta = conLetras[conLetras.length - 1];

  const esFijo = (m: NumeroEnTexto) => m.pareceCodigo || esPresentacion(original, m);
  const queda = new Map<NumeroEnTexto, boolean>();
  for (let i = 0; i < tokens.length; i++) {
    const m = tokens[i].numero;
    if (!m || queda.has(m) || tokens[i].tipo !== 'numero') continue;
    let ultimo = i;
    while (ultimo + 1 < tokens.length && tokens[ultimo + 1].numero === m && tokens[ultimo + 1].tipo === 'numero') ultimo++;
    const siguiente = tokens[ultimo + 1]?.tipo;
    const adentro = i > desde && ultimo < hasta;
    queda.set(m, esFijo(m) || (adentro && siguiente !== 'unidad' && siguiente !== 'columna'));
  }

  const clave: string[] = [];
  const tramos: Tramo[] = [];
  for (const t of tokens) {
    if (t.tipo === 'x' || t.tipo === 'columna') continue;
    if (t.tipo === 'numero') {
      if (t.numero ? queda.get(t.numero) : false) {
        clave.push(t.texto);
        tramos.push(t.orig);
      }
      continue;
    }
    clave.push(t.texto);
    tramos.push(t.orig);
  }
  if (!clave.some(tieneLetras)) return null;
  const sueltos = [...queda.entries()].filter(([m, q]) => q && !esFijo(m)).map(([m]) => m);
  return { clave, tramos, sueltos };
}

/**
 * La clave de alias de una fila. La usan el guardado (`textoAlias`) y la
 * búsqueda (la fila se compara con el alias guardado, que ya es una clave), así no se separan.
 */
export function claveAlias(texto: string): string[] {
  return nombreEnFila(texto)?.clave ?? [];
}

function coincidencia(
  nombre: string,
  fila: TextoNormalizado,
  filaTexto: string,
  alias: string[][],
  digitosDeItems: ReadonlySet<string>,
): Coincidencia {
  const numeros = {
    numerosDelNombre: numerosDelNombreEnFila(nombre, filaTexto),
    numerosDeLaFila: numerosDeLaFilaEnNombre(nombre, filaTexto, digitosDeItems),
    digitosEnComun: digitosEnComun(nombre, filaTexto, digitosDeItems),
  };
  // El alias vale solo si la clave de la fila es exactamente el alias guardado.
  const enFila = alias.length ? nombreEnFila(filaTexto) : null;
  if (enFila) {
    for (const a of alias) {
      if (a.length === enFila.clave.length && a.every((t, k) => enFila.clave[k] === t)) {
        const delNombre = numerosEn(nombre);
        const numeroEnAlias = enFila.sueltos.some((m) => !delNombre.some((d) => Math.abs(d.valor - m.valor) <= TOLERANCIA));
        return { puntaje: 1, porAlias: true, numeroEnAlias, ...numeros, cobertura: 2, dice: 1, tramos: enFila.tramos };
      }
    }
  }
  const p = parecidoDetallado(nombre, fila);
  return {
    puntaje: p.puntaje,
    porAlias: false,
    numeroEnAlias: false,
    ...numeros,
    cobertura: cobertura(nombre, fila),
    dice: p.dice,
    tramos: p.tramos,
  };
}

const redondear = (n: number) => Math.round(n * 1000) / 1000;

export function proponer(items: ItemEntrega[], filas: Fila[], alias: Alias[]): Propuesta[] {
  const aliasPorProducto = new Map<string, string[][]>();
  for (const a of alias) {
    // El alias guardado ya es una clave (`textoAlias`): se compara tal cual. Volver a pasarlo por
    // `claveAlias` no da lo mismo ("x 1" ya no tiene la "x" que lo hacía presentación).
    const t = normalizar(a.texto).split(' ').filter(Boolean);
    if (t.length === 0) continue;
    aliasPorProducto.set(a.producto_id, [...(aliasPorProducto.get(a.producto_id) ?? []), t]);
  }

  // Paso 1: puntaje de cada item contra cada fila. Los números de los nombres de toda la entrega
  // dicen si un número antes de la primera palabra es parte del nombre o la columna de código.
  const digitosDeItems = new Set(items.flatMap((it) => [...digitosDeNombre(it.nombre)]));
  const normalizadas = filas.map((f) => normalizarConOrigen(f.texto));
  const tabla = items.map((it) =>
    normalizadas.map((f, j) =>
      coincidencia(it.nombre, f, filas[j].texto, aliasPorProducto.get(it.producto_id) ?? [], digitosDeItems),
    ),
  );

  // Paso 2: asignación golosa por puntaje descendente; a igual puntaje, más cobertura y más Dice.
  const pares: { i: number; j: number }[] = [];
  tabla.forEach((fila, i) =>
    fila.forEach((c, j) => {
      if (c.puntaje >= UMBRAL_ENCONTRADO) pares.push({ i, j });
    }),
  );
  const comparar = (a: { i: number; j: number }, b: { i: number; j: number }) => {
    const ca = tabla[a.i][a.j];
    const cb = tabla[b.i][b.j];
    return (
      cb.puntaje - ca.puntaje ||
      Number(cb.numerosDelNombre) - Number(ca.numerosDelNombre) ||
      Number(cb.numerosDeLaFila) - Number(ca.numerosDeLaFila) ||
      cb.digitosEnComun - ca.digitosEnComun ||
      cb.cobertura - ca.cobertura ||
      cb.dice - ca.dice ||
      a.i - b.i ||
      a.j - b.j
    );
  };
  pares.sort(comparar);

  const filasDeItem: number[][] = items.map(() => []);
  const filaTomada = filas.map(() => false);
  const principal: number[] = items.map(() => -1);
  for (const { i, j } of pares) {
    if (filasDeItem[i].length > 0 || filaTomada[j]) continue;
    filasDeItem[i].push(j);
    principal[i] = j;
    filaTomada[j] = true;
  }

  // Paso 3: filas libres muy parecidas a un item ya asignado se le suman.
  for (let j = 0; j < filas.length; j++) {
    if (filaTomada[j]) continue;
    const candidatos = items
      .map((_, i) => ({ i, j }))
      .filter(({ i }) => filasDeItem[i].length > 0 && tabla[i][j].puntaje >= UMBRAL_ALTA)
      .sort(comparar);
    if (candidatos.length === 0) continue;
    filasDeItem[candidatos[0].i].push(j);
    filaTomada[j] = true;
  }

  // Pasos 4 y 5: cantidad por fila, suma y la menor confianza.
  return items.map((it, i) => {
    if (filasDeItem[i].length === 0) {
      return { item_id: it.id, filas: [], cantidad: null, confianza: null };
    }
    const js = [...filasDeItem[i]].sort((a, b) => filas[a].indice - filas[b].indice);
    const partes = js.map((j) =>
      cantidadConTramos(
        filas[j],
        tabla[i][j].tramos,
        it.nombre,
        j === principal[i] ? it.cantidad_pedida : null,
        it.unidad,
        tabla[i][j].numeroEnAlias
          ? menor(confianzaDelNombre(it.nombre, normalizadas[j], filas[j].texto, true, digitosDeItems), 'media')
          : confianzaDelNombre(it.nombre, normalizadas[j], filas[j].texto, tabla[i][j].porAlias, digitosDeItems),
      ),
    );
    // Si una fila no trae número, el total no se puede saber.
    const cantidad = partes.some((p) => p.cantidad === null)
      ? null
      : redondear(partes.reduce((s, p) => s + (p.cantidad ?? 0), 0));
    // Varias filas sumadas nunca son `alta`.
    const confianza = partes.map((p) => p.confianza).reduce(menor);
    return {
      item_id: it.id,
      filas: js.map((j) => filas[j].indice),
      cantidad,
      confianza: js.length > 1 ? menor(confianza, 'media') : confianza,
    };
  });
}

// ---------- Renglones sin asignar ----------

export function filasSinAsignar(filas: Fila[], propuestas: Propuesta[]): Fila[] {
  const usadas = new Set(propuestas.flatMap((p) => p.filas));
  return filas.filter((f) => !usadas.has(f.indice) && numerosEn(f.texto).some((n) => !n.pareceCodigo));
}

export function extraDesdeFila(fila: Fila): { nombre: string; cantidad: number | null; unidad: Unidad | null } {
  const texto = fila.texto;
  const numeros = numerosEn(texto).filter((n) => !n.pareceCodigo && !esPresentacion(texto, n));
  const pegado = numeros.find((n) => unidadPegada(texto, n) !== null);
  const elegido = pegado ?? numeros[0] ?? null;

  const palabras = texto
    .replace(/\d+(?:[.,]\d+)*/g, ' ')
    .split(/\s+/)
    .filter((p) => /[\p{L}\p{N}]/u.test(p));
  const unidad = pegado
    ? unidadPegada(texto, pegado)
    : (palabras.map(unidadDe).find((u) => u !== null) ?? null);

  const nombre = palabras.filter((p) => unidadDe(p) === null).join(' ').toLowerCase();
  return {
    nombre: nombre.charAt(0).toUpperCase() + nombre.slice(1),
    cantidad: elegido ? elegido.valor : null,
    unidad,
  };
}
