import { remainingAt, type SeatClock } from '../logic/bughouse/clock';
import { BUGHOUSE_SEATS, seatPlace, type BoardId } from '../logic/bughouse/types';
import { e2eReport, isE2eBuild } from './e2eBeacon';

/**
 * END-TO-END BUILD ONLY (command #69, TODO.md "Flake close-out (command #66)", item 1, UNPROVEN): evidence for the Bughouse screen's "could not get idle state".
 * `uiautomator dump` waits for ~1 s with no accessibility event; the Bughouse screen draws a running clock text on EACH board (and a tenth of a second under 10 s), so the window may never
 * be quiet for 1 s. To prove or refute that, the driver must know, at the moment a dump fails, which boards' clocks were running and how much time each seat had: this module reports exactly
 * that on the beacon channel `bughouse-clocks`, and scripts/android/lib/idleStateEvidence.mjs prints it next to the error.
 *
 * Gate: the existing one. `bughouseClockReporter()` is null unless `isE2eBuild()` (EXPO_PUBLIC_E2E=1 in a development / e2e build), and src/dev/registerE2e.ts registers it only inside that same
 * gate; the screen reaches it through `getE2eBughouseClocks()` (devOverlayRegistry.ts), which is null in every other build, so nothing changes there (no subscription, no report).
 * Throttled: a report when the set of running clocks or the result changes, else at most once per BUGHOUSE_CLOCKS_EVERY_MS of match time (the clock store ticks every 200-250 ms).
 */
export const BUGHOUSE_CLOCKS_CHANNEL = 'bughouse-clocks';
export const BUGHOUSE_CLOCKS_EVERY_MS = 1000;

export interface BughouseClockSource {
  readonly clocks: readonly SeatClock[];
  readonly result: unknown;
}

export interface BughouseClockState {
  /** The boards with a running clock, in board order ("A", "B"). */
  running: BoardId[];
  /** The seats whose clock is running. */
  runningSeats: number[];
  /** Milliseconds left per seat (index = seat), at `matchNowMs`. */
  msLeft: number[];
  /** The match's own clock when this was read (ms). */
  matchNowMs: number;
  over: boolean;
  /**
   * How the match ended (command #71c), null while it runs: the driver must never act on a finished game (PR #56: a Resign tap 70 s after a bot had flagged), and it names who flagged from
   * this. `loserSeat` is null for a result without one (a voided match).
   */
  result: { reason: string; loserSeat: number | null } | null;
}

/** The result's reason and loser seat, whatever shape the result has (a voided match has a reason and no seat). */
function resultSummary(result: unknown): BughouseClockState['result'] {
  if (result === null || typeof result !== 'object') return null;
  const r = result as { reason?: unknown; loserSeat?: unknown };
  return { reason: typeof r.reason === 'string' ? r.reason : 'unknown', loserSeat: typeof r.loserSeat === 'number' ? r.loserSeat : null };
}

export function bughouseClockState(match: BughouseClockSource, nowMs: number): BughouseClockState {
  const runningSeats = BUGHOUSE_SEATS.filter((seat) => match.clocks[seat] !== undefined && match.clocks[seat].runningSince !== null);
  const boards = new Set(runningSeats.map((seat) => seatPlace(seat).board));
  return {
    running: (['A', 'B'] as BoardId[]).filter((b) => boards.has(b)),
    runningSeats: [...runningSeats],
    msLeft: BUGHOUSE_SEATS.map((seat) => (match.clocks[seat] ? remainingAt(match.clocks[seat], nowMs) : -1)),
    matchNowMs: nowMs,
    over: match.result !== null,
    result: resultSummary(match.result),
  };
}

export type BughouseClockReporter = (match: BughouseClockSource, nowMs: number) => void;

/** The reporter, or null when the e2e gate is off. `report` is the beacon (tests pass their own). */
export function bughouseClockReporter(gate: boolean = isE2eBuild(), report: (channel: string, state: Record<string, unknown>) => void = e2eReport): BughouseClockReporter | null {
  if (!gate) return null;
  let lastKey: string | null = null;
  let lastAt = -Infinity;
  return (match, nowMs) => {
    const state = bughouseClockState(match, nowMs);
    const key = `${state.runningSeats.join(',')}|${state.over}`;
    if (key === lastKey && nowMs - lastAt < BUGHOUSE_CLOCKS_EVERY_MS && nowMs >= lastAt) return;
    lastKey = key;
    lastAt = nowMs;
    report(BUGHOUSE_CLOCKS_CHANNEL, { ...state });
  };
}
