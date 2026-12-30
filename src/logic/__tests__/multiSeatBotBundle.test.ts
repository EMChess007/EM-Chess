import { spawnSync } from 'node:child_process';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { BRIDGE_RESTARTED_LINE } from '../../engine/bridgeSupervisor';
import { MULTI_SEAT_BOT_BUNDLE_SOURCE } from '../../engine/generated/multiSeatBotBundle';
import { MULTI_SEAT_BOT_READY_LINE, buildMultiSeatBotHtml, createMultiSeatBotClient } from '../../engine/multiSeatBotClient';
import { runCapablancaBotSearch } from '../capablancaBot';
import { findMove, legalMoves, parsePosition, playMove, serializePosition, startGame, type MultiSeatState } from '../multiSeat';
import { multiSeatBotRng } from '../multiSeat/bot';
import {
  handleMultiSeatBotMessage,
  multiSeatBotJob,
  multiSeatBotReplyOf,
  parseMultiSeatBotReply,
  parseMultiSeatBotRequest,
  runMultiSeatBotRequest,
  startMultiSeatBotRequestSearch,
  type MultiSeatBotReply,
  type MultiSeatBotRequest,
} from '../multiSeatBotProtocol';

/**
 * The multi-seat bot in its hidden WebView (command #90): the generated bundle is in sync, answers exactly as the app's module and as the sliced JS fallback, and the app's client talks to it
 * through text only. The clock is a constant: counts, never milliseconds. (The client's queue, timeouts and restarts are the shared code tested in capablancaBotClient.test.ts.)
 */
const root = path.join(__dirname, '..', '..', '..');

function loadBundle(): { handleMultiSeatBotMessage: typeof handleMultiSeatBotMessage } {
  const context: Record<string, unknown> = {};
  vm.createContext(context);
  vm.runInContext(MULTI_SEAT_BOT_BUNDLE_SOURCE, context);
  return context.__emMultiSeatBot as never;
}

/** The position after so many seeded random moves. */
function after(plies: number, seed: number, seats: 3 | 5 | 6 = 3): MultiSeatState {
  const rng = multiSeatBotRng(seed);
  let state = startGame(seats);
  for (let i = 0; i < plies && !state.result; i++) {
    const moves = legalMoves(state);
    state = playMove(state, moves[Math.floor(rng() * moves.length)]).state;
  }
  return state;
}

const STATES = [startGame(3), after(14, 2), after(31, 5), after(70, 8)];
const REQUESTS: MultiSeatBotRequest[] = [400, 600, 1000, 1400, 1800, 2400].flatMap((elo, i) =>
  [STATES[i % 4], STATES[(i + 1) % 4]].map((state, j) => ({ v: 1, id: 10 * i + j, ...multiSeatBotJob(state, elo, 99 + 7 * i + j, 2500) })),
);

/** The fallback exactly as the game runs it, in tiny slices, with a clock that never reaches the cap. */
function runSliced(request: MultiSeatBotRequest): MultiSeatBotReply {
  const search = startMultiSeatBotRequestSearch(request);
  const queue: (() => void)[] = [];
  let reply: MultiSeatBotReply | null = null;
  let t = 0;
  runCapablancaBotSearch(search, { sliceMs: 3, checkNodes: 8, hardCapMs: 1e12, now: () => t++, schedule: (fn) => queue.push(fn) }, (answer) => {
    reply = multiSeatBotReplyOf(request.id, answer, search, 0);
  });
  while (queue.length > 0) queue.shift()!();
  return reply!;
}

describe('the bundle', () => {
  it('is in sync with its sources (generator --check)', () => {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts/generate-multi-seat-bot-bundle.mjs'), '--check'], { cwd: root, encoding: 'utf8' });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
  });

  it('holds the engine, the bot and the protocol, and nothing else', () => {
    expect(/from: ([^*]+) \*\//.exec(MULTI_SEAT_BOT_BUNDLE_SOURCE)![1].trim().split(', ')).toEqual([
      'src/logic/multiSeat/bot.ts',
      'src/logic/multiSeat/game.ts',
      'src/logic/multiSeat/geometry.ts',
      'src/logic/multiSeat/index.ts',
      'src/logic/multiSeat/moves.ts',
      'src/logic/multiSeat/state.ts',
      'src/logic/multiSeatBotProtocol.ts',
    ]);
    expect(MULTI_SEAT_BOT_BUNDLE_SOURCE).not.toMatch(/require\(["'][^."']|<\/script/i);
  });

  it('the page embeds it, calls its handler and announces itself ready', () => {
    const html = buildMultiSeatBotHtml();
    expect(html).toContain(MULTI_SEAT_BOT_BUNDLE_SOURCE);
    expect(html).toContain('window.__emMultiSeatBot;');
    expect(html).toContain('handleMultiSeatBotMessage(data, now)');
    expect(html).toContain(JSON.stringify(MULTI_SEAT_BOT_READY_LINE));
  });

  it('same request, same seed -> the same reply from the bundle, the module and the sliced JS fallback; a legal move within the budget', () => {
    const bundle = loadBundle();
    for (const request of REQUESTS) {
      const fromModule = runMultiSeatBotRequest(request, () => 0);
      expect(JSON.parse(bundle.handleMultiSeatBotMessage(JSON.stringify(request), () => 0)!), `request ${request.id}`).toEqual(fromModule);
      expect(runSliced(request), `request ${request.id}`).toEqual(fromModule);
      expect(findMove(STATES.find((state) => serializePosition(state) === request.position)!, fromModule.move!)).not.toBeNull();
      expect(fromModule.nodes).toBeLessThanOrEqual(request.nodeBudget);
      expect(fromModule.budgetReached).toBe(true);
    }
  });
});

/** 5 and 6 players (command #96) speak the same protocol: the start and a middlegame of each. */
const WIDE = ([5, 6] as const).flatMap((seats) => [startGame(seats), after(40, 3, seats)]);

describe('5 and 6 players', () => {
  it('same request, same seed -> the same reply from the bundle, the module and the sliced JS fallback; a legal move within the budget', () => {
    const bundle = loadBundle();
    WIDE.forEach((state, i) => {
      for (const elo of [400, 1200, 1800]) {
        const request: MultiSeatBotRequest = { v: 1, id: i, ...multiSeatBotJob(state, elo, 31 + i, 2500) };
        const label = `${state.seats} seats, elo ${elo}, ${request.position}`;
        const fromModule = runMultiSeatBotRequest(request, () => 0);
        expect(JSON.parse(bundle.handleMultiSeatBotMessage(JSON.stringify(request), () => 0)!), label).toEqual(fromModule);
        expect(runSliced(request), label).toEqual(fromModule);
        expect(findMove(state, fromModule.move!), label).not.toBeNull();
        expect(fromModule.nodes, label).toBeLessThanOrEqual(request.nodeBudget);
      }
    });
  });
});

describe('the protocol', () => {
  it('a position survives the wire', () => {
    for (const state of [...STATES, ...WIDE]) expect({ ...parsePosition(multiSeatBotJob(state, 1200, 1, 500).position)!, seen: state.seen }).toEqual(state);
  });

  it('the time cap cuts a search short: not reached, still a legal move', () => {
    let t = 0;
    const request = { v: 1, id: 1, ...multiSeatBotJob(STATES[1], 3000, 5, 3) };
    const reply = runMultiSeatBotRequest(request, () => t++);
    expect(reply.budgetReached).toBe(false);
    expect(reply.nodes).toBeLessThan(80000);
    expect(findMove(STATES[1], reply.move!)).not.toBeNull();
  });

  it('a text that is not a request, or not a reply, is nothing', () => {
    const bundle = loadBundle();
    const good = REQUESTS[0];
    for (const bad of ['', 'uci', 'null', '{}', ...[{ v: 2 }, { position: 7 }, { seen: { a: 'x' } }, { seen: null }, { nodeBudget: 0 }, { maxMs: 0 }, { elo: 1.5 }].map((change) => JSON.stringify({ ...good, ...change }))]) {
      expect(parseMultiSeatBotRequest(bad), bad).toBeNull();
      expect(bundle.handleMultiSeatBotMessage(bad, () => 0), bad).toBeNull();
    }
    const reply = runMultiSeatBotRequest(good, () => 0);
    expect(parseMultiSeatBotReply(JSON.stringify(reply))).toEqual(reply);
    for (const change of [{ v: 2 }, { id: 'x' }, { move: 5 }, { nodes: 1.5 }, { budgetReached: 1 }]) expect(parseMultiSeatBotReply(JSON.stringify({ ...reply, ...change }))).toBeNull();
  });

  it('a position nobody can read is an error of the page, not a move', () => {
    expect(() => runMultiSeatBotRequest({ ...REQUESTS[0], position: 'nonsense' }, () => 0)).toThrow('not a multi-seat position');
  });
});

describe('the app\'s client', () => {
  function harness(answer: (text: string) => string | null) {
    const timers: { ms: number; fire: () => void }[] = [];
    const timeouts: string[] = [];
    const client = createMultiSeatBotClient({
      post: (text) => {
        const out = answer(text);
        if (out !== null) queueMicrotask(() => client.onLine(out));
      },
      setTimer: (fire, ms) => timers.push({ ms, fire }) - 1,
      clearTimer: (handle) => void (typeof handle === 'number' && (timers[handle] = { ms: -1, fire: () => undefined })),
      onTimeout: (reason) => timeouts.push(reason),
    });
    return { client, timeouts, running: () => timers.filter(({ ms }) => ms >= 0) };
  }

  it('asks the bundle through text and gets the module\'s answer', async () => {
    const bundle = loadBundle();
    const { client, running } = harness((text) => bundle.handleMultiSeatBotMessage(text, () => 0));
    const job = multiSeatBotJob(STATES[2], 1400, 7, 2500);
    const pending = client.request(job);
    client.onLine(MULTI_SEAT_BOT_READY_LINE);
    const reply = await pending;
    expect(reply).toEqual(runMultiSeatBotRequest({ v: 1, id: reply.id, ...job }, () => 0));
    expect(running()).toEqual([]);
  });

  it('a request sent while the page still works on an abandoned one waits for both: no false timeout', async () => {
    const { client, running } = harness(() => null);
    client.onLine(MULTI_SEAT_BOT_READY_LINE);
    const outcomes = [2500, 1000, 700].map((maxMs) => client.request(multiSeatBotJob(STATES[0], 3000, 1, maxMs)).catch((error: Error) => error.message));
    expect(running().map(({ ms }) => ms)).toEqual([4500, 5500, 6200]); // own cap + 2000 + the caps of the requests before it
    client.onLine(BRIDGE_RESTARTED_LINE);
    expect(await Promise.all(outcomes)).toEqual(new Array(3).fill('the bot WebView was restarted'));
    expect(running()).toEqual([]);
  });
});
