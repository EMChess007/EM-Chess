import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  activeSeats,
  cellName,
  endWithOnlyBots,
  findMove,
  gameFrom,
  geometryForSeats,
  isAttacked,
  isInCheck,
  legalMoves,
  legalMovesOf,
  moveText,
  parseCell,
  parseMoveText,
  parsePosition,
  perft,
  playMove,
  removeSeat,
  rotateCell,
  serializePosition,
  startGame,
  type Applied,
  type MultiSeatState,
  type SeatCount,
} from '../multiSeat';

/**
 * MULTISEAT_SPEC.md sections 3 and 5-7 on 3 seats (and 5 / 6 where the rule is generic). Positions are built by hand and the expected cells are literals.
 * The move generator is also compared with a second, deliberately naive one written here on the bare geometry. 2 seats against chess.js: multiSeatOracle.test.ts.
 */

interface Setup {
  seats?: SeatCount;
  turn?: number;
  castling?: string;
  ep?: string;
  out?: string;
  quiet?: number;
}

/** "0K:0e1 1R:2e4": owner + letter : cell. Goes through the position string, so an impossible position fails here. */
function position(pieces: string, { seats = 3, turn = 0, castling = '-', ep = '-', out = '-', quiet = 0 }: Setup = {}): MultiSeatState {
  const at = new Map(pieces.split(' ').map((one) => [one.split(':')[1], one.split(':')[0]]));
  const halves = Array.from({ length: seats }, (_, seat) =>
    [4, 3, 2, 1]
      .map((rank) => {
        const row = [...'abcdefgh'].map((file) => at.get(`${seat}${file}${rank}`) ?? '.').join(',');
        return row.replace(/\.(,\.)*/g, (gap) => String((gap.length + 1) / 2));
      })
      .join('/'),
  );
  const text = [halves.join('|'), turn, castling, ep, out, quiet].join(' ');
  const parsed = parsePosition(text);
  if (!parsed) throw new Error(`impossible position: ${text}`);
  return parsed;
}

const game = (pieces: string, setup?: Setup): MultiSeatState => gameFrom(position(pieces, setup)).state;
const sorted = (list: string): string => list.split(' ').sort().join(' ');
const texts = (state: MultiSeatState): string[] => legalMoves(state).map(moveText).sort();
/** Where the piece on `from` may go: target cells (with "=Q" for a promotion). */
const targets = (state: MultiSeatState, from: string, seat = state.turn): string =>
  legalMovesOf(state, seat)
    .map(moveText)
    .filter((text) => text.startsWith(`${from}-`))
    .map((text) => text.slice(4))
    .sort()
    .join(' ');

function play(state: MultiSeatState, ...moves: string[]): Applied {
  let applied: Applied = { state, events: [] };
  for (const text of moves) {
    const move = findMove(applied.state, text);
    if (!move) throw new Error(`${text} is not legal in ${serializePosition(applied.state)}`);
    applied = playMove(applied.state, move);
  }
  return applied;
}

const happened = (applied: Applied): string[] =>
  applied.events.filter((event) => event.kind !== 'move').map((event) => (event.kind === 'gameOver' ? `over ${event.result.reason}` : `${event.kind} ${event.seat}`));

const attacked = (state: MultiSeatState, cell: string, seat: number): boolean => isAttacked(state, parseCell(cell, state.seats), seat);

const KINGS = '0K:0e1 1K:1e1 2K:2e1';

describe('the start', () => {
  it('queen d1, king e1 in every half; seat 0 moves; everybody may castle on both sides', () => {
    expect(serializePosition(startGame(3))).toBe(
      '8/8/0P,0P,0P,0P,0P,0P,0P,0P/0R,0N,0B,0Q,0K,0B,0N,0R|8/8/1P,1P,1P,1P,1P,1P,1P,1P/1R,1N,1B,1Q,1K,1B,1N,1R|8/8/2P,2P,2P,2P,2P,2P,2P,2P/2R,2N,2B,2Q,2K,2B,2N,2R 0 0a0h1a1h2a2h - - 0',
    );
    expect(legalMoves(startGame(3))).toHaveLength(20);
    for (const seats of [5, 6] as const) expect(legalMoves(startGame(seats))).toHaveLength(20);
  });

  it('the turn goes 0, 1, 2, 0 and skips an eliminated seat', () => {
    const opened = play(startGame(3), '0e2-0e4');
    expect(opened.state.turn).toBe(1);
    const two = play(opened.state, '1e2-1e4').state;
    expect(two.turn).toBe(2);
    expect(play(two, '2g1-2f3').state.turn).toBe(0);
    const without1 = removeSeat(startGame(3), 1, 'resignation').state;
    expect(play(without1, '0e2-0e4').state.turn).toBe(2);
  });
});

describe('lines through seams and the centre', () => {
  it('spec 9.1: a bishop on 0b2 chooses its half at the centre; a blocker on a branch stops that branch, one on 0d4 stops both', () => {
    const open = game(`${KINGS} 0B:0b2`);
    expect(targets(open, '0b2')).toBe(sorted('0a1 0a3 0c1 0c3 0d4 1d4 1c3 1b2 1a1 2d4 2c3 2b2 2a1'));
    expect([attacked(open, '1a1', 1), attacked(open, '2a1', 2)]).toEqual([true, true]);

    const oneBranch = game(`${KINGS} 0B:0b2 1N:1d4`);
    expect(targets(oneBranch, '0b2')).toBe(sorted('0a1 0a3 0c1 0c3 0d4 1d4 2d4 2c3 2b2 2a1'));
    expect([attacked(oneBranch, '1a1', 1), attacked(oneBranch, '2a1', 2)]).toEqual([false, true]);

    const both = game(`${KINGS} 0B:0b2 0P:0d4`);
    expect(targets(both, '0b2')).toBe(sorted('0a1 0a3 0c1 0c3'));
    expect([attacked(both, '1a1', 1), attacked(both, '2a1', 2)]).toEqual([false, false]);
  });

  it('the shared cells of two branches are offered once: every move string is unique, each branch is its own move', () => {
    const moves = texts(game(`${KINGS} 0Q:0b2`));
    expect(new Set(moves).size).toBe(moves.length);
    expect(moves.filter((text) => ['0b2-1c3', '0b2-2c3'].includes(text))).toEqual(['0b2-1c3', '0b2-2c3']);
    const five = game('0K:0e1 1K:1e1 2K:2e1 3K:3e1 4K:4e1 0B:0c3', { seats: 5 });
    expect(targets(five, '0c3')).toBe(sorted('0b2 0a1 0b4 1h4 0d2 0d4 1d4 1c3 1b2 1a1 2d4 2c3 2b2 2a1 3d4 3c3 3b2 3a1 4d4 4c3 4b2 4a1'));
  });

  it('a queen on 0d4: diagonals branch, straight lines do not (never 2e4), and the colour rule is about diagonals only', () => {
    const queen = game('0K:0a1 1K:1h1 2K:2h1 0Q:0d4');
    expect(targets(queen, '0d4')).toBe(
      sorted('1e4 1e3 1e2 1e1 0e4 0f4 0g4 0h4 0d3 0d2 0d1 0c4 0b4 0a4 1d4 1c3 1b2 1a1 2d4 2c3 2b2 2a1 0e3 0f2 0g1 0c3 0b2 1f4 1g3 1h2'),
    );
    expect(isInCheck(queen, 1)).toBe(false);
  });

  it('a rook crosses a seam into one half only: files a-d to the left neighbour, e-h to the right one', () => {
    expect(targets(game(`0K:0h1 1K:1a1 2K:2h1 0R:0c4`), '0c4')).toBe(sorted('1f4 1f3 1f2 1f1 0d4 0e4 0f4 0g4 0h4 0c3 0c2 0c1 0b4 0a4'));
    expect(targets(game(`0K:0a1 1K:1a1 2K:2h1 0R:0f4`), '0f4')).toBe(sorted('2c4 2c3 2c2 2c1 0g4 0h4 0f3 0f2 0f1 0e4 0d4 0c4 0b4 0a4'));
  });

  it('knights near the centre have 9 or 10 targets, and check from the extra one', () => {
    expect(targets(game(`${KINGS} 0N:0d3`), '0d3')).toBe(sorted('0c1 0b2 0f2 0b4 0f4 1d4 1f4 2d4'));
    expect(targets(game(`${KINGS} 0N:0d4`), '0d4')).toBe(sorted('0c2 0e2 0b3 0f3 1d3 1f3 1c4 1g4 2d3 2c4'));
    expect(isInCheck(game('0K:0e1 1K:1e1 2K:2d4 0N:0c4'), 2)).toBe(true);
  });

  it('a king on 0d4 steps to the other d4 cells but never straight across to 2e4', () => {
    expect(targets(game('0K:0d4 1K:1a1 2K:2h1 0P:0a2'), '0d4')).toBe(sorted('0c3 0d3 0e3 0c4 0e4 1d4 1e4 1f4 2d4'));
  });
});

describe('pawns', () => {
  it('spec 9.2: 0d4 goes only to 1e4 and captures on 1f4, 1d4, 2d4; from 1e4 it goes down the half', () => {
    const centre = game(`${KINGS} 0P:0d4 1N:1f4 1N:1d4 2N:2d4 2N:2e4`);
    expect(targets(centre, '0d4')).toBe(sorted('1e4 1f4 1d4 2d4'));
    const over = game(`${KINGS} 0P:1e4 1N:1d3 2N:1f3 1N:1d4`);
    expect(targets(over, '1e4')).toBe(sorted('1e3 1d3 1f3'));
    expect(targets(game(`${KINGS} 0P:0e4 2N:2c4 2N:2e4 1N:1e4 1N:1d4`), '0e4')).toBe(sorted('2d4 2c4 2e4 1e4'));
  });

  it('gives check through the centre, in either half', () => {
    const state = game('0K:0e1 1K:1d4 2K:2h1 0P:0d4');
    expect(isInCheck(state, 1)).toBe(true);
    expect(isInCheck(game('0K:0e1 1K:1a1 2K:2d4 0P:0d4'), 2)).toBe(true);
    expect(isInCheck(game('0K:0e1 1K:1e4 2K:2h1 0P:0d4'), 1)).toBe(false);
  });

  it('double step from its own rank 2 only, over two empty cells', () => {
    expect(targets(game(`${KINGS} 0P:0b2`), '0b2')).toBe('0b3 0b4');
    expect(targets(game(`${KINGS} 0P:0b3`), '0b3')).toBe('0b4');
    expect(targets(game(`${KINGS} 0P:0b2 1N:0b4`), '0b2')).toBe('0b3');
    expect(targets(game(`${KINGS} 0P:0b2 1N:0b3`), '0b2')).toBe('');
    expect(sorted(targets(game(`${KINGS} 0P:1b2`), '1b2'))).toBe(sorted('1b1=B 1b1=N 1b1=Q 1b1=R'));
  });

  it('promotes on rank 1 of any other half, an eliminated one too, by a push or a capture', () => {
    const state = game('0K:0e1 1K:1h1 2K:2e1 0P:1b2 1R:1a1 2N:1c1');
    expect(targets(state, '1b2')).toBe(sorted(['1a1', '1b1', '1c1'].flatMap((cell) => ['Q', 'R', 'B', 'N'].map((piece) => `${cell}=${piece}`)).join(' ')));
    const knighted = play(state, '1b2-1c1=N').state;
    expect(serializePosition(knighted).split(' ')[0].split('|')[1]).toBe('8/8/8/1R,1,0N,4,1K');
    const grey = game('0K:0e1 1K:1h1 2K:2e1 0P:1b2', { out: '1r' });
    expect(play(grey, '1b2-1b1=Q').state.cells[parseCell('1b1', 3)]).toBe(5);
  });
});

describe('en passant (Q6)', () => {
  const STEP = '0K:0h1 1K:1h1 2K:2h1 1P:1d2';

  it('spec 9.3: only the player who moves immediately after the double step', () => {
    const right = play(game(`${STEP} 2P:1e4 0P:1c4`, { turn: 1 }), '1d2-1d4').state;
    expect([right.turn, cellName(right.ep)]).toEqual([2, '1d3']);
    expect(targets(right, '1e4')).toBe('1d3 1e3');
    const taken = play(right, '1e4-1d3').state;
    expect(taken.cells[parseCell('1d4', 3)]).toBe(0);
    expect(taken.cells[parseCell('1d3', 3)]).toBe(17);
    expect(taken.quiet).toBe(0);
    // Seat 2 plays something else: seat 0's pawn on 1c4 is too late.
    const late = play(right, '2h1-2g1').state;
    expect([late.turn, late.ep]).toEqual([0, -1]);
    expect(targets(late, '1c4')).toBe('1c3');
  });

  it('with seat 2 eliminated seat 0 is the next player and may capture', () => {
    const state = play(game(`${STEP} 0P:1e4`, { turn: 1, out: '2t' }), '1d2-1d4').state;
    expect(state.turn).toBe(0);
    expect(targets(state, '1e4')).toBe('1d3 1e3');
  });

  it('the seat in between passes (stalemate) or resigns: the next one that moves may still capture; the stepping seat resigns: its grey pawn is taken', () => {
    const passed = play(game('0K:0h1 1K:1h1 2K:2a1 0Q:2b3 1P:1d2 0P:1e4', { turn: 1 }), '1d2-1d4');
    expect(happened(passed)).toEqual(['passed 2']);
    expect(targets(passed.state, '1e4')).toBe('1d3 1e3');

    const stepped = play(game(`${STEP} 0P:1e4 2P:1c4`, { turn: 1 }), '1d2-1d4').state;
    const resigned = removeSeat(stepped, 2, 'resignation').state;
    expect([resigned.turn, targets(resigned, '1e4')]).toEqual([0, '1d3 1e3']);

    const grey = removeSeat(stepped, 1, 'resignation').state;
    expect([grey.turn, targets(grey, '1c4')]).toEqual([2, '1c3 1d3']);
    expect(play(grey, '1c4-1d3').state.cells[parseCell('1d4', 3)]).toBe(0);
  });

  it('a pawn never captures its own side en passant, even when everybody else passed', () => {
    // Seats 1 and 2 are stalemated, so seat 0 moves again right after its own double step past 0c2.
    const state = play(game('0K:0h1 1K:1a1 2K:2a1 0Q:2b3 0Q:1b3 0P:0d2 0P:0c2'), '0d2-0d4');
    expect(happened(state)).toEqual(['passed 1', 'passed 2']);
    expect([state.state.turn, cellName(state.state.ep)]).toEqual([0, '0d3']);
    expect(targets(state.state, '0c2')).toBe('0c3 0c4');
  });

  it('is illegal when it opens a line to the own king', () => {
    // 1f4 - 1e4 - 1d4 - 1c4: the rook on 1c4 sees the king on 1f4 once both pawns are gone.
    const state = play(game('0K:0h1 1K:1h1 2K:1f4 2P:1e4 1P:1d2 0R:1c4', { turn: 1 }), '1d2-1d4').state;
    expect(targets(state, '1e4')).toBe('1e3');
  });
});

describe('castling', () => {
  const ROOKS = `${KINGS} 0R:0a1 0R:0h1 1P:1a2 2P:2a2`;
  const castles = (state: MultiSeatState): string[] => texts(state).filter((text) => text === '0e1-0g1' || text === '0e1-0c1');

  it('king e1 to g1 / c1, the rook to f1 / d1; the right is gone afterwards', () => {
    const state = game(ROOKS, { castling: '0a0h' });
    expect(castles(state)).toEqual(['0e1-0c1', '0e1-0g1']);
    expect(serializePosition(play(state, '0e1-0g1').state)).toContain('8/8/8/0R,4,0R,0K,1|');
    expect(serializePosition(play(state, '0e1-0c1').state)).toContain('8/8/8/2,0K,0R,3,0R|');
    expect(play(state, '0e1-0c1').state.castling).toBe(0);
    expect(castles(game(ROOKS, { castling: '0h' }))).toEqual(['0e1-0g1']);
    expect(castles(game(ROOKS))).toEqual([]);
  });

  it('any opponent stops it: check, a passed cell, the landing cell; an attacked b1 or rook does not; grey attackers do not count', () => {
    const withPiece = (piece: string, out = '-'): string[] => castles(game(`${ROOKS} ${piece}`, { castling: '0a0h', out }));
    for (const seat of [1, 2]) {
      expect(withPiece(`${seat}R:0e3`)).toEqual([]);
      expect(withPiece(`${seat}R:0f3`)).toEqual(['0e1-0c1']);
      expect(withPiece(`${seat}R:0g3`)).toEqual(['0e1-0c1']);
      expect(withPiece(`${seat}R:0d3`)).toEqual(['0e1-0g1']);
      expect(withPiece(`${seat}R:0c3`)).toEqual(['0e1-0g1']);
      expect(withPiece(`${seat}R:0b3`)).toEqual(['0e1-0c1', '0e1-0g1']);
      expect(withPiece(`${seat}R:0h3`)).toEqual(['0e1-0c1', '0e1-0g1']);
      expect(withPiece(`${seat}R:0f3`, `${seat}r`)).toEqual(['0e1-0c1', '0e1-0g1']);
    }
    expect(withPiece('0N:0b1')).toEqual(['0e1-0g1']);
    expect(withPiece('1N:0f1')).toEqual(['0e1-0c1']);
  });

  it('the rights end with a king move, a rook move, a rook captured in its corner, and an elimination', () => {
    const rights = (state: MultiSeatState): string => serializePosition(state).split(' ')[2];
    const state = game(`${ROOKS} 1R:0a3 1R:1a1`, { castling: '0a0h1a' });
    expect(rights(play(state, '0e1-0f1').state)).toBe('1a');
    expect(rights(play(state, '0h1-0h2').state)).toBe('0a1a');
    expect(rights(play(state, '0a1-0b1').state)).toBe('0h1a');
    expect(rights(play(state, '0h1-0h2', '0a3-0a1').state)).toBe('1a');
    expect(rights(removeSeat(state, 0, 'timeout').state)).toBe('1a');
    expect(rights(removeSeat(state, 1, 'timeout').state)).toBe('0a0h');
  });
});

describe('check from any opponent, and living kings (Q8)', () => {
  it('a move may not leave the own king attacked by anyone: a pin by either opponent holds, a pin by a grey piece does not', () => {
    for (const seat of [1, 2]) {
      const pieces = `${KINGS} 0N:0d2 ${seat}B:0b4`;
      expect(targets(game(pieces), '0d2')).toBe('');
      expect(targets(game(pieces, { out: `${seat}t` }), '0d2')).not.toBe('');
    }
  });

  it('spec 9.9: opening a line to a third king is legal; the attacker may not capture it; its owner must answer on its turn', () => {
    const opened = play(game('0K:0e1 1K:1e1 2K:2e1 0N:2e3 1R:2e4'), '2e3-2c4').state;
    expect([opened.turn, isInCheck(opened, 2)]).toEqual([1, true]);
    expect(targets(opened, '2e4')).toContain('2e2');
    expect(targets(opened, '2e4')).not.toContain('2e1');
    const answer = play(opened, '1e1-1f1').state;
    expect(answer.turn).toBe(2);
    expect(texts(answer)).toEqual(['2e1-2d1', '2e1-2f1', '2e1-2f2']);
  });
});

/** Seat 0 mates seat 2's king on 2a1 with 2g3-2g1 (the other rook holds rank 2); seat 1 moves in between. */
const MATE = '0K:0e1 1K:1e1 2K:2a1 0R:2h2 0R:2g3';

describe('mate is decided when the turn arrives', () => {
  it('seat 2 is mated: eliminated on the spot, its turn is used up, its pieces are grey', () => {
    const mating = play(game(`${MATE} 2P:0a3`), '2g3-2g1');
    expect(happened(mating)).toEqual([]);
    expect(activeSeats(mating.state)).toEqual([0, 1, 2]);
    const mated = play(mating.state, '1e1-1f1');
    expect(happened(mated)).toEqual(['eliminated 2']);
    expect([mated.state.turn, activeSeats(mated.state)]).toEqual([0, [0, 1]]);
    expect(mated.state.out).toEqual([{ seat: 2, reason: 'checkmate' }]);
    expect(mated.state.result).toBeNull();
  });

  it('spec 9.4: seat 1 captures the checking piece first: nobody is eliminated', () => {
    const saved = play(game(`${MATE} 1B:2e3`), '2g3-2g1', '2e3-2g1');
    expect(happened(saved)).toEqual([]);
    expect([saved.state.turn, activeSeats(saved.state)]).toEqual([2, [0, 1, 2]]);
  });

  it('spec 9.5: a check by seat 1 ends when seat 1 resigns, and its grey rook may be captured', () => {
    const state = game(`${KINGS} 1R:2e2`, { turn: 2 });
    expect(isInCheck(state, 2)).toBe(true);
    const free = removeSeat(state, 1, 'resignation').state;
    expect([free.turn, isInCheck(free, 2)]).toEqual([2, false]);
    expect(targets(free, '2e1')).toBe(sorted('2d1 2d2 2e2 2f1 2f2'));
  });

  it('spec 9.6: a piece pinned by a player who is then mated is free again', () => {
    const pieces = '0K:0e1 1K:1e1 2K:2a1 1R:2h1 1R:2g2 0N:0d2 2B:0b4';
    expect(targets(position(pieces, { turn: 2 }), '0d2', 0)).toBe('');
    const mated = gameFrom(position(pieces, { turn: 2 }));
    expect(happened(mated)).toEqual(['eliminated 2']);
    expect(targets(mated.state, '0d2')).toBe(sorted('0b1 0f1 0b3 0f3 0c4 0e4'));
  });

  it('seats are looked at one at a time: seat 1 is mated first, and with it goes its check on seat 2', () => {
    const pieces = '0K:0e1 1K:1a1 2K:2e1 0R:1h1 0R:1g2 1N:2c2';
    const state = gameFrom(position(pieces, { turn: 1 }));
    expect(happened(state)).toEqual(['eliminated 1']);
    expect([state.state.turn, isInCheck(state.state, 2)]).toEqual([2, false]);
    expect(isInCheck(position(pieces, { turn: 1 }), 2)).toBe(true);
  });

  it('two mates in a row leave one player: the winner, then the last eliminated, then the first', () => {
    const state = gameFrom(position('0K:0e1 1K:1a1 2K:2a1 0R:1h1 0R:1g2 0R:2h1 0R:2g2', { turn: 1 }));
    expect(happened(state)).toEqual(['eliminated 1', 'eliminated 2', 'over lastStanding']);
    expect(state.state.result).toEqual({ reason: 'lastStanding', winners: [0], places: [1, 3, 2] });
    expect(legalMoves(state.state)).toEqual([]);
  });
});

describe('stalemate (Q2)', () => {
  const STUCK = '0K:0e1 1K:1e1 2K:2a1 0Q:2b3';

  it('spec 9.7: three active: the turn is passed and the player stays in; two active: a draw', () => {
    const passed = play(game(STUCK, { turn: 1 }), '1e1-1f1');
    expect(happened(passed)).toEqual(['passed 2']);
    expect([passed.state.turn, activeSeats(passed.state), passed.state.quiet]).toEqual([0, [0, 1, 2], 2]);
    const again = play(passed.state, '2b3-2b4', '1f1-1e1').state;
    expect([again.turn, targets(again, '2a1')]).toEqual([2, '2a2']);

    const two = gameFrom(position(STUCK, { turn: 2, out: '1r' }));
    expect(happened(two)).toEqual(['over stalemate']);
    expect(two.state.result).toEqual({ reason: 'stalemate', winners: [0, 2], places: [1, 3, 1] });
  });

  it('everybody stalemated: a draw for all active players', () => {
    // In every half: the king on a1 behind its own blocked b-pawn, locked in by two pawns of the next seat on a2 and b3.
    const locked = (seats: number): string =>
      Array.from({ length: seats }, (_, seat) => `${seat}K:${seat}a1 ${seat}P:${seat}b2 ${(seat + 1) % seats}P:${seat}a2 ${(seat + 1) % seats}P:${seat}b3`).join(' ');
    const three = gameFrom(position(locked(3)));
    expect(happened(three)).toEqual(['passed 0', 'passed 1', 'passed 2', 'over allStalemated']);
    expect(three.state.result).toEqual({ reason: 'allStalemated', winners: [0, 1, 2], places: [1, 1, 1] });
    expect(gameFrom(position(locked(5), { seats: 5 })).state.result?.reason).toBe('allStalemated');
  });
});

describe('grey pieces (Q3), resigning and time', () => {
  it('spec 9.8: a grey rook gives no check, blocks a line, and is captured, also by a king when no active player attacks the cell', () => {
    const grey = game(`${KINGS} 1R:0e2`, { out: '1r' });
    expect(isInCheck(grey, 0)).toBe(false);
    expect(targets(grey, '0e1')).toBe(sorted('0d1 0f1 0d2 0e2 0f2'));
    const blocked = game(`${KINGS} 1R:0e2 2R:0e4`, { out: '1r' });
    expect(isInCheck(blocked, 0)).toBe(false);
    expect(targets(blocked, '0e1')).toBe(sorted('0d1 0f1 0d2 0f2'));
    expect(legalMovesOf(grey, 0).every((move) => cellName(move.from) === '0e1')).toBe(true);
  });

  it('the grey king is captured like any grey piece; a living one never', () => {
    const pieces = `${KINGS} 0R:1e3 0P:0a2`;
    expect(targets(game(pieces, { out: '1t' }), '1e3')).toContain('1e1');
    expect(targets(game(pieces), '1e3')).not.toContain('1e1');
    const taken = play(game(pieces, { out: '1t', quiet: 7 }), '1e3-1e1').state;
    expect([taken.cells.includes(14), taken.quiet, taken.result]).toEqual([false, 0, null]);
  });

  it('resigning on turn passes the turn, out of turn it does not; both restart the counters; the last one standing wins', () => {
    const state = game(`${KINGS} 0R:0a1`, { turn: 1, quiet: 20 });
    const onTurn = removeSeat(state, 1, 'timeout');
    expect(happened(onTurn)).toEqual(['eliminated 1']);
    expect([onTurn.state.turn, onTurn.state.quiet, onTurn.state.out]).toEqual([2, 0, [{ seat: 1, reason: 'timeout' }]]);
    const outOfTurn = removeSeat(state, 0, 'resignation');
    expect([outOfTurn.state.turn, happened(outOfTurn)]).toEqual([1, ['eliminated 0', 'over kingsOnly']]);
    const won = removeSeat(onTurn.state, 2, 'resignation').state;
    expect(won.result).toEqual({ reason: 'lastStanding', winners: [0], places: [1, 3, 2] });
    // Nothing more happens after the end, to a seat that is out, or to a seat that does not exist.
    expect(removeSeat(won, 0, 'timeout')).toEqual({ state: won, events: [] });
    expect(removeSeat(onTurn.state, 1, 'timeout').state).toBe(onTurn.state);
    for (const nobody of [3, -1]) expect(removeSeat(state, nobody, 'timeout').state).toBe(state);
  });

  it('Q9, only bots left: the game ends as it stands, the seats still active share first place, the others keep the order they went out in; nothing after a result', () => {
    const outcome = (seats: SeatCount, ...gone: number[]) => {
      const state = gone.reduce((now, seat) => removeSeat(now, seat, 'resignation').state, startGame(seats));
      const ended = endWithOnlyBots(state);
      expect([happened(ended), ended.state.cells, ended.state.turn]).toEqual([['over onlyBots'], state.cells, state.turn]);
      expect(endWithOnlyBots(ended.state)).toEqual({ state: ended.state, events: [] });
      return ended.state.result;
    };
    expect(outcome(3, 1)).toEqual({ reason: 'onlyBots', winners: [0, 2], places: [1, 3, 1] });
    expect(outcome(5, 4, 0)).toEqual({ reason: 'onlyBots', winners: [1, 2, 3], places: [4, 1, 1, 1, 5] });
    expect(outcome(6, 2)).toEqual({ reason: 'onlyBots', winners: [0, 1, 3, 4, 5], places: [1, 1, 6, 1, 1, 1] });
    const won = removeSeat(removeSeat(startGame(3), 0, 'timeout').state, 1, 'resignation').state;
    expect(endWithOnlyBots(won)).toEqual({ state: won, events: [] });
  });

  it('with two players left the game goes on under the same rules, and a mate ends it', () => {
    const state = game(`${MATE} 1N:1a3`, { out: '1r' });
    const won = play(state, '2g3-2g1');
    expect(happened(won)).toEqual(['eliminated 2', 'over lastStanding']);
    expect(won.state.result).toEqual({ reason: 'lastStanding', winners: [0], places: [1, 3, 2] });
    expect(playMove(won.state, legalMoves(state)[0])).toEqual({ state: won.state, events: [] });
  });
});

describe('draws (Q5): the active players share first place', () => {
  const ROUND = ['0a1-0a2', '1e1-1f1', '2e1-2f1', '0a2-0a1', '1f1-1e1', '2f1-2e1'];

  it('threefold repetition, at the third time and not before', () => {
    const state = game(`${KINGS} 0R:0a1`);
    const almost = play(state, ...ROUND, ...ROUND.slice(0, 5)).state;
    expect(almost.result).toBeNull();
    const drawn = play(almost, '2f1-2e1');
    expect(happened(drawn)).toEqual(['over repetition']);
    expect(drawn.state.result).toEqual({ reason: 'repetition', winners: [0, 1, 2], places: [1, 1, 1] });
  });

  it('a lost castling right makes another position: the first occurrence does not count', () => {
    const state = game(`${KINGS} 0R:0a1`, { castling: '0a' });
    expect(play(state, ...ROUND, ...ROUND).state.result).toBeNull();
    expect(play(state, ...ROUND, ...ROUND, ROUND[0]).state.result?.reason).toBe('repetition');
  });

  it('an en passant right counts only when it can be used', () => {
    const round = ['2h1-2g1', '0h1-0g1', '1h1-1g1', '2g1-2h1', '0g1-0h1', '1g1-1h1'];
    const step = (enemy: string): MultiSeatState => play(game(`0K:0h1 1K:1h1 2K:2h1 1P:1d2 ${enemy}`, { turn: 1 }), '1d2-1d4').state;
    // 2P on 1e4 could have captured the first time: the position after the step is not the later ones.
    expect(play(step('2P:1e4'), ...round, ...round).state.result).toBeNull();
    // 0P on 1e4 could not (seat 2 was next): all three are the same.
    expect(play(step('0P:1e4'), ...round, ...round).state.result?.reason).toBe('repetition');
  });

  it('50 full rounds: 150 quiet turns with three active players, 100 with two; a pass counts as a turn', () => {
    const at = (quiet: number, out = '-'): Applied => play(game(`${KINGS} 0R:0a1`, { quiet, out }), '0a1-0a2');
    expect(at(148).state.result).toBeNull();
    expect(happened(at(149))).toEqual(['over fiftyRounds']);
    expect(at(98, '1r').state.result).toBeNull();
    expect(at(99, '1r').state.result).toEqual({ reason: 'fiftyRounds', winners: [0, 2], places: [1, 3, 1] });
    const passing = (quiet: number): Applied => play(game('0K:0e1 1K:1e1 2K:2a1 0Q:2b3', { turn: 1, quiet }), '1e1-1f1');
    expect(happened(passing(147))).toEqual(['passed 2']);
    expect(happened(passing(148))).toEqual(['passed 2', 'over fiftyRounds']);
  });

  it('a pawn move, a capture (a grey piece too) and an elimination start the count again', () => {
    const state = game(`${KINGS} 0R:0a1 0P:0h2 1N:0a3`, { quiet: 99, out: '1r' });
    expect(play(state, '0h2-0h3').state.quiet).toBe(0);
    expect(play(state, '0a1-0a3').state.quiet).toBe(0);
    const mated = play(game(MATE, { quiet: 140 }), '2g3-2g1', '1e1-1f1').state;
    expect([mated.quiet, mated.result, Object.values(mated.seen)]).toEqual([0, null, [1]]);
  });

  it('kings only: grey pieces do not count, a single minor piece keeps the game alive', () => {
    const last = play(game(`${KINGS} 1P:0e2 2N:2a3`, { out: '2r' }), '0e1-0e2');
    expect(happened(last)).toEqual(['over kingsOnly']);
    expect(last.state.result).toEqual({ reason: 'kingsOnly', winners: [0, 1], places: [1, 1, 3] });
    expect(game(`${KINGS} 1B:1c1`).result).toBeNull();
  });
});

describe('move and position strings', () => {
  it('a move string names one legal move; anything else finds none', () => {
    const state = startGame(3);
    expect(parseMoveText('0b2-2b2', 3)).toEqual({ from: 9, to: 73, promotion: 0 });
    expect(parseMoveText('1b2-1b1=N', 3)).toEqual({ from: 41, to: 33, promotion: 2 });
    for (const bad of ['', '0e2', '0e2-3e4', '3e2-0e4', '0e2-0e9', '0e2-0e4=K', '0e2-0e4=P', '0e20e4', ' 0e2-0e4', '0e2-0e4=q']) {
      expect(parseMoveText(bad, 3)).toBeNull();
      expect(findMove(state, bad)).toBeNull();
    }
    for (const illegal of ['0e2-0e2', '1e2-1e4', '0e1-0e2', '0e2-0e4=Q']) expect(findMove(state, illegal)).toBeNull();
    expect(findMove(game(`${KINGS} 0P:1b2`), '1b2-1b1')).toBeNull();
  });

  it('a position string has one spelling; malformed and impossible ones are refused', () => {
    const good = '8/8/8/0R,3,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3 0 0a - - 0';
    expect(serializePosition(parsePosition(good)!)).toBe(good);
    const swaps: [string, string][] = [
      ['0R,3,0K,3', '0R,1,2,0K,3'], // two gaps side by side
      ['0R,3,0K,3', '0R,3,0K,2'], // seven files
      ['0R,3,0K,3', '0R,3,0K,4'], // nine files
      ['0R,3,0K,3', '0R,3,0K,0P,0P,0P,0P'],
      ['0R,3,0K,3', '3R,3,0K,3'], // no seat 3
      ['0R,3,0K,3', '0R,3,0X,3'],
      ['0R,3,0K,3', '0R,7'], // no king
      ['0R,3,0K,3', '0R,3,0K,0K,2'], // two kings
      ['0R,3,0K,3', '0R,0P,2,0K,3'], // a pawn on rank 1
      ['0R,3,0K,3', '0R,4,0K,2'], // the right to castle without the king at home
      ['0R,3,0K,3', '1,0R,2,0K,3'], // ... without the rook
      ['0 0a', '3 0a'],
      ['0 0a', '0 0h'],
      ['0 0a', '0 0a0a'],
      ['0a - - 0', '0a 1d3 - 0'], // nothing stepped
      ['0a - - 0', '0a x - 0'],
      ['0a - - 0', '0a - 0m 0'], // the seat to move is out
      ['0a - - 0', '0a - 1m1r 0'],
      ['0a - - 0', '0a - 3m 0'],
      ['0a - - 0', '0a - 1x 0'],
      ['0a - - 0', '0a - - -1'],
      ['0a - - 0', '0a - - 01'],
      ['0a - - 0', '0a - -'],
      ['|8/8/8/4,2K,3', '|8/8/8/4,2K,3|8/8/8/8'], // four seats
      ['|8/8/8/4,2K,3', '|8/8/4,2K,3'],
    ];
    for (const [from, to] of swaps) {
      expect(good).toContain(from);
      expect([to, parsePosition(good.replace(from, to))]).toEqual([to, null]);
    }
  });

  it('en passant, eliminations in order and the counter survive the round trip', () => {
    const text = serializePosition(play(position('0K:0h1 1K:1h1 2K:2h1 3K:3h1 4K:4h1 1P:1d2 0P:0a2', { seats: 5, turn: 1, out: '4m2t' }), '1d2-1d4').state);
    expect(text.split(' ').slice(1)).toEqual(['3', '-', '1d3', '4m2t', '0']);
    expect(serializePosition(parsePosition(text)!)).toBe(text);
    expect(parsePosition(text)!.out).toEqual([{ seat: 4, reason: 'checkmate' }, { seat: 2, reason: 'timeout' }]);
  });
});

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded random play; visits every position that still has a player to move. */
function randomGame(seats: SeatCount, seed: number, plies: number, visit: (state: MultiSeatState) => void): MultiSeatState {
  const random = mulberry32(seed);
  let state = startGame(seats);
  for (let ply = 0; ply < plies && !state.result; ply++) {
    visit(state);
    const moves = legalMoves(state);
    const lively = moves.filter((move) => move.captured || move.kind !== 'plain' || move.promotion);
    const pool = lively.length > 0 && random() < 0.4 ? lively : moves;
    state = playMove(state, pool[Math.floor(random() * pool.length)]).state;
    if (random() < 0.004) state = removeSeat(state, Math.floor(random() * seats), 'resignation').state;
  }
  return state;
}

/** The second generator: pieces as [seat, letter], attacks always computed FORWARDS from the attacker, no tables, no shared code but the geometry. */
function naiveMoves(state: MultiSeatState): string[] {
  const g = geometryForSeats(state.seats);
  const me = state.turn;
  const alive = activeSeats(state);
  type Board = ([number, string] | null)[];
  const start: Board = state.cells.map((piece) => (piece === 0 ? null : [Math.floor(piece / 8), '.PNBRQK'[piece % 8]]));
  const reach = (board: Board, from: number): number[] => {
    const [seat, letter] = board[from]!;
    const near = g.neighbours[from];
    const home = Math.floor(from / 32) === seat;
    if (letter === 'P') return home ? [...near.forwardLeft, ...near.forwardRight] : [...near.backLeft, ...near.backRight];
    if (letter === 'N') return [...g.knights[from]];
    if (letter === 'K') return [...g.kings[from]];
    const rays = [...(letter === 'B' ? [] : g.orthogonalRays[from]), ...(letter === 'R' ? [] : g.diagonalRays[from])];
    const found = new Set<number>();
    for (const ray of rays) {
      const stop = ray.cells.findIndex((cell) => board[cell]);
      for (const cell of stop < 0 ? ray.cells : ray.cells.slice(0, stop + 1)) found.add(cell);
    }
    return [...found];
  };
  const hit = (board: Board, cell: number): boolean => board.some((piece, from) => piece && piece[0] !== me && alive.includes(piece[0]) && reach(board, from).includes(cell));
  const moves: string[] = [];
  const attempt = (from: number, to: number, alsoEmpty = -1): void => {
    const board = start.slice();
    board[to] = board[from];
    board[from] = null;
    if (alsoEmpty >= 0) board[alsoEmpty] = null;
    if (hit(board, board.findIndex((piece) => piece?.[0] === me && piece[1] === 'K'))) return;
    const text = `${cellName(from)}-${cellName(to)}`;
    if (start[from]![1] === 'P' && Math.floor((to % 32) / 8) === 0) moves.push(...['=B', '=N', '=Q', '=R'].map((promotion) => text + promotion));
    else moves.push(text);
  };
  start.forEach((piece, from) => {
    if (!piece || piece[0] !== me) return;
    const pawn = piece[1] === 'P';
    for (const to of reach(start, from)) {
      const target = start[to];
      const prey = target !== null && target[0] !== me && !(target[1] === 'K' && alive.includes(target[0]));
      if (prey || (!pawn && !target)) attempt(from, to);
      if (pawn && to === state.ep && Math.floor(to / 32) !== me) attempt(from, to, to + 8);
    }
    if (!pawn) return;
    const ahead = (cell: number): number | undefined => (Math.floor(cell / 32) === me ? g.neighbours[cell].forward : g.neighbours[cell].back)[0];
    const one = ahead(from)!;
    if (start[one]) return;
    attempt(from, one);
    if (from >= me * 32 + 8 && from < me * 32 + 16 && !start[ahead(one)!]) attempt(from, ahead(one)!);
  });
  const e1 = me * 32 + 4;
  const quiet = (...cells: number[]): boolean => cells.every((cell) => !hit(start, cell));
  const empty = (...cells: number[]): boolean => cells.every((cell) => !start[cell]);
  if (state.castling & (1 << (2 * me)) && empty(e1 - 1, e1 - 2, e1 - 3) && quiet(e1, e1 - 1, e1 - 2)) moves.push(`${cellName(e1)}-${cellName(e1 - 2)}`);
  if (state.castling & (2 << (2 * me)) && empty(e1 + 1, e1 + 2) && quiet(e1, e1 + 1, e1 + 2)) moves.push(`${cellName(e1)}-${cellName(e1 + 2)}`);
  return moves.sort();
}

/** The same position with every half and every seat moved `by` seats clockwise. */
const rotated = (state: MultiSeatState, by: number): MultiSeatState => {
  const { seats } = state;
  const turn = (seat: number): number => (seat + by) % seats;
  const cells = state.cells.slice();
  state.cells.forEach((piece, cell) => (cells[rotateCell(cell, by, seats)] = piece === 0 ? 0 : turn(Math.floor(piece / 8)) * 8 + (piece % 8)));
  let castling = 0;
  for (let seat = 0; seat < seats; seat++) castling |= ((state.castling >> (seat * 2)) & 3) << (turn(seat) * 2);
  const position: MultiSeatState = {
    ...state,
    cells,
    castling,
    turn: turn(state.turn),
    out: state.out.map((gone) => ({ ...gone, seat: turn(gone.seat) })),
    ep: state.ep < 0 ? -1 : rotateCell(state.ep, by, seats),
  };
  return gameFrom(position).state;
};
const turnText = (text: string, by: number, seats: number): string => text.replace(/\d(?=[a-h])/g, (seat) => String((Number(seat) + by) % seats));

describe('the whole generator', () => {
  it.each([
    [3, 1],
    [3, 2],
    [3, 3],
    [5, 1],
    [6, 1],
  ] as const)('%i seats, seed %i: equals the naive second generator at every ply; strings round-trip; the state stays consistent', (seats, seed) => {
    let positions = 0;
    for (let g = 0; g < 4; g++) {
      randomGame(seats, seed * 1000 + g, 120, (state) => {
        const moves = texts(state);
        expect(moves).toEqual(naiveMoves(state));
        expect(new Set(moves).size).toBe(moves.length);
        const text = serializePosition(state);
        expect(serializePosition(parsePosition(text)!)).toBe(text);
        expect(gameFrom(parsePosition(text)!).state.turn).toBe(state.turn);
        positions++;
      });
    }
    expect(positions).toBeGreaterThan(200);
  });

  it('a state survives JSON, and playing a move does not change the state it was played on', () => {
    const state = randomGame(3, 77, 40, () => undefined);
    const before = JSON.stringify(state);
    const after = playMove(state, legalMoves(state)[0]);
    expect(JSON.stringify(state)).toBe(before);
    expect(playMove(JSON.parse(before) as MultiSeatState, legalMoves(state)[0])).toEqual(after);
  });

  it('3 seats, perft from the start, the same whoever moves first', () => {
    const start = startGame(3);
    const counts = [1, 2, 3].map((depth) => perft(start, depth));
    expect(counts).toEqual([20, 400, 8000]);
    for (const by of [1, 2]) expect([1, 2, 3].map((depth) => perft(rotated(start, by), depth))).toEqual(counts);
  });

  it('3 seats, perft depth 4 = 178080, counted by both generators', () => {
    const start = startGame(3);
    expect(perft(start, 4)).toBe(178080);
    const naive = (state: MultiSeatState, depth: number): number =>
      depth === 1 ? naiveMoves(state).length : legalMoves(state).reduce((sum, move) => sum + naive(playMove(state, move).state, depth - 1), 0);
    expect(naive(start, 4)).toBe(178080);
  }, 120_000);

  it.each([3, 5, 6] as const)('%i seats: turning the position by one seat turns the legal moves with it and keeps the perft', (seats) => {
    let compared = 0;
    randomGame(seats, 4242, 90, (state) => {
      if (compared++ % 6 !== 0) return;
      const image = rotated(state, 1);
      expect(texts(image)).toEqual(texts(state).map((text) => turnText(text, 1, seats)).sort());
      if (compared % 30 === 1) expect(perft(image, 2)).toBe(perft(gameFrom(state).state, 2));
    });
    expect(compared).toBeGreaterThan(40);
  });
});

it('the engine imports nothing outside its own folder (it will be mirrored to the backend unchanged)', () => {
  const dir = path.join(__dirname, '..', 'multiSeat');
  const files = fs.readdirSync(dir).filter((file) => file.endsWith('.ts'));
  expect(files.sort()).toEqual(['bot.ts', 'game.ts', 'geometry.ts', 'index.ts', 'moves.ts', 'state.ts']);
  for (const file of files) {
    const imports = [...fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/(?:from|import|require\()\s*'([^']+)'/g)].map((match) => match[1]);
    expect(imports.filter((name) => !/^\.\/(game|geometry|moves|state)$/.test(name))).toEqual([]);
  }
});
