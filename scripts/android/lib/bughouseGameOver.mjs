/**
 * NEVER ACT ON A BUGHOUSE GAME THAT MAY HAVE ENDED (command #71c). PR #56 (4fb6731, job "emulator (online)"): the beacon showed a bot's clock at 1:13.7 at 19:49:10, so it flagged about 19:50:25;
 * the Resign tap came at 19:51:35 on a finished game, was "lost", and the scenario failed after 4 taps (#71b's evidence on ae971f3 was the same: the game ended 9 s before the Resign tap).
 * Every tree on that screen costs over a minute ("could not get idle state": a running clock changes its text every second, bughouseClockUpdates.dom.test.tsx), so the state is read from the
 * app's own `bughouse-clocks` beacon report (src/dev/e2eBughouseClocks.ts: running seats, ms left per seat, over, result), never from a dump.
 *
 * `gameOverVerdict(report, ageMs, marginMs)`:
 *   - { state: 'over', evidence } when the app says the match is over (with who flagged / resigned / was mated);
 *   - { state: 'ending', evidence, waitMs } when a running clock may run out within `marginMs` (the time the next action takes in this harness) - the caller waits for the end instead of acting;
 *   - { state: 'live' } otherwise; { state: 'unknown' } when there is no report (the caller acts as before).
 * Pure: `androidBughouseGameOver.test.ts` pins it.
 */

/**
 * How long one action of the online Bughouse scenario can take before it lands: a tap path here is ~20 s (bringing the app to the front) plus a tree that waits up to ~45 s for an idle state
 * (PR #56's log: "the screen was still moving after 44832 ms"); 90 s covers both with margin.
 */
export const ACTION_MARGIN_MS = 90_000;

/**
 * The scenario does not test the clock, so it plays the LONGEST control the online Bughouse queue offers with a running clock, 60 minutes (src/logic/timeControls.ts `rapid-60`; the Daily ones
 * are days and keep a game in server memory past the run, "No time limit" has no clock to tell the end from): no seat can flag in a scenario that lasts ~12 minutes. The chip's label and the
 * buddy's TIME_CONTROL (minutes, scripts/android/backend.sh `buddy`) must name the SAME control, or the two humans wait in different queues; the guard test pins both.
 */
export const ONLINE_BUGHOUSE_CONTROL = { chip: 'Rapid 60 min', buddyMinutes: 60 };

const SEAT_NAMES =['seat 0 (board A, White)', 'seat 1 (board A, Black)', 'seat 2 (board B, White)', 'seat 3 (board B, Black)'];

/**
 * The seat's words: "seat 2 (board B, White)", "= the phone" appended for the phone's own seat.
 * @param {number} seat
 * @param {number | null} [mySeat]
 */
export function seatWords(seat, mySeat = null) {
  const base = SEAT_NAMES[seat] ?? `seat ${seat}`;
  return seat === mySeat ? `${base} = the phone` : base;
}

/**
 * One EVIDENCE line for a finished match: how it ended and who.
 * @param {any} report
 * @param {number | null} [mySeat]
 */
export function overEvidence(report, mySeat = null) {
  const result = report?.result ?? null;
  const reason = result?.reason ?? 'unknown';
  const loser = typeof result?.loserSeat === 'number' ? result.loserSeat : null;
  const flagged = (report?.msLeft ?? []).map((ms, seat) => (ms === 0 ? seat : null)).filter((s) => s !== null);
  if (reason === 'flag' || reason === 'time') {
    const who = loser !== null ? loser : flagged[0] ?? null;
    return `the game ended ON TIME: ${who === null ? 'a seat (not named by the app)' : seatWords(who, mySeat)} flagged`;
  }
  if (loser !== null) return `the game ended by ${reason}: ${seatWords(loser, mySeat)} lost`;
  return `the game ended (${reason})`;
}

/**
 * @param {any} report
 * @param {number} ageMs
 * @param {number} marginMs
 * @param {number | null} [mySeat]
 * @returns {{ state: 'unknown' | 'live' | 'over' | 'ending', evidence?: string, waitMs?: number }}
 */
export function gameOverVerdict(report, ageMs, marginMs, mySeat = null) {
  if (!report || typeof report !== 'object') return { state: 'unknown' };
  if (report.over === true) return { state: 'over', evidence: overEvidence(report, mySeat) };
  const running = Array.isArray(report.runningSeats) ? report.runningSeats : [];
  const msLeft = Array.isArray(report.msLeft) ? report.msLeft : [];
  const age = Math.max(0, Number(ageMs) || 0);
  let soonest = null;
  for (const seat of running) {
    const left = Number(msLeft[seat]);
    if (!Number.isFinite(left)) continue;
    const now = left - age;
    if (soonest === null || now < soonest.leftNow) soonest = { seat, leftNow: now };
  }
  if (soonest !== null && soonest.leftNow <= marginMs) {
    const leftS = Math.max(0, Math.round(soonest.leftNow / 100) / 10);
    return {
      state: 'ending',
      evidence: `${seatWords(soonest.seat, mySeat)} has about ${leftS} s left (report ${Math.round(age / 1000)} s old), less than the ${Math.round(marginMs / 1000)} s the next action takes: waiting for the end instead of acting`,
      waitMs: Math.max(0, soonest.leftNow) + 15_000,
    };
  }
  return { state: 'live' };
}
