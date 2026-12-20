import { spawnSync } from 'node:child_process';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { CAPABLANCA_BOT_BUNDLE_SOURCE } from '../../engine/generated/capablancaBotBundle';
import { buildCapablancaBotHtml } from '../../engine/capablancaBotHtml';
import { CAPABLANCA_BOT_READY_LINE, createCapablancaBotClient } from '../../engine/capablancaBotClient';
import { applyMove, capablancaFen, crcSetupFromIndex, crcStartFen, parseCapablancaFen } from '../capablanca';
import { runCapablancaBotSearch } from '../capablancaBot';
import {
  capablancaBotReplyOf,
  handleCapablancaBotMessage,
  parseCapablancaBotRequest,
  runCapablancaBotRequest,
  startCapablancaBotRequestSearch,
  type CapablancaBotReply,
  type CapablancaBotRequest,
} from '../capablancaBotProtocol';

/**
 * Command #80: the Capablanca bot bundle that runs in the hidden WebView.
 *   - The generated file is in sync with its sources (the generator's --check) and bundles exactly the bot's closure (no React Native, no package).
 *   - DETERMINISM ACROSS PATHS: the bundle, run in Node (a fresh vm context, as the WebView page runs it), answers every request with the SAME reply as the
 *     module in the app (runCapablancaBotRequest), and the same move, depth and nodes as the app's sliced JS runner (the fallback) - weak rows (noise, random
 *     move), strong rows, a middlegame, a Capablanca Random setup.
 *   - Protocol round trip: the app's client (capablancaBotClient.ts) talking to the bundle through text only.
 * The clock is a constant (the time cap never fires): counts, never milliseconds.
 */

const root = path.join(__dirname, '..', '..', '..');
const START = 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1';

function loadBundle(): { handleCapablancaBotMessage: (text: string, now: () => number) => string | null } {
  const context: Record<string, unknown> = {};
  vm.createContext(context);
  vm.runInContext(CAPABLANCA_BOT_BUNDLE_SOURCE, context);
  return context.__emCapablancaBot as never;
}

function gameFens(ucis: string[], start = START): string[] {
  const fens = [start];
  let pos = parseCapablancaFen(start);
  for (const uci of ucis) {
    pos = applyMove(pos, uci);
    fens.push(capablancaFen(pos, 'capablanca'));
  }
  return fens;
}

const MIDDLEGAME = gameFens(['e2e4', 'e7e5', 'b1c3', 'b8c6', 'i1h3', 'i8h6', 'd2d3', 'd7d6']);
const CRC = [crcStartFen(crcSetupFromIndex(1234))];

const REQUESTS: CapablancaBotRequest[] = [
  { v: 1, id: 1, fens: [START], elo: 400, seed: 1, nodeBudget: 1500, maxMs: 2500 },
  { v: 1, id: 2, fens: [START], elo: 1000, seed: 99, nodeBudget: 6000, maxMs: 2500 },
  { v: 1, id: 3, fens: MIDDLEGAME, elo: 1400, seed: 7, nodeBudget: 10000, maxMs: 2500 },
  { v: 1, id: 4, fens: MIDDLEGAME, elo: 2400, seed: 12345, nodeBudget: 45000, maxMs: 2500 },
  { v: 1, id: 5, fens: CRC, elo: 2000, seed: 3, nodeBudget: 30000, maxMs: 2500 },
  { v: 1, id: 6, fens: CRC, elo: 600, seed: 0xfffffff, nodeBudget: 2500, maxMs: 2500 },
];

function runJsRunner(request: CapablancaBotRequest): CapablancaBotReply {
  const search = startCapablancaBotRequestSearch(request);
  const queue: (() => void)[] = [];
  let reply: CapablancaBotReply | null = null;
  let t = 0;
  // the fallback exactly as the screen runs it, with a tiny slice (it pauses many times) and a clock that moves 1 ms per look but never reaches the cap
  runCapablancaBotSearch(search, { sliceMs: 3, checkNodes: 8, hardCapMs: 1e12, now: () => t++, schedule: (fn) => queue.push(fn) }, (answer, stats) => {
    reply = capablancaBotReplyOf(request.id, answer, search, Math.round(stats.wallMs));
  });
  while (queue.length > 0) queue.shift()!();
  return reply!;
}

describe('Capablanca bot bundle (command #80)', () => {
  it('the generated bundle is in sync with its sources (generator --check)', () => {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts/generate-capablanca-bot-bundle.mjs'), '--check'], { cwd: root, encoding: 'utf8' });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
  });

  it('bundles exactly the bot closure: pure TypeScript files, no package, no React Native', () => {
    const header = /from: ([^*]+) \*\//.exec(CAPABLANCA_BOT_BUNDLE_SOURCE)![1].trim().split(', ');
    expect(header).toEqual([
      'src/logic/boardGeometry.ts',
      'src/logic/capablanca/engine.ts',
      'src/logic/capablanca/fen.ts',
      'src/logic/capablancaBot.ts',
      'src/logic/capablancaBotProtocol.ts',
    ]);
    expect(CAPABLANCA_BOT_BUNDLE_SOURCE).not.toMatch(/require\(["'][^."']/);
    expect(CAPABLANCA_BOT_BUNDLE_SOURCE).not.toMatch(/<\/script/i);
  });

  it('the page embeds the bundle and announces itself ready', () => {
    const html = buildCapablancaBotHtml();
    expect(html).toContain(CAPABLANCA_BOT_BUNDLE_SOURCE);
    expect(html).toContain(JSON.stringify(CAPABLANCA_BOT_READY_LINE));
    expect(html).toContain('handleCapablancaBotMessage(data, now)');
  });

  it('same request -> the SAME reply from the bundle (Node vm) and the module; the same move, depth and nodes from the sliced JS runner', () => {
    const bundle = loadBundle();
    for (const request of REQUESTS) {
      const fromBundle = JSON.parse(bundle.handleCapablancaBotMessage(JSON.stringify(request), () => 0)!) as CapablancaBotReply;
      const fromModule = runCapablancaBotRequest(request, () => 0);
      expect(fromBundle, `request ${request.id}`).toEqual(JSON.parse(JSON.stringify(fromModule)));
      expect(fromBundle.budgetReached).toBe(true);
      expect(fromBundle.nodes).toBeLessThanOrEqual(request.nodeBudget);
      const fromJs = runJsRunner(request);
      expect({ move: fromJs.move, depth: fromJs.depth, nodes: fromJs.nodes, budgetReached: fromJs.budgetReached }, `request ${request.id}`).toEqual({
        move: fromModule.move,
        depth: fromModule.depth,
        nodes: fromModule.nodes,
        budgetReached: true,
      });
    }
  });

  it('a strong row searches to its node budget (or its depth) when time allows: 2400 = 45000 nodes', () => {
    const r = runCapablancaBotRequest({ v: 1, id: 9, fens: MIDDLEGAME, elo: 2400, seed: 5, nodeBudget: 45000, maxMs: 2500 }, () => 0);
    expect(r.budgetReached).toBe(true);
    expect(r.nodes === 45000 || r.depth === 4).toBe(true);
    expect(r.move).not.toBeNull();
  });

  it('the time cap cuts the search short: reached = false, still a legal move', () => {
    let t = 0;
    const r = runCapablancaBotRequest({ v: 1, id: 10, fens: MIDDLEGAME, elo: 2400, seed: 5, nodeBudget: 45000, maxMs: 3 }, () => t++);
    expect(r.budgetReached).toBe(false);
    expect(r.nodes).toBeLessThan(45000);
    expect(r.move).not.toBeNull();
  });

  it('a text that is not a request gets no answer (the app times out and falls back)', () => {
    const bundle = loadBundle();
    for (const bad of ['', 'uci', '{}', JSON.stringify({ ...REQUESTS[0], v: 2 }), JSON.stringify({ ...REQUESTS[0], fens: [] }), JSON.stringify({ ...REQUESTS[0], nodeBudget: 0 })]) {
      expect(bundle.handleCapablancaBotMessage(bad, () => 0)).toBeNull();
      expect(handleCapablancaBotMessage(bad, () => 0)).toBeNull();
      expect(parseCapablancaBotRequest(bad)).toBeNull();
    }
  });

  it('protocol round trip: the app client <-> the bundle, text only', async () => {
    const bundle = loadBundle();
    const timers: (() => void)[] = [];
    const client = createCapablancaBotClient({
      post: (text) => {
        const out = bundle.handleCapablancaBotMessage(text, () => 0);
        if (out !== null) queueMicrotask(() => client.onLine(out));
      },
      setTimer: (fn) => timers.push(fn),
      clearTimer: () => {},
      onTimeout: () => {
        throw new Error('no timeout expected');
      },
    });
    const pending = client.request({ fens: MIDDLEGAME, elo: 1400, seed: 7, nodeBudget: 10000, maxMs: 2500 });
    client.onLine(CAPABLANCA_BOT_READY_LINE);
    const reply = await pending;
    const expected = runCapablancaBotRequest({ v: 1, id: reply.id, fens: MIDDLEGAME, elo: 1400, seed: 7, nodeBudget: 10000, maxMs: 2500 }, () => 0);
    expect(reply).toEqual(JSON.parse(JSON.stringify(expected)));
  });
});
