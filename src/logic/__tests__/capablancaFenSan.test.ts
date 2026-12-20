/**
 * Capablanca C1b (command #76): full FEN (src/logic/capablanca/fen.ts) and SAN (san.ts), both as Fairy-Stockfish writes them. Spec: CAPABLANCA_SPEC.md
 * sections 5 - 6. Expected texts are LITERALS worked out by hand from the rules; the "Fairy-Stockfish reference" cases are the answers published in its test.py
 * (commit 4779441312a5ddfbee5e340ce46a6b95d23cd421: test_get_fen, test_get_san).
 */
import { describe, expect, it } from 'vitest';
import {
  CAPABLANCA_START,
  applyMove,
  capablancaFen,
  capablancaPositionKey,
  crcSetupFromSeed,
  crcStartFen,
  findMove,
  legalMoves,
  moveToSan,
  parseCapablancaFen,
  sanToMove,
  type CapablancaPosition,
} from '../capablanca';

const at = (fen: string): CapablancaPosition => parseCapablancaFen(fen);
const san = (pos: CapablancaPosition, uci: string): string => {
  const m = findMove(pos, uci);
  if (m === null) throw new Error(`no move ${uci}`);
  return moveToSan(pos, m);
};

/** A small seeded generator for test games (Park-Miller minimal standard; integer-only, the same on every machine). */
function seeded(seed: number): () => number {
  let s = seed % 2147483647 || 1;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

/** Plays up to `plies` random legal moves from `start` and returns every position, start included. */
function randomGame(start: CapablancaPosition, plies: number, seed: number): CapablancaPosition[] {
  const rand = seeded(seed);
  const out = [start];
  let pos = start;
  for (let i = 0; i < plies; i++) {
    const moves = legalMoves(pos);
    if (moves.length === 0) break;
    pos = applyMove(pos, moves[Math.floor(rand() * moves.length)]);
    out.push(pos);
  }
  return out;
}

describe('FEN: Fairy-Stockfish reference', () => {
  it('get_fen("capablanca", CAPA) == CAPA', () => {
    expect(capablancaFen(at(CAPABLANCA_START), 'capablanca')).toBe('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1');
  });
});

describe('FEN: castling field per variant', () => {
  it('classic writes K Q k q, CRC writes the rook files (kingside first, White first)', () => {
    const pos = at(CAPABLANCA_START);
    expect(capablancaFen(pos, 'capablanca').split(' ')[2]).toBe('KQkq');
    expect(capablancaFen(pos, 'caparandom').split(' ')[2]).toBe('JAja');
  });

  it('a lost right disappears from both forms; "-" when none is left', () => {
    let pos = at('r4k3r/10/10/10/10/10/10/R4K3R w KQkq - 0 1');
    pos = applyMove(pos, 'a1a2');
    expect(capablancaFen(pos, 'capablanca')).toBe('r4k3r/10/10/10/10/10/R9/5K3R b Kkq - 1 1');
    expect(capablancaFen(pos, 'caparandom')).toBe('r4k3r/10/10/10/10/10/R9/5K3R b Jja - 1 1');
    pos = applyMove(pos, 'f8f7');
    expect(capablancaFen(pos, 'capablanca')).toBe('r8r/5k4/10/10/10/10/R9/5K3R w K - 2 2');
    pos = applyMove(pos, 'f1f2');
    expect(capablancaFen(pos, 'caparandom')).toBe('r8r/5k4/10/10/10/10/R4K4/9R b - - 3 2');
  });

  it('reads both forms in either case; K / Q mean the outermost rook', () => {
    const a = at('r4k3r/10/10/10/10/10/10/R4K3R w JAja - 0 1');
    const b = at('r4k3r/10/10/10/10/10/10/R4K3R w KQkq - 0 1');
    expect(capablancaPositionKey(a)).toBe(capablancaPositionKey(b));
    // two rooks on the kingside: K = the j-rook, H = the inner one
    const outer = at('4k5/10/10/10/10/10/10/4K2R1R w K - 0 1');
    const inner = at('4k5/10/10/10/10/10/10/4K2R1R w H - 0 1');
    expect(capablancaFen(outer, 'caparandom').split(' ')[2]).toBe('J');
    expect(capablancaFen(inner, 'caparandom').split(' ')[2]).toBe('H');
  });

  it('refuses a right without its rook, an unknown letter, a bad placement', () => {
    expect(() => at('4k5/10/10/10/10/10/10/4K5 w K - 0 1')).toThrow(/without its rook/);
    expect(() => at('4k5/10/10/10/10/10/10/4K4R w Z - 0 1')).toThrow(/unknown castling letter/);
    expect(() => at('4k5/10/10/10/10/10/10/4K4R1 w - - 0 1')).toThrow();
    expect(() => at('4k5/10/10/10/10/10/10 w - - 0 1')).toThrow(/8 ranks/);
  });
});

describe('FEN: en passant written and read the Fairy-Stockfish way', () => {
  it('a double step with no enemy pawn beside it writes "-"', () => {
    const pos = applyMove(at(CAPABLANCA_START), 'e2e4');
    expect(capablancaFen(pos, 'capablanca')).toBe('rnabqkbcnr/pppppppppp/10/10/4P5/10/PPPP1PPPPP/RNABQKBCNR b KQkq - 0 1');
  });

  it('a double step next to an enemy pawn writes the square (even if the capture were illegal: no legality check)', () => {
    const pos = applyMove(at('rnabqkbcnr/ppp1pppppp/10/10/3p6/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1'), 'e2e4');
    expect(capablancaFen(pos, 'capablanca')).toBe('rnabqkbcnr/ppp1pppppp/10/10/3pP5/10/PPPP1PPPPP/RNABQKBCNR b KQkq e3 0 1');
    // black king a4, white rook j4: taking en passant would empty d4 AND e4 and expose the king (illegal), yet the square is still written
    const pinned = applyMove(at('10/10/10/10/k2p5R/10/4P5/K9 w - - 0 1'), 'e2e4');
    expect(capablancaFen(pinned, 'capablanca')).toBe('10/10/10/10/k2pP4R/10/10/K9 b - e3 0 1');
    expect(findMove(pinned, 'd4e3')).toBeNull();
  });

  it('when read, an en-passant square nobody can use is dropped; a usable one is kept', () => {
    expect(capablancaFen(at('rnabqkbcnr/pppppppppp/10/10/4P5/10/PPPP1PPPPP/RNABQKBCNR b KQkq e3 0 1'), 'capablanca').split(' ')[3]).toBe('-');
    expect(capablancaFen(at('k9/10/10/4Pp4/10/10/10/K9 w - f6 0 2'), 'capablanca').split(' ')[3]).toBe('f6');
    // (b) no pawn in front of the square
    expect(capablancaFen(at('k9/10/10/4P5/10/10/10/K9 w - f6 0 2'), 'capablanca').split(' ')[3]).toBe('-');
    // (c) the pawn's start square is occupied
    expect(capablancaFen(at('k9/5n4/10/4Pp4/10/10/10/K9 w - f6 0 2'), 'capablanca').split(' ')[3]).toBe('-');
    // (a) no pawn of the side to move beside the double-stepped pawn
    expect(capablancaFen(at('k9/10/10/5p4/10/10/10/K9 w - f6 0 2'), 'capablanca').split(' ')[3]).toBe('-');
  });
});

describe('FEN: round trips', () => {
  it('parse -> write -> parse gives the same text, the same key and the same moves over seeded random games (classic and CRC)', () => {
    const starts: [CapablancaPosition, 'capablanca' | 'caparandom'][] = [
      [at(CAPABLANCA_START), 'capablanca'],
      [at(crcStartFen('BBRKRACNNQ')), 'caparandom'],
      [at(crcSetupFromSeed(7).fen), 'caparandom'],
      [at(crcSetupFromSeed(2026).fen), 'caparandom'],
    ];
    let checked = 0;
    starts.forEach(([start, variant], i) => {
      for (const pos of randomGame(start, 80, 1000 + i)) {
        const fen = capablancaFen(pos, variant);
        const back = at(fen);
        expect(capablancaFen(back, variant)).toBe(fen);
        expect(capablancaPositionKey(back)).toBe(capablancaPositionKey(pos));
        expect(legalMoves(back).map((m) => m.uci + m.kind).sort()).toEqual(legalMoves(pos).map((m) => m.uci + m.kind).sort());
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(200);
  });
});

describe('SAN: Fairy-Stockfish reference (test_get_san)', () => {
  it('e2e4 -> e4, h1i3 -> Ci3', () => {
    const pos = at(CAPABLANCA_START);
    expect(san(pos, 'e2e4')).toBe('e4');
    expect(san(pos, 'h1i3')).toBe('Ci3');
  });
});

describe('SAN: writing', () => {
  it('disambiguation: file, then rank, then the full square', () => {
    const two = at('k9/10/10/10/10/2N3N3/10/K9 w - - 0 1');
    expect([san(two, 'c3e4'), san(two, 'g3e4')]).toEqual(['Nce4', 'Nge4']);
    const sameFile = at('k9/10/10/4N5/10/10/10/K3N5 w - - 0 1');
    expect([san(sameFile, 'e1d3'), san(sameFile, 'e5d3')]).toEqual(['N1d3', 'N5d3']);
    const three = at('k9/10/10/2N7/10/2N3N3/10/K9 w - - 0 1');
    expect([san(three, 'c3e4'), san(three, 'c5e4'), san(three, 'g3e4')]).toEqual(['Nc3e4', 'N5e4', 'Nge4']);
  });

  it('a knight and an archbishop reaching the same square are different pieces: no disambiguation', () => {
    // black king j8: out of the archbishop's reach from e4 (its diagonal ends on i8)
    const pos = at('9k/10/10/10/10/2N3A3/10/K9 w - - 0 1');
    expect([san(pos, 'c3e4'), san(pos, 'g3e4')]).toEqual(['Ne4', 'Ae4']);
  });

  it('promotion to all six pieces, check marks from the new piece; capture-promotion', () => {
    const pos = at('k9/4P5/10/10/10/10/10/K9 w - - 0 1');
    expect(['q', 'r', 'b', 'n', 'a', 'c'].map((p) => san(pos, `e7e8${p}`))).toEqual(['e8=Q+', 'e8=R+', 'e8=B', 'e8=N', 'e8=A', 'e8=C+']);
    expect(san(at('k2r6/4P5/10/10/10/10/10/K9 w - - 0 1'), 'e7d8c')).toBe('exd8=C+');
  });

  it('mate "#" (archbishop knight-check mate), en passant "x", pawn capture file', () => {
    expect(san(at('k9/10/1K8/3A6/10/10/10/10 w - - 0 1'), 'd5c7')).toBe('Ac7#');
    const ep = at('k9/10/10/4Pp4/10/10/10/K9 w - f6 0 2');
    expect([san(ep, 'e5f6'), san(ep, 'e5e6')]).toEqual(['exf6', 'e6']);
  });

  it('castling: O-O / O-O-O, classic and CRC, with a check mark when the rook gives check', () => {
    const classic = at('r4k3r/10/10/10/10/10/10/R4K3R w KQkq - 0 1');
    expect([san(classic, 'f1i1'), san(classic, 'f1c1')]).toEqual(['O-O', 'O-O-O']);
    const crc = at('7k2/10/10/10/10/10/10/R7KR w JA - 0 1');
    expect([san(crc, 'i1j1'), san(crc, 'i1a1')]).toEqual(['O-O+', 'O-O-O']);
    // king h1: the step to i1 is "Ki1", castling is "O-O"
    const h1 = at('4k5/10/10/10/10/10/10/R6K1R w JA - 0 1');
    expect([san(h1, 'h1i1'), san(h1, 'h1j1')]).toEqual(['Ki1', 'O-O']);
  });
});

describe('SAN: reading', () => {
  it('every legal move of many positions: SANs are distinct and read back to the same move', () => {
    const positions = [
      at(CAPABLANCA_START),
      at('k9/10/10/2N7/10/2N3N3/10/K9 w - - 0 1'),
      at('k9/4P5/10/10/10/10/10/K9 w - - 0 1'),
      at('k2r6/4P5/10/10/10/10/10/K9 w - - 0 1'),
      at('k9/10/10/4Pp4/10/10/10/K9 w - f6 0 2'),
      at('4k5/10/10/10/10/10/10/R6K1R w JA - 0 1'),
      at('r4k3r/10/10/10/10/10/10/R4K3R w KQkq - 0 1'),
      ...randomGame(at(crcSetupFromSeed(99).fen), 60, 5).filter((_, i) => i % 6 === 0),
      ...randomGame(at(CAPABLANCA_START), 60, 6).filter((_, i) => i % 6 === 0),
    ];
    let checked = 0;
    for (const pos of positions) {
      const moves = legalMoves(pos);
      const sans = moves.map((m) => moveToSan(pos, m));
      expect(new Set(sans).size).toBe(sans.length);
      moves.forEach((m, i) => {
        const back = sanToMove(pos, sans[i]);
        expect(back).toEqual(m);
        checked++;
      });
    }
    expect(checked).toBeGreaterThan(400);
  });

  it('accepts the usual variations and refuses ambiguous or wrong text', () => {
    const three = at('k9/10/10/2N7/10/2N3N3/10/K9 w - - 0 1');
    expect(sanToMove(three, 'Ne4')).toBeNull(); // three knights reach e4
    expect(sanToMove(three, 'Ng3e4')?.uci).toBe('g3e4'); // superfluous square
    expect(sanToMove(three, 'Nge4+')?.uci).toBe('g3e4'); // a wrong "+" is ignored
    expect(sanToMove(three, 'Ze4')).toBeNull();
    expect(sanToMove(three, 'Nxe4')).toBeNull(); // "x" on an empty square
    const promo = at('k9/4P5/10/10/10/10/10/K9 w - - 0 1');
    expect(sanToMove(promo, 'e8A')?.uci).toBe('e7e8a');
    expect(sanToMove(promo, 'e8=c+')?.uci).toBe('e7e8c');
    expect(sanToMove(promo, 'e8')).toBeNull(); // a promotion needs its piece
    const ep = at('k9/10/10/4Pp4/10/10/10/K9 w - f6 0 2');
    expect(sanToMove(ep, 'exf6e.p.')?.kind).toBe('enPassant');
    const crc = at('7k2/10/10/10/10/10/10/R7KR w JA - 0 1');
    expect(sanToMove(crc, '0-0')?.rookFrom).toBe('j1');
    expect(sanToMove(crc, 'O-O-O')?.to).toBe('c1');
    expect(sanToMove(at('k9/10/10/10/10/10/10/K9 w - - 0 1'), 'O-O')).toBeNull();
  });
});
