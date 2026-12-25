/**
 * Multi-seat bot runner protocol (command #90), the twin of capablancaBotProtocol.ts. Pure TypeScript, no React, no React Native: this file is the ENTRY of the self-contained bundle that runs
 * the bot inside a hidden WebView (scripts/generate-multi-seat-bot-bundle.mjs -> src/engine/generated/multiSeatBotBundle.ts), and the in-app JS runner starts its search here too.
 *
 * Same request -> same move on both paths: the request carries the position, its repetition counts, the ELO, the node budget and a SEED; each path builds the level, the random source and the
 * search the same way, and where the search pauses never changes its result (multiSeat/bot.ts). Only `maxMs` can cut a search short (then `budgetReached` is false).
 *
 * The move travels as text (moves.ts, `moveText`) and enters the app through `findMove` only: an answer that is not a legal move is never played.
 */
import { multiSeatBotLevel, multiSeatBotRng, startMultiSeatBotSearch, type MultiSeatBotLevel, type MultiSeatBotResult, type MultiSeatBotSearch } from './multiSeat/bot';
import { moveText, parsePosition, serializePosition, type MultiSeatState } from './multiSeat';

/** The protocol's version: the bridge drops a reply of another version (an old bundle can never answer a new app). */
export const MULTI_SEAT_BOT_PROTOCOL_VERSION = 1;

export interface MultiSeatBotRequest {
  readonly v: number;
  /** The caller's id for this request; the reply carries it back (a late reply to an abandoned request is dropped). */
  readonly id: number;
  /** The position to move in (`serializePosition`). */
  readonly position: string;
  /** How often each position of the game has occurred (`MultiSeatState.seen`): the bot sees a draw by repetition coming. */
  readonly seen: Readonly<Record<string, number>>;
  readonly elo: number;
  readonly seed: number;
  readonly nodeBudget: number;
  /** The safety cap on the search's time (ms). */
  readonly maxMs: number;
}

export interface MultiSeatBotReply {
  readonly v: number;
  readonly id: number;
  /** The move as text; null only when the seat to move has no legal move. */
  readonly move: string | null;
  readonly depth: number;
  readonly nodes: number;
  /** The search's own time (ms), measured where it ran. */
  readonly ms: number;
  /** true = the search ended by its own limits (the node budget, its maximum depth or a forced mate); false = the time cap cut it short. */
  readonly budgetReached: boolean;
}

/** Positions between two looks at the clock in the synchronous search (a few milliseconds with a JIT). */
export const MULTI_SEAT_BOT_SYNC_CHECK_NODES = 128;

export type MultiSeatBotJob = Omit<MultiSeatBotRequest, 'v' | 'id'>;

export const multiSeatBotJob = (state: MultiSeatState, elo: number, seed: number, maxMs: number): MultiSeatBotJob => ({
  position: serializePosition(state),
  seen: state.seen,
  elo,
  seed,
  nodeBudget: multiSeatBotLevel(elo).nodeBudget,
  maxMs,
});

/** The level a request asks for: the ELO's row with the request's node budget. */
export const multiSeatBotRequestLevel = (request: Pick<MultiSeatBotRequest, 'elo' | 'nodeBudget'>): MultiSeatBotLevel => ({ ...multiSeatBotLevel(request.elo), nodeBudget: request.nodeBudget });

/** The search a request describes (both runners start it here). */
export function startMultiSeatBotRequestSearch(request: MultiSeatBotJob): MultiSeatBotSearch {
  const position = parsePosition(request.position);
  if (position === null) throw new Error(`not a multi-seat position: ${request.position}`);
  return startMultiSeatBotSearch({ ...position, seen: request.seen }, request.elo, multiSeatBotRng(request.seed), multiSeatBotRequestLevel(request));
}

/** The reply for a finished search. */
export function multiSeatBotReplyOf(id: number, result: MultiSeatBotResult | null, search: MultiSeatBotSearch, ms: number): MultiSeatBotReply {
  return {
    v: MULTI_SEAT_BOT_PROTOCOL_VERSION,
    id,
    move: result === null ? null : moveText(result.move),
    depth: result?.depth ?? 0,
    nodes: search.nodes,
    ms,
    budgetReached: !search.cutShort,
  };
}

/** Runs a request to the end at once (the WebView runner; tests). `now` is the runner's clock (performance.now / Date.now). */
export function runMultiSeatBotRequest(request: MultiSeatBotRequest, now: () => number): MultiSeatBotReply {
  const start = now();
  const search = startMultiSeatBotRequestSearch(request);
  const keepGoing = () => now() - start < request.maxMs;
  if (!search.step(MULTI_SEAT_BOT_SYNC_CHECK_NODES, keepGoing)) search.stop();
  return multiSeatBotReplyOf(request.id, search.result(), search, Math.round(now() - start));
}

const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

function objectFrom(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A request from text, or null when it is not one (the WebView answers nothing then: the app's timeout falls back). */
export function parseMultiSeatBotRequest(text: string): MultiSeatBotRequest | null {
  const o = objectFrom(text);
  if (o === null || o.v !== MULTI_SEAT_BOT_PROTOCOL_VERSION || !isInt(o.id) || !isInt(o.elo) || !isInt(o.seed)) return null;
  if (!isInt(o.nodeBudget) || o.nodeBudget < 1 || !isInt(o.maxMs) || o.maxMs < 1 || typeof o.position !== 'string') return null;
  if (typeof o.seen !== 'object' || o.seen === null || !Object.values(o.seen).every(isInt)) return null;
  return { v: o.v, id: o.id, position: o.position, seen: o.seen as Record<string, number>, elo: o.elo, seed: o.seed, nodeBudget: o.nodeBudget, maxMs: o.maxMs };
}

/** A reply from text, or null when it is not one of this version. */
export function parseMultiSeatBotReply(text: string): MultiSeatBotReply | null {
  const o = objectFrom(text);
  if (o === null || o.v !== MULTI_SEAT_BOT_PROTOCOL_VERSION || !isInt(o.id) || !isInt(o.depth) || !isInt(o.nodes) || !isInt(o.ms)) return null;
  if (typeof o.budgetReached !== 'boolean' || (o.move !== null && typeof o.move !== 'string')) return null;
  return { v: o.v, id: o.id, move: o.move, depth: o.depth, nodes: o.nodes, ms: o.ms, budgetReached: o.budgetReached };
}

/** What the bundle hands the WebView page: one text in, one text out (null = not a request). */
export function handleMultiSeatBotMessage(text: string, now: () => number): string | null {
  const request = parseMultiSeatBotRequest(text);
  return request === null ? null : JSON.stringify(runMultiSeatBotRequest(request, now));
}
