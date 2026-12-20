/**
 * Capablanca C1a (command #75): perft of the 10 x 8 engine against PUBLISHED reference numbers, plus invariants that need no reference.
 *
 * Published numbers (the only ones we could read; CAPABLANCA_SPEC.md "Perft references"):
 *   Fairy-Stockfish tests/perft.sh, commit 4779441312a5ddfbee5e340ce46a6b95d23cd421
 *   https://github.com/fairy-stockfish/Fairy-Stockfish/blob/4779441312a5ddfbee5e340ce46a6b95d23cd421/tests/perft.sh
 *     capablanca startpos 4 = 805128;  embassy startpos 4 = 809539;  janus startpos 4 = 772074.
 *   Embassy and Janus use the SAME pieces (Janus's "j" is the archbishop) on other setups; in 4 plies no pawn can promote (it needs 5 moves of one side) and no side can
 *   castle (3+ pieces stand between king and rook), so their different promotion sets and castling files cannot change the count: the numbers test this engine's move
 *   generation on two more setups.
 * Depth 1 = 28 and depth 2 = 784 are derived by hand (20 pawn moves + 2 x 2 knights + 2 archbishop + 2 chancellor jumps; in 2 plies no move of one side can reach the
 * other's pieces, so 28 x 28). Depth 3 (25228 from this engine) has NO published value we could read, so it is not asserted as a reference.
 * Deeper perft is opt-in: `backend/node_modules/.bin/tsx scripts/capablanca-perft.ts 5`.
 */
import { describe, expect, it } from 'vitest';
import { CAPABLANCA_START, applyMove, legalMoves, perft, perftDivide, positionFromString, positionToString, type CapablancaPosition } from '../capablanca';

const at = (text: string): CapablancaPosition => positionFromString(text);

/** The same position with the colours swapped (ranks reversed, letters' case swapped, side to move swapped). Perft must not change. */
function colourFlip(text: string): string {
  const [placement, turn, castling, ep, half, full] = text.split(' ');
  const swap = (s: string): string => [...s].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('');
  const flippedEp = ep === '-' ? '-' : `${ep[0]}${9 - Number(ep.slice(1))}`;
  const flippedCastling = castling === '-' ? '-' : [...swap(castling)].sort((a, b) => (a === a.toUpperCase() ? 0 : 1) - (b === b.toUpperCase() ? 0 : 1)).join('');
  return [placement.split('/').reverse().map(swap).join('/'), turn === 'w' ? 'b' : 'w', flippedCastling, flippedEp, half, full].join(' ');
}

/** Perft through the PUBLIC, immutable applyMove (a different code path from the engine's make / unmake). */
function perftByApply(pos: CapablancaPosition, depth: number): number {
  if (depth === 0) return 1;
  let nodes = 0;
  for (const m of legalMoves(pos)) nodes += perftByApply(applyMove(pos, m), depth - 1);
  return nodes;
}

/** Positions with castling both ways, en passant, promotions by push and capture for both sides, A and C in play. Not published: used for the invariants only. */
const TRICKY = [
  'r4k3r/1P8/10/2pP6/10/10/1p8/R4K3R w KQkq c6 0 1',
  'r1a1k3cr/pp1p1ppp1p/2n2q4/2pPp5/1b6P1/2N1BC4/PPP1PPP1PP/R3K1A2R w KQkq e6 0 9',
  'rnabqkbcnr/pppp1ppppp/10/4pP4/10/10/PPPPP1PPPP/RNABQKBCNR w KQkq e6 0 3',
];

describe('Capablanca perft', () => {
  it('start position, depths 1-4: 28 / 784 (by hand) and 805128 (Fairy-Stockfish tests/perft.sh)', () => {
    const start = at(CAPABLANCA_START);
    expect(perft(start, 1)).toBe(28);
    expect(perft(start, 2)).toBe(784);
    expect(perft(start, 4)).toBe(805128);
  });

  it('Embassy start position, depth 4: 809539 (Fairy-Stockfish tests/perft.sh)', () => {
    expect(perft(at('rnbqkcabnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNBQKCABNR w KQkq - 0 1'), 4)).toBe(809539);
  });

  it('Janus start position (j = archbishop), depth 4: 772074 (Fairy-Stockfish tests/perft.sh)', () => {
    expect(perft(at('rjnbkqbnjr/pppppppppp/10/10/10/10/PPPPPPPPPP/RJNBKQBNJR w KQkq - 0 1'.replace(/j/g, 'a').replace(/J/g, 'A')), 4)).toBe(772074);
  });

  it('a colour-flipped position has the same perft (tricky positions, depth 3)', () => {
    for (const text of TRICKY) {
      expect(positionToString(at(text))).toBe(text);
      expect(perft(at(colourFlip(text)), 3), text).toBe(perft(at(text), 3));
    }
  });

  it('make / unmake agrees with the immutable applyMove, and divide sums to perft (tricky positions, depth 2)', () => {
    for (const text of TRICKY) {
      const pos = at(text);
      const nodes = perft(pos, 2);
      expect(perftByApply(pos, 2), text).toBe(nodes);
      expect(Object.values(perftDivide(pos, 2)).reduce((a, b) => a + b, 0)).toBe(nodes);
      expect(positionToString(pos)).toBe(text); // perft left the position untouched
    }
  });

  it('seeded random games: every position round-trips through the position text, and the reloaded position has the same legal moves', () => {
    let seed = 20261220;
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let game = 0; game < 20; game++) {
      let pos = at(CAPABLANCA_START);
      for (let ply = 0; ply < 120; ply++) {
        const moves = legalMoves(pos);
        if (moves.length === 0) break;
        pos = applyMove(pos, moves[Math.floor(next() * moves.length)]);
        expect(positionToString(at(positionToString(pos)))).toBe(positionToString(pos));
        expect(perft(at(positionToString(pos)), 1)).toBe(legalMoves(pos).length);
      }
    }
  });

  it('perft rejects a bad depth', () => {
    expect(() => perft(at(CAPABLANCA_START), -1)).toThrow(RangeError);
    expect(() => perft(at(CAPABLANCA_START), 1.5)).toThrow(RangeError);
    expect(perft(at(CAPABLANCA_START), 0)).toBe(1);
  });
});
