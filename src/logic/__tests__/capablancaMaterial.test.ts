import { describe, expect, it } from 'vitest';
import { PIECE_VALUES } from '../analysis';
import { capablancaFenTurn, capablancaMaterialRows } from '../capablancaMaterial';
import type { PieceType } from '../../types/chess';

/**
 * Command #79b: the Capablanca captured-pieces rows count exactly like the classic vs-Bot screen (computeCapturedMaterial + materialValue). Values as LITERALS:
 * archbishop 7 and chancellor 8 are our own choice (CAPABLANCA_SPEC.md, "Captured pieces and material").
 */
const m = (captured?: PieceType) => (captured ? { captured } : {});

describe('Capablanca captured pieces and material', () => {
  it('the point values: P 1, N 3, B 3, R 5, Q 9, archbishop 7, chancellor 8', () => {
    expect([PIECE_VALUES.p, PIECE_VALUES.n, PIECE_VALUES.b, PIECE_VALUES.r, PIECE_VALUES.q, PIECE_VALUES.a, PIECE_VALUES.c]).toEqual([1, 3, 3, 5, 9, 7, 8]);
  });

  it('each row lists the opponent pieces its player took, in play order; only the side ahead gets +N', () => {
    // 1. White takes the archbishop (7) 1... Black takes a pawn (1) 2. quiet 2... Black takes the chancellor (8)
    const rows = capablancaMaterialRows([m('a'), m('p'), m(), m('c')], 'w');
    expect(rows.w).toEqual({ captured: ['a'], iconColor: 'b', advantage: 0 });
    expect(rows.b).toEqual({ captured: ['p', 'c'], iconColor: 'w', advantage: 2 });
  });

  it('a game whose first position has Black to move: the first move is Black\'s', () => {
    const rows = capablancaMaterialRows([m('c'), m('n')], 'b');
    expect(rows.b).toEqual({ captured: ['c'], iconColor: 'w', advantage: 5 });
    expect(rows.w).toEqual({ captured: ['n'], iconColor: 'b', advantage: 0 });
    expect(capablancaFenTurn('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR b KQkq - 0 1')).toBe('b');
    expect(capablancaFenTurn('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1')).toBe('w');
  });

  it('promotions count like the classic screen: the promotion itself adds nothing, a promoted piece that is taken counts as what it became', () => {
    // White promotes to a chancellor (no capture), Black takes it: Black is +8, not +1
    const rows = capablancaMaterialRows([m(), m('c')], 'w');
    expect(rows.b.advantage).toBe(8);
    expect(rows.w.advantage).toBe(0);
  });

  it('level material: no +N on either side', () => {
    const rows = capablancaMaterialRows([m('a'), m('a')], 'w');
    expect([rows.w.advantage, rows.b.advantage]).toEqual([0, 0]);
  });
});
