// Números en formato argentino: punto de miles, coma decimal.

export interface NumeroParseado {
  valor: number;
  /** "1.500" puede ser mil quinientos o uno coma cinco: se asume mil quinientos. */
  ambiguo: boolean;
}

export interface NumeroEnTexto extends NumeroParseado {
  inicio: number;
  fin: number;
  /** Parece un código (EAN, código de artículo) y no una cantidad. */
  pareceCodigo: boolean;
}

const GRUPOS_DE_MILES = /^\d{1,3}(\.\d{3})+$/;

export function parsearNumeroAr(s: string): NumeroParseado | null {
  if (!/^\d+([.,]\d+)*$/.test(s)) return null;

  const tieneComa = s.includes(',');
  const tienePunto = s.includes('.');

  if (tieneComa && tienePunto) {
    // El último separador es el decimal; el otro agrupa miles.
    const ultimaComa = s.lastIndexOf(',');
    const ultimoPunto = s.lastIndexOf('.');
    const [decimal, miles] = ultimaComa > ultimoPunto ? [',', '.'] : ['.', ','];
    const partes = s.split(decimal);
    if (partes.length !== 2) return null;
    const entera = partes[0];
    const gruposOk = entera
      .split(miles)
      .every((g, i) => (i === 0 ? /^\d{1,3}$/.test(g) : /^\d{3}$/.test(g)));
    if (!gruposOk) return null;
    return { valor: Number(entera.split(miles).join('') + '.' + partes[1]), ambiguo: false };
  }

  if (tieneComa) {
    const partes = s.split(',');
    if (partes.length !== 2) return null;
    return { valor: Number(partes[0] + '.' + partes[1]), ambiguo: false };
  }

  if (tienePunto) {
    const partes = s.split('.');
    if (partes.length > 2) {
      // Varios puntos: solo vale como miles ("1.234.567").
      return GRUPOS_DE_MILES.test(s) ? { valor: Number(partes.join('')), ambiguo: false } : null;
    }
    const [entera, decimales] = partes;
    if (decimales.length === 3 && /^[1-9]\d{0,2}$/.test(entera)) {
      return { valor: Number(entera + decimales), ambiguo: true };
    }
    return { valor: Number(s), ambiguo: false };
  }

  return { valor: Number(s), ambiguo: false };
}

function parecePorCodigo(token: string): boolean {
  if (/^0\d/.test(token)) return true;
  return /^\d{7,}$/.test(token);
}

export function numerosEn(texto: string): NumeroEnTexto[] {
  const resultado: NumeroEnTexto[] = [];
  for (const m of texto.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const parseado = parsearNumeroAr(m[0]);
    if (!parseado) continue;
    const inicio = m.index ?? 0;
    resultado.push({
      ...parseado,
      inicio,
      fin: inicio + m[0].length,
      pareceCodigo: parecePorCodigo(m[0]),
    });
  }
  return resultado;
}
