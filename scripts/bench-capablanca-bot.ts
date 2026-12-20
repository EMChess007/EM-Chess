/**
 * Capablanca bot benchmark (command #79b): OPT-IN, never part of vitest or CI. Nodes per second are MEASURED here, never asserted in a test (CHECKLIST 9).
 *
 *   backend/node_modules/.bin/tsx scripts/bench-capablanca-bot.ts                # V8 with its JIT (the VM)
 *   node --jitless --import backend/node_modules/tsx/dist/esm/index.mjs scripts/bench-capablanca-bot.ts   # interpreter only: closer to Hermes on a phone
 *
 * Prints, for a fixed set of positions (the start and positions reached by seeded play), the strongest row's move, depth, nodes and nodes per second, then a
 * FINGERPRINT (every move + node count + depth): an optimisation of the hot path must leave the fingerprint unchanged (same search, only faster).
 * Then it runs the app's sliced runner with real timers (setTimeout 0) and prints slices, busy ms (time inside slices) and wall ms.
 */
import { applyMove, capablancaStartPosition, legalMoves, type CapablancaPosition } from '../src/logic/capablanca/engine';
import { crcSetupFromSeed } from '../src/logic/capablanca/crc';
import { parseCapablancaFen } from '../src/logic/capablanca/fen';
import {
  CAPABLANCA_BOT_LEVELS,
  CAPABLANCA_BOT_SLICE_MS,
  capablancaBotRng,
  chooseCapablancaBotMove,
  runCapablancaBotSearch,
  startCapablancaBotSearch,
} from '../src/logic/capablancaBot';

const strongest = CAPABLANCA_BOT_LEVELS[CAPABLANCA_BOT_LEVELS.length - 1].level;
const budget = Number(process.argv[2] ?? strongest.nodeBudget);
const level = { ...strongest, nodeBudget: budget };

/** The start, a Capablanca Random start, and positions after 6 / 14 / 24 seeded random plies of each. */
function positions(): CapablancaPosition[][] {
  const out: CapablancaPosition[][] = [];
  for (const first of [capablancaStartPosition(), parseCapablancaFen(crcSetupFromSeed(7).fen)]) {
    for (const plies of [0, 6, 14, 24]) {
      const rng = capablancaBotRng(1000 + plies);
      const history = [first];
      for (let i = 0; i < plies; i++) {
        const moves = legalMoves(history[history.length - 1]);
        if (moves.length === 0) break;
        history.push(applyMove(history[history.length - 1], moves[Math.floor(rng() * moves.length)]));
      }
      out.push(history);
    }
  }
  return out;
}

const all = positions();
const fingerprint: string[] = [];
let totalNodes = 0;
let totalMs = 0;
for (const history of all) {
  const started = performance.now();
  const r = chooseCapablancaBotMove(history, 3000, capablancaBotRng(1), level)!;
  const ms = performance.now() - started;
  totalNodes += r.nodes;
  totalMs += ms;
  fingerprint.push(`${r.move.uci}:${r.nodes}:${r.depth}`);
  console.log(`ply ${String(history.length - 1).padStart(2)}  ${r.move.uci.padEnd(8)} depth ${r.depth}  nodes ${String(r.nodes).padStart(6)}  ${ms.toFixed(0).padStart(6)} ms  ${Math.round(r.nodes / (ms / 1000))} nodes/s`);
}
console.log(`TOTAL nodes ${totalNodes} in ${totalMs.toFixed(0)} ms = ${Math.round(totalNodes / (totalMs / 1000))} nodes/s`);
console.log(`FINGERPRINT ${fingerprint.join(' ')}`);

// The sliced runner with real timers, as the screen runs it (busy = inside slices, wall = start to answer). Then the OLD slicing for comparison: a fixed 150
// positions per tick (sliceMs 0 = every slice ends at its first look at the clock, after checkNodes positions).
const history = all[2];
function runner(label: string, sliceMs: number, checkNodes: number | undefined, next?: () => void): void {
  const search = startCapablancaBotSearch(history, 3000, capablancaBotRng(1), level);
  const started = performance.now();
  runCapablancaBotSearch(search, { sliceMs, checkNodes, hardCapMs: 60_000, now: () => performance.now(), schedule: (fn) => setTimeout(fn, 0) }, (r, stats) => {
    console.log(
      `RUNNER ${label}: nodes ${r!.nodes} depth ${r!.depth} slices ${stats.slices} busy ms ${stats.busyMs.toFixed(0)} wall ms ${(performance.now() - started).toFixed(0)}`,
    );
    next?.();
  });
}
runner(`time slices of ${CAPABLANCA_BOT_SLICE_MS} ms`, CAPABLANCA_BOT_SLICE_MS, undefined, () => runner('old fixed 150 positions per tick', 0, 150));
