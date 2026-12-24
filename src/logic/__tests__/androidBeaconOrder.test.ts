import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Beacon } from '../../../scripts/android/lib/beacon.mjs';
import { judgeRotation, parseWindowRotation } from '../../../scripts/android/lib/displayRotation.mjs';
import { gameBoardVerdict } from '../../../scripts/android/lib/plyCompare.mjs';
import { e2eReport, resetE2eBeacon } from '../../dev/e2eBeacon';

/**
 * Command #88b (PR 74, job 159448976479, "online: Capablanca Random"): the harness judged the phone's window as 360x640 dp for 20 s while the app had been in landscape (640x360) since 0.4 s
 * after the game opened. The beacon is served by the harness's own process, which `backend.sh` blocks for 3 s exactly then; the board's reports pile up, are read in one burst, and the
 * portrait one was kept because it was read last. Numbers and FENs are the ones of that run.
 */
const CH = 'state-board-2p';
const CRC = 'bcnrkanbqr/pppppppppp/10/10/10/10/PPPPPPPPPP/BCNRKANBQR w JDjd - 0 1';
const CLASSIC = 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1';
const PORTRAIT = { fen: CRC, mount: 7, win: { w: 360, h: 640 }, rect: { x: 0, y: 300, w: 720, h: 576 } };
const LANDSCAPE = { fen: CRC, mount: 7, win: { w: 640, h: 360 }, rect: { x: 88, y: 136, w: 620, h: 496 } };
const DISPLAY = parseWindowRotation('init=720x1280 320dpi cur=1280x720 app=1280x720\n mCurrentAppOrientation=SCREEN_ORIENTATION_LANDSCAPE\n mRotation=1');
const verdict = (beacon: Beacon) => judgeRotation('landscape', DISPLAY, 1, beacon.get(CH)?.win ?? null);
const send = (beacon: Beacon, n: number, state: object, run = 'app-1', channel = CH) => beacon.receive({ channel, run, n, state } as never);

describe('a report that a newer one overtook never replaces it', () => {
  it('the red run: without numbers the late portrait report wins and the verdict is the one of the log', () => {
    const beacon = new Beacon();
    beacon.receive({ channel: CH, state: LANDSCAPE } as never);
    beacon.receive({ channel: CH, state: PORTRAIT } as never);
    expect(verdict(beacon)).toEqual({ ok: false, why: "the display is landscape (window manager mRotation=1) but the app's own window is 360x640 dp" });
  });

  it('with the app`s numbers the landscape report stays, whatever the order of arrival', () => {
    for (const order of [[1, 2, 3], [1, 3, 2], [2, 3, 1], [3, 1, 2], [3, 2, 1]]) {
      const beacon = new Beacon();
      for (const n of order) send(beacon, n, n === 3 ? LANDSCAPE : n === 2 ? PORTRAIT : { ...PORTRAIT, rect: undefined });
      expect(beacon.get(CH), order.join()).toEqual(LANDSCAPE);
      expect(verdict(beacon).ok, order.join()).toBe(true);
    }
  });

  it('a screen that is REALLY portrait still fails: the newest report decides, not the most convenient one', () => {
    const beacon = new Beacon();
    send(beacon, 1, LANDSCAPE);
    send(beacon, 2, PORTRAIT);
    expect(verdict(beacon).ok).toBe(false);
  });

  it('forget() does not reopen the door to an old report; the same report twice is one report', () => {
    const beacon = new Beacon();
    send(beacon, 5, { fen: CLASSIC });
    beacon.forget(CH);
    send(beacon, 4, { fen: CLASSIC });
    send(beacon, 5, { fen: CLASSIC });
    expect(beacon.get(CH)).toBeNull();
    send(beacon, 6, PORTRAIT);
    expect(beacon.get(CH)).toEqual(PORTRAIT);
  });

  it('a relaunched app starts from 1 again and is heard; the killed process is not heard any more; channels are numbered apart', () => {
    const beacon = new Beacon();
    send(beacon, 900, { fen: CLASSIC }, 'app-1');
    send(beacon, 1, PORTRAIT, 'app-2');
    expect(beacon.get(CH)?.fen).toBe(CRC);
    send(beacon, 901, { fen: CLASSIC }, 'app-1');
    expect(beacon.get(CH)?.fen).toBe(CRC);
    send(beacon, 9, { ticks: 1 }, 'app-2', 'perf');
    send(beacon, 2, LANDSCAPE, 'app-2');
    expect(beacon.get(CH)).toEqual(LANDSCAPE);
  });

  it('over real sockets: the burst read in the wrong order ends on the landscape report', async () => {
    const beacon = new Beacon();
    await beacon.start(0);
    try {
      const { port } = (beacon.server as unknown as { address(): { port: number } }).address();
      const post = (n: number, state: object) => fetch(`http://127.0.0.1:${port}/state`, { method: 'POST', body: JSON.stringify({ channel: CH, run: 'app-1', n, state }) }).then((r) => r.status);
      expect([await post(1, { ...PORTRAIT, rect: undefined }), await post(3, LANDSCAPE), await post(2, PORTRAIT)]).toEqual([204, 204, 204]);
      expect(beacon.get(CH)).toEqual(LANDSCAPE);
    } finally {
      beacon.stop();
    }
  });
});

describe('the evidence names the source and the age', () => {
  it('describe(): the report, its age, its window and position, and the late reports dropped', () => {
    const beacon = new Beacon();
    expect(beacon.describe(CH)).toBe('state-board-2p: no report since it was last forgotten; 0 late report(s) dropped');
    send(beacon, 12, LANDSCAPE);
    send(beacon, 11, PORTRAIT);
    const text = beacon.describe(CH).replace(/\d+ ms old/, 'N ms old');
    expect(text).toBe(`state-board-2p report #1 (the app's #12), N ms old, window 640x360 dp, fen "${CRC}"; 1 late report(s) dropped`);
  });
});

describe('the app numbers its reports', () => {
  beforeEach(() => resetE2eBeacon());
  it('one run id and a counter that only grows, over all channels; an unchanged state is still sent once', () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const report = (channel: string, state: Record<string, unknown>) => e2eReport(channel, state, fetchImpl as unknown as typeof fetch, 'http://10.0.2.2:8765');
    report(CH, PORTRAIT);
    report(CH, PORTRAIT);
    report('perf', { ticks: 1 });
    report(CH, LANDSCAPE);
    const sent = (fetchImpl.mock.calls as unknown as [string, RequestInit][]).map(([, init]) => JSON.parse(String(init.body)));
    expect(sent.map((s) => [s.channel, s.state])).toEqual([[CH, PORTRAIT], ['perf', { ticks: 1 }], [CH, LANDSCAPE]]);
    expect(sent[1].n - sent[0].n).toBe(1);
    expect(sent[2].n - sent[1].n).toBe(1);
    expect(new Set(sent.map((s) => s.run)).size).toBe(1);
    expect(sent[0].run).toMatch(/^[0-9a-z]+-[0-9a-z]+$/);
  });
});

describe('the board must be the one of THIS game', () => {
  const A3 = 'bcnrkanbqr/pppppppppp/10/10/10/P9/1PPPPPPPPP/BCNRKANBQR b JDjd - 0 1';
  const server = { startFen: CRC, moves: [{ ply: 1, san: 'a3', fen: A3, at: 1 }] };
  it('the server`s start, or its position at a later ply', () => {
    expect(gameBoardVerdict(PORTRAIT, server)).toEqual({ ok: true, why: "the server's position at ply 0" });
    expect(gameBoardVerdict({ fen: A3 }, server)).toEqual({ ok: true, why: "the server's position at ply 1" });
  });
  it('not the previous game`s board, another position, no board, or a game the server has not named', () => {
    expect(gameBoardVerdict({ fen: CLASSIC }, server).ok).toBe(false);
    expect(gameBoardVerdict({ fen: CLASSIC }, server).why).toContain(`the board draws "${CLASSIC}"`);
    expect(gameBoardVerdict({ fen: A3 }, { startFen: CRC, moves: [] })).toMatchObject({ ok: false, why: expect.stringContaining('at ply 1 is not known') });
    expect(gameBoardVerdict(null, server)).toEqual({ ok: false, why: 'the board has reported no position since this game was opened' });
    expect(gameBoardVerdict(PORTRAIT, null)).toEqual({ ok: false, why: 'the server has named no start position yet' });
  });
});

describe('the wiring of the scenarios (source scan)', () => {
  const source = readFileSync(join(__dirname, '../../../scripts/android/e2e.mjs'), 'utf8');
  const crc = source.slice(source.indexOf("const crcName = 'online: Capablanca Random"));
  it('the CRC game: the same start on the three clients, then this board in landscape, and only then the game is left', () => {
    const order = ["checkSamePlies(dev, crcName, issues, 'at the start', 0)", "checkLandscapeGame(dev, crcName, issues, 'with the CRC game open')", "leaveCapablancaGame(dev, issues, 'CRC')"].map((t) => crc.indexOf(t));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it('both conditions fail the scenario, and every wait prints where its value came from', () => {
    const check = source.slice(source.indexOf('async function checkLandscapeGame'), source.indexOf('async function startCapablancaChallenge'));
    expect(check).toContain('if (!seen.verdict.ok) issues.push(');
    expect(check).toContain('if (!seen.board.ok) issues.push(');
    const wait = source.slice(source.indexOf('async function waitForRotation'), source.indexOf('async function waitLandscapeBoard'));
    expect(wait).toContain('if ((verdict.ok && board.ok) || Date.now() - t0 > boundMs)');
    expect(wait).toContain('dev.beacon.describe(channel)');
    expect(source.match(/await checkLandscapeGame\(dev, /g)?.length).toBe(3);
  });
});
