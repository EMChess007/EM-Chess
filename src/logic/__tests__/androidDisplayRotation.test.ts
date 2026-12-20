import { describe, expect, it } from 'vitest';
import { judgeRotation, parseInputRotation, parseWindowRotation, rotationEvidence } from '../../../scripts/android/lib/displayRotation.mjs';

/**
 * Command #78b: the Capablanca landscape scenario's reading of Android's rotation (scripts/android/lib/displayRotation.mjs).
 * The samples below are written in the line formats of AOSP's dumps (DisplayRotation / DisplayContent in `dumpsys window displays`, DisplayViewport::toString in
 * `dumpsys input`). They are NOT captured from the CI emulator (no emulator in a cloud session, and the run's artifacts are not reachable from it): the scenario now
 * prints the raw lines it judged on a failure, so the next run on the emulator shows the real text.
 */

// `dumpsys input | grep -E "Viewport|SurfaceOrientation"` on an emulator with several touch devices, the game in landscape: the FIRST viewport is a touch device
// with no display (a default viewport, orientation 0 whatever the screen does), display 0's own viewport says 1.
const INPUT_LANDSCAPE = [
  '      Viewport INTERNAL: displayId=-1, uniqueId=, port=<none>, orientation=0, logicalFrame=[0, 0, 0, 0], physicalFrame=[0, 0, 0, 0], deviceSize=[0, 0], isActive=[0]',
  '      Viewport INTERNAL: displayId=0, uniqueId=local:4619827259835644672, port=4619827259835644672, orientation=1, logicalFrame=[0, 0, 2400, 1080], physicalFrame=[0, 0, 2400, 1080], deviceSize=[1080, 2400], isActive=[1]',
].join('\n');

// `dumpsys window displays | grep -E <WINDOW_LINES_PATTERN>`, display 0 turned by the app's landscape request, then a second display that is not turned
const WINDOW_LANDSCAPE = [
  '  init=1080x2400 420dpi cur=2400x1080 app=2400x1080 rng=1080x1017-2400x2337',
  '    mCurrentAppOrientation=SCREEN_ORIENTATION_SENSOR_LANDSCAPE',
  '    mRotation=1 mDeferredRotationPauseCount=0',
  '  init=1920x1080 160dpi cur=1920x1080 app=1920x1080 rng=1080x1017-1920x1857',
  '    mRotation=0 mDeferredRotationPauseCount=0',
].join('\n');

const WINDOW_PORTRAIT = [
  '  init=1080x2400 420dpi cur=1080x2400 app=1080x2274 rng=1080x1017-2400x2337',
  '    mCurrentAppOrientation=SCREEN_ORIENTATION_PORTRAIT',
  '    mRotation=0 mDeferredRotationPauseCount=0',
].join('\n');

describe('the rotation of display 0 from dumpsys input', () => {
  it('reads display 0 viewport, not the first "orientation=" (PR #63: a touch device with no display printed orientation=0 first)', () => {
    // what the command #78 scenario read: the first match of grep -m1 "orientation="
    const old = /SurfaceOrientation:\s*(\d)|orientation=(\d)/.exec(INPUT_LANDSCAPE);
    expect(Number(old?.[2])).toBe(0);
    expect(parseInputRotation(INPUT_LANDSCAPE)).toBe(1);
  });

  it('of two viewports of display 0, the active one', () => {
    const text = [
      'Viewport INTERNAL: displayId=0, uniqueId=a, port=1, orientation=0, logicalFrame=[0, 0, 1080, 2400], isActive=[0]',
      'Viewport INTERNAL: displayId=0, uniqueId=b, port=2, orientation=3, logicalFrame=[0, 0, 2400, 1080], isActive=[1]',
    ].join('\n');
    expect(parseInputRotation(text)).toBe(3);
  });

  it('SurfaceOrientation (older Android) only when no viewport names display 0; nothing -> null; displayId=10 is not display 0', () => {
    expect(parseInputRotation('    SurfaceOrientation: 3')).toBe(3);
    expect(parseInputRotation('Viewport INTERNAL: displayId=10, orientation=1, isActive=[1]')).toBe(null);
    expect(parseInputRotation('')).toBe(null);
    expect(parseInputRotation(undefined)).toBe(null);
  });
});

describe('the rotation from the window manager', () => {
  it('display 0 (dumped first): mRotation, the request it honours, natural vs current size', () => {
    expect(parseWindowRotation(WINDOW_LANDSCAPE)).toEqual({
      rotation: 1,
      appOrientation: 'SCREEN_ORIENTATION_SENSOR_LANDSCAPE',
      init: { w: 1080, h: 2400 },
      cur: { w: 2400, h: 1080 },
      turned: true,
    });
    expect(parseWindowRotation(WINDOW_PORTRAIT)).toEqual({
      rotation: 0,
      appOrientation: 'SCREEN_ORIENTATION_PORTRAIT',
      init: { w: 1080, h: 2400 },
      cur: { w: 1080, h: 2400 },
      turned: false,
    });
  });

  it('mCurrentRotation=ROTATION_270 is 3; nothing at all -> every field null', () => {
    expect(parseWindowRotation('mCurrentRotation=ROTATION_270').rotation).toBe(3);
    expect(parseWindowRotation('')).toEqual({ rotation: null, appOrientation: null, init: null, cur: null, turned: null });
  });
});

describe('the verdict (the scenario must FAIL when the screen is really portrait)', () => {
  const landscapeWm = parseWindowRotation(WINDOW_LANDSCAPE);
  const portraitWm = parseWindowRotation(WINDOW_PORTRAIT);

  it('landscape: the window manager turned AND the app window wider than tall', () => {
    expect(judgeRotation('landscape', landscapeWm, 1, { w: 915, h: 412 })).toEqual({
      ok: true,
      why: 'landscape (window manager mRotation=1; app window 915x412 dp)',
    });
  });

  it('a really portrait screen fails, whatever dumpsys input says', () => {
    expect(judgeRotation('landscape', portraitWm, 1, { w: 412, h: 915 })).toEqual({ ok: false, why: 'the display is portrait (window manager mRotation=0)' });
    expect(judgeRotation('landscape', portraitWm, null, null).ok).toBe(false);
  });

  it('the display turned but the app still laid out in a portrait window fails', () => {
    expect(judgeRotation('landscape', landscapeWm, 1, { w: 412, h: 915 })).toEqual({
      ok: false,
      why: "the display is landscape (window manager mRotation=1) but the app's own window is 412x915 dp",
    });
  });

  it('without mRotation the turned size decides; without the window manager, display 0 input viewport; with nothing, a failure', () => {
    const sizeOnly = parseWindowRotation('  init=1080x2400 420dpi cur=2400x1080 app=2400x1080');
    expect(judgeRotation('landscape', sizeOnly, null, { w: 915, h: 412 }).ok).toBe(true);
    const none = parseWindowRotation('');
    expect(judgeRotation('landscape', none, 3, { w: 915, h: 412 })).toEqual({
      ok: true,
      why: 'landscape (input viewport of display 0 orientation=3; app window 915x412 dp)',
    });
    expect(judgeRotation('landscape', none, null, { w: 915, h: 412 })).toEqual({ ok: false, why: 'no source gave the display rotation' });
  });

  it('portrait on Home: rotation 0 passes, a display left turned fails', () => {
    expect(judgeRotation('portrait', portraitWm, 0, null).ok).toBe(true);
    expect(judgeRotation('portrait', landscapeWm, 0, null)).toEqual({ ok: false, why: 'the display is landscape (window manager mRotation=1)' });
  });

  it('the evidence line names every source', () => {
    expect(rotationEvidence(landscapeWm, 0, { w: 915, h: 412 })).toBe(
      'wm mRotation=1, app request SCREEN_ORIENTATION_SENSOR_LANDSCAPE, display init 1080x2400 cur 2400x1080, input display-0 orientation 0, app window 915x412 dp',
    );
    expect(rotationEvidence(parseWindowRotation(''), null, null)).toBe('wm mRotation=?, app request ?, display init ? cur ?, input display-0 orientation ?, app window ?');
  });
});
