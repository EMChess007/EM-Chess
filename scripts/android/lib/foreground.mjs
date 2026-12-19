/**
 * IS THE APP IN FRONT? (command #67b). PR #51, slice small-screens-2 (job 136821419780): after "screen more-diagnostics" the toHome path tapped the Diagnostics screen's "‹ Back" twice
 * (10:59:53, 10:59:59) and the tab bar's "Home" (11:00:02); from 11:00:15 on `mCurrentFocus` was the launcher (NexusLauncherActivity), so every later tab tap went to the Android home screen and
 * was reported as a "lost tap" with a SILENT JavaScript thread (the app was in the background, not busy). The same sequence (Diagnostics, "‹ Back" x 2, "Home") did it again at 11:07:25 - 11:07:33
 * in the same run. So before a touch the driver now asks Android which activity is RESUMED; when it is not the app (the launcher, a browser), the app's EXISTING task is brought to the front
 * (`am start` of the launcher intent: no new process, the screen the app was on comes back) and that is printed as EVIDENCE "app was in the background", never spent as a lost tap.
 * Pure (the dumpsys text is passed in) so tests can drive it.
 */

/** The package names a `dumpsys activity activities` text gives as RESUMED (`topResumedActivity=` / `mResumedActivity:` / `ResumedActivity:` lines), in order. */
export function resumedPackages(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!/(topResumedActivity|mResumedActivity|ResumedActivity)/.test(line)) continue;
    const m = /ActivityRecord\{\S+ u\d+ ([A-Za-z0-9_.]+)\//.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
}

/** Packages that may hold the focus OVER the app without sending it to the background (a system dialog, the notification shade, a permission prompt): never "the app left". */
const OVERLAY_PACKAGES = ['android', 'com.android.systemui', 'com.android.permissioncontroller', 'com.google.android.permissioncontroller'];

/**
 * The verdict for one dumpsys text: 'front' (the app is the resumed activity, or a system overlay is), 'background' (another app - the launcher, a browser - is resumed) or 'unknown' (nothing
 * readable: never acted on, a failed read is not a background app).
 * @returns {{ state: 'front' | 'background' | 'unknown', resumed: string | null }}
 */
export function foregroundState(text, pkg) {
  const resumed = resumedPackages(text);
  if (resumed.length === 0) return { state: 'unknown', resumed: null };
  const top = resumed[0];
  if (top === pkg || OVERLAY_PACKAGES.includes(top)) return { state: 'front', resumed: top };
  return { state: 'background', resumed: top };
}

/** The shell command that brings the app's EXISTING task to the front (the launcher's own intent: a running task is resumed where it was, nothing is restarted). */
export const bringToFrontCommand = (pkg) => `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${pkg}/.MainActivity`;

/**
 * HOLDS THE APP THE INPUT FOCUS? (command #68b). PR #52, slice large-touch (job 136908537492): the first tap ("More", 16:33:19) was lost with `mCurrentFocus` = the launcher's
 * NexusLauncherActivity window and `mFocusedApp` = the launcher, while `topResumedActivity` was the app (16:33:41). A RESUMED app whose window does not hold the focus gets no touch, so
 * "in front" now needs both. The one shell command below prints the resumed lines AND the focus lines, so one adb call answers both questions.
 */
/**
 * WHO HOLDS THE FOCUS NOW (command #71f, PROVEN). PR #56 head c98177d: every slice logged "nexuslauncher holds the input focus while com.emchess.app is resumed" 16 - 84 times, and three
 * bring-to-fronts never "fixed" it, because it was never true. A plain `dumpsys window` prints "WINDOW MANAGER LAST ANR" FIRST (AOSP android14 WindowManagerService.doDump ->
 * dumpLastANRLocked), and after an ANR that section holds a copy of the whole display state taken at the ANR (saveANRStateLocked: "Last ANR continued" + dumpDisplayContents), kept for TWO
 * HOURS (LAST_ANR_LIFETIME_DURATION_MSECS). `grep mCurrentFocus | head -4` read that stale copy first: the run printed `mCurrentFocus=Window{d5fbd98 ... NexusLauncherActivity}
 * mFocusedApp=ActivityRecord{a9c195 ... t7}` and THEN the real `mCurrentFocus=Window{... com.emchess.app/...MainActivity}`, with the very same launcher hashes on two different emulators
 * (large-touch 07:07:33, online 07:07:07: a copy restored from the emulator's boot snapshot). `dumpsys window displays` prints only the CURRENT display contents (no LAST ANR section).
 */
export const FOCUS_PROBE = 'dumpsys window displays | grep -E "mCurrentFocus|mFocusedApp" | head -4';
export const IN_FRONT_PROBE = `dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity|ResumedActivity" | head -4; ${FOCUS_PROBE}`;

/**
 * The text without its "WINDOW MANAGER LAST ANR" section (a full `dumpsys window` text: the section runs to the next "WINDOW MANAGER" header that is not the DISPLAY CONTENTS copy inside it).
 * A text without that header comes back unchanged.
 */
export function withoutLastAnr(text) {
  const out = [];
  let inAnr = false;
  for (const line of String(text ?? '').split('\n')) {
    if (/WINDOW MANAGER LAST ANR/.test(line)) {
      inAnr = true;
      continue;
    }
    if (inAnr && /^WINDOW MANAGER /.test(line.trim()) && !/WINDOW MANAGER DISPLAY CONTENTS/.test(line)) inAnr = false;
    if (!inAnr) out.push(line);
  }
  return out.join('\n');
}

/** Windows that may hold the INPUT focus over the app without the app losing it for good: the overlays above plus the on-screen keyboard. */
const FOCUS_OVERLAY_PACKAGES = [...OVERLAY_PACKAGES, 'com.google.android.inputmethod.latin', 'com.android.inputmethod.latin'];

/**
 * The package that holds the input focus in a `dumpsys window` text: the `mCurrentFocus=Window{... u0 <pkg>/<activity>}` line when it names a package, else `mFocusedApp=ActivityRecord{... u0 <pkg>/...}`.
 * `mCurrentFocus=null` (a transition) or a window without a package (`Window{... u0 NotificationShade}`, a popup) reads as nothing on that line. Null when nothing is readable.
 */
export function focusedPackage(text) {
  const lines = withoutLastAnr(text).split('\n');
  for (const key of ['mCurrentFocus', 'mFocusedApp']) {
    for (const line of lines) {
      const m = new RegExp(`${key}=\\w+\\{\\S+ u\\d+ ([A-Za-z0-9_.]+)/`).exec(line);
      if (m) return m[1];
    }
  }
  return null;
}

/**
 * The verdict for one IN_FRONT_PROBE text: 'front' only when the app (or a system overlay) is RESUMED and the INPUT FOCUS is not on another app; 'background' when another app is resumed
 * OR holds the focus (the run: the app resumed, the launcher focused); 'unknown' when the resumed lines are unreadable (never acted on). An unreadable focus line alone never blocks.
 * @returns {{ state: 'front' | 'background' | 'unknown', resumed: string | null, focused: string | null, why: string }}
 */
export function inFrontState(text, pkg) {
  const { state, resumed } = foregroundState(text, pkg);
  const focused = focusedPackage(text);
  if (state !== 'front') return { state, resumed, focused, why: state === 'unknown' ? 'nothing readable' : `${resumed} is resumed` };
  if (focused && focused !== pkg && !FOCUS_OVERLAY_PACKAGES.includes(focused)) return { state: 'background', resumed, focused, why: `${focused} holds the input focus while ${resumed} is resumed` };
  return { state: 'front', resumed, focused, why: 'resumed and focused' };
}

/**
 * What the phone said, as one comparable text: the resumed record and the focused window's own token (`Window{d5fbd98 u0 ...}`, the hash included), from the CURRENT state only. Two equal
 * signatures = nothing on the phone changed (command #71f: the run's "fixes" left the very same launcher window token in place 67 times).
 */
export function focusSignature(text) {
  const t = withoutLastAnr(text);
  const resumed = /topResumedActivity=(ActivityRecord\{[^}]*\})/.exec(t)?.[1] ?? '?';
  const focus = /mCurrentFocus=(\S+)/.exec(t)?.[1] ?? '?';
  return `${resumed} | ${focus}`;
}

/**
 * Waits until the app is in front (inFrontState), bringing its EXISTING task to the front when it is not (the launcher intent, bringToFrontCommand: never the HOME key, which itself sends
 * the app to the background - command #71f). After each bring-to-front it waits on the condition (polls every `pollMs` up to `settleMs`) and then checks that the phone's answer CHANGED
 * (focusSignature): a bring-to-front that changed nothing is not repeated (the run spent 3 x ~7 s on each of 16 - 84 checks per slice that way). `stuck` = the signature a previous call
 * ended on without a fix: the same answer again is reported at once, without another bring-to-front. Bounded (`tries`). Logs ONE "EVIDENCE" line with the outcome, whether the focus
 * MOVED, when `evidence` is set or something was not in front. Never throws: a failing shell command counts as an unreadable answer.
 * @param {{ probe: () => string, run: (cmd: string) => unknown, pkg: string, why: string, log?: (message: string) => void, sleep: (ms: number) => Promise<unknown>,
 *   tries?: number, settleMs?: number, pollMs?: number, evidence?: boolean, stuck?: string | null }} options
 * @returns {Promise<{ ok: boolean, fixes: number, moved: boolean, skipped: boolean, signature: string, verdict: ReturnType<typeof inFrontState> }>}
 */
export async function waitInFront({ probe, run, pkg, why, log = () => {}, sleep, tries = 2, settleMs = 6000, pollMs = 500, evidence = false, stuck = null }) {
  const read = () => {
    try {
      const text = probe();
      return { verdict: inFrontState(text, pkg), signature: focusSignature(text) };
    } catch {
      return { verdict: { state: 'unknown', resumed: null, focused: null, why: 'the probe failed' }, signature: '?' };
    }
  };
  let answer = read();
  const first = answer;
  let fixes = 0;
  let moved = false;
  let unchanged = false;
  const skipped = answer.verdict.state === 'background' && stuck !== null && answer.signature === stuck;
  while (!skipped && answer.verdict.state === 'background' && fixes < tries) {
    const before = answer.signature;
    fixes++;
    try {
      run(bringToFrontCommand(pkg));
    } catch {
      /* the read below says whether it helped */
    }
    for (let waited = 0; waited < settleMs; waited += pollMs) {
      await sleep(pollMs);
      answer = read();
      if (answer.verdict.state !== 'background') break;
    }
    if (answer.signature !== before) moved = true;
    else if (answer.verdict.state === 'background') {
      unchanged = true; // the bring-to-front changed NOTHING on the phone: another one would not either
      break;
    }
  }
  const { verdict } = answer;
  const ok = verdict.state !== 'background';
  if (evidence || fixes > 0 || skipped) {
    const fixText = skipped
      ? 'the same answer as the last check that could not be fixed: no bring-to-front this time'
      : fixes === 0
        ? 'nothing to fix'
        : `${fixes} bring-to-front(s); the focus ${moved ? 'MOVED' : 'did NOT move'}${unchanged ? ' (the phone answered exactly the same: not tried again)' : ''}`;
    log(
      `  EVIDENCE in front before ${why}: ${ok ? 'yes' : 'NO'} (${verdict.why}; resumed ${verdict.resumed ?? '?'}, focus ${verdict.focused ?? '?'}); at first: ${first.verdict.why} (focus ${first.verdict.focused ?? '?'}); ${fixText}`,
    );
  }
  return { ok, fixes, moved, skipped, signature: answer.signature, verdict };
}

/** How many checks in a row may end with the focus NOT on the app before the slice stops (command #71f): the run spent ~27 of 37 minutes of the online slice on such checks. */
export const FOCUS_UNFIXED_LIMIT = 3;

/** The error that stops a slice whose focus is never fixed: `scenario` re-throws it, so the run ends at once with this text instead of spending minutes on every later check. */
export class FocusNeverFixedError extends Error {
  constructor(count, why, verdict) {
    super(
      `FOCUS NEVER FIXED: ${count} checks in a row ended with the app not holding the input focus (the last before ${why}: ${verdict.why}; resumed ${verdict.resumed ?? '?'}, focus ${verdict.focused ?? '?'}) - the slice stops here`,
    );
    this.name = 'FocusNeverFixedError';
  }
}

/**
 * The bookkeeping between checks (pure): a fixed or front check resets it; one that ended NOT in front counts and remembers its signature (the next identical answer is not "fixed" again),
 * and at FOCUS_UNFIXED_LIMIT in a row `stop` is the error to throw.
 * @param {{ unfixed: number, stuck: string | null }} state
 * @param {{ ok: boolean, signature: string, verdict: ReturnType<typeof inFrontState> }} out
 */
export function nextFocusState(state, out, why, limit = FOCUS_UNFIXED_LIMIT) {
  if (out.ok) return { unfixed: 0, stuck: null, stop: null };
  const unfixed = state.unfixed + 1;
  return { unfixed, stuck: out.signature, stop: unfixed >= limit ? new FocusNeverFixedError(unfixed, why, out.verdict) : null };
}
