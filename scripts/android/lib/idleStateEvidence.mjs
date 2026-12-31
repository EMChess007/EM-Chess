/**
 * Command #69 (TODO.md "Flake close-out (command #66)", item 1, UNPROVEN): what the Bughouse clocks were doing when `uiautomator dump` said "could not get idle state".
 * The candidate cause: the dump waits for ~1 s with NO accessibility event, and the Bughouse screen draws a running clock text on each board (a tenth of a second under 10 s), so the
 * window may never be quiet for 1 s. The app's e2e build reports the clocks on the beacon channel `bughouse-clocks` (src/dev/e2eBughouseClocks.ts); this prints them next to the error:
 *   - no report at all            -> "no Bughouse clock report" (the failure was not on a Bughouse screen, or the build is not the e2e build)
 *   - clocks running on 2 boards  -> two texts change at different phases: the candidate stands for that failure
 *   - no clock running            -> the clocks cannot be what kept the window busy
 * `ageS` says how old the report is (the app throttles it to about once a second while nothing else changes).
 */
export const BUGHOUSE_CLOCKS_CHANNEL = 'bughouse-clocks';

const fmt = (ms) => {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '?';
  const tenths = Math.floor(ms / 100);
  const s = Math.floor(tenths / 10);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${tenths % 10}`;
};

/** Whether a uiautomator message is the "could not get idle state" one. */
export function isIdleStateFailure(message) {
  return /could not get idle state/i.test(String(message ?? ''));
}

/**
 * The one evidence line for the beacon entry `{ state, at, seq }` of `bughouse-clocks` (or null/undefined: no report), read at `nowMs`.
 * Example: "bughouse clocks: running on A+B (seats 0, 2); ms left 0=179100 1=180000 2=178900 3=180000 (2:59.1 3:00.0 2:58.9 3:00.0); report #12, 0.4 s old"
 */
export function bughouseClockLine(entry, nowMs) {
  const state = entry?.state;
  if (!state || !Array.isArray(state.msLeft)) return 'bughouse clocks: no Bughouse clock report';
  const running = Array.isArray(state.running) ? state.running : [];
  const seats = Array.isArray(state.runningSeats) ? state.runningSeats : [];
  const where = running.length === 0 ? 'NO clock running' : `running on ${running.join('+')} (seat${seats.length === 1 ? '' : 's'} ${seats.join(', ')})`;
  const left = state.msLeft.map((ms, seat) => `${seat}=${ms}`).join(' ');
  const shown = state.msLeft.map(fmt).join(' ');
  const age = typeof entry.at === 'number' ? `${Math.max(0, (nowMs - entry.at) / 1000).toFixed(1)} s old` : 'age unknown';
  return `bughouse clocks: ${where}${state.over ? ', game over' : ''}; ms left ${left} (${shown}); report #${entry.seq ?? '?'}, ${age}`;
}

/**
 * How busy the boards were in the app's last ~10 s (command #97b), from the "perf" reports the beacon kept, oldest first; '' when there are not two of ONE app process. A board that renders far more often
 * than its state changes renders for ever (a defect of the app); as many changes as renders = the game itself goes on, e.g. bots play. Only a board that rendered in that time is named.
 * Example: "boards in the app's last 10.0 s: board-3p 2.1 renders/s, 2.1 changes/s; JavaScript thread busy 12%, last report 0.4 s old"
 */
export function renderRateLine(history, nowMs) {
  const last = history?.at?.(-1);
  const first = last && history.find((report) => report.startedAt === last.startedAt);
  const seconds = first ? (last.now - first.now) / 1000 : 0;
  if (!(seconds > 0)) return '';
  const rates = Object.entries(last.boards ?? {}).flatMap(([channel, { renders, changes }]) => {
    const before = first.boards?.[channel] ?? { renders: 0, changes: 0 };
    if (renders === before.renders) return [];
    return `${channel} ${((renders - before.renders) / seconds).toFixed(1)} renders/s, ${((changes - before.changes) / seconds).toFixed(1)} changes/s`;
  });
  const busy = Math.round(((last.lateMs - first.lateMs) / (seconds * 1000)) * 100);
  return `boards in the app's last ${seconds.toFixed(1)} s: ${rates.join('; ') || 'none rendered'}; JavaScript thread busy ${busy}%, last report ${Math.max(0, (nowMs - last.now) / 1000).toFixed(1)} s old`;
}

/** The line to print next to a failed dump, or null when the failure is not "could not get idle state". */
export function idleStateEvidence(message, beacon, nowMs) {
  if (!isIdleStateFailure(message)) return null;
  const clocks = bughouseClockLine(beacon?.channels?.get?.(BUGHOUSE_CLOCKS_CHANNEL) ?? null, nowMs);
  const rates = renderRateLine(beacon?.perfHistory, nowMs);
  return rates ? `${rates} | ${clocks}` : clocks;
}
