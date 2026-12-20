/**
 * Capablanca C1a (command #75): unit tests of the 10 x 8 engine (src/logic/capablanca). Spec: CAPABLANCA_SPEC.md.
 * Every expected square list is a LITERAL worked out by hand from the rules (not recomputed from the engine). The "Fairy-Stockfish reference" block replays positions
 * and expected answers published in Fairy-Stockfish's own test suite (test.py, commit 4779441312a5ddfbee5e340ce46a6b95d23cd421,
 * https://github.com/fairy-stockfish/Fairy-Stockfish/blob/4779441312a5ddfbee5e340ce46a6b95d23cd421/test.py).
 */
import { describe, expect, it } from 'vitest';
import {
  CAPABLANCA_START,
  applyMove,
  capablancaStartPosition,
  findMove,
  gameStatus,
  isInCheck,
  legalMoves,
  pieceAt,
  positionFromString,
  positionToString,
  type CapablancaPosition,
} from '../capablanca';

const at = (text: string): CapablancaPosition => positionFromString(text);
/** Sorted destinations (uci tail) of the legal moves from `from`. */
const dests = (pos: CapablancaPosition, from: string): string[] =>
  legalMoves(pos)
    .filter((m) => m.from === from)
    .map((m) => m.uci.slice(from.length))
    .sort();
const ucis = (pos: CapablancaPosition): string[] => legalMoves(pos).map((m) => m.uci).sort();
const play = (start: string, moves: string[]): CapablancaPosition => moves.reduce((pos, m) => applyMove(pos, m), at(start));

describe('start position', () => {
  it('has the classic setup: R N A B Q K B C N R, pawns on rank 2, Black mirrored', () => {
    const pos = capablancaStartPosition();
    expect(['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1', 'i1', 'j1'].map((s) => pieceAt(pos, s)).join('')).toBe('RNABQKBCNR');
    expect(['a8', 'b8', 'c8', 'd8', 'e8', 'f8', 'g8', 'h8', 'i8', 'j8'].map((s) => pieceAt(pos, s)).join('')).toBe('rnabqkbcnr');
    expect(['a2', 'e2', 'j2'].map((s) => pieceAt(pos, s))).toEqual(['P', 'P', 'P']);
    expect(['a7', 'e7', 'j7'].map((s) => pieceAt(pos, s))).toEqual(['p', 'p', 'p']);
    expect(positionToString(pos)).toBe('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1');
  });

  it('gives the archbishop and the chancellor their knight jumps from the back rank', () => {
    const pos = capablancaStartPosition();
    expect(dests(pos, 'c1')).toEqual(['b3', 'd3']);
    expect(dests(pos, 'h1')).toEqual(['g3', 'i3']);
    expect(dests(pos, 'b1')).toEqual(['a3', 'c3']);
    expect(dests(pos, 'i1')).toEqual(['h3', 'j3']);
    expect(legalMoves(pos)).toHaveLength(28);
  });
});

describe('archbishop (bishop + knight) and chancellor (rook + knight)', () => {
  it('archbishop from the centre: 14 diagonal squares + 8 knight squares', () => {
    expect(dests(at('9k/10/10/10/4A5/10/10/9K w - - 0 1'), 'e4')).toEqual(
      ['a8', 'b1', 'b7', 'c2', 'c3', 'c5', 'c6', 'd2', 'd3', 'd5', 'd6', 'f2', 'f3', 'f5', 'f6', 'g2', 'g3', 'g5', 'g6', 'h1', 'h7', 'i8'],
    );
  });

  it('chancellor from the centre: 16 orthogonal squares + 8 knight squares', () => {
    expect(dests(at('9k/10/10/10/4C5/10/10/9K w - - 0 1'), 'e4')).toEqual(
      ['a4', 'b4', 'c3', 'c4', 'c5', 'd2', 'd4', 'd6', 'e1', 'e2', 'e3', 'e5', 'e6', 'e7', 'e8', 'f2', 'f4', 'f6', 'g3', 'g4', 'g5', 'h4', 'i4', 'j4'],
    );
  });

  it('from the corner a1', () => {
    expect(dests(at('9k/10/10/10/10/10/10/A8K w - - 0 1'), 'a1')).toEqual(['b2', 'b3', 'c2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8']);
    expect(dests(at('9k/10/10/10/10/10/10/C8K w - - 0 1'), 'a1')).toEqual(
      ['a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'b1', 'b3', 'c1', 'c2', 'd1', 'e1', 'f1', 'g1', 'h1', 'i1'],
    );
  });

  it('from the edge file j (the board is 10 wide: nothing wraps to file a)', () => {
    expect(dests(at('k9/10/10/10/9A/10/10/9K w - - 0 1'), 'j4')).toEqual(['f8', 'g1', 'g7', 'h2', 'h3', 'h5', 'h6', 'i2', 'i3', 'i5', 'i6']);
    expect(dests(at('k9/10/10/10/9C/10/10/9K w - - 0 1'), 'j4')).toEqual(
      ['a4', 'b4', 'c4', 'd4', 'e4', 'f4', 'g4', 'h3', 'h4', 'h5', 'i2', 'i4', 'i6', 'j2', 'j3', 'j5', 'j6', 'j7', 'j8'],
    );
  });

  it('the slider part stops at its own piece and captures the first enemy piece', () => {
    expect(dests(at('9k/10/4P5/10/4C1p3/10/10/9K w - - 0 1'), 'e4')).toEqual(
      ['a4', 'b4', 'c3', 'c4', 'c5', 'd2', 'd4', 'd6', 'e1', 'e2', 'e3', 'e5', 'f2', 'f4', 'f6', 'g3', 'g4', 'g5'],
    );
  });

  it('the knight part jumps over a ring of pieces that blocks every slide', () => {
    const boxed = '9k/10/10/3PPP4/3PAP4/3PPP4/10/9K w - - 0 1';
    expect(dests(at(boxed), 'e4')).toEqual(['c3', 'c5', 'd2', 'd6', 'f2', 'f6', 'g3', 'g5']);
    expect(dests(at(boxed.replace('A', 'C')), 'e4')).toEqual(['c3', 'c5', 'd2', 'd6', 'f2', 'f6', 'g3', 'g5']);
  });

  it('archbishop and chancellor give check with their knight part', () => {
    expect(isInCheck(at('9k/10/10/10/10/4a5/10/5K4 w - - 0 1'))).toBe(true); // a e3 -> f1 (knight)
    expect(isInCheck(at('9k/10/10/10/10/10/3c6/5K4 w - - 0 1'))).toBe(true); // c d2 -> f1 (knight)
    expect(isInCheck(at('9k/10/10/10/10/10/4c5/5K4 w - - 0 1'))).toBe(false); // c e2: neither a rook line nor a knight jump to f1
  });
});

describe('castling (king f1 -> i1 with rook j1 -> h1, f1 -> c1 with rook a1 -> d1)', () => {
  const OPEN = 'r4k3r/10/10/10/10/10/10/R4K3R w KQkq - 0 1';

  it('both sides castle; the king moves 3 squares and the rook lands next to it', () => {
    expect(dests(at(OPEN), 'f1')).toEqual(['c1', 'e1', 'e2', 'f2', 'g1', 'g2', 'i1']);
    const kingside = findMove(at(OPEN), 'f1i1');
    expect(kingside?.kind).toBe('castleKingside');
    expect(findMove(at(OPEN), 'f1c1')?.kind).toBe('castleQueenside');
    expect(positionToString(applyMove(at(OPEN), 'f1i1'))).toBe('r4k3r/10/10/10/10/10/10/R6RK1 b kq - 1 1');
    expect(positionToString(applyMove(at(OPEN), 'f1c1'))).toBe('r4k3r/10/10/10/10/10/10/2KR5R b kq - 1 1');
    const black = at(OPEN.replace(' w ', ' b '));
    expect(positionToString(applyMove(black, 'f8i8'))).toBe('r6rk1/10/10/10/10/10/10/R4K3R w KQ - 1 2');
    expect(positionToString(applyMove(black, 'f8c8'))).toBe('2kr5r/10/10/10/10/10/10/R4K3R w KQ - 1 2');
  });

  it('not out of check', () => {
    const pos = at('r4k3r/10/10/5r4/10/10/10/R4K3R w KQkq - 0 1');
    expect(isInCheck(pos)).toBe(true);
    expect(dests(pos, 'f1')).not.toContain('i1');
    expect(dests(pos, 'f1')).not.toContain('c1');
  });

  it('not through an attacked square, nor onto one; queenside the rook may cross an attacked b1', () => {
    for (const [attacker, lost] of [['6r3', 'i1'], ['7r2', 'i1'], ['8r1', 'i1'], ['4r5', 'c1'], ['3r6', 'c1'], ['2r7', 'c1']] as const) {
      const pos = at(`r4k3r/10/10/${attacker}/10/10/10/R4K3R w KQkq - 0 1`);
      expect(isInCheck(pos)).toBe(false);
      expect(dests(pos, 'f1'), attacker).not.toContain(lost);
      expect(dests(pos, 'f1'), attacker).toContain(lost === 'i1' ? 'c1' : 'i1');
    }
    expect(dests(at('r4k3r/10/10/1r8/10/10/10/R4K3R w KQkq - 0 1'), 'f1')).toContain('c1');
    expect(dests(at('r4k3r/10/10/r9/10/10/10/R4K3R w KQkq - 0 1'), 'f1')).toContain('c1'); // only the rook's own square is attacked
  });

  it('not with a piece between king and rook, on the king path or on the rook path', () => {
    for (const [rank1, lost] of [['R4KN2R', 'i1'], ['R4K1N1R', 'i1'], ['R4K2NR', 'i1'], ['RN3K3R', 'c1'], ['R1N2K3R', 'c1'], ['R2N1K3R', 'c1'], ['R3NK3R', 'c1']] as const) {
      expect(dests(at(`r4k3r/10/10/10/10/10/10/${rank1} w KQkq - 0 1`), 'f1'), rank1).not.toContain(lost);
    }
  });

  it('the right is lost when the king moves, when the rook moves and when the rook is captured', () => {
    expect(dests(play(OPEN, ['f1g1', 'f8g8', 'g1f1', 'g8f8']), 'f1')).toEqual(['e1', 'e2', 'f2', 'g1', 'g2']);
    expect(dests(play(OPEN, ['j1j2', 'f8g8', 'j2j1', 'g8f8']), 'f1')).toEqual(['c1', 'e1', 'e2', 'f2', 'g1', 'g2']);
    expect(dests(play(OPEN, ['a1a2', 'f8g8', 'a2a1', 'g8f8']), 'f1')).toEqual(['e1', 'e2', 'f2', 'g1', 'g2', 'i1']);
    // Black's rook takes White's on j1: White loses K (rook captured), Black loses k (rook moved); the king never moved.
    expect(positionToString(applyMove(at(OPEN.replace(' w ', ' b ')), 'j8j1'))).toBe('r4k4/10/10/10/10/10/10/R4K3r w Qq - 0 2');
    expect(positionToString(play(OPEN, ['a1a8']))).toBe('R4k3r/10/10/10/10/10/10/5K3R b Kk - 0 1');
  });

  it('a castling right needs its rook and king on the back rank', () => {
    expect(() => at('r4k3r/10/10/10/10/10/10/5K3R w KQkq - 0 1')).toThrow(/rook/);
    expect(() => at('r4k3r/10/10/10/10/10/5K4/R8R w KQkq - 0 1')).toThrow(/king/);
  });
});

describe('pawns: double step, en passant, promotion', () => {
  it('double step only from the start rank and only over an empty square', () => {
    expect(dests(capablancaStartPosition(), 'e2')).toEqual(['e3', 'e4']);
    expect(dests(at('4k5/10/10/10/10/4n5/4P5/K9 w - - 0 1'), 'e2')).toEqual([]);
    expect(dests(at('4k5/10/10/10/4n5/10/4P5/K9 w - - 0 1'), 'e2')).toEqual(['e3']);
    expect(dests(at('4k5/10/10/10/10/4P5/10/5K4 w - - 0 1'), 'e3')).toEqual(['e4']);
  });

  it('en passant right after the double step, never later', () => {
    const afterDouble = play('4k5/3p6/10/4P5/10/10/10/4K5 b - - 0 1', ['d7d5']);
    expect(positionToString(afterDouble)).toBe('4k5/10/10/3pP5/10/10/10/4K5 w - d6 0 2');
    expect(findMove(afterDouble, 'e5d6')?.kind).toBe('enPassant');
    expect(positionToString(applyMove(afterDouble, 'e5d6'))).toBe('4k5/10/3P6/10/10/10/10/4K5 b - - 0 2');
    expect(findMove(play('4k5/3p6/10/4P5/10/10/10/4K5 b - - 0 1', ['d7d5', 'e1e2', 'e8e7']), 'e5d6')).toBeNull();
    // Black too, on files i / j (past the 8 x 8 board).
    const black = play('4k5/10/10/10/9p/10/8P1/4K5 w - - 0 1', ['i2i4']);
    expect(findMove(black, 'j4i3')?.kind).toBe('enPassant');
  });

  it('en passant that uncovers a rank check on its own king is illegal', () => {
    const pos = play('4k5/3p6/10/K3P4r/10/10/10/10 b - - 0 1', ['d7d5']);
    expect(findMove(pos, 'e5d6')).toBeNull();
    expect(findMove(pos, 'e5e6')).not.toBeNull();
  });

  it('promotes to all six pieces: Q R B N A C, by push and by capture, for both colours', () => {
    const six = ['a', 'b', 'c', 'n', 'q', 'r'];
    const pos = at('r3k5/1P8/10/10/10/10/10/4K5 w - - 0 1');
    expect(dests(pos, 'b7')).toEqual([...six.map((p) => `a8${p}`), ...six.map((p) => `b8${p}`)]);
    expect(dests(at('4k5/10/10/10/10/10/1p8/4K5 b - - 0 1'), 'b2')).toEqual(six.map((p) => `b1${p}`));
    for (const p of six) {
      const after = applyMove(pos, `b7b8${p}`);
      expect(pieceAt(after, 'b8')).toBe(p.toUpperCase());
      expect(pieceAt(after, 'b7')).toBeNull();
    }
    expect(isInCheck(applyMove(pos, 'b7b8c'))).toBe(true); // chancellor b8 checks along rank 8 (c8, d8 empty)
    expect(isInCheck(applyMove(pos, 'b7b8a'))).toBe(false);
    expect(() => applyMove(pos, 'b7b8k')).toThrow(/illegal/);
    expect(() => applyMove(pos, 'b7b8')).toThrow(/illegal/);
  });
});

describe('pins, double check, mate, stalemate', () => {
  it('a pinned archbishop / chancellor keeps only the moves along the pin line', () => {
    expect(dests(at('5r3k/10/10/10/10/5A4/10/5K4 w - - 0 1'), 'f3')).toEqual([]);
    expect(dests(at('5r3k/10/10/10/10/5C4/10/5K4 w - - 0 1'), 'f3')).toEqual(['f2', 'f4', 'f5', 'f6', 'f7', 'f8']);
    expect(dests(at('9k/10/10/1b8/10/3A6/10/5K4 w - - 0 1'), 'd3')).toEqual(['b5', 'c4', 'e2']);
    expect(dests(at('9k/10/10/1b8/10/3C6/10/5K4 w - - 0 1'), 'd3')).toEqual([]);
  });

  it('double check: only the king moves, even when one checker could be captured', () => {
    const pos = at('5r3k/10/10/4R5/10/4a5/10/5K4 w - - 0 1');
    expect(isInCheck(pos)).toBe(true);
    expect(ucis(pos)).toEqual(['f1e1', 'f1e2']);
  });

  it('checkmate and stalemate', () => {
    expect(gameStatus(at('1r7k/10/10/10/10/10/2c7/K9 w - - 0 1'))).toEqual({ kind: 'checkmate', winner: 'b' });
    expect(gameStatus(at('9k/10/10/10/10/1q8/10/K9 w - - 0 1'))).toEqual({ kind: 'stalemate' });
    expect(gameStatus(capablancaStartPosition())).toEqual({ kind: 'ongoing' });
  });
});

describe('position text', () => {
  it('round-trips and refuses malformed input', () => {
    for (const text of [CAPABLANCA_START, 'r4k3r/10/10/3pP5/10/10/10/R4K3R w Kq d6 0 7', '9k/10/10/10/10/10/10/K9 b - - 12 40']) {
      expect(positionToString(at(text))).toBe(text);
    }
    expect(() => at('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCN w KQkq - 0 1')).toThrow(/exactly 10/);
    expect(() => at('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNRR w KQkq - 0 1')).toThrow(/10 squares/);
    expect(() => at('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP w KQkq - 0 1')).toThrow(/8 ranks/);
    expect(() => at('9k/10/10/10/10/10/10/9x w - - 0 1')).toThrow(/unknown piece/);
    expect(() => at('9k/10/10/10/10/10/10/10 w - - 0 1')).toThrow(/one king/);
    expect(() => at('P8k/10/10/10/10/10/10/9K w - - 0 1')).toThrow(/pawn/);
    expect(() => at('9k/10/10/10/10/10/10/9K w - e3 0 1')).toThrow(/en-passant/);
    expect(() => at('9k/10/10/10/10/10/10/9K x - - 0 1')).toThrow(/side to move/);
    expect(() => applyMove(capablancaStartPosition(), 'e2e5')).toThrow(/illegal/);
  });

  it('applyMove never changes its input', () => {
    const start = capablancaStartPosition();
    applyMove(start, 'e2e4');
    expect(positionToString(start)).toBe(CAPABLANCA_START);
  });
});

describe('Fairy-Stockfish reference (test.py at commit 4779441)', () => {
  it('test_legal_moves: a lone king in the corner has exactly a1b1', () => {
    expect(ucis(at('10/10/10/10/10/k9/10/K9 w - - 0 1'))).toEqual(['a1b1']);
  });

  it('test_castling: the exact legal move list after b2b4 f7f5 c2c3 g8d5 a2a4 h8g6 f2f3 i8h6 h2h3', () => {
    const pos = play(CAPABLANCA_START, ['b2b4', 'f7f5', 'c2c3', 'g8d5', 'a2a4', 'h8g6', 'f2f3', 'i8h6', 'h2h3']);
    const published = ['f5f4', 'a7a6', 'b7b6', 'c7c6', 'd7d6', 'e7e6', 'i7i6', 'j7j6', 'a7a5', 'b7b5', 'c7c5', 'e7e5', 'i7i5', 'j7j5', 'b8a6', 'b8c6', 'h6g4', 'h6i4',
      'h6j5', 'h6f7', 'h6g8', 'h6i8', 'd5a2', 'd5b3', 'd5f3', 'd5c4', 'd5e4', 'd5c6', 'd5e6', 'd5f7', 'd5g8', 'j8g8', 'j8h8', 'j8i8', 'e8f7', 'c8b6', 'c8d6', 'g6g2',
      'g6g3', 'g6f4', 'g6g4', 'g6h4', 'g6e5', 'g6g5', 'g6i5', 'g6a6', 'g6b6', 'g6c6', 'g6d6', 'g6e6', 'g6f6', 'g6h8', 'f8f7', 'f8g8', 'f8i8'];
    expect(ucis(pos)).toEqual([...published].sort());
    expect(findMove(pos, 'f8i8')?.kind).toBe('castleKingside');
  });

  it('test_castling: f8i8 after a2a4 f7f5 b2b3 g8d5 b1a3 i8h6 c1a2 h8g6 c2c4; f1i1 after f2f4 g7g6 g1d4 j7j6 h1g3 b8a6 i1h3 h7h6', () => {
    expect(findMove(play(CAPABLANCA_START, ['a2a4', 'f7f5', 'b2b3', 'g8d5', 'b1a3', 'i8h6', 'c1a2', 'h8g6', 'c2c4']), 'f8i8')).not.toBeNull();
    expect(findMove(play(CAPABLANCA_START, ['f2f4', 'g7g6', 'g1d4', 'j7j6', 'h1g3', 'b8a6', 'i1h3', 'h7h6']), 'f1i1')).not.toBeNull();
  });

  it('test_gives_check: no check at the start or after e2e4; check after g2g3 d7d5 a2a3 c8h3', () => {
    expect(isInCheck(capablancaStartPosition())).toBe(false);
    expect(isInCheck(play(CAPABLANCA_START, ['e2e4']))).toBe(false);
    expect(isInCheck(play(CAPABLANCA_START, ['g2g3', 'd7d5', 'a2a3', 'c8h3']))).toBe(true);
  });
});
