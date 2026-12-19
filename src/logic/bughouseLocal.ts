/**
 * Bughouse W3a: the state of a LOCAL game (this device plays every seat: humans at the screen, bots on the W2 bot). A thin layer over the engine: every input and every timer goes through
 * the engine's `settle(match, input | null, nowMs)` with ONE integer clock (the Local clock uses the W1 settle rules: due flags first, no draws, the tie-break of clock.ts), so the Local
 * game cannot disagree with an Online one. What this adds is only what a screen needs and the engine does not keep: the last move of each board and the piece that was just banked into a
 * partner's pocket (for the highlight). Pure: the caller passes the instant; nothing here reads a clock.
 */
import type { ReservePieceType } from './crazyhouse';
import { chooseBughouseAction, createMatch, remainingAt, runningClocks, settle, type BughouseAction, type BughouseEvent, type BughouseMatch, type BughouseTimeControl, type SettleOutcome } from './bughouse';
import { BOARD_IDS, seatAt, type BoardId, type BughouseSeat } from './bughouse/types';
import type { SeatConfig } from './fourPlayer/setup';

export interface LastMove {
  from: string;
  to: string;
}

/** A capture that put a piece in `seat`'s pocket at commit `seq` (the capturer's partner, on the other board). */
export interface BankFlash {
  seat: BughouseSeat;
  piece: ReservePieceType;
  seq: number;
}

export interface LocalGameState {
  readonly match: BughouseMatch;
  readonly lastMove: Readonly<Record<BoardId, LastMove | null>>;
  readonly bank: BankFlash | null;
}

export function startLocalGame(timeControl: BughouseTimeControl, startMs: number, roomNumber: number): LocalGameState {
  return { match: createMatch({ timeControl, roomNumber, startMs }), lastMove: { A: null, B: null }, bank: null };
}

/** What a commit's events change in the screen-only state (the Online view uses the same function on the events of a `bug_state`). */
export function afterEvents(state: LocalGameState, match: BughouseMatch, events: readonly BughouseEvent[]): LocalGameState {
  let lastMove = state.lastMove;
  let bank = state.bank;
  for (const event of events) {
    if (event.kind === 'move') lastMove = { ...lastMove, [event.board]: { from: event.from, to: event.to } };
    else if (event.kind === 'drop') lastMove = { ...lastMove, [event.board]: { from: event.square, to: event.square } };
    else if (event.kind === 'bank') bank = { seat: event.seat, piece: event.piece, seq: event.seq };
  }
  return { match, lastMove, bank };
}

export interface LocalStep {
  state: LocalGameState;
  outcome: SettleOutcome;
}

/**
 * One step: an action by `seat` (or a timer, `action` null) at the instant `nowMs`. The instant is raised to the match's own latest one (a clock that reads a hair behind cannot wedge
 * the game). A refusal returns the very same state.
 */
export function localStep(state: LocalGameState, input: { seat: BughouseSeat; action: BughouseAction } | null, nowMs: number): LocalStep {
  const at = Math.max(nowMs, state.match.nowMs);
  const outcome = settle(state.match, input, at);
  if (outcome.kind === 'applied' || outcome.kind === 'flag') return { state: afterEvents(state, outcome.match, outcome.events), outcome };
  return { state, outcome };
}

/** The clock timers a screen needs: for each board with a running clock, the instant its flag falls (the smallest). Empty once the match is over. */
export function nextDeadline(match: BughouseMatch): number | null {
  const running = runningClocks(match);
  return running.length === 0 ? null : Math.min(...running.map((c) => c.deadline));
}

// --- Bots -------------------------------------------------------------------------------------------------------------------------------------

/**
 * The think delay of a Local bot - the SERVER's function and numbers (backend src/game/bughouseConfig.ts `bugBotThinkMs`, command #71e; its test-bughouse-rooms.mjs proves the two agree),
 * so Local and Online bots move at the same human-like pace:
 *   base   = initial / 60 + increment / 2, kept inside 1 s .. 8 s ("No time limit": 5 s)
 *   spread = base x 0.8 .. 1.2, seeded by `salt` (the match's sequence number x 4 + the seat), then never under 1 s
 *   clock  = at most (own remaining - 1 s) / 30 + increment / 2, and always at least 1 s short of the bot's own flag (a low clock speeds the bot up; pacing never makes it flag).
 */
export const BOT_THINK_MIN_MS = 1000;
export const BOT_THINK_MAX_MS = 8000;
export const BOT_THINK_UNLIMITED_MS = 5000;
const BOT_THINK_INITIAL_DIVISOR = 60;
const BOT_THINK_SPREAD = 0.2;
const BOT_THINK_MOVES_TO_GO = 30;
export const BOT_THINK_SAFETY_MS = 1000;

/** A number in [0, 1) from a whole number (mulberry32's finaliser): the seeded spread of one bot move. */
function paceUnit(salt: number): number {
  let t = (salt + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function bughouseBotThinkMs(timeControl: BughouseTimeControl, remainingMs: number, salt: number): number {
  const { initialMs, incrementMs } = timeControl;
  const base = initialMs === 0 ? BOT_THINK_UNLIMITED_MS : Math.min(BOT_THINK_MAX_MS, Math.max(BOT_THINK_MIN_MS, initialMs / BOT_THINK_INITIAL_DIVISOR + incrementMs / 2));
  const paced = Math.max(BOT_THINK_MIN_MS, base * (1 - BOT_THINK_SPREAD + 2 * BOT_THINK_SPREAD * paceUnit(salt)));
  if (initialMs === 0) return Math.round(paced); // no clock runs: nothing can flag
  const spare = remainingMs - BOT_THINK_SAFETY_MS;
  const budget = spare / BOT_THINK_MOVES_TO_GO + incrementMs / 2;
  return Math.max(0, Math.floor(Math.min(paced, budget, spare)));
}

/** The pause of the bot of `seat` whose turn starts in `match` at `nowMs`: its own clock then, and the commit's sequence number as the seed. */
export function bughouseBotPauseMs(match: BughouseMatch, seat: BughouseSeat, nowMs: number): number {
  return bughouseBotThinkMs(match.timeControl, remainingAt(match.clocks[seat], Math.max(nowMs, match.nowMs)), match.seq * 4 + seat);
}

/** The bot seats that are on move now (at most one per board), in board order. */
export function dueBotSeats(config: SeatConfig, match: BughouseMatch): BughouseSeat[] {
  if (match.result !== null) return [];
  const due: BughouseSeat[] = [];
  for (const board of BOARD_IDS) {
    const verdict = match.verdicts[board];
    if (verdict.status === 'stuck') continue;
    const seat = seatAt(board, verdict.turn);
    if (config[seat].kind === 'bot') due.push(seat);
  }
  return due;
}

/** The bot's turn for `seat`: the W2 bot at the seat's ELO, `rng` injected. Null when the seat has nothing to do. */
export function localBotAction(config: SeatConfig, match: BughouseMatch, seat: BughouseSeat, rng: () => number): BughouseAction | null {
  const controller = config[seat];
  if (controller.kind !== 'bot') return null;
  return chooseBughouseAction(match, seat, controller.elo, rng);
}
