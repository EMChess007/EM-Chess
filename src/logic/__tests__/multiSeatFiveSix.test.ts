import { describe, expect, it } from 'vitest';
import {
  activeSeats,
  cellName,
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
  serializePosition,
  startGame,
  type Applied,
  type MultiSeatState,
} from '../multiSeat';

/**
 * THE ENGINE ON 5 AND 6 SEATS (command #94): MULTISEAT_SPEC.md sections 2, 3 and 5-7 and every position of section 9, as multiSeatRules.test.ts has them on 3 seats. Expected cells are literals. What only
 * these boards have is what is asked here: 4 or 5 branches at the centre, halves that touch each other in the centre point alone, attacks from a far half, long ways round the table. The naive second
 * generator and the rotation proof already run on 5 and 6 seats (multiSeatRules.test.ts), the geometry's invariants too (multiSeatGeometry.test.ts).
 */
type Seats = 5 | 6;
const BOTH: readonly Seats[] = [5, 6];
const everySeat = (seats: Seats): number[] => Array.from({ length: seats }, (_, seat) => seat);

interface Setup {
  turn?: number;
  castling?: string;
  ep?: string;
  out?: string;
  quiet?: number;
}

/** "0K:0e1 1R:2e4": owner + letter : cell. A seat without a king in the list gets it on its own e1. */
function position(seats: Seats, pieces: string, { turn = 0, castling = '-', ep = '-', out = '-', quiet = 0 }: Setup = {}): MultiSeatState {
  const at = new Map(pieces.split(' ').map((one) => [one.split(':')[1], one.split(':')[0]]));
  for (const seat of everySeat(seats)) if (!pieces.includes(`${seat}K:`)) at.set(`${seat}e1`, `${seat}K`);
  const halves = everySeat(seats).map((seat) =>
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

const game = (seats: Seats, pieces: string, setup?: Setup): MultiSeatState => gameFrom(position(seats, pieces, setup)).state;
const sorted = (list: string): string => list.split(' ').sort().join(' ');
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
/** King moves e1-f1 of these seats, one after the other. */
const shuffle = (seats: readonly number[], from = 'e', to = 'f'): string[] => seats.map((seat) => `${seat}${from}1-${seat}${to}1`);

describe('the board', () => {
  it.each([
    [5, 160, '4d4', '4c4', '4b4', '4a4'],
    [6, 192, '5d4', '5c4', '5b4', '5a4'],
  ] as const)('%i seats: %i cells; a half has common edges with its two neighbours only (spec section 2)', (seats, cells, e4, f4, g4, h4) => {
    const { cellCount, neighbours } = geometryForSeats(seats);
    expect(cellCount).toBe(cells);
    const over = (cell: string): string => neighbours[parseCell(cell, seats)].forward.map(cellName).join(' ');
    expect(['0a4', '0b4', '0c4', '0d4'].map(over)).toEqual(['1h4', '1g4', '1f4', '1e4']);
    expect(['0e4', '0f4', '0g4', '0h4'].map(over)).toEqual([e4, f4, g4, h4]);
    // no straight step of any cell of half 0 leads into a half further away
    const near = new Set([0, 1, seats - 1]);
    for (let cell = 0; cell < 32; cell++) {
      const { forward, back, left, right } = neighbours[cell];
      for (const next of [...forward, ...back, ...left, ...right]) expect(near.has(Math.floor(next / 32)), `${cellName(cell)}-${cellName(next)}`).toBe(true);
    }
  });

  it.each([
    [5, '0c3 0d3 0e3 0c4 0e4 1d4 1e4 1f4 2d4 3d4 4d4', '0f3 0e3 0d3 0f4 0d4 1e4 2e4 3e4 4e4 4d4 4c4'],
    [6, '0c3 0d3 0e3 0c4 0e4 1d4 1e4 1f4 2d4 3d4 4d4 5d4', '0f3 0e3 0d3 0f4 0d4 1e4 2e4 3e4 4e4 5e4 5d4 5c4'],
  ] as const)('%i seats: a king on 0d4 steps to every other d4 and to no e4 but its two neighbours; on 0e4 the other way round', (seats, fromD, fromE) => {
    expect(targets(game(seats, '0K:0d4'), '0d4')).toBe(sorted(fromD));
    expect(targets(game(seats, '0K:0e4'), '0e4')).toBe(sorted(fromE));
  });
});

describe.each(BOTH)('%i seats: the start and the turn', (seats) => {
  it('Q4: queen d1, king e1 in every half; 20 moves for seat 0, 400 pairs; everybody may castle on both sides', () => {
    const start = startGame(seats);
    for (const seat of everySeat(seats)) {
      const row = [...'abcdefgh'].map((file) => start.cells[parseCell(`${seat}${file}1`, seats)] & 7);
      expect(row).toEqual([4, 2, 3, 5, 6, 3, 2, 4]);
      expect([...'abcdefgh'].every((file) => start.cells[parseCell(`${seat}${file}2`, seats)] === seat * 8 + 1)).toBe(true);
    }
    expect(start.cells.filter((piece) => piece !== 0)).toHaveLength(seats * 16);
    expect(serializePosition(start).split(' ').slice(1)).toEqual(['0', seats === 5 ? '0a0h1a1h2a2h3a3h4a4h' : '0a0h1a1h2a2h3a3h4a4h5a5h', '-', '-', '0']);
    expect([perft(start, 1), perft(start, 2)]).toEqual([20, 400]);
  });

  it('the turn goes round every seat and skips the eliminated ones, two in a row too', () => {
    let state = startGame(seats);
    for (const seat of [...everySeat(seats), 0]) {
      expect(state.turn).toBe(seat);
      state = play(state, state.cells[parseCell(`${seat}e2`, seats)] === 0 ? `${seat}d2-${seat}d3` : `${seat}e2-${seat}e3`).state;
    }
    const short = removeSeat(removeSeat(startGame(seats), 1, 'resignation').state, 2, 'timeout').state;
    expect(play(short, '0e2-0e4').state.turn).toBe(3);
  });
});

describe.each(BOTH)('%i seats: the centre (Q1)', (seats) => {
  const others = everySeat(seats).slice(1);

  it('spec 9.1: a bishop on 0b2 goes on into every other half; a blocker on a branch stops that branch only, one on 0d4 all of them', () => {
    const line = (seat: number): string => `${seat}d4 ${seat}c3 ${seat}b2 ${seat}a1`;
    const open = game(seats, '0B:0b2');
    expect(targets(open, '0b2')).toBe(sorted(`0a1 0a3 0c1 0c3 0d4 ${others.map(line).join(' ')}`));
    expect(others.map((seat) => attacked(open, `${seat}a1`, seat))).toEqual(others.map(() => true));

    const blocked = game(seats, '0B:0b2 1N:3d4');
    expect(targets(blocked, '0b2')).toBe(sorted(`0a1 0a3 0c1 0c3 0d4 3d4 ${others.filter((seat) => seat !== 3).map(line).join(' ')}`));
    expect(others.filter((seat) => !attacked(blocked, `${seat}a1`, seat))).toEqual([3]);

    const all = game(seats, '0B:0b2 0P:0d4');
    expect(targets(all, '0b2')).toBe(sorted('0a1 0a3 0c1 0c3'));
    expect(others.some((seat) => attacked(all, `${seat}a1`, seat))).toBe(false);
  });

  it('a queen on 0d4: her diagonals keep their colour in every half, her straight lines follow the rook rule into one half', () => {
    const queen = targets(game(seats, '0K:0a1 0Q:0d4'), '0d4');
    const straight = '1e4 1e3 1e2 0e4 0f4 0g4 0h4 0d3 0d2 0d1 0c4 0b4 0a4';
    const diagonal = `0e3 0f2 0g1 0c3 0b2 1f4 1g3 1h2 ${others.map((seat) => `${seat}d4 ${seat}c3 ${seat}b2 ${seat}a1`).join(' ')}`;
    // (1e1 has a living king: attacked, never a target)
    expect(queen).toBe(sorted(`${straight} ${diagonal}`));
    expect(targets(game(seats, '0K:0a1 0R:0d4'), '0d4')).toBe(sorted(straight));
    expect(new Set(queen.split(' ')).size).toBe(queen.split(' ').length);
  });

  it('a knight reaches the two halves next to its own, never a far one', () => {
    const last = seats - 1;
    expect(targets(game(seats, '0N:0d4'), '0d4')).toBe(sorted(`0c2 0e2 0b3 0f3 1d3 1f3 1c4 1g4 ${last}d3 ${last}c4`));
  });

  it('check comes from any seat: a bishop of the far half through the centre, on whichever king is on its colour', () => {
    const state = game(seats, '0K:0a1 2K:2b2 3B:3c3 4K:4d2');
    expect(everySeat(seats).map((seat) => isInCheck(state, seat))).toEqual(everySeat(seats).map((seat) => seat === 0 || seat === 2));
    // seat 0 must answer the check of seat 3: step off the line, or block it on 0d4 / 0c3 / 0b2 (nothing here can)
    expect(targets(state, '0a1')).toBe('0a2 0b1');
  });
});

describe.each(BOTH)('%i seats: pawns', (seats) => {
  const others = everySeat(seats).slice(1);
  const last = seats - 1;

  it('spec 9.2: 0d4 goes only to 1e4 and captures on 1f4 and on every other d4; 0e4 the same to its right', () => {
    const d = game(seats, `0P:0d4 2N:1f4 ${others.map((seat) => `${seat}N:${seat}d4`).join(' ')}`);
    expect(targets(d, '0d4')).toBe(sorted(`1e4 1f4 ${others.map((seat) => `${seat}d4`).join(' ')}`));
    const e = game(seats, `0P:0e4 2N:${last}c4 ${others.map((seat) => `${seat}N:${seat}e4`).join(' ')}`);
    expect(targets(e, '0e4')).toBe(sorted(`${last}d4 ${last}c4 ${others.map((seat) => `${seat}e4`).join(' ')}`));
    // nothing to capture: straight on, no choice
    expect(targets(game(seats, '0P:0d4'), '0d4')).toBe('1e4');
  });

  it('it checks through the centre in every half, and only on its own colour', () => {
    for (const seat of others) {
      expect(isInCheck(game(seats, `${seat}K:${seat}d4 0P:0d4`), seat), `${seat}d4`).toBe(true);
      expect(isInCheck(game(seats, `${seat}K:${seat}e4 0P:0d4`), seat), `${seat}e4`).toBe(false);
    }
  });

  it('a pawn that captured into a far half walks down that half and promotes there, by a push or a capture', () => {
    const taken = play(game(seats, '0P:0d4 3N:3d4'), '0d4-3d4').state;
    expect(targets(taken, '3d4', 0)).toBe('3d3');
    const before = game(seats, '0P:3d2 3R:3c1');
    expect(targets(before, '3d2')).toBe(sorted(['3c1', '3d1'].flatMap((cell) => ['Q', 'R', 'B', 'N'].map((piece) => `${cell}=${piece}`)).join(' ')));
    expect(play(before, '3d2-3d1=Q').state.cells[parseCell('3d1', seats)]).toBe(5);
    expect(targets(game(seats, '0P:0b2'), '0b2')).toBe('0b3 0b4');
  });
});

describe.each(BOTH)('%i seats: en passant (Q6: the next seat that MOVES)', (seats) => {
  const last = seats - 1;
  /** Seat 1 steps d2-d4 past pawns of seat 2 and of the seat after it. */
  const STEP = '1P:1d2 2P:1e4 3P:1c4';

  it('spec 9.3: only the seat that moves right after the double step; the one after it is too late', () => {
    const stepped = play(game(seats, STEP, { turn: 1 }), '1d2-1d4').state;
    expect([stepped.turn, cellName(stepped.ep)]).toEqual([2, '1d3']);
    expect(targets(stepped, '1e4')).toBe('1d3 1e3');
    const taken = play(stepped, '1e4-1d3').state;
    expect([taken.cells[parseCell('1d4', seats)], taken.cells[parseCell('1d3', seats)], taken.turn]).toEqual([0, 17, 3]);
    const late = play(stepped, '2e1-2f1').state;
    expect([late.turn, late.ep, targets(late, '1c4')]).toEqual([3, -1, '1c3']);
  });

  it('two seats between them out of the game, or resigning now: the next that moves may capture', () => {
    const gone = play(game(seats, `1P:1d2 ${last}P:1e4`, { turn: 1, out: everySeat(seats).slice(2, last).map((seat) => `${seat}r`).join('') }), '1d2-1d4').state;
    expect([gone.turn, targets(gone, '1e4')]).toEqual([last, '1d3 1e3']);
    const now = removeSeat(play(game(seats, STEP, { turn: 1 }), '1d2-1d4').state, 2, 'resignation').state;
    expect([now.turn, targets(now, '1c4')]).toEqual([3, '1c3 1d3']);
  });

  it('a stalemated seat in between passes, and the one after it may capture', () => {
    const passed = play(game(seats, '2K:2a1 0Q:2b3 1P:1d2 3P:1c4', { turn: 1 }), '1d2-1d4');
    expect(happened(passed)).toEqual(['passed 2']);
    expect([passed.state.turn, targets(passed.state, '1c4')]).toEqual([3, '1c3 1d3']);
  });
});

describe.each(BOTH)('%i seats: castling', (seats) => {
  const castles = (piece: string, setup: Setup = {}): string[] =>
    legalMoves(game(seats, `0R:0a1 0R:0h1 1P:1a2 ${piece}`, { castling: '0a0h', ...setup }))
      .map(moveText)
      .filter((text) => text === '0e1-0g1' || text === '0e1-0c1')
      .sort();

  it('every opponent stops it, the far ones too: check, a passed cell, the landing cell; a grey one does not', () => {
    for (const seat of everySeat(seats).slice(1)) {
      expect(castles(`${seat}R:0e3`), `${seat}`).toEqual([]);
      expect(castles(`${seat}R:0f3`), `${seat}`).toEqual(['0e1-0c1']);
      expect(castles(`${seat}R:0c3`), `${seat}`).toEqual(['0e1-0g1']);
      expect(castles(`${seat}R:0b3`), `${seat}`).toEqual(['0e1-0c1', '0e1-0g1']);
      expect(castles(`${seat}R:0f3`, { out: `${seat}m` }), `${seat}`).toEqual(['0e1-0c1', '0e1-0g1']);
    }
  });

  it('the bishop of a far half sees only the rook corners through the centre (a1 from 3b2, h1 from 3g2): castling stays legal, as with any attacked rook', () => {
    expect(attacked(game(seats, '3B:3b2'), '0a1', 0)).toBe(true);
    expect(attacked(game(seats, '3B:3g2'), '0h1', 0)).toBe(true);
    expect(castles('3B:3b2')).toEqual(['0e1-0c1', '0e1-0g1']);
    expect(castles('3B:3g2')).toEqual(['0e1-0c1', '0e1-0g1']);
    expect(castles('3Q:0d3')).toEqual([]);
  });

  it('it moves king and rook, and the last seat castles as the first does', () => {
    const last = seats - 1;
    const state = game(seats, `${last}R:${last}a1 ${last}R:${last}h1`, { turn: last, castling: `${last}a${last}h` });
    const short = play(state, `${last}e1-${last}g1`).state;
    expect([`${last}f1`, `${last}g1`, `${last}e1`, `${last}h1`].map((cell) => short.cells[parseCell(cell, seats)] & 7)).toEqual([4, 6, 0, 0]);
    expect(short.castling).toBe(0);
    expect(short.turn).toBe(0);
  });
});

describe.each(BOTH)('%i seats: check, mate and grey pieces', (seats) => {
  const last = seats - 1;
  /** Seat 0 mates seat 3's king on 3a1 with 3g3-3g1 (the other rook holds rank 2); seats 1 and 2 move in between. */
  const MATE = '3K:3a1 0R:3h2 0R:3g3';

  it('spec 9.4 and Q3: the mate waits for the turn, then the seat is out and grey; the turn goes on to the one after it', () => {
    const mating = play(game(seats, MATE), '3g3-3g1');
    expect([happened(mating), activeSeats(mating.state).length]).toEqual([[], seats]);
    const mated = play(mating.state, '1e1-1f1', '2e1-2f1');
    expect(happened(mated)).toEqual(['eliminated 3']);
    expect([mated.state.turn, mated.state.out, mated.state.result]).toEqual([4, [{ seat: 3, reason: 'checkmate' }], null]);
    // the grey king stays on its cell, and is taken like any grey piece
    const round = play(mated.state, ...shuffle(everySeat(seats).slice(4))).state;
    expect(targets(round, '3g1')).toContain('3a1');

    const saved = play(game(seats, `${MATE} 2B:3e3`), '3g3-3g1', '1e1-1f1', '3e3-3g1');
    expect([happened(saved), saved.state.turn, activeSeats(saved.state).length]).toEqual([[], 3, seats]);
  });

  it('spec 9.5 and 9.8: with the checking seat out the check is gone; its grey rook blocks, checks nobody and may be captured by the king', () => {
    const state = game(seats, `${last}R:2e2`, { turn: 2 });
    expect(isInCheck(state, 2)).toBe(true);
    const free = removeSeat(state, last, 'resignation').state;
    expect([free.turn, isInCheck(free, 2)]).toEqual([2, false]);
    expect(targets(free, '2e1')).toBe(sorted('2d1 2d2 2e2 2f1 2f2'));
    const guarded = game(seats, `${last}R:2e2 0R:2e4`, { turn: 2, out: `${last}r` });
    expect([isInCheck(guarded, 2), targets(guarded, '2e1')]).toEqual([false, sorted('2d1 2d2 2f1 2f2')]);
  });

  it('spec 9.6: a piece pinned by a seat that is then mated is free again; pinned by any other seat it stays', () => {
    for (const pinner of everySeat(seats).slice(1)) expect(targets(game(seats, `0N:0d2 ${pinner}B:0b4`), '0d2'), `${pinner}`).toBe('');
    const pieces = '3K:3a1 1R:3h1 1R:3g2 0N:0d2 3B:0b4';
    expect(targets(position(seats, pieces, { turn: 3 }), '0d2', 0)).toBe('');
    const mated = gameFrom(position(seats, pieces, { turn: 3 }));
    expect(happened(mated)).toEqual(['eliminated 3']);
    expect(targets(mated.state, '0d2', 0)).toBe(sorted('0b1 0f1 0b3 0f3 0c4 0e4'));
  });

  it('spec 9.9 (Q8): seat 0 opens a line onto a far king: legal; no seat that moves before its owner may take the king; the owner answers', () => {
    const opened = play(game(seats, '0N:3e3 1R:3e4 2Q:3h3'), '3e3-3c4').state;
    expect([opened.turn, isInCheck(opened, 3)]).toEqual([1, true]);
    expect(targets(opened, '3e4')).toContain('3e2');
    expect(targets(opened, '3e4')).not.toContain('3e1');
    const second = play(opened, '1e1-1f1').state;
    expect(legalMoves(second).map(moveText).filter((text) => text.slice(4).startsWith('3e1'))).toEqual([]);
    const answer = play(second, '3h3-3g3').state;
    expect(answer.turn).toBe(3);
    expect(legalMoves(answer).every((move) => cellName(move.from) === '3e1')).toBe(true);
    expect(legalMoves(answer).length).toBeGreaterThan(0);
  });

  it('several mates fall one after the other, in turn order; the places are the reverse of the order out', () => {
    const boxed = everySeat(seats).slice(1).map((seat) => `${seat}K:${seat}a1 0R:${seat}h1 0R:${seat}g2`);
    const state = gameFrom(position(seats, boxed.join(' '), { turn: 1 }));
    expect(happened(state)).toEqual([...everySeat(seats).slice(1).map((seat) => `eliminated ${seat}`), 'over lastStanding']);
    expect(state.state.result).toEqual({ reason: 'lastStanding', winners: [0], places: seats === 5 ? [1, 5, 4, 3, 2] : [1, 6, 5, 4, 3, 2] });
    expect(legalMoves(state.state)).toEqual([]);
  });
});

describe.each(BOTH)('%i seats: stalemate and draws (Q2, Q5)', (seats) => {
  const STUCK = '2K:2a1 0Q:2b3';

  it('spec 9.7: a stalemated seat is skipped as long as three or more play, and plays again when it can; with two left it is a draw', () => {
    const passed = play(game(seats, STUCK, { turn: 1 }), '1e1-1f1');
    expect(happened(passed)).toEqual(['passed 2']);
    expect([passed.state.turn, activeSeats(passed.state).length, passed.state.quiet]).toEqual([3, seats, 2]);
    const again = play(passed.state, ...shuffle(everySeat(seats).slice(3)), '2b3-2b4', '1f1-1e1').state;
    expect([again.turn, targets(again, '2a1')]).toEqual([2, '2a2']);

    const three = gameFrom(position(seats, STUCK, { turn: 2, out: everySeat(seats).slice(4).map((seat) => `${seat}t`).join('') + '1r' }));
    expect(happened(three)).toEqual(['passed 2']);
    const two = gameFrom(position(seats, STUCK, { turn: 2, out: seats === 5 ? '1r3m4t' : '1r3m4t5r' }));
    expect(happened(two)).toEqual(['over stalemate']);
    expect(two.state.result).toEqual({ reason: 'stalemate', winners: [0, 2], places: seats === 5 ? [1, 5, 1, 4, 3] : [1, 6, 1, 5, 4, 3] });
  });

  it('everybody stalemated: one pass each, then a draw for all of them', () => {
    const locked = everySeat(seats).map((seat) => {
      const next = (seat + 1) % seats;
      return `${seat}K:${seat}a1 ${seat}P:${seat}b2 ${next}P:${seat}a2 ${next}P:${seat}b3`;
    });
    const all = gameFrom(position(seats, locked.join(' ')));
    expect(happened(all)).toEqual([...everySeat(seats).map((seat) => `passed ${seat}`), 'over allStalemated']);
    expect(all.state.result).toEqual({ reason: 'allStalemated', winners: everySeat(seats), places: everySeat(seats).map(() => 1) });
  });

  it('threefold repetition, at the third time and not before: everybody still active shares first place', () => {
    const state = game(seats, '0R:0a1');
    const there = ['0a1-0a2', ...shuffle(everySeat(seats).slice(1))];
    const back = ['0a2-0a1', ...shuffle(everySeat(seats).slice(1), 'f', 'e')];
    const almost = play(state, ...there, ...back, ...there, ...back.slice(0, -1)).state;
    expect(almost.result).toBeNull();
    const drawn = play(almost, back[back.length - 1]);
    expect(happened(drawn)).toEqual(['over repetition']);
    expect(drawn.state.result).toEqual({ reason: 'repetition', winners: everySeat(seats), places: everySeat(seats).map(() => 1) });
  });

  it('50 full rounds: 250 quiet turns with five active players, 300 with six, fewer when some are out', () => {
    const full = seats === 5 ? 250 : 300;
    const at = (quiet: number, out = '-'): Applied => play(game(seats, '0R:0a1', { quiet, out }), '0a1-0a2');
    expect(at(full - 2).state.result).toBeNull();
    expect(happened(at(full - 1))).toEqual(['over fiftyRounds']);
    expect(at(full - 52, '3r').state.result).toBeNull();
    const four = at(full - 51, '3r').state.result!;
    expect([four.reason, four.winners, four.places[3]]).toEqual(['fiftyRounds', everySeat(seats).filter((seat) => seat !== 3), seats]);
  });

  it('only kings left is a draw at once; the grey pieces of the others do not count', () => {
    const drawn = play(game(seats, '1N:0e2 3R:4a4', { out: '3m' }), '0e1-0e2');
    expect(happened(drawn)).toEqual(['over kingsOnly']);
    expect(drawn.state.result!.winners).toEqual(everySeat(seats).filter((seat) => seat !== 3));
  });
});

describe.each(BOTH)('%i seats: strings', (seats) => {
  const last = seats - 1;

  it('a move string of the last half is read; a half that is not there is refused', () => {
    expect(parseMoveText(`${last}b2-${last}b4`, seats)).toEqual({ from: last * 32 + 9, to: last * 32 + 25, promotion: 0 });
    expect(parseMoveText(`0b2-${seats}b4`, seats)).toBeNull();
    expect(findMove(startGame(seats), `${seats}e2-${seats}e4`)).toBeNull();
  });

  it('a position with everything in it has one spelling and comes back as it was', () => {
    const state = position(seats, `0R:0a1 1P:1d4 2P:1e4 ${last}Q:3d3 3P:0c3`, { turn: 2, castling: '0a', ep: '1d3', out: `${last}t`, quiet: 0 });
    const text = serializePosition(state);
    expect(text.split(' ').slice(1)).toEqual(['2', '0a', '1d3', `${last}t`, '0']);
    expect(text.split('|')).toHaveLength(seats);
    expect(parsePosition(text)).toEqual(state);
    expect(parsePosition(text.replace(`${last}t`, `${seats}t`))).toBeNull();
  });
});

/** mulberry32: the same games on every run. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe.each(BOTH)('%i seats: random play', (seats) => {
  /** Whole games. Castling and en passant are played whenever they can be, captures half of the time (so armies shrink and games end); now and then a seat resigns or runs out of time, on its turn or not. */
  it('reaches an end from the start, and no state on the way is illegal', () => {
    const reasons = new Set<string>();
    const seen = { captures: 0, promotions: 0, castles: 0, enPassant: 0, greyCaptures: 0, checkmates: 0, removals: 0, farCentre: 0 };
    let plies = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const random = seeded(seats * 1000 + seed);
      let state = startGame(seats);
      for (let ply = 0; !state.result; ply++) {
        expect(ply, `game ${seed} does not end`).toBeLessThan(20_000);
        plies++;
        const moves = legalMoves(state);
        expect(moves.length).toBeGreaterThan(0);
        if (random() < 0.002) {
          const seat = Math.floor(random() * seats);
          if (state.out.every((gone) => gone.seat !== seat)) seen.removals++;
          state = removeSeat(state, seat, random() < 0.5 ? 'resignation' : 'timeout').state;
          continue;
        }
        const captures = moves.filter((move) => move.captured !== 0);
        const rare = moves.filter((move) => move.kind === 'castle' || move.kind === 'enPassant');
        const pool = rare.length > 0 ? rare : captures.length > 0 && random() < 0.5 ? captures : moves;
        const move = pool[Math.floor(random() * pool.length)];
        const mover = state.turn;
        const active = activeSeats(state);

        // the move: the mover's own piece, never a living king taken, its text finds it again
        expect(state.cells[move.from] >> 3).toBe(mover);
        const victim = move.captured >> 3;
        if (move.captured !== 0) {
          expect(victim).not.toBe(mover);
          expect((move.captured & 7) === 6 && active.includes(victim)).toBe(false);
          seen.captures++;
          if (!active.includes(victim)) seen.greyCaptures++;
        }
        if (ply % 7 === 0) expect(findMove(state, moveText(move))).toEqual(move);
        if (move.promotion) seen.promotions++;
        if (move.kind === 'castle') seen.castles++;
        if (move.kind === 'enPassant') seen.enPassant++;
        const across = (Math.floor(move.to / 32) - Math.floor(move.from / 32) + seats) % seats;
        if (across > 1 && across < seats - 1) seen.farCentre++;

        const before = state.cells.filter((piece) => piece !== 0).length;
        const applied = playMove(state, move);
        const next = applied.state;
        expect(isInCheck({ ...next, out: state.out }, mover), `${moveText(move)} leaves its own king attacked`).toBe(false);
        expect(next.cells.filter((piece) => piece !== 0).length).toBe(before - (move.captured !== 0 ? 1 : 0));
        for (const seat of activeSeats(next)) expect(next.cells.filter((piece) => piece === seat * 8 + 6)).toHaveLength(1);
        for (const event of applied.events) if (event.kind === 'eliminated' && event.reason === 'checkmate') seen.checkmates++;
        if (!next.result) {
          expect(activeSeats(next)).toContain(next.turn);
          // the string holds the whole position: read back, it is the same game (its history aside)
          if (ply % 5 === 0) expect({ ...parsePosition(serializePosition(next))!, seen: next.seen }).toEqual(next);
        }
        state = next;
      }
      const { winners, places, reason } = state.result;
      reasons.add(reason);
      expect(winners).toEqual(activeSeats(state));
      expect([...places].sort((a, b) => a - b)).toEqual([...winners.map(() => 1), ...state.out.map((_, i) => winners.length + 1 + i)]);
    }
    // the games really went where the 5 and 6 seat boards differ, and through every kind of move
    expect(plies).toBeGreaterThan(1000);
    for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(0);
    expect(reasons.size).toBeGreaterThan(0);
  }, 180_000);
});
