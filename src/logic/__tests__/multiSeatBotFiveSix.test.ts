import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { MULTI_SEAT_BOT_BUNDLE_SOURCE } from '../../engine/generated/multiSeatBotBundle';
import {
  EMPTY,
  activeSeats,
  findMove,
  gameFrom,
  isActive,
  moveText,
  parsePosition,
  playMove,
  removeSeat,
  seatOf,
  startGame,
  typeOf,
  type Move,
  type MultiSeatState,
} from '../multiSeat';
import { chooseMultiSeatBotMove, moveKey, multiSeatBotLevel, multiSeatBotRng } from '../multiSeat/bot';
import { MULTI_SEAT_BOT_PROTOCOL_VERSION, multiSeatBotJob, runMultiSeatBotRequest, type MultiSeatBotReply, type handleMultiSeatBotMessage } from '../multiSeatBotProtocol';

/**
 * THE BOT ON 5 AND 6 SEATS (command #96, MULTISEAT_SPEC.md section 19): legal moves only, whatever has happened on the board; games of bots alone end; a stronger level plays better; no bot thinks longer
 * than it may. Seeded, counted in nodes and moves, never in milliseconds; constants are literals. What is the same for every number of seats is in multiSeatBot.test.ts.
 */
type Seats = 5 | 6;
const BOTH: readonly Seats[] = [5, 6];
const context = vm.createContext({});
vm.runInContext(MULTI_SEAT_BOT_BUNDLE_SOURCE, context);
const page = context.__emMultiSeatBot as { handleMultiSeatBotMessage: typeof handleMultiSeatBotMessage };
const ALL_ELOS = [400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2400, 2600, 2800];

/** Empty halves with every king on its e1, and these pieces ("0B:0b2"); a seat in `out` has resigned. */
function position(seats: Seats, pieces: string, { turn = 0, out = '-' } = {}): MultiSeatState {
  const at = new Map(pieces.split(' ').map((one) => [one.split(':')[1], one.split(':')[0]]));
  for (let seat = 0; seat < seats; seat++) if (!pieces.includes(`${seat}K:`)) at.set(`${seat}e1`, `${seat}K`);
  const half = (seat: number) =>
    [4, 3, 2, 1].map((rank) => [...'abcdefgh'].map((file) => at.get(`${seat}${file}${rank}`) ?? '.').join(',').replace(/\.(,\.)*/g, (gap) => String((gap.length + 1) / 2))).join('/');
  return parsePosition([Array.from({ length: seats }, (_, seat) => half(seat)).join('|'), turn, '-', '-', out, 0].join(' '))!;
}

/** One move of a bot, checked before it is played: legal, of the seat to move, which is still in the game. */
function botMove(state: MultiSeatState, elo: number, rng: () => number, nodeBudget: number) {
  const { move } = chooseMultiSeatBotMove(state, elo, rng, { ...multiSeatBotLevel(elo), nodeBudget })!;
  const mover = seatOf(state.cells[move.from]);
  if (state.cells[move.from] === EMPTY || mover !== state.turn || !isActive(state, mover) || findMove(state, moveText(move)) === null) throw new Error(`${moveText(move)}: no move of seat ${state.turn}`);
  return playMove(state, move);
}

describe.each(BOTH)('%i seats: games of bots only', (seats) => {
  it('all levels mixed, with resignations: every move legal, no grey piece moved, and every game comes to a result', () => {
    const seen = { checkmated: 0, grey: 0, farHalf: 0 };
    for (let g = 0; g < 3; g++) {
      const rng = multiSeatBotRng(50 + g);
      let state = startGame(seats);
      for (let ply = 0; !state.result; ply++) {
        expect(ply).toBeLessThan(4000);
        // in every other game a seat resigns early, on its turn or not: a grey army while the board is still full
        if (g % 2 === 1 && ply === 30) state = removeSeat(state, (state.turn + g) % seats, 'resignation').state;
        const { state: after, events } = botMove(state, ALL_ELOS[(state.turn * 5 + g) % 12], rng, 100);
        if (state.out.length > 0) seen.grey++;
        for (const event of events) {
          if (event.kind === 'eliminated' && event.reason === 'checkmate') seen.checkmated++;
          // from one half into one that does not touch it: only the centre leads there
          if (event.kind === 'move') {
            const away = Math.abs(Math.floor(event.move.from / 32) - Math.floor(event.move.to / 32));
            if (away > 1 && away < seats - 1) seen.farHalf++;
          }
        }
        state = after;
      }
      expect(state.result.places).toHaveLength(seats);
      expect(state.result.winners).toEqual(activeSeats(state));
    }
    expect(seen.checkmated).toBeGreaterThanOrEqual(6);
    expect(seen.grey).toBeGreaterThan(300);
    expect(seen.farHalf).toBeGreaterThan(10);
  });

  it('a bishop\'s way through the centre into each other half is seen: it takes the queen that hangs there', () => {
    for (let far = 1; far < seats; far++) {
      const state = gameFrom(position(seats, `0B:0b2 ${far}Q:${far}b2`)).state;
      for (const elo of [1600, 2400]) expect(moveText(chooseMultiSeatBotMove(state, elo, multiSeatBotRng(1))!.move), `${far} ${elo}`).toBe(`0b2-${far}b2`);
    }
  });

  it('a seat without a legal move: skipped, and the bots after it play on; in check it is out, and no bot is asked for it', () => {
    // Blue's king in its corner: the queen on 1c2 leaves it no move and gives no check, the one on 1b2 (guarded) mates it
    const skipped = gameFrom(position(seats, '1K:1a1 0Q:1c2', { turn: 1 }));
    expect(skipped.events).toEqual([{ kind: 'passed', seat: 1 }]);
    expect(skipped.state.turn).toBe(2);
    const mated = gameFrom(position(seats, '1K:1a1 0Q:1b2 0P:1c3', { turn: 1 }));
    expect(mated.events).toEqual([{ kind: 'eliminated', seat: 1, reason: 'checkmate' }]);
    for (const start of [skipped.state, mated.state]) {
      let state = start;
      const turns: number[] = [];
      for (let i = 0; i < seats && !state.result; i++) {
        turns.push(state.turn);
        state = botMove(state, 2000, multiSeatBotRng(i), 2000).state;
      }
      expect(turns.slice(0, seats - 1)).toEqual([...Array.from({ length: seats - 2 }, (_, i) => i + 2), 0]);
    }
  });
});

describe.each(BOTH)('%i seats: strength', (seats) => {
  const VALUES = [0, 1, 3, 3, 5, 9, 0];
  const material = (state: MultiSeatState, seat: number): number =>
    isActive(state, seat) ? state.cells.reduce((sum, piece) => sum + (piece !== EMPTY && seatOf(piece) === seat ? VALUES[typeOf(piece)] : 0), 0) : 0;
  /** The answer of the WebView's page: the generated bundle, the code that plays in the app (and many times faster here than the module, whose every call vitest wraps). */
  const ask = (state: MultiSeatState, elo: number, seed: number, nodeBudget?: number): { move: Move; depth: number; nodes: number } => {
    const job = multiSeatBotJob(state, elo, seed, 2500);
    const request = { v: MULTI_SEAT_BOT_PROTOCOL_VERSION, id: 1, ...job, nodeBudget: nodeBudget ?? job.nodeBudget };
    const { move, depth, nodes } = JSON.parse(page.handleMultiSeatBotMessage(JSON.stringify(request), () => 0)!) as MultiSeatBotReply;
    return { move: findMove(state, move!)!, depth, nodes };
  };
  const positions: MultiSeatState[] = [];
  for (let g = 0; g < 3; g++) {
    let state = startGame(seats);
    for (let ply = 0; ply < seats * 16 && !state.result; ply++) {
      if (ply > seats * 3 && ply % (seats * 2 + 1) === 0) positions.push(state);
      state = playMove(state, ask(state, 1000, 7000 + 1000 * g + ply, 600).move).state;
    }
  }

  it('a higher level never gives away more material than a lower one, over a round of the table: 400, 800, 1400', () => {
    const paid = new Map<string, number>();
    /** What the bot has lost when its turn is back, less what its move took; the others answer without mistakes. */
    const price = (state: MultiSeatState, index: number, elo: number, seed: number): number => {
      const me = state.turn;
      const { move } = ask(state, elo, 1000 * seed + index);
      const key = `${index} ${moveText(move)}`;
      if (!paid.has(key)) {
        const taken = move.captured !== EMPTY && isActive(state, seatOf(move.captured)) ? VALUES[typeOf(move.captured)] : 0;
        let after = playMove(state, move).state;
        while (!after.result && after.turn !== me && isActive(after, me)) after = playMove(after, ask(after, 2000, 1, 600).move).state;
        paid.set(key, material(state, me) - material(after, me) - taken);
      }
      return paid.get(key)!;
    };
    // Three levels well apart: neighbours differ by less than a sample of this size can show (the larger measurement is in the spec).
    const [beginner, student, neighbor] = [400, 800, 1400].map((elo) => {
      let sum = 0;
      for (let seed = 0; seed < 3; seed++) positions.forEach((state, index) => (sum += price(state, index, elo, seed)));
      return sum;
    });
    const all = `400: ${beginner}, 800: ${student}, 1400: ${neighbor}`;
    expect(student, all).toBeLessThan(beginner);
    expect(neighbor, all).toBeLessThanOrEqual(student);
  });

  it('from 2000 up a level is the SAME search with more nodes and more depth: it never sees less than the level under it', () => {
    const start = [2000, 2400, 2600, 2800].map((elo) => ask(startGame(seats), elo, 1));
    // what the start position costs, as measured (section 19)
    expect(start.map(({ depth, nodes }) => [depth, nodes])).toEqual(seats === 5 ? [[4, 10293], [4, 10293], [5, 46697], [5, 80000]] : [[4, 15921], [4, 15921], [4, 60000], [5, 80000]]);
    for (const seen of [start, [2000, 2400, 2600, 2800].map((elo) => ask(positions[1], elo, 1))]) {
      expect(seen[0].depth).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < seen.length; i++) {
        expect(seen[i].depth).toBeGreaterThanOrEqual(seen[i - 1].depth);
        expect(seen[i].nodes).toBeGreaterThanOrEqual(seen[i - 1].nodes);
      }
    }
  });
});

describe('what a move may cost (measured: MULTISEAT_SPEC.md section 19)', () => {
  it('the node budgets are those of 3 seats, for every level', () => {
    for (const seats of BOTH) {
      expect(ALL_ELOS.map((elo) => multiSeatBotJob(startGame(seats), elo, 1, 2500).nodeBudget)).toEqual([1500, 2500, 4000, 6000, 8000, 10000, 15000, 20000, 30000, 45000, 60000, 80000]);
    }
  });

  it.each(BOTH)('%i seats: on a phone too slow for the budget the time cap ends the search, with a legal move', (seats) => {
    const state = startGame(seats);
    let clock = 0;
    let looks = 0;
    // every look at the clock (one in 128 positions) finds 10 ms gone: 12,800 positions a second
    const now = () => (looks++, (clock += 10));
    const reply = runMultiSeatBotRequest({ v: MULTI_SEAT_BOT_PROTOCOL_VERSION, id: 1, ...multiSeatBotJob(state, 3000, 1, 2500) }, now);
    expect(reply.budgetReached).toBe(false);
    expect(reply.ms).toBeGreaterThanOrEqual(2500);
    expect(reply.ms).toBeLessThanOrEqual(2520);
    expect(reply.nodes).toBeLessThanOrEqual(128 * looks);
    expect(reply.depth).toBeGreaterThanOrEqual(3);
    expect(findMove(state, reply.move!)).not.toBeNull();
  });
});

it('two moves of a board never share a key, on 192 cells either (the killer moves are found by it)', () => {
  // with 1024 for a step of `from`, 0a1-4a1 (cells 0, 128) and 0b1-0a1 (cells 1, 0) were the same move
  const keys = new Set<number>();
  for (let from = 0; from < 192; from++) for (let to = 0; to < 192; to++) for (const promotion of [0, 2, 3, 4, 5]) keys.add(moveKey({ kind: 'plain', from, to, captured: EMPTY, promotion }));
  expect(keys.size).toBe(192 * 192 * 5);
});
