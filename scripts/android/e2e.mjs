#!/usr/bin/env node
/**
 * THE ANDROID END-TO-END RUN (command #29, .github/workflows/android-e2e.yml): the app on a real Android emulator, driven with real touches, judged on its real renderer.
 *
 * Every Android-only bug of the last weeks (clipped text, touches one rank low, endless spinners, pockets over the board, piece colours) passed every check because every check ran in Chromium.
 * This run exists so the next one cannot: it is a required status check (TESTING.md section 45).
 *
 *   node scripts/android/e2e.mjs --profile small|large --phase static|online|offline --out DIR [--api http://localhost:3000] [--only id,id] [--skip-gallery] [--parts a,b] [--shard i/n] [--tag name]
 *
 *   phase static   (no backend running): every main screen, the on-device text-fit probe, the Piece gallery pixel check, real taps on the 2-player board and on both Bughouse boards
 *   phase online   (backend + the Bughouse buddy running): register, log in through the keyboard, queue for an online Bughouse game, play moves, resign, see the result
 *   phase offline  (the backend STOPPED, the account still signed in): every screen that loads data says "Can't reach the server" within 8 s and shows no spinner
 *
 * Profiles: `small` = 360 x 640 dp at font scale 1.3 (the cramped phone), `large` = the emulator's own large screen at 1.0. Failures never stop the run: every check is recorded, the run ends
 * with a list and a non-zero exit code if any failed, and every screen's screenshot and accessibility tree are saved for the artifact.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { SCREENS } from '../browser/android-matrix-screens.mjs';
// Bughouse's screens live in an optional file (a branch without Bughouse has none): the run then covers the screens it has.
const EXTRA_SCREENS = await import('../browser/android-matrix-screens-extra.mjs').then((m) => m.EXTRA_SCREENS, () => []);
import { Device, PROFILES, sleep } from './lib/device.mjs';
import { Chess } from 'chess.js';
import { Beacon } from './lib/beacon.mjs';
import { PHONE_BUDGET, judgePerf, latenciesOf, scaledBudget, summarize, windowStats } from './lib/perf.mjs';
import { exitStatus, judgeHealth, labelAttempt, measureDump, measureInput } from './lib/health.mjs';
import { byClass, findNodes, scrollUntilVisible, visibleWords } from './lib/hierarchy.mjs';
import { FROM_POSITION_ROW, isLowRow, playRow } from './lib/playMenu.mjs';
import { SEAT_GAME_CHIPS, placesLine, readByScrolling } from './lib/chipRow.mjs';
import { checkEditorGrid, editorSquares } from './lib/editorGrid.mjs';
import { boardFromScreenshot, darkSquareMeasure, gameAgeS, gameOverShown,startPositionMarkers, crashIssues, judgePieceCell, judgeSelection, LIGHT_SHARE_BY_THEME, lightShareOfCell, markerFromWords, narrowestLabel, orientationFromA1, parseGalleryLabel, parseTextFit, selectedSquares, squareRect, stableCells, textIssues, cornerColour } from './lib/checks.mjs';
import { crop, decodePng, encodePng, shrink } from './lib/png.mjs';
import { diagnosticTail, engineDiagnosticLines, filterEngineLogcat } from './lib/engineEvidence.mjs';
import { judgeLauncherIcon, measureIcon } from './lib/launcher.mjs';
import { FAILURE_DIAGNOSTIC_MAX, FAILURE_LOGCAT_MAX, classifyEvidence, filterFailureLogcat, parsePid, pidChange } from './lib/failureEvidence.mjs';
import { goHome, homeTab, onTabs } from './lib/goHome.mjs';
import { INPUT_LINES_PATTERN, WINDOW_LINES_PATTERN, judgeRotation, parseInputRotation, parseWindowRotation, rotationEvidence } from './lib/displayRotation.mjs';
import { landscapeBoardVerdict, touchEvidence } from './lib/landscapeBoard.mjs';
import { FOCUS_PROBE, IN_FRONT_PROBE, focusedPackage, inFrontState, isSliceStop } from './lib/foreground.mjs';
import { ensureSignedIn, retrySetup } from './lib/onlineSession.mjs';
import { endOnlineGame, multiSeatOut } from './lib/endGame.mjs';
import { renderRateLine } from './lib/idleStateEvidence.mjs';
import { jsThreadAtTap } from './lib/settledTap.mjs';
import { fillForm } from './lib/keyboardForm.mjs';
import { JUDGED_BUGHOUSE_SCREENS, bughouseStartVerdict } from './lib/bughouseJudge.mjs';
import { ACTION_MARGIN_MS, ONLINE_BUGHOUSE_CONTROL, gameOverVerdict, overEvidence } from './lib/bughouseGameOver.mjs';
import { appClockWords, endBughouseGame, evidenceLines, serverGames, sessionLines } from './lib/bughouseServerView.mjs';
import { moveWords, pickBughouseMove } from './lib/bughouseMove.mjs';
import { comparePlies, fenAtPly, gameBoardVerdict, lastPly, moveListLines } from './lib/plyCompare.mjs';
import { capablancaBotEvidence, parseCapablancaBotLine } from './lib/capablancaBotLine.mjs';
import { multiSeatBotEvidence, parseMultiSeatBotLine } from './lib/multiSeatBotLine.mjs';
import { cellCentre, wideCellCentre } from './lib/multiSeatCells.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');

// --- arguments ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
const args = process.argv.slice(2);
const arg = (name, fallback = undefined) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const profile = PROFILES[arg('profile', '')];
const phase = arg('phase', '');
if (!profile || !['static', 'online', 'offline'].includes(phase)) {
  console.error('usage: e2e.mjs --profile small|large --phase static|online|offline --out DIR [--api URL] [--only id,id] [--skip-gallery] [--parts a,b] [--shard i/n] [--tag name]');
  process.exit(2);
}
// --parts: which checks of the static phase this run does (the workflow runs them in parallel jobs); --shard i/n: this run's share of the screens; --tag: a suffix for the output folder
const PARTS = new Set(arg('parts', 'screens,textfit,boardeditor,gallery,touch2p,touchbug,touchinset,perf').split(','));
const SHARD = (() => {
  const m = /^(\d+)\/(\d+)$/.exec(arg('shard', '1/1'));
  if (!m || Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) {
    console.error('--shard takes i/n with 1 <= i <= n');
    process.exit(2);
  }
  return { index: Number(m[1]) - 1, count: Number(m[2]) };
})();
// --attempt 2: the second run of a slice whose first run failed on a SLOW runner (run-on-emulator.sh, scripts/android/lib/health.mjs); it writes to its own folder so the digest shows both
const ATTEMPT = Number(arg('attempt', '1')) === 2 ? 2 : 1;
const OUT = join(arg('out', 'android-e2e-out'), `${profile.id}-${phase}${arg('tag') ? `-${arg('tag')}` : ''}${ATTEMPT === 2 ? '-retry' : ''}`);
const API = arg('api', 'http://localhost:3000');
const ONLY = arg('only') ? new Set(arg('only').split(',')) : null;
mkdirSync(OUT, { recursive: true });

// --- results ------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const results = [];
const logLines = [];
const log = (message) => {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${message}`;
  console.log(line);
  logLines.push(line);
};
/** Records a check: `issues` is a list of problem texts; empty = pass. */
function record(name, issues, note = '') {
  const ok = issues.length === 0;
  results.push({ name, ok, issues, note });
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${note ? ` (${note})` : ''}${ok ? '' : `\n         ${issues.slice(0, 12).join('\n         ')}${issues.length > 12 ? `\n         ... and ${issues.length - 12} more` : ''}`}`);
}
/** Runs one scenario; an exception is a failed check with the tree and a screenshot saved, never the end of the run. */
async function scenario(dev, name, body) {
  const t0 = Date.now();
  const firstResult = results.length;
  const pidAtStart = appPid(dev);
  sliceStartPid ??= pidAtStart;
  const firstLostTap = dev.tapsLost?.length ?? 0;
  try {
    // (command #68b) every scenario starts with the app RESUMED and holding the INPUT FOCUS (large-touch lost its first tap with the app resumed and the launcher focused): waited on
    // (bring-to-front if needed) with one EVIDENCE line. A scenario that works on the launcher turns `anyWindow` on inside its own body.
    dev.anyWindow = false;
    await dev.waitInFront(`scenario "${name}"`);
    // (command #67d) the online slice's invariant: every online scenario starts signed in - a lost session is signed in again first, or the scenario fails with "harness could not sign in"
    if (onlineAccount && name.startsWith('online: ')) await ensureOnlineSession(dev, name);
    await body();
    await failureEvidence(dev, name, firstResult, firstLostTap);
  } catch (e) {
    record(name, [`exception: ${e.message}`]);
    // (command #71f) a focus never fixed ends the SLICE at once (the run's own catch records it and photographs the screen): every later check would cost minutes and prove nothing
    // (command #71g) ... and so do the APP's own ANR dialog and another app's ANR dialog that 3 tries did not close (lib/foreground.mjs isSliceStop)
    if (isSliceStop(e)) throw e;
    try {
      log(`PNG64 exception-${name.replace(/\W+/g, '_')} ${encodePng(shrink(dev.screenshot(), 3)).toString('base64')}`);
    } catch {
      /* no screenshot */
    }
    await dev.snapshot(`FAILED-${name.replace(/[^\w.-]+/g, '_')}`).catch(() => {});
    await failureEvidence(dev, name, firstResult, firstLostTap);
  }
  // A failed scenario (and its evidence, which opens More -> Diagnostics) leaves the app wherever it stopped: back to a VERIFIED Home before the next one (command #66b).
  if (results.slice(firstResult).some((r) => !r.ok)) await backHomeAfterFailure(dev, name);
  log(`  (${name}:${Math.round((Date.now() - t0) / 1000)} s)`);
}

// --- evidence on EVERY failure (command #59) ------------------------------------------------------------------------------------------------------------------------------------------
let sliceStartPid = null;
let evidenceRuns = 0;
/** The online slice's signed-in account while its scenarios run (command #67d: `scenario` verifies the session before each "online: " one; toHome's afresh start signs in), else null. */
let onlineAccount = null;
const EVIDENCE_MAX_RUNS = 6; // bounded: each run reads logcat and the Diagnostics screen
/** The app's pid (number), null when there is no process or the phone cannot be asked. */
function appPid(dev) {
  try {
    return parsePid(dev.sh('pidof com.emchess.app || echo "no process"', { timeout: 10_000 }));
  } catch {
    return null;
  }
}
/**
 * Every scenario that failed (results[firstResult..] with ok === false): prints the screen text, the resumed activity and pid (and whether the pid changed since the slice started),
 * the filtered logcat tail (<= 80), the Diagnostics tail (<= 40) and the runner-health numbers; stores the classified cause as `evidence` on the result (the job summary prints it). Never throws.
 */
async function failureEvidence(dev, name, firstResult, firstLostTap = 0) {
  const failedHere = results.slice(firstResult).filter((r) => !r.ok);
  if (failedHere.length === 0) return;
  const issues = failedHere.flatMap((r) => r.issues);
  let logcat = [];
  let diagnosticLines = [];
  let pid = null;
  if (evidenceRuns < EVIDENCE_MAX_RUNS) {
    evidenceRuns++;
    try {
      const now = await dev.look().then((l) => l.nodes).catch(() => []);
      log(`  EVIDENCE ${name}: the screen right now shows: ${visibleWords(now, 30).join(' | ') || '(nothing readable)'}`);
    } catch (e) {
      log(`  EVIDENCE ${name}: could not read the screen (${String(e.message).slice(0, 120)})`);
    }
    pid = appPid(dev);
    const change = pidChange({ startPid: sliceStartPid, pid, harnessPids: dev.harnessPids ?? [] });
    const changeText = { same: 'same', harness: 'restarted BY THE HARNESS (its own am start: not a crash)', changed: 'CHANGED (not started by the harness: the app crashed or was killed)' }[change];
    log(`  EVIDENCE ${name}: app pid ${pid ?? 'none'}, at the start of the slice ${sliceStartPid ?? 'none'} -> ${changeText}; pids the harness started: ${(dev.harnessPids ?? []).join(', ') || 'none'}; relaunches by the harness so far: ${relaunches}`);
    // the last state each board channel reported to the beacon, and how old it is (command #62c: the premove scenario waited 60 s on a start position while the screen showed 1. d4)
    for (const [channel, entry] of dev.beacon?.channels ?? []) log(`  EVIDENCE ${name}: beacon ${channel}: fen ${entry.state?.fen ?? '-'}, window ${entry.state?.win ? `${entry.state.win.w}x${entry.state.win.h} dp` : '-'}, reported ${Math.round((Date.now() - entry.at) / 1000)} s ago (report #${entry.seq}, the app's #${entry.n ?? '?'}, ${dev.beacon.dropped.get(channel) ?? 0} late dropped)`);
    try {
      const resumed = dev.sh('dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -3', { timeout: 20_000 });
      log(`  EVIDENCE ${name}: resumed: ${String(resumed).trim().replace(/\s+/g, ' ').slice(0, 260)}`);
    } catch (e) {
      log(`  EVIDENCE ${name}: could not read the resumed activity (${String(e.message).slice(0, 120)})`);
    }
    try {
      // (command #68b) WHO HOLDS THE INPUT FOCUS: resumed is not enough (large-touch: the app resumed, the launcher focused, the board touches unexplained)
      const focus = dev.sh(FOCUS_PROBE, { timeout: 20_000 }); // (command #71f) the CURRENT display contents, never the "LAST ANR" copy a plain `dumpsys window` prints first
      log(`  EVIDENCE ${name}: focus: ${String(focus).trim().replace(/\s+/g, ' ').slice(0, 300) || '(nothing)'} -> focused package ${focusedPackage(focus) ?? '?'}`);
    } catch (e) {
      log(`  EVIDENCE ${name}: could not read the input focus (${String(e.message).slice(0, 120)})`);
    }
    try {
      // only the APP's lines (its pids: the slice start, now, and those the log names); the harness's uiautomator / shell AndroidRuntime lines are dropped (command #61)
      logcat = filterFailureLogcat(dev.adb(['logcat', '-d', '-t', '6000'], { timeout: 30_000 }), FAILURE_LOGCAT_MAX, [sliceStartPid, pid, ...(dev.harnessPids ?? [])]);
      log(`  EVIDENCE ${name}: logcat tail of the app's pids (${logcat.length} lines of ReactNativeJS / AndroidRuntime / chromium / WebView / ANR / process death):\n${logcat.map((l) => `    ${l}`).join('\n') || '    (none)'}`);
    } catch (e) {
      log(`  EVIDENCE ${name}: could not read logcat (${String(e.message).slice(0, 120)})`);
    }
    try {
      await toHome(dev);
      await dev.runSteps([{ text: 'More' }, { text: 'Diagnostics' }]);
      const lines = [];
      for (let i = 0; i < 4; i++) {
        await sleep(800);
        const nodes = await dev.dump();
        lines.push(...diagnosticTail(nodes.flatMap((n) => [n.text, n.desc]).filter(Boolean), FAILURE_DIAGNOSTIC_MAX));
        dev.scrollDown();
      }
      diagnosticLines = [...new Set(lines)].slice(-FAILURE_DIAGNOSTIC_MAX);
      log(`  EVIDENCE ${name}: the app's Diagnostics log tail (${diagnosticLines.length}):\n${diagnosticLines.map((l) => `    ${l}`).join('\n') || '    (none on screen)'}`);
    } catch (e) {
      log(`  EVIDENCE ${name}: could not read the Diagnostics log (${String(e.message).slice(0, 120)})`);
    }
    try {
      const h = { inputMs: measureInput(dev), dumpMs: await measureDump(dev) };
      log(`  EVIDENCE ${name}: runner health now: input ${h.inputMs} ms, dump ${h.dumpMs} ms -> ${judgeHealth(h).slow ? 'SLOW' : 'ok'}`);
    } catch (e) {
      log(`  EVIDENCE ${name}: could not measure the runner health (${String(e.message).slice(0, 120)})`);
    }
  }
  const tapsLost = (dev.tapsLost ?? []).slice(firstLostTap);
  for (const t of tapsLost) log(`  EVIDENCE ${name}: tap lost ${t.step} (settled before tap: ${t.settled ? 'yes' : 'no'}, repeated: ${t.retapped ? 'yes' : 'no'})`);
  const cause = classifyEvidence({ startPid: sliceStartPid, pid, harnessPids: dev.harnessPids ?? [], logcat, issues, diagnosticLines, tapsLost });
  for (const r of failedHere) r.evidence = cause;
  log(`  EVIDENCE: ${cause} (${name})`);
}

/**
 * A LOST TAP (command #66b, PR #50 small-screens-2: the tab bar's "More" on the Analysis screen took neither touch, runner healthy, no crash, nothing over the label in the tree; the toHome
 * "Home" tab taps from More were lost the same way while swipes of the More list worked). Printed for at most LOST_TAP_EVIDENCE_MAX lost taps, so the next one names its side:
 *  - the APP: was its JavaScript thread busy around the touch (the perf beacon: `jsThreadAtTap`)? A busy or silent thread = APP;
 *  - the SYSTEM: which window has the focus and the window stack top to bottom (a transient navigation bar, a toast, a system dialog over the app), and the input lines of the log
 *    (InputDispatcher drops, untrusted-touch occlusion, the launcher's gesture monitor taking the pointer) since the touch.
 * Never throws.
 */
const LOST_TAP_EVIDENCE_MAX = 6;
let lostTapEvidenceRuns = 0;
async function lostTapEvidence(dev, { step, node, tapAt, perfBefore }) {
  if (lostTapEvidenceRuns >= LOST_TAP_EVIDENCE_MAX) return;
  lostTapEvidenceRuns++;
  const what = `lost tap ${JSON.stringify(step)} at ${node?.bounds?.cx},${node?.bounds?.cy}`;
  try {
    log(`  EVIDENCE ${what}: ${jsThreadAtTap({ before: perfBefore, after: dev.beacon?.channels?.get('perf') ?? null, tapAt, nowMs: Date.now() }).text}`);
  } catch (e) {
    log(`  EVIDENCE ${what}: could not judge the JS thread (${String(e.message).slice(0, 120)})`);
  }
  try {
    const focus = dev.sh('dumpsys window displays | grep -E "mCurrentFocus|mFocusedApp|mTopFullscreenOpaqueWindowState|ransient" | head -10', { timeout: 20_000 });
    log(`  EVIDENCE ${what}: focus: ${String(focus).trim().replace(/\s+/g, ' ').slice(0, 400) || '(nothing)'}`);
    const stack = dev.sh('dumpsys window windows | grep -E "^  Window #" | head -12', { timeout: 20_000 });
    log(`  EVIDENCE ${what}: windows, top first:\n${String(stack).split('\n').filter(Boolean).map((l) => `    ${l.trim().slice(0, 160)}`).join('\n') || '    (none)'}`);
    const input = dev.sh('logcat -d -t 2000 | grep -E "InputDispatcher|Untrusted touch|obscur|Dropping event|pilfer|TouchInteractionService|EdgeBackGesture|ImmersiveMode" | tail -15', { timeout: 30_000 });
    log(`  EVIDENCE ${what}: input lines of the log:\n${String(input).split('\n').filter(Boolean).map((l) => `    ${l.slice(0, 220)}`).join('\n') || '    (none)'}`);
  } catch (e) {
    log(`  EVIDENCE ${what}: could not ask the system (${String(e.message).slice(0, 120)})`);
  }
}

/**
 * WHERE IS THE APP when a touch on a board selected nothing (command #35b: two runs showed the Android LAUNCHER in the photograph taken right after, with the app's beacon still reporting the
 * board). Prints the resumed activity, whether the app's process is alive and the app's own log lines (the crash, the ANR), once per run, so the next red names its cause.
 */
const whereReported = new Set();
/** (command #68b) Who holds the input focus right now, as one short text for a touch scenario's evidence ("focus com.emchess.app (resumed com.emchess.app)"). Never throws. */
function focusNow(dev) {
  try {
    const verdict = inFrontState(dev.sh(IN_FRONT_PROBE, { timeout: 20_000 }), 'com.emchess.app');
    return `focus ${verdict.focused ?? '?'} (resumed ${verdict.resumed ?? '?'}: ${verdict.state === 'front' ? 'in front' : `NOT in front, ${verdict.why}`})`;
  } catch (e) {
    return `focus unreadable (${String(e.message).slice(0, 80)})`;
  }
}
async function whereIsTheApp(dev, when) {
  const key = when.split(',')[0];
  if (whereReported.has(key)) return;
  whereReported.add(key);
  try {
    const resumed = dev.sh('dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -3', { timeout: 20_000 });
    const alive = dev.sh('pidof com.emchess.app || echo "no process"', { timeout: 10_000 });
    log(`  where: (${when}) resumed: ${String(resumed).trim().replace(/\s+/g, ' ').slice(0, 260)} | pid: ${String(alive).trim()} | ${focusNow(dev)}`);
    // (the lines of the whole log buffer that name a death of the app: a crash, a native signal, the low-memory killer, an ANR - `logcat -t 60` showed only the last lines of the buffer, none of them)
    const deaths = dev.sh('logcat -d -t 6000 | grep -E "FATAL EXCEPTION|AndroidRuntime|com.emchess.app.*(died|killed|crash)|Process com.emchess.app|lmkd|SIGSEGV|signal 11|signal 6|Fatal signal|ANR in|Out of memory|OutOfMemory|am_proc_died|am_kill|am_crash" | tail -30', { timeout: 30_000 });
    log(`  where: the death lines of the log:\n${String(deaths).split('\n').filter(Boolean).slice(-30).map((l) => `    ${l.slice(0, 240)}`).join('\n') || '    (none)'}`);
  } catch (e) {
    log(`  where: could not ask the phone (${String(e.message).slice(0, 120)})`);
  }
}

/**
 * THE BOT DID NOT ANSWER (command #51: "the bot did not answer in 30 s before ply 2" on the CI emulator, cause unknown). Prints, once per run, so the next occurrence names its cause:
 * a filtered logcat tail (chromium, cr_*, WebView*, ReactNativeJS, AndroidRuntime, libc and the emulator's GPU failure; at most 80 lines) and the engine lines of the app's own
 * Diagnostics log ("[Engine] ..." / "[EngineBridge] ..." - the bridge watchdog writes there when the WebView process is gone, a remount happens or the engine gave up). Never throws.
 */
let botSilenceReported = false;
async function botSilenceEvidence(dev, when) {
  if (botSilenceReported) return;
  botSilenceReported = true;
  try {
    const tail = filterEngineLogcat(dev.adb(['logcat', '-d', '-t', '4000'], { timeout: 30_000 }));
    log(`  bot silence (${when}): logcat tail (${tail.length} lines of chromium / cr_* / WebView* / ReactNativeJS / AndroidRuntime / libc):\n${tail.map((l) => `    ${l}`).join('\n') || '    (none)'}`);
  } catch (e) {
    log(`  bot silence (${when}): could not read logcat (${String(e.message).slice(0, 120)})`);
  }
  try {
    // The Diagnostics screen is the app's own log. Opening it leaves the game (the caller has already given up on it); every later scenario starts with toHome.
    await toHome(dev);
    await dev.runSteps([{ text: 'More' }, { text: 'Diagnostics' }]);
    const lines = [];
    for (let i = 0; i < 4; i++) {
      await sleep(800);
      const nodes = await dev.dump();
      lines.push(...engineDiagnosticLines(nodes.flatMap((n) => [n.text, n.desc]).filter(Boolean)));
      dev.scrollDown();
    }
    const unique = [...new Set(lines)].slice(-40);
    log(`  bot silence (${when}): the app's Diagnostics log, engine lines (${unique.length}):\n${unique.map((l) => `    ${l}`).join('\n') || '    (none on screen)'}`);
  } catch (e) {
    log(`  bot silence (${when}): could not read the Diagnostics log (${String(e.message).slice(0, 120)})`);
  }
  await backHomeAfterFailure(dev, `bot silence (${when})`);
}

/**
 * A DIAGNOSTICS-SCREEN CHECK FAILED (command #58: "text-fit probe" and "piece gallery pixels" were red on a CI emulator, the job log named no cause). Prints, in this order and each guarded:
 * what the screen shows RIGHT NOW (was it still Diagnostics, the Piece gallery, the Home tab or the launcher?), where the app is (resumed activity, pid, the death lines of the log), the filtered
 * logcat (ReactNativeJS, AndroidRuntime, chromium, ...: the same filter as the bot-silence evidence) and the tail of the app's own Diagnostics log (every timestamped entry). It leaves the
 * screen (the Diagnostics log is read through More); every later scenario starts with toHome. Never throws.
 */
async function diagnosticsCheckEvidence(dev, what) {
  try {
    const now = await dev.look().then((l) => l.nodes).catch(() => []);
    log(`  ${what}: the screen right now shows: ${visibleWords(now, 30).join(' | ') || '(nothing readable)'}`);
  } catch (e) {
    log(`  ${what}: could not read the screen (${String(e.message).slice(0, 120)})`);
  }
  await whereIsTheApp(dev, what);
  try {
    const tail = filterEngineLogcat(dev.adb(['logcat', '-d', '-t', '4000'], { timeout: 30_000 }));
    log(`  ${what}: logcat tail (${tail.length} lines of chromium / cr_* / WebView* / ReactNativeJS / AndroidRuntime / libc):\n${tail.map((l) => `    ${l}`).join('\n') || '    (none)'}`);
  } catch (e) {
    log(`  ${what}: could not read logcat (${String(e.message).slice(0, 120)})`);
  }
  try {
    await toHome(dev);
    await dev.runSteps([{ text: 'More' }, { text: 'Diagnostics' }]);
    const lines = [];
    for (let i = 0; i < 4; i++) {
      await sleep(800);
      const nodes = await dev.dump();
      lines.push(...diagnosticTail(nodes.flatMap((n) => [n.text, n.desc]).filter(Boolean)));
      dev.scrollDown();
    }
    const unique = [...new Set(lines)].slice(-40);
    log(`  ${what}: the app's Diagnostics log, last entries (${unique.length}):\n${unique.map((l) => `    ${l}`).join('\n') || '    (none on screen)'}`);
  } catch (e) {
    log(`  ${what}: could not read the Diagnostics log (${String(e.message).slice(0, 120)})`);
  }
  await backHomeAfterFailure(dev, what);
}

// --- navigation ------------------------------------------------------------------------------------------------------------------------------------------------------------------------
let relaunches = 0;

/**
 * Back to a VERIFIED Home tab (command #66b, `lib/goHome.mjs`): the app has no Android back handling, so its own "‹ Back" / "‹ Menu" links are used; a dialog, a game in progress or a tab tap
 * that never took is cleared by starting the app afresh. It returns only when a tree read after the last touch shows Home (else it throws: a scenario never runs on the wrong screen).
 * (a screen whose tree cannot be read - a game that keeps repainting - is left by starting the app afresh)
 */
async function toHome(dev) {
  dev.anyWindow = false; // every scenario after the launcher-icon one is about the app again
  let perfBefore = null;
  const out = await goHome({
    current: () => dev.current(),
    read: () => dev.dump(),
    tap: (x, y) => {
      perfBefore = dev.beacon?.channels?.get('perf') ?? null;
      dev.tap(x, y);
    },
    onTabLost: ({ node, tapAt }) => lostTapEvidence(dev, { step: { text: 'Home', via: 'toHome' }, node, tapAt, perfBefore }),
    ensureApp: () => dev.ensureForeground('toHome'), // (command #67b: the launcher had the focus and three Home tab taps went to it)
    relaunch: async () => {
      relaunches++;
      // (command #67d) in the online slice "starting the app afresh" is the SIGNED-IN fresh start (it ends on Home): a plain start would reopen the saved match, and a cleared one is signed out
      if (onlineAccount) {
        if (!(await freshSignedIn(dev, onlineAccount, 'for toHome', { endOnHome: true }))) throw new Error('harness could not sign in (the signed-in fresh start of toHome failed every try)');
        return;
      }
      await dev.relaunch();
    },
    waitHome: () => dev.waitHome(120_000),
    sleep,
    log,
  });
  if (out.tabTaps > 1) log(`  toHome: Home reached after ${out.tabTaps} tab taps (a lost tab tap, see the evidence above)`);
  dev.screenChanged(); // (command #71b) Home, verified: its trees are judged whole by the gear check until the run swipes it
  return out;
}

/** After a failure: back to a verified Home so ONE failing scenario never fails the next one (command #66b). Never throws (the next scenario's own toHome says what is wrong). */
async function backHomeAfterFailure(dev, name) {
  try {
    const out = await toHome(dev);
    log(`  (${name}: the app is back on Home: ${out.how})`);
  } catch (e) {
    log(`  (${name}: could not return to Home: ${String(e.message).slice(0, 120)})`);
  }
}

// --- the screens ------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** Screens whose steps need a test-only web fixture or a piece theme set through the page: the Piece gallery covers every theme on the phone itself. */
/**
 * THE SCREENS OF A RUN. The job has a budget of about 25 minutes and a screen costs 20 - 60 s on the CI emulator (every screen of the accessibility tree takes several seconds, the Play menu
 * is a long scroll), so a pull-request run covers the CORE screens - every kind of screen the user named: Home, the Play menu, a setup, a time control, the 2-player, 4-player, Chaturaji and
 * Bughouse (local) games, Puzzles, Analysis, More, Diagnostics - on the small phone, and the board and tab screens on the large one. `--all` (a manual run of the workflow) adds every other
 * screen of the web matrix's lists (rules sheets, the More sub-screens, the other setups).
 */
const CORE_SCREENS = new Set(['home', 'play-menu', 'time-control', 'game-2p', 'setup-chess', 'board-editor','ffa-setup', 'game-ffa', 'giveaway-setup', 'game-giveaway', 'chaturaji-setup', 'game-chaturaji', 'puzzles', 'analysis', 'more', 'more-diagnostics', 'bughouse-setup', 'bughouse-game-single', 'bughouse-game-passplay', 'bughouse-game-dual']);
const LARGE_SCREENS = new Set(['home', 'play-menu', 'game-2p', 'setup-chess', 'board-editor','ffa-setup', 'game-ffa', 'game-chaturaji', 'puzzles', 'analysis', 'more', 'more-diagnostics', 'bughouse-setup', 'bughouse-game-single', 'bughouse-game-dual']);
/** Screens that cannot be driven through the tree: the accessibility tree of the 2-player game screen lags the screen (the photograph is right), so its Options menu cannot be found; the menu's text is checked by the web matrix. */
const TREE_LAGS = new Set(['game-2p-options']);
/**
 * The two-board setups with four humans are REFUSED on a 360 x 640 dp phone, by design (W3a: "This seat setup needs a larger screen. Turn the device to landscape, or put every human on one
 * board."): the run checks that the refusal is what the small phone shows, and plays those games on the large one.
 */
const SMALL_REFUSES = new Map([['bughouse-game-dual', 'bughouse-start'], ['bughouse-game-dual-teammates', 'bughouse-start']]);
const REFUSAL_TEXT = 'This seat setup needs a larger screen';
const phoneScreens = () =>
  [...SCREENS, ...EXTRA_SCREENS]
    .filter((s) => !s.fixture && !s.pieceTheme && !s.webOnly && !TREE_LAGS.has(s.id))
    .filter((s) => (ONLY ? ONLY.has(s.id) : flag('all') || (profile.id === 'small' ? CORE_SCREENS.has(s.id) : LARGE_SCREENS.has(s.id))))
    .map((s) => {
      const stop = profile.id === 'small' ? SMALL_REFUSES.get(s.id) : undefined;
      if (!stop) return s;
      const cut = s.steps.findIndex((step) => step.id === stop);
      return { ...s, steps: s.steps.slice(0, cut), expectText: REFUSAL_TEXT, pieces: undefined, title: `${s.title} (refused on this window)` };
    })
    // `--shard 1/2`: every n-th screen of the list, so the screens of one profile can run in parallel jobs (the same order everywhere)
    .filter((_, index) => index % SHARD.count === SHARD.index);

/**
 * The web matrix finds "the second Classic" in document order; on the phone only what is on screen exists, so that is "the Classic under the heading Local". The headings of the cards on the
 * Play menu (PlayModeSelectScreen) by the order the web steps count them in.
 */
const POSITION_HEADINGS = { Classic: ['Bots', 'Local', 'Engine vs Engine'], 'Setup Chess': ['Bots', 'Local'], Local: [null, '4 Player Giveaway'] };
/**
 * Cards near the end of the Play menu: swipe to the bottom WITHOUT reading the screen between swipes (a tree costs several seconds on the CI emulator, and finding the Bughouse card
 * by looking after each swipe took a minute), then back up to the card. The bottom of the list shows Bughouse, Engine vs Engine and the Board Editor.
 */
const BLIND = { 'Crazy Bughouse': { down: 9 }, 'Chaturaji': { down: 9 }, '4 Player Chess': { down: 9 }, '4 Player Giveaway': { down: 9 } };
/** How long the driver waits after a photograph before it reads the app's position again: longer than the beacon's POST lag, shorter than a bot's think time. */
const BEACON_SETTLE_MS = 400;
function phoneStep(step) {
  const headings = step.text === undefined ? undefined : POSITION_HEADINGS[step.text];
  const positioned = step.nth !== undefined && headings?.[step.nth] ? { text: step.text, below: headings[step.nth] } : step;
  const blind = BLIND[step.label ?? step.id];
  return blind ? { ...positioned, blind } : positioned;
}

/** Every piece of the boards the app reports (the beacon: the position as a FEN, the board's rectangle in screen pixels, its orientation) as a cell to judge. */
function cellsFromBeacon(dev) {
  const cells = [];
  for (const channel of ['state-board-2p', 'state-board-A', 'state-board-B']) {
    const s = dev.beacon.get(channel);
    if (!s || !s.rect || typeof s.fen !== 'string') continue;
    const board = rectOfState(s);
    const rows = s.fen.split(' ')[0].replace(/\[.*\]/, '').split('/');
    rows.forEach((row, r) => {
      let file = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) file += Number(ch);
        else if (/[a-zA-Z]/.test(ch)) {
          const square = 'abcdefgh'[file] + (8 - r);
          const marker = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toLowerCase();
          const rr = squareRect(board, s.orientation ?? 'w', square);
          cells.push({ marker, rect: { x: rr.x, y: rr.y, w: rr.w, h: rr.h }, where: `${channel.replace('state-board-', 'board ')} ${marker} on ${square} (from the app's position)`, badge: channel !== 'state-board-2p' && marker[1] === 'k' });
          file++;
        }
      }
    });
  }
  return cells;
}

async function judgeGamePieces(dev, screen) {
  // Bots keep playing: the position the app reports and the photograph are different moments. The app's position is read BEFORE the photograph and again after a pause longer than the
  // beacon's lag, and only the cells that are identical in both are judged (command #56; stableCells).
  const beaconBefore = screen.pieces?.liveBots ? cellsFromBeacon(dev) : [];
  const { nodes, png } = await dev.look().catch(() => ({ nodes: [], png: dev.screenshot() })); // (a screen with live bots has no readable tree: the app's position stands in for it)
  const cells = [];
  for (const n of nodes) {
    if (!n.bounds) continue;
    // a Bughouse cell: testID "A-e2", label "e2, board A, White Pawn, ..."
    if (/^[AB]-[a-h][1-8]$/.test(n.id)) {
      const marker = markerFromWords(n.desc);
      if (marker) cells.push({ marker, rect: { x: n.bounds.x1, y: n.bounds.y1, w: n.bounds.w, h: n.bounds.h }, where: n.id, badge: marker[1] === "k" });
    }
  }
  if (cells.length === 0) {
    // the 2-player board: each piece is labelled "white king" and is 90 % of its cell, centred
    for (const n of nodes) {
      const m = /^(white|black) (pawn|knight|bishop|rook|queen|king)$/.exec(n.desc);
      if (!m || !n.bounds || n.bounds.w < 10) continue;
      const side = n.bounds.w / 0.9;
      cells.push({ marker: markerFromWords(n.desc), rect: { x: n.bounds.cx - side / 2, y: n.bounds.cy - side / 2, w: side, h: side }, where: `${n.desc} at ${n.bounds.x1},${n.bounds.y1}` });
    }
  }
  // The board is a group for the accessibility service (it takes touches), so its pieces are not in the tree: the APP says where they are (its position and the board's rectangle, the beacon)
  const liveBots = screen.pieces?.liveBots === true;
  if (cells.length === 0 && liveBots) {
    await sleep(BEACON_SETTLE_MS);
    cells.push(...stableCells(beaconBefore, cellsFromBeacon(dev)));
  } else if (cells.length === 0) cells.push(...cellsFromBeacon(dev));
  // The start position is what a FRESH game shows: with live bots it is stale by the time of the photograph (a8 emptied, a7 recaptured), so it is never used there.
  if (cells.length === 0 && !liveBots && ['game-2p', 'bughouse-game-single', 'bughouse-game-passplay'].includes(screen.id)) {
    // the tree of this screen can lag the screen: read the board from the PHOTOGRAPH and judge the pieces of the start position where they stand
    const grid = boardFromScreenshot(png);
    if (grid) for (const [square, marker] of Object.entries(startPositionMarkers())) cells.push({ marker, rect: squareRect(grid, 'w', square), where: `${marker} on ${square} (board read from the photograph)` });
  }
  return { ...judgeCells(png, cells, screen), gameOver: gameOverShown(nodes) };
}

/** The colour verdict on `cells` of the photograph `png` (shared by the tree / beacon judge above and the Bughouse start judge below). */
function judgeCells(png, cells, screen) {
  const issues = [];
  if (cells.length === 0) issues.push('no piece found on the screen at all');
  const seen = new Set(cells.map((c) => c.marker));
  if (screen.pieces.allKinds) for (const c of ['w', 'b']) for (const k of 'pnbrqk') if (!seen.has(c + k)) issues.push(`${c + k} is not on the screen`);
  for (const c of cells) {
    if (c.rect.x < 0 || c.rect.y < 0 || c.rect.x + c.rect.w > png.width || c.rect.y + c.rect.h > png.height) continue;
    // a cell the scroll view clips has a sliver of a box (20 x 0 px): it is not on the screen, there is nothing to judge
    if (c.rect.w < 10 || c.rect.h < 10) continue;
    const problem = judgePieceCell(png, c.rect, c.marker, null, undefined, c.badge === true);
    // a bot may have moved a piece between the tree and the photograph: an empty cell is inconclusive on a screen with live bots, a wrong colour never is
    if (problem && !(screen.pieces.liveBots && problem.includes('no piece found'))) issues.push(`${c.where}: ${problem}`);
  }
  return { issues, count: cells.length };
}

/**
 * THE JUDGED BUGHOUSE GAMES START AND ARE JUDGED AT ONCE (command #67e, lib/bughouseJudge.mjs). The time-control tap is made without the settled-tree wait (a screen whose bots keep
 * playing is never idle: that wait took 51 s and board B's bots mated meanwhile); the boards are read from the APP (the beacon) as soon as board A reports and its rectangle has stood
 * still, and the photograph is taken then. Returns the moment of the tap.
 */
async function startJudgedBughouse(dev, step) {
  const node = await dev.findTappable(phoneStep(step));
  dev.beacon.forgetAll(); // the boards' first reports from here on are this game's
  await dev.tapApp(node.bounds.cx, node.bounds.cy, `the tap ${JSON.stringify(step)}`);
  log(`  tap ${JSON.stringify(step)} -> ${node.cls.split('.').pop()} "${(node.text || node.desc || node.id).slice(0, 30)}" at ${node.bounds.cx},${node.bounds.cy} (the game's start: judged from the app's first reports, no wait for a settled tree)`);
  const reported = (st) => Boolean(st.rect) && typeof st.fen === 'string';
  const a = await dev.beacon.waitFor('state-board-A', reported, 45_000);
  if (!a) throw new Error('the game did not start: board A reported nothing within 45 s of the time-control tap');
  await dev.beacon.waitFor('state-board-B', reported, 6_000);
  // the board's layout may still be settling (its rectangle is re-measured every 1.5 s and sent when it changes): board A is quiet once it stands where it is drawn
  await dev.beacon.settled(['state-board-A'], 2_000, 10_000);
}

/** The pieces of a judged Bughouse game, right after `startJudgedBughouse`: the start check of the boards that wait for the harness, then the colours of the cells that stood still. */
async function judgeBughouseStart(dev, screen) {
  const fens = { A: dev.beacon.get('state-board-A')?.fen ?? null, B: dev.beacon.get('state-board-B')?.fen ?? null };
  const verdict = bughouseStartVerdict({ screenId: screen.id, fens });
  const before = cellsFromBeacon(dev);
  const png = dev.screenshot();
  await sleep(BEACON_SETTLE_MS);
  const cells = stableCells(before, cellsFromBeacon(dev));
  const judged = judgeCells(png, cells, screen);
  return { issues: [...verdict.issues, ...judged.issues], count: judged.count, gameOver: false, early: true, notes: verdict.notes };
}

async function screens(dev) {
  for (const s of phoneScreens()) {
    await scenario(dev, `screen ${s.id}`, async () => {
      await toHome(dev);
      dev.beacon.forgetAll(); // what the boards report from here on is this screen's
      dev.lastAppTapAt = null;
      const judgedBughouse = Boolean(JUDGED_BUGHOUSE_SCREENS[s.id]) && s.pieces?.mode === 'bw';
      if (judgedBughouse) {
        // (command #67e) every step but the time-control tap as usual; that tap starts the game and the pieces are judged from the app's first reports (startJudgedBughouse)
        await dev.runSteps(s.steps.slice(0, -1).map(phoneStep));
        await startJudgedBughouse(dev, s.steps[s.steps.length - 1]);
      } else await dev.runSteps(s.steps.map(phoneStep));
      // (command #67c) the game's age counts from the TAP that started it (the last step, the time-control tap), not from the end of runSteps: that step's wait for a settled tree took 182 s
      // on a live-bots screen and the message said "13 s" when 195 s had passed
      const tappedAt = dev.lastAppTapAt;
      const stepsDoneAt = Date.now();
      if (!judgedBughouse) await sleep(600);
      // (command #67c) a game screen's pieces are judged FIRST, before the text checks read and scroll the tree: the photograph must not wait behind them
      let verdict = null;
      let judgedAt = null;
      if (s.pieces && s.pieces.mode === 'bw') {
        verdict = judgedBughouse ? await judgeBughouseStart(dev, s) : await judgeGamePieces(dev, s);
        judgedAt = Date.now();
      }
      // A screen where bots keep playing never gives uiautomator an idle UI ("could not get idle state"): its tree cannot be read, and the check says so instead of failing for it - the pieces are judged
      // from the app's own position (the beacon), the text by the on-device text-fit probe and the web matrix.
      // (command #67b, PR #51 small-screens-2: the photograph of "bughouse-game-single" came 196 s after "3 min" was tapped - the human seat never moves, so its clock ran out at 180 s, the game
      // was FINISHED and its screen scrolled to the result card: the cells of the tree were photographed through the card. On a live-bots screen the tree is read ONCE per try (a not-idle
      // screen is not waited for three times), and a screen that shows the result card is never judged as a piece check.)
      const live = s.pieces?.liveBots === true;
      if (live) dev.dumpAttempts = 1;
      try {
      let treeNote = '';
      const nodes = await dev.dump().catch((e) => {
        if (!live) throw e;
        treeNote = ' | tree not readable while bots keep playing (' + String(e.message).slice(0, 60) + ')';
        return [];
      });
      const issues = [...crashIssues(nodes), ...textIssues(nodes, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`)];
      let note = `${nodes.length} nodes${treeNote}`;
      const narrow = narrowestLabel(nodes);
      if (narrow) note += `, narrowest label "${narrow.text}" ${narrow.ratio.toFixed(2)}`;
      note += ` | on screen: ${visibleWords(nodes, 14).join(' / ')}`;
      if (s.expectText) {
        // the sentence sits under the seat rows: scroll to it
        const said = await dev.find({ startsWith: s.expectText }).then(() => true, () => false);
        if (!said) issues.push(`the screen does not say "${s.expectText}"`);
      }
      if (verdict) {
        const ageS = gameAgeS({ tappedAt, fallbackAt: stepsDoneAt, now: judgedAt });
        note += ` | pieces read ${ageS} s after the game started (its time-control tap)`;
        for (const n of verdict.notes ?? []) note += ` | ${n}`;
        // (command #67e) a game judged at its start was judged before it could end: a result card in the LATER tree (bots on board B) does not undo that verdict, it is only noted
        if (verdict.early && gameOverShown(nodes)) note += ' | the game had ended by the time of the text checks (after its pieces were judged)';
        if (verdict.gameOver || (!verdict.early && gameOverShown(nodes))) {
          // a FINISHED game is not what the scenario checks: its colours are not judged, and the run says why (never a colour failure)
          issues.push(`the game had ended before its pieces could be judged (result card on the screen, ${ageS} s after the game started): the check came too late, the pieces were not judged`);
        } else {
          issues.push(...verdict.issues);
          note += `, ${verdict.count} pieces judged`;
        }
      }
      await dev.snapshot(`screen-${s.id}`);
      // a failed screen is also PRINTED (a third of its size, base64: `base64 -d` makes a PNG) - the log is the one place every reader of a run can reach
      if (issues.length > 0) log(`PNG64 screen-${s.id} ${encodePng(shrink(dev.screenshot(), 3)).toString('base64')}`);
      record(`screen ${s.id}`, issues, note);
      } finally {
        if (live) dev.dumpAttempts = undefined;
      }
    });
  }
}

// --- the text-fit probe ----------------------------------------------------------------------------------------------------------------------------------------------------------------
async function textFit(dev) {
  await scenario(dev, 'text-fit probe', async () => {
    await toHome(dev);
    await dev.runSteps([{ text: 'More' }, { text: 'Diagnostics' }, { id: 'run-text-fit-check' }]);
    let verdict = null;
    for (let i = 0; i < 10 && !verdict; i++) {
      await sleep(1000);
      const nodes = await dev.dump();
      verdict = parseTextFit(nodes.flatMap((n) => [n.text, n.desc]).filter(Boolean));
      if (!verdict) dev.scrollDown();
    }
    await dev.snapshot('text-fit');
    if (!verdict) {
      record('text-fit probe', ['the probe never wrote its lines to the diagnostic log']);
      return diagnosticsCheckEvidence(dev, 'text-fit probe');
    }
    const issues = [...verdict.mismatches.map((l) => l.trim())];
    if (verdict.bundledFontMissing) issues.push('the bundled font is NOT loaded on the phone');
    record('text-fit probe', issues, verdict.lines[0]?.replace('[TextFit] ', ''));
  });
}

// --- the launcher icon -----------------------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * THE APP ICON AS ANDROID SHOWS IT (command #35). Home key, the launcher's app list, the entry labelled "EM-Chess": its pixels are judged by lib/launcher.mjs (a dark tile, a green and a
 * silver ring - not the old cream crown on green, not a default icon) and the entry is saved as launcher-icon.png / launcher-icon-entry.png (the artifact the user looks at).
 */
async function launcherIcon(dev) {
  await scenario(dev, 'launcher icon', async () => {
    dev.anyWindow = true; // this scenario works ON the launcher: no "bring the app to the front" here (command #67b); the next toHome turns it back off
    dev.stop();
    await sleep(500);
    dev.key(3); // HOME
    await sleep(1500);
    const { w, h } = dev.display;
    dev.swipe(w / 2, h * 0.93, w / 2, h * 0.2, 500); // the app list opens with a swipe up from the bottom of the home screen
    await sleep(1500);
    let entry = null;
    let last = null;
    for (let scroll = 0; scroll < 8 && entry === null; scroll++) {
      last = await dev.look();
      entry = findNodes(last.nodes, { text: 'EM-Chess' }).find((n) => n.pkg !== 'com.emchess.app') ?? null;
      if (entry === null) {
        dev.swipe(w / 2, h * 0.75, w / 2, h * 0.3, 600);
        await sleep(800);
      }
    }
    if (entry === null) {
      await dev.snapshot('FAILED-launcher-icon');
      return record('launcher icon', [`no launcher entry labelled "EM-Chess" in the app list; it showed: ${visibleWords(last?.nodes ?? [], 30).join(' | ')}`]);
    }
    const { png } = last;
    writeFileSync(join(OUT, 'launcher-icon.png'), encodePng(png));
    const box = { x: entry.bounds.x1, y: entry.bounds.y1, w: entry.bounds.w, h: entry.bounds.h };
    writeFileSync(join(OUT, 'launcher-icon-entry.png'), encodePng(crop(png, box)));
    const measured = measureIcon(png, entry.bounds);
    const issues = judgeLauncherIcon(png, entry.bounds);
    const shares = measured ? `dark ${(measured.dark * 100).toFixed(1)} %, green ${(measured.green * 100).toFixed(1)} %, silver ${(measured.silver * 100).toFixed(2)} %, old green ${(measured.oldGreen * 100).toFixed(1)} %, background ${measured.background.join(',')}` : 'no icon pixels';
    if (issues.length > 0) log(`PNG64 launcher-icon-entry ${encodePng(crop(png, box)).toString('base64')}`);
    record('launcher icon', issues, shares);
  });
}

// --- the Piece gallery ----------------------------------------------------------------------------------------------------------------------------------------------------------------
const GALLERY_THEMES = { Classic: 'default', Cburnett: 'cburnett', Merida: 'merida', 'Chess with Checkers': 'checkers' };
/** 4 themes x (24 large cells: 2 colours x 2 squares x 6 kinds, + 5 board themes x 2 squares x 12 game-size cells): a run that judged fewer did not see the whole gallery. */
const GALLERY_CELLS = 4 * (24 + 5 * 2 * 12);
const assetCache = new Map();
function themeAssets(id) {
  if (id === 'default') return null;
  if (!assetCache.has(id)) {
    const assets = {};
    for (const colour of 'wb') for (const kind of 'pnbrqk') assets[colour + kind] = decodePng(readFileSync(join(REPO, 'assets', 'pieces', id, `${colour}${kind}.png`)));
    assetCache.set(id, assets);
  }
  return assetCache.get(id);
}

function parseAnyGalleryLabel(label) {
  const game = parseGalleryLabel(label);
  if (game) return game;
  const large = /^(.+): (white|black) (pawn|knight|bishop|rook|queen|king) on a (light|dark) square$/.exec(label);
  return large ? { theme: large[1], board: 'active', marker: markerFromWords(`${large[2]} ${large[3]}`), square: large[4] } : null;
}

async function gallery(dev) {
  await scenario(dev, 'piece gallery pixels', async () => {
    await toHome(dev);
    await dev.runSteps([{ text: 'More' }, { text: 'Diagnostics' }, { id: 'open-piece-gallery' }]);
    await sleep(1500);
    const judged = new Set();
    const issues = [];
    const perTheme = {};
    const failuresBy = {};
    const lightByTheme = {};
    let stuck = 0;
    for (let page = 0; page < 120 && stuck < 3; page++) {
      const { nodes, png } = await dev.look();
      const viewport = nodes.filter((n) => n.scrollable && n.bounds).sort((a, b) => b.bounds.h * b.bounds.w - a.bounds.h * a.bounds.w)[0]?.bounds ?? { y1: 0, y2: png.height, x1: 0, x2: png.width };
      let fresh = 0;
      for (const n of nodes) {
        if (!n.desc || !n.bounds) continue;
        const parsed = parseAnyGalleryLabel(n.desc);
        if (!parsed) continue;
        const b = n.bounds;
        // only a cell that is wholly on screen: a cell the scroll view clips has a short box (the tree reports the visible part), and every cell is square
        if (b.y1 < viewport.y1 || b.y2 > viewport.y2 || b.x1 < 0 || b.x2 > png.width || Math.abs(b.w - b.h) > 2) continue;
        if (judged.has(n.desc)) continue;
        judged.add(n.desc);
        fresh++;
        const id = GALLERY_THEMES[parsed.theme];
        if (id === undefined) {
          issues.push(`unknown piece theme "${parsed.theme}" in the gallery`);
          continue;
        }
        const problem = judgePieceCell(png, { x: b.x1, y: b.y1, w: b.w, h: b.h }, parsed.marker, themeAssets(id), LIGHT_SHARE_BY_THEME[id]);
        // the light share of every black cell is recorded (the first run of a new judge is read from these numbers): worst per theme, printed at the end of the gallery
        if (parsed.marker[0] === 'b') {
          const measured = lightShareOfCell(png, { x: b.x1, y: b.y1, w: b.w, h: b.h });
          lightByTheme[id] = Math.max(lightByTheme[id] ?? 0, measured);
        }
        perTheme[id] = (perTheme[id] ?? 0) + 1;
        if (problem) {
          issues.push(`${n.desc}: ${problem}`);
          const group = `${id} ${parsed.marker[0] === 'w' ? 'white' : 'black'} on ${parsed.square}`;
          failuresBy[group] = (failuresBy[group] ?? 0) + 1;
          // the first failure of each group is printed as a PNG (the log is the only way out of the runner): decode with `base64 -d`
          if (failuresBy[group] === 1) log(`PNG64 ${n.desc} ${encodePng(crop(png, { x: b.x1, y: b.y1, w: b.w, h: b.h })).toString('base64')}`);
        }
      }
      if (page % 8 === 0) await dev.snapshot(`gallery-${page}`);
      stuck = fresh === 0 ? stuck + 1 : 0;
      // about 55 % of the viewport per page, slowly: pages overlap, and a cell the first page clipped at its edge is whole in the next
      const span = viewport.y2 - viewport.y1;
      dev.swipe(dev.display.w / 2, viewport.y1 + span * 0.8, dev.display.w / 2, viewport.y1 + span * 0.25, 900);
      await sleep(500);
    }
    // (the measured numbers are kept in the log whatever the verdict: a judge is calibrated against them - TESTING.md section 45)
    log(`gallery: the largest light share of a BLACK piece per theme, as photographed: ${JSON.stringify(Object.fromEntries(Object.entries(lightByTheme).map(([k, v]) => [k, Number(v.toFixed(3))])))} (limits ${JSON.stringify(LIGHT_SHARE_BY_THEME)})`);
    if (judged.size < GALLERY_CELLS) issues.push(`only ${judged.size} of ${GALLERY_CELLS} gallery cells were seen and judged`);
    if (Object.keys(failuresBy).length > 0) issues.unshift(`failed cells by group: ${JSON.stringify(failuresBy)}`);
    const incomplete = judged.size < GALLERY_CELLS;
    if (incomplete) log(`  piece gallery pixels: ${judged.size} of ${GALLERY_CELLS} cells judged; evidence follows`);
    if (incomplete) await diagnosticsCheckEvidence(dev, 'piece gallery pixels');
    record('piece gallery pixels', issues, `${judged.size} cells judged:${JSON.stringify(perTheme)}; largest light share of a black piece per theme ${JSON.stringify(Object.fromEntries(Object.entries(lightByTheme).map(([k, v]) => [k, Number(v.toFixed(3))])))} against the limits ${JSON.stringify(LIGHT_SHARE_BY_THEME)}`);
  });
}

// --- touches ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
async function boardNode(dev, id) {
  const nodes = await dev.waitFor(`the board ${id}`, (list) => list.some((n) => (n.id === id || n.desc === id) && n.bounds && n.bounds.w > 50), 30_000);
  const node = nodes.find((n) => (n.id === id || n.desc === id) && n.bounds && n.bounds.w > 50);
  return node.bounds;
}

/** A board's rectangle as the beacon reports it (screen pixels, `measureInWindow` x the density) in the shape the judges take. */
function rectOfState(state) {
  const { x, y, w, h } = state.rect;
  return { x1: x, y1: y, x2: x + w, y2: y + h, w, h, cx: Math.round(x + w / 2), cy: Math.round(y + h / 2) };
}

/** The piece on a square of a FEN ("P", "n", ... or null). */
function pieceOnSquare(fen, square) {
  const rows = fen.split(' ')[0].split('/');
  const row = rows[8 - Number(square[1])];
  let col = 0;
  for (const ch of row) {
    if (/\d/.test(ch)) col += Number(ch);
    else {
      if (col === square.charCodeAt(0) - 97) return ch;
      col++;
    }
  }
  return null;
}

/** Waits (bounded) for the board's channel to say `selected` is `target`; returns the state it said it in, or null. */
const waitSelected = (dev, channel, target, ms) => dev.beacon.waitFor(channel, (s) => s.selected === target, ms);

/**
 * Real touches at the computed middle of squares of the 2-player board: each must leave exactly that square selected (the bug of command #26 was a tap one rank low). The app SAYS what it
 * selected (the beacon: `selected` of `state-board-2p`) and the photograph shows it; the two must agree.
 *
 * The first run (command #29) found that the board took not one of seven `adb input tap`s. Each square is therefore touched first with `input tap` (down and up in the same millisecond) and,
 * when the app does not answer, again with a touch that LASTS 90 ms (`input swipe x y x y 90`, what a finger does), and the app's gesture counters (grant / release / tap, `gestures-board`)
 * say what reached it: nothing at all (the touch never arrived), a grant without a release, or a tap that resolved to another cell. The verdict is in the note of the check; the check fails when
 * even the lasting touch is not understood. A lasting touch is what the rest of the run uses on this board.
 */
async function touches2p(dev) {
  await scenario(dev, 'touch: 2-player board', async () => {
    await toHome(dev);
    dev.beacon.forget('state-board-2p');
    await dev.runSteps([{ text: 'Play' }, playRow('local', 'classic'), { text: '5 min' }]); // by testID: the heading "Local" can scroll away (command #66)
    const issues = [];
    let state = await dev.beacon.waitFor('state-board-2p', (s) => s.rect && s.rect.w > 50, 40_000);
    let board = null;
    let source = 'beacon';
    let rectNote = '';
    if (state) board = rectOfState(state);
    else {
      // no rectangle from the app (a build without the beacon, or a rectangle that never arrived): the tree, then the photograph
      source = 'tree';
      try {
        board = await boardNode(dev, 'chess-board');
      } catch {
        const found = boardFromScreenshot(dev.screenshot());
        if (found) {
          board = found;
          source = 'photograph';
        } else throw new Error(`the 2-player board is not reported by the app, nor in the tree, nor in the photograph (dark squares: ${JSON.stringify(darkSquareMeasure(dev.screenshot()))})`);
      }
      // the app may have reported the position and the selection without a rectangle (the rectangle is only the geometry): the touches are then still judged by what the app says
      const reportedState = dev.beacon.get('state-board-2p');
      if (reportedState === null) issues.push('the app reported no state for the board (no beacon): the board was found without it');
      else {
        log(`the app's state for the 2-player board came without a rectangle: ${JSON.stringify(reportedState)}; the board was found in the ${source}`);
        state = reportedState;
        rectNote = ' (the app reported no rectangle)';
      }
    }
    if (Math.abs(board.w - board.h) > 2) issues.push(`the board is not square: ${board.w}x${board.h}`);
    const orientation = () => dev.beacon.get('state-board-2p')?.orientation ?? 'w';
    const counters = () => ({ grant: 0, tap: 0, release: 0, arrow: 0, highlight: 0, ignore: 0, terminate: 0, ...(dev.beacon.get('gestures-board') ?? {}) });
    const verdicts = { tap: 0, press: 0, neither: 0 };
    const notes = [];
    for (const target of ['e2', 'b1', 'g1', 'a2', 'h2', 'd1', 'a1', 'h1', 'c2', 'f2']) {
      const r = squareRect(board, orientation(), target);
      const before = counters();
      let worked = null;
      for (const method of ['tap', 'press']) {
        if (method === 'tap') dev.tap(r.cx, r.cy);
        else dev.press(r.cx, r.cy, 90);
        if (state && (await waitSelected(dev, 'state-board-2p', target, 1800))) {
          worked = method;
          break;
        }
        if (!state) {
          await sleep(450);
          if (!judgeSelection(dev.screenshot(), board, orientation(), target)) {
            worked = method;
            break;
          }
        }
      }
      const after = counters();
      const delta = Object.fromEntries(Object.keys(after).map((k) => [k, after[k] - before[k]]).filter(([, v]) => v !== 0));
      verdicts[worked ?? 'neither']++;
      if (worked !== 'tap') notes.push(`${target}: ${worked === null ? 'NOT selected by tap or press' : 'only the lasting touch worked'}; the app saw ${JSON.stringify(delta)}, last release ${JSON.stringify(dev.beacon.get('gestures-board')?.lastRelease ?? null)}`);
      if (worked === null) {
        issues.push(`touched ${target} (tap, then a 90 ms press): the app selected ${JSON.stringify(dev.beacon.get('state-board-2p')?.selected ?? null)}; its gesture counters moved by ${JSON.stringify(delta)}`);
        continue;
      }
      // the app says it is selected: the photograph must show the same square (the cell the app draws and the cell computed from the rectangle agree)
      await sleep(350);
      const problem = judgeSelection(dev.screenshot(), board, orientation(), target);
      if (problem) issues.push(`${problem} (the app said ${target} is selected)`);
      dev.press(r.cx, r.cy, 90); // the same square again clears the selection
      if (state) await dev.beacon.waitFor('state-board-2p', (s) => s.selected === null, 1800);
      else await sleep(350);
    }
    // a whole move: e2 then e4 (lasting touches); the app's position must have the pawn on e4 and Black to move, and both squares carry the last-move highlight
    const e2 = squareRect(board, orientation(), 'e2');
    dev.press(e2.cx, e2.cy, 90);
    if (state) await waitSelected(dev, 'state-board-2p', 'e2', 2500);
    else await sleep(400);
    const e4 = squareRect(board, orientation(), 'e4');
    dev.press(e4.cx, e4.cy, 90);
    let moved = null;
    if (state) {
      moved = await dev.beacon.waitFor('state-board-2p', (s) => pieceOnSquare(s.fen, 'e4') === 'P' && s.turn === 'b', 4000);
      if (!moved) issues.push(`after e2 then e4 the app's position is "${dev.beacon.get('state-board-2p')?.fen}", not a pawn on e4 with Black to move`);
    }
    await sleep(900);
    let after = dev.screenshot();
    let colour = (rect) => cornerColour(after, rect);
    const yellow = (c) => c && Math.abs(c[0] - 0xf7) < 16 && Math.abs(c[1] - 0xec) < 16 && Math.abs(c[2] - 0x74) < 24;
    const lastMoveShown = (o) => yellow(colour(squareRect(board, o, 'e2'))) && yellow(colour(squareRect(board, o, 'e4')));
    // Command #30 saw, on the EMULATOR only, the ORIGIN square of the last move drawn yellow and the DESTINATION not, although the app's own state says lastMove = e2, e4. Command #32: on the
    // real phone (Blackview Fort 200, Android 36) BOTH squares are highlighted, so it is not an app bug and is no longer reported as a finding; it stays UNPROVEN as an emulator artefact
    // (TESTING.md section 48: the photograph can precede the repaint of the destination square on the software renderer). The check therefore fails only when the app's state is wrong or
    // NEITHER square is drawn - the app's state is what it judges, the phone is what proves the drawing.
    const originShown = (o) => yellow(colour(squareRect(board, o, 'e2')));
    // The piece slides for a moment (and the emulator is slow): look again for up to 4 s before calling the highlight missing, and say how long it took.
    let waitedMs = 0;
    while (!lastMoveShown('w') && !lastMoveShown('b') && waitedMs < 3000) {
      await sleep(500);
      waitedMs += 500;
      after = dev.screenshot();
      colour = (rect) => cornerColour(after, rect);
    }
    if (waitedMs > 0) log(`2-player last-move highlight: ${lastMoveShown('w') || lastMoveShown('b') ? 'shown' : 'NOT shown'} after ${900 + waitedMs} ms`);
    const appLastMove = dev.beacon.get('state-board-2p')?.lastMove;
    const destinationMissing = !lastMoveShown('w') && !lastMoveShown('b') && (originShown('w') || originShown('b'));
    if (destinationMissing) log('emulator rendering note (not an app finding, the phone shows both squares): the origin e2 is drawn yellow and the destination e4 is not yet (the app says lastMove ' + JSON.stringify(appLastMove) + ')');
    if (!lastMoveShown('w') && !lastMoveShown('b') && !(destinationMissing && JSON.stringify(appLastMove) === '["e2","e4"]')) {
      const hex = (c) => (c ? `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}` : 'none');
      const seen = ['w', 'b'].map((o) => `${o}: e2 ${hex(colour(squareRect(board, o, 'e2')))} e4 ${hex(colour(squareRect(board, o, 'e4')))}`).join('; ');
      issues.push(`after e2-e4 the last-move highlight (#f7ec74) is not on e2 and e4: corner colours ${seen}; the app says lastMove ${JSON.stringify(dev.beacon.get('state-board-2p')?.lastMove ?? null)}, orientation ${orientation()}, selected now: ${selectedSquares(after, board, 'w').join(',') || 'none'}`);
    }
    await dev.snapshot('touch-2p');
    // the finding about the tap, kept in the log whatever the verdict
    log(`2-player board touches: ${JSON.stringify(verdicts)} (tap = input tap worked, press = only the 90 ms touch worked, neither = not selected at all)`);
    log(`  EVIDENCE touch: 2-player board: after the touches: ${focusNow(dev)}`);
    for (const n of notes) log(`  ${n}`);
    record('touch: 2-player board', issues, `board ${board.w}x${board.h} px at ${board.x1},${board.y1} (from the ${source}${rectNote});${JSON.stringify(verdicts)}${destinationMissing ? ' - emulator rendering note: the destination highlight was not drawn (the phone draws both)' : ''}${verdicts.press > 0 ? ' - input tap alone was not understood' : ''}`);
  });
}

/**
 * RACING KINGS, a Local game (command #42; it replaces the step that command #41 put into smoke.mjs, which runs first in EVERY slice and pressed blindly at the square centres of the
 * accessibility tree). It runs in the slice of "touch: 2-player board" and uses its method exactly: the board rectangle comes from the app's beacon (`state-board-2p`), a touch is
 * `input tap`, then the lasting 90 ms press when the app did not select the square (waitSelected), and what is judged is what the app SAYS (the beacon), not the tree.
 * The "Racing Kings" row of the Local card is low in the Play menu (about y 2100 of 2400 on the large phone, below the fold on the small one): it is found with `below: 'Local'` (as "Classic"),
 * and when it stands in the bottom quarter of the window the menu is scrolled one more swipe so the touch does not land in the zone of the floating gear button.
 * The move: e2 -> g3 (the white knight of the start position, a legal move that gives no check); then the position has the knight on g3, Black to move, last move [e2, g3].
 */
/**
 * Home's Play -> the Local card's row of `variant` -> Select Time Control -> "5 min" (command #66, item 0). The row is found by its testID (`play-local-<variant>`, lib/playMenu.mjs): a lookup
 * "under the heading Local" failed whenever the find's own scrolling pushed the heading off the window (PR #49 run 44883195830 attempt 2: "cannot find {"text":"Knightmate","below":"Local"}"
 * with "‹ Menu | Play | Knightmate | 4 Player Variations" on screen; #62b had only fixed the extra swipe AFTER the find). A row in the bottom quarter of the window is scrolled one more swipe and
 * RE-FOUND BY ITS TESTID. Shared by Racing Kings, Torpedo, Knightmate.
 */
async function openLocalRow(dev, variant, what) {
  await openPlayRow(dev, 'local', variant, what);
  await dev.waitFor('the Select Time Control screen', (list) => findNodes(list, { text: 'Select Time Control' }).length > 0, 20_000);
  await dev.runSteps([{ text: '5 min' }]);
}

/** Home's Play -> the row of `variant` in `card` ('local' / 'bots'); see openMenuRow. */
const openPlayRow = (dev, card, variant, what) => openMenuRow(dev, playRow(card, variant), what);

/** Home's Play -> a row of the menu, found by its testID and scrolled clear of the bottom quarter (see openLocalRow); touches it. */
async function openMenuRow(dev, row, what) {
  await dev.runSteps([{ text: 'Play' }]);
  let found = await dev.find(row);
  if (isLowRow(found, dev.display.h)) {
    log(`  the ${what} row is at y ${found.bounds.cy} of ${dev.display.h}: scrolling the Play menu one more swipe`);
    dev.scrollDown();
    await sleep(700);
    const after = await dev.stable();
    found = findNodes(after, row)[0];
    if (!found) throw new Error(`the ${what} row (${row.id}) is not on the screen after the swipe; on screen: ${visibleWords(after, 40).join(' | ')}`);
    log(`  the ${what} row is now at y ${found.bounds.cy}`);
  }
  dev.tap(found.bounds.cx, found.bounds.cy);
}

async function racingKings2p(dev) {
  const name = 'touch: Racing Kings board (Local)';
  await scenario(dev, name, async () => {
    await toHome(dev);
    dev.beacon.forget('state-board-2p');
    await openLocalRow(dev, 'racingKings', 'Racing Kings');
    const issues = [];
    const boardReported = (s) => s.rect && s.rect.w > 50 && s.turn === 'w';
    let state = await dev.beacon.waitFor('state-board-2p', boardReported, 15_000);
    if (!state) {
      // The run of command #42 lost the "5 min" touch once (the Select Time Control screen was still up 50 s later, no game was ever started). A touch the screen did not take is repeated
      // ONCE, and only while that screen is still the one shown (so no second game can be started); the repeat is logged.
      const tree = await dev.look().then((l) => l.nodes).catch(() => []);
      if (findNodes(tree, { text: 'Select Time Control' }).length > 0) {
        log('  the Select Time Control screen is still shown 15 s after the touch on "5 min": touching it once more');
        await dev.runSteps([{ text: '5 min' }]);
      }
      state = await dev.beacon.waitFor('state-board-2p', boardReported, 40_000);
    }
    if (!state) return record(name, [`the Racing Kings board reported no state with a rectangle (the app said ${JSON.stringify(dev.beacon.get('state-board-2p'))}); on screen: ${visibleWords(await dev.look().then((l) => l.nodes).catch(() => []), 30).join(' | ')}`]);
    const board = rectOfState(state);
    if (Math.abs(board.w - board.h) > 2) issues.push(`the board is not square: ${board.w}x${board.h}`);
    // the start position of Racing Kings: the white knight on e2 (and nothing on the third rank)
    if (pieceOnSquare(state.fen, 'e2') !== 'N') issues.push(`the start position is "${state.fen}": no white knight on e2`);
    await dev.snapshot('racing-kings-start');
    const orientation = () => dev.beacon.get('state-board-2p')?.orientation ?? 'w';
    const touch = async (square, until) => {
      const r = squareRect(board, orientation(), square);
      for (const method of ['tap', 'press']) {
        if (method === 'tap') dev.tap(r.cx, r.cy);
        else dev.press(r.cx, r.cy, 90);
        if (await until()) return method;
      }
      return null;
    };
    const first = await touch('e2', () => waitSelected(dev, 'state-board-2p', 'e2', 1800));
    if (first === null) issues.push(`touched e2 (tap, then a 90 ms press): the app selected ${JSON.stringify(dev.beacon.get('state-board-2p')?.selected ?? null)}`);
    else {
      const second = await touch('g3', () => dev.beacon.waitFor('state-board-2p', (s) => pieceOnSquare(s.fen, 'g3') === 'N' && s.turn === 'b', 2500));
      const after = dev.beacon.get('state-board-2p');
      if (second === null) issues.push(`after e2 then g3 the app's position is "${after?.fen}", not a knight on g3 with Black to move (selected ${JSON.stringify(after?.selected ?? null)}, legal targets ${after?.legal})`);
      else if (JSON.stringify(after.lastMove) !== '["e2","g3"]') issues.push(`the app's last move is ${JSON.stringify(after.lastMove)}, not e2-g3`);
      else log(`Racing Kings board: e2 selected by ${first}, g3 played by ${second}; the app's position "${after.fen}"`);
    }
    await dev.snapshot('racing-kings-after-ng3');
    record(name, issues, `board ${board.w}x${board.h} px at ${board.x1},${board.y1} (from the app's beacon)`);
  });
}

/**
 * CAPABLANCA in LANDSCAPE (command #78, Capablanca C3), in the release APK: the game screen locks the window to landscape (expo-screen-orientation) and gives portrait back when
 * it closes. Command #78b: the rotation is read from the WINDOW MANAGER (`dumpsys window displays`: DisplayRotation's mRotation, the app's request it honours, the display's
 * natural vs current size), `dumpsys input` only for display 0's own viewport (the first "orientation=" of PR #63 could be a touch device with no screen, always 0), and the
 * app's OWN window from the board's beacon (`win`, dp). Landscape = the display turned a quarter AND the app's window wider than tall (lib/displayRotation.mjs judgeRotation);
 * portrait on Home = the display not turned. Each wait ends on that condition (bounded: the bound only turns a hang into a failure); a failure prints every source raw.
 */
function readRotation(dev) {
  // (`|| true`: a grep that matches nothing exits 1, and adb passes that on as a thrown error)
  const winText = String(dev.sh(`dumpsys window displays | grep -E "${WINDOW_LINES_PATTERN}" || true`, { timeout: 20_000 }) ?? '');
  const inputText = String(dev.sh(`dumpsys input | grep -E "${INPUT_LINES_PATTERN}" || true`, { timeout: 20_000 }) ?? '');
  return { win: parseWindowRotation(winText), input: parseInputRotation(inputText), winText, inputText };
}

/**
 * Reads until the judge says `want` (or the bound runs out); returns the last reading with its verdict. `channel`: the board whose latest report gives the app's own window, or null (no board:
 * Home). `boardOf(state)` (command #88b, an online game): a second condition on that same report, "it is this game's board" ({ ok, why }); the wait ends when BOTH hold.
 * Every wait prints one line: how long of its bound it took, and the SOURCE and AGE of the report it judged (command #88b: a red run could not say where "360x640 dp" had come from).
 */
async function waitForRotation(dev, want, channel, label, { boundMs = 20_000, boardOf = () => ({ ok: true, why: '' }) } = {}) {
  const t0 = Date.now();
  for (;;) {
    const reading = readRotation(dev);
    const state = channel === null ? null : dev.beacon.get(channel);
    const app = state?.win ?? null;
    const verdict = judgeRotation(want, reading.win, reading.input, app);
    const board = boardOf(state);
    if ((verdict.ok && board.ok) || Date.now() - t0 > boundMs) {
      const afterMs = Date.now() - t0;
      log(`  EVIDENCE ${label}: waited ${afterMs} ms (bound ${boundMs}) for ${want}: ${verdict.ok ? 'yes' : 'NO'} (${verdict.why})${board.why ? `; this game's board: ${board.ok ? 'yes' : 'NO'} (${board.why})` : ''}; read from ${channel === null ? 'Android only' : dev.beacon.describe(channel)}`);
      return { ...reading, app, verdict, board, afterMs };
    }
    await sleep(500);
  }
}

/**
 * Command #83b: waits until the board on `channel` may be touched in landscape (lib/landscapeBoard.mjs: a landscape window and a rectangle no newer report has replaced for two re-measure
 * periods). The bound only turns a hang into a failure; the verdict and the state at the end are logged either way, so a red run says which condition was missing.
 */
async function waitLandscapeBoard(dev, channel, label, boundMs = 25_000) {
  const t0 = Date.now();
  for (;;) {
    const state = dev.beacon.get(channel);
    const verdict = landscapeBoardVerdict(state, dev.beacon.ageMs(channel) ?? 0);
    if (verdict.ok || Date.now() - t0 > boundMs) {
      log(`  EVIDENCE ${label}: board ready for touches after ${Date.now() - t0} ms: ${verdict.ok ? 'yes' : 'NO'} (${verdict.why}); rect ${JSON.stringify(state?.rect ?? null)}`);
      return verdict;
    }
    await sleep(250);
  }
}

/**
 * Command #83b: a tap, then a 90 ms press, on `square` of a Capablanca board; the point is computed from the LATEST report before EACH attempt (the board may have moved since the first) and
 * every attempt logs the rectangle, the window, the turn, `disabled` and the selection the app reported at that moment.
 */
async function touchCapablancaSquare(dev, channel, square, fallbackOrientation, fallbackState, until) {
  for (const method of ['tap', 'press']) {
    const state = dev.beacon.get(channel) ?? fallbackState;
    const r = capablancaSquareRect(rectOfState(state), state?.orientation ?? fallbackOrientation, square);
    log(`  ${touchEvidence(square, method, r, state, dev.beacon.ageMs(channel))}`);
    if (method === 'tap') dev.tap(r.cx, r.cy);
    else dev.press(r.cx, r.cy, 90);
    if (await until()) return method;
  }
  const after = dev.beacon.get(channel);
  log(`  after both touches of ${square}: ${touchEvidence(square, 'none', { cx: '-', cy: '-' }, after, dev.beacon.ageMs(channel))}; gestures ${JSON.stringify(dev.beacon.get('gestures-board'))}`);
  return null;
}

const rawLines = (text, max = 8) =>
  String(text)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, max)
    .map((l) => l.slice(0, 220))
    .join(' || ');

async function capablancaLandscape2p(dev) {
  const name = 'Capablanca: landscape while the game is open, portrait after';
  await scenario(dev, name, async () => {
    await toHome(dev);
    const issues = [];
    const before = readRotation(dev);
    dev.beacon.forget('state-board-2p');
    await openLocalRow(dev, 'capablanca', 'Capablanca');
    const state = await dev.beacon.waitFor('state-board-2p', (s) => s.rect && s.rect.w > 50, 40_000);
    if (!state) issues.push(`the Capablanca board reported no state with a rectangle; on screen: ${visibleWords(await dev.look().then((l) => l.nodes).catch(() => []), 30).join(' | ')}`);
    const during = await waitForRotation(dev, 'landscape', 'state-board-2p', name);
    if (!during.verdict.ok) {
      issues.push(`with the Capablanca game open the screen is not landscape: ${during.verdict.why}`);
      log(`  EVIDENCE ${name}: game open, after ${during.afterMs} ms: ${rotationEvidence(during.win, during.input, during.app)}`);
      log(`  EVIDENCE ${name}: dumpsys window displays: ${rawLines(during.winText) || '(no line)'}`);
      log(`  EVIDENCE ${name}: dumpsys input: ${rawLines(during.inputText, 14) || '(no line)'}`);
      log(`  EVIDENCE ${name}: the app's orientation log (logcat): ${rawLines(String(dev.sh('logcat -d -t 6000 | grep -F "[orientation]" | tail -12 || true', { timeout: 30_000 }) ?? ''), 12) || '(none)'}`);
    }
    await dev.snapshot('capablanca-landscape');
    await toHome(dev);
    const after = await waitForRotation(dev, 'portrait', null, name);
    if (!after.verdict.ok) {
      issues.push(`back on Home the screen is not portrait: ${after.verdict.why}`);
      log(`  EVIDENCE ${name}: Home: ${rotationEvidence(after.win, after.input, null)}; dumpsys window displays: ${rawLines(after.winText) || '(no line)'}`);
    }
    const short = (r) => `wm ${r.win.rotation ?? '?'}/input ${r.input ?? '?'}`;
    record(name, issues, `display rotation ${short(before)} -> ${short(during)}${during.app ? ` app ${during.app.w}x${during.app.h} dp` : ''} (game) -> ${short(after)} (Home)`);
  });
}

/** A square's rectangle on the 10 x 8 Capablanca board (files a..j): the 8 x 8 `squareRect` divides by 8. */
function capablancaSquareRect(board, orientation, square) {
  const cell = board.w / 10;
  const file = 'abcdefghij'.indexOf(square[0]);
  const rank = Number(square.slice(1));
  const col = orientation === 'w' ? file : 9 - file;
  const row = orientation === 'w' ? 8 - rank : rank - 1;
  const x = board.x1 + col * cell;
  const y = board.y1 + row * cell;
  return { x, y, w: cell, h: cell, cx: Math.round(x + cell / 2), cy: Math.round(y + cell / 2) };
}

/**
 * 3 PLAYER CHESS ONLINE (command #93), on the run's own backend, modelled on fourFriendRoom: Challenge Friend -> Create Challenge -> the "3 Player Chess" chip -> Rapid 10 min opens a room of THREE seats;
 * a friend who plays (`backend.sh three-friend <code>`) joins; Start, and a server bot takes the third seat. The phone's own seat is at the bottom whichever it is, so its e2 and e4 lie where
 * `cellCentre` has Red's. The phone waits for its turn, plays e2-e4 by real touches, and the turn must come back after the friend and the bot. Then the app is killed and relaunched: it must be back in
 * the game with the same position. Resigned at the end, so the account is free. Every wait ends on its condition.
 */
async function threePlayerOnline(dev) {
  const name = 'online: 3 Player Chess, friend room, a move and a rejoin';
  await scenario(dev, name, async () => {
    await toHome(dev);
    const issues = [];
    const channel = 'state-board-3p';
    const said = () => dev.beacon.get(channel) ?? null;
    dev.beacon.forget(channel);
    await dev.runSteps([{ text: 'Play' }, { text: 'Challenge Friend' }, { text: 'Create Challenge' }, { label: '3 Player Chess' }, { label: 'Rapid 10 min' }]);
    const created = await dev.waitFor('the room code', (list) => list.some((n) => n.id === 'four-room-code' && /^[A-HJKMNP-Z2-9]{6}$/.test(n.text)), 40_000, 1200);
    const slot = (list, n) => list.find((x) => x.id === `four-room-slot-${n}`)?.text ?? null;
    issues.push(...crashIssues(created), ...textIssues(created, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`));
    if (slot(created, 3) !== 'Bot fills this seat' || slot(created, 4) !== null) issues.push(`the room's seats are not three: 3 = "${slot(created, 3)}", 4 = "${slot(created, 4)}"`);
    execFileSync('bash', ['scripts/android/backend.sh', 'three-friend', created.find((n) => n.id === 'four-room-code').text], { stdio: 'inherit' });
    const joined = await dev.waitFor('the friend in the room', (list) => /^friend/.test(slot(list, 2) ?? ''), 40_000, 1500);
    await dev.snapshot('three-room-joined');
    const start = await dev.findTappable({ id: 'four-room-start' }).catch((e) => void issues.push(`no Start button once the friend is in: ${e.message}`));
    if (!start) return record(name, issues);
    dev.tap(start.bounds.cx, start.bounds.cy);
    const mine = (s) => s.rect && s.rect.w > 50 && s.turn === s.viewSeat;
    const turn = await dev.beacon.waitFor(channel, mine, 60_000);
    if (!turn) issues.push(`the phone's turn did not come within the bound; the app says ${JSON.stringify(said())}`);
    else {
      const seat = turn.viewSeat;
      const move = `${seat}e2-${seat}e4`;
      const touch = async (cell, understood) => {
        const tap = cellCentre(rectOfState(said() ?? turn), cell);
        dev.tap(tap.x, tap.y);
        if (await understood(1800)) return 'tap';
        const press = cellCentre(rectOfState(said() ?? turn), cell);
        dev.press(press.x, press.y, 90);
        return (await understood(2500)) ? 'press' : null;
      };
      const first = await touch('0e2', (ms) => waitSelected(dev, channel, `${seat}e2`, ms));
      // the friend and the bot may have answered already: any new last move counts
      const second = first && (await touch('0e4', (ms) => dev.beacon.waitFor(channel, (s) => s.selected === null && s.lastMove !== turn.lastMove, ms)));
      if (!second) issues.push(`touched ${seat}e2 (${first ?? 'not understood'}) then ${seat}e4: the app says ${JSON.stringify(said())}`);
      else {
        const back = await dev.beacon.waitFor(channel, (s) => mine(s) && s.lastMove !== turn.lastMove && s.lastMove !== move, 60_000);
        if (!back) issues.push(`after ${move} the turn did not come back; the app says ${JSON.stringify(said())}`);
        else {
          await dev.snapshot('three-player-online-move');
          // KILL and RELAUNCH: it is the phone's turn, so the server's position stands still
          dev.stop();
          dev.beacon.forget(channel);
          dev.launch({ timeoutMs: 60_000 });
          const again = await dev.beacon.waitFor(channel, (s) => mine(s) && s.position === back.position, 90_000);
          if (!again) issues.push(`after a kill and a relaunch the board is not the server's "${back.position}"; the app says ${JSON.stringify(said())}`);
          await dev.snapshot('three-player-online-rejoined');
        }
      }
    }
    // (one account, one seat: lib/endGame.mjs)
    const notEnded = await endOnlineGame(dev, { text: 'Resign' });
    if (notEnded) issues.push(notEnded);
    record(name, issues, `the phone's seat was ${turn?.viewSeat ?? '?'}`);
  });
}

/**
 * 6 PLAYER CHESS ONLINE (command #97): threePlayerOnline with six seats, so in LANDSCAPE. The same friend joins and plays; Start, and server bots take the other four seats. The phone's own seat is at
 * the bottom whichever it is, so `wideCellCentre` finds its e2 and e4. It zooms in once and plays e2-e4 by real touches when its turn comes; the turn must come back after the friend and the bots, with
 * the board still where it was in its frame (`box`: a remote move must not move the zoom). Then the app is killed and relaunched: landscape again, and the same position. Resigned at the end; back on
 * Home the screen is portrait. Every wait ends on its condition.
 */
async function sixPlayerOnline(dev) {
  const name = 'online: 6 Player Chess, friend room, a move and a rejoin';
  await scenario(dev, name, async () => {
    await toHome(dev);
    const issues = [];
    const channel = 'state-board-3p';
    const said = () => dev.beacon.get(channel) ?? null;
    dev.beacon.forget(channel);
    await dev.runSteps([{ text: 'Play' }, { text: 'Challenge Friend' }, { text: 'Create Challenge' }, { label: '6 Player Chess' }, { label: 'Rapid 10 min' }]);
    const created = await dev.waitFor('the room code', (list) => list.some((n) => n.id === 'four-room-code' && /^[A-HJKMNP-Z2-9]{6}$/.test(n.text)), 40_000, 1200);
    const slot = (list, n) => list.find((x) => x.id === `four-room-slot-${n}`)?.text ?? null;
    issues.push(...crashIssues(created), ...textIssues(created, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`));
    if (slot(created, 6) !== 'Bot fills this seat' || slot(created, 7) !== null) issues.push(`the room's seats are not six: 6 = "${slot(created, 6)}", 7 = "${slot(created, 7)}"`);
    execFileSync('bash', ['scripts/android/backend.sh', 'three-friend', created.find((n) => n.id === 'four-room-code').text], { stdio: 'inherit' });
    const joined = await dev.waitFor('the friend in the room', (list) => /^friend/.test(slot(list, 2) ?? ''), 40_000, 1500);
    await dev.snapshot('six-room-joined');
    const start = await dev.findTappable({ id: 'four-room-start' }).catch((e) => void issues.push(`no Start button once the friend is in: ${e.message}`));
    if (!start) return record(name, issues);
    dev.tap(start.bounds.cx, start.bounds.cy);
    const mine = (s) => s.rect && s.rect.w > 50 && s.seats === 6 && s.turn === s.viewSeat;
    const turn = await dev.beacon.waitFor(channel, mine, 60_000);
    if (!turn) issues.push(`the phone's turn did not come within the bound; the app says ${JSON.stringify(said())}`);
    else {
      const during = await waitForRotation(dev, 'landscape', channel, name);
      if (!during.verdict.ok) issues.push(`with the game open the screen is not landscape: ${during.verdict.why}`);
      const ready = await waitLandscapeBoard(dev, channel, name);
      if (!ready.ok) issues.push(`the landscape board never settled for touches: ${ready.why}`);
      const seat = turn.viewSeat;
      const move = `${seat}e2-${seat}e4`;
      const whole = said()?.box?.[2] ?? 0;
      await dev.runSteps([{ label: 'Zoom in' }]);
      const zoomed = await dev.beacon.waitFor(channel, (s) => Array.isArray(s.box) && s.box[2] > whole * 1.4, 10_000);
      if (!zoomed) issues.push(`"+" did not zoom the board; the app says ${JSON.stringify(said())}`);
      const touch = async (square, understood) => {
        const tap = wideCellCentre(said() ?? turn, square);
        dev.tap(tap.x, tap.y);
        if (await understood(1800)) return 'tap';
        const press = wideCellCentre(said() ?? turn, square);
        dev.press(press.x, press.y, 90);
        return (await understood(2500)) ? 'press' : null;
      };
      const first = await touch('e2', (ms) => waitSelected(dev, channel, `${seat}e2`, ms));
      const box = JSON.stringify(said()?.box ?? null);
      // the next players may have answered already: any new last move counts
      const second = first && (await touch('e4', (ms) => dev.beacon.waitFor(channel, (s) => s.selected === null && s.lastMove !== turn.lastMove, ms)));
      if (!second) issues.push(`touched ${seat}e2 (${first ?? 'not understood'}) then ${seat}e4: the app says ${JSON.stringify(said())}`);
      else {
        const back = await dev.beacon.waitFor(channel, (s) => mine(s) && s.lastMove !== turn.lastMove && s.lastMove !== move, 90_000);
        if (!back) issues.push(`after ${move} the turn did not come back; the app says ${JSON.stringify(said())}`);
        else {
          if (JSON.stringify(back.box) !== box) issues.push(`the others' moves changed the zoom: the board lay at ${box}, now at ${JSON.stringify(back.box)}`);
          await dev.snapshot('six-player-online-move');
          // KILL and RELAUNCH: it is the phone's turn, so the server's position stands still
          dev.stop();
          dev.beacon.forget(channel);
          dev.launch({ timeoutMs: 60_000 });
          const again = await dev.beacon.waitFor(channel, (s) => mine(s) && s.position === back.position, 90_000);
          if (!again) issues.push(`after a kill and a relaunch the board is not the server's "${back.position}"; the app says ${JSON.stringify(said())}`);
          const rejoined = await waitForRotation(dev, 'landscape', channel, `${name}, after the rejoin`);
          if (!rejoined.verdict.ok) issues.push(`after the rejoin the screen is not landscape: ${rejoined.verdict.why}`);
          await dev.snapshot('six-player-online-rejoined');
        }
      }
    }
    // (one account, one seat: lib/endGame.mjs) Resign stands under the side panel, always in view. The others play on, so the APP says that the seat is given up, not a dump (command #97b); the friend
    // stays and moves no more, so the game stops at its turn and the way Home is read from trees as usual.
    const gaveUp = turn ? async (ms) => (await dev.beacon.waitFor(channel, (s) => multiSeatOut(s, turn.viewSeat), ms)) !== null : null;
    const notEnded = await endOnlineGame(dev, { text: 'Resign' }, { gaveUp });
    if (notEnded) issues.push(`${notEnded}; ${renderRateLine(dev.beacon.perfHistory, Date.now()) || 'no render report'}`);
    await toHome(dev);
    const after = await waitForRotation(dev, 'portrait', null, name);
    if (!after.verdict.ok) issues.push(`back on Home the screen is not portrait: ${after.verdict.why}`);
    record(name, issues, `the phone's seat was ${turn?.viewSeat ?? '?'}`);
  });
}

/**
 * 5 AND 6 PLAYER CHESS at one device (command #94), in the release APK, modelled on capablancaLandscape2p: Play -> the Multi Player Variations card's button (by testID) -> every seat but Red's is set
 * to Human (they are bots until then, command #96) -> 5 min.
 * The game turns the screen to LANDSCAPE. Red plays e2-e4 on the whole board; then "+" is pressed and Blue, who is at the bottom now, plays e2-e4 on the ZOOMED board: where the board lies in its
 * frame comes from the app's beacon (`box`), so a hit test that forgot the zoom would select another cell. Back on Home the screen is portrait again. Every wait ends on its condition.
 */
async function multiPlayerLandscape(dev, seats, buttonId) {
  const name = `${seats} Player Chess: landscape, a move on the whole board and one on the zoomed board, portrait after`;
  await scenario(dev, name, async () => {
    await toHome(dev);
    const issues = [];
    const channel = 'state-board-3p';
    const said = () => dev.beacon.get(channel) ?? null;
    dev.beacon.forget(channel);
    await openMenuRow(dev, { id: buttonId }, `${seats} Player Chess`);
    const people = ['Blue', 'Yellow', 'Green', 'Purple', 'Cyan'].slice(0, seats - 1).map((color) => ({ label: `${color}: human` }));
    await dev.runSteps([...people, { id: 'choose-time-control' }, { text: '5 min' }]);
    const start = await dev.beacon.waitFor(channel, (s) => s.rect && s.rect.w > 50 && s.seats === seats && s.turn === 0, 40_000);
    if (!start) return record(name, [`the ${seats}-player game reported no board state; on screen: ${visibleWords(await dev.look().then((l) => l.nodes).catch(() => []), 30).join(' | ')}`]);
    const during = await waitForRotation(dev, 'landscape', channel, name);
    if (!during.verdict.ok) issues.push(`with the game open the screen is not landscape: ${during.verdict.why}`);
    const ready = await waitLandscapeBoard(dev, channel, name);
    if (!ready.ok) issues.push(`the landscape board never settled for touches: ${ready.why}`);

    const touch = async (square, understood) => {
      const tap = wideCellCentre(said() ?? start, square);
      dev.tap(tap.x, tap.y);
      if (await understood(1800)) return 'tap';
      const press = wideCellCentre(said() ?? start, square);
      dev.press(press.x, press.y, 90);
      return (await understood(2500)) ? 'press' : null;
    };
    const move = async (seat) => {
      const text = `${seat}e2-${seat}e4`;
      const first = await touch('e2', (ms) => waitSelected(dev, channel, `${seat}e2`, ms));
      const second = first && (await touch('e4', (ms) => dev.beacon.waitFor(channel, (s) => s.lastMove === text && s.turn === seat + 1, ms)));
      if (!second) issues.push(`${text} (first touch: ${first ?? 'not understood'}): the app says ${JSON.stringify(said())}`);
      return Boolean(second);
    };

    if (await move(0)) {
      const whole = said()?.box?.[2] ?? 0;
      await dev.runSteps([{ label: 'Zoom in' }]);
      const zoomed = await dev.beacon.waitFor(channel, (s) => s.viewSeat === 1 && Array.isArray(s.box) && s.box[2] > whole * 1.4, 10_000);
      if (!zoomed) issues.push(`"+" did not zoom the board; the app says ${JSON.stringify(said())}`);
      else await move(1);
    }
    const position = said()?.position ?? '?';
    await dev.snapshot(`${seats}-player-zoomed`);
    await toHome(dev);
    const after = await waitForRotation(dev, 'portrait', null, name);
    if (!after.verdict.ok) issues.push(`back on Home the screen is not portrait: ${after.verdict.why}`);
    record(name, issues, `position "${position}"`);
  });
}

/**
 * 5 PLAYER CHESS vs 4 BOTS and 6 PLAYER CHESS vs 5 BOTS (command #96), in the release APK, the landscape twin of threePlayerBots: the setup as it opens (Red is the human, every other seat a bot of
 * ELO 1200) with Maestro (ELO 2400) for Blue -> 5 min. The human zooms in once and plays 0e2 -> 0e4 by real touches on the zoomed board; EVERY bot must answer from the WebView (the turn is back at
 * seat 0 with another last move, and each bot seat has its own logcat line; nodes and ms are printed, not judged), and the part of the board on the screen (`box`) must be the one the human left.
 */
async function multiPlayerBots(dev, seats, buttonId) {
  const name = `${seats} Player Chess vs ${seats - 1} bots: one move on the zoomed board, every bot answers from the WebView`;
  await scenario(dev, name, async () => {
    await toHome(dev);
    const issues = [];
    const channel = 'state-board-3p';
    const said = () => dev.beacon.get(channel) ?? null;
    dev.beacon.forget(channel);
    await openMenuRow(dev, { id: buttonId }, `${seats} Player Chess`);
    await dev.runSteps([{ id: 'pick-bot-1' }, { text: 'Maestro' }, { id: 'choose-time-control' }, { text: '5 min' }]);
    const start = await dev.beacon.waitFor(channel, (s) => s.rect && s.rect.w > 50 && s.seats === seats && s.turn === 0, 40_000);
    if (!start) return record(name, [`the ${seats}-player bot game reported no board state; on screen: ${visibleWords(await dev.look().then((l) => l.nodes).catch(() => []), 30).join(' | ')}`]);
    const during = await waitForRotation(dev, 'landscape', channel, name);
    if (!during.verdict.ok) issues.push(`with the game open the screen is not landscape: ${during.verdict.why}`);
    const ready = await waitLandscapeBoard(dev, channel, name);
    if (!ready.ok) issues.push(`the landscape board never settled for touches: ${ready.why}`);
    const whole = said()?.box?.[2] ?? 0;
    await dev.runSteps([{ label: 'Zoom in' }]);
    const zoomed = await dev.beacon.waitFor(channel, (s) => Array.isArray(s.box) && s.box[2] > whole * 1.4, 10_000);
    if (!zoomed) issues.push(`"+" did not zoom the board; the app says ${JSON.stringify(said())}`);
    // only the rows written after this one are this game's (an earlier game against bots left rows for the same seats)
    const botRows = () => String(dev.sh('logcat -d -t 6000 | grep -F "[multi-seat-bot]" | tail -40 || true', { timeout: 30_000 }) ?? '').split('\n').filter((row) => row.trim() !== '');
    const lastOldRow = botRows().at(-1);

    const touch = async (square, understood) => {
      const tap = wideCellCentre(said() ?? start, square);
      dev.tap(tap.x, tap.y);
      if (await understood(1800)) return 'tap';
      const press = wideCellCentre(said() ?? start, square);
      dev.press(press.x, press.y, 90);
      return (await understood(2500)) ? 'press' : null;
    };
    const first = await touch('e2', (ms) => waitSelected(dev, channel, '0e2', ms));
    const box = JSON.stringify(said()?.box ?? null);
    // the first bots may have answered already: any last move counts
    const second = first && (await touch('e4', (ms) => dev.beacon.waitFor(channel, (s) => s.lastMove !== null, ms)));
    let position = '?';
    if (!second) issues.push(`touched e2 (${first ?? 'not understood'}) then e4: the app says ${JSON.stringify(said())}`);
    else {
      const back = await dev.beacon.waitFor(channel, (s) => s.turn === 0 && s.lastMove !== null && s.lastMove !== '0e2-0e4', 120_000);
      if (!back) issues.push(`the turn did not come back after the ${seats - 1} bots within the bound; the app says ${JSON.stringify(said())}`);
      else {
        position = back.position;
        if (JSON.stringify(back.box) !== box) issues.push(`the bots' moves changed the zoom: the board lay at ${box}, now at ${JSON.stringify(back.box)}`);
      }
      const rows = botRows();
      const text = rows.slice(rows.lastIndexOf(lastOldRow) + 1).join('\n');
      for (let seat = 1; seat < seats; seat++) {
        const line = text.split('\n').map((one) => parseMultiSeatBotLine(one, seat)).filter((one) => one !== null).at(-1);
        if (!line) issues.push(`no "[multi-seat-bot] runner .. seat ${seat}" line in logcat: ${rawLines(text) || '(none)'}`);
        else {
          if (line.runner !== 'webview') issues.push(`seat ${seat}'s search ran in runner ${line.runner}, not webview: ${rawLines(text)}`);
          log(`  EVIDENCE multi-seat-bot (${seats} seats): ${multiSeatBotEvidence(line)}`);
        }
      }
    }
    await dev.snapshot(`${seats}-player-bots-after-answers`);
    await toHome(dev);
    const after = await waitForRotation(dev, 'portrait', null, name);
    if (!after.verdict.ok) issues.push(`back on Home the screen is not portrait: ${after.verdict.why}`);
    record(name, issues, `0e2-0e4 by ${first}/${second}; position after the bots "${position}"`);
  });
}

/**
 * 3 PLAYER CHESS vs TWO BOTS (commands #90, #91), in the release APK: Play -> the Multi Player Variations card's button (by testID) -> the setup: Red is the human, Maestro (ELO 2400) for Blue and
 * for Yellow -> 5 min. The human plays
 * 0e2 -> 0e4 by real touches (the board's rectangle, what it selected and whose turn it is come from the app's beacon; tap, then a 90 ms press as racingKings2p). Blue's and Yellow's bots must
 * answer (the turn is back at seat 0 with another last move), each with its own logcat line saying `runner webview`; nodes and ms are printed, not judged. Waits end on conditions.
 */
async function threePlayerBots(dev) {
  const name = '3 Player Chess vs 2 bots: one move, both bots answer from the WebView';
  await scenario(dev, name, async () => {
    await toHome(dev);
    const channel = 'state-board-3p';
    const said = () => dev.beacon.get(channel) ?? null;
    dev.beacon.forget(channel);
    await openMenuRow(dev, { id: 'three-player-chess-button' }, '3 Player Chess');
    await dev.runSteps([{ id: 'pick-bot-1' }, { text: 'Maestro' }, { id: 'pick-bot-2' }, { text: 'Maestro' }, { id: 'choose-time-control' }, { text: '5 min' }]);
    const start = await dev.beacon.waitFor(channel, (s) => s.rect && s.rect.w > 50 && s.turn === 0, 40_000);
    if (!start) return record(name, [`the 3-player bot game reported no board state; on screen: ${visibleWords(await dev.look().then((l) => l.nodes).catch(() => []), 30).join(' | ')}`]);
    const issues = [];
    const board = () => rectOfState(said() ?? start);
    const touch = async (cell, understood) => {
      const tap = cellCentre(board(), cell);
      dev.tap(tap.x, tap.y);
      if (await understood(1800)) return 'tap';
      const press = cellCentre(board(), cell);
      dev.press(press.x, press.y, 90);
      return (await understood(2500)) ? 'press' : null;
    };
    const first = await touch('0e2', (ms) => waitSelected(dev, channel, '0e2', ms));
    // the bots may have answered already: the human's move is in the position, not in "whose turn"
    const second = first && (await touch('0e4', (ms) => dev.beacon.waitFor(channel, (s) => s.lastMove !== null, ms)));
    if (!second) issues.push(`touched 0e2 (${first ?? 'not understood'}) then 0e4: the app says ${JSON.stringify(said())}`);
    else {
      const back = await dev.beacon.waitFor(channel, (s) => s.turn === 0 && s.lastMove !== null && s.lastMove !== '0e2-0e4', 60_000);
      if (!back) issues.push(`the turn did not come back after both bots within the bound; the app says ${JSON.stringify(said())}`);
      const text = String(dev.sh('logcat -d -t 6000 | grep -F "[multi-seat-bot]" | tail -8 || true', { timeout: 30_000 }) ?? '');
      for (const seat of [1, 2]) {
        const line = text.split('\n').map((one) => parseMultiSeatBotLine(one, seat)).filter((one) => one !== null).at(-1);
        if (!line) issues.push(`no "[multi-seat-bot] runner .. seat ${seat}" line in logcat: ${rawLines(text) || '(none)'}`);
        else {
          if (line.runner !== 'webview') issues.push(`seat ${seat}'s search ran in runner ${line.runner}, not webview: ${rawLines(text)}`);
          log(`  EVIDENCE multi-seat-bot: ${multiSeatBotEvidence(line)}`);
        }
      }
      if (back) log(`3 Player Chess: 0e2-0e4 by ${first}/${second}; position after both bots "${back.position}"`);
    }
    await dev.snapshot('three-player-bots-after-answers');
    await toHome(dev);
    record(name, issues, `board ${board().w}x${board().h} px (from the app's beacon)`);
  });
}

/**
 * CAPABLANCA vs the BOT (command #79, Capablanca C4), in the release APK, modelled on capablancaLandscape2p and racingKings2p: Play -> the Bots card's Capablanca row (by testID) -> Kiddo ->
 * White -> 5 min. The game locks the window to LANDSCAPE (judged as in C3); the human plays e2 -> e4 by real touches on the 10 x 8 board (the rectangle and the turn from the app's beacon,
 * tap then a 90 ms press as racingKings2p); the bot (logic/capablancaBot.ts, its search in slices on the JS thread) must answer: the app's turn is White again with a new last move. Every
 * wait ends on that condition; its bound only turns a hang into a failure. Back on Home the screen is portrait again.
 */
async function capablancaBot2p(dev) {
  const name = 'Capablanca vs bot: one move, the bot answers, in landscape';
  await scenario(dev, name, async () => {
    await toHome(dev);
    const issues = [];
    dev.beacon.forget('state-board-2p');
    await openPlayRow(dev, 'bots', 'capablanca', 'Capablanca (Bots)');
    await dev.runSteps([{ text: 'Kiddo' }, { text: 'White' }, { text: '5 min' }]);
    let state = await dev.beacon.waitFor('state-board-2p', (s) => s.rect && s.rect.w > 50 && s.turn === 'w', 40_000);
    if (!state) return record(name, [`the Capablanca bot game reported no board state; on screen: ${visibleWords(await dev.look().then((l) => l.nodes).catch(() => []), 30).join(' | ')}`]);
    const during = await waitForRotation(dev, 'landscape', 'state-board-2p', name);
    if (!during.verdict.ok) issues.push(`with the Capablanca bot game open the screen is not landscape: ${during.verdict.why}`);
    // the landscape board settles after the rotation (command #83b): a 10 x 8 board is wider than tall in portrait too, so "w > h" proved nothing; wait for a landscape window and a
    // rectangle that two re-measures have left unchanged (lib/landscapeBoard.mjs)
    const ready = await waitLandscapeBoard(dev, 'state-board-2p', name);
    if (!ready.ok) issues.push(`the landscape board never settled for touches: ${ready.why}`);
    state = dev.beacon.get('state-board-2p') ?? state;
    const board = () => rectOfState(dev.beacon.get('state-board-2p') ?? state);
    if (Math.abs(board().w * 8 - board().h * 10) > 20) issues.push(`the board is not 10 x 8: ${board().w}x${board().h}`);
    const touch = (square, until) => touchCapablancaSquare(dev, 'state-board-2p', square, 'w', state, until);
    const first = await touch('e2', () => waitSelected(dev, 'state-board-2p', 'e2', 1800));
    if (first === null) issues.push(`touched e2 (tap, then a 90 ms press): the app selected ${JSON.stringify(dev.beacon.get('state-board-2p')?.selected ?? null)}`);
    else {
      const second = await touch('e4', () => dev.beacon.waitFor('state-board-2p', (s) => s.turn === 'b' && JSON.stringify(s.lastMove) === '["e2","e4"]', 2500));
      if (second === null) issues.push(`after e2 then e4 the app's state is ${JSON.stringify(dev.beacon.get('state-board-2p'))}, not e2-e4 with Black to move`);
      else {
        const answered = await dev.beacon.waitFor('state-board-2p', (s) => s.turn === 'w' && Array.isArray(s.lastMove) && JSON.stringify(s.lastMove) !== '["e2","e4"]', 30_000);
        if (!answered) issues.push(`the bot did not answer 1. e4 within the bound; the app says ${JSON.stringify(dev.beacon.get('state-board-2p'))}`);
        else log(`Capablanca bot: e2-e4 by ${first}/${second}; the bot answered ${JSON.stringify(answered.lastMove)}; position "${answered.fen}"`);
        const botLine = rawLines(String(dev.sh('logcat -d -t 6000 | grep -F "[capablanca-bot]" | tail -3 || true', { timeout: 30_000 }) ?? ''), 3);
        log(`  the bot's own line (logcat): ${botLine || '(none)'}`);
        // command #80: the bot's search runs in the hidden WebView (a JIT), not in the app's JS runner
        const weak = parseCapablancaBotLine(botLine, 400);
        if (weak === null || weak.runner !== 'webview') issues.push(`the bot's logcat line does not say "runner webview elo 400" in the current format: ${botLine || '(none)'}`);
      }
    }
    await dev.snapshot('capablanca-bot-after-answer');
    await toHome(dev);
    // command #80: a STRONG level, measured (printed, not asserted as a speed): Maestro (ELO 2400, node budget 45000) plays White and moves first.
    dev.beacon.forget('state-board-2p');
    await openPlayRow(dev, 'bots', 'capablanca', 'Capablanca (Bots)');
    await dev.runSteps([{ text: 'Maestro' }, { text: 'Black' }, { text: '5 min' }]);
    const strong = await dev.beacon.waitFor('state-board-2p', (s) => s.turn === 'b' && Array.isArray(s.lastMove), 40_000);
    const strongLine = rawLines(String(dev.sh('logcat -d -t 6000 | grep -F "[capablanca-bot] runner" | grep -F "elo 2400" | tail -1 || true', { timeout: 30_000 }) ?? ''), 1);
    const m = parseCapablancaBotLine(strongLine, 2400); // the ONE parser of the bot's line (lib/capablancaBotLine.mjs; command #84b)
    if (!strong) issues.push(`Maestro (White) did not make its first move within the bound; the app says ${JSON.stringify(dev.beacon.get('state-board-2p'))}`);
    else if (!m) issues.push(`Maestro moved ${JSON.stringify(strong.lastMove)} but no "[capablanca-bot] runner .. elo 2400" line in logcat: ${strongLine || '(none)'}`);
    else {
      if (m.runner !== 'webview') issues.push(`Maestro's search ran in runner ${m.runner}, not webview: ${strongLine}`);
      log(`  EVIDENCE capablanca-bot ELO 2400: ${capablancaBotEvidence(m)} (move ${JSON.stringify(strong.lastMove)})`);
    }
    await toHome(dev);
    const after = await waitForRotation(dev, 'portrait', null, name);
    if (!after.verdict.ok) issues.push(`back on Home the screen is not portrait: ${after.verdict.why}`);
    record(name, issues, `board ${board().w}x${board().h} px (from the app's beacon)`);
  });
}

/**
 * TORPEDO, a Local game (Part 2 of the Torpedo task), modelled on racingKings2p: the board rectangle comes from the app's beacon (`state-board-2p`), a touch is `input tap`, then the lasting 90 ms
 * press when the app did not select the square (waitSelected), and what is judged is what the app SAYS (the beacon). The "Torpedo" row of the Local card is low in the Play menu (the Bots card has
 * a Torpedo row too): it is found with `below: 'Local'`, and when it stands in the bottom quarter of the window the menu is scrolled one more swipe and the row re-found by its shift
 * (`rowAfterScroll`), the heading "Local" being off the screen by then (command #45).
 * The moves prove the ONE new rule on the real board: e2 -> e3 (an ordinary step), a7 -> a6, then e3 -> e5, a pawn two squares from the THIRD rank (standard chess would refuse it: the tap on e5 would not
 * play). The game screen's board moves down when the strip of moves appears with the first move, so the rectangle is read again from the beacon before every touch.
 */
async function torpedo2p(dev) {
  const name = 'touch: Torpedo board (Local)';
  await scenario(dev, name, async () => {
    await toHome(dev);
    dev.beacon.forget('state-board-2p');
    await openLocalRow(dev, 'torpedo', 'Torpedo');
    const issues = [];
    const boardReported = (s) => s.rect && s.rect.w > 50 && s.turn === 'w';
    let state = await dev.beacon.waitFor('state-board-2p', boardReported, 15_000);
    if (!state) {
      // a "5 min" touch the screen did not take is repeated ONCE, and only while the Select Time Control screen is still the one shown (so no second game can be started)
      const tree = await dev.look().then((l) => l.nodes).catch(() => []);
      if (findNodes(tree, { text: 'Select Time Control' }).length > 0) {
        log('  the Select Time Control screen is still shown 15 s after the touch on "5 min": touching it once more');
        await dev.runSteps([{ text: '5 min' }]);
      }
      state = await dev.beacon.waitFor('state-board-2p', boardReported, 40_000);
    }
    if (!state) return record(name, [`the Torpedo board reported no state with a rectangle (the app said ${JSON.stringify(dev.beacon.get('state-board-2p'))}); on screen: ${visibleWords(await dev.look().then((l) => l.nodes).catch(() => []), 30).join(' | ')}`]);
    const board0 = rectOfState(state);
    if (Math.abs(board0.w - board0.h) > 2) issues.push(`the board is not square: ${board0.w}x${board0.h}`);
    // the start position of Torpedo is the ordinary one: the white pawn on e2 and nothing on e3
    if (pieceOnSquare(state.fen, 'e2') !== 'P' || pieceOnSquare(state.fen, 'e3')) issues.push(`the start position is "${state.fen}": not the ordinary chess position`);
    await dev.snapshot('torpedo-start');
    const latest = () => dev.beacon.get('state-board-2p');
    // one move: the rectangle and the orientation are read from the latest report of the board each time; the touch is a tap, then a 90 ms press, and the move is judged by the app's own position
    const playMove = async (from, to, landed) => {
      const select = async (square, until) => {
        const current = latest();
        const r = squareRect(rectOfState(current), current?.orientation ?? 'w', square);
        for (const method of ['tap', 'press']) {
          if (method === 'tap') dev.tap(r.cx, r.cy);
          else dev.press(r.cx, r.cy, 90);
          if (await until()) return method;
        }
        return null;
      };
      const first = await select(from, () => waitSelected(dev, 'state-board-2p', from, 1800));
      if (first === null) return `touched ${from} (tap, then a 90 ms press): the app selected ${JSON.stringify(latest()?.selected ?? null)}`;
      const second = await select(to, () => dev.beacon.waitFor('state-board-2p', landed, 2500));
      if (second === null) return `after ${from} then ${to} the app's position is "${latest()?.fen}" (selected ${JSON.stringify(latest()?.selected ?? null)}, legal targets ${latest()?.legal})`;
      log(`Torpedo board: ${from} selected by ${first}, ${to} played by ${second}; the app's position "${latest()?.fen}"`);
      return null;
    };
    let problem = await playMove('e2', 'e3', (s) => pieceOnSquare(s.fen, 'e3') === 'P' && s.turn === 'b');
    if (!problem) {
      await sleep(2500); // the strip of moves appeared with the first move and the board moved down: wait for its last rectangle
      problem = await playMove('a7', 'a6', (s) => pieceOnSquare(s.fen, 'a6') === 'p' && s.turn === 'w');
    }
    if (!problem) {
      await sleep(1500);
      // THE RULE: a pawn two squares ahead from the 3rd rank. Standard chess has no such move; the app's own legal targets for e3 must include e5 as well as e4.
      problem = await playMove('e3', 'e5', (s) => pieceOnSquare(s.fen, 'e5') === 'P' && pieceOnSquare(s.fen, 'e3') === null && s.turn === 'b');
      if (!problem && JSON.stringify(latest()?.lastMove) !== '["e3","e5"]') problem = `the app's last move is ${JSON.stringify(latest()?.lastMove)}, not e3-e5`;
    }
    if (problem) issues.push(problem);
    await dev.snapshot('torpedo-after-e3-e5');
    record(name, issues, `board ${board0.w}x${board0.h} px at ${board0.x1},${board0.y1} (from the app's beacon); the double step from the 3rd rank ${problem ? 'was NOT played' : 'was played'}`);
  });
}

/**
 * KNIGHTMATE, a Local game (Part 2 of the Knightmate task), modelled on racingKings2p / torpedo2p: the board rectangle comes from the app's beacon (`state-board-2p`), a touch is `input tap`, then the
 * lasting 90 ms press when the app did not select the square (waitSelected), and what is judged is what the app SAYS (the beacon). The "Knightmate" row of the Local card is the LOWEST row of the Play menu (the
 * Bots card has one too): it is found with `below: 'Local'`, and when it stands in the bottom quarter of the window the menu is scrolled one more swipe and the row re-found by its shift (`rowAfterScroll`),
 * the heading "Local" being off the screen by then (command #45).
 * The moves prove the new pieces on the real board: the start position has the Commoner "M" on b1 (and the royal knight "K" on e1, no king), then e1 -> f3 (the ROYAL KNIGHT jumps over its own pawns: a
 * king could not move there) and e8 -> f6. The game screen's board moves down when the strip of moves appears with the first move, so the rectangle is read again from the beacon before every touch.
 */
async function knightmate2p(dev) {
  const name = 'touch: Knightmate board (Local)';
  await scenario(dev, name, async () => {
    await toHome(dev);
    dev.beacon.forget('state-board-2p');
    await openLocalRow(dev, 'knightmate', 'Knightmate');
    const issues = [];
    const boardReported = (s) => s.rect && s.rect.w > 50 && s.turn === 'w';
    let state = await dev.beacon.waitFor('state-board-2p', boardReported, 15_000);
    if (!state) {
      // a "5 min" touch the screen did not take is repeated ONCE, and only while the Select Time Control screen is still the one shown (so no second game can be started)
      const tree = await dev.look().then((l) => l.nodes).catch(() => []);
      if (findNodes(tree, { text: 'Select Time Control' }).length > 0) {
        log('  the Select Time Control screen is still shown 15 s after the touch on "5 min": touching it once more');
        await dev.runSteps([{ text: '5 min' }]);
      }
      state = await dev.beacon.waitFor('state-board-2p', boardReported, 40_000);
    }
    if (!state) return record(name, [`the Knightmate board reported no state with a rectangle (the app said ${JSON.stringify(dev.beacon.get('state-board-2p'))}); on screen: ${visibleWords(await dev.look().then((l) => l.nodes).catch(() => []), 30).join(' | ')}`]);
    const board0 = rectOfState(state);
    if (Math.abs(board0.w - board0.h) > 2) issues.push(`the board is not square: ${board0.w}x${board0.h}`);
    // the Knightmate start position: the royal knight "K" on e1 / "k" on e8 and the Commoners "M" / "m" on b1 and g1 (b8 and g8)
    if (state.fen.split(' ')[0] !== 'rmbqkbmr/pppppppp/8/8/8/8/PPPPPPPP/RMBQKBMR') issues.push(`the start position is "${state.fen}": not the Knightmate position`);
    await dev.snapshot('knightmate-start');
    const latest = () => dev.beacon.get('state-board-2p');
    // one move: the rectangle and the orientation are read from the latest report of the board each time; the touch is a tap, then a 90 ms press, and the move is judged by the app's own position
    const playMove = async (from, to, landed) => {
      const select = async (square, until) => {
        const current = latest();
        const r = squareRect(rectOfState(current), current?.orientation ?? 'w', square);
        for (const method of ['tap', 'press']) {
          if (method === 'tap') dev.tap(r.cx, r.cy);
          else dev.press(r.cx, r.cy, 90);
          if (await until()) return method;
        }
        return null;
      };
      const first = await select(from, () => waitSelected(dev, 'state-board-2p', from, 1800));
      if (first === null) return `touched ${from} (tap, then a 90 ms press): the app selected ${JSON.stringify(latest()?.selected ?? null)}`;
      const second = await select(to, () => dev.beacon.waitFor('state-board-2p', landed, 2500));
      if (second === null) return `after ${from} then ${to} the app's position is "${latest()?.fen}" (selected ${JSON.stringify(latest()?.selected ?? null)}, legal targets ${latest()?.legal})`;
      log(`Knightmate board: ${from} selected by ${first}, ${to} played by ${second}; the app's position "${latest()?.fen}"`);
      return null;
    };
    // THE RULE: the royal knight (K) jumps e1 -> f3 over its own pawns. A king would never be allowed there.
    let problem = await playMove('e1', 'f3', (s) => pieceOnSquare(s.fen, 'f3') === 'K' && pieceOnSquare(s.fen, 'e1') === null && s.turn === 'b');
    if (!problem && JSON.stringify(latest()?.lastMove) !== '["e1","f3"]') problem = `the app's last move is ${JSON.stringify(latest()?.lastMove)}, not e1-f3`;
    if (!problem) {
      await sleep(2500); // the strip of moves appeared with the first move and the board moved down: wait for its last rectangle
      problem = await playMove('e8', 'f6', (s) => pieceOnSquare(s.fen, 'f6') === 'k' && s.turn === 'w');
    }
    if (problem) issues.push(problem);
    await dev.snapshot('knightmate-after-kf3-kf6');
    record(name, issues, `board ${board0.w}x${board0.h} px at ${board0.x1},${board0.y1} (from the app's beacon); the royal knight's jump e1-f3 ${problem ? 'was NOT played' : 'was played'}`);
  });
}

/**
 * FROM POSITION (command #53, Part 2), modelled on racingKings2p / torpedo2p: Play -> From Position -> the FEN typed into the Board Editor's field (Black to move) -> Play from here ->
 *  (a) vs Bot (the lowest level, Kiddo; the human is White, so BLACK, the bot, is to move at once): the real Stockfish must answer within the time budget, and its move must be one of the legal
 *      Black moves of the typed position (judged with chess.js on the app's own beacon FEN);
 *  (b) Local: one legal Black move (d7-d5) registers on the real board.
 * The Play menu's "From Position" entry is low in the menu (the Board Editor card), and in the Board Editor the FEN field, "Play from here" and the Local / vs Bot choice sit below the board and the palette: `scrollUntilVisible` (hierarchy.mjs; swipes from above the
 * keyboard, bounded, bounds logged) brings each one up before it is touched (command #54b). The field is read back from the accessibility tree after typing (typeFen) and must equal the FEN.
 * Not in smoke.mjs (TESTING.md 45-46); proven by the android-e2e run, never by a local run (no emulator in a cloud session).
 */
const FROM_POSITION_FEN = '4k3/pppp4/8/8/8/8/4PPPP/4K3 b - - 0 7';
const FROM_POSITION_BOT_BUDGET_MS = 90_000;

/** Scrolls (scrollUntilVisible: bounded swipes from above a soft keyboard, bounds logged each step) until `step`'s control is tappable, then taps it. `upper`: how high it must stand (0.55 while a keyboard may be up). */
async function tapReachable(dev, step, what, { upper = 0.7 } = {}) {
  const hit = await scrollUntilVisible(dev, what, (nodes) => findNodes(nodes, step)[0], { log, sleep, upper });
  dev.tap(hit.bounds.cx, hit.bounds.cy);
  await sleep(700);
}

/**
 * Home -> Play -> From Position -> type `fen` -> Play from here: leaves the editor showing its Local / vs Bot choice.
 * Order of the Board Editor (BoardSetupScreen, one ScrollView): hint, BOARD, Starting Position / Clear Board, PALETTE, Side to move, Castling, FEN field (testID "fen-input"), Copy / Load,
 * error text, "Play from here", the Local / vs Bot choice (after it), "Analyze this position". So the FEN field, "Play from here" and the choice are all below the first screenful: each is
 * reached by scrollUntilVisible. "Load" is NOT needed: "Play from here" plays what the FEN box shows (handlePlayFromHere reads fenInput), and a tap on Load with the keyboard up would only
 * close the keyboard (ScrollView keepTaps "never"): the same holds for the first tap on "Play from here", so that tap is repeated ONCE when the choice did not appear.
 */
async function enterFromPosition(dev, fen) {
  await toHome(dev);
  dev.beacon.forget('state-board-2p');
  await dev.runSteps([{ text: 'Play' }]);
  await tapReachable(dev, FROM_POSITION_ROW, 'the From Position entry of the Play menu');
  await dev.waitFor('the Board Editor', (list) => findNodes(list, { text: 'Starting Position' }).length > 0, 30_000);
  const fenField = (list) => findNodes(list, { id: 'fen-input' })[0] ?? byClass(list, 'EditText')[0];
  const field = await scrollUntilVisible(dev, 'the FEN field (fen-input)', fenField, { log, sleep });
  dev.tap(field.bounds.cx, field.bounds.cy);
  await sleep(500);
  dev.typeFen(fen);
  await sleep(800);
  const typed = byClass(await dev.dump(), 'EditText')[0];
  if (!typed || typed.text !== fen) throw new Error(`the FEN field reads "${typed?.text}" after typing, not "${fen}"`);
  for (let attempt = 1; ; attempt++) {
    await tapReachable(dev, { text: 'Play from here' }, `the Play from here button (try ${attempt})`, { upper: 0.55 });
    await sleep(500);
    const list = await dev.dump();
    if (findNodes(list, { text: 'Local (2 players)' }).length > 0) return;
    if (attempt >= 2) throw new Error(`"Play from here" did not offer the Local / vs Bot choice after ${attempt} taps; on screen: ${visibleWords(list, 40).join(' | ')}`);
    log('  Play from here: no Local / vs Bot choice yet (the first tap may only have closed the keyboard): tapping once more');
  }
}

async function fromPosition2p(dev) {
  const placementTurnCastling = (fen) => fen.split(' ').slice(0, 3).join(' ');
  const botName = 'From Position: vs Bot (Black to move), the real Stockfish answers';
  await scenario(dev, botName, async () => {
    const issues = [];
    await enterFromPosition(dev, FROM_POSITION_FEN);
    await tapReachable(dev, { text: 'vs Bot' }, 'the vs Bot choice');
    // the lowest level, the human is White: Black (the bot) is to move in the typed position, so the bot opens the game
    await dev.runSteps([{ text: 'Kiddo' }, { text: 'White' }, { text: '5 min' }]);
    const legalReplies = new Set(
      new Chess(FROM_POSITION_FEN).moves({ verbose: true }).map((m) => {
        const game = new Chess(FROM_POSITION_FEN);
        game.move(m);
        return placementTurnCastling(game.fen());
      })
    );
    const answered = await dev.beacon.waitFor('state-board-2p', (s) => s.rect && s.rect.w > 50 && s.fen.split(' ')[1] === 'w', FROM_POSITION_BOT_BUDGET_MS);
    if (!answered) {
      await botSilenceEvidence(dev, 'the From Position game (Black to move)');
      return record(botName, [`Stockfish did not move for Black within ${FROM_POSITION_BOT_BUDGET_MS / 1000} s (the app's last report: ${JSON.stringify(dev.beacon.get('state-board-2p'))})`]);
    }
    if (!legalReplies.has(placementTurnCastling(answered.fen))) issues.push(`the app's position after the bot's move is "${answered.fen}": not one of the ${legalReplies.size} legal Black moves of "${FROM_POSITION_FEN}"`);
    if (findNodes(await dev.dump(), { text: 'From Position' }).length === 0) issues.push('the game screen does not say "From Position"');
    await dev.snapshot('from-position-bot');
    record(botName, issues, `Stockfish (Kiddo) moved for Black; the app's position "${answered.fen}"`);
  });

  const localName = 'From Position: Local (Black to move), one legal move registers';
  await scenario(dev, localName, async () => {
    const issues = [];
    await enterFromPosition(dev, FROM_POSITION_FEN);
    await tapReachable(dev, { text: 'Local (2 players)' }, 'the Local (2 players) choice');
    await dev.runSteps([{ text: '5 min' }]);
    const boardReported = (s) => s.rect && s.rect.w > 50 && placementTurnCastling(s.fen) === placementTurnCastling(FROM_POSITION_FEN);
    let state = await dev.beacon.waitFor('state-board-2p', boardReported, 20_000);
    if (!state) {
      // a "5 min" touch the screen did not take is repeated ONCE, and only while the Select Time Control screen is still the one shown (so no second game can be started)
      if (findNodes(await dev.dump(), { text: 'Select Time Control' }).length > 0) await dev.runSteps([{ text: '5 min' }]);
      state = await dev.beacon.waitFor('state-board-2p', boardReported, 40_000);
    }
    if (!state) return record(localName, [`the Local From Position board reported no start state with a rectangle (the app said ${JSON.stringify(dev.beacon.get('state-board-2p'))}); on screen: ${visibleWords(await dev.dump(), 30).join(' | ')}`]);
    const latest = () => dev.beacon.get('state-board-2p');
    const touch = async (square, until) => {
      const current = latest();
      const r = squareRect(rectOfState(current), current?.orientation ?? 'w', square);
      for (const method of ['tap', 'press']) {
        if (method === 'tap') dev.tap(r.cx, r.cy);
        else dev.press(r.cx, r.cy, 90);
        if (await until()) return method;
      }
      return null;
    };
    const first = await touch('d7', () => waitSelected(dev, 'state-board-2p', 'd7', 1800));
    if (first === null) issues.push(`touched d7 (tap, then a 90 ms press): the app selected ${JSON.stringify(latest()?.selected ?? null)}`);
    else {
      const second = await touch('d5', () => dev.beacon.waitFor('state-board-2p', (s) => pieceOnSquare(s.fen, 'd5') === 'p' && s.fen.split(' ')[1] === 'w', 2500));
      if (second === null) issues.push(`after d7 then d5 the app's position is "${latest()?.fen}" (selected ${JSON.stringify(latest()?.selected ?? null)}, legal targets ${latest()?.legal})`);
      else log(`From Position Local: d7 selected by ${first}, d5 played by ${second}; the app's position "${latest()?.fen}"`);
    }
    await dev.snapshot('from-position-local');
    record(localName, issues, 'Black moved first from the typed position');
  });
}

/**
 * BOARD EDITOR GRID (command #55): Play -> From Position opens the Board Editor. On the 360 dp slice its 64 squares used to wrap after 7 (AppPressable's 44 dp floor grew each 41 dp
 * square) and the board overlapped "Starting Position / Clear Board". Read from the accessibility tree (the squares' labels "e4, empty" / "e1, white king"): 64 squares forming 8 distinct
 * columns and 8 rows (rank 8 on top), equal in size, none overlapping another, the board above the two toolbar buttons (lib/editorGrid.mjs `checkEditorGrid`, unit-tested in
 * androidEditorGrid.test.ts). Not in smoke.mjs (TESTING.md 45-46); proven by the android-e2e run, never by a local run (no emulator in a cloud session).
 */
async function boardEditorGrid(dev) {
  const name = 'Board Editor: the 64 squares are 8 columns x 8 rows and none overlaps the toolbar';
  await scenario(dev, name, async () => {
    await toHome(dev);
    await dev.runSteps([{ text: 'Play' }]);
    await tapReachable(dev, FROM_POSITION_ROW, 'the From Position entry of the Play menu');
    await dev.waitFor('the Board Editor', (list) => findNodes(list, { text: 'Starting Position' }).length > 0, 30_000);
    const nodes = await dev.dump();
    const issues = checkEditorGrid(nodes);
    await dev.snapshot('board-editor-grid');
    const squares = editorSquares(nodes);
    const left = Math.min(...squares.map((s) => s.bounds.x1));
    const right = Math.max(...squares.map((s) => s.bounds.x2));
    record(name, issues, `${squares.length} squares, the board spans x ${left}..${right} px`);
  });
}

/**
 * FINGER-DRAWN ARROWS on the 2-player board (command #32), straight after the e2-e4 of the touch check: Black is to move, and two arrows are drawn - one from a Black piece, one from a White
 * piece (ANY turn, several at once) - by a finger held and dragged (`drawArrow`). The app reports the number of arrows on the board (beacon `arrows`): 2 after the drawing, the position and the
 * selection unchanged (drawing never moves or selects), and 0 after a move is played (e7-e5) - the arrows stay until a move.
 */
async function arrows2p(dev) {
  const name = 'touch: 2-player arrows';
  await scenario(dev, name, async () => {
    const issues = [];
    const state0 = await dev.beacon.waitFor('state-board-2p', (s) => s.rect && s.rect.w > 50 && s.turn === 'b', 8000);
    if (!state0) return record(name, ['the 2-player board is not at the position after e2-e4 (the touch check before it did not leave it there)']);
    await sleep(2500); // the strip of moves appeared with the first move and the board moved down: wait for its last rectangle
    const latest = dev.beacon.get('state-board-2p');
    const board = rectOfState(latest);
    const o = latest.orientation ?? 'w';
    const at = (square) => squareRect(board, o, square);
    const draw = (from, to) => dev.drawArrow(at(from).cx, at(from).cy, at(to).cx, at(to).cy);
    const fen = latest.fen;
    draw('b8', 'c6'); // Black's idea, on Black's own turn
    // (command #71f) the count after EACH drawing: PR #56 large-touch counted 1 of 2 and could not say which drawing was lost
    const one = await dev.beacon.waitFor('state-board-2p', (s) => s.arrows >= 1, 4000);
    log(`  EVIDENCE ${name}: after the first drawing (b8-c6) the app counts ${one ? one.arrows : `${dev.beacon.get('state-board-2p')?.arrows ?? 'none'} (waited 4 s)`}`);
    draw('g1', 'f3'); // White's idea, on the opponent's turn: ANY turn
    const two = await dev.beacon.waitFor('state-board-2p', (s) => s.arrows === 2, 6000);
    const after = dev.beacon.get('state-board-2p');
    if (!two) issues.push(`two arrows were drawn by held-and-dragged fingers: the app counts ${after?.arrows ?? 'none'}`);
    if (after?.fen !== fen) issues.push(`drawing arrows changed the position: "${fen}" -> "${after?.fen}"`);
    if (after?.selected) issues.push(`drawing arrows selected ${after.selected}`);
    if (two) {
      // a move clears them (and the move still works after drawing): e7 then e5
      dev.press(at('e7').cx, at('e7').cy, 90);
      await waitSelected(dev, 'state-board-2p', 'e7', 2500);
      dev.press(at('e5').cx, at('e5').cy, 90);
      const cleared = await dev.beacon.waitFor('state-board-2p', (s) => s.arrows === 0 && s.fen !== fen, 5000);
      if (!cleared) issues.push(`after the move e7-e5 the arrows were not cleared (arrows ${dev.beacon.get('state-board-2p')?.arrows}, position "${dev.beacon.get('state-board-2p')?.fen}")`);
    }
    await dev.snapshot('touch-2p-arrows');
    log(`  EVIDENCE ${name}: after the drawings: ${focusNow(dev)}`);
    record(name, issues, `arrows ${after?.arrows ?? 'none'} after two drawings, cleared by a move: ${issues.length === 0}`);
  });
}

/** Both Bughouse boards: a touch at the computed middle of e2 on EACH board must select it there, the app must say the same, and the other board's selection must stay. */
async function touchesBughouse(dev, inset = false) {
  const name = inset ? 'touch: Bughouse boards (status bar inset)' : 'touch: Bughouse boards';
  await scenario(dev, name, async () => {
    // four humans on two boards need more than a 360 x 640 dp window (the setup refuses them, checked by the screens above): the two-board touches run on the large phone
    if (profile.id === 'small') return record(name, [], 'skipped on the small phone: the two-board setup is refused there by design');
    // THE PHONE'S FRAME (command #30): the emulator is edge-to-edge, so the window frame and the app's root frame coincide and the reverted fix of #26 (a touch origin read in the window
    // frame) still passed. With the inset the APK runs with its root view BELOW the status bar, like the phone that showed the bug, and the app itself reports the offset (checked below).
    if (inset) {
      await dev.setFitSystemWindows(true);
      await dev.waitHome(180_000);
    }
    try {
      await touchesBughouseBody(dev, name, inset);
    } finally {
      if (inset) await dev.setFitSystemWindows(false);
    }
  });
}

async function touchesBughouseBody(dev, name, inset) {
  {
    await toHome(dev);
    dev.beacon.forget('state-board-A');
    dev.beacon.forget('state-board-B');
    await dev.runSteps([{ text: 'Play' }, { label: 'Crazy Bughouse' }, { id: 'preset-four' }, { id: 'bughouse-start' }, { text: '3 min' }]);
    const issues = [];
    const states = {};
    const boards = {};
    for (const b of ['A', 'B']) {
      states[b] = await dev.beacon.waitFor(`state-board-${b}`, (s) => s.rect && s.rect.w > 50, 40_000);
      if (states[b]) boards[b] = rectOfState(states[b]);
      else {
        boards[b] = await boardNode(dev, `board-${b}`);
        issues.push(`board ${b}: the app reported no state (no beacon): found in the tree`);
      }
    }
    // the layout of a game screen settles for a few seconds after the first report (the boards can shrink when the bars arrive): touch only boards that have been quiet, at their last rectangle
    if (states.A && states.B) {
      const quiet = await dev.beacon.settled(['state-board-A', 'state-board-B']);
      if (!quiet) log('the boards were still reporting a new rectangle 30 s after the game started: touching at the last one');
    }
    const orientation = {};
    for (const b of ['A', 'B']) orientation[b] = dev.beacon.get(`state-board-${b}`)?.orientation ?? 'w';
    const picked = {};
    for (const b of ['A', 'B']) {
      const latest = dev.beacon.get(`state-board-${b}`);
      if (states[b] && latest?.rect?.w > 50) boards[b] = rectOfState(latest);
      // the square of a pawn that may move now: e2 for White to move, e7 for Black (the app's own fen says who is to move)
      const fen = dev.beacon.get(`state-board-${b}`)?.fen ?? '';
      const square = fen.split(' ')[1] === 'b' ? 'e7' : 'e2';
      picked[b] = square;
      const r = squareRect(boards[b], orientation[b], square);
      dev.press(r.cx, r.cy, 90);
      if (states[b]) {
        const said = await waitSelected(dev, `state-board-${b}`, square, 2500);
        if (!said) issues.push(`board ${b}: touched ${square}, the app selected ${JSON.stringify(dev.beacon.get(`state-board-${b}`)?.selected ?? null)}`);
      } else await sleep(600);
      const problem = judgeSelection(dev.screenshot(), boards[b], orientation[b], square);
      if (problem) issues.push(`board ${b}: ${problem}`);
    }
    // both selections are alive together, in the app and on the screen
    const png = dev.screenshot();
    for (const b of ['A', 'B']) {
      const now = selectedSquares(png, boards[b], orientation[b]);
      if (now.length !== 1 || now[0] !== picked[b]) issues.push(`board ${b}: with both boards touched the selection is ${now.join(',') || 'empty'}, expected ${picked[b]}`);
      const said = dev.beacon.get(`state-board-${b}`)?.selected;
      if (states[b] && said !== picked[b]) issues.push(`board ${b}: with both boards touched the app says ${JSON.stringify(said ?? null)} is selected, expected ${picked[b]}`);
    }
    // FINGER-DRAWN ARROWS on the two Bughouse boards (command #32; edge-to-edge run only): a held-and-dragged finger draws an arrow on a board on ANY turn, the arrows are per board, drawing
    // changes no selection and no position, and a move on a board clears THAT board's arrows only. Board B gets one arrow, board A two; then a move is played on A (its picked pawn goes two
    // squares): A must report 0 arrows, B still 1 and still its selection.
    if (!inset && states.A && states.B) {
      const latest = (b) => dev.beacon.get(`state-board-${b}`);
      for (const b of ['A', 'B']) if (latest(b)?.rect?.w > 50) boards[b] = rectOfState(latest(b));
      const rect = (b, square) => squareRect(boards[b], orientation[b], square);
      const drawOn = (b, from, to) => dev.drawArrow(rect(b, from).cx, rect(b, from).cy, rect(b, to).cx, rect(b, to).cy);
      const white = (b) => latest(b)?.fen?.split(' ')[1] !== 'b';
      const pair = (b, n) => (white(b) ? [['g1', 'f3'], ['b1', 'c3']] : [['g8', 'f6'], ['b8', 'c6']])[n];
      const fenA = latest('A')?.fen;
      const fenB = latest('B')?.fen;
      drawOn('B', ...pair('B', 0));
      drawOn('A', ...pair('A', 0));
      drawOn('A', ...pair('A', 1));
      const drawn = await dev.beacon.waitFor('state-board-A', (s) => s.arrows === 2, 8000);
      const drawnB = await dev.beacon.waitFor('state-board-B', (s) => s.arrows === 1, 4000);
      if (!drawn || !drawnB) issues.push(`arrows: two were drawn on board A and one on board B, the app counts A ${latest('A')?.arrows ?? 'none'} and B ${latest('B')?.arrows ?? 'none'}`);
      for (const b of ['A', 'B']) if (latest(b)?.selected !== picked[b]) issues.push(`board ${b}: drawing arrows changed the selection ${picked[b]} -> ${JSON.stringify(latest(b)?.selected ?? null)}`);
      if (latest('A')?.fen !== fenA || latest('B')?.fen !== fenB) issues.push('drawing arrows changed a position');
      if (drawn && drawnB) {
        // the move: the picked pawn of A two squares forward (e2-e4 or e7-e5)
        const target = white('A') ? 'e4' : 'e5';
        dev.press(rect('A', target).cx, rect('A', target).cy, 90);
        const cleared = await dev.beacon.waitFor('state-board-A', (s) => s.arrows === 0 && s.fen !== fenA, 5000);
        if (!cleared) issues.push(`arrows: after a move on board A its arrows were not cleared (A ${latest('A')?.arrows}, position "${latest('A')?.fen}")`);
        else if (latest('B')?.arrows !== 1) issues.push(`arrows: a move on board A changed board B's arrows (${latest('B')?.arrows}, expected 1)`);
      }
    }
    // the frame the run was in: the app's root view in the window (0 = edge-to-edge). With the inset it must be a status bar's height, or the run is not in the phone's frame at all.
    const offsets = Object.fromEntries(['A', 'B'].map((b) => [b, dev.beacon.get(`state-board-${b}`)?.rect?.rootOffsetY ?? null]));
    if (inset) {
      // (one board's report is enough: the second board's `measure` has come back as NaN on this emulator, the first one's is exact)
      const best = Math.max(...Object.values(offsets).map((v) => (typeof v === 'number' ? v : -1)));
      if (!(best >= 24)) issues.push(`the app's root view is ${best} px below the window's top: the run is NOT in the phone's frame (the inset did not take effect)`);
    }
    await dev.snapshot(inset ? 'touch-bughouse-inset' : 'touch-bughouse');
    // what each board's touch layer SAW (the app's counters): touches that never arrived, or arrived and resolved to another cell
    const layer = Object.fromEntries(['A', 'B'].map((b) => {
      const g = dev.beacon.get(`gestures-touch-${b}`) ?? {};
      return [b, { start: g.startEvent ?? 0, end: g.endEvent ?? 0, tapCell: g.tapCell ?? 0, tapDead: g.tapDead ?? 0, lastEvent: g.lastEvent ?? null, lastTap: g.lastTap ?? null }];
    }));
    if (issues.length > 0) issues.unshift(`touch layer: ${JSON.stringify(layer)}`);
    record(name, issues, `${inset ? 'root view below the status bar' : 'edge-to-edge'}: root offset ${JSON.stringify(offsets)} px; orientations ${JSON.stringify(orientation)}, picked ${JSON.stringify(picked)}, rectangles ${JSON.stringify(Object.fromEntries(Object.entries(boards).map(([k, v]) => [k, `${v.w}x${v.h} at ${v.x1},${v.y1}`])))}`);
  }
}

// --- performance (command #33) -------------------------------------------------------------------------------------------------------------------------------------------------------
/** The next report of the app's performance probe (src/dev/e2ePerf.ts; every 500 ms), at least 300 ms after `after`'s. */
const nextPerf = (dev, after = null) => dev.beacon.waitFor('perf', (s) => after === null || s.now > after.now + 300, 10_000);

/**
 * THE PERFORMANCE BUDGET (command #33, TESTING.md section 49; scripts/android/lib/perf.mjs has the numbers and the arithmetic). The phone lagged and no check could say so. This plays a real
 * game against a bot (Kiddo, White, 3 min) and a local Bughouse game with four humans (both clocks running) and reads from the app's own stopwatch how long each input took to reach the
 * drawn frame, and how late the JavaScript thread ran: a tap that selects, a tap that moves, the bot's reply, a Bughouse tap; a held-and-dragged arrow; six idle seconds of each game
 * (the clocks only). The run FAILS when a 95th percentile or the longest gap is over the budget scaled by the runner's health - labelled RUNNER or APP like every other failure.
 */
async function perf(dev) {
  const name = 'performance: taps, bot reply, arrows, Bughouse clocks';
  await scenario(dev, name, async () => {
    const samples = { select: [], move: [], botReply: [], bugTap: [] };
    const windows = [];
    const notes = [];
    const pushSamples = (report, from) => {
      for (const kind of Object.keys(samples)) samples[kind].push(...latenciesOf(report, kind, from).map((l) => l.frameMs));
    };

    // ---- 2-player against a bot -----------------------------------------------------------------------------------------------------------------------------------------------------
    const startBotGame = async () => {
      await toHome(dev);
      dev.beacon.forget('state-board-2p');
      dev.beacon.forget('perf');
      await dev.runSteps([{ text: 'Play' }, playRow('bots', 'classic'), { text: 'Kiddo' }, { text: 'White' }, { text: '3 min' }]); // the Bots card's Classic by testID (command #66)
      const first = await dev.beacon.waitFor('state-board-2p', (s) => s.rect && s.rect.w > 50, 40_000);
      if (!first) throw new Error('the 2-player board against the bot reported no state');
      await dev.beacon.settled(['state-board-2p'], 3000, 20_000);
      const reported = await nextPerf(dev);
      if (!reported) throw new Error('the app sent no performance report: the probe is not in this build (EXPO_PUBLIC_E2E)');
      return reported;
    };
    let start2p = await startBotGame();
    let appDiedOnce = false;
    const game = (state) => new Chess(state.fen);
    for (let ply = 0; ply < 8; ply++) {
      const state = await dev.beacon.waitFor('state-board-2p', (s) => s.fen.split(' ')[1] === 'w' && s.rect && s.rect.w > 50, 30_000);
      if (!state) {
        notes.push(`the bot did not answer in 30 s before ply ${ply + 1}`);
        await botSilenceEvidence(dev, `before ply ${ply + 1}`);
        break;
      }
      const moves = game(state).moves({ verbose: true }).filter((m) => m.piece !== 'k' && !m.promotion);
      if (moves.length === 0) break;
      const move = moves[(ply * 5) % moves.length];
      const board = rectOfState(state);
      const o = state.orientation ?? 'w';
      const from = squareRect(board, o, move.from);
      dev.press(from.cx, from.cy, 90);
      if (!(await waitSelected(dev, 'state-board-2p', move.from, 4000))) {
        // THE APP PROCESS DIED between the start of the bot game and the first touch (command #35b: 4 of 7 runs of this slice on the CI emulator; "app died, no saved state" in the system log, the
        // launcher in the photograph, `pidof` empty, no crash trace; cause UNPROVEN). A measurement of a game that is gone says nothing about the game: the app and the game are started ONCE more, the
        // death is printed with Android's own exit reason (`dumpsys activity exit-info`) and kept in the check's note, so it is counted and visible - never silent.
        let alive = true;
        try {
          alive = !/no process/.test(String(dev.sh('pidof com.emchess.app || echo "no process"', { timeout: 10_000 })));
        } catch {
          /* cannot ask: not treated as a death */
        }
        if (ply === 0 && !alive && !appDiedOnce) {
          appDiedOnce = true;
          await whereIsTheApp(dev, 'perf, the app process is gone');
          try {
            log(`  exit-info: ${String(dev.sh('dumpsys activity exit-info com.emchess.app | head -40', { timeout: 20_000 })).replace(/\s+/g, ' ').slice(0, 900)}`);
          } catch {
            /* nothing to print */
          }
          notes.push('THE APP PROCESS DIED once before the first touch of the bot game (see the exit-info line): the app and the game were started again');
          dev.relaunch();
          start2p = await startBotGame();
          ply = -1;
          continue;
        }
        notes.push(`ply ${ply + 1}: touching ${move.from} did not select it`);
        if (ply === 0) {
          // the first red run of this check (command #35b) left no picture: say where the touch went and what the app thought
          log(`  perf: first touch ${move.from} at ${from.cx},${from.cy}; the board rectangle ${JSON.stringify(board)}; the app's state ${JSON.stringify(dev.beacon.get('state-board-2p'))}; gestures ${JSON.stringify(dev.beacon.get('gestures-board'))}`);
          try {
            log(`PNG64 perf-first-touch-not-selected ${encodePng(shrink(dev.screenshot(), 3)).toString('base64')}`);
          } catch {
            /* no screenshot */
          }
          await whereIsTheApp(dev, `perf, touched ${move.from}`);
        }
        continue;
      }
      const to = squareRect(board, o, move.to);
      dev.press(to.cx, to.cy, 90);
      await dev.beacon.waitFor('state-board-2p', (s) => s.fen !== state.fen, 4000);
    }
    // the bot's last reply, then a held-and-dragged arrow three times (the gesture that waits 400 ms: it must not freeze the thread), then six idle seconds
    const settled = await dev.beacon.waitFor('state-board-2p', (s) => s.fen.split(' ')[1] === 'w' && s.rect && s.rect.w > 50, 30_000);
    if (settled) {
      const board = rectOfState(settled);
      const o = settled.orientation ?? 'w';
      const at = (sq) => squareRect(board, o, sq);
      const a0 = await nextPerf(dev);
      dev.drawArrow(at('g1').cx, at('g1').cy, at('f3').cx, at('f3').cy);
      dev.drawArrow(at('b1').cx, at('b1').cy, at('c3').cx, at('c3').cy);
      dev.drawArrow(at('d2').cx, at('d2').cy, at('d4').cx, at('d4').cy);
      const a1 = await nextPerf(dev, a0);
      if (a0 && a1) windows.push({ name: '2-player: three drawn arrows', stats: windowStats(a0, a1) });
      const i0 = await nextPerf(dev, a1);
      await sleep(6000);
      const i1 = await nextPerf(dev, i0);
      if (i0 && i1) windows.push({ name: '2-player: six idle seconds (clocks running)', idle: true, stats: windowStats(i0, i1) });
    }
    const end2p = await nextPerf(dev);
    if (end2p) pushSamples(end2p, start2p.now);

    // ---- Bughouse, four humans, both clocks running -----------------------------------------------------------------------------------------------------------------------------------
    // (the small phone refuses four humans on two boards by design: this part needs the large one)
    if (profile.id === 'small') {
      notes.push('Bughouse part skipped on the small phone (it refuses four humans on two boards)');
    } else {
      await toHome(dev);
      dev.beacon.forget('state-board-A');
      dev.beacon.forget('state-board-B');
      await dev.runSteps([{ text: 'Play' }, { label: 'Crazy Bughouse' }, { id: 'preset-four' }, { id: 'bughouse-start' }, { text: '3 min' }]);
      const states = {};
      for (const b of ['A', 'B']) states[b] = await dev.beacon.waitFor(`state-board-${b}`, (s) => s.rect && s.rect.w > 50, 40_000);
      if (!states.A || !states.B) throw new Error('the Bughouse boards reported no state');
      await dev.beacon.settled(['state-board-A', 'state-board-B']);
      const b0 = await nextPerf(dev);
      await sleep(8000);
      const b1 = await nextPerf(dev, b0);
      if (b0 && b1) windows.push({ name: 'Bughouse (4 humans): eight idle seconds, both clocks running', idle: true, stats: windowStats(b0, b1) });
      const plies = ['e2e4', 'e7e5', 'g1f3', 'b8c6'];
      const t0 = await nextPerf(dev, b1);
      for (const b of ['A', 'B']) {
        for (const ply of plies) {
          const latest = dev.beacon.get(`state-board-${b}`);
          const board = rectOfState(latest);
          const o = latest.orientation ?? 'w';
          const from = squareRect(board, o, ply.slice(0, 2));
          dev.press(from.cx, from.cy, 90);
          if (!(await waitSelected(dev, `state-board-${b}`, ply.slice(0, 2), 4000))) {
            notes.push(`board ${b}: touching ${ply.slice(0, 2)} did not select it`);
            continue;
          }
          const to = squareRect(board, o, ply.slice(2));
          dev.press(to.cx, to.cy, 90);
          await dev.beacon.waitFor(`state-board-${b}`, (s) => s.selected === null && s.fen !== latest.fen, 4000);
        }
      }
      const t1 = await nextPerf(dev, t0);
      if (t0 && t1) {
        windows.push({ name: 'Bughouse (4 humans): sixteen taps on the two boards', stats: windowStats(t0, t1) });
        pushSamples(t1, t0.now);
      }
    }

    const budget = scaledBudget(health);
    const issues = judgePerf({ samples, windows }, budget, profile.id === 'small' ? { select: 4, move: 4, botReply: 3, bugTap: 0 } : undefined);
    const line = (label, values) => `${label}: ${summarize(values)}`;
    const numbers = [line('select', samples.select), line('move', samples.move), line('botReply', samples.botReply), line('bugTap', samples.bugTap), ...windows.map((w) => `${w.name}: wall ${w.stats.wallMs} ms, thread ${Math.round(w.stats.busyShare * 100)} % late, longest gap ${w.stats.maxStallMs} ms, gaps>=100 ${w.stats.stalls100}, >=250 ${w.stats.stalls250}`)];
    log(`performance (frame times to the drawn picture; budget scaled x${(budget.selectP95Ms / PHONE_BUDGET.selectP95Ms).toFixed(1)} = select ${budget.selectP95Ms} / move ${budget.moveP95Ms} / bot ${budget.botReplyP95Ms} / bug ${budget.bugTapP95Ms} ms, gap ${budget.stallMs} ms):`);
    for (const n of numbers) log(`  ${n}`);
    for (const n of notes) log(`  note: ${n}`);
    writeFileSync(join(OUT, 'perf.json'), JSON.stringify({ budget, samples, windows, notes }, null, 1));
    await dev.snapshot('perf');
    const found = [...issues, ...notes.filter((n) => /did not select|did not answer/.test(n)).map((n) => `input: ${n}`)];
    // (the digest prints a passing check's note and a failing check's issues: a failure carries the numbers too, so one short log has everything the budget was judged on)
    if (found.length > 0) found.push(`numbers: ${numbers.join(' | ')}`);
    // (a death of the app process is part of a PASSING check's note too: it is counted, never silent - CHECKLIST 23)
    record(name, found, [...numbers, ...notes.filter((n) => /DIED/.test(n))].join(' | '));
  });
}

// --- online --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
async function register() {
  const tag = randomBytes(4).toString('hex');
  const account = { email: `e2e-${profile.id}-${tag}@example.test`, username: `e2e${profile.id}${tag}`, password: `Pw${randomBytes(6).toString('hex')}` };
  const res = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(account) });
  if (res.status !== 201) throw new Error(`register answered ${res.status}`);
  return account;
}

async function login(dev, account, { launchTimeoutMs } = {}) {
  await dev.clearData();
  // (command #67d) logcat of job 136866180504: `pm clear` returned, the launch started a process 0.6 s later and the clear's own "remove task" killed it 0.4 s after that; `am start -W` then
  // waited for an activity that never drew until adb's limit. A short pause lets the clear finish its task removal first (a mitigation; the bounded retry in freshSignedIn is the fix).
  await sleep(1500);
  dev.launch(launchTimeoutMs ? { timeoutMs: launchTimeoutMs } : undefined);
  await dev.waitHome(180_000);
  await dev.runSteps([{ text: 'More' }, { text: 'Log in / Sign up' }]);
  await dev.waitFor('the login form', (list) => byClass(list, 'EditText').length >= 2, 20_000);
  // (command #67e) each field is typed and the tree read again until it holds the WHOLE value before the next field is touched (lib/keyboardForm.mjs): job 136874638637 typed the password
  // while the email was still arriving and both went into the email field. Every keyboard sign-in (the scenario, toHome's fresh start, the re-sign-in before a scenario) comes through here.
  await fillForm({
    fields: [
      { name: 'email', value: account.email },
      { name: 'password', value: account.password, secret: true },
    ],
    read: async () => byClass(await dev.dump(), 'EditText'),
    focus: async (i, fieldNodes) => {
      const field = fieldNodes[i];
      if (!field?.bounds) throw new Error(`the login form has no field ${i + 1}`);
      dev.tap(field.bounds.cx, field.bounds.cy);
    },
    clear: () => dev.clearFocused(),
    type: (text) => dev.type(text),
    log,
    sleep,
  });
  // The soft keyboard may cover the button, and the Back key would leave the app (it did, in the first run that reached this point): the form scrolls, so the button is scrolled up
  // above the keyboard (the top 55 % of the window) and tapped there. The lowest "Log In" is the button, the other is the title.
  let button = null;
  for (let i = 0; i < 5 && button === null; i++) {
    const candidates = findNodes(await dev.dump(), { text: 'Log In' }).sort((a, b) => b.bounds.y1 - a.bounds.y1);
    if (candidates.length >= 2) button = candidates[0];
    else dev.swipe(dev.display.w / 2, dev.display.h * 0.5, dev.display.w / 2, dev.display.h * 0.2, 500);
    await sleep(500);
  }
  if (button === null) throw new Error('the Log In button is not reachable above the keyboard');
  dev.tap(button.bounds.cx, button.bounds.cy);
  await dev.waitFor('the signed-in More screen', (list) => onTabs(list) && findNodes(list, { text: 'Log out' }).length + findNodes(list, { text: 'Log Out' }).length + findNodes(list, { text: 'Logout' }).length > 0, 40_000);
}

async function online(dev) {
  let account;
  await scenario(dev, 'online: sign in through the keyboard', async () => {
    account = await register();
    await login(dev, account);
    await dev.snapshot('online-signed-in');
    record('online: sign in through the keyboard', []);
  });
  if (!account) return null;
  onlineAccount = account; // (command #67d) from here on every online scenario starts signed in, and toHome's afresh start signs in (cleared again when online() ends)
  try {
    return await onlineSignedIn(dev, account);
  } finally {
    onlineAccount = null;
  }
}

/** The online scenarios after the sign-in (each one starts signed in: `scenario` checks the session first while `onlineAccount` is set). */
async function onlineSignedIn(dev, account) {
  // The two first buddies play a game of their own (backend.sh): it is in the Spectate list under "Bughouse"; the phone watches it, can touch nothing, and leaves.
  await scenario(dev, 'online: spectate a Bughouse game', async () => {
    // (the buddies' game is random play between bots: it can END between the list and the tap - the screen then says "The game was not found or has already ended" (a run of command #33 saw it):
    // that is a game that is gone, not an app finding, so the list is opened again, up to three times)
    let row = null;
    let reported = null;
    for (let spectateTry = 0; spectateTry < 3 && reported === null; spectateTry++) {
    await toHome(dev);
    await dev.runSteps([{ text: 'Play' }, { text: 'Spectate a live game ›' }]);
    row = null;
    for (let attempt = 0; attempt < 14 && row === null; attempt++) {
      const nodes = await dev.waitFor('the Spectate list', (list) => list.some((n) => n.text === 'Refresh' || n.text.startsWith('No games')), 20_000);
      row = nodes.find((n) => n.id.startsWith('spectate-bughouse-') && n.bounds) ?? null;
      if (row === null) {
        const refresh = findNodes(nodes, { text: 'Refresh' })[0];
        await sleep(6000); // the buddies' game starts after the 30 s fill wait
        if (refresh) dev.tap(refresh.bounds.cx, refresh.bounds.cy);
        await sleep(1500);
      }
    }
    if (row === null) return record('online: spectate a Bughouse game', ['no Bughouse game in the Spectate list after 80 s']);
    await dev.snapshot('spectate-list');
    dev.beacon.forget('state-board-A');
    dev.tap(row.bounds.cx, row.bounds.cy);
    // The board is read from the app's own report (the beacon: its rectangle in screen pixels), then the PHOTOGRAPH confirms it: the board must be on it (a "rotate the device" layer would dim
    // it, and the board's exact square colours would not be found), a tap on it selects nothing - the app says so too - and the Resign control and the team bar are not drawn.
    reported = await dev.beacon.waitFor('state-board-A', (s) => s.rect && s.rect.w > 50, 40_000);
    if (reported === null) {
      const shown = await dev.dump().catch(() => []);
      if (!shown.some((n) => /not found or has already ended/.test(n.text))) break; // some other reason: judged below
      log(`the watched game had already ended when it was opened (try ${spectateTry + 1} of 3): looking for another`);
    }
    }
    let board = reported ? rectOfState(reported) : null;
    for (let i = 0; i < 20 && board === null; i++) {
      await sleep(2000);
      board = boardFromScreenshot(dev.screenshot());
    }
    const issues = [];
    if (!reported) issues.push('the spectator screen reported no board state (no beacon)');
    if (board === null) issues.push('the spectator screen never showed a board (dimmed by a layer, or not opened)');
    else {
      const spectatorOrientation = reported?.orientation ?? 'w';
      for (const square of ['e2', 'e7', 'd2', 'd7']) {
        const r = squareRect(board, spectatorOrientation, square);
        dev.press(r.cx, r.cy, 90);
        await sleep(350);
      }
      await sleep(500);
      const spectatorSelected = dev.beacon.get('state-board-A')?.selected;
      if (reported && spectatorSelected) issues.push(`a spectator's touch made the app select ${spectatorSelected}`);
      const after = dev.screenshot();
      if (selectedSquares(after, board, 'w').length > 0) issues.push(`a spectator's tap selected ${selectedSquares(after, board, 'w').join(',')}`);
    }
    await dev.snapshot('spectator');
    log(`PNG64 spectator ${encodePng(shrink(dev.screenshot(), 3)).toString('base64')}`);
    record('online: spectate a Bughouse game', issues, board ? `board ${board.w}x${board.h} px read from the photograph` : 'no board');
  });

  await scenario(dev, 'online: Bughouse game', async () => {
    dev.dumpAttempts = 8; // a live game screen is "not idle" for seconds at a time: read it patiently (restored below, whatever happens)
    dev.dumpGapMs = 1500;
    const firstOfGame = results.length;
    let threw = false;
    try {
      const progress = { issues: [] };
      try {
        await onlineGame(dev, account, progress);
      } catch (e) {
        threw = true;
        // an exception hides what the check had already found: say it first
        if (progress.issues.length > 0) e.message = `already found: ${progress.issues.join(' ; ').slice(0, 900)} || ${e.message}`;
        throw e;
      }
    } finally {
      await leaveNoBughouseGame(dev, account, threw || results.slice(firstOfGame).some((r) => !r.ok));
      dev.dumpAttempts = undefined;
      dev.dumpGapMs = undefined;
    }
  });
  // A scenario that STARTS a match leaves it saved for a rejoin: the app reopens it at every launch (the first run of command #35b: the next scenario's "back to Home" relaunched into the saved
  // Bughouse game for 120 s). A fresh, signed-in app between them (the same account) is what the offline phase does too.
  await friendRoom(dev);
  await freshSignedIn(dev, account, 'after the friend room');
  await fourFriendRoom(dev);
  await freshSignedIn(dev, account, 'after the 4-seat friend room');
  await threePlayerOnline(dev);
  await freshSignedIn(dev, account, 'after the 3 Player Chess room');
  await sixPlayerOnline(dev);
  await freshSignedIn(dev, account, 'after the 6 Player Chess room');
  await premoveNotice(dev);
  await freshSignedIn(dev, account, 'after the premove notice');
  await capablancaOnline(dev, account);
  return account;
}

/**
 * CAPABLANCA ONLINE (command #83, Capablanca C6b), on the run's own backend: the phone creates a Capablanca challenge (Challenge Friend -> Create Challenge -> the "Capablanca" chip -> Rapid
 * 10 min); `backend.sh capablanca-opponent <code>` joins it with a scripted opponent AND a spectator socket (scripts/android/capablanca-opponent.mjs; the third client), and rewrites a state
 * file with every move each of them was told. Checked: the phone's game is LANDSCAPE (read from Android as capablancaLandscape2p) on a 10 x 8 board; the phone, the opponent and the spectator
 * received the same start FEN; the phone castles THREE squares by touch (N, C, a pawn and the bishop out of the way, then the king f -> i; the opponent only pushes queenside pawns); the three
 * move lists agree PLY BY PLY; the opponent then holds its reply, the app is killed and relaunched and walks back into the game, in landscape, at the server's ply and position; the opponent
 * is let go, and its move must reach the phone too. (Command #84c: positions read at different moments are never compared.) Then a Capablanca Random game: the phone, the opponent and the
 * spectator all get the SERVER's start FEN. Every wait ends on its condition (its bound only turns a hang into a failure); a failure prints EVIDENCE lines. Both games are resigned through
 * "‹ Menu" so the account is free for what runs next.
 */
const CAPABLANCA_OPPONENT_STATE = join(process.env.ANDROID_E2E_STATE ?? join(process.env.RUNNER_TEMP ?? '/tmp', 'android-e2e-state'), 'capablanca-opponent.json');
const CAPABLANCA_OPPONENT_CONTROL = CAPABLANCA_OPPONENT_STATE.replace(/\.json$/, '.control');
// The channel on which the online screen reports the start FEN it received and every move it applied (src/logic/useE2eOnlineGameReport.ts, command #84c).
const ONLINE_GAME = 'online-game';
// The phone's castling by colour (both plans are legal against the opponent's replies: Nj3 Ci3 h3 Bh2 O-O).
const CAPABLANCA_CASTLE_PLAN = {
  w: [['i1', 'j3'], ['h1', 'i3'], ['h2', 'h3'], ['g1', 'h2'], ['f1', 'i1']],
  b: [['i8', 'j6'], ['h8', 'i6'], ['h7', 'h6'], ['g8', 'h7'], ['f8', 'i8']],
};

function readOpponentState() {
  try {
    return existsSync(CAPABLANCA_OPPONENT_STATE) ? JSON.parse(readFileSync(CAPABLANCA_OPPONENT_STATE, 'utf8')) : null;
  } catch {
    return null; // (never half a file: the script renames a finished one into place; a read error is simply "not yet")
  }
}

async function waitOpponentState(pred, boundMs) {
  const t0 = Date.now();
  for (;;) {
    const s = readOpponentState();
    if (s && pred(s)) return s;
    if (Date.now() - t0 > boundMs) return null;
    await sleep(500);
  }
}

/** "pause": the scripted opponent holds its next reply; "go": it sends it (a temporary file, then a rename: the script never reads half a word). */
function tellOpponent(word) {
  writeFileSync(`${CAPABLANCA_OPPONENT_CONTROL}.tmp`, word);
  renameSync(`${CAPABLANCA_OPPONENT_CONTROL}.tmp`, CAPABLANCA_OPPONENT_CONTROL);
}

/** The three clients' own move lists right now (lib/plyCompare.mjs): the readings may be of different moments, so they are only ever compared at the same ply. */
function capablancaClients(dev) {
  const opp = readOpponentState();
  return { phone: dev.beacon.get(ONLINE_GAME), opponent: opp?.opponent ?? null, spectator: opp?.spectator ?? null };
}

/**
 * Waits until all three clients have reached the ply `atLeast`, then compares them ply by ply (command #84c). Strict: a client that never reaches it has lost a move, and the same ply must
 * give the same FEN. Any disagreement prints the three move lists with the time each client had each move.
 */
async function checkSamePlies(dev, name, issues, when, atLeast, boundMs = 20_000) {
  const t0 = Date.now();
  while (Object.values(capablancaClients(dev)).some((c) => lastPly(c) < atLeast) && Date.now() - t0 < boundMs) await sleep(250);
  const clients = capablancaClients(dev);
  const found = comparePlies(clients, { atLeast });
  issues.push(...found.map((issue) => `${when}: ${issue}`));
  if (found.length > 0) for (const line of moveListLines(clients)) log(`  EVIDENCE ${name}: ${when}: ${line}`);
  return found.length === 0;
}

/**
 * Command #88b: the phone shows THIS online game, in landscape. Both are read from the same report of the board (reported since startCapablancaChallenge / the relaunch forgot the channel): it
 * draws the server's position at its ply, and the app's window is wider than tall while Android's display is turned. Judged while the game is open, always before it is left.
 */
async function checkLandscapeGame(dev, name, issues, when) {
  const boardOf = (state) => gameBoardVerdict(state, readOpponentState()?.opponent ?? null);
  const seen = await waitForRotation(dev, 'landscape', 'state-board-2p', `${name}: ${when}`, { boundMs: 25_000, boardOf });
  if (!seen.verdict.ok) issues.push(`${when} the screen is not landscape: ${seen.verdict.why}`);
  if (!seen.board.ok) issues.push(`${when} the phone does not show this game: ${seen.board.why}`);
  if (seen.verdict.ok && seen.board.ok) return;
  log(`  EVIDENCE ${name}: ${when}: ${rotationEvidence(seen.win, seen.input, seen.app)}; dumpsys window displays: ${rawLines(seen.winText) || '(no line)'}`);
  log(`  EVIDENCE ${name}: ${when}: the app's orientation log (logcat): ${rawLines(String(dev.sh('logcat -d -t 6000 | grep -F "[orientation]" | tail -8 || true', { timeout: 30_000 }) ?? ''), 8) || '(none)'}`);
}

/** Creates the phone's challenge for `chipLabel` ("Capablanca" / "Capablanca Random") and starts the opponent + spectator; returns the phone's first board state (or throws). */
async function startCapablancaChallenge(dev, chipLabel) {
  const CH = 'state-board-2p';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await toHome(dev);
      dev.beacon.forget(CH);
      dev.beacon.forget(ONLINE_GAME);
      await dev.runSteps([{ text: 'Play' }, { text: 'Challenge Friend' }, { text: 'Create Challenge' }]);
      const chip = await dev.find({ label: chipLabel });
      dev.tap(chip.bounds.cx, chip.bounds.cy);
      await sleep(800);
      await dev.runSteps([{ label: 'Rapid 10 min' }]);
      break;
    } catch (e) {
      log(`  ${chipLabel} online: the way to the challenge failed at try ${attempt} of 2: ${String(e.message).slice(0, 200)}`);
      if (attempt === 2) throw e;
    }
  }
  const waiting = await dev.waitFor('the challenge code', (list) => list.some((n) => /^[A-HJKMNP-Z2-9]{6}$/.test(n.text ?? '')), 40_000, 1200);
  const code = waiting.find((n) => /^[A-HJKMNP-Z2-9]{6}$/.test(n.text ?? '')).text;
  execFileSync('bash', ['scripts/android/backend.sh', 'capablanca-opponent', code], { stdio: 'inherit' });
  const started = await dev.beacon.waitFor(CH, (s) => s.rect && s.rect.w > 50 && typeof s.fen === 'string' && s.fen.split(' ').length > 1, 60_000);
  if (!started) throw new Error(`the ${chipLabel} challenge game never started on the phone (no board reported within 60 s); opponent state ${JSON.stringify(readOpponentState())}`);
  return started;
}

/** Leaves a live game through the landscape "‹ Menu" (it asks "Resign and leave?": Resign) and waits until the opponent saw the game end. */
async function leaveCapablancaGame(dev, issues, label) {
  try {
    await dev.runSteps([{ text: '‹ Menu' }, { text: 'Resign' }]);
  } catch (e) {
    issues.push(`${label}: the game could not be left through "‹ Menu": ${String(e.message).slice(0, 160)}`);
    return;
  }
  const over = await waitOpponentState((s) => s.gameOver, 20_000);
  if (!over) issues.push(`${label}: the opponent never saw the game end after the phone resigned; its state ${JSON.stringify(readOpponentState())}`);
}

async function capablancaOnline(dev) {
  const CH = 'state-board-2p';
  const name = 'online: Capablanca game, spectator, rejoin (landscape)';
  await scenario(dev, name, async () => {
    const issues = [];
    const started = await startCapablancaChallenge(dev, 'Capablanca');
    const me = started.orientation ?? 'w';
    const opp = await waitOpponentState((s) => s.spectator.startFen, 30_000);
    if (!opp) return record(name, [`the opponent / spectator never reported a start; its state ${JSON.stringify(readOpponentState())}`]);
    if (opp.isCapablanca !== true) issues.push(`the server did not start a Capablanca game: match_found said isCapablanca ${opp.isCapablanca}, isCapablancaRandom ${opp.isCapablancaRandom}`);
    await checkSamePlies(dev, name, issues, 'at the start', 0);
    await checkLandscapeGame(dev, name, issues, 'with the online Capablanca game open');
    // command #83b: the same landscape-ready condition as capablancaBot2p ("w > h" holds for a 10 x 8 board in portrait too)
    const ready = await waitLandscapeBoard(dev, CH, name);
    if (!ready.ok) issues.push(`the landscape board never settled for touches: ${ready.why}`);
    const landscape = dev.beacon.get(CH) ?? started;
    const board = () => rectOfState(dev.beacon.get(CH) ?? landscape);
    if (Math.abs(board().w * 8 - board().h * 10) > 20) issues.push(`the board is not 10 x 8: ${board().w}x${board().h}`);
    const touch = (square, until) => touchCapablancaSquare(dev, CH, square, me, landscape, until);
    // The phone castles: every move waits for its own turn (the opponent answers 4 s after each phone move), then two touches; the move is taken when the side to move flips.
    const plan = CAPABLANCA_CASTLE_PLAN[me];
    for (const [from, to] of plan) {
      const mine = await dev.beacon.waitFor(CH, (s) => typeof s.fen === 'string' && s.fen.split(' ')[1] === me, 40_000);
      if (!mine) {
        issues.push(`never the phone's turn before ${from}-${to}: the app's position is "${dev.beacon.get(CH)?.fen}"`);
        break;
      }
      const before = mine.fen;
      // The reply to the castling is held until the rejoin has been compared (it is the phone's turn: no reply is due now, so the next one is that one).
      if (from === plan[plan.length - 1][0]) tellOpponent('pause');
      const picked = await touch(from, () => waitSelected(dev, CH, from, 1800));
      if (picked === null) {
        issues.push(`touched ${from} (tap, then a 90 ms press): the app selected ${JSON.stringify(dev.beacon.get(CH)?.selected ?? null)}`);
        break;
      }
      const moved = await touch(to, () => dev.beacon.waitFor(CH, (s) => s.fen !== before && s.fen.split(' ')[1] !== me, 3000));
      if (moved === null) {
        issues.push(`after ${from} then ${to} the app's state is ${JSON.stringify(dev.beacon.get(CH))}: the move was not made`);
        break;
      }
    }
    const afterCastle = dev.beacon.get(CH)?.fen ?? '';
    const backRank = afterCastle.split(' ')[0].split('/')[me === 'w' ? 7 : 0] ?? '';
    if (issues.length === 0 && !backRank.endsWith(me === 'w' ? 'RK1' : 'rk1')) issues.push(`after f -> i the back rank is "${backRank}": not a three-square castling (king on i, rook on h)`);
    // The opponent answers no more until it is told to: `waiting` = its next move is due and held, so the server's position stands still from here to "go".
    if (issues.length === 0 && !(await waitOpponentState((s) => s.waiting, 20_000))) issues.push(`the opponent never held its reply to the castling; its state ${JSON.stringify(readOpponentState())}`);
    // the opponent (the server's own positions) and the spectator have every move the phone made and saw
    const castledPly = Math.max(lastPly(readOpponentState()?.opponent), lastPly(dev.beacon.get(ONLINE_GAME)));
    await checkSamePlies(dev, name, issues, 'after the castling', castledPly);
    await dev.snapshot('capablanca-online-castled');
    // KILL and RELAUNCH: the app walks back into the saved game (App.tsx: the rejoin record), in landscape, with the server's position.
    dev.stop();
    dev.beacon.forget(CH);
    dev.beacon.forget(ONLINE_GAME);
    dev.launch({ timeoutMs: 60_000 });
    const back = await dev.beacon.waitFor(ONLINE_GAME, (s) => s.connected === true, 90_000);
    if (!back) {
      issues.push('after a kill and a relaunch the app did not get back into the game');
      log(`  EVIDENCE ${name}: rejoin: the app reports ${JSON.stringify(dev.beacon.get(CH) ?? null)}; on screen: ${visibleWords(await dev.dump().catch(() => []), 30).join(' | ')}`);
      for (const line of moveListLines(capablancaClients(dev))) log(`  EVIDENCE ${name}: rejoin: ${line}`);
      log(`  EVIDENCE ${name}: the app's rejoin log (logcat): ${rawLines(String(dev.sh('logcat -d -t 6000 | grep -F "[capablanca-online]" | tail -6 || true', { timeout: 30_000 }) ?? ''), 6) || '(none)'}`);
    } else {
      await checkLandscapeGame(dev, name, issues, 'after the rejoin');
      const same = await checkSamePlies(dev, name, issues, 'after the rejoin', castledPly);
      // what the BOARD draws is that same position
      const serverFen = fenAtPly(readOpponentState()?.opponent, castledPly);
      const drawn = await dev.beacon.waitFor(CH, (s) => s.rect && s.rect.w > 50 && s.fen === serverFen, 10_000);
      if (!drawn) issues.push(`after the rejoin the board draws "${dev.beacon.get(CH)?.fen}", the server's position is "${serverFen}" (ply ${castledPly})`);
      // "go": the held move is played now, and it must reach the phone that came back
      if (same && drawn) {
        tellOpponent('go');
        await checkSamePlies(dev, name, issues, 'the first move after the rejoin', castledPly + 1);
      }
    }
    tellOpponent('go'); // (whatever failed above: the opponent is never left waiting)
    await dev.snapshot('capablanca-online-rejoined');
    await leaveCapablancaGame(dev, issues, 'Capablanca');
    record(name, issues, `phone ${me === 'w' ? 'White' : 'Black'}; board ${board().w}x${board().h} px; final position "${dev.beacon.get(CH)?.fen ?? '?'}"`);
  });

  const crcName = 'online: Capablanca Random, the same server start for all three clients';
  await scenario(dev, crcName, async () => {
    const issues = [];
    await startCapablancaChallenge(dev, 'Capablanca Random');
    const opp = await waitOpponentState((s) => s.spectator.startFen, 30_000);
    if (!opp) return record(crcName, [`the opponent / spectator never reported a start; its state ${JSON.stringify(readOpponentState())}`]);
    if (opp.isCapablancaRandom !== true) issues.push(`the server did not start a CRC game: match_found said isCapablancaRandom ${opp.isCapablancaRandom}, isCapablanca ${opp.isCapablanca}`);
    await checkSamePlies(dev, crcName, issues, 'at the start', 0);
    await checkLandscapeGame(dev, crcName, issues, 'with the CRC game open');
    await dev.snapshot('capablanca-random-online');
    await leaveCapablancaGame(dev, issues, 'CRC');
    record(crcName, issues, `start "${opp.opponent.startFen}"`);
  });
}

/**
 * A fresh, signed-in app (force-stop, `pm clear`, launch, the keyboard sign-in) as a SETUP step retried up to SIGN_IN_TRIES times (command #67d: one `am start -W` that hung to adb's limit left
 * the app cleared and signed out, and two scenarios failed on "Login required"). Every failed try is an EVIDENCE line (`retrySetup`). `endOnHome`: tap the Home tab afterwards and wait for
 * Home (toHome's afresh start). Returns whether it worked; the next online scenario's session check catches a failure either way.
 */
async function freshSignedIn(dev, account, when, { endOnHome = false } = {}) {
  const out = await retrySetup({
    what: `a fresh signed-in app ${when}`,
    attempt: async () => {
      dev.stop();
      await login(dev, account, { launchTimeoutMs: 60_000 });
      if (endOnHome) {
        const home = homeTab(await dev.dump());
        if (!home) throw new Error('signed in, but no Home tab to go back to');
        dev.tap(home.bounds.cx, home.bounds.cy);
        await dev.waitHome(30_000);
      }
    },
    log,
    sleep,
  });
  return out.ok;
}

/** Reads the session on the More screen (from a verified Home) and signs in again when it is lost (`ensureSignedIn`; command #67d). The scenario's own toHome follows. */
async function ensureOnlineSession(dev, name) {
  await ensureSignedIn({
    name,
    readSession: async () => {
      await toHome(dev);
      await dev.runSteps([{ text: 'More' }]);
      return dev.waitFor('the More screen\'s account row', (list) => onTabs(list) && ['Log out', 'Log Out', 'Logout', 'Log in / Sign up'].some((text) => findNodes(list, { text }).length > 0), 20_000);
    },
    signIn: async () => {
      dev.stop();
      await login(dev, onlineAccount, { launchTimeoutMs: 60_000 });
    },
    log,
    sleep,
  });
}

/**
 * "PREMOVE WAS NO LONGER LEGAL" ON THE PHONE (command #35b; CHECKLIST 21: a one-off message goes at the next move by either side or after 5 s). The phone creates a Classic challenge, a scripted
 * guest (`backend.sh premove-opponent`, backend/scripts/premove-opponent.mjs) joins it and answers each of the phone's two moves 9 s later with a move that makes the phone's premove illegal.
 * The colours are a coin flip on the server, so both are scripted (`PLANS`). Round 1: the premove is queued ("Premove queued: e4-e5" on the screen), the reply arrives, the notice is on the screen,
 * the phone does nothing and the notice must be GONE 6.5 s after the reply (it expires 5 s after it appeared; the reply is seen on the app's own beacon, so the stopwatch starts at the
 * action it limits). Round 2: the same, but the phone MOVES at once (two touches) and the notice must be gone at the first tree read after that move - only judged when that tree was read
 * within 4 s of the reply, because later the 5 s expiry alone would also explain a missing notice (then the check says "not distinguishing" instead of passing silently).
 */
const PLANS = {
  w: {
    wait: null,
    moves: [['e2', 'e4'], ['d2', 'd4']],
    premoves: [['e4', 'e5'], ['d4', 'e5']],
    blocks: [{ square: 'e5', piece: 'p' }, { square: 'd4', piece: 'p' }],
    after: ['d1', 'd4'],
  },
  b: {
    wait: { square: 'd4', piece: 'P' },
    moves: [['d7', 'd6'], ['c7', 'c6']],
    premoves: [['d6', 'd5'], ['c6', 'd5']],
    blocks: [{ square: 'd5', piece: 'P' }, { square: 'c6', piece: 'P' }],
    after: ['b8', 'c6'],
  },
};
const PREMOVE_NOTICE = /Premove was no longer legal/;

/** The next report of the premove notice with `shown` = `want` (and a report number above `after`): { n, at } with `at` = the instant the driver heard it, or null after `timeoutMs`. */
async function noticeReport(dev, want, timeoutMs, after = 0) {
  const t0 = Date.now();
  for (;;) {
    const entry = dev.beacon.channels.get('notice');
    if (entry && entry.state.name === 'premove' && entry.state.shown === want && entry.state.n > after) return { n: entry.state.n, at: entry.at };
    if (Date.now() - t0 > timeoutMs) return null;
    await sleep(100);
  }
}

async function premoveNotice(dev) {
  const name = 'online: premove notice';
  await scenario(dev, name, async () => {
    // The way to the picker is navigation, not the subject of this scenario: a run lost it once (the Play menu was still on screen after "Challenge Friend" was tapped, 1 relaunch before it):
    // the way is walked again from Home ONCE, the first failure printed.
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await toHome(dev);
        dev.beacon.forget('state-board-2p');
        await dev.runSteps([{ text: 'Play' }, { text: 'Challenge Friend' }, { text: 'Create Challenge' }, { label: 'Rapid 10 min' }]);
        break;
      } catch (e) {
        log(`  premove notice: the way to the challenge picker failed at try ${attempt} of 2: ${String(e.message).slice(0, 200)}`);
        if (attempt === 2) throw e;
      }
    }
    const waiting = await dev.waitFor('the challenge code', (list) => list.some((n) => /^[A-HJKMNP-Z2-9]{6}$/.test(n.text ?? '')), 40_000, 1200);
    const code = waiting.find((n) => /^[A-HJKMNP-Z2-9]{6}$/.test(n.text ?? '')).text;
    execFileSync('bash', ['scripts/android/backend.sh', 'premove-opponent', code], { stdio: 'inherit' });
    const CH = 'state-board-2p';
    const started = await dev.beacon.waitFor(CH, (s) => s.rect && s.rect.w > 50 && typeof s.fen === 'string' && s.fen.split(' ').length > 1, 60_000);
    if (!started) throw new Error('the challenge game never started on the phone (no board reported within 60 s)');
    const orientation = started.orientation ?? 'w';
    const plan = PLANS[orientation];
    const issues = [];
    const touch = (square) => {
      const s = dev.beacon.get(CH);
      const r = squareRect(rectOfState(s), orientation, square);
      dev.press(r.cx, r.cy, 90);
    };
    const hasPiece = (square, piece) => (s) => pieceOnSquare(s.fen, square) === piece;
    const play = async ([from, to], label) => {
      // (what this scenario tests is the notice, not the board's touch input - that has its own slices: a touch the app did not take is repeated ONCE, and said so)
      touch(from);
      if (!(await waitSelected(dev, CH, from, 2500))) {
        log(`  ${label}: touching ${from} selected nothing (the app selected ${JSON.stringify(dev.beacon.get(CH)?.selected ?? null)}): touching it again`);
        touch(from);
        if (!(await waitSelected(dev, CH, from, 2500))) issues.push(`${label}: touched ${from} twice, the app selected ${JSON.stringify(dev.beacon.get(CH)?.selected ?? null)}`);
      }
      touch(to);
    };
    if (plan.wait) {
      const opened = await dev.beacon.waitFor(CH, (s) => hasPiece(plan.wait.square, plan.wait.piece)(s) && s.fen.split(' ')[1] === orientation, 60_000);
      if (!opened) throw new Error(`the scripted opponent's opening never arrived: the app's position is "${dev.beacon.get(CH)?.fen}"`);
    } else {
      const mine = await dev.beacon.waitFor(CH, (s) => s.fen.split(' ')[1] === orientation, 60_000);
      if (!mine) throw new Error('never my turn at the start');
    }
    let notes = '';
    for (let round = 0; round < 2; round++) {
      const [from, to] = plan.moves[round];
      await play([from, to], `round ${round + 1} move`);
      if (!(await dev.beacon.waitFor(CH, (s) => pieceOnSquare(s.fen, to) !== null && pieceOnSquare(s.fen, from) === null, 15_000))) {
        issues.push(`round ${round + 1}: my move ${from}-${to} never showed: the app's position is "${dev.beacon.get(CH)?.fen}"`);
        break;
      }
      await play(plan.premoves[round], `round ${round + 1} premove`);
      // the premove must really be queued before the reply comes (the reply waits 9 s)
      await sleep(300);
      const queuedTree = await dev.dump();
      const want = `Premove queued: ${plan.premoves[round][0]}-${plan.premoves[round][1]}`;
      if (!queuedTree.some((n) => (n.text ?? '').includes(want))) issues.push(`round ${round + 1}: "${want}" is not on the screen after the two touches`);
      // the reply (the app's own beacon): the stopwatch of the 5 s starts here
      const block = plan.blocks[round];
      const reply = await dev.beacon.waitFor(CH, (s) => hasPiece(block.square, block.piece)(s) && s.fen.split(' ')[1] === orientation, 40_000);
      const tReply = Date.now();
      if (!reply) {
        issues.push(`round ${round + 1}: the scripted reply never arrived (the app's position is "${dev.beacon.get(CH)?.fen}")`);
        break;
      }
      if (round === 0) {
        // The line is TIMED by the app's own reports (the "notice" channel of the beacon: `shown` true / false with the instant the driver heard it), not by accessibility trees - a tree costs 2 - 3 s
        // and its snapshot time is unknown, which made "gone at the next move" and "gone within 5 s" indistinguishable. The tree only confirms that the words are on the screen.
        const up = await noticeReport(dev, true, 6000);
        if (!up) issues.push(`round 1: the app never reported the premove notice as shown (${Date.now() - tReply} ms after the reply)`);
        else {
          const onScreen = (await dev.dump().catch(() => [])).some((n) => PREMOVE_NOTICE.test(n.text ?? ''));
          const down = await noticeReport(dev, false, 9000, up.n);
          if (!down) issues.push('round 1: the notice was still shown 9 s after it appeared (it must go within 5 s)');
          else {
            const lived = down.at - up.at;
            if (lived < 4000 || lived > 6500) issues.push(`round 1: with no move the notice lived ${lived} ms (it must go at 5000 ms, NOTICE_TTL_MS)`);
            notes += `round 1: the notice lived ${lived} ms with no move (words on screen: ${onScreen})`;
          }
        }
      } else {
        // the phone MOVES while the notice is up: the NEXT MOVE must take it away, long before the 5 s
        const up = await noticeReport(dev, true, 6000);
        if (!up) issues.push(`round 2: the app never reported the premove notice as shown (${Date.now() - tReply} ms after the reply)`);
        else {
          const [mf, mt] = plan.after;
          await play([mf, mt], 'round 2 reply move');
          const moved = await dev.beacon.waitFor(CH, (s) => pieceOnSquare(s.fen, mf) === null, 6000);
          const tMoved = Date.now();
          if (!moved) issues.push(`round 2: my move ${mf}-${mt} never showed: the app's position is "${dev.beacon.get(CH)?.fen}"`);
          const down = await noticeReport(dev, false, 8000, up.n);
          if (!down) issues.push('round 2: the notice was still shown after my move and 8 s');
          else {
            const lived = down.at - up.at;
            if (tMoved - up.at > 3500) notes += `; round 2 NOT DISTINGUISHING (my move showed ${tMoved - up.at} ms after the notice, too close to its 5 s expiry; it lived ${lived} ms)`;
            else {
              notes += `; round 2: my move showed ${tMoved - up.at} ms after the notice and the notice lived ${lived} ms`;
              if (lived > tMoved - up.at + 1500) issues.push(`round 2: the notice lived ${lived} ms; my move was shown ${tMoved - up.at} ms after it appeared - the move did not take it away`);
            }
          }
        }
      }
    }
    await dev.snapshot('premove-notice');
    // (command #70b) the game is left through the app's real exit, "‹ Menu": leaving a live 2-player game is a decision, the app resigns it (logic/leaveSeat.ts),
    // so the account is free for whatever runs next (one account, one seat). (command #70c) "‹ Menu" out of a live game asks "Resign and leave?" first: Resign.
    try {
      await dev.runSteps([{ text: '‹ Menu' }, { text: 'Resign' }]);
    } catch (e) {
      issues.push(`the game could not be left through "‹ Menu": ${String(e.message).slice(0, 160)}`);
    }
    record(name, issues, notes);
  });
}

/**
 * BUGHOUSE FRIEND ROOM (command #32, W6), the host's side on the phone against the run's own backend: Play > Bughouse > Play with a friend > 5 min opens a room (a 6-character code, the friend
 * slot waiting, the countdown); a FRIEND (a second logged-in account, `backend.sh friend <code>`, a socket.io client that joins the room) enters and the slot says so; "Start with bots" starts
 * the match with the two bots on the other team, and the game screen's boards appear (the app's own report). The text checks run on the room screen in both states.
 */
async function friendRoom(dev) {
  const name = 'online: friend room';
  await scenario(dev, name, async () => {
    await toHome(dev);
    dev.beacon.forgetAll();
    const issues = [];
    // (command #35: the friend room is in Challenge a Friend now - the chip row names the game, then a control)
    await dev.runSteps([{ text: 'Play' }, { text: 'Challenge Friend' }, { text: 'Create Challenge' }, { label: 'Crazy Bughouse' }, { label: 'Blitz 5 min' }]);
    const created = await dev.waitFor('the room code', (list) => list.some((n) => n.id === 'bughouse-room-code' && /^[A-HJKMNP-Z2-9]{6}$/.test(n.text)), 40_000, 1200);
    const code = created.find((n) => n.id === 'bughouse-room-code').text;
    issues.push(...crashIssues(created), ...textIssues(created, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`));
    const slot = (list, id) => list.find((n) => n.id === id)?.text ?? '';
    if (slot(created, 'bughouse-room-slot-2') !== 'Friend: waiting') issues.push(`the free friend slot reads "${slot(created, 'bughouse-room-slot-2')}", not "Friend: waiting"`);
    if (!created.some((n) => n.id === 'bughouse-room-countdown' && /The code works for \d+:\d\d/.test(n.text))) issues.push('no countdown of the code\'s life on the room screen');
    await dev.snapshot('friend-room-waiting');
    execFileSync('bash', ['scripts/android/backend.sh', 'friend', code], { stdio: 'inherit' });
    const joined = await dev.waitFor('the friend in the room', (list) => /^Friend: friend/.test(slot(list, 'bughouse-room-slot-2')), 40_000, 1500);
    issues.push(...textIssues(joined, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`));
    await dev.snapshot('friend-room-joined');
    const bots = await dev.findTappable({ id: 'bughouse-room-bots' }).catch((e) => void issues.push(`no "Start with bots" button once the friend is in: ${e.message}`));
    if (bots) {
      dev.beacon.forget('state-board-A');
      dev.beacon.forget('state-board-B');
      dev.tap(bots.bounds.cx, bots.bounds.cy);
      const game = await dev.beacon.waitFor('state-board-B', (s) => typeof s.fen === 'string', 60_000);
      if (!game) issues.push('Start with bots: the game screen did not appear (no board reported within 60 s)');
      // (command #70b) the match this scenario started is ENDED through the app's Resign before the next scenario: one account, one seat - left running, it kept the
      // run's account seated and "online: premove notice" was refused (lib/endGame.mjs)
      else {
        const notEnded = await endOnlineGame(dev, { id: 'bughouse-resign' });
        if (notEnded) issues.push(notEnded);
      }
    }
    record(name, issues, `the room code was read from the screen and given to the friend buddy; the match started with bots`);
  });
}

/**
 * THE ONLINE CARD'S NEW SCREENS AND A 4-SEAT FRIEND ROOM (command #35), on the phone against the run's own backend. (1) Quick Match: the chip row names 3 Player Chess and the four 4 Player Variations next to
 * the 2-player variants and the time-control list has Daily and No time limit - the text checks run on it. (2) Challenge a Friend > Create Challenge with Chaturaji: a ROOM opens (a 6-character code, four seats:
 * "Bot fills this seat" x3, the countdown; Start is disabled), a FRIEND (`backend.sh four-friend <code>`, a second logged-in account) enters and the second seat names them, Start now says two bots
 * fill the empty seats, and starting it opens the game screen (its Resign control). The text checks run on the room screen in both states.
 */
async function fourFriendRoom(dev) {
  const name = 'online: 4-seat friend room';
  await scenario(dev, 'online: Quick Match chips and controls', async () => {
    await toHome(dev);
    await dev.runSteps([{ text: 'Play' }, { text: 'Quick Match' }]);
    await dev.waitFor('the Quick Match picker', (list) => findNodes(list, { text: 'Play Online' }).length > 0 && findNodes(list, { label: 'Classic' }).length > 0, 30_000);
    await dev.snapshot('quick-match-chips');
    // The whole page scrolls (the chips are inside the scroll view since command #35b): the chips and then Daily are looked for a swipe at a time, never on the first screenful only (command #93b,
    // lib/chipRow.mjs), and every screenful that was read is judged.
    const wanted = [...SEAT_GAME_CHIPS, 'Daily 1 day'];
    const { found, missing, trees } = await readByScrolling(dev, wanted, { sleep });
    log(`  EVIDENCE online: Quick Match chips and controls: ${placesLine(wanted, found, dev.display)}`);
    const judged = trees.flatMap((tree) => [...crashIssues(tree), ...textIssues(tree, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`)]);
    const issues = [...missing.map((label) => `"${label}" is not on the Quick Match screen (the whole page was scrolled)`), ...new Set(judged)];
    await dev.snapshot('quick-match-daily');
    record('online: Quick Match chips and controls', issues);
  });
  await scenario(dev, name, async () => {
    await toHome(dev);
    const issues = [];
    await dev.runSteps([{ text: 'Play' }, { text: 'Challenge Friend' }, { text: 'Create Challenge' }, { label: 'Chaturaji' }, { label: 'Blitz 5 min' }]);
    const created = await dev.waitFor('the room code', (list) => list.some((n) => n.id === 'four-room-code' && /^[A-HJKMNP-Z2-9]{6}$/.test(n.text)), 40_000, 1200);
    const code = created.find((n) => n.id === 'four-room-code').text;
    issues.push(...crashIssues(created), ...textIssues(created, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`));
    const slot = (list, n) => list.find((x) => x.id === `four-room-slot-${n}`)?.text ?? '';
    if (slot(created, 2) !== 'Bot fills this seat') issues.push(`the free second seat reads "${slot(created, 2)}", not "Bot fills this seat"`);
    if (!created.some((n) => n.id === 'four-room-countdown' && /The code works for \d+:\d\d/.test(n.text))) issues.push("no countdown of the code's life on the room screen");
    const startBefore = created.find((n) => n.id === 'four-room-start');
    if (!startBefore || startBefore.enabled) issues.push('Start is not disabled while no friend is in the room');
    await dev.snapshot('four-room-waiting');
    execFileSync('bash', ['scripts/android/backend.sh', 'four-friend', code], { stdio: 'inherit' });
    const joined = await dev.waitFor('the friend in the room', (list) => /^friend/.test(slot(list, 2)), 40_000, 1500);
    issues.push(...textIssues(joined, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`));
    await dev.snapshot('four-room-joined');
    const start = await dev.findTappable({ id: 'four-room-start' }).catch((e) => void issues.push(`no Start button once the friend is in: ${e.message}`));
    if (start) {
      // (the button carries an accessibility label: on the phone its words are the node's content description, its text is empty)
      const startWords = start.text || start.desc || '';
      if (!/2 bots fill/.test(startWords)) issues.push(`Start reads "${startWords}", not "Start - 2 bots fill the empty seats"`);
      dev.tap(start.bounds.cx, start.bounds.cy);
      const game = await dev.waitFor('the game screen', (list) => list.some((n) => n.text === 'Resign' || n.desc === 'Resign'), 60_000, 1500).catch(() => null);
      if (!game) issues.push('Start: the 4-seat game screen did not appear (no Resign control within 60 s)');
      else {
        await dev.snapshot('four-room-game');
        // (command #70b) the game this scenario started is given up through the app's Resign before the next scenario (one account, one seat: lib/endGame.mjs)
        const notEnded = await endOnlineGame(dev, { text: 'Resign' });
        if (notEnded) issues.push(notEnded);
      }
    }
    record(name, issues, 'the room code was read from the screen and given to the 4-seat friend buddy; the game started with bots');
  });
}

/**
 * The end of "online: Bughouse game", whatever happened in it (command #90b, lib/bughouseServerView.mjs): a failed game first prints what the SERVER, the app's session log and its true clocks
 * say; then, passed or failed, no match of this account may be left on the server (it would refuse the next scenario). A match that cannot be ended is a failure of its own. Never throws.
 */
async function leaveNoBughouseGame(dev, account, failed) {
  const name = 'online: Bughouse game';
  const games = () => serverGames(API, account.username);
  if (failed) {
    let logcat = '';
    let backendLog = [];
    try {
      logcat = dev.adb(['logcat', '-d', '-s', 'ReactNativeJS:*'], { timeout: 30_000 }); // (the app's own tag alone: the general tail of 6000 lines held none of its lines on PR #76)
    } catch (e) {
      log(`  EVIDENCE ${name}: could not read logcat (${String(e.message).slice(0, 120)})`);
    }
    try {
      backendLog = readFileSync(join(process.env.ANDROID_E2E_STATE ?? join(process.env.RUNNER_TEMP ?? '/tmp', 'android-e2e-state'), 'backend.log'), 'utf8').split('\n').filter((l) => /\[(bughouse\w*|socket)\]/.test(l)).slice(-20);
    } catch {
      /* no backend log here: said by the empty list */
    }
    const seen = await games().catch((e) => `could not be asked (${String(e.message).slice(0, 160)})`);
    for (const line of evidenceLines({ games: seen, clocks: appClockWords(dev.beacon.channels.get('bughouse-clocks'), Date.now()), session: sessionLines(logcat), backendLog })) log(`  EVIDENCE ${name}: ${line}`);
  }
  let stopped = false;
  try {
    const left = await endBughouseGame({
      games,
      resign: () => endOnlineGame(dev, { id: 'bughouse-resign' }, { attempts: 1 }),
      abandon: async () => {
        stopped = true;
        dev.stop();
        execFileSync('bash', ['scripts/android/backend.sh', 'stop-buddy'], { stdio: 'inherit' });
      },
      log: (m) => log(`  ${name}: ${m}`),
      sleep,
    });
    if (left) record(`${name} (its match ended)`, [left]);
  } catch (e) {
    record(`${name} (its match ended)`, [`the backend could not be asked whether the match ended: ${String(e.message).slice(0, 200)}`]);
  }
  // (the harness stopped the app itself: started again, so the evidence that follows does not read "no process" as a crash)
  if (stopped) {
    try {
      dev.launch();
      await dev.waitHome(120_000);
    } catch (e) {
      log(`  ${name}: the app did not come back to Home after the match was given up: ${String(e.message).slice(0, 160)}`);
    }
  }
}

async function onlineGame(dev, account, progress = { issues: [] }) {
  {
    await toHome(dev);
    dev.beacon.forgetAll(); // (the spectated game above also had boards: what arrives from here on is this game's)
    execFileSync('bash', ['scripts/android/backend.sh', 'buddy'], { stdio: 'inherit' }); // the phone's own opponent: one human + one buddy
    // (command #35: Quick Match's chip row - Crazy Bughouse, then a control)
    await dev.runSteps([{ text: 'Play' }, { text: 'Quick Match' }, { label: 'Crazy Bughouse' }, { label: ONLINE_BUGHOUSE_CONTROL.chip }]); // (command #71c: the longest control - lib/bughouseGameOver.mjs)
    // (the buddy is already waiting: the match can start before the first tree after the tap is read, so a game screen is as good an answer as the queue screen)
    const queued = await dev.waitFor('the queue screen or the game', (list) => list.some((n) => n.id === 'bughouse-queue' || n.id.startsWith('bughouse-queue-') || n.id === 'board-A' || n.id === 'bughouse-online-intro'), 30_000);
    const onQueue = queued.some((n) => n.id === 'bughouse-queue' || n.id.startsWith('bughouse-queue-'));
    await dev.snapshot(onQueue ? 'online-queue' : 'online-queue-skipped');
    const queueIssues = [...crashIssues(queued), ...textIssues(queued, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`)];
    record('online: queue screen', queueIssues, onQueue ? '' : 'the match had already started when the screen was read (the buddy was waiting): the text checks ran on the game screen');
    // the buddy (a second human) is already queued: bots fill the other seats after the fill timer
    // (the match starts when the app's boards say so; the tree then gives the seat line)
    const started = await dev.beacon.waitFor('state-board-B', (s) => typeof s.fen === 'string', 150_000);
    const game = await dev.waitFor('the match to start', (list) => list.some((n) => n.id === 'board-A') && list.some((n) => n.id === 'board-B'), started ? 60_000 : 150_000, 1500);
    await sleep(1500);
    const intro = (await dev.dump()).find((n) => n.id === 'bughouse-online-intro')?.text ?? '';
    const seat = /Board ([AB]) · (White|Black) · Team (\d)/.exec(intro);
    const issues = progress.issues;
    issues.push(...crashIssues(game));
    if (!seat) {
      issues.push(`no seat line ("You: Board A · White · Team 1 ...") on the screen: "${intro}"`);
      return record('online: Bughouse game', issues);
    }
    const [, board, colour] = seat;
    // NEVER ACT ON A GAME THAT MAY HAVE ENDED (command #71c, lib/bughouseGameOver.mjs): before every action the app's own clock report says whether the match is over, or a running clock may
    // run out before the action is done (an action costs tens of seconds here: every tree of this screen waits for an idle state it never gets). Then the scenario stops acting and finishes on
    // the result, with an EVIDENCE line naming who flagged.
    const mySeat = (board === 'A' ? 0 : 2) + (colour === 'White' ? 0 : 1);
    let endedBy = null;
    const gameEnded = async (before) => {
      if (endedBy !== null) return true;
      const entry = dev.beacon.channels.get('bughouse-clocks');
      let verdict = gameOverVerdict(entry?.state, entry ? Date.now() - entry.at : 0, ACTION_MARGIN_MS, mySeat);
      if (verdict.state === 'ending') {
        log(`  EVIDENCE before ${before}: ${verdict.evidence}`);
        const waitMs = verdict.waitMs ?? 15_000;
        const over = await dev.beacon.waitFor('bughouse-clocks', (s) => s.over === true, waitMs);
        verdict = over ? { state: 'over', evidence: overEvidence(over, mySeat) } : { state: 'live' };
        if (!over) log(`  EVIDENCE before ${before}: the app did not report the end within ${Math.round(waitMs / 1000)} s: acting anyway`);
      }
      if (verdict.state !== 'over') return false;
      endedBy = verdict.evidence;
      log(`  EVIDENCE before ${before}: ${verdict.evidence}; the scenario stops acting on the game and finishes on its result`);
      return true;
    };
    // the boards' rectangles and positions come from the app (the beacon); the tree is the fallback
    const myChannel = `state-board-${board}`;
    const mine = await dev.beacon.waitFor(myChannel, (s) => s.rect && s.rect.w > 50, 30_000);
    const boards = {};
    for (const b of ['A', 'B']) {
      const s = b === board ? mine : await dev.beacon.waitFor(`state-board-${b}`, (st) => st.rect && st.rect.w > 50, 15_000);
      boards[b] = s ? rectOfState(s) : await boardNode(dev, `board-${b}`);
    }
    if (!mine) issues.push('the app reported no state for my board (no beacon)');
    const orientation = mine?.orientation ?? (colour === 'White' ? 'w' : 'b');
    const myTurn = colour === 'White' ? 'w' : 'b';
    const plan = colour === 'White' ? [['e2', 'e4'], ['d2', 'd4'], ['g1', 'f3']] : [['e7', 'e5'], ['d7', 'd5'], ['g8', 'f6']];
    let moves = 0;
    let premoveSeen = false;
    const chosen = []; // (command #70d: every move with the position it was chosen from, for the scenario line)
    for (const [index, plannedMove] of plan.entries()) {
      // the SECOND move is made as a PREMOVE: right after the first one, while the opponent is to move (W5). If the opponent has already answered, it is just an ordinary move.
      const premoving = index === 1;
      if (await gameEnded(`my move ${index + 1}`)) break;
      if (!premoving) {
        // the app's own position says whose move it is (the side to move of the FEN of my board)
        const turn = await dev.beacon.waitFor(myChannel, (s) => s.fen.split(' ')[1] === myTurn, 90_000);
        if (!turn) {
          issues.push(`never my turn on board ${board}: the app's position stayed "${dev.beacon.get(myChannel)?.fen}"`);
          await whereIsTheApp(dev, 'online game, never my turn');
          break;
        }
      }
      // (command #70d) A LEGAL MOVE FROM THE POSITION THE APP SHOWS NOW (PR #54: g1-f3 with the king in check from a bishop on b4 - the app rightly selected nothing). The scenario's own list
      // is only the first preference; lib/bughouseMove.mjs picks deterministically among the legal moves of this position (a premove: as if it were my turn).
      const pick = pickBughouseMove(dev.beacon.get(myChannel)?.fen, colour, plan.slice(index));
      if (pick.state === 'none') {
        log(`  online game: ${moveWords(pick)} (board ${board}, "${dev.beacon.get(myChannel)?.fen}"): the scenario finishes on the game's result`);
        chosen.push(moveWords(pick));
        const over = await dev.beacon.waitFor('bughouse-clocks', (s) => s.over === true, 20_000);
        if (over) await gameEnded(`my move ${index + 1} (no legal move)`);
        break;
      }
      const [from, to] = pick.state === 'move' ? [pick.from, pick.to] : plannedMove;
      const expected = pick.state === 'move' ? pick.piece : null; // (null: the position could not be read: the old check, a pawn or a knight on the square)
      chosen.push(pick.state === 'move' ? moveWords(pick) : `${from}-${to} (fixed move: ${pick.reason})`);
      log(`  online game: my move ${index + 1} on board ${board}: ${chosen[chosen.length - 1]}`);
      const f = squareRect(boards[board], orientation, from);
      const t = squareRect(boards[board], orientation, to);
      dev.press(f.cx, f.cy, 90);
      if (!(await waitSelected(dev, myChannel, from, 2500))) {
        await whereIsTheApp(dev, `online game, touched ${from}`);
        // (the game is what this scenario tests; the board's touch input has its own slices: a touch the app did not take is repeated ONCE, and said so)
        log(`  online game: touching ${from} selected nothing (the app selected ${JSON.stringify(dev.beacon.get(myChannel)?.selected ?? null)}): touching it again`);
        dev.press(f.cx, f.cy, 90);
        if (!(await waitSelected(dev, myChannel, from, 2500))) issues.push(`touched ${from} twice: the app selected ${JSON.stringify(dev.beacon.get(myChannel)?.selected ?? null)}`);
      }
      dev.press(t.cx, t.cy, 90);
      if (premoving) {
        await sleep(500);
        const marked = await dev.dump().then((list) => list.find((n) => n.id === `${board}-${to}`)?.desc ?? '', () => '');
        premoveSeen = marked.includes('premove to');
      }
      // the server decides: the piece appears on `to` when its snapshot arrives (the app's position shows it)
      const shown = await dev.beacon.waitFor(myChannel, (s) => (expected === null ? ['P', 'N', 'p', 'n'].includes(pieceOnSquare(s.fen, to) ?? '') : pieceOnSquare(s.fen, to) === expected), 12_000);
      if (shown) moves++;
      else if (premoving) log(`the premove ${from}-${to} did not execute (the opponent's move may have made it illegal or cancelled it): not a failure`);
      else issues.push(`my move ${from}-${to} never showed: the app's position is "${dev.beacon.get(myChannel)?.fen}"`);
    }
    await dev.snapshot('online-game');
    if (moves === 0 && endedBy === null) issues.push('no move of mine reached the server and back');
    log(`premove drawn while waiting: ${premoveSeen} (false only if the opponent had already answered)`);

    // the Resign control opens its dialog (appAlert: a native dialog with Cancel / Resign), Cancel keeps the game. Checked HERE, while the game is certainly running: a 5 minute game can end
    // on time (the human's clock runs while the run is busy) before the final Resign step at the end of this scenario.
    // The question is the app's OWN overlay (src/components/AppAlert.tsx), not a system dialog: its message is a TextView, and its buttons are plain pressables with a TextView inside (no Button
    // class, no testID) - the first runs of this check looked for a "Button" and never saw the dialog. Found by the message, the buttons by their words below it.
    const RESIGN_MESSAGE = 'Your team loses the game.';
    const isResignDialog = (list) => list.some((n) => n.text === RESIGN_MESSAGE && n.bounds);
    const dialogButton = (list, word) => {
      const message = list.find((n) => n.text === RESIGN_MESSAGE && n.bounds);
      return message ? findNodes(list, { text: word }).filter((n) => n.bounds.y1 >= message.bounds.y2 - 2).sort((a, b) => a.bounds.y1 - b.bounds.y1)[0] ?? null : null;
    };
    if (!(await gameEnded('the Resign / Cancel check'))) try {
      await dev.runSteps([{ id: 'bughouse-resign' }]);
      const early = await dev.waitFor('the Resign dialog', isResignDialog, 40_000);
      const cancel = dialogButton(early, 'Cancel');
      if (!cancel) issues.push('the Resign dialog has no Cancel button below its question');
      if (cancel) dev.tap(cancel.bounds.cx, cancel.bounds.cy);
      else dev.key(4);
      await sleep(1200);
      const after = await dev.dump().catch(() => []);
      if (isResignDialog(after)) issues.push('the Resign dialog did not close on Cancel');
    } catch (e) {
      issues.push('the Resign control did not open its dialog: ' + String(e.message).slice(0, 220));
    }

    // the team bar: the Quick grid (ten buttons) and the team-chat panel with its "only your partner sees this" header
    // (the bar sits under the boards: on the cramped phone it is below the fold, so the finder scrolls to it)
    // (command #71c: only on a game that is still on - a finished game's bar is not what this checks)
    if (!(await gameEnded('the team bar'))) {
    await dev.find({ id: 'bughouse-quick' });
    const bar = await dev.dump();
    issues.push(...textIssues(bar, dev.display).map((i) => `team bar ${i.kind}: "${i.text}" - ${i.detail}`));
    // (the grid is looked at after the tap, and the control is tapped again if it is not open: the tap is a toggle, so it is only repeated when the tree says the grid is closed. The nodes are
    // tapped where the tree has them - no scrolling search with a game that keeps repainting.)
    let grid = [];
    for (let attempt = 1; attempt <= 3; attempt++) {
      await dev.runSteps([{ id: 'bughouse-quick' }]);
      grid = await dev.dump().catch(() => []);
      if (grid.some((n) => n.id === 'bughouse-quick-8')) break;
      log(`the Quick grid was not open after tap ${attempt}; words on screen: ${visibleWords(grid, 25).join(' | ')}`);
    }
    for (let code = 0; code < 10; code++) if (!grid.some((n) => n.id === `bughouse-quick-${code}`)) issues.push(`the Quick grid has no button ${code}`);
    issues.push(...textIssues(grid, dev.display).map((i) => `Quick grid ${i.kind}: "${i.text}" - ${i.detail}`));
    await dev.snapshot('online-quick-grid');
    const quick8 = grid.find((n) => n.id === 'bughouse-quick-8' && n.bounds);
    if (quick8) dev.tap(quick8.bounds.cx, quick8.bounds.cy);
    await sleep(1200);
    const afterQuick = await dev.dump().catch(() => []);
    // sent (nothing to show the sender), or refused in words (the buddy's partner may be a bot): either way the grid is closed and no error screen is up
    if (afterQuick.some((n) => n.id === 'bughouse-quick-grid')) issues.push('the Quick grid did not close after a message');
    const chatButton = await dev.find({ id: 'bughouse-chat' }, { scrolls: 4 }).catch((e) => {
      issues.push('the Team chat control was not found: ' + String(e.message).slice(0, 160));
      return null;
    });
    if (chatButton) dev.tap(chatButton.bounds.cx, chatButton.bounds.cy);
    const chat = await dev.dump().catch(() => []);
    const header = chat.find((n) => n.id === 'bughouse-team-chat-header')?.text ?? '';
    if (header !== 'Team chat - only your partner sees this') issues.push(`the team-chat header says "${header}"`);
    issues.push(...textIssues(chat, dev.display).map((i) => `team chat ${i.kind}: "${i.text}" - ${i.detail}`));
    await dev.snapshot('online-team-chat');
    await dev.runSteps([{ id: 'bughouse-chat' }]).catch(() => {}); // (closes the panel; the restart below does not need it)
    }

    // an app restart in the middle of the game: the app walks back into the seat by itself (the persisted rejoin) - and the lost connection below; both only IN the middle of a game (#71c)
    if (!(await gameEnded('the app restart'))) {
    dev.stop();
    await sleep(800);
    dev.launch();
    try {
      const back = await dev.waitFor('the game after a restart', (list) => list.some((n) => n.id === 'board-A') && (list.find((n) => n.id === 'bughouse-online-intro')?.text ?? '') === intro, 150_000, 2000);
      issues.push(...crashIssues(back));
    } catch (e) {
      issues.push(`after an app restart the game did not come back: ${e.message.slice(0, 200)}`);
      await dev.snapshot('FAILED-restart');
      await dev.waitHome(120_000).catch(() => {});
    }
    // THE CONNECTION LOST IN THE MIDDLE OF THE GAME AND BACK (Bughouse W7, command #33): airplane mode on for a few seconds, then off. The app must say it is reconnecting (noted, not required: an
    // emulator may keep the old socket alive for a while), and once the network is back the board must be there again WITHOUT the banner; the Resign step below then proves the connection is
    // live again (it needs the server's answer and the server's result). Only a screen that never recovers is a finding.
    try {
      dev.sh('cmd connectivity airplane-mode enable');
      let sawBanner = false;
      for (let i = 0; i < 8 && !sawBanner; i++) {
        await sleep(1500);
        const tree = await dev.dump().catch(() => []);
        sawBanner = tree.some((n) => n.id === 'bughouse-online-reconnecting' || /trying to reconnect/i.test(n.text));
      }
      dev.sh('cmd connectivity airplane-mode disable');
      const t0 = Date.now();
      await dev.waitFor('the game after the connection is back', (list) => list.some((n) => n.id === 'board-A') && !list.some((n) => n.id === 'bughouse-online-reconnecting' || /trying to reconnect/i.test(n.text)), 150_000, 3000);
      log(`connection lost mid-game and back: the app ${sawBanner ? 'SAID it was reconnecting' : 'did not show the reconnecting line (the emulator kept the socket)'}; the board was back without the banner ${Math.round((Date.now() - t0) / 1000)} s after the network returned`);
    } catch (e) {
      issues.push(`after the connection was lost in the middle of the game and came back, the game did not recover: ${String(e.message).slice(0, 200)}`);
      await dev.snapshot('FAILED-reconnect');
    } finally {
      try {
        dev.sh('cmd connectivity airplane-mode disable');
      } catch {
        /* the phone is gone: the run reports it */
      }
    }
    }
    // resign: the control asks "Resign?" (appAlert: a native dialog with Cancel / Resign), the dialog's button sends it, the server's snapshot ends the match. The result is any sign of a finished game:
    // a node whose id starts with game-over, or words like won / lost / resigned (the card sits UNDER the boards, below the fold on the small phone: the finder scrolls to it).
    // (a 5 minute game can END ON TIME before this point - the human's clock runs while the run is busy elsewhere: then the control is disabled and the result is already on the screen)
    const finished = (list) => list.find((n) => /^game-over/.test(n.id) || /\b(won|wins|lost|resigned|game over)\b/i.test(n.text));
    let confirmed = false;
    let lastError = '';
    // (the app's report first (command #71c): a dump of a live game costs over a minute, and the game can end meanwhile)
    const overByBeacon = await gameEnded('the final Resign');
    const alreadyOver = overByBeacon ? { id: 'game-over (the app reported the end)', text: endedBy } : (await dev.dump().catch(() => [])).find((n) => /^game-over/.test(n.id));
    if (alreadyOver) log('the game had already ended before the final Resign step (' + (alreadyOver.text || alreadyOver.id) + '): the Resign dialog was checked earlier, with Cancel');
    // (right after the restart the screen is up but the game may not be "live" yet - the app ignores the control until its first snapshot is back - so the tap is repeated until the dialog opens)
    for (let attempt = 1; attempt <= 4 && !confirmed && !alreadyOver; attempt++) {
      try {
        await dev.runSteps([{ id: 'bughouse-resign' }]);
        const dialog = await dev.waitFor('the Resign dialog', isResignDialog, 40_000);
        const confirm = dialogButton(dialog, 'Resign');
        if (!confirm) throw new Error('the Resign dialog has no Resign button below its question');
        dev.tap(confirm.bounds.cx, confirm.bounds.cy);
        confirmed = true;
        if (attempt > 1) log(`the Resign dialog opened at the ${attempt}th tap`);
      } catch (e) {
        lastError = String(e.message).slice(0, 220);
        await sleep(3000);
      }
    }
    if (!confirmed && !alreadyOver) issues.push('the Resign dialog did not open after 4 taps: ' + lastError);
    if (confirmed || alreadyOver) {
      let found = alreadyOver ?? null;
      // (command #90b) THE CONDITION FIRST: the app's own report says the match is over. After the network drop the app may find its connection dead only when the Resign gets no answer (6 s), and
      // then reconnects, rejoins and sends it again; the screen is judged from the moment the match ended. A report that never comes is printed, and the tree below still decides.
      if (!alreadyOver && !(await dev.beacon.waitFor('bughouse-clocks', (s) => s.over === true, 45_000))) log('  EVIDENCE the app did not report the end of the match within 45 s after Resign was confirmed');
      try {
        found = await dev.waitFor('the result', finished, 30_000, 1000);
      } catch {
        // (the result was not on the screen for 30 s: the finder scrolled to it - which is itself the finding of command #33)
        found = await dev.find({ id: 'game-over-headline' }).catch(() => null);
        if (found) issues.push('the result card was below the visible screen: it was only found by scrolling');
      }
      if (found) log('result: ' + (found.text || found.id));
      else issues.push('no sign of a finished game 30 s after the dialog was confirmed (no game-over node, no won / lost / resigned text, even after scrolling)');
      // THE RESULT CARD MUST BE ON SCREEN WITHOUT SCROLLING (command #33): the phone showed "Team 2 wins" below the visible screen and the player had to scroll to find it. The screen scrolls to the
      // card by itself when a result arrives; the finder above may have scrolled too, so wait, look at the tree as it is NOW, and require the headline and both buttons fully inside the window.
      if (found) {
        await sleep(1500);
        // A dump that FAILED is not a screen without the card (command #35b: the first run of the picker fix read `[]` after "could not get idle state" - three times in a row on a screen that had
        // just been repainted - and called the card "below the fold"): it is read again, patiently, and when it still cannot be read the issue says THAT.
        let tree = [];
        dev.dumpAttempts = 8;
        dev.dumpGapMs = 1500;
        try {
          tree = await dev.dump();
        } catch (e) {
          issues.push(`the result card could not be judged: the accessibility tree could not be read after 8 tries (${String(e.message).slice(0, 120)})`);
        } finally {
          dev.dumpAttempts = undefined;
          dev.dumpGapMs = undefined;
        }
        const CARD_IDS = ['game-over-headline', 'bughouse-rematch', 'bughouse-menu'];
        // The card may be a moment late (the screen scrolls to it when its height has been measured): look again, up to three times, 2 s apart - and say how late it was. A card that is still
        // missing is photographed: the run of command #35b that missed it left no picture of what the screen did show.
        let cardLateMs = 0;
        for (let again = 0; again < 3 && tree.length > 0 && CARD_IDS.some((id) => !tree.find((n) => n.id === id && n.bounds)); again++) {
          await sleep(2000);
          cardLateMs += 2000;
          tree = await dev.dump().catch(() => tree);
        }
        if (cardLateMs > 0 && tree.length > 0 && CARD_IDS.every((id) => tree.find((n) => n.id === id && n.bounds))) issues.push(`the result card was on the visible screen only ${1500 + cardLateMs} ms after the result (the screen must scroll to it at once)`);
        if (tree.length > 0 && CARD_IDS.some((id) => !tree.find((n) => n.id === id && n.bounds))) {
          try {
            log(`PNG64 result-card-missing ${encodePng(shrink(dev.screenshot(), 3)).toString('base64')}`);
            log(`  the screen, as words: ${visibleWords(tree, 30).join(' | ')}`);
          } catch {
            /* no screenshot */
          }
        }
        for (const id of tree.length === 0 ? [] : CARD_IDS) {
          const node = tree.find((n) => n.id === id && n.bounds);
          if (!node) issues.push(`the result card's "${id}" is not on the screen (the tree has no such visible node: the card is below the fold)`);
          else if (node.bounds.y1 < 0 || node.bounds.y2 > dev.display.h || node.bounds.x1 < 0 || node.bounds.x2 > dev.display.w) issues.push(`the result card's "${id}" is cut off: bounds y ${node.bounds.y1}-${node.bounds.y2} in a window of ${dev.display.h} px`);
        }
      }
    }
    await dev.snapshot('online-result');
    record('online: Bughouse game', issues, `${moves} moves played as ${colour} on board ${board}; chosen: ${chosen.join(' | ') || 'none'}`);
  }
}

// --- offline --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const UNREACHABLE = "Can't reach the server";
/** Each data screen must say it within 8 s (+ the time one tree dump takes) and show no spinner after that. */
const OFFLINE_BOUND_MS = 8000;
const DUMP_SLACK_MS = 2500;

async function offline(dev) {
  const cases = [
    ['Home', []],
    ['Analysis list', [{ text: 'Analysis' }]],
    ['Leaderboard', [{ text: 'More' }, { text: 'View Leaderboard' }]],
    ['Spectate list', [{ text: 'Play' }, { text: 'Spectate a live game ›' }]],
  ];
  dev.stop();
  dev.launch();
  const first = await dev.waitHome(180_000);
  // Home's stats and the Analysis list load only for a signed-in account (the online phase's, kept in the app's storage); a guest still has the leaderboard and the Spectate list
  const signedIn = !first.some((n) => n.text.startsWith('Log in to track your stats'));
  for (const [name, steps] of cases) {
    await scenario(dev, `offline: ${name}`, async () => {
      if (!signedIn && (name === 'Home' || name === 'Analysis list')) return record(`offline: ${name}`, [], 'not signed in (see the online phase): this section is not shown to a guest, nothing to check');
      if (name !== 'Home') await toHome(dev);
      let t0 = Date.now();
      if (name === 'Home') {
        await dev.relaunch();
        await dev.waitFor('the tab bar', onTabs, 90_000, 500);
        t0 = Date.now(); // Home is up: the 8 s count from here (the first render of a development bundle takes 10 s of its own)
      } else {
        // the clock starts at the LAST tap: the steps before it (finding a button in a long list, a dump or two) are not the screen's time
        for (const step of steps.slice(0, -1)) await dev.tapStep(step, 150);
        const last = await dev.find(steps[steps.length - 1]);
        t0 = Date.now();
        dev.tap(last.bounds.cx, last.bounds.cy);
      }
      const nodes = await dev.waitFor(`"${UNREACHABLE}"`, (list) => findNodes(list, { text: UNREACHABLE }).length > 0, OFFLINE_BOUND_MS + DUMP_SLACK_MS, 400);
      const ms = Date.now() - t0;
      const spinners = nodes.filter((n) => n.cls.endsWith('ProgressBar'));
      const issues = [];
      if (ms > OFFLINE_BOUND_MS + DUMP_SLACK_MS) issues.push(`took ${ms} ms`);
      if (spinners.length > 0) issues.push(`${spinners.length} spinner(s) still on screen`);
      issues.push(...textIssues(nodes, dev.display).map((i) => `${i.kind}: "${i.text}" - ${i.detail}`));
      await dev.snapshot(`offline-${name.replace(/\W+/g, '_')}`);
      record(`offline: ${name}`, issues, `${ms} ms from the tap to the message`);
    });
  }
}

// --- main -----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const dev = new Device({ outDir: OUT, log });
// the app's own account of its boards (src/dev/e2eBeacon.ts): the screens whose accessibility tree cannot be trusted are read from it
dev.beacon = await new Beacon().start();
dev.onLostTap = (lost) => lostTapEvidence(dev, lost);
const started = Date.now();
const health = { start: null, end: null };
try {
  log(`android-e2e: profile ${profile.id} (${profile.title}), phase ${phase}, output ${OUT}`);
  dev.applyProfile(profile);
  // (command #71g) no system ANR / error dialog may cover the app: the launcher's "Application Not Responding" dialog ate 4 - 24 taps per slice on PR #56 (read back and printed)
  dev.preventErrorDialogs();
  // the runner's health at the start of the slice (command #32): the input path and one dump of the idle screen the slice starts from
  health.start = { inputMs: measureInput(dev), dumpMs: await measureDump(dev) };
  dev.runnerDumpMs = health.start.dumpMs; // scales the settled-tap waits (scripts/android/lib/settledTap.mjs)
  log(`runner health at the start: input ${health.start.inputMs} ms, dump ${health.start.dumpMs} ms -> ${judgeHealth(health.start).slow ? `SLOW (${judgeHealth(health.start).reasons.join('; ')})` : 'ok'}`);
  if (phase === 'static') {
    dev.clearData();
    dev.launch();
    await dev.waitHome(300_000);
    await dev.waitInFront('the slice start'); // (command #68b) resumed AND focused before the first tap of the slice
    if (PARTS.has('screens')) await screens(dev);
    if (PARTS.has('textfit')) await textFit(dev);
    // the gallery's pixels do not depend on the window: the cramped phone runs it, the large phone's budget goes to the screens
    if (PARTS.has('gallery') && !flag('skip-gallery') && profile.id === 'small') await gallery(dev);
    // the installed app's icon in the launcher's app list (command #35); it leaves the app on the launcher, so it runs after the parts that need the app
    if (PARTS.has('launcher')) await launcherIcon(dev);
    if (PARTS.has('touch2p')) {
      await touches2p(dev);
      await arrows2p(dev); // the same game screen, after e2-e4 (command #32)
      await racingKings2p(dev); // Racing Kings (Local), same method (command #42)
      await torpedo2p(dev); // Torpedo (Local), same method: the double step from the 3rd rank (Part 2)
      await knightmate2p(dev); // Knightmate (Local), same method: the royal knight's jump e1-f3 (Part 2)
      await fromPosition2p(dev); // From Position (command #53): a typed FEN with Black to move, vs the real Stockfish and Local
      await capablancaLandscape2p(dev); // Capablanca C3 (command #78): landscape while the game is open, portrait after, read from Android
      await capablancaBot2p(dev); // Capablanca C4 (command #79): vs the bot in landscape, one move by touch, the bot answers
      await threePlayerBots(dev); // 3 Player Chess vs two bots (command #90): one move by touch, both bots answer from the WebView
      await multiPlayerLandscape(dev, 5, 'five-player-chess-button'); // 5 and 6 Player Chess (command #94): landscape, a move by touch before and after the zoom
      await multiPlayerLandscape(dev, 6, 'six-player-chess-button');
      await multiPlayerBots(dev, 5, 'five-player-chess-button'); // 5 and 6 Player Chess vs bots (command #96): one move on the zoomed board, every bot answers from the WebView
      await multiPlayerBots(dev, 6, 'six-player-chess-button');
    }
    // the Board Editor's 64 squares are 8 columns x 8 rows (command #55b): its own part, run on the 360 dp phone (where the bug showed) and the large one
    if (PARTS.has('boardeditor')) await boardEditorGrid(dev);
    if (PARTS.has('touchbug')) await touchesBughouse(dev, false);
    // the same two boards in the frame of the phone of command #26 (root view below the status bar): where the reverted fix fails
    if (PARTS.has('touchinset')) await touchesBughouse(dev, true);
    // the performance budget (command #33): its own slice, so the emulator is not busy with anything else
    if (PARTS.has('perf')) await perf(dev);
  } else if (phase === 'online') {
    const account = await online(dev);
    // Straight on to the offline states, in the same run: a fresh app (the game of the scenario above, still saved for a rejoin, would otherwise open at launch), signed in with the same
    // account while the backend is still up, then the backend is stopped and every data screen must say "Can't reach the server".
    // Two tries (command #35b): the first red run of this slice lost its `am start -W` of the cleared app to the 90 s limit (the emulator stalled; the green run's whole clear + launch + sign-in
    // took 67 s), the sign-in never happened and the two data screens that need an account ("Leaderboard", "Spectate list") then showed "Login required" instead of the server message.
    // A try that fails is LOGGED and counted; only two failures record the step as failed.
    const signInFailures = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        dev.stop();
        dev.clearData();
        dev.launch();
        await dev.waitHome(180_000);
        if (account) await login(dev, account);
        signInFailures.length = 0;
        break;
      } catch (e) {
        log(`  offline sign-in try ${attempt} of 2 failed: ${e.message}`);
        signInFailures.push(`try ${attempt}: exception: ${e.message}`);
      }
    }
    if (signInFailures.length > 0) record('offline: sign in before the backend stops', signInFailures);
    execFileSync('bash', ['scripts/android/backend.sh', 'stop'], { stdio: 'inherit' });
    await offline(dev);
  } else {
    await offline(dev);
  }
} catch (e) {
  record('run', [`the run itself failed: ${e.stack || e.message}`]);
  await dev.snapshot('FAILED-run').catch(() => {});
}
dev.beacon.stop();
// The floating gear button (command #34): every tree the run read, on every screen it visited, was judged for a tappable node inside the gear zone (device.mjs `noteGear`).
record('gear zone: no tappable element reaches the floating gear button', [...(dev.gearFindings?.values() ?? [])], `${dev.gearDumps ?? 0} screens read, ${dev.gearScrolledDumps ?? 0} of them after the run's own swipe: their scroll views judged at rest`);
// ... and at the end (the input path only: a dump of a live game screen is slow by nature)
try {
  health.end = { inputMs: measureInput(dev) };
} catch {
  /* the phone is gone: the start reading stands */
}
if (dev.dumpFailures) log(`accessibility dumps that failed: ${JSON.stringify(dev.dumpFailures)}`);
const failed = results.filter((r) => !r.ok);
const label = labelAttempt({ failed: failed.length > 0, health });
log(`runner health at the end: input ${health.end?.inputMs ?? 'n/a'} ms -> ${label === '' ? 'passed' : `FAILED, labelled ${label}${label === 'RUNNER' ? ' (the first attempt is repeated once by run-on-emulator.sh)' : ''}`}`);
writeFileSync(join(OUT, 'logcat.txt'), dev.logcat(800));
writeFileSync(join(OUT, 'run.log'), logLines.join('\n'));
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ profile: profile.id, phase, attempt: ATTEMPT, label, health, seconds: Math.round((Date.now() - started) / 1000), relaunches, dumpFailures: dev.dumpFailures ?? {}, results }, null, 1));
log(`android-e2e ${profile.id}/${phase}: ${results.length - failed.length} passed, ${failed.length} failed in ${Math.round((Date.now() - started) / 1000)} s (${relaunches} relaunches)`);
for (const f of failed) log(`  FAILED: ${f.name}`);
// 0 = passed, 3 = failed on a slow runner (retried once by the shell), 1 = failed on a healthy runner (an APP finding, never retried)
process.exit(exitStatus({ failed: failed.length > 0, health }));
