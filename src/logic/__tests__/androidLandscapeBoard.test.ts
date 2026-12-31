import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { LANDSCAPE_QUIET_MS, landscapeBoardVerdict, touchEvidence, widerThanTall } from '../../../scripts/android/lib/landscapeBoard.mjs';

/**
 * Command #83b: when the Android e2e may touch a Capablanca board that the game screen has just turned to landscape (scripts/android/lib/landscapeBoard.mjs).
 * The failed run (job "emulator (large-touch)", capablancaBot2p): the window turned landscape at 10:55:25.892 and the touches on e2 selected nothing. The states below use the
 * numbers of that emulator: a 411 x 914 dp window at density 2.625 (1079 x 2399 px); the landscape board ended 1182 x 945 px; a portrait 10 x 8 board is about 1079 x 863 px.
 */

const RATIO = 2.625;
const PORTRAIT_RECT = { x: 0, y: 640, w: 1079, h: 863, ratio: RATIO };
const LANDSCAPE_RECT = { x: 608, y: 67, w: 1182, h: 945, ratio: RATIO };
const PORTRAIT_WIN = { w: 411, h: 914 };
const LANDSCAPE_WIN = { w: 914, h: 411 };

describe('landscapeBoardVerdict', () => {
  it('the old wait ("w > h") cannot tell the portrait 10 x 8 board from the landscape one: both pass', () => {
    expect(widerThanTall({ rect: PORTRAIT_RECT, win: PORTRAIT_WIN })).toBe(true);
    expect(widerThanTall({ rect: LANDSCAPE_RECT, win: LANDSCAPE_WIN })).toBe(true);
  });

  it('refuses a board in a portrait window however old the report', () => {
    const v = landscapeBoardVerdict({ rect: PORTRAIT_RECT, win: PORTRAIT_WIN }, 60_000);
    expect(v.ok).toBe(false);
    expect(v.why).toContain('411x914 dp: not landscape yet');
  });

  it('refuses the portrait rectangle carried into the first landscape report until two re-measures have left it unchanged', () => {
    // the window turned, the rectangle in that report may still be the portrait layout's: a fresh report is never trusted
    expect(landscapeBoardVerdict({ rect: PORTRAIT_RECT, win: LANDSCAPE_WIN }, 0).ok).toBe(false);
    expect(landscapeBoardVerdict({ rect: LANDSCAPE_RECT, win: LANDSCAPE_WIN }, 600).ok).toBe(false);
    expect(landscapeBoardVerdict({ rect: LANDSCAPE_RECT, win: LANDSCAPE_WIN }, 3499).ok).toBe(false);
    const v = landscapeBoardVerdict({ rect: LANDSCAPE_RECT, win: LANDSCAPE_WIN }, 3500);
    expect(v.ok).toBe(true);
    expect(v.why).toBe('landscape window 914x411 dp, rectangle 1182x945 px unchanged for 3500 ms');
  });

  it('the quiet time is two of the probe\'s 1.5 s re-measures and a margin (a literal, and the probe still re-measures every 1500 ms)', () => {
    expect(LANDSCAPE_QUIET_MS).toBe(3500);
    expect(readFileSync('src/dev/E2eStateProbe.tsx', 'utf8')).toContain('setInterval(measure, 1500)');
  });

  it('refuses a rectangle larger than the landscape window (measured in another layout), with a 4 px tolerance', () => {
    const tall = { ...LANDSCAPE_RECT, h: 1084 }; // 411 dp x 2.625 = 1078.875 px; 1084 > 1078.875 + 4
    const v = landscapeBoardVerdict({ rect: tall, win: LANDSCAPE_WIN }, 10_000);
    expect(v.ok).toBe(false);
    expect(v.why).toContain('larger than the landscape window 2399x1079 px');
    expect(landscapeBoardVerdict({ rect: { ...LANDSCAPE_RECT, h: 1082 }, win: LANDSCAPE_WIN }, 10_000).ok).toBe(true);
  });

  it('refuses no rectangle, a tiny one, or no window', () => {
    expect(landscapeBoardVerdict(null, 10_000).ok).toBe(false);
    expect(landscapeBoardVerdict({ win: LANDSCAPE_WIN }, 10_000).why).toBe('the board has reported no rectangle yet');
    expect(landscapeBoardVerdict({ rect: { ...LANDSCAPE_RECT, w: 50 }, win: LANDSCAPE_WIN }, 10_000).ok).toBe(false);
    expect(landscapeBoardVerdict({ rect: LANDSCAPE_RECT }, 10_000).why).toBe("the app's window is unknown dp: not landscape yet");
  });
});

describe('touchEvidence', () => {
  it('names the point, the rectangle, the window, the turn, disabled, the selection and the report age', () => {
    const line = touchEvidence('e2', 'tap', { cx: 1081, cy: 870 }, { rect: LANDSCAPE_RECT, win: LANDSCAPE_WIN, orientation: 'w', turn: 'w', disabled: false, selected: null }, 4012.4);
    expect(line).toBe('touch e2 by tap at 1081,870: board 1182x945 at 608,67 px, window 914x411 dp, orientation w, turn w, disabled false, selected null, report 4012 ms old');
    expect(touchEvidence('e4', 'press', { cx: 1, cy: 2 }, null, null)).toBe('touch e4 by press at 1,2: board none, window unknown, orientation ?, turn ?, disabled ?, selected null, report never');
  });
});

describe('the scenarios use it (source scan)', () => {
  const e2e = readFileSync('scripts/android/e2e.mjs', 'utf8');
  it('no Capablanca scenario waits for the landscape board with "w > h" any more', () => {
    expect(e2e).not.toContain('s.rect && s.rect.w > s.rect.h');
  });
  it('capablancaBot2p and the online Capablanca scenario wait for the landscape board and touch through the shared helper', () => {
    // (the others are sixPlayerOnline, multiPlayerLandscape and multiPlayerBots, 5 and 6 Player Chess: commands #97, #94, #96)
    expect(e2e.match(/await waitLandscapeBoard\(dev, /g)?.length).toBe(5);
    expect(e2e).toContain("touchCapablancaSquare(dev, 'state-board-2p', square, 'w', state, until)");
    expect(e2e).toContain('touchCapablancaSquare(dev, CH, square, me, landscape, until)');
  });
  it('the touch helper reads the latest report before EACH attempt', () => {
    const helper = e2e.slice(e2e.indexOf('async function touchCapablancaSquare'), e2e.indexOf('const rawLines'));
    expect(helper.indexOf("for (const method of ['tap', 'press'])")).toBeLessThan(helper.indexOf('dev.beacon.get(channel) ?? fallbackState'));
  });
  it('the board probe reports `disabled` (the evidence line prints it)', () => {
    expect(readFileSync('src/components/ChessBoard.tsx', 'utf8')).toContain('disabled: disabled === true }}');
  });
});
