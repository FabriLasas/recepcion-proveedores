import { describe, it, expect } from 'vitest';
import { armarFilas } from './filas';
import type { Linea } from './tipos';

function linea(texto: string, x: number, y: number, pagina = 1, alto = 20): Linea {
  return { texto, rect: { x, y, ancho: 40, alto }, pagina };
}

describe('armarFilas', () => {
  it('junta las líneas a la misma altura, ordenadas por x y unidas por dos espacios', () => {
    const filas = armarFilas([
      linea('10,00', 260, 100),
      linea('TOMATE PERITA', 10, 100),
      linea('KG', 200, 100),
    ]);
    expect(filas).toEqual([{ texto: 'TOMATE PERITA  KG  10,00', pagina: 1, indice: 0 }]);
  });

  it('dos líneas separadas verticalmente son dos filas, ordenadas por y', () => {
    const filas = armarFilas([linea('LECHUGA', 10, 140), linea('TOMATE', 10, 100)]);
    expect(filas).toEqual([
      { texto: 'TOMATE', pagina: 1, indice: 0 },
      { texto: 'LECHUGA', pagina: 1, indice: 1 },
    ]);
  });

  it('páginas distintas no se mezclan y el índice es correlativo entre páginas', () => {
    const filas = armarFilas([
      linea('DOS', 10, 100, 2),
      linea('UNO', 10, 100, 1),
      linea('UNO B', 10, 200, 1),
    ]);
    expect(filas).toEqual([
      { texto: 'UNO', pagina: 1, indice: 0 },
      { texto: 'UNO B', pagina: 1, indice: 1 },
      { texto: 'DOS', pagina: 2, indice: 2 },
    ]);
  });

  it('líneas apenas desalineadas (solapan 60 %) van en la misma fila', () => {
    // Alto 20; la segunda empieza 8 más abajo: solapan 12 = 60 %.
    const filas = armarFilas([linea('PAPA', 10, 100), linea('5', 200, 108)]);
    expect(filas).toEqual([{ texto: 'PAPA  5', pagina: 1, indice: 0 }]);
  });

  it('líneas que solapan menos de la mitad (40 %) son filas distintas', () => {
    const filas = armarFilas([linea('PAPA', 10, 100), linea('5', 200, 112)]);
    expect(filas.map((f) => f.texto)).toEqual(['PAPA', '5']);
  });
});
