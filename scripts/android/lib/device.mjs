/**
 * The phone side of the Android end-to-end driver (command #29): adb, uiautomator and screencap behind a few verbs. Why adb + uiautomator and not Maestro or Detox:
 *   - it needs nothing installed beyond the SDK's own adb (Maestro is a JVM tool downloaded from a third party at run time; Detox needs a native test module in the app);
 *   - the app has no react-native-gesture-handler (and must not get one), so a driver that injects REAL touches at screen pixels - `adb shell input tap` - is exactly what a finger does,
 *     and the tests of the touch frames (command #26) need a touch at a computed pixel, not "click the element";
 *   - one process holds both the accessibility tree AND the screenshot, which the pixel checks (a black king drawn white) need and a flow language cannot express;
 *   - it is the same language as the rest of the test stack, so the judges of scripts/browser/android-matrix-pieces.mjs are reused as they are.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng } from './png.mjs';
import { extractXml, findNodes, findOne, fingerprint, locateBelow, parseHierarchy, turnedDisplay, visibleWords } from './hierarchy.mjs';
import { gearIssues, PACKAGE, SCROLL_SWIPE_SHARE } from './checks.mjs';
import { ANR_CLOSE_BUTTON, IN_FRONT_PROBE, applyNoErrorDialogs, nextFocusState, waitInFront } from './foreground.mjs';
import { locate, tapAndVerify, waitBudgets, waitSettled } from './settledTap.mjs';
import { reachTarget, tapTrouble } from './tapTarget.mjs';
import { idleStateEvidence } from './idleStateEvidence.mjs';

/** How many "could not get idle state" failures print the Bughouse clock evidence next to them (command #69). */
export const IDLE_EVIDENCE_LINES = 12;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The two phones of the checks: a small one at a large font, and a big one at the normal font. wm size is in pixels; the density gives the dp. */
export const PROFILES = {
  small: { id: 'small', title: '360x640 dp at font scale 1.3', size: '720x1280', density: 320, fontScale: 1.3 },
  large: { id: 'large', title: 'large phone at font scale 1.0', size: null, density: null, fontScale: 1.0 },
};

export class Device {
  constructor({ outDir, serial = process.env.ANDROID_SERIAL, log = console.log }) {
    this.outDir = outDir;
    this.serial = serial;
    this.log = log;
    this.counter = 0;
    this.last = { nodes: [], xml: '' };
    mkdirSync(outDir, { recursive: true });
  }

  adb(args, { timeout = 60_000, binary = false } = {}) {
    const full = this.serial ? ['-s', this.serial, ...args] : args;
    return execFileSync('adb', full, { timeout, encoding: binary ? 'buffer' : 'utf8', maxBuffer: 1 << 27, stdio: ['ignore', 'pipe', 'pipe'] });
  }

  sh(command, options) {
    return this.adb(['shell', command], options);
  }

  // --- the phone's own settings -------------------------------------------------------------------------------------------------------------------------------------------------

  /** Window size and density, font scale. A profile with `size: null` is the emulator's own screen. */
  applyProfile(profile) {
    if (profile.size) {
      this.sh(`wm size ${profile.size}`);
      this.sh(`wm density ${profile.density}`);
    } else {
      this.sh('wm size reset');
      this.sh('wm density reset');
    }
    this.sh(`settings put system font_scale ${profile.fontScale}`);
    this.sh('settings put global window_animation_scale 0');
    this.sh('settings put global transition_animation_scale 0');
    this.sh('settings put global animator_duration_scale 0');
    this.stop();
    this.display = this.readDisplay();
    this.log(`profile ${profile.id}: ${profile.title} -> ${this.display.w}x${this.display.h} px, density ${this.display.density}, ${this.display.dpW}x${this.display.dpH} dp, font scale ${profile.fontScale}`);
    return this.display;
  }

  readDisplay() {
    // `wm size` prints "Physical size: 1080x2400" and, when overridden, "Override size: 720x1280" after it: the override is the one in force.
    const sizes = [...this.sh('wm size').matchAll(/size: (\d+)x(\d+)/g)];
    const densities = [...this.sh('wm density').matchAll(/density: (\d+)/g)];
    if (sizes.length === 0 || densities.length === 0) throw new Error('cannot read the display size or density from wm');
    const w = Number(sizes[sizes.length - 1][1]);
    const h = Number(sizes[sizes.length - 1][2]);
    const d = Number(densities[densities.length - 1][1]);
    return { w, h, density: d, scale: d / 160, dpW: Math.round((w / d) * 160), dpH: Math.round((h / d) * 160) };
  }

  stop() {
    this.sh(`am force-stop ${PACKAGE}`);
  }

  clearData() {
    this.sh(`pm clear ${PACKAGE}`);
  }

  /** `timeoutMs`: the adb limit of `am start -W` (a retried setup step passes a shorter one: command #67d's hung launch of a cleared app waited the whole 90 s). */
  launch({ timeoutMs = 90_000 } = {}) {
    this.sh(`am start -W -n ${PACKAGE}/.MainActivity`, { timeout: timeoutMs });
    this.screenChanged(); // a started app shows its first screen unscrolled
    // every process the HARNESS starts is remembered, so the failure evidence never calls it "the app restarted or crashed" (command #62c: freshSignedIn's pm clear + launch did)
    try {
      const pid = Number(/\d+/.exec(String(this.sh(`pidof ${PACKAGE} || echo none`, { timeout: 10_000 })))?.[0]);
      if (Number.isFinite(pid)) (this.harnessPids ??= []).push(pid);
    } catch {
      /* the evidence then says "changed", as before */
    }
  }

  /**
   * Switches the end-to-end APK between edge-to-edge and the frame of the phone of command #26 (the app below the status bar; scripts/android/patch-main-activity.mjs). Takes effect
   * when the app is started, so it is restarted here.
   */
  async setFitSystemWindows(on) {
    this.sh(`settings put global em_e2e_fit_system_windows ${on ? 1 : 0}`);
    await this.relaunch();
  }

  async relaunch() {
    this.stop();
    await sleep(500);
    this.launch();
  }

  // --- reading the screen -------------------------------------------------------------------------------------------------------------------------------------------------------

  /** The accessibility tree. uiautomator sometimes cannot reach an idle state on a screen that animates: it is retried, then asked again without waiting. */
  async dump({ save } = {}) {
    let lastError = '';
    // (a live game screen - bots moving, pockets changing - can stay "not idle" for several seconds: the online scenario raises `dumpAttempts` / `dumpGapMs`)
    for (let attempt = 0; attempt < (this.dumpAttempts ?? 3); attempt++) {
      try {
        // (`uiautomator dump /dev/tty` prints only its trailer through `adb shell`, which has no terminal: the tree goes to a file on the phone and is read back.)
        // The file is REMOVED first and uiautomator's own message is kept (command #30): `dump && cat` used to read whatever file was on the phone when the dump FAILED ("ERROR: could not get
        // idle state." on a screen that keeps repainting, exit status 0), i.e. the previous screen's tree - the "stale tree" of the game screens. A failed dump now fails, and says why.
        // (`; true`: the shell's exit status is that of `cat`, which fails when the dump failed - and then uiautomator's own message, the thing worth reading, would be lost with the exception)
        const out = this.sh('rm -f /sdcard/e2e-ui.xml; uiautomator dump /sdcard/e2e-ui.xml 2>&1; cat /sdcard/e2e-ui.xml 2>/dev/null; true', { timeout: 40_000 });
        const xml = extractXml(out);
        if (!xml) this.noteDumpFailure(out);
        if (xml) {
          this.last = { xml, nodes: parseHierarchy(xml) };
          this.fresh = true; // until the next touch
          if (save) writeFileSync(join(this.outDir, `${save}.xml`), xml);
          // Android's one-time "Viewing full screen - swipe down to exit" notice (the app hides the navigation bar) sits over the app: "Got it" dismisses it, once.
          // (and a system "<app> isn't responding" box, which a loaded CI emulator shows for its launcher now and then: "Wait" dismisses it)
          const gotIt = this.last.nodes.find((n) => (n.text === 'Got it' || (n.text === 'Wait' && this.last.nodes.some((m) => /isn't responding/.test(m.text)))) && n.bounds && n.pkg !== PACKAGE);
          if (gotIt && !this.dismissing) {
            this.dismissing = true;
            this.tap(gotIt.bounds.cx, gotIt.bounds.cy);
            await sleep(800);
            this.dismissing = false;
            attempt = -1; // read the tree again, now without the notice
            continue;
          }
          this.noteGear(this.last.nodes, xml);
          return this.last.nodes;
        }
        lastError = out.slice(0, 200);
      } catch (e) {
        lastError = String(e.stderr || e.message).slice(0, 200);
      }
      await sleep(this.dumpGapMs ?? 700);
    }
    throw new Error(`uiautomator dump failed: ${lastError}`);
  }

  /**
   * The floating gear button check (command #34; checks.mjs `gearIssues`): EVERY tree this driver reads, on every screen of every scenario and on both phone profiles, is judged for a tappable
   * node of the app inside the gear zone. The findings are collected by node and screen words and reported as ONE check at the end of the run (`gearFindings`, `gearDumps`).
   * The corner is that of the window as it was turned when the tree was read (command #94b): PR #81 was red for cells in the MIDDLE of a 2400 px wide landscape window, judged as if it were 1080 wide,
   * and nothing in the real corner of a landscape screen was judged at all.
   */
  noteGear(nodes, xml) {
    if (!this.display) return;
    this.gearDumps = (this.gearDumps ?? 0) + 1;
    // (command #71b) a tree of a screen the run has swiped: the controls inside its scroll views are judged where they stand at rest, i.e. in the trees read before the swipe (checks.mjs)
    if (this.scrolledByRun) this.gearScrolledDumps = (this.gearScrolledDumps ?? 0) + 1;
    const found = gearIssues(nodes, turnedDisplay(this.display, xml), { scrolledByRun: this.scrolledByRun === true });
    if (found.length === 0) return;
    this.gearFindings = this.gearFindings ?? new Map();
    const screenWords = visibleWords(nodes, 6).join(' / ');
    for (const issue of found) {
      const key = `${issue.text}|${issue.detail}`;
      if (!this.gearFindings.has(key)) this.gearFindings.set(key, `"${issue.text}": ${issue.detail} (screen: ${screenWords})`);
    }
  }

  /** Counts the dumps that failed, by uiautomator's own message ("could not get idle state" = the screen never stood still), and prints the first few. */
  noteDumpFailure(output) {
    const message = (output.split('\n').find((l) => /ERROR|Exception|could not/i.test(l)) ?? output).trim().slice(0, 120) || '(no output)';
    this.dumpFailures = this.dumpFailures ?? {};
    this.dumpFailures[message] = (this.dumpFailures[message] ?? 0) + 1;
    if (Object.values(this.dumpFailures).reduce((a, b) => a + b, 0) <= 6) this.log(`  [dump failed] ${message}`);
    // Command #69 (TODO #66 item 1): next to "could not get idle state", the Bughouse clocks the e2e build last reported (idleStateEvidence.mjs). Counted apart from the 6 lines
    // above, so a Bughouse failure late in the run still prints its evidence.
    const clocks = idleStateEvidence(message, this.beacon, Date.now());
    if (clocks !== null) {
      this.idleEvidencePrinted = (this.idleEvidencePrinted ?? 0) + 1;
      if (this.idleEvidencePrinted <= IDLE_EVIDENCE_LINES) this.log(`  [dump failed] ${message} | ${clocks}`);
    }
    // the first failure of a run also says which window the phone thinks is in front (a dialog, the IME, a second window would explain a tree that cannot be read)
    if (!this.dumpDiagnosed) {
      this.dumpDiagnosed = true;
      try {
        this.log(`  [dump failed] windows: ${this.sh("dumpsys window displays | grep -E 'mCurrentFocus|mFocusedApp|mInputMethodTarget' | head -5").replace(/\s+/g, ' ').slice(0, 400)}`);
      } catch {
        /* no diagnostics */
      }
    }
  }

  screenshot() {
    return decodePng(this.adb(['exec-out', 'screencap', '-p'], { binary: true, timeout: 30_000 }));
  }

  /** Saves the screen as <name>.png and its tree as <name>.xml in the output folder (the artifacts). */
  async snapshot(name) {
    const buf = this.adb(['exec-out', 'screencap', '-p'], { binary: true, timeout: 30_000 });
    writeFileSync(join(this.outDir, `${name}.png`), buf);
    try {
      writeFileSync(join(this.outDir, `${name}.xml`), this.last.xml);
    } catch {
      /* nothing dumped yet */
    }
  }

  /** The tree and a screenshot taken straight after it, decoded. */
  async look() {
    // The tree, the photograph, the tree again: if the screen moved in between (a list still settling, a bot's move) the two trees differ and the pair is taken again - a photograph and a tree
    // of different moments would put a cell's bounds over its neighbour's pixels.
    let nodes = await this.dump();
    let png = this.screenshot();
    for (let i = 0; i < 4; i++) {
      const again = await this.dump();
      if (fingerprint(again) === fingerprint(nodes)) return { nodes: again, png };
      nodes = again;
      png = this.screenshot();
    }
    return { nodes, png };
  }

  // --- touching -------------------------------------------------------------------------------------------------------------------------------------------------------------------

  tap(x, y) {
    this.fresh = false;
    this.sh(`input tap ${Math.round(x)} ${Math.round(y)}`);
  }

  /**
   * Is the app the RESUMED activity? If another app is (the launcher, a browser), its existing task is brought to the front and EVIDENCE "app was in the background" is printed (command #67b,
   * lib/foreground.mjs). Returns true when it had to bring the app back. A failed read is 'unknown' and changes nothing; it throws only FocusNeverFixedError (FOCUS_UNFIXED_LIMIT checks in
   * a row without the focus, command #71f). `anyWindow` (a scenario that works on the launcher itself) turns it off.
   */
  async ensureForeground(why) {
    if (this.anyWindow) return false;
    // (command #68b) "in front" = RESUMED and holding the INPUT FOCUS (inFrontState): the large-touch run lost its first tap with the app resumed and the launcher focused
    const out = await this.waitInFront(why, { evidence: false });
    return out.fixes > 0;
  }

  /**
   * Waits until the app is resumed AND holds the input focus, bringing its existing task to the front when it is not (lib/foreground.mjs `waitInFront`). `evidence` prints the EVIDENCE
   * line even when nothing needed fixing (slice start, before each scenario). Throws only FocusNeverFixedError (see ensureForeground).
   */
  async waitInFront(why, { evidence = true } = {}) {
    this.focusState ??= { unfixed: 0, stuck: null };
    const out = await waitInFront({
      probe: () => this.sh(IN_FRONT_PROBE, { timeout: 20_000 }),
      run: (cmd) => this.sh(cmd, { timeout: 60_000 }),
      pkg: PACKAGE,
      why,
      log: (m) => this.log(m),
      sleep,
      evidence,
      stuck: this.focusState.stuck,
      findAnrButton: () => this.findAnrButton(),
    });
    // (command #71g) the APP's own ANR dialog, or another app's that 3 tries did not close: the slice stops loudly (isSliceStop, re-thrown by `scenario` and goHome)
    if (out.stop) throw out.stop;
    if (out.anrClosed) this.fresh = false;
    if (out.fixes > 0) {
      this.backgroundEvents = (this.backgroundEvents ?? 0) + 1;
      this.log(
        `  EVIDENCE app was in the background before ${why} (${out.ok ? 'fixed' : 'NOT fixed'}; the focus ${out.moved ? 'moved' : 'did not move'}): brought the app's own task to the front (no restart)`,
      );
      this.fresh = false;
    }
    // (command #71f) a focus that is never fixed stops the slice loudly (FocusNeverFixedError, re-thrown by `scenario`) instead of costing ~21 s on every later check
    const next = nextFocusState(this.focusState, out, why);
    this.focusState = { unfixed: next.unfixed, stuck: next.stuck };
    if (next.stop) throw next.stop;
    return out;
  }

  /** Where the system ANR dialog's "Close app" button is (a fresh dump: the dialog is the focused window), or null when no dump shows it (the caller then sends the close-dialogs broadcast). */
  async findAnrButton() {
    const nodes = await this.dump();
    const n = findOne(nodes, { id: ANR_CLOSE_BUTTON.id }) ?? findOne(nodes, { text: ANR_CLOSE_BUTTON.text, ci: true });
    return n ? { x: n.bounds.cx, y: n.bounds.cy } : null;
  }

  /** (command #71g) System error / ANR dialogs off on this phone, read back and printed (lib/foreground.mjs applyNoErrorDialogs): the launcher's ANR dialog can no longer cover the app. */
  preventErrorDialogs() {
    return applyNoErrorDialogs({ run: (cmd) => this.sh(cmd, { timeout: 30_000 }), log: (m) => this.log(m) });
  }

  /** A touch meant for the APP (a navigation step, a tab, a back link): the app is brought to the front first if it is not there (`ensureForeground`). Board touches use `tap` (no dumpsys between two fingers). */
  async tapApp(x, y, why = `a tap at ${Math.round(x)},${Math.round(y)}`) {
    await this.ensureForeground(why);
    this.tap(x, y);
    this.lastAppTapAt = Date.now(); // (command #67c) when the last navigation tap went in: a game's age is measured from its time-control tap, not from the end of runSteps
  }

  /**
   * A touch that LASTS: down, hold, up at the same point (`input swipe x y x y <ms>`). `input tap` sends the up event in the same millisecond as the down; a finger never does (about 50 - 150 ms).
   * The 2-player board is read with both (command #30), because the first run found that it took no `input tap`.
   */
  press(x, y, ms = 90) {
    this.fresh = false;
    this.sh(`input swipe ${Math.round(x)} ${Math.round(y)} ${Math.round(x)} ${Math.round(y)} ${ms}`);
  }

  swipe(x1, y1, x2, y2, ms = 300) {
    this.fresh = false;
    // a vertical swipe scrolls the screen: until the screen changes, its scrolled content is judged at rest by the gear check (`noteGear`, `scrolledByRun`, command #71b)
    if (this.display && Math.abs(y2 - y1) >= this.display.h * SCROLL_SWIPE_SHARE) this.scrolledByRun = true;
    this.sh(`input swipe ${Math.round(x1)} ${Math.round(y1)} ${Math.round(x2)} ${Math.round(y2)} ${ms}`);
  }

  /**
   * A finger-drawn arrow (command #32): a finger HELD on (x1, y1) for `holdMs`, dragged to (x2, y2) and lifted - the gesture of every board (src/logic/boardArrows.ts: 400 ms hold, then drag).
   * `input swipe` cannot do it (it starts moving at once, which is a slide); `input motionevent` (API 30+) sends the events one by one, and each `input` process takes its own time to start, so the
   * finger really stays down. One shell call, so the timing is the phone's and not adb's round trips.
   */
  drawArrow(x1, y1, x2, y2, holdMs = 700) {
    this.fresh = false;
    const r = Math.round;
    this.sh(
      `input motionevent DOWN ${r(x1)} ${r(y1)}; sleep ${(holdMs / 1000).toFixed(1)}; input motionevent MOVE ${r((x1 + x2) / 2)} ${r((y1 + y2) / 2)}; input motionevent MOVE ${r(x2)} ${r(y2)}; input motionevent UP ${r(x2)} ${r(y2)}`,
      { timeout: 60_000 }
    );
  }

  key(code) {
    this.fresh = false;
    this.sh(`input keyevent ${code}`);
  }

  /** The last tree when nothing has touched the phone since (a dump costs several seconds on the CI emulator), else a new one. */
  async current() {
    return this.fresh ? this.last.nodes : this.dump();
  }

  /** Types text into the focused field. Letters, digits and @ . _ - only: nothing the shell or `input` would reinterpret. */
  type(text) {
    if (!/^[A-Za-z0-9@._-]+$/.test(text)) throw new Error('type() takes letters, digits and @ . _ - only');
    this.fresh = false;
    this.sh(`input text ${text}`);
  }

  /** Empties the focused field: its text is selected (Ctrl+A, `input keycombination`, Android 12+) and deleted (command #67e: a field the keyboard filled wrongly is typed again). */
  clearFocused() {
    this.fresh = false;
    this.sh('input keycombination 113 29');
    this.sh('input keyevent 67');
  }

  /** Replaces the text of the focused field with a FEN (From Position, command #53). A FEN has spaces and slashes, which `type` refuses: here letters, digits, "/", "-" and SINGLE spaces
   * are allowed, and a space goes to `input text` as %s (the shell would split it otherwise). The old text is selected (Ctrl+A, `input keycombination`, Android 12+: the emulator is API 34)
   * and deleted first; the caller reads the field back from the accessibility tree and judges it. */
  typeFen(fen) {
    if (!/^[A-Za-z0-9/-]+( [A-Za-z0-9/-]+)*$/.test(fen)) throw new Error('typeFen() takes a FEN: letters, digits, / - and single spaces only');
    this.fresh = false;
    this.sh('input keycombination 113 29');
    this.sh('input keyevent 67');
    this.sh(`input text ${fen.replace(/ /g, '%s')}`);
  }

  // slow swipes (700 ms): a quick one leaves the list flinging, and a tap on a moving list lands on whatever passes under the finger
  scrollDown(x = this.display.w / 2) {
    const { h } = this.display;
    this.swipe(x, h * 0.78, x, h * 0.28, 700);
  }

  scrollUp() {
    const { w, h } = this.display;
    this.swipe(w / 2, h * 0.34, w / 2, h * 0.72, 700);
  }

  // --- waiting and finding --------------------------------------------------------------------------------------------------------------------------------------------------

  /** Calls `test(nodes)` on a fresh tree until it answers truthy; returns that answer. The bound only turns a hang into a failure. */
  async waitFor(what, test, timeoutMs = 20_000, stepMs = 600) {
    const t0 = Date.now();
    let nodes = [];
    for (;;) {
      try {
        nodes = await this.dump();
        const answer = test(nodes);
        if (answer) return answer === true ? nodes : answer; // `true` = "the screen is as wanted": hand back the tree it was judged on
      } catch (e) {
        if (Date.now() - t0 > timeoutMs) throw e;
      }
      if (Date.now() - t0 > timeoutMs) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}; on screen: ${visibleWords(nodes, 40).join(' | ')}`);
      await sleep(stepMs);
    }
  }

  /** The tree once it stands still: two trees in a row that are the same (a scroll's fling, an animation, a list that is still laying out). */
  async stable() {
    let nodes = await this.dump();
    for (let i = 0; i < 4; i++) {
      const again = await this.dump();
      if (fingerprint(again) === fingerprint(nodes)) return again;
      nodes = again;
    }
    return nodes;
  }

  /**
   * The node a step names, scrolling down when it is not on screen (the Play menu is longer than a phone). `{ text, below: "Local" }` is the first `text` under the heading `below`: on
   * the phone only what is on screen exists, so "the second Classic" of the web matrix (document order) is "the Classic under Local" here.
   */
  async find(step, { scrolls = 14 } = {}) {
    if (step.below !== undefined) {
      await this.find({ text: step.below }, { scrolls });
      // the heading may leave the window on the swipe that brings the row in (command #62b): `locateBelow` carries the heading's place over from the tree before the swipe
      let previous = null;
      for (let i = 0; i <= scrolls; i++) {
        const nodes = await this.stable();
        const hit = locateBelow(nodes, step, previous);
        if (hit) return hit;
        if (i === scrolls) throw new Error(`cannot find ${JSON.stringify(step)}; on screen: ${visibleWords(nodes, 40).join(' | ')}`);
        if (findOne(nodes, { text: step.below })) previous = nodes;
        this.scrollDown();
        await sleep(700);
      }
    }
    // `blind`: fast swipes WITHOUT a tree between them to get near a target that is known to be deep in a long list (each tree costs several seconds on the CI emulator): `down` swipes, then `up`.
    if (step.blind) {
      for (let i = 0; i < (step.blind.down ?? 0); i++) {
        this.swipe(this.display.w / 2, this.display.h * 0.8, this.display.w / 2, this.display.h * 0.2, 350);
        await sleep(120);
      }
      for (let i = 0; i < (step.blind.up ?? 0); i++) {
        this.swipe(this.display.w / 2, this.display.h * 0.3, this.display.w / 2, this.display.h * 0.7, 350);
        await sleep(120);
      }
      await sleep(600);
    }
    let nodes = await this.current();
    let node = findOne(nodes, step);
    let scrolled = false;
    for (let i = 0; node === null && i < scrolls; i++) {
      const before = fingerprint(nodes);
      this.scrollDown();
      scrolled = true;
      await sleep(450);
      nodes = await this.dump();
      node = findOne(nodes, step);
      if (node === null && fingerprint(nodes) === before) {
        // Nothing moved. The end of the list - or a swipe that a game board's touch layer took (the middle of the screen is a board on a game screen, and a selected piece or a premove makes
        // the board keep the touch). One more swipe along the left margin, which no board covers, before calling it the end.
        this.scrollDown(this.display.w * 0.06);
        await sleep(450);
        nodes = await this.dump();
        node = findOne(nodes, step);
        if (node === null && fingerprint(nodes) === before) break;
      }
    }
    // a blind run to the bottom can overshoot a card that sits a little above it: look back up, half a screen at a time
    for (let i = 0; node === null && step.blind && i < 5; i++) {
      this.scrollUp();
      scrolled = true;
      await sleep(450);
      nodes = await this.dump();
      node = findOne(nodes, step);
    }
    if (node === null) throw new Error(`cannot find ${JSON.stringify(step)}; on screen: ${visibleWords(nodes, 40).join(' | ')}`);
    if (scrolled) {
      // found while the list may still have been moving: wait until it stands still, and take the node from that tree
      nodes = await this.stable();
      node = findOne(nodes, step) ?? node;
    }
    return node;
  }

  /** The window as it was turned when the last tree was read. */
  window() {
    return turnedDisplay(this.display, this.last?.xml);
  }

  /** `find`, and the node is brought into view when only a sliver of it shows or it lies under the system bar (command #97c, lib/tapTarget.mjs): what a step taps, always. */
  async findTappable(step) {
    const node = await this.find(step);
    return reachTarget({
      nodes: this.last.nodes,
      // `find` may hand back a node of an earlier tree (a list that moved in between): the one of the last tree is judged when it has one
      node: this.last.nodes.includes(node) ? node : (locate(this.last.nodes, step) ?? node),
      name: JSON.stringify(step),
      display: () => this.window(),
      locate: (nodes, before) => (step.below === undefined ? locate(nodes, step) : locateBelow(nodes, step, before)),
      tree: () => this.stable(),
      swipe: (...line) => this.swipe(...line),
      sleep,
      log: (m) => this.log(m),
    });
  }

  async tapStep(step, settleMs = 700) {
    if (step.wait) return sleep(step.wait);
    if (step.fill) throw new Error('fill steps are not used on the phone');
    const found = await this.findTappable(step);
    // SETTLED TAP (command #61): the target's bounds and the screen's words must be the same in two dumps in a row before the touch (a list still flinging takes it on whatever passes
    // under the finger). Bounded by the runner's dump time. `step.noRetap`: a step whose screen may legitimately stay the same is never repeated.
    const budgets = waitBudgets(this.runnerDumpMs);
    const settle = () => waitSettled({ dump: () => this.dump(), step, budgetMs: budgets.settleMs, previous: this.fresh ? this.last.nodes : null, sleep });
    let waited = await settle();
    let node = waited.node ?? found;
    // (command #97c) what settled may stand elsewhere than what was found (a row above it grew): the rule holds for the box that is touched
    const troubled = () => (waited.nodes?.includes(node) ? tapTrouble(waited.nodes, node, this.window()) : null);
    if (troubled()) {
      const reached = await this.findTappable(step);
      waited = await settle();
      node = waited.node ?? reached;
      if (troubled()) throw new Error(`${JSON.stringify(step)} does not stay in view (${node.bounds.w}x${node.bounds.h} at ${node.bounds.cx},${node.bounds.cy}): not tapped`);
    }
    if (!waited.settled) this.log(`  (the screen was still moving after ${budgets.settleMs} ms: tapping anyway, and a lost tap will not be repeated)`);
    this.log(`  tap ${JSON.stringify(step)} -> ${node.cls.split('.').pop()} "${(node.text || node.desc || node.id).slice(0, 30)}" ${node.bounds.w}x${node.bounds.h} at ${node.bounds.cx},${node.bounds.cy}`);
    // A development build fetches a screen's code from Metro the first time it is opened (lazy bundling), which can take many seconds: the next step must not look at the OLD screen (the first
    // run took the time-control screen for the game it was starting). Wait until the screen's words are not the ones the tap was made on; a tap that changed nothing is LOST.
    // (a touch on the status bar, which does nothing, is tried once after 2.5 s: some screens leave uiautomator with the PREVIOUS screen's tree until the app sends new accessibility events)
    const tapAt = Date.now();
    const perfBefore = this.beacon?.channels?.get('perf') ?? null; // the app's last JS-thread report before the touch (command #66b: was the thread busy when a tap was lost?)
    const result = await tapAndVerify({
      node,
      settled: waited.settled,
      before: waited.nodes ?? this.last.nodes,
      tap: (x, y) => this.tapApp(x, y, `the tap ${JSON.stringify(step)}`),
      dump: () => this.dump(),
      changeMs: budgets.changeMs,
      settleMs,
      sleep,
      nudge: () => this.tap(this.display.w / 2, 4),
      log: (m) => this.log(m),
      retap: !step.noRetap,
    });
    if (result.changed) this.screenChanged();
    if (result.lost) {
      this.tapsLost = this.tapsLost ?? [];
      this.tapsLost.push({ step: JSON.stringify(step), settled: waited.settled, retapped: result.retapped });
      // what the app's JS thread and the system's windows did around the lost touch (the driver sets `onLostTap`; it never throws)
      if (this.onLostTap) await Promise.resolve(this.onLostTap({ step, node, tapAt, perfBefore })).catch(() => {});
    }
  }

  /**
   * The run is on a NEW screen (a tap changed the screen's words, the app was started, Home was reached): what it shows is at rest until the run swipes it again (`scrolledByRun`, command #71b).
   * A tap that changes words without leaving the screen (a toggle) also ends the mark: the next trees are judged whole, i.e. as strictly as before #71b.
   */
  screenChanged() {
    this.scrolledByRun = false;
  }

  async runSteps(steps) {
    for (const step of steps) await this.tapStep(step);
  }

  /** Is the app's first screen up (the tab bar's Play)? */
  async waitHome(timeoutMs = 240_000) {
    return this.waitFor('the Home screen', (nodes) => (findNodes(nodes, { text: 'Play' }).length > 0 && findNodes(nodes, { text: 'More' }).length > 0 ? nodes : false), timeoutMs, 1500);
  }

  logcat(lines = 400) {
    try {
      return this.adb(['logcat', '-d', '-t', String(lines), '-s', 'ReactNative:V', 'ReactNativeJS:V', 'AndroidRuntime:E', 'DEBUG:E', 'ActivityManager:W'], { timeout: 30_000 });
    } catch (e) {
      return `logcat failed: ${e.message}`;
    }
  }
}
