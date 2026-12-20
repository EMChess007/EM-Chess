/**
 * Capablanca bot runner protocol (command #80). Pure TypeScript, no React, no React Native: this file is the ENTRY of the self-contained bundle that runs the bot inside
 * a hidden WebView (scripts/generate-capablanca-bot-bundle.mjs -> src/engine/generated/capablancaBotBundle.ts), and the in-app JS runner uses the same pieces, so
 * both paths build the search from the same request in the same way.
 *
 * Why: on a phone, Hermes has no JIT; the search ran ~1.3-2.3k positions per busy second, so every level from ELO 1000 up was cut by the 2.5 s safety cap before its
 * node budget (Diagnostics, build 873b522). The WebView's JS engine has a JIT (Stockfish already runs there: StockfishBridge). Inside the WebView the search runs
 * SYNCHRONOUSLY (it is off the React Native JS thread), still bounded by the node budget and by `maxMs`.
 *
 * Same request -> same move on both paths: the request carries the positions, the ELO, the node budget and a SEED; each path builds the level, the random source
 * (capablancaBotRng(seed)) and the search the same way, and where the search pauses never changes its result (capablancaBot.ts). Only `maxMs` can cut a search
 * short (then `budgetReached` is false), and that depends on the machine, not on the path.
 */
import { capablancaBotLevel, capablancaBotRng, startCapablancaBotSearch, type CapablancaBotLevel, type CapablancaBotResult, type CapablancaBotSearch } from './capablancaBot';
import { parseCapablancaFen } from './capablanca/fen';
import type { CapablancaMove } from './capablanca/engine';

/** The protocol's version: the bridge drops a reply of another version (an old bundle can never answer a new app). */
export const CAPABLANCA_BOT_PROTOCOL_VERSION = 1;

export interface CapablancaBotRequest {
  readonly v: number;
  /** The caller's id for this request; the reply carries it back (a late reply to an abandoned request is dropped). */
  readonly id: number;
  /** Every position of the game from its start, as 10 x 8 FENs; the last one is the position to move in (repetitions are judged against the rest). */
  readonly fens: readonly string[];
  readonly elo: number;
  readonly seed: number;
  readonly nodeBudget: number;
  /** The safety cap on the search's time (ms). */
  readonly maxMs: number;
}

export interface CapablancaBotReply {
  readonly v: number;
  readonly id: number;
  /** null only when the side to move has no legal move. */
  readonly move: CapablancaMove | null;
  readonly depth: number;
  readonly nodes: number;
  /** The search's own time (ms), measured where it ran. */
  readonly ms: number;
  /** true = the search ended by its own limits (the node budget, its maximum depth or a forced mate); false = the time cap cut it short. */
  readonly budgetReached: boolean;
}

/** Positions between two looks at the clock in the synchronous search (a fraction of a millisecond with a JIT). */
export const CAPABLANCA_BOT_SYNC_CHECK_NODES = 256;

/** The level a request asks for: the ELO's row with the request's node budget. */
export function capablancaBotRequestLevel(request: Pick<CapablancaBotRequest, 'elo' | 'nodeBudget'>): CapablancaBotLevel {
  return { ...capablancaBotLevel(request.elo), nodeBudget: request.nodeBudget };
}

/** The search a request describes (both runners start it here). */
export function startCapablancaBotRequestSearch(request: CapablancaBotRequest): CapablancaBotSearch {
  const history = request.fens.map(parseCapablancaFen);
  return startCapablancaBotSearch(history, request.elo, capablancaBotRng(request.seed), capablancaBotRequestLevel(request));
}

/** The reply for a finished search. */
export function capablancaBotReplyOf(id: number, result: CapablancaBotResult | null, search: CapablancaBotSearch, ms: number): CapablancaBotReply {
  return {
    v: CAPABLANCA_BOT_PROTOCOL_VERSION,
    id,
    move: result === null ? null : { ...result.move },
    depth: result?.depth ?? 0,
    nodes: search.nodes,
    ms,
    budgetReached: !search.cutShort,
  };
}

/** Runs a request to the end at once (the WebView runner; tests). `now` is the runner's clock (performance.now / Date.now). */
export function runCapablancaBotRequest(request: CapablancaBotRequest, now: () => number): CapablancaBotReply {
  const start = now();
  const search = startCapablancaBotRequestSearch(request);
  const keepGoing = () => now() - start < request.maxMs;
  if (!search.step(CAPABLANCA_BOT_SYNC_CHECK_NODES, keepGoing)) search.stop();
  return capablancaBotReplyOf(request.id, search.result(), search, Math.round(now() - start));
}

function isFiniteInt(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && Math.floor(x) === x;
}

/** A request from text, or null when it is not one (the WebView answers nothing then: the app's timeout falls back). */
export function parseCapablancaBotRequest(text: string): CapablancaBotRequest | null {
  let r: unknown;
  try {
    r = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof r !== 'object' || r === null) return null;
  const o = r as Record<string, unknown>;
  if (o.v !== CAPABLANCA_BOT_PROTOCOL_VERSION || !isFiniteInt(o.id) || !isFiniteInt(o.elo) || !isFiniteInt(o.seed)) return null;
  if (!isFiniteInt(o.nodeBudget) || o.nodeBudget < 1 || !isFiniteInt(o.maxMs) || o.maxMs < 1) return null;
  if (!Array.isArray(o.fens) || o.fens.length === 0 || !o.fens.every((f) => typeof f === 'string')) return null;
  return { v: o.v, id: o.id, fens: o.fens as string[], elo: o.elo, seed: o.seed, nodeBudget: o.nodeBudget, maxMs: o.maxMs };
}

/** A reply from text, or null when it is not one of this version (the app never trusts it further: the move is checked against the legal moves too). */
export function parseCapablancaBotReply(text: string): CapablancaBotReply | null {
  let r: unknown;
  try {
    r = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof r !== 'object' || r === null) return null;
  const o = r as Record<string, unknown>;
  if (o.v !== CAPABLANCA_BOT_PROTOCOL_VERSION || !isFiniteInt(o.id) || !isFiniteInt(o.depth) || !isFiniteInt(o.nodes) || !isFiniteInt(o.ms)) return null;
  if (typeof o.budgetReached !== 'boolean') return null;
  const m = o.move as Record<string, unknown> | null;
  if (m !== null && (typeof m !== 'object' || typeof m.from !== 'string' || typeof m.to !== 'string' || typeof m.uci !== 'string' || typeof m.kind !== 'string')) return null;
  return { v: o.v, id: o.id, move: m as CapablancaMove | null, depth: o.depth, nodes: o.nodes, ms: o.ms, budgetReached: o.budgetReached };
}

/**
 * What the bundle hands the WebView page: one text in, one text out (null = not a request). Exported so the page script stays a few lines and the generator's
 * Node test calls exactly what the page calls.
 */
export function handleCapablancaBotMessage(text: string, now: () => number): string | null {
  const request = parseCapablancaBotRequest(text);
  if (request === null) return null;
  return JSON.stringify(runCapablancaBotRequest(request, now));
}
