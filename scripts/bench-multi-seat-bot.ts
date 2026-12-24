/**
 * Multi-seat bot benchmark (command #90): OPT-IN, never part of vitest or CI. Nodes per second are MEASURED here, never asserted in a test (CHECKLIST 9). It times the GENERATED bundles, the
 * code the hidden WebView runs: through tsx the module's own functions are wrapped and look 3-4 times slower than they are.
 *
 *   backend/node_modules/.bin/tsx scripts/bench-multi-seat-bot.ts                # V8 with its JIT: like the WebView
 *   node --jitless --import ./backend/node_modules/tsx/dist/loader.mjs scripts/bench-multi-seat-bot.ts   # interpreter only: closer to Hermes on a phone (the JS fallback)
 *
 * Argument: [node budget]. Prints move, depth, nodes and ms for a fixed set of positions, the nodes per second of this bot and, for scale, of the Capablanca bot whose numbers on a phone are
 * known, then a FINGERPRINT (an optimisation of the hot path must leave it unchanged).
 */
import vm from 'node:vm';
import { CAPABLANCA_BOT_BUNDLE_SOURCE } from '../src/engine/generated/capablancaBotBundle';
import { MULTI_SEAT_BOT_BUNDLE_SOURCE } from '../src/engine/generated/multiSeatBotBundle';
import { capablancaStartFen } from '../src/logic/capablancaGame';
import { legalMoves, playMove, startGame, type MultiSeatState } from '../src/logic/multiSeat';
import { multiSeatBotRng } from '../src/logic/multiSeat/bot';
import { multiSeatBotJob, type MultiSeatBotReply } from '../src/logic/multiSeatBotProtocol';

type Handler = (text: string, now: () => number) => string;
vm.runInThisContext(MULTI_SEAT_BOT_BUNDLE_SOURCE);
vm.runInThisContext(CAPABLANCA_BOT_BUNDLE_SOURCE);
const page = globalThis as unknown as { __emMultiSeatBot: { handleMultiSeatBotMessage: Handler }; __emCapablancaBot: { handleCapablancaBotMessage: Handler } };
const now = () => performance.now();

const nodeBudget = Number(process.argv[2] ?? 80000);
const positions: MultiSeatState[] = [0, 6, 15, 30, 60].map((plies) => {
  const rng = multiSeatBotRng(1000 + plies);
  let state = startGame(3);
  for (let i = 0; i < plies && !state.result; i++) {
    const moves = legalMoves(state);
    state = playMove(state, moves[Math.floor(rng() * moves.length)]).state;
  }
  return state;
});

const replies = positions.map((state, id): MultiSeatBotReply => {
  const request = { v: 1, id, ...multiSeatBotJob(state, 3000, 1, 60_000), nodeBudget };
  const reply = JSON.parse(page.__emMultiSeatBot.handleMultiSeatBotMessage(JSON.stringify(request), now)) as MultiSeatBotReply;
  console.log(`seat ${state.turn}  ${reply.move}  depth ${reply.depth}  nodes ${reply.nodes}  ${reply.ms} ms`);
  return reply;
});
const sum = (of: (reply: MultiSeatBotReply) => number) => replies.reduce((total, reply) => total + of(reply), 0);
console.log(`MULTI-SEAT ${Math.round((sum((r) => r.nodes) / sum((r) => r.ms)) * 1000)} nodes/s`);

const request = { v: 1, id: 1, fens: [capablancaStartFen('capablanca', 1)], elo: 3000, seed: 1, nodeBudget, maxMs: 60_000 };
const other = JSON.parse(page.__emCapablancaBot.handleCapablancaBotMessage(JSON.stringify(request), now)) as { nodes: number; ms: number };
console.log(`CAPABLANCA ${Math.round((other.nodes / other.ms) * 1000)} nodes/s`);
console.log(`FINGERPRINT ${replies.map((r) => `${r.move}:${r.nodes}:${r.depth}`).join(' ')}`);
