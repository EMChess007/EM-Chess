import { useEffect, useRef, useState } from 'react';
import { createNowStore, type NowSource } from '../components/NowClock';
import type { MultiSeatState } from './multiSeat';
import { remainingMs, type MultiSeatClock } from './multiSeatClock';
import { CLOCK_DISPLAY_TICK_MS, CLOCK_TENTHS_BELOW_MS, CLOCK_TENTHS_TICK_LOCAL_MS } from './time';

/**
 * The timer of a local multi-seat game (command #89). It publishes the instant the clocks are drawn at (once a second above 10 s, every 200 ms under it) without re-rendering the screen, and
 * calls `onFlag` when the seat to move has no time left: the last wait is exactly the time that is left. Nothing is scheduled without a clock or after the game.
 */
export function useMultiSeatClock(clock: MultiSeatClock, state: MultiSeatState, onFlag: () => void): NowSource {
  const [now] = useState(() => createNowStore(Date.now()));
  const flagRef = useRef(onFlag);
  flagRef.current = onFlag;

  useEffect(() => {
    now.set(Date.now());
    if (!clock.enabled || state.result) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const instant = Date.now();
      now.set(instant);
      const left = remainingMs(clock, state, state.turn, instant);
      if (left <= 0) {
        flagRef.current();
        return;
      }
      const tick = left < CLOCK_TENTHS_BELOW_MS ? CLOCK_TENTHS_TICK_LOCAL_MS : CLOCK_DISPLAY_TICK_MS - (instant % CLOCK_DISPLAY_TICK_MS);
      timer = setTimeout(schedule, Math.min(tick, Math.ceil(left)));
    };
    schedule();
    return () => clearTimeout(timer);
  }, [clock, state, now]);

  return now;
}
