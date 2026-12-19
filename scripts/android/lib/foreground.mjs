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
 * A SYSTEM ANR DIALOG HOLDS THE FOCUS (command #71g, PROVEN). PR #56 head df46efb, with #71f's current-focus reading: `mCurrentFocus=Window{93126b8 u0 Application Not Responding:
 * com.google.android.apps.nexuslauncher}` (large-touch 08:06:54, every slice but small-screens-1: 2 - 16 such lines, 4 - 24 lost taps), while `mFocusedApp` was the app - so focusedPackage
 * (which needs a "<pkg>/" in the window) fell back to mFocusedApp and called the app "front", and the taps went to the LAUNCHER's ANR dialog over it. The window's title is AOSP
 * AppNotRespondingDialog's `"Application Not Responding: " + processName`.
 * Returns the dialog in the CURRENT focus line (the LAST ANR copy dropped): the process it names, and `ours` = true (the app's own process), false (another app: may be closed) or null (a
 * "... isn't responding" window whose owner cannot be read: never closed, never assumed to be someone else's). Null when the focus is not an ANR window.
 * @returns {{ process: string | null, ours: boolean | null, title: string } | null}
 */
export function anrFocus(text, pkg) {
  const m = /mCurrentFocus=Window\{\S+ u\d+ ([^}\n]*)\}/.exec(withoutLastAnr(text));
  if (!m) return null;
  const title = m[1].trim();
  const named = /Application Not Responding: ([A-Za-z0-9_.:]+)/.exec(title);
  if (named) {
    const process = named[1];
    return { process, ours: process === pkg || process.startsWith(`${pkg}:`), title };
  }
  if (/isn.t responding/i.test(title)) return { process: null, ours: title.includes(pkg) ? true : null, title };
  return null;
}

/**
 * The verdict for one IN_FRONT_PROBE text: 'anr' when a system ANR dialog holds the input focus (anrFocus: checked FIRST, the app may still be the focused app below it); 'front' only when
 * the app (or a system overlay) is RESUMED and the INPUT FOCUS is not on another app; 'background' when another app is resumed OR holds the focus (the run: the app resumed, the launcher
 * focused); 'unknown' when the resumed lines are unreadable (never acted on). An unreadable focus line alone never blocks.
 * @returns {{ state: 'front' | 'background' | 'unknown' | 'anr', resumed: string | null, focused: string | null, why: string, anr?: ReturnType<typeof anrFocus> }}
 */
export function inFrontState(text, pkg) {
  const { state, resumed } = foregroundState(text, pkg);
  const anr = anrFocus(text, pkg);
  if (anr) return { state: 'anr', resumed, focused: anr.process, anr, why: `an ANR dialog of ${anr.process ?? `an unreadable owner ("${anr.title}")`} holds the input focus` };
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
 * (command #71g) A system ANR dialog in the focus is handled FIRST (closeAnrDialog, `findAnrButton` = where its "Close app" button is, or null); `stop` is then the error the caller
 * must throw (AppNotRespondingError / AnrDialogNotClosedError), else null.
 * @param {{ probe: () => string, run: (cmd: string) => unknown, pkg: string, why: string, log?: (message: string) => void, sleep: (ms: number) => Promise<unknown>,
 *   tries?: number, settleMs?: number, pollMs?: number, evidence?: boolean, stuck?: string | null, findAnrButton?: (() => ({ x: number, y: number } | null) | Promise<{ x: number, y: number } | null>) | null }} options
 * @returns {Promise<{ ok: boolean, fixes: number, moved: boolean, skipped: boolean, signature: string, verdict: ReturnType<typeof inFrontState>, stop: Error | null, anrClosed: object | null }>}
 */
export async function waitInFront({ probe, run, pkg, why, log = () => {}, sleep, tries = 2, settleMs = 6000, pollMs = 500, evidence = false, stuck = null, findAnrButton = null }) {
  const read = () => {
    try {
      const text = probe();
      return { verdict: inFrontState(text, pkg), signature: focusSignature(text) };
    } catch {
      return { verdict: { state: 'unknown', resumed: null, focused: null, why: 'the probe failed' }, signature: '?' };
    }
  };
  let answer = read();
  // (command #71g) a system ANR dialog over the app eats every tap: another app's is closed (never with HOME), the app's own is an APP failure (stop), never closed silently
  let anrClosed = null;
  if (answer.verdict.state === 'anr') {
    const out = await closeAnrDialog({ read, run, findAnrButton, pkg, why, log, sleep, settleMs, pollMs, answer });
    if (out.stop) return { ok: false, fixes: 0, moved: false, skipped: false, signature: out.answer.signature, verdict: out.answer.verdict, stop: out.stop, anrClosed: null };
    answer = out.answer;
    anrClosed = out;
  }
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
  const ok = verdict.state !== 'background' && verdict.state !== 'anr';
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
  return { ok, fixes, moved, skipped, signature: answer.signature, verdict, stop: null, anrClosed };
}

/** How many tries a foreign ANR dialog gets before the slice stops (command #71g). */
export const ANR_CLOSE_TRIES = 3;

/**
 * The system's own "close system dialogs" broadcast: AOSP BaseErrorDialog (the parent of AppNotRespondingDialog) listens for ACTION_CLOSE_SYSTEM_DIALOGS and closes the dialog. The read
 * after it decides whether it worked; nothing is assumed.
 */
export const CLOSE_SYSTEM_DIALOGS = 'am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS';

/**
 * The button of AppNotRespondingDialog that is tapped for ANOTHER app's dialog: "Close app" (`android:id/aerr_close`) ends the HUNG app (the launcher) and nothing else; it never touches
 * the app under test. "Wait" (`aerr_wait`) would leave the launcher hung, and the run shows it hanging again and again (a new dialog window every few minutes: 93126b8, bbee2e6, 433339f,
 * c938ef ... in one slice). The id is matched first, the text second (a dump may print either).
 */
export const ANR_CLOSE_BUTTON = { id: 'aerr_close', text: 'Close app' };

/** The error that stops a slice when the APP ITSELF is not responding (the ANR dialog names com.emchess.app, or its owner is unreadable): an APP failure, never closed by the harness. */
export class AppNotRespondingError extends Error {
  constructor(why, anr) {
    super(
      `APP NOT RESPONDING before ${why}: the system ANR dialog "${anr.title}" ${anr.ours ? 'names the app itself' : 'has an owner that cannot be read'} - an APP failure, reported and not closed; the slice stops here`,
    );
    this.name = 'AppNotRespondingError';
    this.sliceStop = true;
  }
}

/** The error that stops a slice when another app's ANR dialog stays over the app after ANR_CLOSE_TRIES tries. */
export class AnrDialogNotClosedError extends Error {
  constructor(why, tries, verdict) {
    super(`ANR DIALOG NEVER CLOSED before ${why}: ${tries} tries and ${verdict.why} - every tap would go to it; the slice stops here`);
    this.name = 'AnrDialogNotClosedError';
    this.sliceStop = true;
  }
}

/** True for the errors that end a slice at once (FocusNeverFixedError, AppNotRespondingError, AnrDialogNotClosedError): `scenario` and `goHome` re-throw them, never swallow them. */
export const isSliceStop = (e) => e?.name === 'FocusNeverFixedError' || e?.sliceStop === true;

/**
 * A system ANR dialog holds the focus (`answer.verdict.state === 'anr'`). The APP's own (or an unreadable owner's) -> `stop` = AppNotRespondingError, nothing is touched. Another app's (the
 * launcher's) -> up to ANR_CLOSE_TRIES tries, never the HOME key: odd tries tap the dialog's "Close app" button when a dump finds it (`findAnrButton`, may be async; else the broadcast),
 * even tries send CLOSE_SYSTEM_DIALOGS. After each try the focus is polled (`pollMs` up to `settleMs`); once no ANR window holds it, ONE line "EVIDENCE launcher ANR dialog closed" says how,
 * on which try, and whether the focus is now on the app (if not, waitInFront's bring-to-front follows). A dialog still there after the last try -> `stop` = AnrDialogNotClosedError.
 * Never throws.
 */
export async function closeAnrDialog({ read, run, findAnrButton, pkg, why, log = () => {}, sleep, settleMs = 6000, pollMs = 500, tries = ANR_CLOSE_TRIES, answer }) {
  let now = answer;
  for (let attempt = 1; ; attempt++) {
    const anr = now.verdict.anr;
    if (anr.ours !== false) {
      log(`  EVIDENCE APP NOT RESPONDING before ${why}: the focus is the system dialog "${anr.title}" (${anr.ours ? 'the app itself' : 'owner unreadable'}): an APP failure, not closed`);
      return { answer: now, tries: attempt - 1, stop: new AppNotRespondingError(why, anr) };
    }
    if (attempt > tries) {
      log(`  EVIDENCE ANR dialog NOT closed before ${why}: ${tries} tries, ${now.verdict.why}`);
      return { answer: now, tries, stop: new AnrDialogNotClosedError(why, tries, now.verdict) };
    }
    let how = 'the system close-dialogs broadcast';
    try {
      const button = attempt % 2 === 1 && findAnrButton ? await Promise.resolve().then(findAnrButton).catch(() => null) : null;
      if (button) {
        run(`input tap ${Math.round(button.x)} ${Math.round(button.y)}`);
        how = `its own "${ANR_CLOSE_BUTTON.text}" button at ${Math.round(button.x)},${Math.round(button.y)}`;
      } else run(CLOSE_SYSTEM_DIALOGS);
    } catch {
      /* the read below says whether it helped */
    }
    for (let waited = 0; waited < settleMs; waited += pollMs) {
      await sleep(pollMs);
      now = read();
      if (now.verdict.state !== 'anr') break;
    }
    if (now.verdict.state !== 'anr') {
      const onApp = now.verdict.focused === pkg;
      const whose = /launcher/.test(anr.process) ? 'launcher' : `foreign (${anr.process})`;
      log(
        `  EVIDENCE ${whose} ANR dialog closed before ${why}: by ${how} (try ${attempt} of ${tries}); the focus is now ${now.verdict.focused ?? '?'}${onApp ? ` (${pkg}: moved to the app)` : ' (NOT the app yet: bring-to-front next)'}`,
      );
      return { answer: now, tries: attempt, how, onApp, stop: null };
    }
    log(`  EVIDENCE ANR dialog still holds the focus before ${why} after try ${attempt} (${how}): ${now.verdict.why}`);
  }
}

/**
 * NO SYSTEM ERROR / ANR DIALOGS ON THE TEST PHONE (command #71g). AOSP android14: ActivityTaskManagerService.updateShouldShowDialogsLocked sets mShowDialogs = ... && !HIDE_ERROR_DIALOGS
 * (re-read by its SettingObserver when `hide_error_dialogs` changes, no reboot), and AppErrors.handleShowAnrUi shows a dialog only when canShowErrorDialogs() (mShowDialogs) or
 * `anr_show_background`; otherwise the hung app is killed with no dialog. So the launcher's ANR can no longer cover the app. The APP's own ANR is then no silent pass: its process is
 * killed, which the scenarios' pid check reports as a crash, and logcat keeps the "ANR in com.emchess.app" line (failureEvidence). Each setting is read back and printed.
 */
export const NO_ERROR_DIALOG_SETTINGS = [
  { ns: 'global', key: 'hide_error_dialogs', value: '1' },
  { ns: 'secure', key: 'anr_show_background', value: '0' },
];

/** Where the system prints its own decision (best effort: a build that does not print it says so, the settings' read-back stands). */
export const SHOW_DIALOGS_PROBE = 'dumpsys activity processes | grep -m1 -E "mShowDialogs"';

/**
 * Applies NO_ERROR_DIALOG_SETTINGS through `run` (one `settings put` each), reads each one back (`settings get`) and the system's mShowDialogs (SHOW_DIALOGS_PROBE), and logs ONE EVIDENCE
 * line. `ok` = every read-back equals the wanted value. Never throws.
 * @param {{ run: (cmd: string) => unknown, log?: (message: string) => void }} options
 * @returns {{ ok: boolean, settings: { ns: string, key: string, value: string, read: string, ok: boolean }[], showDialogs: string | null }}
 */
export function applyNoErrorDialogs({ run, log = () => {} }) {
  const settings = NO_ERROR_DIALOG_SETTINGS.map((s) => {
    try {
      run(`settings put ${s.ns} ${s.key} ${s.value}`);
    } catch {
      /* the read-back says */
    }
    let read = '?';
    try {
      read = String(run(`settings get ${s.ns} ${s.key}`) ?? '').trim() || '?';
    } catch {
      /* unreadable */
    }
    return { ...s, read, ok: read === s.value };
  });
  let showDialogs = null;
  try {
    showDialogs = /mShowDialogs=(\w+)/.exec(String(run(SHOW_DIALOGS_PROBE) ?? ''))?.[1] ?? null;
  } catch {
    /* not printed */
  }
  const ok = settings.every((s) => s.ok);
  log(
    `  EVIDENCE system error/ANR dialogs ${ok ? 'OFF' : 'NOT confirmed off'}: ${settings.map((s) => `${s.ns} ${s.key}=${s.read} (wanted ${s.value})`).join(', ')}; the system's mShowDialogs=${showDialogs ?? '(not printed by this Android)'}`,
  );
  return { ok, settings, showDialogs };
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
