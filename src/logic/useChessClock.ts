import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClockStore, type ClockStore } from './clockStore';
import { runClockTicker } from './clockTicker';
import { CLOCK_TENTHS_TICK_LOCAL_MS } from './time';
import type { PieceColor } from '../types/chess';
import type { TimeControl } from '../types/timeControl';

export function hasLiveClock(category: TimeControl['category']): boolean {
  return category === 'bullet' || category === 'blitz' || category === 'rapid';
}

export interface ChessClock {
  /** The CURRENT remaining seconds, read when accessed (a callback / effect sees the live value). The screen does NOT re-render on a tick (command #72): what DRAWS a time subscribes
   * to `store` (`ClockText`), so never read these two in a render to draw a clock. */
  readonly whiteSeconds: number;
  readonly blackSeconds: number;
  /** Where the seconds live; hand it to `ClockText`. Stable for the life of the screen. */
  store: ClockStore;
  timeoutWinner: PieceColor | null;
  hasClock: boolean;
  applyIncrement: (color: PieceColor) => void;
  /** Precisely subtracts `ms` from `color`'s clock — for callers (like a bot) that know exactly
   * how long a "turn" actually took in real time, instead of relying on the once-a-second tick
   * (which can under-count anything faster than 1s, e.g. a quick bullet-speed bot move). */
  consumeTime: (color: PieceColor, ms: number) => void;
  reset: () => void;
}

export interface UseChessClockOptions {
  /** Whether the once-a-second wall-clock tick should run for the side to move. Defaults to
   * true. Set to false while a caller is driving that side's clock itself via `consumeTime`
   * (e.g. a bot move), so the two mechanisms don't both deduct time for the same turn. */
  autoTick?: boolean;
}

/**
 * Drives a two-player chess clock for a given time control: ticks down the side to move,
 * detects flag-fall, and applies increments after a move. Shared by LocalGameScreen and
 * BotGameScreen so both stay in sync on clock behavior.
 *
 * The remaining seconds live in a store (components/ClockText.tsx), NOT in React state: a tick used to re-render the whole screen once a second (command #72). The screen re-renders
 * only when the flag falls (`timeoutWinner`), exactly once.
 */
export function useChessClock(
  timeControl: TimeControl,
  turn: PieceColor,
  isGameOverElsewhere: boolean,
  options: UseChessClockOptions = {}
): ChessClock {
  const { autoTick = true } = options;
  const hasClock = hasLiveClock(timeControl.category);
  const [store] = useState(() => createClockStore(timeControl.initialSeconds, timeControl.initialSeconds));
  const [timeoutWinner, setTimeoutWinner] = useState<PieceColor | null>(null);
  // The flag that has already fallen, readable between a mutation and the render it causes (a tick and a consumeTime in the same turn must not announce it twice).
  const flagRef = useRef<PieceColor | null>(null);

  const isOver = isGameOverElsewhere || timeoutWinner !== null;

  // Whose clock ran out: White's first, as before.
  const settle = useCallback(() => {
    if (!hasClock || flagRef.current) return;
    if (store.getSeconds('w') <= 0) flagRef.current = 'b';
    else if (store.getSeconds('b') <= 0) flagRef.current = 'w';
    else return;
    setTimeoutWinner(flagRef.current);
  }, [hasClock, store]);

  useEffect(() => {
    if (!hasClock || isOver || !autoTick) return;
    // once a second from 10 s up, every CLOCK_TENTHS_TICK_LOCAL_MS under it (command #73, clockTicker.ts); a fallen flag stops the deduction
    return runClockTicker(store, turn, CLOCK_TENTHS_TICK_LOCAL_MS, settle, () => flagRef.current !== null);
  }, [turn, hasClock, isOver, autoTick, store, settle]);

  // A clock that starts (or is reset) at 0 is already out.
  useEffect(() => {
    settle();
  }, [settle, timeoutWinner]);

  // All three wrapped in useCallback — callers (e.g. LocalGameScreen/BotGameScreen's handleMove)
  // memoize their own handlers off these, and a fresh function reference every render (which a
  // plain arrow function here would produce even though hasClock/timeControl never actually
  // change mid-game) would defeat that: it'd force those handlers — and in turn a memoized
  // ChessBoard depending on them — to re-identify as "changed" on every clock tick.
  const applyIncrement = useCallback(
    (color: PieceColor) => {
      if (!hasClock) return;
      store.setSeconds(color, store.getSeconds(color) + timeControl.incrementSeconds);
    },
    [hasClock, store, timeControl.incrementSeconds]
  );

  const consumeTime = useCallback(
    (color: PieceColor, ms: number) => {
      if (!hasClock) return;
      store.setSeconds(color, Math.max(0, store.getSeconds(color) - ms / 1000));
      settle();
    },
    [hasClock, store, settle]
  );

  const reset = useCallback(() => {
    store.setSeconds('w', timeControl.initialSeconds);
    store.setSeconds('b', timeControl.initialSeconds);
    flagRef.current = null;
    setTimeoutWinner(null);
  }, [store, timeControl.initialSeconds]);

  return useMemo(
    () => ({
      get whiteSeconds() {
        return store.getSeconds('w');
      },
      get blackSeconds() {
        return store.getSeconds('b');
      },
      store,
      timeoutWinner,
      hasClock,
      applyIncrement,
      consumeTime,
      reset,
    }),
    [store, timeoutWinner, hasClock, applyIncrement, consumeTime, reset]
  );
}
