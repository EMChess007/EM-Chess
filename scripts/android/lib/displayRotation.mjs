/**
 * Command #78b: the display's rotation, read from Android, for the Capablanca landscape scenario. Pure functions over the TEXT of `dumpsys`, so they are tested on text
 * (src/logic/__tests__/androidDisplayRotation.test.ts) and the scenario prints the raw lines it judged.
 *
 * Why not the first "orientation=" of `dumpsys input` (command #78, PR #63 large-touch: "rotation 0 -> 0 -> 0"): the emulator has several touch devices
 * (virtio_input_multi_touch_1..n), and a device with no display prints a DEFAULT viewport, "Viewport INTERNAL: displayId=-1, ..., orientation=0, ..., isActive=[0]",
 * which says 0 whatever the screen does. `grep -m1` took whichever device came first. Here:
 *   - the WINDOW MANAGER is the source of truth (`dumpsys window displays`): DisplayRotation's "mRotation=n", the app's request it is honouring
 *     ("mCurrentAppOrientation=..."), and the display's natural vs current size ("init=WxH ... cur=WxH": swapped iff the display is turned a quarter);
 *   - `dumpsys input` only as a second opinion, and then only the viewport of display 0 (the active one when the dump says which).
 */

/** The lines of `dumpsys window displays` the judge reads (grep -E pattern), so the scenario captures them all and prints them on a failure. */
export const WINDOW_LINES_PATTERN = 'mRotation=|mCurrentAppOrientation=|mCurrentRotation=|init=[0-9]+x[0-9]+';

/** The lines of `dumpsys input` the judge reads. */
export const INPUT_LINES_PATTERN = 'Viewport|SurfaceOrientation';

function size(text, key) {
  const m = new RegExp(`\\b${key}=(\\d+)x(\\d+)`).exec(text);
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
}

/**
 * `dumpsys window displays` (or the lines of it that match WINDOW_LINES_PATTERN) -> { rotation, appOrientation, init, cur, turned }.
 * rotation: 0-3 from "mRotation=n" (or "mCurrentRotation=ROTATION_90"), null when absent. turned: true when the current size is the natural one swapped, null when unknown.
 * Only the FIRST display (display 0 is dumped first) is read.
 */
export function parseWindowRotation(text) {
  const s = String(text ?? '');
  const r = /\bmRotation=(\d)\b/.exec(s);
  const rr = /\bmCurrentRotation=ROTATION_(\d+)/.exec(s);
  const rotation = r ? Number(r[1]) : rr ? Number(rr[1]) / 90 : null;
  const app = /\bmCurrentAppOrientation=(\S+)/.exec(s);
  const init = size(s, 'init');
  const cur = size(s, 'cur');
  const turned = init && cur && init.w !== init.h ? init.w > init.h !== cur.w > cur.h : null;
  return { rotation: Number.isInteger(rotation) && rotation >= 0 && rotation <= 3 ? rotation : null, appOrientation: app ? app[1] : null, init, cur, turned };
}

/**
 * `dumpsys input` (or its Viewport / SurfaceOrientation lines) -> the rotation of display 0, or null. A viewport of another display (displayId=-1: a touch device with
 * no screen) is never read; of several viewports of display 0 the active one ("isActive=[1]") wins. "SurfaceOrientation: n" (older Android) only when no viewport names display 0.
 */
export function parseInputRotation(text) {
  const lines = String(text ?? '').split('\n');
  const viewports = lines.filter((l) => /Viewport\b.*\bdisplayId=0\b.*\borientation=\d/.test(l));
  const pick = viewports.find((l) => /isActive=\[?1\]?|isActive=true/.test(l)) ?? viewports[0];
  if (pick) return Number(/\borientation=(\d)/.exec(pick)[1]);
  const surface = lines.map((l) => /SurfaceOrientation:\s*(\d)/.exec(l)).find(Boolean);
  return surface ? Number(surface[1]) : null;
}

/** Whether a rotation (0-3) turns a portrait-natural phone to landscape. */
const quarter = (r) => r === 1 || r === 3;

/**
 * The verdict of one reading. `want`: 'landscape' or 'portrait'. `appWindow`: the app's own window in dp from the board's beacon ({ w, h }), or null (no board, e.g. Home).
 * Landscape needs ALL of: the window manager's rotation is 1 or 3 (or, without "mRotation", its size is turned), and the app's window is wider than tall when known.
 * Portrait needs the window manager's rotation 0 or 2 (or its size not turned) and, when known, a window taller than wide. `dumpsys input` never decides alone
 * (it is the source that misread PR #63); it is used only when the window manager said nothing at all. Returns { ok, why }.
 */
export function judgeRotation(want, win, inputRotation, appWindow) {
  let display = null;
  let source = 'none';
  if (win.rotation !== null) {
    display = quarter(win.rotation);
    source = `window manager mRotation=${win.rotation}`;
  } else if (win.turned !== null) {
    display = win.turned;
    source = `window manager size init=${win.init.w}x${win.init.h} cur=${win.cur.w}x${win.cur.h}`;
  } else if (inputRotation !== null) {
    display = quarter(inputRotation);
    source = `input viewport of display 0 orientation=${inputRotation}`;
  }
  const wantTurned = want === 'landscape';
  if (display === null) return { ok: false, why: 'no source gave the display rotation' };
  if (display !== wantTurned) return { ok: false, why: `the display is ${display ? 'landscape' : 'portrait'} (${source})` };
  if (appWindow && appWindow.w !== appWindow.h && appWindow.w > appWindow.h !== wantTurned) {
    return { ok: false, why: `the display is ${want} (${source}) but the app's own window is ${appWindow.w}x${appWindow.h} dp` };
  }
  return { ok: true, why: `${want} (${source}${appWindow ? `; app window ${appWindow.w}x${appWindow.h} dp` : ''})` };
}

/** One line of evidence: every source, raw values included. */
export function rotationEvidence(win, inputRotation, appWindow) {
  return [
    `wm mRotation=${win.rotation ?? '?'}`,
    `app request ${win.appOrientation ?? '?'}`,
    `display init ${win.init ? `${win.init.w}x${win.init.h}` : '?'} cur ${win.cur ? `${win.cur.w}x${win.cur.h}` : '?'}`,
    `input display-0 orientation ${inputRotation ?? '?'}`,
    `app window ${appWindow ? `${appWindow.w}x${appWindow.h} dp` : '?'}`,
  ].join(', ');
}
