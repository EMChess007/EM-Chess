import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANR_CLOSE_BUTTON,
  ANR_CLOSE_TRIES,
  AnrDialogNotClosedError,
  AppNotRespondingError,
  CLOSE_SYSTEM_DIALOGS,
  FocusNeverFixedError,
  NO_ERROR_DIALOG_SETTINGS,
  SHOW_DIALOGS_PROBE,
  anrFocus,
  applyNoErrorDialogs,
  focusedPackage,
  inFrontState,
  isSliceStop,
  waitInFront,
} from '../../../scripts/android/lib/foreground.mjs';
import { goHome } from '../../../scripts/android/lib/goHome.mjs';

/**
 * Command #71g (PR #56 head df46efb, every slice but small-screens-1). With #71f's current-focus reading the focus was a SYSTEM ANR DIALOG of the launcher, over the app:
 * `mCurrentFocus=Window{93126b8 u0 Application Not Responding: com.google.android.apps.nexuslauncher}` (large-touch 08:06:54) with `mFocusedApp` = the app, and the taps went to the dialog
 * (large-touch: 10 such lines, 24 lost taps). The parser fell back to mFocusedApp and called the app "front". Now: system error dialogs are OFF on the test phone (read back), a launcher
 * ANR dialog that is up anyway is CLOSED before the tap (its own "Close app" button or the close-dialogs broadcast; never HOME), the app's OWN ANR stops the slice as an APP failure,
 * and a dialog that 3 tries do not close stops the slice loudly.
 */
const PKG = 'com.emchess.app';
// the lines exactly as the run printed them (large-touch, job 155706531050)
const APP_RESUMED = '  topResumedActivity=ActivityRecord{ad1dd68 u0 com.emchess.app/.MainActivity t9}\n    mResumedActivity: ActivityRecord{ad1dd68 u0 com.emchess.app/.MainActivity t9}';
const LAUNCHER_ANR_FOCUS =
  '  mCurrentFocus=Window{93126b8 u0 Application Not Responding: com.google.android.apps.nexuslauncher}\n  mFocusedApp=ActivityRecord{ad1dd68 u0 com.emchess.app/.MainActivity t9}';
const OWN_ANR_FOCUS = '  mCurrentFocus=Window{5a1c2e0 u0 Application Not Responding: com.emchess.app}\n  mFocusedApp=ActivityRecord{ad1dd68 u0 com.emchess.app/.MainActivity t9}';
const APP_FOCUS = '  mCurrentFocus=Window{1942730 u0 com.emchess.app/com.emchess.app.MainActivity}\n  mFocusedApp=ActivityRecord{ad1dd68 u0 com.emchess.app/.MainActivity t9}';
const BUTTON = { x: 540, y: 1310 };

/** A fake phone: the focus is a dialog until the way `closes` names takes it away. Every command and tap is recorded in order. */
function fakePhone(start: string, closes: 'button' | 'broadcast' | 'never', { buttonFound = true } = {}) {
  let focus = start;
  const events: string[] = [];
  return {
    events,
    probe: () => {
      events.push('probe');
      return `${APP_RESUMED}\n${focus}`;
    },
    run: (cmd: string) => {
      events.push(cmd);
      if (cmd === `input tap ${BUTTON.x} ${BUTTON.y}` && closes === 'button') focus = APP_FOCUS;
      if (cmd === CLOSE_SYSTEM_DIALOGS && closes === 'broadcast') focus = APP_FOCUS;
    },
    findAnrButton: () => {
      events.push('dump');
      return buttonFound && focus !== APP_FOCUS ? BUTTON : null;
    },
    tap: () => events.push(focus === APP_FOCUS ? 'tap reached the app' : 'tap LOST on the ANR dialog'),
  };
}

const opts = (phone: ReturnType<typeof fakePhone>, logs: string[]) => ({
  probe: phone.probe,
  run: phone.run,
  findAnrButton: phone.findAnrButton,
  pkg: PKG,
  why: 'a tap at 541,2079',
  log: (m: string) => void logs.push(m),
  sleep: async () => {},
  settleMs: 1000,
  pollMs: 500,
});

describe('reading the focus: a system ANR dialog is not the app (command #71g)', () => {
  it('the run line: the launcher ANR dialog holds the focus; before #71g it read as the app (mFocusedApp fallback)', () => {
    expect(anrFocus(LAUNCHER_ANR_FOCUS, PKG)).toEqual({
      process: 'com.google.android.apps.nexuslauncher',
      ours: false,
      title: 'Application Not Responding: com.google.android.apps.nexuslauncher',
    });
    expect(focusedPackage(LAUNCHER_ANR_FOCUS)).toBe(PKG); // the fallback that hid it: still what focusedPackage says alone
    const v = inFrontState(`${APP_RESUMED}\n${LAUNCHER_ANR_FOCUS}`, PKG);
    expect(v.state).toBe('anr');
    expect(v.focused).toBe('com.google.android.apps.nexuslauncher');
    expect(v.why).toBe('an ANR dialog of com.google.android.apps.nexuslauncher holds the input focus');
  });
  it("the app's own dialog (and a process of the app) is ours; an unreadable owner is never someone else's; a normal window is no ANR", () => {
    expect(anrFocus(OWN_ANR_FOCUS, PKG)?.ours).toBe(true);
    expect(anrFocus('  mCurrentFocus=Window{1 u0 Application Not Responding: com.emchess.app:remote}', PKG)?.ours).toBe(true);
    expect(anrFocus("  mCurrentFocus=Window{2 u0 Launcher isn't responding}", PKG)).toEqual({ process: null, ours: null, title: "Launcher isn't responding" });
    expect(anrFocus(APP_FOCUS, PKG)).toBe(null);
    expect(anrFocus('  mCurrentFocus=null', PKG)).toBe(null);
    expect(inFrontState(`${APP_RESUMED}\n${APP_FOCUS}`, PKG).state).toBe('front');
  });
  it('the 2-hour LAST ANR copy of a full `dumpsys window` is never read as the current dialog', () => {
    const full = `WINDOW MANAGER LAST ANR (dumpsys window lastanr)\n  Last ANR continued\nWINDOW MANAGER DISPLAY CONTENTS (dumpsys window displays)\n${LAUNCHER_ANR_FOCUS}\nWINDOW MANAGER POLICY STATE (dumpsys window policy)\n${APP_FOCUS}`;
    expect(anrFocus(full, PKG)).toBe(null);
  });
});

describe('prevent: system error / ANR dialogs off, read back (command #71g)', () => {
  function settingsPhone({ honours }: { honours: boolean }) {
    const store = new Map<string, string>([['global hide_error_dialogs', 'null'], ['secure anr_show_background', 'null']]);
    const runs: string[] = [];
    return {
      runs,
      run: (cmd: string) => {
        runs.push(cmd);
        const put = /^settings put (\w+) (\w+) (\S+)$/.exec(cmd);
        if (put && honours) store.set(`${put[1]} ${put[2]}`, put[3]);
        const get = /^settings get (\w+) (\w+)$/.exec(cmd);
        if (get) return `${store.get(`${get[1]} ${get[2]}`) ?? 'null'}\r\n`;
        if (cmd === SHOW_DIALOGS_PROBE) return honours ? '  mShowDialogs=false\n' : '  mShowDialogs=true\n';
        return '';
      },
    };
  }
  it('both settings are put, read back and printed in ONE EVIDENCE line with the system mShowDialogs', () => {
    const phone = settingsPhone({ honours: true });
    const logs: string[] = [];
    const out = applyNoErrorDialogs({ run: phone.run, log: (m: string) => void logs.push(m) });
    expect(NO_ERROR_DIALOG_SETTINGS).toEqual([
      { ns: 'global', key: 'hide_error_dialogs', value: '1' },
      { ns: 'secure', key: 'anr_show_background', value: '0' },
    ]);
    expect(phone.runs).toEqual([
      'settings put global hide_error_dialogs 1',
      'settings get global hide_error_dialogs',
      'settings put secure anr_show_background 0',
      'settings get secure anr_show_background',
      'dumpsys activity processes | grep -m1 -E "mShowDialogs"',
    ]);
    expect(out.ok).toBe(true);
    expect(out.showDialogs).toBe('false');
    expect(logs).toEqual([
      '  EVIDENCE system error/ANR dialogs OFF: global hide_error_dialogs=1 (wanted 1), secure anr_show_background=0 (wanted 0); the system\'s mShowDialogs=false',
    ]);
  });
  it('a phone that did not take the setting is printed as NOT confirmed (never claimed off); a failing shell never throws', () => {
    const logs: string[] = [];
    const out = applyNoErrorDialogs({ run: settingsPhone({ honours: false }).run, log: (m: string) => void logs.push(m) });
    expect(out.ok).toBe(false);
    expect(logs[0]).toContain('EVIDENCE system error/ANR dialogs NOT confirmed off: global hide_error_dialogs=null (wanted 1)');
    const broken = applyNoErrorDialogs({
      run: () => {
        throw new Error('adb gone');
      },
    });
    expect(broken).toMatchObject({ ok: false, showDialogs: null });
    expect(broken.settings.map((s) => s.read)).toEqual(['?', '?']);
  });
});

describe('recover: the launcher ANR dialog is closed before a tap (command #71g)', () => {
  it('the run: dialog over the app -> its own "Close app" button -> the focus moves to the app -> the tap reaches the app; one "launcher ANR dialog closed" line; never HOME', async () => {
    const phone = fakePhone(LAUNCHER_ANR_FOCUS, 'button');
    const logs: string[] = [];
    const out = await waitInFront(opts(phone, logs));
    phone.tap();
    expect(out).toMatchObject({ ok: true, fixes: 0, stop: null });
    expect(out.anrClosed).toMatchObject({ tries: 1, onApp: true });
    expect(phone.events).toEqual(['probe', 'dump', 'input tap 540 1310', 'probe', 'tap reached the app']);
    expect(phone.events.some((e) => e.startsWith('input keyevent'))).toBe(false);
    expect(ANR_CLOSE_BUTTON).toEqual({ id: 'aerr_close', text: 'Close app' });
    expect(logs).toEqual([
      '  EVIDENCE launcher ANR dialog closed before a tap at 541,2079: by its own "Close app" button at 540,1310 (try 1 of 3); the focus is now com.emchess.app (com.emchess.app: moved to the app)',
    ]);
  });
  it('no button in the dump -> the system close-dialogs broadcast; the focus is verified on the app', async () => {
    const phone = fakePhone(LAUNCHER_ANR_FOCUS, 'broadcast', { buttonFound: false });
    const logs: string[] = [];
    const out = await waitInFront(opts(phone, logs));
    expect(out.ok).toBe(true);
    expect(CLOSE_SYSTEM_DIALOGS).toBe('am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS');
    expect(phone.events).toEqual(['probe', 'dump', 'am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS', 'probe']);
    expect(logs[0]).toContain('launcher ANR dialog closed before a tap at 541,2079: by the system close-dialogs broadcast (try 1 of 3)');
  });
  it('a button that does nothing -> the broadcast on try 2 closes it', async () => {
    const phone = fakePhone(LAUNCHER_ANR_FOCUS, 'broadcast');
    const logs: string[] = [];
    const out = await waitInFront(opts(phone, logs));
    expect(out.ok).toBe(true);
    expect(phone.events.filter((e) => e !== 'probe')).toEqual(['dump', 'input tap 540 1310', CLOSE_SYSTEM_DIALOGS]);
    expect(logs[0]).toContain('after try 1 (its own "Close app" button at 540,1310)');
    expect(logs[1]).toContain('(try 2 of 3)');
  });
  it('a dialog that 3 tries do not close stops the slice LOUDLY (AnrDialogNotClosedError, a slice stop); still never HOME; the tap never happens', async () => {
    const phone = fakePhone(LAUNCHER_ANR_FOCUS, 'never');
    const logs: string[] = [];
    const out = await waitInFront(opts(phone, logs));
    expect(ANR_CLOSE_TRIES).toBe(3);
    expect(out.ok).toBe(false);
    expect(out.stop).toBeInstanceOf(AnrDialogNotClosedError);
    expect(out.stop?.message).toBe(
      'ANR DIALOG NEVER CLOSED before a tap at 541,2079: 3 tries and an ANR dialog of com.google.android.apps.nexuslauncher holds the input focus - every tap would go to it; the slice stops here',
    );
    expect(isSliceStop(out.stop)).toBe(true);
    expect(phone.events.filter((e) => e !== 'probe')).toEqual(['dump', 'input tap 540 1310', CLOSE_SYSTEM_DIALOGS, 'dump', 'input tap 540 1310']);
    expect(phone.events.some((e) => e.startsWith('input keyevent'))).toBe(false);
    expect(logs.at(-1)).toBe('  EVIDENCE ANR dialog NOT closed before a tap at 541,2079: 3 tries, an ANR dialog of com.google.android.apps.nexuslauncher holds the input focus');
  });
});

describe("the app's OWN ANR is an APP failure, never closed (command #71g)", () => {
  it('the dialog names com.emchess.app: nothing is run on the phone, the slice stops with AppNotRespondingError', async () => {
    const phone = fakePhone(OWN_ANR_FOCUS, 'button');
    const logs: string[] = [];
    const out = await waitInFront(opts(phone, logs));
    expect(out.ok).toBe(false);
    expect(out.stop).toBeInstanceOf(AppNotRespondingError);
    expect(out.stop?.message).toBe(
      'APP NOT RESPONDING before a tap at 541,2079: the system ANR dialog "Application Not Responding: com.emchess.app" names the app itself - an APP failure, reported and not closed; the slice stops here',
    );
    expect(isSliceStop(out.stop)).toBe(true);
    expect(phone.events).toEqual(['probe']); // no dump, no button, no broadcast, no bring-to-front
    expect(logs).toEqual(['  EVIDENCE APP NOT RESPONDING before a tap at 541,2079: the focus is the system dialog "Application Not Responding: com.emchess.app" (the app itself): an APP failure, not closed']);
  });
  it("an ANR dialog whose owner cannot be read is not closed either; the app's own dialog appearing after a closed launcher one is reported too", async () => {
    const unknown = fakePhone("  mCurrentFocus=Window{2 u0 Launcher isn't responding}", 'button');
    const a = await waitInFront(opts(unknown, []));
    expect(a.stop).toBeInstanceOf(AppNotRespondingError);
    expect(a.stop?.message).toContain('has an owner that cannot be read');
    expect(unknown.events).toEqual(['probe']);
    // launcher dialog closed by the button, and under it the APP's own dialog
    let focus = LAUNCHER_ANR_FOCUS;
    const runs: string[] = [];
    const b = await waitInFront({
      ...opts(fakePhone(LAUNCHER_ANR_FOCUS, 'never'), []),
      probe: () => `${APP_RESUMED}\n${focus}`,
      run: (c: string) => {
        runs.push(c);
        focus = OWN_ANR_FOCUS;
      },
      findAnrButton: () => BUTTON,
    });
    expect(b.stop).toBeInstanceOf(AppNotRespondingError);
    expect(runs).toEqual(['input tap 540 1310']);
  });
  it('isSliceStop: the three slice-stopping errors, nothing else; goHome re-throws them', async () => {
    const own = new AppNotRespondingError('x', { process: PKG, ours: true, title: 'Application Not Responding: com.emchess.app' });
    expect(own.name).toBe('AppNotRespondingError');
    expect(isSliceStop(own)).toBe(true);
    expect(isSliceStop(new FocusNeverFixedError(3, 'x', { state: 'background', resumed: PKG, focused: 'l', why: 'w' }))).toBe(true);
    expect(isSliceStop(new Error('adb gone'))).toBe(false);
    expect(isSliceStop(null)).toBe(false);
    const HOME = [{ index: 0, parent: -1, depth: 0, text: 'Home', desc: '', id: '', cls: 'android.widget.TextView', pkg: PKG, bounds: { x1: 0, y1: 2300, x2: 200, y2: 2400, w: 200, h: 100, cx: 100, cy: 2350 }, clickable: true, enabled: true, scrollable: false, password: false, selected: false, checked: false }];
    const verbs = { current: async () => HOME, read: async () => HOME, tap: () => {}, relaunch: async () => {}, waitHome: async () => {}, sleep: async () => {} };
    await expect(
      goHome({
        ...verbs,
        ensureApp: async () => {
          throw own;
        },
      }),
    ).rejects.toBe(own);
  });
});

describe('wiring (source scans, command #71g)', () => {
  const root = join(__dirname, '../../../scripts/android');
  const e2e = readFileSync(join(root, 'e2e.mjs'), 'utf8');
  const smoke = readFileSync(join(root, 'smoke.mjs'), 'utf8');
  const device = readFileSync(join(root, 'lib/device.mjs'), 'utf8');
  const goHomeSrc = readFileSync(join(root, 'lib/goHome.mjs'), 'utf8');
  const shell = readFileSync(join(root, 'run-on-emulator.sh'), 'utf8');
  it('the dialogs are turned off at boot (printed back), at the smoke start and at every slice start', () => {
    expect(shell).toMatch(/adb shell settings put global hide_error_dialogs 1 \|\| true\nadb shell settings put secure anr_show_background 0 \|\| true\necho "\[run\] error dialogs: global hide_error_dialogs=\$\(adb shell settings get global hide_error_dialogs/);
    expect(shell.indexOf('hide_error_dialogs 1')).toBeLessThan(shell.indexOf('node scripts/android/smoke.mjs'));
    expect(smoke).toMatch(/dev\.applyProfile\(PROFILES\.large\);\n {2}dev\.preventErrorDialogs\(\);/);
    expect(e2e).toMatch(/dev\.applyProfile\(profile\);\n[^\n]*\n {2}dev\.preventErrorDialogs\(\);/);
    expect(device).toMatch(/return applyNoErrorDialogs\(\{ run: \(cmd\) => this\.sh\(cmd/);
  });
  it('every focus check can close the dialog (a fresh dump finds "Close app") and throws a slice stop; scenario and goHome re-throw it', () => {
    expect(device).toMatch(/findAnrButton: \(\) => this\.findAnrButton\(\),\n {4}\}\);\n[^\n]*\n {4}if \(out\.stop\) throw out\.stop;/);
    expect(device).toMatch(/findOne\(nodes, \{ id: ANR_CLOSE_BUTTON\.id \}\) \?\? findOne\(nodes, \{ text: ANR_CLOSE_BUTTON\.text, ci: true \}\)/);
    expect(e2e).toMatch(/if \(isSliceStop\(e\)\) throw e;/);
    expect(goHomeSrc).toMatch(/if \(isSliceStop\(e\)\) throw e;/);
    expect(device).not.toMatch(/keyevent (3|KEYCODE_HOME)/);
  });
});
