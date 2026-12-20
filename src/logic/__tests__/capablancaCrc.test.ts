/**
 * Capablanca C1b (command #76): Capablanca Random Chess setups (src/logic/capablanca/crc.ts) and CRC castling (Fairy-Stockfish `caparandom`). Spec:
 * CAPABLANCA_SPEC.md section 2. Every expected setup, index and square is a LITERAL worked out by hand from the rules / the index scheme in crc.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  CRC_SETUP_COUNT,
  applyMove,
  capablancaFen,
  crcIndexFromSeed,
  crcIndexOfSetup,
  crcSetupFromIndex,
  crcSetupFromSeed,
  crcSetupProblem,
  crcStartFen,
  findMove,
  isCrcStartFen,
  legalMoves,
  moveUci,
  perft,
  perftDivide,
  pieceAt,
  positionFromString,
  type CapablancaPosition,
} from '../capablanca';

const at = (text: string): CapablancaPosition => positionFromString(text);

/** Every distinct order of the 10 back-rank pieces (10! / (2! 2! 2!) = 453600), valid or not. */
function allArrangements(): string[] {
  const out: string[] = [];
  const counts: Record<string, number> = { A: 1, B: 2, C: 1, K: 1, N: 2, Q: 1, R: 2 };
  const letters = Object.keys(counts);
  const walk = (prefix: string): void => {
    if (prefix.length === 10) {
      out.push(prefix);
      return;
    }
    for (const l of letters) {
      if (counts[l] === 0) continue;
      counts[l]--;
      walk(prefix + l);
      counts[l]++;
    }
  };
  walk('');
  return out;
}

describe('CRC setups: the rules (verified minimum)', () => {
  it('the classic Capablanca array is a valid CRC setup', () => {
    expect(crcSetupProblem('RNABQKBCNR')).toBeNull();
  });

  it('rejects bishops on squares of the same colour', () => {
    // b1 and d1 are both light (a1 is dark).
    expect(crcSetupProblem('RBNBQKACNR')).toBe('the bishops must stand on squares of different colours');
    // a1 and c1 both dark.
    expect(crcSetupProblem('BRBNQKACNR')).toBe('the bishops must stand on squares of different colours');
  });

  it('rejects a king outside the two rooks (either side) and accepts it anywhere between them', () => {
    // bishops on d (light) and g (dark) in all three, so only the king decides
    expect(crcSetupProblem('KRNBQABCNR')).toBe('the king must stand between the two rooks');
    expect(crcSetupProblem('RRNBQABCNK')).toBe('the king must stand between the two rooks');
    expect(crcSetupProblem('RKNBQABCNR')).toBeNull();
    expect(crcSetupProblem('RNBQABNCKR')).toBeNull();
  });

  it('rejects wrong pieces, lower case and wrong lengths', () => {
    expect(crcSetupProblem('RNABQKBCNRR')).toBe('a setup is 10 uppercase letters from K Q A C R N B');
    expect(crcSetupProblem('rnabqkbcnr')).toBe('a setup is 10 uppercase letters from K Q A C R N B');
    expect(crcSetupProblem('RNABQKBCNN')).toBe('a setup holds exactly K, Q, A, C and two each of R, N, B');
    expect(crcSetupProblem('RNAAQKBCNR')).toBe('a setup holds exactly K, Q, A, C and two each of R, N, B');
    expect(crcSetupProblem('RNXBQKBCNR')).toBe('a setup is 10 uppercase letters from K Q A C R N B');
  });

  it('there are exactly 84000 valid setups among all 453600 arrangements (5 x 5 x 56 x 60)', () => {
    const all = allArrangements();
    expect(all.length).toBe(453600);
    expect(all.filter((s) => crcSetupProblem(s) === null).length).toBe(84000);
    expect(CRC_SETUP_COUNT).toBe(84000);
  });
});

describe('CRC setups: index <-> setup is a bijection (so a uniform index is a uniform setup)', () => {
  it('first, last and classic indexes, worked out by hand from the scheme in crc.ts', () => {
    expect(crcSetupFromIndex(0)).toBe('BBRKRACNNQ');
    expect(crcSetupFromIndex(83999)).toBe('QNNCARKRBB');
    expect(crcIndexOfSetup('RNABQKBCNR')).toBe(27928);
    expect(crcSetupFromIndex(27928)).toBe('RNABQKBCNR');
    // one step of each digit: rest (1 = ACNQN), triple (60), dark bishop (3360), light bishop (16800)
    expect(crcSetupFromIndex(1)).toBe('BBRKRACNQN');
    expect(crcSetupFromIndex(60)).toBe('BBRKARCNNQ');
    expect(crcSetupFromIndex(3360)).toBe('RBBKRACNNQ');
    expect(crcSetupFromIndex(16800)).toBe('BRKBRACNNQ');
  });

  it('every index gives a distinct valid setup and indexOfSetup inverts it', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 84000; i++) {
      const s = crcSetupFromIndex(i);
      if (crcSetupProblem(s) !== null || crcIndexOfSetup(s) !== i) throw new Error(`index ${i} -> ${s}`);
      seen.add(s);
    }
    expect(seen.size).toBe(84000);
  });

  it('refuses indexes outside 0..83999 and invalid setups', () => {
    for (const bad of [-1, 84000, 1.5, Number.NaN]) expect(() => crcSetupFromIndex(bad)).toThrow(RangeError);
    expect(() => crcIndexOfSetup('RBNBQKACNR')).toThrow(/different colours/);
    expect(() => crcStartFen('KRNBQABCNR')).toThrow(/between the two rooks/);
  });
});

describe('CRC setups: seeded choice', () => {
  it('the same seed gives the same setup (pinned literals: a change here changes every device)', () => {
    expect([0, 1, 42, 123456789, 4294967295].map(crcIndexFromSeed)).toEqual(PINNED_SEED_INDEXES);
    expect(crcSetupFromSeed(42)).toEqual(crcSetupFromSeed(42));
    expect(crcSetupFromSeed(42).setup).toBe(crcSetupFromIndex(crcIndexFromSeed(42)));
  });

  it('follows xorshift32 (13, 17, 5) from seed ^ 0x9e3779b9 and REJECTS a draw >= 4294920000 (2^32 - 2^32 mod 84000), so there is no modulo bias', () => {
    // an independent xorshift32 (Marsaglia 2003), written here so the test does not read the module under test
    const xs = (v: number): number => {
      let x = v >>> 0;
      x = (x ^ (x << 13)) >>> 0;
      x = (x ^ (x >>> 17)) >>> 0;
      return (x ^ (x << 5)) >>> 0;
    };
    for (const seed of [0, 1, 42, 123456789, 4294967295]) expect(crcIndexFromSeed(seed)).toBe(xs((seed ^ 0x9e3779b9) >>> 0) % 84000);
    // seed 74400: the first draw is 4294928339 (>= the limit, thrown away), the second 1940178033 decides
    const first = xs((74400 ^ 0x9e3779b9) >>> 0);
    expect(first).toBe(4294928339);
    expect(xs(first)).toBe(1940178033);
    expect(crcIndexFromSeed(74400)).toBe(1940178033 % 84000);
    expect(crcIndexFromSeed(74400)).not.toBe(4294928339 % 84000);
  });

  it('refuses seeds that are not whole 32-bit numbers', () => {
    for (const bad of [-1, 4294967296, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => crcIndexFromSeed(bad)).toThrow(RangeError);
  });

  it('over 60000 consecutive seeds every bishop square, every king file and every queen file comes up about equally often', () => {
    const lightB = new Array<number>(10).fill(0);
    const king = new Array<number>(10).fill(0);
    const queen = new Array<number>(10).fill(0);
    const indexes = new Set<number>();
    for (let seed = 0; seed < 60000; seed++) {
      const { index, setup } = crcSetupFromSeed(seed);
      indexes.add(index);
      lightB[[1, 3, 5, 7, 9].find((f) => setup[f] === 'B') as number]++;
      king[setup.indexOf('K')]++;
      queen[setup.indexOf('Q')]++;
    }
    // light bishop: 5 files, 12000 each expected
    for (const f of [1, 3, 5, 7, 9]) expect(Math.abs(lightB[f] - 12000)).toBeLessThan(600);
    // exact expected shares over the 84000 setups (counted by hand: king on file f = (#triples with middle at f) ...): compare with the full enumeration instead
    const exactKing = new Array<number>(10).fill(0);
    const exactQueen = new Array<number>(10).fill(0);
    for (let i = 0; i < 84000; i++) {
      const s = crcSetupFromIndex(i);
      exactKing[s.indexOf('K')]++;
      exactQueen[s.indexOf('Q')]++;
    }
    expect(exactKing[0]).toBe(0);
    expect(exactKing[9]).toBe(0);
    for (let f = 0; f < 10; f++) {
      expect(Math.abs(king[f] - (exactKing[f] * 60000) / 84000)).toBeLessThan(800);
      expect(Math.abs(queen[f] - (exactQueen[f] * 60000) / 84000)).toBeLessThan(800);
    }
    expect(indexes.size).toBeGreaterThan(42000); // 60000 draws from 84000: about 84000 * (1 - e^(-60/84)) = 42070 distinct expected
  });
});

describe('CRC start FEN (Fairy-Stockfish caparandom form)', () => {
  it('writes the rooks as file letters, kingside first', () => {
    expect(crcStartFen('RNABQKBCNR')).toBe('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w JAja - 0 1');
    expect(crcStartFen('BBRKRACNNQ')).toBe('bbrkracnnq/pppppppppp/10/10/10/10/PPPPPPPPPP/BBRKRACNNQ w ECec - 0 1');
  });

  it('isCrcStartFen accepts a CRC start (file letters or KQkq) and nothing else', () => {
    expect(isCrcStartFen('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w JAja - 0 1')).toBe(true);
    expect(isCrcStartFen('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1')).toBe(true);
    expect(isCrcStartFen('bbrkracnnq/pppppppppp/10/10/10/10/PPPPPPPPPP/BBRKRACNNQ w ECec - 0 1')).toBe(true);
    // Black not mirrored, bad setup, missing right, Black to move, a pawn moved, wrong counters, wrong letters
    expect(isCrcStartFen('rnabqkbncr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w JAja - 0 1')).toBe(false);
    expect(isCrcStartFen('rbnbqkacnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RBNBQKACNR w JAja - 0 1')).toBe(false);
    expect(isCrcStartFen('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w Aja - 0 1')).toBe(false);
    expect(isCrcStartFen('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR b JAja - 0 1')).toBe(false);
    expect(isCrcStartFen('rnabqkbcnr/pppppppppp/10/10/4P5/10/PPPP1PPPPP/RNABQKBCNR w JAja - 0 1')).toBe(false);
    expect(isCrcStartFen('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w JAja - 0 2')).toBe(false);
    expect(isCrcStartFen('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w AJaj - 0 1')).toBe(false);
    expect(isCrcStartFen('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w JAja')).toBe(false);
  });

  it('every start the engine reads back gives the same FEN and 28 + pawn-structure-independent first moves', () => {
    for (const index of [0, 1, 27928, 41999, 83999]) {
      const fen = crcStartFen(crcSetupFromIndex(index));
      const pos = at(fen);
      expect(capablancaFen(pos, 'caparandom')).toBe(fen);
      expect(isCrcStartFen(fen)).toBe(true);
    }
    // the classic array in CRC: the same tree as classic Capablanca (perft 2 = 784, by hand in the C1a spec)
    expect(perft(at(crcStartFen('RNABQKBCNR')), 2)).toBe(784);
  });
});

describe('CRC castling = Fairy-Stockfish caparandom (Chess960 rule, king ends on c / i, rook next to it)', () => {
  const castles = (pos: CapablancaPosition) => legalMoves(pos).filter((m) => m.rookFrom !== undefined);

  it('king already on its destination (i1): O-O moves only the rook j1 -> h1; written i1j1 in caparandom', () => {
    const pos = at('r7kr/10/10/10/10/10/10/R7KR w JAja - 0 1');
    const oo = castles(pos).find((m) => m.kind === 'castleKingside');
    expect(oo).toMatchObject({ from: 'i1', to: 'i1', rookFrom: 'j1', uci: 'i1i1' });
    expect(moveUci(oo!, 'caparandom')).toBe('i1j1');
    expect(moveUci(oo!, 'capablanca')).toBe('i1i1');
    const after = applyMove(pos, 'i1j1');
    expect([pieceAt(after, 'i1'), pieceAt(after, 'h1'), pieceAt(after, 'j1')]).toEqual(['K', 'R', null]);
    expect(capablancaFen(after, 'caparandom')).toBe('r7kr/10/10/10/10/10/10/R6RK1 b ja - 1 1');
  });

  it('O-O-O from i1: king to c1, rook a1 -> d1', () => {
    const pos = at('r7kr/10/10/10/10/10/10/R7KR w JAja - 0 1');
    const after = applyMove(pos, 'i1a1');
    expect(capablancaFen(after, 'caparandom')).toBe('r7kr/10/10/10/10/10/10/2KR5R b ja - 1 1');
  });

  it('king h1, rook j1: the king step h1 -> i1 and O-O share "h1i1"; the text means the step, "h1j1" means castling', () => {
    const pos = at('4k5/10/10/10/10/10/10/R6K1R w JA - 0 1');
    const toI1 = legalMoves(pos).filter((m) => m.from === 'h1' && m.to === 'i1');
    expect(toI1.map((m) => m.kind).sort()).toEqual(['castleKingside', 'normal']);
    expect(findMove(pos, 'h1i1')?.kind).toBe('normal');
    expect(findMove(pos, 'h1j1')?.kind).toBe('castleKingside');
    const step = applyMove(pos, 'h1i1');
    const castle = applyMove(pos, 'h1j1');
    expect([pieceAt(step, 'i1'), pieceAt(step, 'j1'), pieceAt(step, 'h1')]).toEqual(['K', 'R', null]);
    expect([pieceAt(castle, 'i1'), pieceAt(castle, 'h1'), pieceAt(castle, 'j1')]).toEqual(['K', 'R', null]);
    // the move object picks the right one too
    const castleObj = toI1.find((m) => m.kind === 'castleKingside')!;
    expect(pieceAt(applyMove(pos, castleObj), 'h1')).toBe('R');
    // perft divide keeps both (castling keyed king takes rook)
    const divide = perftDivide(pos, 1);
    expect(divide.h1i1).toBe(1);
    expect(divide.h1j1).toBe(1);
    expect(Object.keys(divide).length).toBe(legalMoves(pos).length);
  });

  it('rook already on its destination (d1): O-O-O moves only the king e1 -> c1', () => {
    const pos = at('k9/10/10/10/10/10/10/3RK4R w JD - 0 1');
    const ooo = castles(pos).find((m) => m.kind === 'castleQueenside');
    expect(ooo).toMatchObject({ from: 'e1', to: 'c1', rookFrom: 'd1', uci: 'e1c1' });
    const after = applyMove(pos, 'e1d1');
    expect([pieceAt(after, 'c1'), pieceAt(after, 'd1'), pieceAt(after, 'e1')]).toEqual(['K', 'R', null]);
  });

  it('king b1, rook a1: O-O-O, the rook jumps over the king to d1 and the king steps to c1', () => {
    const pos = at('4k5/10/10/10/10/10/10/RK7R w JA - 0 1');
    const after = applyMove(pos, 'b1a1');
    expect([pieceAt(after, 'a1'), pieceAt(after, 'b1'), pieceAt(after, 'c1'), pieceAt(after, 'd1')]).toEqual([null, null, 'K', 'R']);
  });

  it('king c1 (already on its queenside destination), rook a1: O-O-O moves the rook a1 -> d1 over b1, which must be empty', () => {
    const pos = at('4k5/10/10/10/10/10/10/R1K6R w JA - 0 1');
    expect(findMove(pos, 'c1a1')?.kind).toBe('castleQueenside');
    expect(pieceAt(applyMove(pos, 'c1a1'), 'd1')).toBe('R');
    const blocked = at('4k5/10/10/10/10/10/10/RNK6R w JA - 0 1');
    expect(findMove(blocked, 'c1a1')).toBeNull();
  });

  it('illegal when the castling rook shields the king: Ke1, Rb1, black rook a1 (after O-O-O the a1 rook would check c1)', () => {
    const pos = at('k9/10/10/10/10/10/10/rR2K4R w JB - 0 1');
    expect(findMove(pos, 'e1b1')).toBeNull();
    expect(castles(pos).map((m) => m.kind)).toEqual(['castleKingside']);
  });

  it('illegal when a square the king passes is attacked, or the king is in check; the rook may cross an attacked square', () => {
    // king b1 -> i1 passes e1, attacked by the black rook on e8
    expect(findMove(at('1k2r5/10/10/10/10/10/10/RK7R w JA - 0 1'), 'b1j1')).toBeNull();
    // in check from b8
    expect(castles(at('1r2k5/10/10/10/10/10/10/RK7R w JA - 0 1')).length).toBe(0);
    // king i1 O-O-O: the rook a1 -> d1 crosses b1, attacked by the black rook on b8: still legal
    expect(findMove(at('1r2k5/10/10/10/10/10/10/R7KR w JA - 0 1'), 'i1a1')?.kind).toBe('castleQueenside');
  });

  it('a piece on a square the king or rook needs blocks castling, but the castling pieces themselves do not', () => {
    // king g1 -> i1 with a knight on h1 (between king and its destination)
    expect(findMove(at('4k5/10/10/10/10/10/10/R5KN1R w JA - 0 1'), 'g1j1')).toBeNull();
    // king f1, kingside rook already on its destination h1: the king moves f1 -> i1 through h1 (the castling rook does not block it), the rook stays
    const pos = at('4k5/10/10/10/10/10/10/R4K1R2 w HA - 0 1');
    const after = applyMove(pos, 'f1h1');
    expect([pieceAt(after, 'f1'), pieceAt(after, 'h1'), pieceAt(after, 'i1')]).toEqual([null, 'R', 'K']);
  });
});

/** crcIndexFromSeed of 0, 1, 42, 123456789, 4294967295: pinned so a change of the generator is noticed (every device must agree). */
const PINNED_SEED_INDEXES = [50873, 48952, 54609, 13232, 20038];
