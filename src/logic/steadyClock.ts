/**
 * A CLOCK THAT ONLY MOVES FORWARD, AT ONE SECOND A SECOND (command #90b).
 *
 * The online Bughouse clocks are "the server's instant + the LOCAL time since the snapshot arrived" (`serverNowAt`). The local time was `Date.now()`, the phone's WALL clock: when the phone
 * corrects its time (network time after airplane mode, a manual change), `Date.now()` jumps, and every running clock jumped with it - an hour forward and a clock read 0:00.0 until the next
 * snapshot, an hour back and the clocks stood still. (Found while reading PR #76's failed online slice; NOT its cause: the "0:00" printed there is the end-to-end build's frozen clock
 * text, AppText.tsx.) `steadyNow()` is `performance.now()` (monotonic, untouched by a time correction), so only its differences mean anything: it is never
 * a date.
 *
 * What it does not do on a phone is count DEEP SLEEP. Both cases look the same from here - the wall clock and the steady one disagree - so the drift watch reports the disagreement and the
 * session asks the server for the room again, which gives the true clocks whichever of the two it was.
 */
export function steadyNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? Math.floor(performance.now()) : Date.now();
}

/** How far the wall clock may move away from the steady one before it counts (a slow network-time correction stays under it; a second of it on a chess clock would be seen). */
export const CLOCK_DRIFT_MS = 2000;

/** Each call: by how many ms the wall clock moved against the steady clock since the last reported drift; 0 while that is under CLOCK_DRIFT_MS. One jump is reported once. */
export function createClockDriftWatch(wall: () => number = Date.now, steady: () => number = steadyNow): () => number {
  let offset = wall() - steady();
  return () => {
    const next = wall() - steady();
    const drift = next - offset;
    if (Math.abs(drift) < CLOCK_DRIFT_MS) return 0;
    offset = next;
    return drift;
  };
}
