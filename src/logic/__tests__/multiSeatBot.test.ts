import { describe, expect, it } from 'vitest';
import {
  KING,
  PROMOTIONS,
  QUEEN,
  activeSeats,
  gameFrom,
  isInCheck,
  legalMoves,
  moveText,
  parsePosition,
  pieceOf,
  playMove,
  removeSeat,
  seatOf,
  startGame,
  typeOf,
  type MultiSeatState,
  type SeatCount,
} from '../multiSeat';
import {
  MULTI_SEAT_BOT_LEVELS,
  boardOf,
  chooseMultiSeatBotMove,
  evaluate,
  make,
  movesOf,
  multiSeatBotLevel,
  multiSeatBotRng,
  startMultiSeatBotSearch,
  unmake,
} from '../multiSeat/bot';

/**
 * The multi-seat bot (command #90, MULTISEAT_SPEC.md section 15): best-reply search. Counts of nodes, never milliseconds; every random number is seeded. Constants are literals.
 */
const at = (text: string): MultiSeatState => gameFrom(parsePosition(text)!).state;
const STRONG = [1600, 2000, 2400, 3000];
const think = (state: MultiSeatState, elo: number, seed = 1) => chooseMultiSeatBotMove(state, elo, multiSeatBotRng(seed))!;

/** Positions of seeded random games: `each` sees every one of them, with its number. */
function randomPositions(seats: SeatCount, games: number, plies: number, each: (state: MultiSeatState, index: number) => void): number {
  let count = 0;
  for (let g = 0; g < games; g++) {
    const rng = multiSeatBotRng(1000 * seats + g);
    let state = startGame(seats);
    for (let ply = 0; ply < plies && !state.result; ply++) {
      // halfway through every other game a seat resigns: grey armies too
      if (g % 2 === 1 && ply === Math.floor(plies / 2)) state = removeSeat(state, state.turn, 'resignation').state;
      each(state, count++);
      const moves = legalMoves(state);
      // the rare kinds of move are played whenever they come up, captures more often than by chance
      const rare = moves.filter((move) => move.kind === 'enPassant' || move.promotion > 0);
      const captures = moves.filter((move) => move.captured !== 0);
      const from = rare.length > 0 ? rare : captures.length > 0 && rng() < 0.2 ? captures : moves;
      state = playMove(state, from[Math.floor(rng() * from.length)]).state;
    }
  }
  return count;
}

describe('levels', () => {
  it('one row per ELO band of the app\'s bots: deeper, more nodes and fewer mistakes going up', () => {
    expect(MULTI_SEAT_BOT_LEVELS.map(({ minElo, level }) => [minElo, level.depth, level.nodeBudget, level.noiseCp, level.randomMoveChance])).toEqual([
      [0, 1, 1500, 300, 0.25],
      [600, 1, 2500, 200, 0.15],
      [800, 1, 4000, 120, 0.1],
      [1000, 2, 6000, 100, 0.06],
      [1200, 2, 8000, 60, 0.03],
      [1400, 2, 10000, 40, 0.02],
      [1600, 3, 15000, 25, 0],
      [1800, 3, 20000, 15, 0],
      [2000, 4, 30000, 0, 0],
      [2400, 4, 45000, 0, 0],
      [2600, 5, 60000, 0, 0],
      [2800, 6, 80000, 0, 0],
    ]);
  });

  it('an ELO plays by the last row it reaches', () => {
    expect([400, 599, 600, 1399, 2200, 3000].map((elo) => multiSeatBotLevel(elo).nodeBudget)).toEqual([1500, 1500, 2500, 8000, 30000, 80000]);
  });
});

describe('the board of the search is the engine\'s', () => {
  it.each([3, 5, 6] as const)('%i seats: each move made gives the engine\'s position, and taken back leaves the board as it was', (seats) => {
    const kinds = new Set<string>();
    randomPositions(seats, seats === 3 ? 5 : 2, 120, (state) => {
      const board = boardOf(state);
      const before = JSON.stringify(board);
      const legal = legalMoves(state).map(moveText).sort();
      const found: string[] = [];
      for (const move of movesOf(board, state.turn)) {
        const undo = make(board, move);
        const after = { ...playMove(state, move).state, seats };
        const legalHere = !isInCheck({ ...state, cells: board.cells }, state.turn);
        if (legalHere) {
          found.push(moveText(move));
          kinds.add(move.promotion ? 'promotion' : move.kind);
          expect(board.cells).toEqual(after.cells);
          expect(board.ep).toBe(after.ep);
          for (const seat of activeSeats(after)) {
            expect(board.kings[seat]).toBe(after.cells.indexOf(pieceOf(seat, KING)));
            expect((board.castling >> (seat * 2)) & 3).toBe((after.castling >> (seat * 2)) & 3);
          }
        }
        unmake(board, move, undo);
        expect(JSON.stringify(board)).toBe(before);
      }
      expect(found.sort()).toEqual(legal);
    });
    if (seats === 3) expect([...kinds].sort()).toEqual(['castle', 'doubleStep', 'enPassant', 'plain', 'promotion']);
  });
});

describe('always a legal move', () => {
  const ELOS = [400, 800, 1000, 1400, 1800, 2400, 3000];

  it('on 300+ seeded positions of 3-player games, at every strength, and the position is left alone', () => {
    let outside = 0;
    let withGrey = 0;
    const count = randomPositions(3, 4, 120, (state, i) => {
      const elo = ELOS[i % ELOS.length];
      const before = JSON.stringify(state);
      // a small budget: this test is about legality, and a search cut anywhere must have an answer
      const result = chooseMultiSeatBotMove(state, elo, multiSeatBotRng(i), { ...multiSeatBotLevel(elo), nodeBudget: 40 + (i % 7) * 60 })!;
      if (!legalMoves(state).some((move) => moveText(move) === moveText(result.move))) outside++;
      if (state.out.length > 0) withGrey++;
      expect(JSON.stringify(state)).toBe(before);
    });
    expect(outside).toBe(0);
    expect(count).toBeGreaterThanOrEqual(300);
    expect(withGrey).toBeGreaterThan(20);
  });

  it('the same search serves 5 and 6 seats', () => {
    for (const seats of [5, 6] as const) {
      randomPositions(seats, 1, 20, (state, i) => {
        const result = chooseMultiSeatBotMove(state, 2000, multiSeatBotRng(i), { ...multiSeatBotLevel(2000), nodeBudget: 200 })!;
        expect(legalMoves(state).map(moveText)).toContain(moveText(result.move));
      });
    }
  });

  it('no move when the game is over; the only move without a search', () => {
    expect(chooseMultiSeatBotMove(at('8/8/8/4,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3 0 - - - 0'), 3000, multiSeatBotRng(1))).toBeNull();
    // in check from 1Q on the back rank, nothing but one king step or capture
    let forced = 0;
    randomPositions(3, 3, 150, (state) => {
      if (legalMoves(state).length !== 1) return;
      forced++;
      expect(think(state, 3000)).toMatchObject({ nodes: 0, depth: 0 });
    });
    expect(forced).toBeGreaterThan(0);
  });
});

describe('what it sees', () => {
  // Red mates Blue at once: 0d1-1e1. (Its h-pawn has moved: with it at home Yellow's rook would answer with mate on Red's own back rank, and the bot rightly plays something else.)
  const MATE_IN_ONE = '8/7,0P/5,0P,0P,1/3,0R,2,0K,1|8/1N,7/5,1P,1P,1P/6,1K,1|8/8/5,2P,2P,2P/3,2R,2,2K,1 0 - - - 0';

  it.each(STRONG)('ELO %i mates in one, and the mated seat is out', (elo) => {
    const state = at(MATE_IN_ONE);
    const { move } = think(state, elo);
    expect(moveText(move)).toBe('0d1-1e1');
    expect(playMove(state, move).state.out).toEqual([{ seat: 1, reason: 'checkmate' }]);
  });

  it.each(STRONG)('ELO %i mates the last opponent: the game is won', (elo) => {
    // The third army is out (grey): two rooks against a bare king.
    const state = at('8/8/8/4,0K,3|1,0R,6/8/0R,7/6,1K,1|8/8/8/4,2K,3 0 - - 2r 0');
    const result = think(state, elo);
    const after = playMove(state, result.move).state;
    expect(after.result).toMatchObject({ reason: 'lastStanding', winners: [0] });
    expect(result.score).toBe(99_999);
  });

  it.each(STRONG)('ELO %i saves a queen that a guarded pawn attacks', (elo) => {
    const state = at('2,1R,5/2,1P,5/3,0Q,4/4,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3 0 - - - 0');
    const after = playMove(state, think(state, elo).move).state;
    expect(after.cells).toContain(pieceOf(0, QUEEN));
    // whoever is next: nobody can take it (each opponent asked as if it were its turn)
    for (const seat of activeSeats(after).filter((one) => one !== 0)) {
      const taken = legalMoves({ ...after, turn: seat }).filter((move) => move.captured === pieceOf(0, QUEEN));
      expect(taken.map(moveText)).toEqual([]);
    }
  });

  it.each(STRONG)('ELO %i takes a hanging queen, not a guarded one\'s bait and not a grey one', (elo) => {
    // Red's rook on d1 can take Blue's queen on 0d3 (nobody guards it) or Yellow's knight on 0a1.
    const state = at('8/3,1Q,4/8/2N,2,0R,3,0K|8/8/8/4,1K,3|8/8/8/4,2K,3 0 - - - 0');
    expect(moveText(think(state, elo).move)).toBe('0d1-0d3');
  });

  it.each(STRONG)('ELO %i promotes to a queen now, though the pawn could wait', (elo) => {
    const state = at('8/8/8/4,0K,3|8/8/1,0P,6/7,1K|8/8/8/4,2K,3 0 - - - 0');
    expect(think(state, elo).move).toMatchObject({ promotion: 5 });
  });

  it('a bot that is ahead does not stalemate the last opponent', () => {
    // Blue has a bare king in its corner; of Red's queen moves some leave it without a move and not in check.
    const ahead = at('8/8/8/4,0K,3|8/2,0Q,5/8/1K,7|8/8/8/4,2K,3 0 - - 2r 0');
    const stalemating = legalMoves(ahead).filter((move) => playMove(ahead, move).state.result?.reason === 'stalemate');
    expect(stalemating.length).toBeGreaterThan(0);
    for (const elo of STRONG) expect(playMove(ahead, think(ahead, elo).move).state.result?.reason, String(elo)).not.toBe('stalemate');
  });

  it('a position that came up before is a draw to it: ahead, it plays something else', () => {
    const state = at('8/8/8/3,0R,0K,3|8/8/8/1K,7|8/8/8/4,2K,3 0 - - - 0');
    const first = think(state, 2000);
    const after = playMove(state, first.move).state;
    const key = Object.keys(after.seen).find((one) => !(one in state.seen))!;
    const again = think({ ...state, seen: { ...state.seen, [key]: 1 } }, 2000);
    expect(moveText(again.move)).not.toBe(moveText(first.move));
  });

  it('the score is the bot\'s own: more material is better, an opponent\'s is worse, a grey army counts for nothing', () => {
    const bare = at('8/8/8/3,0R,0K,3|8/8/8/3,1R,1K,3|8/8/8/4,2K,3 0 - - - 0');
    const without = (cell: number): MultiSeatState => ({ ...bare, cells: bare.cells.map((piece, at) => (at === cell ? 0 : piece)) });
    expect(evaluate(bare, 0)).toBeGreaterThan(evaluate(without(3), 0));
    expect(evaluate(bare, 0)).toBeLessThan(evaluate(without(32 + 3), 0));
    const blueOut: MultiSeatState = { ...bare, out: [{ seat: 1, reason: 'resignation' }] };
    expect(evaluate(blueOut, 0)).toBe(evaluate({ ...blueOut, cells: without(32 + 3).cells }, 0));
  });
});

describe('budget and determinism', () => {
  const middle = (): MultiSeatState => {
    const states: MultiSeatState[] = [];
    randomPositions(3, 1, 30, (state) => states.push(state));
    return states[24];
  };

  it('never more nodes than the level\'s budget, and a deep level stops exactly at it', () => {
    for (const { minElo, level } of MULTI_SEAT_BOT_LEVELS) {
      for (const state of [startGame(3), middle()]) expect(think(state, minElo, 5).nodes, String(minElo)).toBeLessThanOrEqual(level.nodeBudget);
    }
    for (const nodeBudget of [1, 17, 500, 4000]) {
      expect(chooseMultiSeatBotMove(startGame(3), 3000, multiSeatBotRng(1), { depth: 30, nodeBudget, noiseCp: 0, randomMoveChance: 0 })!.nodes).toBe(nodeBudget);
    }
  });

  it('the strongest level uses its budget at the start of the game', () => {
    expect(think(startGame(3), 3000)).toMatchObject({ nodes: 80000 });
  });

  it('where the search pauses changes nothing', () => {
    const state = middle();
    const whole = think(state, 2000, 3);
    const search = startMultiSeatBotSearch(state, 2000, multiSeatBotRng(3));
    let steps = 0;
    while (!search.step(37)) steps++;
    expect(steps).toBeGreaterThan(50);
    expect(search.result()).toEqual(whole);
    expect(search.cutShort).toBe(false);
  });

  it('stopped early it still answers, and says that it was cut short', () => {
    const search = startMultiSeatBotSearch(startGame(3), 3000, multiSeatBotRng(3));
    expect(search.step(5)).toBe(false);
    search.stop();
    expect(search.cutShort).toBe(true);
    expect(legalMoves(startGame(3)).map(moveText)).toContain(moveText(search.result()!.move));
  });

  it('the same seed gives the same move; a weak bot\'s moves differ from seed to seed, a strong one\'s do not', () => {
    const state = middle();
    const moves = (elo: number) => new Set(Array.from({ length: 12 }, (_, seed) => moveText(think(state, elo, seed).move)));
    expect(moveText(think(state, 400, 7).move)).toBe(moveText(think(state, 400, 7).move));
    expect(moves(400).size).toBeGreaterThan(2);
    expect(moves(2000).size).toBe(1);
  });

  it('a random move never promotes to less than a queen', () => {
    const state = at('8/8/8/4,0K,3|8/8/1,0P,6/7,1K|8/8/8/4,2K,3 0 - - - 0');
    const always = { depth: 1, nodeBudget: 100, noiseCp: 0, randomMoveChance: 1 };
    const promotions = new Set(Array.from({ length: 60 }, (_, seed) => chooseMultiSeatBotMove(state, 400, multiSeatBotRng(seed), always)!.move.promotion));
    expect([...promotions].sort()).toEqual([0, 5]);
    expect(PROMOTIONS).toHaveLength(4);
  });
});

describe('strength', () => {
  it('a 1200 bot leaves two 400 bots behind in most games of a seeded series', () => {
    let first = 0;
    for (let g = 0; g < 3; g++) {
      const rng = multiSeatBotRng(g + 1);
      let state = startGame(3);
      for (let ply = 0; ply < 260 && !state.result && state.out.length < 2; ply++) {
        const elo = state.turn === g ? 1200 : 400;
        state = playMove(state, chooseMultiSeatBotMove(state, elo, rng)!.move).state;
      }
      if (state.result?.winners.length === 1 && state.result.winners[0] === g) first++;
    }
    expect(first).toBeGreaterThanOrEqual(2);
  });
});

it('the seat of a piece is never confused with its type in the search (a grey piece is not worth a capture)', () => {
  // Yellow is out: its queen on 0d3 is grey. Red's rook may take it, but Blue's hanging knight on 0h1 is worth more.
  const state = at('8/3,2Q,4/8/4,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3 0 - - - 0');
  const grey: MultiSeatState = {
    ...state,
    out: [{ seat: 2, reason: 'resignation' }],
    cells: state.cells.map((piece, cell) => (cell === 3 ? pieceOf(0, 4) : cell === 0 ? pieceOf(1, 2) : piece)),
  };
  const { move } = think(grey, 2000);
  expect([seatOf(move.captured), typeOf(move.captured)]).toEqual([1, 2]);
});
