/**
 * Capablanca C1b (command #76): game results (src/logic/capablanca/result.ts) = Fairy-Stockfish's decisions for capablanca / caparandom. Spec:
 * CAPABLANCA_SPEC.md section 7. The insufficient-material table repeats, on the 10 x 8 board, every case of Fairy-Stockfish's test.py `variant_positions`
 * ["chess"] (the same has_insufficient_material function decides capablanca), plus the archbishop / chancellor cases worked out from src/apiutil.h.
 */
import { describe, expect, it } from 'vitest';
import {
  CAPABLANCA_START,
  applyMove,
  capablancaGameResult,
  capablancaInsufficientMaterial,
  parseCapablancaFen,
  type CapablancaPosition,
} from '../capablanca';

const at = (fen: string): CapablancaPosition => parseCapablancaFen(fen);
const both = (fen: string): [boolean, boolean] => [capablancaInsufficientMaterial(at(fen), 'w'), capablancaInsufficientMaterial(at(fen), 'b')];
/** Every position of a game from `start` through `moves`. */
const game = (start: string, moves: string[]): CapablancaPosition[] => {
  const out = [at(start)];
  for (const m of moves) out.push(applyMove(out[out.length - 1], m));
  return out;
};

describe('insufficient material (has_insufficient_material per side: [White, Black])', () => {
  it('Fairy-Stockfish test.py chess cases, on the 10 x 8 board', () => {
    expect(both(CAPABLANCA_START)).toEqual([false, false]);
    expect(both('k9/10/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, true]); // K vs K
    expect(both('k9/b9/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, true]); // K vs KB
    expect(both('k9/n9/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, true]); // K vs KN
    expect(both('k9/p9/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, false]); // K vs KP
    expect(both('k9/r9/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, false]); // K vs KR
    expect(both('k9/q9/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, false]); // K vs KQ
    expect(both('k9/nn8/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, false]); // K vs KNN
    expect(both('k9/bb8/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, false]); // K vs KBB, a7 + b7 = opposite colours
  });

  it('archbishop and chancellor mate alone; a pawn could promote to one', () => {
    expect(both('k9/a9/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, false]);
    expect(both('k9/c9/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, false]);
    expect(both('k9/10/10/10/10/10/P9/K9 w - - 0 1')).toEqual([false, true]);
  });

  it('bishops: same colour (both sides counted) is insufficient, any other piece on the board makes it sufficient', () => {
    expect(both('k9/b1b7/10/10/10/10/10/K9 w - - 0 1')).toEqual([true, true]); // a7 + c7: same colour
    expect(both('k9/b9/10/10/10/10/10/K1B7 w - - 0 1')).toEqual([true, true]); // KB vs KB: a7 (file 0 + rank index 6, even = dark) and c1 (2 + 0, dark)
    expect(both('k9/b9/10/10/10/10/10/KB8 w - - 0 1')).toEqual([false, false]); // a7 dark vs b1 light
    expect(both('k9/b9/10/10/10/10/10/KN8 w - - 0 1')).toEqual([false, false]); // KB vs KN
    expect(both('k9/b9/10/10/10/10/1P8/K9 w - - 0 1')).toEqual([false, false]); // a white pawn helps Black's bishop too
  });

  it('knights: a lone knight is insufficient, a second non-king piece anywhere makes it sufficient', () => {
    expect(both('k9/n9/10/10/10/10/10/KN8 w - - 0 1')).toEqual([false, false]); // KN vs KN
    expect(both('k9/n9/10/10/10/10/10/KB8 w - - 0 1')).toEqual([false, false]);
  });
});

describe('game result', () => {
  it('the start is ongoing; an empty history is refused', () => {
    expect(capablancaGameResult([at(CAPABLANCA_START)])).toEqual({ kind: 'ongoing' });
    expect(() => capablancaGameResult([])).toThrow();
  });

  it('checkmate: the side that moved wins (archbishop knight-check mate)', () => {
    const g = game('k9/10/1K8/3A6/10/10/10/10 w - - 0 1', ['d5c7']);
    expect(capablancaGameResult(g)).toEqual({ kind: 'checkmate', winner: 'w' });
  });

  it('stalemate is a draw', () => {
    expect(capablancaGameResult([at('k9/10/1Q8/10/10/10/10/K9 b - - 0 1')])).toEqual({ kind: 'stalemate' });
  });

  it('insufficient material ends the game at once (K + N vs K)', () => {
    expect(capablancaGameResult([at('k9/n9/10/10/10/10/10/K9 w - - 0 1')])).toEqual({ kind: 'insufficientMaterial' });
    expect(capablancaGameResult([at('k9/r9/10/10/10/10/10/K9 w - - 0 1')])).toEqual({ kind: 'ongoing' });
  });

  it('50-move rule: a draw at half-move clock 100, not at 99; a mate on the 100th half-move is a mate', () => {
    expect(capablancaGameResult([at('k9/r9/10/10/10/10/10/K9 w - - 99 80')])).toEqual({ kind: 'ongoing' });
    expect(capablancaGameResult(game('k9/r9/10/10/10/10/10/K9 w - - 99 80', ['a1b1']))).toEqual({ kind: 'fiftyMoves' });
    expect(capablancaGameResult(game('k9/10/1K8/3A6/10/10/10/10 w - - 99 80', ['d5c7']))).toEqual({ kind: 'checkmate', winner: 'w' });
    // a capture or a pawn move resets the clock
    const capture = game('k9/r9/10/10/10/10/10/R8K w - - 99 80', ['a1a7']);
    expect(capture[1].halfmoveClock).toBe(0);
    expect(capablancaGameResult(capture)).toEqual({ kind: 'ongoing' });
    expect(applyMove(at('k9/r9/10/10/10/10/P9/9K w - - 99 80'), 'a2a3').halfmoveClock).toBe(0);
  });

  it('threefold repetition: the third occurrence draws, the second does not', () => {
    const shuffle = ['b1c3', 'b8c6', 'c3b1', 'c6b8'];
    expect(capablancaGameResult(game(CAPABLANCA_START, [...shuffle, ...shuffle.slice(0, 3)]))).toEqual({ kind: 'ongoing' });
    expect(capablancaGameResult(game(CAPABLANCA_START, [...shuffle, ...shuffle]))).toEqual({ kind: 'threefold' });
  });

  it('repetition counts castling rights: the same placement without them is a different position', () => {
    const start = 'r4k3r/10/10/10/10/10/10/R4K3R w KQkq - 0 1';
    const walk = ['f1e1', 'f8e8', 'e1f1', 'e8f8'];
    // placement of the start occurs 3 times after 8 plies, but only twice without the rights
    expect(capablancaGameResult(game(start, [...walk, ...walk]))).toEqual({ kind: 'ongoing' });
    expect(capablancaGameResult(game(start, [...walk, ...walk, ...walk]))).toEqual({ kind: 'threefold' });
  });

  it('repetition counts the en-passant square only when Fairy-Stockfish keeps it (an enemy pawn beside the double-stepped pawn)', () => {
    // White plays d2d4 next to Black's e4 pawn: the position after it carries "d3" once; the same placement later (no ep) is different.
    const start = 'k9/10/10/10/4p5/10/3P6/K9 w - - 0 1';
    const moves = ['d2d4', 'a8b8', 'a1b1', 'b8a8', 'b1a1', 'a8b8', 'a1b1', 'b8a8', 'b1a1'];
    // after d2d4 (black to move, ep d3) and after each b1a1 (black to move, no ep): 1 + 2 = the no-ep position occurs twice only
    expect(capablancaGameResult(game(start, moves))).toEqual({ kind: 'ongoing' });
    expect(capablancaGameResult(game(start, [...moves, 'a8b8', 'a1b1', 'b8a8', 'b1a1']))).toEqual({ kind: 'threefold' });
    // with no enemy pawn beside it, the double step leaves no ep square: the same placement already counts
    const quiet = 'k9/10/10/10/10/10/3P6/K9 w - - 0 1';
    expect(capablancaGameResult(game(quiet, moves))).toEqual({ kind: 'threefold' });
  });
});
