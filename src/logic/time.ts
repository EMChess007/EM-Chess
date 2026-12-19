/** True for "No time limit" — an online game with no clock, shown without one (the server keeps a constant
 * sentinel for the remaining time, which must never be formatted). */
export function isUnlimitedClock(initialSeconds: number): boolean {
  return initialSeconds <= 0;
}

// --- THE ONE CLOCK FORMATTER (command #73) ----------------------------------------------------------------------------------------------------
// Every clock the app draws - Local, Bot, Engine vs Engine, Online, Spectator, 4 Player / 4P Giveaway / Chaturaji, Crazy Bughouse - formats its time through `formatClock` below (the Bughouse
// rule of #71c / #71d, moved here). A new variant uses it too (CHECKLIST.md, "new game variant"); `clockFormatScan.test.ts` fails when a clock display formats time another way.

/** Below this many milliseconds a clock shows tenths ("0:07.4"); from here up it shows whole seconds. */
export const CLOCK_TENTHS_BELOW_MS = 10_000;

/** The shared display tick (command #71d): at >= 10 s every running clock changes its text on the same whole second of the clock instant. */
export const CLOCK_DISPLAY_TICK_MS = 1000;

/** How often a clock under 10 s is redrawn (and its tenths read): the Bughouse rates, 200 ms on a local screen and 250 ms on an online one. */
export const CLOCK_TENTHS_TICK_LOCAL_MS = 200;
export const CLOCK_TENTHS_TICK_ONLINE_MS = 250;

/** "3:00", "0:42", "1:02:05", tenths under ten seconds ("0:07.4"), "1d 2h" from a day up (a Daily clock). Never negative; fractions of a tenth are cut, never rounded up. */
export function formatClock(ms: number): string {
  // + 1e-6: a clock kept in float seconds (9.9 s = 9900.000000000002 or 9899.999999999998 ms) must not lose a tenth to float noise
  const clamped = Math.max(0, Math.floor(ms + 1e-6));
  const totalSeconds = Math.floor(clamped / 1000);
  if (totalSeconds >= 86400) return `${Math.floor(totalSeconds / 86400)}d ${Math.floor((totalSeconds % 86400) / 3600)}h`;
  if (totalSeconds >= 3600) return `${Math.floor(totalSeconds / 3600)}:${String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const base = `${minutes}:${String(seconds).padStart(2, '0')}`;
  return clamped < CLOCK_TENTHS_BELOW_MS ? `${base}.${Math.floor((clamped % 1000) / 100)}` : base;
}

/** `formatClock` for a clock kept in seconds (the 2-player store, the 4-seat model). */
export function formatClockSeconds(seconds: number): string {
  return formatClock(Math.round(seconds * 1000));
}

/**
 * The milliseconds a RUNNING clock SHOWS at the instant `nowMs` (command #71d, shared by every mode). At >= 10 s every running clock is drawn at the same whole second of the clock instant (the
 * last shared tick), not at `nowMs`: each clock's own whole seconds fall at its own phase (the instant its owner's turn began), so two running clocks drawn exactly changed their text at two
 * different moments a second and the screen was never quiet for the ~1 s an Android `uiautomator dump` waits for. Drawn at the shared tick, every clock changes in ONE batch a second. The
 * clock itself stays exact (`remainingAt`, the server's instant; flags are settled from it, never from this text): the shown time is the true time at the last tick, at most 1 s above the
 * true time at `nowMs`, never below it. A clock that started after the last tick shows its full remaining time. Under 10 s the tenths show at the exact instant.
 * `runningSince` is null for a clock that is not running (drawn exact).
 */
export function shownClockMs(remainingAt: (instantMs: number) => number, runningSince: number | null, nowMs: number): number {
  const exact = remainingAt(nowMs);
  if (runningSince === null || exact < CLOCK_TENTHS_BELOW_MS) return exact;
  const tick = Math.max(runningSince, Math.floor(nowMs / CLOCK_DISPLAY_TICK_MS) * CLOCK_DISPLAY_TICK_MS);
  return remainingAt(tick);
}

/** A player's clock line: "Name: m:ss", or just "Name" when the game has no time limit. */
export function playerClockText(name: string, ms: number, initialSeconds: number): string {
  return isUnlimitedClock(initialSeconds) ? name : `${name}: ${formatClock(ms)}`;
}

/** Formats a whole-seconds count as "m:ss" or "h:mm:ss" for a COUNTDOWN that is not a game clock (Puzzle Rush). A game clock never uses it: `formatClock`. */
export function formatTime(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes);
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}
