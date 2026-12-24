/**
 * The clocks of a local multi-seat game (command #89, MULTISEAT_SPEC.md section 14): one per seat, only the seat to move runs. PURE: every function is told the instant (`now`, epoch ms).
 *
 * Unlike the 4 Player local clock (fourPlayer/clock.ts, whose numbers change on every tick) this one is an ANCHOR: the time each seat had left at the instant `since`. The time left NOW is
 * computed (`remainingMs`), so a tick changes no state and re-renders no board; only the clock texts subscribe to the instant (components/NowClock.tsx).
 *
 * "No time limit" and the Daily controls run no clock on one device (`hasLiveClock`), as in every local game of the app.
 */
import type { TimeControl } from '../types/timeControl';
import type { MultiSeatState, SeatCount } from './multiSeat';
import { hasLiveClock } from './useChessClock';

export interface MultiSeatClock {
  /** False: nothing runs and nobody can lose on time. */
  readonly enabled: boolean;
  /** Added to a seat's time after each move IT makes. */
  readonly incrementMs: number;
  /** The time each seat had at `since`. */
  readonly ms: readonly number[];
  /** The instant from which the seat to move is being charged. */
  readonly since: number;
}

type Running = Pick<MultiSeatState, 'turn' | 'result'>;

export function startClock(seats: SeatCount, timeControl: TimeControl, now: number): MultiSeatClock {
  return {
    enabled: hasLiveClock(timeControl.category),
    incrementMs: timeControl.incrementSeconds * 1000,
    ms: new Array<number>(seats).fill(timeControl.initialSeconds * 1000),
    since: now,
  };
}

export const isRunning = (clock: MultiSeatClock, state: Running, seat: number): boolean => clock.enabled && !state.result && state.turn === seat;

/** The time this seat has left at `now`, never below 0. (A phone's clock that was set back takes nothing off.) */
export function remainingMs(clock: MultiSeatClock, state: Running, seat: number, now: number): number {
  return isRunning(clock, state, seat) ? Math.max(0, clock.ms[seat] - Math.max(0, now - clock.since)) : clock.ms[seat];
}

/** The same clocks, anchored at `now`: the seat to move has paid for the time it used. */
export const settleClock = (clock: MultiSeatClock, state: Running, now: number): MultiSeatClock => ({
  ...clock,
  ms: clock.ms.map((_, seat) => remainingMs(clock, state, seat, now)),
  since: now,
});

/** The clocks after the seat to move in `state` has played: it has paid for its time and got its increment. */
export function clockAfterMove(clock: MultiSeatClock, state: Running, now: number): MultiSeatClock {
  const settled = settleClock(clock, state, now);
  return settled.enabled ? { ...settled, ms: settled.ms.map((ms, seat) => (seat === state.turn ? ms + settled.incrementMs : ms)) } : settled;
}

/** Whether the seat to move has no time left. */
export const hasFlagged = (clock: MultiSeatClock, state: Running, now: number): boolean => isRunning(clock, state, state.turn) && remainingMs(clock, state, state.turn, now) <= 0;
