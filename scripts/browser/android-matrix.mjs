#!/usr/bin/env node
/**
 * The Android device matrix (TESTING.md "Android device matrix"): every screen of the app in a real Chromium, under every combination of window size, text scale, font, display
 * zoom, theme and system-bar insets in android-matrix-def.mjs, checked for clipped text, sideways page scroll, controls cut off or overlapping, touch targets under 44 dp, board cells
 * under their minimum and content inside the system bars (android-matrix-checks.mjs). A screen the run cannot reach is a failure, not a skip.
 *
 *   node scripts/browser/android-matrix.mjs --profile mini             4 combinations, for the edit-and-rerun loop (never a gate)
 *   node scripts/browser/android-matrix.mjs --profile quick            PR profile: each axis at its extremes (about 20 combinations per screen)
 *   node scripts/browser/android-matrix.mjs --profile full             all 720 combinations per screen (the nightly; about an hour with 3 workers)
 *   node scripts/browser/android-matrix.mjs --profile sweep            every size under every system-bar profile
 *   node scripts/browser/android-matrix.mjs --self-test                the checks against a fixture with every defect on purpose (no app, no server)
 *   --screens home,game-2p     only these screens          --out DIR   where results.json, the screenshots and the contact sheets go
 *   --progress FILE.jsonl      resumable: every finished screen of a page group is written to FILE at once, a restart skips them (android-matrix-progress.mjs; not with --sheets)
 *   --workers 3                parallel browser contexts   --sheets    also write the contact sheet of every screen
 *   BASE_URL=http://127.0.0.1:19071 uses a dev server you started (kills nothing); otherwise it starts its OWN `expo start --web` on a free port and kills it by PID.
 *
 * Settings (none secret): E2E_BROWSER_PATH (the Chromium executable; /opt/pw-browsers/chromium on the cloud VM). `playwright-core` is resolved from <app>/backend/node_modules.
 * It never touches :3000, :8081, :8082 or a deployed server: the screens it visits need no backend (a guest, Local games).
 *
 * Text scale, the theme and the font are set the way a phone sets them: `window.__EM_TEXT_SCALE__` (a development-build-only switch, src/logic/typography.ts), the app's own persisted
 * theme setting, and a stylesheet that replaces every font family; window size, display zoom and insets are CDP emulation (Emulation.setDeviceMetricsOverride /
 * setSafeAreaInsetsOverride) applied live. Exit code 0 = every screen reached and every check passed.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGE_CHECKS_SOURCE } from './android-matrix-checks.mjs';
import { checkPieceColours, evidenceSummary } from './android-matrix-pieces.mjs';
import { comboId, CRITERIA, fullCombos, GEAR_ZONE, insetSweep, insetsFor, miniCombos, orientationOf, quickCombos, SCREEN_SIZES, viewportFor, FONTS } from './android-matrix-def.mjs';
import { SERVERS, routeSocket, setAccount } from './android-matrix-fake-server.mjs';
import { openProgress, progressKey } from './android-matrix-progress.mjs';
import { defectLines, distinctDefects } from './android-matrix-report.mjs';
import { SETTLE, settledChecksSource } from './android-matrix-settle.mjs';
import { allScreens } from './android-matrix-screens.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..', '..');
// playwright-core is not an app dependency: it comes from the sibling backend checkout (cloud sessions, the laptop) or, in the app's own CI, from `npm i --no-save playwright-core`.
const playwrightCore = (() => {
  for (const base of [path.join(appDir, 'backend', 'package.json'), path.join(appDir, 'package.json')]) {
    try {
      return createRequire(base)('playwright-core');
    } catch {
      /* not there: try the next place */
    }
  }
  throw new Error('playwright-core was not found in <app>/backend/node_modules or <app>/node_modules (npm i --no-save playwright-core)');
})();
const { chromium } = playwrightCore;
// pngjs decodes the photographs of the piece-colour check; it is already in the app's node_modules (a dependency of Expo's tooling).
const { PNG } = createRequire(path.join(appDir, 'package.json'))('pngjs');

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const PROFILE = option('profile', 'quick');
const OUT_DIR = option('out', path.join(tmpdir(), 'android-matrix'));
const WORKERS = Number(option('workers', '3'));
const ONLY = option('screens', '') ? option('screens', '').split(',') : null;
mkdirSync(OUT_DIR, { recursive: true });

const NAV_VIEWPORT = { width: 412, height: 915 };

/** The decoded images of a piece theme (src/data/pieceSets.json), or null for the built-in vector theme: what the image judge of the piece-colour check compares a photographed cell with. */
const pieceSetsCache = { json: null };
function themeAssets(themeId) {
  if (!themeId || themeId === 'default') return null;
  pieceSetsCache.json ??= JSON.parse(readFileSync(path.join(appDir, 'src', 'data', 'pieceSets.json'), 'utf8'));
  const set = pieceSetsCache.json[themeId];
  if (!set) throw new Error(`piece theme "${themeId}" is not in src/data/pieceSets.json`);
  const assets = {};
  for (const [key, uri] of Object.entries(set)) assets[key] = PNG.sync.read(Buffer.from(uri.replace(/^data:image\/png;base64,/, ''), 'base64'));
  return assets;
}

/** Every failing piece photograph is kept (command #60): <out>/piece-evidence/<n>-<screen>-<marker>.{cell.png,page.png,json}. */
let evidenceCount = 0;
function pieceEvidence(screenId, combo) {
  return async (record) => {
    const dir = path.join(OUT_DIR, 'piece-evidence');
    mkdirSync(dir, { recursive: true });
    const base = path.join(dir, `${Date.now()}-${++evidenceCount}-${screenId}-${record.marker}-${record.board}`);
    writeFileSync(`${base}.cell.png`, record.cellPng);
    if (record.page) writeFileSync(`${base}.page.png`, record.page);
    const { cellPng, page, ...rest } = record;
    writeFileSync(`${base}.json`, JSON.stringify({ screen: screenId, combo, ...rest }, null, 1));
    console.log(`[matrix] piece evidence: ${base}.json`);
    for (const line of evidenceSummary(screenId, combo, record)) console.log(`[matrix] piece evidence | ${line}`);
  };
}

/** A screen that names a `pieceTheme` is about the PIECES, not the layout: a piece's colour does not depend on the window, the text scale, the font or the zoom, so it runs at the base combination only. */
function isBaseCombo(combo) {
  return combo.size.id === SCREEN_SIZES[2].id && combo.scale === 1.0 && combo.font.id === 'app' && combo.zoom === 1.0;
}
// data-matrix-exempt: a control that is small on purpose (AppPressable `compact`). A native Switch is a platform control: its row is the touch target, the 40 x 20 track is not.
const exempt = ['[data-matrix-exempt]', 'input[type="checkbox"]', '[data-testid^="thumb-"]'];

// --- servers --------------------------------------------------------------------------------------------------------------------------------------
async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}
async function waitForHttp(url, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${url} did not answer within ${ms} ms`);
}
let server = null;
async function startServer() {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/$/, '');
  const port = await freePort();
  if ([3000, 8081, 8082].includes(port)) throw new Error(`refusing port ${port}`);
  const child = spawn('npx', ['expo', 'start', '--web', '--port', String(port)], { cwd: appDir, env: { ...process.env, CI: '1', EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1' }, detached: true, stdio: 'ignore' });
  server = { pid: child.pid, port };
  await waitForHttp(`http://127.0.0.1:${port}/`, 240000);
  return `http://127.0.0.1:${port}`;
}
function stopServer() {
  if (!server) return;
  // Only what this script started: the process group of the child it spawned, and only after its command line is seen to be the expo start on OUR port.
  let cmdline = '';
  try {
    cmdline = readFileSync(`/proc/${server.pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
  } catch {
    /* already gone (or not Linux): nothing to prove, nothing to kill */
  }
  if (cmdline.includes('expo') && cmdline.includes(String(server.port))) {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      /* gone */
    }
  } else if (cmdline) {
    console.log(`not killing pid ${server.pid}: its command line is not ours (${cmdline.slice(0, 80)})`);
  }
}

// --- the page ---------------------------------------------------------------------------------------------------------------------------------------
// A screen that sizes itself from what it measured (the stacked Bughouse boards, fitStackedCell) takes a few layout passes after a window change; the checks must not see a pass half way:
// `runChecks` waits until every element stands still and judges in the same task (android-matrix-settle.mjs, command #87b).
async function applyCombo(page, cdp, combo) {
  const vp = viewportFor(combo.size, combo.zoom);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: combo.zoom, mobile: false, screenWidth: vp.width, screenHeight: vp.height });
  const insets = insetsFor(combo.insetProfile, combo.size);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
  const css = combo.font.family ? `*{font-family:${combo.font.family},sans-serif !important}` : '';
  await page.evaluate((text) => {
    let style = document.getElementById('matrix-font');
    if (!style) {
      style = document.createElement('style');
      style.id = 'matrix-font';
      document.head.appendChild(style);
    }
    style.textContent = text;
  }, css);
  return { vp, insets };
}

function checkOptions(screen, insets) {
  return { insets, minTarget: CRITERIA.minTouchTarget, minGlyphContrast: CRITERIA.minGlyphContrast, expectGlyphs: screen.glyphs ?? 0, clipTolerance: CRITERIA.clipTolerance, minBoardCell: CRITERIA.minBoardCell, boardKind: screen.boardKind ?? null, pockets: Boolean(screen.pockets), moveList: Boolean(screen.moveList), reach: screen.reach ?? null, exempt, gearZone: GEAR_ZONE };
}

/** { settled, issues }: `settled` is false when the layout was still moving after the wait's cap (the screen is judged all the same; the run counts it). */
async function runChecks(page, screen, insets) {
  return page.evaluate(settledChecksSource(PAGE_CHECKS_SOURCE, checkOptions(screen, insets)));
}

async function openContext(browser, scale, theme) {
  const context = await browser.newContext({ viewport: null, hasTouch: true, isMobile: false, deviceScaleFactor: undefined });
  await context.addInitScript(
    ({ scale, theme }) => {
      window.__EM_TEXT_SCALE__ = scale;
      try {
        localStorage.setItem('settings:colorSchemeMode', theme);
      } catch {
        /* storage blocked: the default theme is used and the run says so through the screenshot */
      }
    },
    { scale, theme },
  );
  return context;
}

/** The server of the screen a page shows now (null: none, as every screen that needs no backend). */
const matrixServer = new WeakMap();

async function navigate(page, cdp, baseUrl, screen) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...NAV_VIEWPORT, deviceScaleFactor: 1, mobile: false });
  // The piece theme is the app's own persisted setting (the key themeSettings.ts writes; on the web AsyncStorage is localStorage). Every screen sets it - the built-in theme included - because
  // the page, and so the storage, is reused from one screen to the next and init scripts run in the order they were added: the last one wins.
  await page.addInitScript((id) => {
    try {
      localStorage.setItem('settings:activePieceTheme', id);
    } catch {
      /* storage blocked: the built-in theme is drawn and the piece check says so */
    }
  }, screen.pieceTheme ?? 'default');
  // The board theme the same way (command #28): the squares a piece is photographed on.
  await page.addInitScript((id) => {
    try {
      localStorage.setItem('settings:activeBoardTheme', id);
    } catch {
      /* storage blocked: the built-in board is drawn */
    }
  }, screen.boardTheme ?? 'default');
  // An online screen names its server (command #93): the page's socket is answered by android-matrix-fake-server.mjs.
  const server = screen.server ? SERVERS[screen.server] : null;
  if (server === undefined) throw new Error(`the screen ${screen.id} names an unknown server: ${screen.server}`);
  matrixServer.set(page, server);
  await setAccount(page, server);
  await page.goto(baseUrl, { waitUntil: 'load' });
  await page.getByText('Play', { exact: true }).first().waitFor({ timeout: 240000 });
  // A screen that needs a fixed position (Bughouse's full pockets, all twelve pieces) names a fixture; the game screen reads it when it opens (src/logic/bughouseFixture.ts: web, dev build only).
  await page.evaluate((name) => {
    window.__EM_BUGHOUSE_FIXTURE__ = name ?? undefined;
  }, screen.fixture ?? null);
  for (const step of screen.steps) {
    if (step.text) await page.getByText(step.text, { exact: true }).nth(step.nth ?? 0).click({ timeout: 15000 });
    else if (step.label) await page.locator(`[aria-label="${step.label}"]`).first().click({ timeout: 15000 });
    else if (step.id) await page.locator(`[data-testid="${step.id}"]`).first().click({ timeout: 15000 });
    else if (step.board) {
      // a tap on a square of the 2-player board (White at the bottom), at the centre of its cell: the board's own rectangle, 8 x 8 cells
      const box = await page.locator('[data-testid="chess-board"]').first().boundingBox();
      if (!box) throw new Error('step board: no chess board on the page');
      const file = step.board.charCodeAt(0) - 97;
      const rank = Number(step.board[1]);
      await page.mouse.click(box.x + ((file + 0.5) * box.width) / 8, box.y + ((8 - rank + 0.5) * box.height) / 8);
    } else if (step.wait) await page.waitForTimeout(step.wait);
    await page.waitForTimeout(450);
  }
}

// --- the contact sheet ----------------------------------------------------------------------------------------------------------------------------
/** The fixed set of snapshots every screen's contact sheet shows (a scale and a theme need a fresh page, so they are grouped like the combos). */
const SHEET = [
  { size: '320x568', scale: 1.0, font: 'app', zoom: 1.0, theme: 'light', insetProfile: 'gesture-cutout' },
  { size: '360x740', scale: 1.0, font: 'app', zoom: 1.0, theme: 'light', insetProfile: 'gesture-cutout' },
  { size: '412x915', scale: 1.0, font: 'app', zoom: 1.0, theme: 'dark', insetProfile: 'gesture-cutout' },
  { size: '360x740', scale: 1.3, font: 'dejavu', zoom: 1.15, theme: 'light', insetProfile: 'three-button' },
  { size: '360x640', scale: 2.0, font: 'dejavu', zoom: 1.3, theme: 'dark', insetProfile: 'three-button' },
  { size: '600x960', scale: 1.0, font: 'app', zoom: 1.0, theme: 'light', insetProfile: 'none' },
  { size: '740x360', scale: 1.0, font: 'app', zoom: 1.0, theme: 'light', insetProfile: 'gesture-cutout' },
].map((s) => ({ ...s, size: SCREEN_SIZES.find((z) => z.id === s.size), font: FONTS.find((f) => f.id === s.font) }));

function sheetHtml(title, tiles) {
  const cells = tiles
    .map((t) => `<figure><img src="data:image/png;base64,${t.png.toString('base64')}"><figcaption>${t.caption}<br><b style="color:${t.issues ? '#b00020' : '#1b7a3a'}">${t.issues ? t.issues + ' issue(s)' : 'pass'}</b></figcaption></figure>`)
    .join('');
  return `<!doctype html><meta charset="utf-8"><style>body{font:12px sans-serif;margin:8px;background:#ddd}h1{font-size:16px}div{display:flex;gap:10px;align-items:flex-start}figure{margin:0;background:#fff;padding:6px}img{display:block;max-height:560px;width:auto}figcaption{margin-top:4px;max-width:260px}</style><h1>${title}</h1><div>${cells}</div>`;
}

// --- the run ----------------------------------------------------------------------------------------------------------------------------------------
function combosFor(profile) {
  if (profile === 'full') return fullCombos();
  if (profile === 'sweep') return insetSweep();
  if (profile === 'mini') return miniCombos();
  return quickCombos();
}

function groupByPage(combos) {
  const groups = new Map();
  for (const combo of combos) {
    const key = `${combo.scale}|${combo.theme}`;
    if (!groups.has(key)) groups.set(key, { scale: combo.scale, theme: combo.theme, combos: [] });
    groups.get(key).combos.push(combo);
  }
  return [...groups.values()];
}

async function runGroup(browser, baseUrl, group, screens, outerRecord, sheets, progress) {
  const context = await openContext(browser, group.scale, group.theme);
  const page = await context.newPage();
  await routeSocket(page, () => matrixServer.get(page) ?? null);
  const cdp = await context.newCDPSession(page);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  try {
    for (const screen of screens) {
      // --progress: a screen of this page group that an earlier (killed) run finished is not run again; its results were read back from the file.
      if (progress?.done.has(progressKey(group, screen.id))) continue;
      const produced = [];
      const record = (r) => {
        produced.push(r);
        outerRecord(r);
      };
      try {
        await navigate(page, cdp, baseUrl, screen);
      } catch (error) {
        record({ screen: screen.id, scale: group.scale, theme: group.theme, unreachable: String(error.message).split('\n')[0] });
        continue;
      }
      for (const combo of group.combos) {
        if (screen.pieceTheme && !isBaseCombo(combo)) continue;
        // a screen that only exists in one orientation (the landscape Capablanca game, command #78) is judged only at the windows of that orientation
        if (screen.orientation && orientationOf(combo.size) !== screen.orientation) continue;
        const { vp, insets } = await applyCombo(page, cdp, combo);
        const { settled, issues } = await runChecks(page, screen, insets);
        // The pixels of the pieces, on both square colours (android-matrix-pieces.mjs): only for the screens that declare `pieces`, and only at the app's own font and at zoom 1: a piece's colour does
        // not depend on the system font or the display zoom, and photographing 24 cells in every one of 720 combinations made the full profile take hours (a run of 2.5 h did not finish).
        if (screen.pieces && combo.font.id === 'app' && combo.zoom === 1.0) issues.push(...(await checkPieceColours(page, PNG, { ...screen.pieces, assets: themeAssets(screen.pieceTheme), evidence: pieceEvidence(screen.id, comboId(combo)) })));
        record({ screen: screen.id, combo: comboId(combo), viewport: `${vp.width}x${vp.height}`, ...(settled ? {} : { unsettled: true }), issues });
        if (sheets) {
          const wanted = SHEET.find((s) => s.size.id === combo.size.id && s.scale === combo.scale && s.font.id === combo.font.id && s.zoom === combo.zoom && s.theme === combo.theme && s.insetProfile === combo.insetProfile);
          if (wanted) sheets.push({ screen: screen.id, combo, issues: issues.length, png: await page.screenshot() });
        }
      }
      progress?.save(progressKey(group, screen.id), produced);
      if (progress) console.log(`[matrix] progress: ${group.scale}|${group.theme}|${screen.id} saved`);
    }
  } finally {
    await context.close();
  }
  if (pageErrors.length) {
    const pageError = { screen: '(page)', combo: `${group.scale}|${group.theme}`, issues: [{ kind: 'pageerror', el: '-', detail: pageErrors[0].slice(0, 200) }] };
    outerRecord(pageError);
    progress?.save(`${group.scale}|${group.theme}|(page error)|${Date.now()}`, [pageError]);
  }
}

async function mainRun() {
  // Screens that exist only on another branch (Bughouse, on paired/bughouse) live in android-matrix-screens-extra.mjs there; the file is optional.
  const extra = await import('./android-matrix-screens-extra.mjs').then(
    (m) => m.EXTRA_SCREENS,
    () => [],
  );
  const screens = allScreens(extra).filter((s) => !ONLY || ONLY.includes(s.id));
  const base = await startServer();
  console.log(`[matrix] ${PROFILE}: ${screens.length} screens at ${base}`);
  const browser = await chromium.launch({ executablePath: process.env.E2E_BROWSER_PATH || undefined, args: ['--no-sandbox'] });
  const combos = combosFor(PROFILE);
  const groups = groupByPage(combos);
  // The contact sheets need their fixed snapshots whatever the profile: they join the groups as extra combinations.
  const sheetCombos = flag('sheets') ? SHEET.map((s) => ({ ...s, insetProfile: s.insetProfile })) : [];
  for (const sc of sheetCombos) {
    const key = `${sc.scale}|${sc.theme}`;
    let group = groups.find((g) => `${g.scale}|${g.theme}` === key);
    if (!group) {
      group = { scale: sc.scale, theme: sc.theme, combos: [] };
      groups.push(group);
    }
    if (!group.combos.some((c) => comboId(c) === comboId(sc))) group.combos.push(sc);
  }
  const results = [];
  const sheets = flag('sheets') ? [] : null;
  // --progress FILE: resumable run (android-matrix-progress.mjs). The contact sheets are photographs taken during a run and are not kept in the file, so the two do not combine.
  const progressFile = option('progress', '');
  if (progressFile && sheets) throw new Error('--progress and --sheets cannot be combined (the sheets are not kept in the progress file)');
  const progress = progressFile ? openProgress(progressFile, { profile: PROFILE, screens: screens.map((s) => s.id) }) : null;
  if (progress) {
    results.push(...progress.results);
    console.log(`[matrix] progress file ${progressFile}: ${progress.done.size} screen runs already finished, skipped`);
  }
  const record = (r) => results.push(r);
  let next = 0;
  const started = Date.now();
  const worker = async () => {
    while (next < groups.length) {
      const group = groups[next++];
      await runGroup(browser, base, group, screens, record, sheets, progress);
      console.log(`[matrix] page group scale ${group.scale} / ${group.theme} done (${group.combos.length} combos, ${Math.round((Date.now() - started) / 1000)} s)`);
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.max(1, WORKERS) }, worker));
  } finally {
    await browser.close();
    stopServer();
  }
  report(screens, results);
  if (sheets) await writeSheets(sheets);
}

function report(screens, results) {
  writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 1));
  let failedScreens = 0;
  console.log('\nscreen                      combos  failed  unreachable  kinds');
  for (const screen of screens) {
    const rows = results.filter((r) => r.screen === screen.id);
    const unreachable = rows.filter((r) => r.unreachable);
    const ran = rows.filter((r) => r.combo);
    const failed = ran.filter((r) => r.issues.length > 0);
    const kinds = {};
    for (const r of failed) for (const i of r.issues) kinds[i.kind] = (kinds[i.kind] || 0) + 1;
    if (failed.length || unreachable.length) failedScreens++;
    console.log(`${screen.id.padEnd(27)} ${String(ran.length).padStart(6)} ${String(failed.length).padStart(7)} ${String(unreachable.length).padStart(12)}  ${JSON.stringify(kinds)}`);
  }
  const pageErrors = results.filter((r) => r.screen === '(page)');
  for (const r of pageErrors) console.log(`page error in ${r.combo}: ${r.issues[0].detail}`);
  // the distinct defects, with how many times each was seen, the text as it was and the combinations it hit (android-matrix-report.mjs)
  const defects = distinctDefects(results);
  const top = Number(option('top', '60'));
  console.log(`\n${defects.length} distinct defects (top ${Math.min(top, defects.length)}; N stands for any number, "as read" is the first one word for word):`);
  for (const line of defectLines(defects, top)) console.log(line);
  const unsettled = results.filter((r) => r.unsettled);
  if (unsettled.length) console.log(`\n${unsettled.length} checks judged a layout that was still moving after ${SETTLE.capMs} ms: ${[...new Set(unsettled.map((r) => r.screen))].join(', ')}`);
  const total = results.filter((r) => r.combo).length;
  const bad = results.filter((r) => r.combo && r.issues.length).length + results.filter((r) => r.unreachable).length + pageErrors.length;
  console.log(`\n${total} screen x combination checks, ${bad} failed, ${failedScreens} of ${screens.length} screens affected`);
  process.exitCode = bad === 0 ? 0 : 1;
}

async function writeSheets(sheets) {
  const browser = await chromium.launch({ executablePath: process.env.E2E_BROWSER_PATH || undefined, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 2200, height: 700 } });
    const byScreen = new Map();
    for (const s of sheets) {
      if (!byScreen.has(s.screen)) byScreen.set(s.screen, []);
      byScreen.get(s.screen).push(s);
    }
    mkdirSync(path.join(OUT_DIR, 'sheets'), { recursive: true });
    for (const [screen, tiles] of byScreen) {
      tiles.sort((a, b) => a.combo.size.width - b.combo.size.width || a.combo.scale - b.combo.scale);
      const html = sheetHtml(`${screen}`, tiles.map((t) => ({ png: t.png, issues: t.issues, caption: `${t.combo.size.id} dp, text x${t.combo.scale}, ${t.combo.font.id} font, zoom ${t.combo.zoom}, ${t.combo.theme}, ${t.combo.insetProfile}` })));
      await page.setContent(html);
      await page.screenshot({ path: path.join(OUT_DIR, 'sheets', `${screen}.png`), fullPage: true });
    }
    console.log(`[matrix] ${byScreen.size} contact sheets in ${path.join(OUT_DIR, 'sheets')}`);
  } finally {
    await browser.close();
  }
}

// --- self-test --------------------------------------------------------------------------------------------------------------------------------------
async function selfTest() {
  const browser = await chromium.launch({ executablePath: process.env.E2E_BROWSER_PATH || undefined, args: ['--no-sandbox'] });
  let failed = 0;
  const expect = (name, ok) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) failed++;
  };
  try {
    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: false });
    // The app's page: Expo's reset gives the body `overflow: hidden`, so only a scroller inside it can bring content into view.
    const fixture = (body) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;font:14px sans-serif;overflow:hidden;height:640px">${body}</body>`;
    const run = async (body, screen = {}, insets = { top: 0, bottom: 0, left: 0, right: 0 }) => {
      await page.setContent(fixture(body));
      return page.evaluate(`(${PAGE_CHECKS_SOURCE})(${JSON.stringify(checkOptions(screen, insets))})`);
    };
    const kinds = (issues) => new Set(issues.map((i) => i.kind));

    const clean = await run('<div style="padding:8px"><div>Hello world</div><div role="button" tabindex="0" style="width:120px;height:48px">Go</div></div>');
    expect('a clean page reports nothing', clean.length === 0);
    expect('text wider than its hidden box is a clip', kinds(await run('<div style="width:40px;overflow:hidden;white-space:nowrap">A long label that does not fit</div>')).has('clip'));
    expect('an ellipsis is a clip', kinds(await run('<div style="width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">A long label that does not fit</div>')).has('clip'));
    expect('a wrapped second line cut by a fixed height is a clip', kinds(await run('<div style="width:60px;height:18px;overflow:hidden">Fog of War mode</div>')).has('clip'));
    expect('text cut by an ancestor is a clip', kinds(await run('<div style="width:50px;height:30px;overflow:hidden"><div style="width:200px;white-space:nowrap">too wide for the parent</div></div>')).has('clip'));
    expect('text outside the window is a clip', kinds(await run('<div style="position:absolute;left:340px;white-space:nowrap">runs off the right edge</div>')).has('clip'));
    expect('text in a sideways scroller is NOT a clip', !kinds(await run('<div style="width:200px;overflow-x:auto"><div style="width:600px;white-space:nowrap">a long strip of chips</div></div>')).has('clip'));
    expect('text below the window with nothing to scroll is a clip', kinds(await run('<div style="position:absolute;top:700px">cut off at the bottom</div>')).has('clip'));
    expect('text far down inside a vertical scroller is NOT a clip', !kinds(await run('<div style="height:640px;overflow-y:auto"><div style="height:2000px"><div style="margin-top:1500px">reached by scrolling</div></div></div>')).has('clip'));
    expect('text scrolled out of view under a fixed bar is not an overlap', !kinds(await run('<div style="height:600px;overflow-y:auto"><div style="height:1200px"><div style="margin-top:620px">hidden below the scroller</div></div></div><div style="position:fixed;bottom:0;height:40px;width:100%">Tab bar label</div>')).has('overlap'));

    // the control a screen names must be reachable with its whole box (command #97c)
    const bar = (height, scroll, extra = '') => `<div id="s" style="height:${height}px;overflow-y:${scroll}"><div style="height:620px"></div><div role="button" tabindex="0" style="height:44px">Resign</div>${extra}</div>`;
    const resign = { reach: { text: 'Resign' } };
    const always = { reach: { text: 'Resign', fixed: true } };
    const strip = { top: 0, bottom: 24, left: 0, right: 0 };
    expect('a control 20 px below the fold of a scroll view is in reach', !kinds(await run(bar(640, 'auto'), resign)).has('reach'));
    expect('...and the check leaves the scroll view where it was', (await page.evaluate('document.getElementById("s").scrollTop')) === 0);
    expect('...but not when the end of the scroll lies under the bottom system bar', kinds(await run(bar(640, 'auto'), resign, strip)).has('reach'));
    expect('...unless the content leaves room for that bar', !kinds(await run(bar(640, 'auto', '<div style="height:24px"></div>'), resign, strip)).has('reach'));
    expect('...and not when nothing scrolls', kinds(await run(bar(640, 'hidden'), resign)).has('reach'));
    expect('a control that must always be in view is not, below the fold', kinds(await run(bar(640, 'auto'), always)).has('reach'));
    expect('...and is, where it stands free', !kinds(await run('<div role="button" tabindex="0" style="width:120px;height:48px">Resign</div>', always)).has('reach'));
    expect('a named control that is not there is reported', kinds(await run('<div>nothing</div>', resign)).has('reach'));

    // a word cut in two by the end of a line (command #91): the phone's Play menu read "Tournamen / ts", "Three-Che / ck", "Crazyhous / e", and nothing here said so
    const narrow = (width, text) => run(`<div role="button" tabindex="0" style="width:120px;min-height:48px"><div style="width:${width}px;overflow-wrap:anywhere;white-space:pre-wrap">${text}</div></div>`);
    const cut = (await narrow(70, 'Tournaments')).filter((i) => i.kind === 'split');
    expect('a word split across two lines is reported, once, with the word and its pieces', cut.length === 1 && /the word "Tournaments" is split across lines: "Tournam\w*" \/ "\w*s"/.test(cut[0].detail));
    expect('... and by that rule alone (the box grew, so nothing else is wrong with it)', new Set((await narrow(70, 'Tournaments')).map((i) => i.kind)).size === 1);
    expect('a wrap between words is not a split', !kinds(await narrow(60, 'King of the Hill')).has('split'));
    expect('a text on one line is not a split', !kinds(await narrow(110, 'Tournaments')).has('split'));
    expect('a split word among whole ones is reported', (await narrow(50, 'My Crazyhouse game')).some((i) => i.kind === 'split' && i.detail.includes('"Crazyhouse"')));
    expect('"Three-" / "Check": a line may end at a real hyphen', !kinds(await narrow(55, 'Three-Check')).has('split'));
    expect('"Three-" / "Che" / "ck": but not inside the word after it', kinds(await narrow(30, 'Three-Check')).has('split'));
    expect('a web address is not a word: it may break anywhere', !kinds(await narrow(90, '(https://github.com/nmrugg/stockfish.js),')).has('split'));
    expect('a split word under a modal layer is not judged', !kinds(await run('<div style="width:40px;overflow-wrap:anywhere">Tournaments</div><div style="position:fixed;inset:0;background:#000a"></div>')).has('split'));
    expect('the page scrolling sideways is reported', kinds(await run('<div style="width:500px;height:10px;background:#ccc"></div>')).has('page-scroll'));
    expect('a 30 x 30 control is a small target', kinds(await run('<div role="button" tabindex="0" style="width:30px;height:30px">x</div>')).has('target'));
    expect('a 44 x 44 control is fine', !kinds(await run('<div role="button" tabindex="0" style="width:44px;height:44px">x</div>')).has('target'));
    expect('a control under a modal layer is not judged', !kinds(await run('<div role="button" tabindex="0" style="position:absolute;left:10px;top:10px;width:30px;height:30px">x</div><div style="position:fixed;inset:0;background:#0006"></div>')).has('target'));
    const underModal = kinds(await run('<div role="button" tabindex="0" style="position:absolute;left:400px;top:10px;width:30px;height:30px">x</div><div aria-modal="true" style="position:fixed;inset:0;background:#000a">Rotate the device</div>'));
    expect('everything outside a window-sized modal layer is not judged, even beyond the window\'s edge', !['offscreen', 'target', 'clip', 'inset', 'overlap'].some((kind) => underModal.has(kind)));
    const underLayerInRoot = kinds(await run('<div style="position:absolute;inset:0;background:#fff"><div role="button" tabindex="0" style="position:absolute;left:400px;top:10px;width:30px;height:30px">x</div></div><div style="position:fixed;inset:0;background:#000a">Rotate the device</div>'));
    expect('the layer is the last window-sized one, not an opaque positioned app root', !['offscreen', 'target', 'clip', 'inset', 'overlap'].some((kind) => underLayerInRoot.has(kind)));
    expect('a window-sized dismiss layer under a button is not an overlap', !kinds(await run('<div role="button" tabindex="0" style="position:fixed;inset:0"></div><div role="button" tabindex="0" style="position:absolute;left:80px;top:200px;width:120px;height:48px">OK</div>')).has('overlap'));
    expect('a square cell is exempt from the target rule', !kinds(await run('<div role="button" tabindex="0" aria-label="e4, White pawn" style="width:30px;height:30px">x</div>')).has('target'));
    expect('two overlapping controls are reported', kinds(await run('<div role="button" tabindex="0" style="position:absolute;left:10px;top:10px;width:100px;height:50px">a</div><div role="button" tabindex="0" style="position:absolute;left:60px;top:20px;width:100px;height:50px">b</div>')).has('overlap'));
    expect('two overlapping pieces of text are reported', kinds(await run('<div style="position:absolute;left:10px;top:10px">Overlapping words here</div><div style="position:absolute;left:10px;top:12px">Other words here</div>')).has('overlap'));
    expect('two marks laid over each other inside ONE board cell (a piece and the "~" of a promoted piece) are board art, not an overlap', !kinds(await run('<div aria-label="d1, board B, Black knight (promoted)" style="position:relative;width:40px;height:40px"><div style="position:absolute;left:4px;top:4px">♞</div><div style="position:absolute;left:6px;top:6px">~</div></div>')).has('overlap'));
    expect('the same two marks outside a board cell are an overlap', kinds(await run('<div style="position:relative;width:40px;height:40px"><div style="position:absolute;left:4px;top:4px">Knight</div><div style="position:absolute;left:6px;top:6px">Promoted</div></div>')).has('overlap'));
    expect('two marks in two different board cells that overlap are still an overlap', kinds(await run('<div aria-label="d1, board B, Black knight" style="position:absolute;left:10px;top:10px;width:60px;height:30px">Knight</div><div aria-label="e1, board B, Black king" style="position:absolute;left:12px;top:12px;width:60px;height:30px">King here</div>')).has('overlap'));
    expect('a control below the window with nothing to scroll is cut off', kinds(await run('<div role="button" tabindex="0" style="position:fixed;top:620px;width:100px;height:48px">a</div>')).has('offscreen'));
    expect('a control below the window inside a scroller is reachable', !kinds(await run('<div style="height:640px;overflow-y:auto"><div style="height:1200px"><div role="button" tabindex="0" style="margin-top:900px;width:100px;height:48px">a</div></div></div>')).has('offscreen'));
    expect('text under the top inset is reported', kinds(await run('<div style="padding-top:10px">under the notch</div>', {}, { top: 48, bottom: 0, left: 0, right: 0 })).has('inset'));
    expect('text below the top inset is fine', !kinds(await run('<div style="padding-top:60px">below the notch</div>', {}, { top: 48, bottom: 0, left: 0, right: 0 })).has('inset'));
    expect('a control inside the bottom inset is reported', kinds(await run('<div role="button" tabindex="0" style="position:fixed;bottom:0;width:100px;height:48px">a</div>', {}, { top: 0, bottom: 24, left: 0, right: 0 })).has('inset'));
    expect('a board cell under a layer (the rotate overlay) is not judged', !kinds(await run('<div aria-label="a1" style="position:absolute;left:10px;top:10px;width:12px;height:12px">.</div><div style="position:fixed;inset:0;background:#000a"></div>', { boardKind: 'twoPlayer' })).has('board-cell'));
    expect('a board cell inside an exempt thumbnail is not judged', !kinds(await run('<div data-testid="thumb-B"><div aria-label="a1" style="width:12px;height:12px">.</div></div>', { boardKind: 'twoPlayer' })).has('board-cell'));
    expect('a board cell under its minimum is reported', kinds(await run('<div aria-label="a1" style="width:12px;height:12px">.</div>', { boardKind: 'twoPlayer' })).has('board-cell'));
    expect('a cell of the multi-seat board ("0e4") under its minimum is reported', kinds(await run('<div aria-label="0e4, Red pawn" style="width:18px;height:18px">.</div>', { boardKind: 'multiSeat' })).has('board-cell'));
    expect('a board cell at its minimum is fine', !kinds(await run('<div aria-label="a1" style="width:24px;height:24px">.</div>', { boardKind: 'twoPlayer' })).has('board-cell'));

    // the move list check (command #32): a number and its move share one line
    const listItem = (numberStyle, moveStyle) => `<div style="display:flex;align-items:center;min-height:36px"><span data-testid="movelist-number-0" style="${numberStyle}">1.</span><div data-testid="movelist-san-0" style="${moveStyle}"><span>e4</span></div></div>`;
    expect('a move list whose number and move share one line is clean', !kinds(await run(listItem('line-height:18px', 'line-height:18px'), { moveList: true })).has('movelist'));
    expect('a number 12 dp below its move (the phone of command #32) is reported', kinds(await run(listItem('line-height:18px;position:relative;top:12px', 'line-height:18px'), { moveList: true })).has('movelist'));
    expect('a move at the top of a tall button while the number is centred is reported', kinds(await run(listItem('line-height:18px', 'min-height:44px;line-height:18px'), { moveList: true })).has('movelist'));
    expect('a screen that declares a move list and shows none is reported', kinds(await run('<div>no list</div>', { moveList: true })).has('movelist'));
    // a zoomed board behind a frame the player pans (command #94): its cells may leave the window, the frame and every other control may not
    const panned = (left, label) => `<div data-matrix-pannable="1" style="position:absolute;left:${left}px;top:100px;width:300px;height:300px;overflow:hidden"><div role="button" tabindex="0" aria-label="${label}" style="position:absolute;left:-80px;top:20px;width:50px;height:50px"></div></div>`;
    expect('a board cell panned out of its frame is not offscreen', !kinds(await run(panned(20, '0a1, Red rook'))).has('offscreen'));
    expect('another control behind the frame is', kinds(await run(panned(20, 'Resign'))).has('offscreen'));
    expect('a pannable frame that leaves the window is', kinds(await run(panned(100, '0a1, Red rook'))).has('offscreen'));
    // the gear check (command #34): a 360 x 640 window, no insets -> the zone is x 288..360, y 0..64
    const chipAt = (left, top) => `<div role="button" tabindex="0" style="position:absolute;left:${left}px;top:${top}px;width:60px;height:48px">Resign</div>`;
    expect('a control under the top right gear zone is reported', kinds(await run(chipAt(296, 8))).has('gear'));
    expect('a control that ends 2 dp left of the zone is clean', !kinds(await run(chipAt(226, 8))).has('gear'));
    expect('a control left of the zone is clean', !kinds(await run(chipAt(100, 8))).has('gear'));
    expect('a control right below the zone is clean', !kinds(await run(chipAt(296, 70))).has('gear'));
    expect('the zone moves below the top inset (48): a control at y 60 is under it, at y 120 is not', kinds(await run(chipAt(296, 60), {}, { top: 48, bottom: 0, left: 0, right: 0 })).has('gear') && !kinds(await run(chipAt(296, 120), {}, { top: 48, bottom: 0, left: 0, right: 0 })).has('gear'));
    expect('the zone sits inside the right inset (48): x 240..312, so a control at 250..310 is under it',kinds(await run(chipAt(250, 8), {}, { top: 0, bottom: 0, left: 0, right: 48 })).has('gear'));
    expect('a screen that does not declare a move list is not judged',!kinds(await run(listItem('position:relative;top:12px', 'line-height:18px'))).has('movelist'));

    // the pocket check (command #27b): one row inside its strip, reaching no board, clock or status line
    const chip = (piece, extra = '') => `<div data-testid="pocket-A-white-${piece}" style="width:24px;height:24px;flex-shrink:0;${extra}">1</div>`;
    const stripFixture = ({ barStyle = '', pocketStyle = '', chips = chip('p') + chip('n') + chip('b'), after = '' }) =>
      `<div style="width:300px"><div data-testid="bar-A-white" style="display:flex;align-items:center;width:300px;height:36px;${barStyle}"><span>You</span><div data-testid="pocket-A-white" style="display:flex;flex:1;min-width:0;height:28px;${pocketStyle}">${chips}</div><div data-testid="clock-A-white" style="min-width:46px">3:00</div></div><div data-testid="board-A" style="width:300px;height:100px;background:#ccc"></div>${after}<div data-testid="status-A">White to move</div></div>`;
    const pocketIssues = async (html) => kinds(await run(html, { pockets: true }));
    expect('a pocket of three chips in one row inside its strip is clean', !(await pocketIssues(stripFixture({ barStyle: 'overflow:hidden' }))).has('pocket'));
    expect('five chips side by side are clean', !(await pocketIssues(stripFixture({ barStyle: 'overflow:hidden', chips: chip('p') + chip('n') + chip('b') + chip('r') + chip('q') }))).has('pocket'));
    expect('an empty pocket is clean', !(await pocketIssues(stripFixture({ chips: '' }))).has('pocket'));
    const wrapped = stripFixture({ pocketStyle: 'flex-wrap:wrap;width:50px;flex:none;align-content:flex-start', chips: chip('p') + chip('n') + chip('b') });
    expect('chips that wrap onto a second row are reported', await pocketIssues(wrapped).then((k) => k.has('pocket')));
    expect('a chip that runs out of its strip over the board is reported', (await run(stripFixture({ pocketStyle: 'flex-wrap:wrap;width:50px;flex:none;align-content:flex-start', chips: chip('p') + chip('n') + chip('b') + chip('r') }), { pockets: true })).some((i) => i.kind === 'pocket' && /leaves its strip|covers/.test(i.detail)));
    expect('a chip drawn over the clock is reported', (await run(stripFixture({ chips: chip('p', 'margin-left:240px') }), { pockets: true })).some((i) => i.kind === 'pocket' && /clock|leaves/.test(i.detail)));
    expect('a pocket that reaches the status line is reported', (await run(stripFixture({ barStyle: 'height:20px', pocketStyle: 'height:60px' }), { pockets: true })).some((i) => i.kind === 'pocket'));
    expect('two chips on top of each other are reported', (await run(stripFixture({ chips: chip('p') + chip('n', 'margin-left:-12px') }), { pockets: true })).some((i) => i.kind === 'pocket' && /another chip/.test(i.detail)));
    expect('a screen that declares pockets and shows none is reported', (await run('<div>no pockets</div>', { pockets: true })).some((i) => i.kind === 'pocket'));
    expect('a screen that does not declare pockets is not judged', !kinds(await run(wrapped)).has('pocket'));

    // WHEN the checks run (command #87b, android-matrix-settle.mjs): after the layout stands still sideways too, in the same task as the last look
    const settledRun = async (body, screen, script) => {
      await page.setContent(fixture(body));
      await page.evaluate(script);
      return page.evaluate(settledChecksSource(PAGE_CHECKS_SOURCE, checkOptions(screen, { top: 0, bottom: 0, left: 0, right: 0 })));
    };
    const rigid = (width) => ['p', 'n', 'b', 'r'].map((p) => chip(p, `width:${width}px`)).join('');
    const yielding = (width) => ['p', 'n', 'b', 'r'].map((p) => chip(p, `width:${width}px;flex-shrink:1;min-width:24px`)).join('');
    const tight = (chips) => stripFixture({ barStyle: 'overflow:hidden', chips });
    // the row of this fixture is as wide as the strip leaves it; the chips are given exactly that room, then stay as they are when the clock grows
    const fill = `(() => { const row = document.querySelector('[data-testid="pocket-A-white"]').getBoundingClientRect().width; for (const c of document.querySelectorAll('[data-testid^="pocket-A-white-"]')) c.style.width = row / 4 + 'px'; })()`;
    const wideClock = `document.querySelector('[data-testid="clock-A-white"]').textContent = '13d 23h'; ${fill}`;
    const grown = await settledRun(tight(rigid(24)), { pockets: true }, wideClock);
    expect('chips that keep their width when a clock gets a digit wider are reported', grown.settled && grown.issues.some((i) => i.kind === 'pocket' && /one digit wider: covers/.test(i.detail)));
    expect('... and only by that check: the strip at rest is clean', grown.issues.every((i) => /one digit wider/.test(i.detail)));
    expect('... and the clock has its own text back', (await page.locator('[data-testid="clock-A-white"]').textContent()) === '13d 23h');
    expect('chips that give up width when a clock gets a digit wider are clean', (await settledRun(tight(yielding(24)), { pockets: true }, wideClock)).issues.length === 0);
    // a chip that slides sideways for 600 ms (no bottom edge moves) and then rests in its row: judged at rest
    const slide = `(() => { const c = document.querySelector('[data-testid="pocket-A-white-p"]'); c.style.marginLeft = '260px'; const t0 = performance.now(); const step = () => { const t = performance.now() - t0; c.style.marginLeft = t < 600 ? 260 - Math.floor(t / 20) + 'px' : '0px'; if (t < 600) setTimeout(step, 10); }; step(); })()`;
    const slid = await settledRun(tight(chip('p')), { pockets: true }, slide);
    expect('a chip that is still sliding sideways is not judged half way', slid.settled && slid.issues.length === 0);
    const stays = await settledRun(tight(chip('p', 'margin-left:260px')), { pockets: true }, '0');
    expect('a chip that rests outside its row is reported', stays.settled && stays.issues.some((i) => i.kind === 'pocket'));
    const never = await settledRun('<div data-testid="mover" style="position:absolute;left:0;top:0;width:60px;height:60px"></div>', {}, `(() => { let x = 0; const timer = setInterval(() => { const mover = document.querySelector('[data-testid="mover"]'); if (!mover) return clearInterval(timer); mover.style.left = (x = (x + 1) % 200) + 'px'; }, 10); })()`);
    expect('a layout that never stands still is judged after the cap and says so', never.settled === false);

    const glyph = (ink, background, extra = '') => `<div style="background:${background}"><div data-matrix-glyph="1" style="${extra}"><svg width="24" height="24"><path d="M2 2 L20 20" stroke="${ink}" stroke-width="2" fill="none"/></svg></div></div>`;
    expect('a black icon on the dark bar (the old Home pawn) is a contrast defect', kinds(await run(glyph('#000000', '#121212'))).has('contrast'));
    expect('a light icon on the dark bar is fine', !kinds(await run(glyph('#efe6d8', '#121212'))).has('contrast'));
    expect('a dark icon on the white bar is fine', !kinds(await run(glyph('#3a2618', '#ffffff'))).has('contrast'));
    expect('the grey that is just under 3:1 on white (#999) is a contrast defect', kinds(await run(glyph('#999999', '#ffffff'))).has('contrast'));
    expect('a good ink made faint by opacity is a contrast defect', kinds(await run(glyph('#3a2618', '#ffffff', 'opacity:0.3'))).has('contrast'));
    expect('a see-through bar falls back to the white page', kinds(await run(glyph('#f0f0f0', 'transparent'))).has('contrast'));
    expect('a text glyph marked as an icon (no drawn ink) is a contrast defect', kinds(await run('<div data-matrix-glyph="1">♟</div>')).has('contrast'));
    expect('a page with no marked icon reports no contrast defect', !kinds(await run('<div>♟</div>')).has('contrast'));
    expect('a screen declared to carry 4 icons but showing none is reported', kinds(await run('<div>no icons here</div>', { glyphs: 4 })).has('contrast'));
    const four = [1, 2, 3, 4].map((n) => glyph('#3a2618', '#ffffff')).join('');
    expect('a screen declared to carry 4 icons and showing 4 good ones is fine', !kinds(await run(four, { glyphs: 4 })).has('contrast'));
    expect('an icon that is hidden does not count towards the declared 4', kinds(await run(four.replace('data-matrix-glyph="1" style=""', 'data-matrix-glyph="1" style="display:none"'), { glyphs: 4 })).has('contrast'));
  } finally {
    await browser.close();
  }
  console.log(failed === 0 ? '\nself-test: every defect is caught, nothing is invented' : `\nself-test: ${failed} check(s) FAILED`);
  process.exitCode = failed === 0 ? 0 : 1;
}

process.on('SIGINT', () => {
  stopServer();
  process.exit(130);
});

if (flag('self-test')) await selfTest();
else await mainRun().catch((error) => {
  stopServer();
  console.error(error);
  process.exitCode = 1;
});
