import type { PieceColor } from '../types/chess';
import type { ClockStore } from './clockStore';
import { CLOCK_DISPLAY_TICK_MS, CLOCK_TENTHS_BELOW_MS } from './time';

const MIN_TICK_MS = 50;

/**
 * THE 2-PLAYER CLOCK'S TICK (command #73, tenths under 10 s on every clock). One shared timer for every screen that counts a side's clock down in a `ClockStore` (Local, Bot, Engine vs Engine and
 * Online used to run their own `setInterval(..., 1000)` that took exactly one second off):
 *  - from 10 s up it fires once a second and takes one second off, as before (#72: the text changes once a second, no extra store writes, the screen commits 0 times);
 *  - under 10 s it fires every `tenthsTickMs` (CLOCK_TENTHS_TICK_LOCAL_MS / _ONLINE_MS, the Bughouse rates) and takes the REAL time that passed off (at most one second per tick, as the old tick),
 *    so the tenths follow the wall clock even when a timer fires late. It is still only the store that changes: `ClockText` re-renders when its TEXT changes, the screen never.
 * The next delay is read from the store each time, so a server value that arrives between two ticks (a resync, an increment) is followed within one tick. The returned function stops it.
 */
export function runClockTicker(store: ClockStore, color: PieceColor, tenthsTickMs: number, afterTick?: () => void, halted?: () => boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = Date.now();
  const schedule = () => {
    const remainingMs = store.getSeconds(color) * 1000;
    // up to and including 10 s the clock is in its tenths phase; above it, a whole second at a time but never past the 10 s mark (a clock at 10.4 s ticks to 10.0, then into tenths)
    const tenths = remainingMs <= CLOCK_TENTHS_BELOW_MS;
    // a clock at 0 has nothing left to show: it only waits (a resync from the server may start it again)
    const delay = remainingMs <= 0 ? CLOCK_DISPLAY_TICK_MS : tenths ? tenthsTickMs : Math.max(MIN_TICK_MS, Math.min(CLOCK_DISPLAY_TICK_MS, remainingMs - CLOCK_TENTHS_BELOW_MS));
    timer = setTimeout(() => {
      const now = Date.now();
      const took = tenths ? Math.min(1, Math.max(0, (now - last) / 1000)) : delay / 1000;
      last = now;
      if (!halted?.()) {
        // kept on whole milliseconds: ten 0.2 s ticks off 2 s must leave exactly 0 (2 - 10 * 0.2 is 2.2e-16 in floats), or the flag would never fall
        store.setSeconds(color, Math.max(0, Math.round((store.getSeconds(color) - took) * 1000) / 1000));
        afterTick?.();
      }
      schedule();
    }, delay);
  };
  schedule();
  return () => {
    if (timer !== undefined) clearTimeout(timer);
  };
}
