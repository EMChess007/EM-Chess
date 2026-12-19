import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FOCUS_PROBE,
  FOCUS_UNFIXED_LIMIT,
  FocusNeverFixedError,
  IN_FRONT_PROBE,
  bringToFrontCommand,
  focusSignature,
  focusedPackage,
  foregroundState,
  inFrontState,
  nextFocusState,
  resumedPackages,
  waitInFront,
  withoutLastAnr,
} from '../../../scripts/android/lib/foreground.mjs';
import { goHome, isHome } from '../../../scripts/android/lib/goHome.mjs';
import { gameOverShown } from '../../../scripts/android/lib/checks.mjs';

/**
 * Command #67b (PR #51 head 6e6980f, job 136821419780, slice small-screens-2). (1) After "screen more-diagnostics" the launcher held the focus (mCurrentFocus = NexusLauncherActivity) and the three
 * toHome "Home" tab taps went to the Android home screen; the driver now asks which activity is RESUMED and brings the app's own task back first. (2) "bughouse-game-single" was photographed
 * 196 s into a 3-minute game: a FINISHED game (result card, "Rematch") is never judged as a piece check.
 */
const PKG = 'com.emchess.app';
// the lines as the run printed them
const APP_RESUMED = '  topResumedActivity=ActivityRecord{c7899bc u0 com.emchess.app/.MainActivity t10}\n    mResumedActivity: ActivityRecord{c7899bc u0 com.emchess.app/.MainActivity t10}';
const LAUNCHER_RESUMED = '  topResumedActivity=ActivityRecord{4498c3c u0 com.google.android.apps.nexuslauncher/.NexusLauncherActivity t7}';
const DIALOG_RESUMED = '  topResumedActivity=ActivityRecord{1a2b3c u0 com.google.android.permissioncontroller/.GrantPermissionsActivity t12}';

describe('foregroundState', () => {
  it('reads the resumed package from the dumpsys lines of the run', () => {
    expect(resumedPackages(APP_RESUMED)).toEqual(['com.emchess.app', 'com.emchess.app']);
    expect(resumedPackages(LAUNCHER_RESUMED)).toEqual(['com.google.android.apps.nexuslauncher']);
  });
  it('the app resumed = front; the launcher resumed = background; a system permission prompt = front; nothing readable = unknown (never acted on)', () => {
    expect(foregroundState(APP_RESUMED, PKG)).toEqual({ state: 'front', resumed: 'com.emchess.app' });
    expect(foregroundState(LAUNCHER_RESUMED, PKG)).toEqual({ state: 'background', resumed: 'com.google.android.apps.nexuslauncher' });
    expect(foregroundState(DIALOG_RESUMED, PKG).state).toBe('front');
    expect(foregroundState('', PKG)).toEqual({ state: 'unknown', resumed: null });
    expect(foregroundState(undefined, PKG).state).toBe('unknown');
  });
  it('brings the EXISTING task to the front with the launcher intent (no force-stop, no new process)', () => {
    expect(bringToFrontCommand(PKG)).toBe('am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n com.emchess.app/.MainActivity');
    expect(bringToFrontCommand(PKG)).not.toMatch(/force-stop|pm clear/);
  });
});

/**
 * Command #68b (PR #52 head dd012a3, job 136908537492, slice large-touch): the first tap ("More", 16:33:19) was lost with the launcher holding the INPUT FOCUS while the app was the RESUMED
 * activity (16:33:41). Resumed alone is not "in front".
 */
const LAUNCHER_FOCUS =
  '  mCurrentFocus=Window{9df87c6 u0 com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity}\n  mFocusedApp=ActivityRecord{a417995 u0 com.google.android.apps.nexuslauncher/.NexusLauncherActivity t7}';
const APP_FOCUS = '  mCurrentFocus=Window{5e1f2a u0 com.emchess.app/com.emchess.app.MainActivity}\n  mFocusedApp=ActivityRecord{40cafaa u0 com.emchess.app/.MainActivity t9}';
const RUN_RESUMED = '  topResumedActivity=ActivityRecord{40cafaa u0 com.emchess.app/.MainActivity t9}';

describe('inFrontState: resumed AND focused (command #68b)', () => {
  it('reads the focused package from mCurrentFocus, else mFocusedApp; null / packageless windows read as nothing', () => {
    expect(focusedPackage(LAUNCHER_FOCUS)).toBe('com.google.android.apps.nexuslauncher');
    expect(focusedPackage(APP_FOCUS)).toBe('com.emchess.app');
    expect(focusedPackage('  mCurrentFocus=null\n  mFocusedApp=ActivityRecord{40cafaa u0 com.emchess.app/.MainActivity t9}')).toBe('com.emchess.app');
    expect(focusedPackage('  mCurrentFocus=Window{1 u0 NotificationShade}')).toBe(null);
    expect(focusedPackage('')).toBe(null);
  });
  it('the run: the app resumed + the launcher focused = NOT in front', () => {
    const v = inFrontState(`${RUN_RESUMED}\n${LAUNCHER_FOCUS}`, PKG);
    expect(v.state).toBe('background');
    expect(v.resumed).toBe('com.emchess.app');
    expect(v.focused).toBe('com.google.android.apps.nexuslauncher');
    expect(v.why).toBe('com.google.android.apps.nexuslauncher holds the input focus while com.emchess.app is resumed');
  });
  it('resumed + focused = front; the keyboard or a system prompt holding the focus = front; an unreadable focus never blocks; the launcher resumed = background', () => {
    expect(inFrontState(`${RUN_RESUMED}\n${APP_FOCUS}`, PKG).state).toBe('front');
    expect(inFrontState(`${RUN_RESUMED}\n  mCurrentFocus=Window{2 u0 com.google.android.inputmethod.latin/x.Ime}`, PKG).state).toBe('front');
    expect(inFrontState(`${RUN_RESUMED}\n  mCurrentFocus=Window{2 u0 com.android.systemui/x.Dialog}`, PKG).state).toBe('front');
    expect(inFrontState(RUN_RESUMED, PKG).state).toBe('front');
    expect(inFrontState(`${LAUNCHER_RESUMED}\n${LAUNCHER_FOCUS}`, PKG).state).toBe('background');
    expect(inFrontState('', PKG).state).toBe('unknown');
  });
  it('the probe asks for the resumed AND the focus lines in one shell call', () => {
    expect(IN_FRONT_PROBE).toContain('topResumedActivity');
    expect(IN_FRONT_PROBE).toContain('mCurrentFocus|mFocusedApp');
  });
});

/**
 * Command #71f (PR #56 head c98177d, every slice, 16 - 84 times each): the launcher "held the focus" from the first check of the slice to the last and no bring-to-front ever moved it, because
 * the probe read the "WINDOW MANAGER LAST ANR" copy that a plain `dumpsys window` prints FIRST (AOSP android14 WindowManagerService.doDump -> dumpLastANRLocked; saveANRStateLocked keeps a
 * dumpDisplayContents copy for 2 hours). The lines below are the run's own (large-touch 07:07:33 / online 07:07:07): the stale launcher pair, then the CURRENT app pair.
 */
const RUN_OLD_PROBE_FOCUS =
  '  mCurrentFocus=Window{d5fbd98 u0 com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity}\n  mFocusedApp=ActivityRecord{a9c195 u0 com.google.android.apps.nexuslauncher/.NexusLauncherActivity t7}\n  mCurrentFocus=Window{3b599ad u0 com.emchess.app/com.emchess.app.MainActivity}\n  mFocusedApp=ActivityRecord{c66ed82 u0 com.emchess.app/.MainActivity t10}';
/** The same state as a full `dumpsys window` prints it (headers as in AOSP android14): the LAST ANR section with its own DISPLAY CONTENTS copy, then the real sections. */
const FULL_DUMP_WITH_ANR = [
  'WINDOW MANAGER LAST ANR (dumpsys window lastanr)',
  '  ANR time: Dec 19, 2026 6:41:02 AM',
  '  Application at fault: com.google.android.apps.nexuslauncher',
  'Last ANR continued',
  'WINDOW MANAGER DISPLAY CONTENTS (dumpsys window displays)',
  '  mCurrentFocus=Window{d5fbd98 u0 com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity}',
  '  mFocusedApp=ActivityRecord{a9c195 u0 com.google.android.apps.nexuslauncher/.NexusLauncherActivity t7}',
  '',
  'WINDOW MANAGER POLICY STATE (dumpsys window policy)',
  'WINDOW MANAGER DISPLAY CONTENTS (dumpsys window displays)',
  '  mCurrentFocus=Window{3b599ad u0 com.emchess.app/com.emchess.app.MainActivity}',
  '  mFocusedApp=ActivityRecord{c66ed82 u0 com.emchess.app/.MainActivity t10}',
].join('\n');
const RUN_APP_RESUMED = '  topResumedActivity=ActivityRecord{c66ed82 u0 com.emchess.app/.MainActivity t10}';

describe('the focus is read from the CURRENT display contents, never the LAST ANR copy (command #71f)', () => {
  it('the probe asks `dumpsys window displays` (no LAST ANR section); no plain `dumpsys window |` is left in the harness', () => {
    expect(FOCUS_PROBE).toBe('dumpsys window displays | grep -E "mCurrentFocus|mFocusedApp" | head -4');
    expect(IN_FRONT_PROBE.endsWith(FOCUS_PROBE)).toBe(true);
    for (const file of ['e2e.mjs', 'lib/device.mjs', 'lib/foreground.mjs']) {
      const src = readFileSync(join(__dirname, '../../../scripts/android', file), 'utf8');
      expect(src, file).not.toMatch(/dumpsys window \|/);
    }
  });
  it('the proof pair: the old probe\'s text reads the stale launcher (the run\'s verdict), the current section alone reads the app', () => {
    expect(inFrontState(`${RUN_APP_RESUMED}\n${RUN_OLD_PROBE_FOCUS}`, PKG).state).toBe('background');
    const current = RUN_OLD_PROBE_FOCUS.split('\n').slice(2).join('\n'); // what `dumpsys window displays` prints: the current pair only
    expect(inFrontState(`${RUN_APP_RESUMED}\n${current}`, PKG)).toMatchObject({ state: 'front', focused: PKG });
  });
  it('a full dump with a LAST ANR section: the section (and the DISPLAY CONTENTS copy inside it) is skipped', () => {
    expect(focusedPackage(FULL_DUMP_WITH_ANR)).toBe(PKG);
    expect(withoutLastAnr(FULL_DUMP_WITH_ANR)).not.toContain('d5fbd98');
    expect(withoutLastAnr(APP_FOCUS)).toBe(APP_FOCUS);
    expect(inFrontState(`${RUN_APP_RESUMED}\n${FULL_DUMP_WITH_ANR}`, PKG).state).toBe('front');
  });
  it('the signature names the resumed record and the focused window token, from the current state', () => {
    expect(focusSignature(`${RUN_APP_RESUMED}\n${FULL_DUMP_WITH_ANR}`)).toBe('ActivityRecord{c66ed82 u0 com.emchess.app/.MainActivity t10} | Window{3b599ad');
    expect(focusSignature('')).toBe('? | ?');
  });
});

/** A fake phone for waitInFront: `focusFixedBy` = what the launcher intent does ('intent' = it moves the focus to the app, 'nothing' = the phone answers exactly the same, 'elsewhere' = the
 * focus moves to a browser and the second intent fixes it). Any HOME key is recorded as 'home' (it must never be sent: HOME itself sends the app to the background). */
function fakePhone(focusFixedBy: 'intent' | 'nothing' | 'elsewhere') {
  let focus = LAUNCHER_FOCUS;
  let brings = 0;
  const events: string[] = [];
  return {
    events,
    probe: () => {
      events.push('probe');
      return `${RUN_RESUMED}\n${focus}`;
    },
    run: (cmd: string) => {
      events.push(cmd.startsWith('input keyevent') ? 'home' : 'bring');
      if (cmd.startsWith('input keyevent')) return;
      brings++;
      if (focusFixedBy === 'intent') focus = APP_FOCUS;
      if (focusFixedBy === 'elsewhere') focus = brings === 1 ? '  mCurrentFocus=Window{77 u0 com.android.chrome/x.Main}' : APP_FOCUS;
    },
    tap: () => {
      events.push(focus === APP_FOCUS ? 'tap reached the app' : 'tap LOST on the launcher');
    },
  };
}

describe('waitInFront: the focus is fixed before the first tap (command #68b)', () => {
  it('the run: app resumed + launcher focused -> brought to the front, waited on, then the first tap reaches the app; one EVIDENCE line', async () => {
    const phone = fakePhone('intent');
    const logs: string[] = [];
    const out = await waitInFront({ probe: phone.probe, run: phone.run, pkg: PKG, why: 'the slice start', log: (m: string) => void logs.push(m), sleep: async () => {} });
    phone.tap();
    expect(out.ok).toBe(true);
    expect(out.fixes).toBe(1);
    expect(phone.events).toEqual(['probe', 'bring', 'probe', 'tap reached the app']);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('EVIDENCE in front before the slice start: yes');
    expect(logs[0]).toContain('at first: com.google.android.apps.nexuslauncher holds the input focus while com.emchess.app is resumed');
  });
  it('(command #71f) a bring-to-front that changed NOTHING is not repeated, and no HOME key is ever sent; the line says the focus did NOT move', async () => {
    const phone = fakePhone('nothing');
    const logs: string[] = [];
    const out = await waitInFront({ probe: phone.probe, run: phone.run, pkg: PKG, why: 'x', log: (m: string) => void logs.push(m), sleep: async () => {}, tries: 3, settleMs: 1000, pollMs: 500 });
    expect(out).toMatchObject({ ok: false, fixes: 1, moved: false, skipped: false });
    expect(phone.events.filter((e) => e !== 'probe')).toEqual(['bring']);
    expect(phone.events).toHaveLength(4); // the first read + one bring + two polls of the settle wait: ~1 s here, not 3 x (bring + 6 s)
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain(': NO (');
    expect(logs[0]).toContain('1 bring-to-front(s); the focus did NOT move (the phone answered exactly the same: not tried again)');
  });
  it('a focus that MOVED but not to the app gets one more bring-to-front (bounded by `tries`); still never HOME', async () => {
    const phone = fakePhone('elsewhere');
    const logs: string[] = [];
    const out = await waitInFront({ probe: phone.probe, run: phone.run, pkg: PKG, why: 'x', log: (m: string) => void logs.push(m), sleep: async () => {}, settleMs: 1000, pollMs: 500 });
    expect(out).toMatchObject({ ok: true, fixes: 2, moved: true });
    expect(phone.events.filter((e) => e !== 'probe')).toEqual(['bring', 'bring']);
    expect(logs[0]).toContain('2 bring-to-front(s); the focus MOVED');
  });
  it('the same answer as the last unfixed check (`stuck`): reported at once with ONE probe, no bring-to-front, no wait', async () => {
    const phone = fakePhone('nothing');
    const first = await waitInFront({ probe: phone.probe, run: phone.run, pkg: PKG, why: 'a', sleep: async () => {}, settleMs: 1000, pollMs: 500 });
    phone.events.length = 0;
    const logs: string[] = [];
    let slept = 0;
    const again = await waitInFront({ probe: phone.probe, run: phone.run, pkg: PKG, why: 'b', log: (m: string) => void logs.push(m), sleep: async () => void slept++, stuck: first.signature });
    expect(again).toMatchObject({ ok: false, fixes: 0, skipped: true });
    expect(phone.events).toEqual(['probe']);
    expect(slept).toBe(0);
    expect(logs[0]).toContain('no bring-to-front this time');
    // a DIFFERENT answer is tried again
    const other = await waitInFront({ probe: phone.probe, run: phone.run, pkg: PKG, why: 'c', sleep: async () => {}, settleMs: 1000, pollMs: 500, stuck: 'something else' });
    expect(other.fixes).toBe(1);
  });
  it('a slice whose focus is never fixed stops LOUDLY at the third check in a row; a fixed or front check resets the count', () => {
    const bad = { ok: false, signature: 's', verdict: { state: 'background', resumed: PKG, focused: 'com.google.android.apps.nexuslauncher', why: 'launcher focused' } } as const;
    const good = { ok: true, signature: 't', verdict: { state: 'front', resumed: PKG, focused: PKG, why: 'resumed and focused' } } as const;
    let s = nextFocusState({ unfixed: 0, stuck: null }, bad, 'a');
    expect(s).toEqual({ unfixed: 1, stuck: 's', stop: null });
    s = nextFocusState(s, bad, 'b');
    expect(s.stop).toBe(null);
    const third = nextFocusState(s, bad, 'scenario "x"');
    expect(third.stop).toBeInstanceOf(FocusNeverFixedError);
    expect(third.stop?.name).toBe('FocusNeverFixedError');
    expect(third.stop?.message).toContain('FOCUS NEVER FIXED: 3 checks in a row');
    expect(third.stop?.message).toContain('before scenario "x": launcher focused');
    expect(FOCUS_UNFIXED_LIMIT).toBe(3);
    expect(nextFocusState(s, good, 'c')).toEqual({ unfixed: 0, stuck: null, stop: null });
  });
  it('already in front: nothing is run; the EVIDENCE line is printed only when asked (slice start / scenario), silent for a plain tap', async () => {
    const logs: string[] = [];
    const runs: string[] = [];
    const quiet = await waitInFront({ probe: () => `${RUN_RESUMED}\n${APP_FOCUS}`, run: (c: string) => void runs.push(c), pkg: PKG, why: 'a tap', log: (m: string) => void logs.push(m), sleep: async () => {} });
    expect(quiet).toMatchObject({ ok: true, fixes: 0 });
    expect(logs).toEqual([]);
    await waitInFront({ probe: () => `${RUN_RESUMED}\n${APP_FOCUS}`, run: (c: string) => void runs.push(c), pkg: PKG, why: 'scenario "x"', log: (m: string) => void logs.push(m), sleep: async () => {}, evidence: true });
    expect(runs).toEqual([]);
    expect(logs[0]).toContain('EVIDENCE in front before scenario "x": yes (resumed and focused');
  });
  it('a failing probe is "unknown": never acted on, never thrown', async () => {
    const runs: string[] = [];
    const out = await waitInFront({ probe: () => { throw new Error('adb gone'); }, run: (c: string) => void runs.push(c), pkg: PKG, why: 'x', sleep: async () => {} });
    expect(out).toMatchObject({ ok: true, fixes: 0 });
    expect(runs).toEqual([]);
  });
});

type Box = [number, number, number, number];
const node = (text: string, [x1, y1, x2, y2]: Box, id = '') => ({ text, desc: '', id, cls: 'android.widget.TextView', pkg: PKG, bounds: { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1, cx: Math.round((x1 + x2) / 2), cy: Math.round((y1 + y2) / 2) } });
const TAB_BAR = [node('Home', [54, 1209, 126, 1248]), node('Puzzles', [216, 1209, 324, 1248]), node('Analysis', [391, 1209, 509, 1248]), node('More', [594, 1209, 666, 1248])];
const HOME = [node('EM-Chess', [20, 60, 300, 120]), node('Play', [300, 288, 421, 362]), ...TAB_BAR];
const MORE = [node('View Achievements', [40, 100, 680, 160]), node('Diagnostics', [272, 1003, 449, 1044]), ...TAB_BAR];
const DIAGNOSTICS = [node('‹ Back', [42, 108, 162, 150]), node('Diagnostic Log', [200, 108, 520, 150])];

describe('goHome with the app in the background (the launcher focused)', () => {
  it('brings the app back WITHOUT tab taps when its task was on Home, and says so', async () => {
    let t = 0;
    let front = false;
    const taps: string[] = [];
    const logs: string[] = [];
    const out = await goHome({
      current: async () => HOME, // uiautomator still showed the app's last frame while the launcher had the focus (the run's trees had the tab bar)
      read: async () => HOME,
      tap: (x: number, y: number) => void taps.push(`${x},${y}`),
      ensureApp: async () => {
        if (front) return false;
        front = true;
        return true;
      },
      relaunch: async () => {
        throw new Error('no relaunch expected');
      },
      waitHome: async () => {},
      now: () => t,
      sleep: async (ms: number) => void (t += ms),
      log: (m: string) => void logs.push(m),
    });
    expect(out).toEqual({ how: 'front', tabTaps: 0, backTaps: 0, broughtBack: 1 });
    expect(taps).toEqual([]);
    expect(logs.some((l) => l.includes('the app was in the background'))).toBe(true);
  });
  it('(command #71f) a FocusNeverFixedError from the check stops goHome (never swallowed); any other failure of the check is still ignored', async () => {
    const verbs = (ensureApp: () => Promise<boolean>) => ({
      current: async () => HOME,
      read: async () => HOME,
      tap: () => {},
      ensureApp,
      relaunch: async () => {},
      waitHome: async () => {},
      sleep: async () => {},
    });
    const stop = new FocusNeverFixedError(3, 'toHome', { state: 'background', resumed: PKG, focused: 'com.google.android.apps.nexuslauncher', why: 'launcher focused' });
    await expect(goHome(verbs(async () => { throw stop; }))).rejects.toBe(stop);
    await expect(goHome(verbs(async () => { throw new Error('adb gone'); }))).resolves.toMatchObject({ how: 'already' });
  });
  it('brought back onto More, it then taps the Home tab ONCE (the tap reaches the app, not the launcher)', async () => {
    let t = 0;
    let screen = MORE;
    let front = false;
    const taps: string[] = [];
    const out = await goHome({
      current: async () => screen,
      read: async () => screen,
      tap: (x: number, y: number) => {
        taps.push(`${x},${y}`);
        if (!front) return; // a tab tap with the launcher focused is lost (the run)
        if (y >= 1200 && x < 130) screen = HOME;
      },
      ensureApp: async () => (front ? false : ((front = true), true)),
      relaunch: async () => {
        throw new Error('no relaunch expected');
      },
      waitHome: async () => {},
      now: () => t,
      sleep: async (ms: number) => void (t += ms),
    });
    expect(out).toEqual({ how: 'tab', tabTaps: 1, backTaps: 0, broughtBack: 1 });
    expect(taps).toEqual(['90,1229']);
    expect(isHome(screen)).toBe(true);
  });
  it('a bring-to-front that never holds is bounded: after frontTries it falls back to starting the app afresh', async () => {
    let t = 0;
    let relaunched = 0;
    const out = await goHome({
      current: async () => MORE,
      read: async () => MORE,
      tap: () => {},
      ensureApp: async () => true,
      relaunch: async () => void relaunched++,
      waitHome: async () => {},
      now: () => t,
      sleep: async (ms: number) => void (t += ms),
      tabTries: 1,
      tabBudgetMs: 1000,
    });
    expect(out.broughtBack).toBe(2);
    expect(out.how).toBe('relaunch');
    expect(relaunched).toBe(1);
  });
});

describe('goHome taps a back link ONCE while its screen is still leaving (the run tapped "‹ Back" twice, 10:59:53 and 10:59:59)', () => {
  it('Diagnostics answers its "‹ Back" late (two more reads of its last frame): one back tap, then the Home tab', async () => {
    let t = 0;
    let screen = DIAGNOSTICS;
    let staleReads = 0;
    const taps: string[] = [];
    const read = async () => {
      if (staleReads > 0) {
        staleReads--;
        return DIAGNOSTICS;
      }
      return screen;
    };
    const out = await goHome({
      current: read,
      read,
      tap: (x: number, y: number) => {
        taps.push(`${x},${y}`);
        if (screen === DIAGNOSTICS && y < 200) {
          screen = MORE;
          staleReads = 2;
        } else if (y >= 1200 && x < 130) screen = HOME;
      },
      relaunch: async () => {
        throw new Error('no relaunch expected');
      },
      waitHome: async () => {},
      now: () => t,
      sleep: async (ms: number) => void (t += ms),
    });
    expect(taps).toEqual(['102,129', '90,1229']);
    expect(out).toEqual({ how: 'tab', tabTaps: 1, backTaps: 1, broughtBack: 0 });
  });
  it('a back link that never answers is tapped again only after the budget (at most backTries), then the app is started afresh', async () => {
    let t = 0;
    const taps: number[] = [];
    let relaunched = 0;
    const out = await goHome({
      current: async () => DIAGNOSTICS,
      read: async () => DIAGNOSTICS,
      tap: () => void taps.push(t),
      relaunch: async () => void relaunched++,
      waitHome: async () => {},
      now: () => t,
      sleep: async (ms: number) => void (t += ms),
    });
    // (command #67c) at most 2 taps on ONE link (backTries), each re-press after the settle (800 ms) + the 15000 ms wait for the screen to leave
    expect(out).toEqual({ how: 'relaunch', tabTaps: 0, backTaps: 2, broughtBack: 0 });
    expect(relaunched).toBe(1);
    for (let i = 1; i < taps.length; i++) expect(taps[i] - taps[i - 1]).toBeGreaterThanOrEqual(15800);
  });
});

describe('gameOverShown: a finished game is never a piece check', () => {
  it('the result card, its Rematch button or a "Play again" button = finished; a live game, an empty or unreadable tree = not', () => {
    expect(gameOverShown([node('Board A, deciding board', [0, 200, 720, 900]), node('Rematch', [100, 1000, 300, 1060], 'bughouse-rematch')])).toBe(true);
    expect(gameOverShown([node('', [0, 900, 720, 1100], 'game-over')])).toBe(true);
    expect(gameOverShown([node('Play again', [100, 1000, 300, 1060])])).toBe(true);
    expect(gameOverShown([node('Board A, deciding board', [0, 200, 720, 900]), node('Resign', [100, 1000, 300, 1060], 'bughouse-resign')])).toBe(false);
    expect(gameOverShown([])).toBe(false);
    expect(gameOverShown(null)).toBe(false);
  });
});

describe('wiring (source scans)', () => {
  const e2e = readFileSync(join(__dirname, '../../../scripts/android/e2e.mjs'), 'utf8');
  const device = readFileSync(join(__dirname, '../../../scripts/android/lib/device.mjs'), 'utf8');
  it('toHome passes the foreground check to goHome; navigation taps go through tapApp', () => {
    expect(e2e).toMatch(/ensureApp: \(\) => dev\.ensureForeground\('toHome'\)/);
    expect(device).toMatch(/tap: \(x, y\) => this\.tapApp\(x, y,/);
  });
  it('(command #68b) the check before every app tap is the focus-aware one; the slice start and every scenario wait on it; touch evidence prints the focus', () => {
    expect(device).toMatch(/async tapApp\(x, y, why = [^\n]*\) \{\n {4}await this\.ensureForeground\(why\);\n {4}this\.tap\(x, y\);/);
    expect(device).toMatch(/const out = await this\.waitInFront\(why, \{ evidence: false \}\);/);
    expect(device).toMatch(/probe: \(\) => this\.sh\(IN_FRONT_PROBE/);
    expect(device).not.toMatch(/foregroundState\(/);
    expect(e2e).toMatch(/await dev\.waitHome\(300_000\);\n {4}await dev\.waitInFront\('the slice start'\);/);
    expect(e2e).toMatch(/dev\.anyWindow = false;\n {4}await dev\.waitInFront\(`scenario "\$\{name\}"`\);/);
    expect(e2e).toMatch(/EVIDENCE touch: 2-player board: after the touches: \$\{focusNow\(dev\)\}/);
    expect(e2e).toMatch(/EVIDENCE \$\{name\}: after the drawings: \$\{focusNow\(dev\)\}/);
    expect(e2e).toMatch(/EVIDENCE \$\{name\}: focus: /);
  });
  it('(command #71f) a focus never fixed stops the slice: the device throws at the limit, `scenario` re-throws, goHome never swallows it; each drawing of the arrows check is counted', () => {
    expect(device).toMatch(/const next = nextFocusState\(this\.focusState, out, why\);\n {4}this\.focusState = \{ unfixed: next\.unfixed, stuck: next\.stuck \};\n {4}if \(next\.stop\) throw next\.stop;/);
    expect(device).toMatch(/stuck: this\.focusState\.stuck,/);
    // (command #71g) the re-throw now covers every slice-stopping error (isSliceStop: FocusNeverFixedError included, androidAnrDialog.test.ts)
    expect(e2e).toMatch(/record\(name, \[`exception: \$\{e\.message\}`\]\);\n[^\n]*\n[^\n]*\n {4}if \(isSliceStop\(e\)\) throw e;/);
    expect(e2e).toMatch(/EVIDENCE \$\{name\}: after the first drawing \(b8-c6\) the app counts/);
  });
  it('the screen check never judges a finished game and reads a live-bots tree once per try', () => {
    // (command #67e) a game judged at its start (`verdict.early`) was judged before it could end; any other screen still never judges a finished game
    expect(e2e).toMatch(/if \(verdict\.gameOver \|\| \(!verdict\.early && gameOverShown\(nodes\)\)\)/);
    expect(e2e).toMatch(/if \(live\) dev\.dumpAttempts = 1;/);
  });
});
