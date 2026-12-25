import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLOCK_DRIFT_MS, createClockDriftWatch, steadyNow } from '../steadyClock';

/** Command #90b: the online Bughouse clocks run on a clock that a time correction of the phone does not move. */
afterEach(() => {
  vi.useRealTimers();
});

describe('steadyNow', () => {
  it('does not move when the wall clock is corrected, and moves with real time', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const before = steadyNow();
    vi.setSystemTime(1_000_000 + 3_600_000);
    expect(steadyNow() - before).toBe(0);
    vi.advanceTimersByTime(1500);
    expect(steadyNow() - before).toBe(1500);
  });
});

describe('createClockDriftWatch', () => {
  it('reports one jump once, forward or back, and nothing under 2 s', () => {
    expect(CLOCK_DRIFT_MS).toBe(2000);
    let wall = 5_000_000;
    let steady = 100;
    const drifted = createClockDriftWatch(() => wall, () => steady);
    const pass = (ms: number) => {
      wall += ms;
      steady += ms;
    };
    pass(250);
    expect(drifted()).toBe(0);
    wall += 1999;
    expect(drifted()).toBe(0);
    wall += 3_600_000 - 1999;
    expect(drifted()).toBe(3_600_000);
    pass(250);
    expect(drifted()).toBe(0);
    wall -= 2000;
    expect(drifted()).toBe(-2000);
    expect(drifted()).toBe(0);
  });
});

it('no wall clock is left in the online Bughouse clocks: the hook reads steadyNow only, the screen reads it for the online instant', () => {
  const code = (path: string) => readFileSync(join(__dirname, '..', '..', path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  expect(code('logic/useBughouseOnlineGame.ts')).not.toMatch(/Date\.now/);
  expect(code('screens/BughouseGameScreen.tsx')).not.toMatch(/serverNowAt\([^;]*Date\.now/);
});
