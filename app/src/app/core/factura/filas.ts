import type { Fila, Linea } from './tipos';

// Arma las filas de una tabla a partir de las líneas del OCR: las líneas que
// están a la misma altura (columnas de un mismo renglón) van juntas.

interface FilaEnArmado {
  arriba: number;
  abajo: number;
  lineas: Linea[];
}

function solapa(fila: FilaEnArmado, linea: Linea): boolean {
  const arriba = linea.rect.y;
  const abajo = linea.rect.y + linea.rect.alto;
  const solapamiento = Math.min(fila.abajo, abajo) - Math.max(fila.arriba, arriba);
  const menor = Math.min(fila.abajo - fila.arriba, linea.rect.alto);
  return solapamiento >= 0.5 * menor;
}

export function armarFilas(lineas: Linea[]): Fila[] {
  const paginas = [...new Set(lineas.map((l) => l.pagina))].sort((a, b) => a - b);
  const resultado: Fila[] = [];

  for (const pagina of paginas) {
    const deLaPagina = lineas
      .filter((l) => l.pagina === pagina)
      .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

    const enArmado: FilaEnArmado[] = [];
    for (const linea of deLaPagina) {
      const actual = enArmado[enArmado.length - 1];
      if (actual && solapa(actual, linea)) {
        actual.lineas.push(linea);
        actual.arriba = Math.min(actual.arriba, linea.rect.y);
        actual.abajo = Math.max(actual.abajo, linea.rect.y + linea.rect.alto);
      } else {
        enArmado.push({ arriba: linea.rect.y, abajo: linea.rect.y + linea.rect.alto, lineas: [linea] });
      }
    }

    for (const fila of enArmado) {
      const texto = [...fila.lineas]
        .sort((a, b) => a.rect.x - b.rect.x)
        .map((l) => l.texto.trim())
        .join('  ');
      resultado.push({ texto, pagina, indice: resultado.length });
    }
  }

  return resultado;
}
