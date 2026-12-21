/**
 * When may a scenario touch a board that the game screen has just turned to LANDSCAPE? (command #83b)
 *
 * WHY. `capablancaBot2p` failed once with "touched e2 (tap, then a 90 ms press): the app selected null" on the large-touch emulator: the window turned landscape at 10:55:25.892 and the
 * touches followed within seconds. The scenario waited for "the landscape board" with `rect.w > rect.h`, which a 10 x 8 board satisfies in PORTRAIT too (it is wider than tall on every
 * screen), so the wait passed on the first rectangle the board reported - possibly one measured before the rotation's layout. The probe (src/dev/E2eStateProbe.tsx) re-measures the board
 * every 1.5 s and the beacon keeps a state only when it CHANGED, so the only proof that a rectangle belongs to the landscape layout is that it was reported with a landscape window and
 * that no newer one has come for two whole re-measure periods (the layout no longer moves).
 *
 * Pure (the state and its age in, a verdict out), so `androidLandscapeBoard.test.ts` pins it with literals.
 */

/** The probe re-measures a mounted board every 1.5 s (E2eStateProbe.tsx); two periods and a margin without a new report = the layout has stopped moving. */
export const LANDSCAPE_QUIET_MS = 3500;

/** The old wait, kept only so the test can show it cannot tell the portrait board from the landscape one. */
export const widerThanTall = (state) => Boolean(state?.rect && state.rect.w > state.rect.h);

/**
 * May the board be touched? `state` = the latest beacon state of the board's channel (`rect` in screen pixels with the display `ratio`, `win` = the app's window in dp, as the probe sends
 * them); `ageMs` = how long ago the beacon received it. Returns { ok, why }.
 */
export function landscapeBoardVerdict(state, ageMs, { quietMs = LANDSCAPE_QUIET_MS, tolerancePx = 4 } = {}) {
  if (!state || !state.rect || !(state.rect.w > 50)) return { ok: false, why: 'the board has reported no rectangle yet' };
  const win = state.win;
  if (!win || !(win.w > win.h)) return { ok: false, why: `the app's window is ${win ? `${win.w}x${win.h}` : 'unknown'} dp: not landscape yet` };
  const { w, h, ratio } = state.rect;
  if (Number.isFinite(ratio) && ratio > 0 && (w > win.w * ratio + tolerancePx || h > win.h * ratio + tolerancePx)) {
    return { ok: false, why: `the rectangle ${w}x${h} px is larger than the landscape window ${Math.round(win.w * ratio)}x${Math.round(win.h * ratio)} px: it was measured in another layout` };
  }
  if (!(ageMs >= quietMs)) return { ok: false, why: `the latest report is ${Math.round(ageMs)} ms old: the layout may still move (quiet for ${quietMs} ms is required)` };
  return { ok: true, why: `landscape window ${win.w}x${win.h} dp, rectangle ${w}x${h} px unchanged for ${Math.round(ageMs)} ms` };
}

/** One line of evidence for a touch: where it went and what the app said about the board at that moment. */
export function touchEvidence(square, method, point, state, ageMs) {
  const r = state?.rect;
  const rect = r ? `${r.w}x${r.h} at ${r.x},${r.y} px` : 'none';
  const win = state?.win ? `${state.win.w}x${state.win.h} dp` : 'unknown';
  return `touch ${square} by ${method} at ${point.cx},${point.cy}: board ${rect}, window ${win}, orientation ${state?.orientation ?? '?'}, turn ${state?.turn ?? '?'}, disabled ${state?.disabled ?? '?'}, selected ${JSON.stringify(state?.selected ?? null)}, report ${ageMs === null ? 'never' : `${Math.round(ageMs)} ms old`}`;
}
