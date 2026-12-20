import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getBoardDimensions, getBoardSize } from '../../components/boardSize';
import {
  boardGeometry,
  cellToSquare,
  displayGrid,
  fileLabels,
  gridPixelSize,
  isLightSquare,
  parseSquare,
  rankLabels,
  squareName,
  squareToCell,
  STANDARD_BOARD,
} from '../boardGeometry';

/**
 * Capablanca C0 (command #74): the 2-player board's geometry. Every number here is a LITERAL (a test that read the geometry module's own numbers could never fail when they are wrong).
 * 8 x 8 must be exactly what the board drew before C0 (the old ChessBoard map: row = 8 - rank, col = file; Black turns both axes); 10 x 8 is the Capablanca board, files a..j.
 */
const CAPA = boardGeometry(10, 8);

describe('boardGeometry: the shape', () => {
  it('the standard board is 8 x 8 and frozen', () => {
    expect(STANDARD_BOARD).toEqual({ files: 8, ranks: 8 });
    expect(Object.isFrozen(STANDARD_BOARD)).toBe(true);
    expect(CAPA).toEqual({ files: 10, ranks: 8 });
  });

  it.each([
    [0, 8],
    [8, 0],
    [17, 8],
    [8, 17],
    [8.5, 8],
    [Number.NaN, 8],
    [8, Number.POSITIVE_INFINITY],
  ])('refuses %s x %s', (files, ranks) => {
    expect(() => boardGeometry(files, ranks)).toThrow(RangeError);
  });

  it('accepts the edges 1 and 16', () => {
    expect(boardGeometry(1, 1)).toEqual({ files: 1, ranks: 1 });
    expect(boardGeometry(16, 16)).toEqual({ files: 16, ranks: 16 });
  });
});

describe('square names', () => {
  it('8 x 8: a1..h8, nothing beyond', () => {
    expect(squareName(STANDARD_BOARD, 0, 1)).toBe('a1');
    expect(squareName(STANDARD_BOARD, 7, 8)).toBe('h8');
    expect(squareName(STANDARD_BOARD, 8, 1)).toBeNull();
    expect(squareName(STANDARD_BOARD, 0, 9)).toBeNull();
    expect(squareName(STANDARD_BOARD, -1, 1)).toBeNull();
    expect(squareName(STANDARD_BOARD, 0, 0)).toBeNull();
    expect(parseSquare(STANDARD_BOARD, 'i1')).toBeNull();
    expect(parseSquare(STANDARD_BOARD, 'h8')).toEqual({ file: 7, rank: 8 });
  });

  it('10 x 8: a1..j8; "i" and "j" are files, "k" and rank 9 are not', () => {
    expect(squareName(CAPA, 9, 8)).toBe('j8');
    expect(squareName(CAPA, 8, 1)).toBe('i1');
    expect(squareName(CAPA, 10, 1)).toBeNull();
    expect(parseSquare(CAPA, 'j8')).toEqual({ file: 9, rank: 8 });
    expect(parseSquare(CAPA, 'i1')).toEqual({ file: 8, rank: 1 });
    expect(parseSquare(CAPA, 'k1')).toBeNull();
    expect(parseSquare(CAPA, 'a9')).toBeNull();
  });

  it.each(['', 'a', '1a', 'A1', 'a0', 'a01', 'e44', ' e4', 'e4 '])('rejects the malformed name %j', (name) => {
    expect(parseSquare(CAPA, name)).toBeNull();
  });
});

describe('square <-> display cell', () => {
  it('8 x 8 is the map the board always used (White: a8 top-left, h1 bottom-right; Black: h1 top-left)', () => {
    expect(squareToCell(STANDARD_BOARD, 'a8', 'w')).toEqual({ row: 0, col: 0 });
    expect(squareToCell(STANDARD_BOARD, 'h1', 'w')).toEqual({ row: 7, col: 7 });
    expect(squareToCell(STANDARD_BOARD, 'e2', 'w')).toEqual({ row: 6, col: 4 });
    expect(squareToCell(STANDARD_BOARD, 'a1', 'b')).toEqual({ row: 0, col: 7 });
    expect(squareToCell(STANDARD_BOARD, 'h1', 'b')).toEqual({ row: 0, col: 0 });
    expect(squareToCell(STANDARD_BOARD, 'e2', 'b')).toEqual({ row: 1, col: 3 });
    expect(cellToSquare(STANDARD_BOARD, { row: 6, col: 4 }, 'w')).toBe('e2');
    expect(cellToSquare(STANDARD_BOARD, { row: 1, col: 3 }, 'b')).toBe('e2');
  });

  it('8 x 8: every square, both orientations, agrees with the pre-C0 formula (row = 8 - rank, col = file; Black: 7 - row, 7 - col)', () => {
    for (const orientation of ['w', 'b'] as const) {
      for (let file = 0; file < 8; file++) {
        for (let rank = 1; rank <= 8; rank++) {
          const square = `${String.fromCharCode(97 + file)}${rank}`;
          const row = orientation === 'b' ? 7 - (8 - rank) : 8 - rank;
          const col = orientation === 'b' ? 7 - file : file;
          expect(squareToCell(STANDARD_BOARD, square, orientation)).toEqual({ row, col });
          expect(cellToSquare(STANDARD_BOARD, { row, col }, orientation)).toBe(square);
        }
      }
    }
  });

  it('10 x 8: the corners a1 / j8 / a8 / j1, both orientations', () => {
    expect(squareToCell(CAPA, 'a1', 'w')).toEqual({ row: 7, col: 0 });
    expect(squareToCell(CAPA, 'j8', 'w')).toEqual({ row: 0, col: 9 });
    expect(squareToCell(CAPA, 'a8', 'w')).toEqual({ row: 0, col: 0 });
    expect(squareToCell(CAPA, 'j1', 'w')).toEqual({ row: 7, col: 9 });
    expect(squareToCell(CAPA, 'a1', 'b')).toEqual({ row: 0, col: 9 });
    expect(squareToCell(CAPA, 'j8', 'b')).toEqual({ row: 7, col: 0 });
    expect(squareToCell(CAPA, 'j1', 'b')).toEqual({ row: 0, col: 0 });
    expect(squareToCell(CAPA, 'e2', 'b')).toEqual({ row: 1, col: 5 });
    expect(cellToSquare(CAPA, { row: 7, col: 0 }, 'w')).toBe('a1');
    expect(cellToSquare(CAPA, { row: 0, col: 9 }, 'w')).toBe('j8');
    expect(cellToSquare(CAPA, { row: 0, col: 9 }, 'b')).toBe('a1');
    expect(cellToSquare(CAPA, { row: 7, col: 0 }, 'b')).toBe('j8');
  });

  it('10 x 8: all 80 squares round-trip in both orientations, onto 80 distinct cells', () => {
    for (const orientation of ['w', 'b'] as const) {
      const seen = new Set<string>();
      for (const square of displayGrid(CAPA, orientation).flat()) {
        const cell = squareToCell(CAPA, square, orientation);
        expect(cell).not.toBeNull();
        expect(cellToSquare(CAPA, cell!, orientation)).toBe(square);
        seen.add(`${cell!.row},${cell!.col}`);
      }
      expect(seen.size).toBe(80);
    }
  });

  it('a cell outside the grid, or a square not on the board, maps to nothing', () => {
    expect(cellToSquare(CAPA, { row: 0, col: 10 }, 'w')).toBeNull();
    expect(cellToSquare(CAPA, { row: 8, col: 0 }, 'w')).toBeNull();
    expect(cellToSquare(CAPA, { row: -1, col: 0 }, 'b')).toBeNull();
    expect(cellToSquare(STANDARD_BOARD, { row: 0, col: 8 }, 'w')).toBeNull();
    expect(cellToSquare(STANDARD_BOARD, { row: 0.5, col: 0 }, 'w')).toBeNull();
    expect(squareToCell(STANDARD_BOARD, 'j1', 'w')).toBeNull();
  });
});

describe('the drawn grid, colours and labels', () => {
  it('8 x 8 White draws a8..h8 on top and a1..h1 at the bottom; Black the reverse of both', () => {
    const white = displayGrid(STANDARD_BOARD, 'w');
    expect(white).toHaveLength(8);
    expect(white[0]).toEqual(['a8', 'b8', 'c8', 'd8', 'e8', 'f8', 'g8', 'h8']);
    expect(white[7]).toEqual(['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1']);
    const black = displayGrid(STANDARD_BOARD, 'b');
    expect(black[0]).toEqual(['h1', 'g1', 'f1', 'e1', 'd1', 'c1', 'b1', 'a1']);
    expect(black[7]).toEqual(['h8', 'g8', 'f8', 'e8', 'd8', 'c8', 'b8', 'a8']);
  });

  it('10 x 8 draws 8 rows of 10', () => {
    const white = displayGrid(CAPA, 'w');
    expect(white.map((row) => row.length)).toEqual([10, 10, 10, 10, 10, 10, 10, 10]);
    expect(white[0][9]).toBe('j8');
    expect(white[7][0]).toBe('a1');
    expect(displayGrid(CAPA, 'b')[0][0]).toBe('j1');
  });

  it('a1 is dark, h1 / j1 / a8 light, h8 / j8 dark; on 8 x 8 exactly the old (row + col) % 2 === 0 rule in both orientations', () => {
    expect(isLightSquare(STANDARD_BOARD, 'a1')).toBe(false);
    expect(isLightSquare(STANDARD_BOARD, 'h1')).toBe(true);
    expect(isLightSquare(STANDARD_BOARD, 'a8')).toBe(true);
    expect(isLightSquare(STANDARD_BOARD, 'h8')).toBe(false);
    expect(isLightSquare(CAPA, 'j1')).toBe(true);
    expect(isLightSquare(CAPA, 'j8')).toBe(false);
    expect(isLightSquare(CAPA, 'i1')).toBe(false);
    expect(isLightSquare(STANDARD_BOARD, 'j1')).toBe(false); // not on the board
    for (const orientation of ['w', 'b'] as const) {
      displayGrid(STANDARD_BOARD, orientation).forEach((row, r) => row.forEach((square, c) => expect(isLightSquare(STANDARD_BOARD, square)).toBe((r + c) % 2 === 0)));
    }
  });

  it('file labels a..h / a..j left to right for White, reversed for Black; rank labels top to bottom', () => {
    expect(fileLabels(STANDARD_BOARD, 'w')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    expect(fileLabels(CAPA, 'w')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
    expect(fileLabels(CAPA, 'b')).toEqual(['j', 'i', 'h', 'g', 'f', 'e', 'd', 'c', 'b', 'a']);
    expect(rankLabels(CAPA, 'w')).toEqual(['8', '7', '6', '5', '4', '3', '2', '1']);
    expect(rankLabels(CAPA, 'b')).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  });

  it('grid pixel size is files x ranks squares', () => {
    expect(gridPixelSize(STANDARD_BOARD, 47)).toEqual({ width: 376, height: 376 });
    expect(gridPixelSize(CAPA, 38)).toEqual({ width: 380, height: 304 });
  });
});

describe('the board, its touches and its arrows take the geometry (a scan: no 8 x 8 left in the new path)', () => {
  const read = (rel: string) => readFileSync(join(__dirname, '../../', rel), 'utf8');

  it('ChessBoard: no literal 8 / 7 for the grid, the map or the size; the geometry reaches the gestures and the arrows', () => {
    const board = read('components/ChessBoard.tsx');
    for (const gone of ['rows: 8', 'cols: 8', 'boardSize / 8', '7 - row', '7 - col', '8 - rank', 'function squareToRowCol', 'function rowColToSquare']) expect(board).not.toContain(gone);
    expect(board).toContain('rows: geometry.ranks,');
    expect(board).toContain('cols: geometry.files,');
    expect(board).toContain('rows={geometry.ranks} cols={geometry.files}');
    expect(board).toContain('geometry = STANDARD_BOARD,');
  });

  it('useBoardTouches: the grid size comes from its geometry option (default 8 x 8), never a literal', () => {
    const hook = read('components/useBoardTouches.ts');
    expect(hook).not.toContain(', 8, 8)');
    expect(hook).toContain('geometry ?? STANDARD_BOARD');
  });
});

describe('getBoardDimensions (components/boardSize.ts)', () => {
  it('8 x 8 is unchanged: the same numbers as getBoardSize at the measured sizes', () => {
    expect(getBoardDimensions(412, 915)).toEqual({ squareSize: 47, width: 376, height: 376 });
    expect(getBoardDimensions(390, 760)).toEqual({ squareSize: 38, width: 304, height: 304 });
    expect(getBoardDimensions(360, 640)).toEqual({ squareSize: 24, width: 192, height: 192 });
    expect(getBoardDimensions(1280, 1000)).toEqual({ squareSize: 50, width: 400, height: 400 });
    expect(getBoardDimensions(390)).toEqual({ squareSize: 44, width: 352, height: 352 });
    expect(getBoardSize(412, 915)).toBe(376);
  });

  it('8 x 8 equals the pre-C0 formula on a sweep of windows (floor(min(width budget, height budget) / 8), never below 24)', () => {
    const before = (w: number, h?: number): number => {
      const widthBudget = Math.min(w - 32, 400);
      const budget = h === undefined ? widthBudget : Math.min(widthBudget, h - 450);
      return Math.max(Math.floor(budget / 8), 24) * 8;
    };
    for (let w = 280; w <= 1400; w += 7) {
      expect(getBoardSize(w)).toBe(before(w));
      for (let h = 500; h <= 1400; h += 11) {
        expect(getBoardDimensions(w, h)).toEqual({ squareSize: before(w, h) / 8, width: before(w, h), height: before(w, h) });
      }
    }
  });

  it('10 x 8 fits BOTH the width (10 squares) and the height (8 squares)', () => {
    // 412 x 915: width budget 380 -> 38 per file; height budget 465 -> 58 per rank: the width decides.
    expect(getBoardDimensions(412, 915, CAPA)).toEqual({ squareSize: 38, width: 380, height: 304 });
    // 1280 x 700: width budget 400 -> 40; height budget 250 -> 31: the height decides.
    expect(getBoardDimensions(1280, 700, CAPA)).toEqual({ squareSize: 31, width: 310, height: 248 });
    // never below the minimum square
    expect(getBoardDimensions(300, 600, CAPA)).toEqual({ squareSize: 24, width: 240, height: 192 });
    expect(getBoardDimensions(412, undefined, CAPA)).toEqual({ squareSize: 38, width: 380, height: 304 });
  });
});
