/**
 * Deep perft of the Capablanca engine (C1a, command #75): OPT-IN, never part of vitest or CI (the vitest suite stops at depth 4, which is fast enough for CI).
 *
 *   backend/node_modules/.bin/tsx scripts/capablanca-perft.ts [depth=5] [position text]
 *
 * Prints the node count and the time per depth from 1 to `depth`. The only published deeper reference we could read is none (see CAPABLANCA_SPEC.md, "Perft references"):
 * the printed numbers are for comparing with a reference engine (e.g. Fairy-Stockfish `go perft`), not a reference themselves.
 */
import { CAPABLANCA_START, perft, positionFromString } from '../src/logic/capablanca';

const depth = Number(process.argv[2] ?? '5');
const text = process.argv[3] ?? CAPABLANCA_START;
if (!Number.isInteger(depth) || depth < 1 || depth > 7) {
  console.error('usage: capablanca-perft.ts [depth 1..7] [position text]');
  process.exit(2);
}
const position = positionFromString(text);
for (let d = 1; d <= depth; d++) {
  const started = Date.now();
  const nodes = perft(position, d);
  console.log(`perft(${d}) = ${nodes}  (${Date.now() - started} ms)`);
}
