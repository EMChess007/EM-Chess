/**
 * 3, 5 and 6 Player Chess ONLINE - the client's view of one room, and the pure functions that move it forward (commands #93, #97; MULTISEAT_SPEC.md sections 17, 20). The twin of fourPlayerOnline.ts: no React, no
 * socket, no clock of its own (`now` is passed in), so every way a message can be lost, doubled or refused is tested without a screen.
 *
 * THE MODEL. The AUTHORITY is the last snapshot the server sent (`state`, `seq`, `clock`). A move the player makes is shown at once BESIDE it (`pending.state`: the piece moved, the turn not passed),
 * so rolling back is dropping `pending`. The screen draws `displayState(view)`; everything else (legality, premoves, whose turn) reads `view.state`.
 *
 * ORDER. `seq` is 0 at the start and exactly 1 more per `multi_state`: not newer = ignored, the next one = adopted, a gap = ask for the whole room once (`resyncing`).
 *
 * THE MOVE LIST carries what the seat cards show (captured pieces, "stalemated: skips"), and the server sends a room's moves as texts only. `stepLog` gets each new entry from the engine, and
 * `rebuildLog` replays a whole room after a rejoin. The texts do not say when somebody resigned OUT OF TURN: the replay puts that elimination as late as the moves and the order of `out` allow, so
 * after a rejoin such a line may stand a little later in the list. The board, the clocks and who is out are never taken from the replay.
 *
 * Server data is untrusted: what cannot be read is 'invalid' (the session asks again), never an exception in a render.
 */
import {
  findMove,
  isActive,
  moveOnBoard,
  moveText,
  parsePosition,
  playMove,
  removeSeat,
  serializePosition,
  startGame,
  type Applied,
  type Elimination,
  type Move,
  type MultiSeatState,
  type ResultReason,
} from './multiSeat';
import { settleClock, type MultiSeatClock } from './multiSeatClock';
import { entriesOf, type LogEntry } from './multiSeatGame';
import {
  MULTI_SEATS,
  validateMultiVariant,
  type MultiGameOverPayload,
  type MultiLogEntry,
  type MultiMatchFoundPayload,
  type MultiReason,
  type MultiRoomState,
  type MultiSeatInfo,
  type MultiSeatUpdatePayload,
  type MultiStatePayload,
  type MultiTimeControl,
  type MultiVariant,
} from './multiSeatWire';

export interface MultiPendingMove {
  /** Tells one pending move from the next, so a late refusal of an earlier one cannot roll back a later one. */
  readonly id: number;
  readonly move: Move;
  /** The authority with the piece moved, the turn not passed on. Display only. */
  readonly state: MultiSeatState;
}

/** A seat that went out without a move: what the line under the board says. */
export interface MultiDeparture {
  readonly seat: number;
  readonly how: 'clock' | 'resign' | 'abandon';
}

export interface MultiOnlineView {
  readonly roomId: string;
  readonly variant: MultiVariant;
  /** Null for a spectator, who can never move. */
  readonly mySeat: number | null;
  readonly timeControl: MultiTimeControl;
  readonly timeControlLabel: string;
  readonly seats: readonly MultiSeatInfo[];
  /** When `seats` arrived, for the countdown of a player who is away. */
  readonly seatsAt: number;
  readonly seq: number;
  /** THE AUTHORITY. */
  readonly state: MultiSeatState;
  /** The server's clocks, anchored at the instant they arrived. Cosmetic: the server decides who is out of time. */
  readonly clock: MultiSeatClock;
  readonly log: readonly LogEntry[];
  readonly lastMove: Move | null;
  readonly departure: MultiDeparture | null;
  readonly pending: MultiPendingMove | null;
  readonly moveCounter: number;
  /** Why the last move was refused; null again at the next move or snapshot. */
  readonly moveError: string | null;
  /** The whole room has been asked for and has not come yet: the player may not move. */
  readonly resyncing: boolean;
  readonly gameOver: MultiGameOverPayload | null;
}

// --- Reading what the server sent ---------------------------------------------------------------------------------------------------------------------------

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isMs = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isSeat = (value: unknown, seats: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < seats;

function readPosition(text: unknown, variant: MultiVariant): MultiSeatState | null {
  const state = typeof text === 'string' ? parsePosition(text) : null;
  return state && state.seats === MULTI_SEATS[variant] ? state : null;
}

const isSeats = (value: unknown, seats: number): value is MultiSeatInfo[] =>
  Array.isArray(value) &&
  value.length === seats &&
  value.every((one, seat) => isObject(one) && one.seat === seat && (one.kind === 'human' || one.kind === 'bot') && typeof one.name === 'string' && typeof one.connected === 'boolean');

const isClocks = (value: unknown, seats: number): value is number[] => Array.isArray(value) && value.length === seats && value.every(isMs);
const isTimeControl = (value: unknown): value is MultiTimeControl => isObject(value) && isMs(value.initialSeconds) && isMs(value.incrementSeconds);
const isLogEntry = (value: unknown, seats: number): value is MultiLogEntry => isObject(value) && isSeat(value.seat, seats) && typeof value.text === 'string';

const REASONS: Readonly<Record<MultiReason, true>> = {
  lastStanding: true,
  repetition: true,
  fiftyRounds: true,
  kingsOnly: true,
  stalemate: true,
  allStalemated: true,
  onlyBots: true,
  abandoned: true,
};

const clockOf = (timeControl: MultiTimeControl, ms: readonly number[], now: number): MultiSeatClock => ({
  enabled: timeControl.initialSeconds > 0,
  incrementMs: timeControl.incrementSeconds * 1000,
  ms,
  since: now,
});

// --- The move list -------------------------------------------------------------------------------------------------------------------------------------------

/** `applied` changed something, and nobody went out whom the server does not have out, in its order. */
const agrees = (applied: Applied, out: readonly Elimination[]): boolean =>
  applied.events.length > 0 && applied.state.out.every((gone, i) => out[i]?.seat === gone.seat && out[i].reason === gone.reason);

/** The next elimination that is not the engine's own doing (a mate), played on the engine; null when there is none. */
function nextDeparture(state: MultiSeatState, out: readonly Elimination[]): Applied | null {
  const gone = out[state.out.length];
  if (!gone || gone.reason === 'checkmate') return null;
  const applied = removeSeat(state, gone.seat, gone.reason);
  return agrees(applied, out) ? applied : null;
}

const plainEntry = ({ seat, text }: MultiLogEntry): LogEntry => ({ kind: 'move', seat, text, captured: null });

/** What one `multi_state` adds to the list: the engine's own account of the step, or the bare text when the engine cannot follow it. */
function stepLog(before: MultiSeatState, played: MultiLogEntry | null, after: MultiSeatState): { entries: LogEntry[]; move: Move | null } {
  const move = played && played.seat === before.turn ? findMove(before, played.text) : null;
  const applied = move ? playMove(before, move) : played ? null : nextDeparture(before, after.out);
  if (applied && agrees(applied, after.out)) return { entries: entriesOf(before, applied), move };
  const gone = after.out.slice(before.out.length).map((one): LogEntry => ({ kind: 'eliminated', ...one }));
  return { entries: [...(played ? [plainEntry(played)] : []), ...gone], move };
}

/** The whole list of a room, from its moves and who is out by now. When the engine cannot follow it (see the header), the bare texts. */
export function rebuildLog(played: readonly MultiLogEntry[], now: MultiSeatState): { log: LogEntry[]; lastMove: Move | null } {
  const bare = { log: [...played.map(plainEntry), ...now.out.map((one): LogEntry => ({ kind: 'eliminated', ...one }))], lastMove: null };
  let state = startGame(now.seats);
  let lastMove: Move | null = null;
  const log: LogEntry[] = [];
  const take = (applied: Applied | null): boolean => {
    if (!applied) return false;
    log.push(...entriesOf(state, applied));
    state = applied.state;
    return true;
  };
  for (const { seat, text } of played) {
    for (;;) {
      const move = state.turn === seat ? findMove(state, text) : null;
      const applied = move && playMove(state, move);
      if (applied && agrees(applied, now.out)) {
        take(applied);
        lastMove = move;
        break;
      }
      if (!take(nextDeparture(state, now.out))) return bare; // somebody left before this move, or it is not a game the engine knows
    }
  }
  while (state.out.length < now.out.length) if (!take(nextDeparture(state, now.out))) return bare;
  return state.cells.join() === now.cells.join() ? { log, lastMove } : bare;
}

// --- Building a view ----------------------------------------------------------------------------------------------------------------------------------------

/** The parts a whole-room answer gives, checked; null when it cannot be read or is not this family's game. */
function readRoom(room: MultiRoomState, now: number): Pick<MultiOnlineView, 'variant' | 'seats' | 'seatsAt' | 'seq' | 'state' | 'clock' | 'log' | 'lastMove'> | null {
  const variant = validateMultiVariant(room.variant);
  if (!variant.ok) return null;
  const state = readPosition(room.position, variant.value);
  const count = MULTI_SEATS[variant.value];
  if (!state || !isClocks(room.clocksMs, count) || !isSeats(room.seats, count) || !isTimeControl(room.timeControl) || !Number.isInteger(room.seq) || room.seq < 0) return null;
  const played = Array.isArray(room.log) ? room.log.filter((entry) => isLogEntry(entry, count)) : [];
  return { variant: variant.value, seats: room.seats, seatsAt: now, seq: room.seq, state, clock: clockOf(room.timeControl, room.clocksMs, now), ...rebuildLog(played, state) };
}

/** `mySeat` null = a spectator. */
export function viewFromRoom(room: MultiRoomState, mySeat: number | null, now: number): MultiOnlineView | null {
  const parts = readRoom(room, now);
  if (!parts || typeof room.roomId !== 'string' || (mySeat !== null && !isSeat(mySeat, parts.state.seats))) return null;
  return {
    ...parts,
    roomId: room.roomId,
    mySeat,
    timeControl: room.timeControl,
    timeControlLabel: String(room.timeControlLabel ?? ''),
    departure: null,
    pending: null,
    moveCounter: 0,
    moveError: null,
    resyncing: false,
    gameOver: null,
  };
}

export const viewFromMatch = (match: MultiMatchFoundPayload, now: number): MultiOnlineView | null => viewFromRoom(match, match.seat, now);

// --- Adopting what the server says --------------------------------------------------------------------------------------------------------------------------

export type MultiStateOutcome = 'applied' | 'old' | 'gap' | 'wrongRoom' | 'finished' | 'invalid';

/** One `multi_state`. `resync`: the caller must ask for the whole room now (a gap or an unreadable snapshot, and nothing asked already). Unchanged = the same view by reference. */
export function applyMultiState(view: MultiOnlineView, payload: MultiStatePayload, now: number): { view: MultiOnlineView; outcome: MultiStateOutcome; resync: boolean } {
  if (payload.roomId !== view.roomId) return { view, outcome: 'wrongRoom', resync: false };
  if (view.gameOver) return { view, outcome: 'finished', resync: false };
  const ask = (outcome: MultiStateOutcome) => {
    const begun = beginResync(view);
    return { view: begun.view, outcome, resync: begun.send };
  };
  if (!Number.isInteger(payload.seq)) return ask('invalid');
  if (payload.seq <= view.seq) return { view, outcome: 'old', resync: false };
  if (payload.seq > view.seq + 1) return ask('gap');
  const state = readPosition(payload.position, view.variant);
  if (!state || !isClocks(payload.clocksMs, state.seats)) return ask('invalid');
  const played = isLogEntry(payload.move, state.seats) ? payload.move : null;
  const { entries, move } = stepLog(view.state, played, state);
  const left = !played && state.out.length > view.state.out.length ? state.out[view.state.out.length].seat : null;
  const how = payload.actor;
  return {
    outcome: 'applied',
    resync: false,
    view: {
      ...view,
      seq: payload.seq,
      state,
      clock: clockOf(view.timeControl, payload.clocksMs, now),
      log: [...view.log, ...entries],
      lastMove: played ? move : view.lastMove,
      departure: left !== null && (how === 'clock' || how === 'resign' || how === 'abandon') ? { seat: left, how } : null,
      pending: null,
      moveError: null,
    },
  };
}

/** A whole-room answer. An older one changes nothing but ends the wait; `pending` survives an answer of the same `seq` (its own ack decides it). */
export function adoptSnapshot(view: MultiOnlineView, room: MultiRoomState, now: number): { view: MultiOnlineView; outcome: 'adopted' | 'old' | 'finished' | 'invalid' } {
  if (view.gameOver) return { view, outcome: 'finished' };
  const parts = isObject(room) && room.roomId === view.roomId ? readRoom(room, now) : null;
  if (!parts || parts.variant !== view.variant) return { view, outcome: 'invalid' };
  if (parts.seq < view.seq) return { view: failResync(view), outcome: 'old' };
  // The same position again: the list on screen was written as it happened, so it is the better one.
  const same = parts.seq === view.seq ? { log: view.log, lastMove: view.lastMove } : { pending: null, moveError: null, departure: null };
  return { outcome: 'adopted', view: { ...view, ...parts, ...same, resyncing: false } };
}

export function applySeatUpdate(view: MultiOnlineView, payload: MultiSeatUpdatePayload, now: number): MultiOnlineView {
  if (payload.roomId !== view.roomId || !isSeats(payload.seats, view.state.seats)) return view;
  return { ...view, seats: payload.seats, seatsAt: now };
}

/**
 * The end, live or as the answer to a late rejoin. The first one wins. Its position is adopted with the result on it, so the board, the cards and the table read one state. When that position is not
 * the one on screen (the game ended while the player was away) nobody knows the last clocks and moves: no clock is shown, and the list keeps what it has.
 */
export function applyGameOver(view: MultiOnlineView, payload: MultiGameOverPayload, now: number): MultiOnlineView {
  if (!isObject(payload) || payload.roomId !== view.roomId || view.gameOver) return view;
  const final = readPosition(payload.position, view.variant);
  if (!final || REASONS[payload.reason] !== true || !Array.isArray(payload.winners) || !Array.isArray(payload.places)) return view;
  const { winners, places } = payload;
  const ended = { ...view, gameOver: payload, pending: null, resyncing: false, moveError: null };
  const known = serializePosition(final) === serializePosition(view.state);
  const clock = known ? settleClock(view.clock, view.state, now) : view.clock;
  if (payload.reason === 'abandoned') return { ...ended, state: final, clock: { ...clock, enabled: false } };
  // The table reads how every seat that did not win went out: a payload that does not say it is not a result.
  const complete = places.length === final.seats && places.every((place, seat) => isSeat(place - 1, final.seats) && winners.includes(seat) === isActive(final, seat));
  if (!complete || winners.length === 0) return view;
  const reason: ResultReason = payload.reason;
  return { ...ended, state: { ...final, result: { reason, winners, places } }, clock: known ? clock : { ...clock, enabled: false } };
}

// --- One question to the server at a time -------------------------------------------------------------------------------------------------------------------

/** `send` is true only for the caller that must really ask. */
export function beginResync(view: MultiOnlineView): { view: MultiOnlineView; send: boolean } {
  if (view.resyncing || view.gameOver) return { view, send: false };
  return { view: { ...view, resyncing: true }, send: true };
}

export const failResync = (view: MultiOnlineView): MultiOnlineView => (view.resyncing ? { ...view, resyncing: false } : view);

// --- The player's own move ----------------------------------------------------------------------------------------------------------------------------------

/** The player's seat is still in a game that goes on. */
export const isLiveSeat = (view: MultiOnlineView): boolean => view.mySeat !== null && !view.gameOver && !view.state.result && isActive(view.state, view.mySeat);

export const canMove = (view: MultiOnlineView, connected: boolean): boolean => connected && !view.resyncing && !view.pending && isLiveSeat(view) && view.state.turn === view.mySeat;

/** Shows `move` at once. `id` null = the player may not move now, nothing changed and nothing may be sent. */
export function beginMove(view: MultiOnlineView, move: Move): { view: MultiOnlineView; id: number | null } {
  if (!canMove(view, true)) return { view, id: null };
  const cells = view.state.cells.slice();
  moveOnBoard(cells, move);
  const id = view.moveCounter + 1;
  return { id, view: { ...view, moveCounter: id, moveError: null, pending: { id, move, state: { ...view.state, cells, ep: -1 } } } };
}

/** The server refused the move, or never answered. Only the move that is still pending is taken back. */
export function moveRejected(view: MultiOnlineView, id: number, error: string): { view: MultiOnlineView; rolledBack: boolean } {
  const rolledBack = view.pending?.id === id;
  return { rolledBack, view: { ...view, moveError: error, pending: rolledBack ? null : view.pending } };
}

export const wireMove = (view: MultiOnlineView, move: Move): { roomId: string; move: string } => ({ roomId: view.roomId, move: moveText(move) });

export const displayState = (view: MultiOnlineView): MultiSeatState => view.pending?.state ?? view.state;
export const displayLastMove = (view: MultiOnlineView): Move | null => view.pending?.move ?? view.lastMove;
