import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClockStore } from '../clockStore';
import { runClockTicker } from '../clockTicker';
import { CLOCK_TENTHS_TICK_LOCAL_MS, CLOCK_TENTHS_TICK_ONLINE_MS, formatClock, formatClockSeconds, playerClockText, shownClockMs } from '../time';

/**
 * THE ONE CLOCK FORMATTER (command #73): every clock in the app - Local, Bot, Engine vs Engine, Online, Spectator, the 4-seat games and Bughouse - shows time through `formatClock`
 * (whole seconds from 10 s up, tenths under it). Literals on purpose: a constant read from the module under test could never fail a mutant of it.
 */
describe('formatClock', () => {
  it('whole seconds from 10 s up, as always', () => {
    expect(formatClock(300_000)).toBe('5:00');
    expect(formatClock(180_000)).toBe('3:00');
    expect(formatClock(61_000)).toBe('1:01');
    expect(formatClock(59_999)).toBe('0:59'); // floored, never rounded up
    expect(formatClock(10_000)).toBe('0:10'); // exactly 10 s is still whole seconds
    expect(formatClock(10_999)).toBe('0:10');
    expect(formatClock(3_725_000)).toBe('1:02:05');
    expect(formatClock(3_600_000)).toBe('1:00:00');
  });

  it('tenths under 10 s, cut (not rounded), and 0:00.0 at the end', () => {
    expect(formatClock(9_999)).toBe('0:09.9');
    expect(formatClock(9_000)).toBe('0:09.0');
    expect(formatClock(7_400)).toBe('0:07.4');
    expect(formatClock(1_050)).toBe('0:01.0');
    expect(formatClock(99)).toBe('0:00.0');
    expect(formatClock(100)).toBe('0:00.1');
    expect(formatClock(0)).toBe('0:00.0');
    expect(formatClock(-5)).toBe('0:00.0');
  });

  it('a Daily clock reads in days and hours', () => {
    expect(formatClock(86_400_000)).toBe('1d 0h');
    expect(formatClock(90_000_000)).toBe('1d 1h');
  });

  it('a clock kept in float seconds does not lose a tenth to float noise', () => {
    expect(formatClockSeconds(9.9)).toBe('0:09.9');
    expect(formatClockSeconds(5)).toBe('0:05.0');
    expect(formatClockSeconds(2 - 10 * 0.2)).toBe('0:00.0'); // 2.2e-16
    expect(formatClockSeconds(0.1 + 0.2 - 0.3)).toBe('0:00.0'); // 5.5e-17
    expect(formatClockSeconds(0.3 - 0.1 - 0.1)).toBe('0:00.1'); // 0.0999999...: one tenth
    expect(formatClockSeconds(59.2)).toBe('0:59');
    expect(formatClockSeconds(300)).toBe('5:00');
  });

  it('the spectator line uses it too, and a game with no time limit shows the name alone', () => {
    expect(playerClockText('You', 7_400, 60)).toBe('You: 0:07.4');
    expect(playerClockText('You', 300_000, 300)).toBe('You: 5:00');
    expect(playerClockText('You', 7_400, 0)).toBe('You');
  });
});

describe('shownClockMs (the shared tick above 10 s, the exact instant under it)', () => {
  // a clock of 30 s that started running at t = 1_000_370 and is read at t
  const remaining = (instant: number) => 30_000 - (instant - 1_000_370);
  it('above 10 s a running clock is drawn at the last whole second of the clock instant, never below the true time', () => {
    expect(shownClockMs(remaining, 1_000_370, 1_002_120)).toBe(remaining(1_002_000)); // 2.13 s later: drawn at the second 1_002_000
    expect(shownClockMs(remaining, 1_000_370, 1_000_900)).toBe(30_000); // the clock started after the last tick (1_000_000): it shows its full time
    expect(shownClockMs(remaining, 1_000_370, 1_002_120)).toBeGreaterThanOrEqual(remaining(1_002_120));
  });
  it('under 10 s, and for a clock that is not running, the exact instant', () => {
    expect(shownClockMs(remaining, 1_000_370, 1_021_000)).toBe(remaining(1_021_000)); // 9.37 s left
    expect(shownClockMs(remaining, null, 1_002_120)).toBe(remaining(1_002_120));
  });
});

describe('runClockTicker (2-player clocks: once a second from 10 s up, tenths under it)', () => {
  beforeEach(() => vi.useFakeTimers({ now: 5_000_000 }));
  afterEach(() => vi.useRealTimers());

  it('rates: 200 ms on a local screen, 250 ms on an online one (the Bughouse pair)', () => {
    expect(CLOCK_TENTHS_TICK_LOCAL_MS).toBe(200);
    expect(CLOCK_TENTHS_TICK_ONLINE_MS).toBe(250);
  });

  it('a 13 s clock goes 13, 12, 11, 10 on whole seconds, then every 200 ms in tenths, and reaches exactly 0', () => {
    const store = createClockStore(13, 13);
    const changes: number[] = [];
    store.subscribe(() => changes.push(store.getSeconds('w')));
    const stop = runClockTicker(store, 'w', 200);
    vi.advanceTimersByTime(3000);
    expect(changes).toEqual([12, 11, 10]);
    vi.advanceTimersByTime(200);
    expect(store.getSeconds('w')).toBe(9.8);
    vi.advanceTimersByTime(1800);
    expect(store.getSeconds('w')).toBe(8);
    vi.advanceTimersByTime(8000);
    expect(store.getSeconds('w')).toBe(0);
    stop();
    vi.advanceTimersByTime(5000);
    expect(store.getSeconds('b')).toBe(13); // the other side never moved
  });

  it('a clock at 10.4 s ticks to exactly 10.0 and only then goes into tenths', () => {
    const store = createClockStore(10.4, 10.4);
    runClockTicker(store, 'w', 250);
    vi.advanceTimersByTime(400);
    expect(store.getSeconds('w')).toBe(10);
    vi.advanceTimersByTime(250);
    expect(store.getSeconds('w')).toBe(9.75);
  });

  it('under 10 s a late timer takes the real time that passed (at most a second), not a flat tenth', () => {
    const store = createClockStore(5, 5);
    runClockTicker(store, 'w', 200);
    vi.setSystemTime(5_000_000 + 600); // the JS thread was busy for 600 ms before the 200 ms timer ran: 800 ms have passed since the clock started
    vi.advanceTimersByTime(200);
    expect(store.getSeconds('w')).toBe(4.2);
  });

  it('a value the server writes between two ticks is followed (the next delay is read from the store), and a stopped ticker is silent', () => {
    const store = createClockStore(300, 300);
    const stop = runClockTicker(store, 'w', 250);
    vi.advanceTimersByTime(1000);
    expect(store.getSeconds('w')).toBe(299);
    store.setSeconds('w', 5); // a resync: now under 10 s
    vi.advanceTimersByTime(1000); // the pending whole-second timer fires once, then tenths
    expect(store.getSeconds('w')).toBeLessThan(5);
    stop();
    const after = store.getSeconds('w');
    vi.advanceTimersByTime(3000);
    expect(store.getSeconds('w')).toBe(after);
  });

  it('a clock at 0 idles and a halted ticker takes nothing off', () => {
    const idle = createClockStore(0, 0);
    runClockTicker(idle, 'w', 200);
    vi.advanceTimersByTime(5000);
    expect(idle.getSeconds('w')).toBe(0);
    const store = createClockStore(8, 8);
    runClockTicker(store, 'w', 200, undefined, () => true);
    vi.advanceTimersByTime(3000);
    expect(store.getSeconds('w')).toBe(8);
  });
});

// --- THE SCAN: no clock display formats time another way ---------------------------------------------------------------------------------------
const SRC = join(__dirname, '../..');
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'generated' ? [] : sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');

describe('no clock display formats time another way (command #73)', () => {
  const files = sources(SRC);

  it('minutes:seconds are only ever built in time.ts, bar two things that are not game clocks', () => {
    // a game clock builds "m:ss" with a padded seconds field computed from % 60 / / 60
    const building = files.filter((file) => {
      const text = readFileSync(file, 'utf8');
      return /padStart\(2, '0'\)/.test(text) && /% 60|\/ 60\b/.test(text);
    });
    const rel = building.map((file) => relative(SRC, file).replace(/\\/g, '/')).sort();
    // time.ts is the formatter; bughouseFriendRoomUi.ts writes a friend CODE's expiry ("expires in 4:32"), not a game clock
    expect(rel).toEqual(['logic/bughouseFriendRoomUi.ts', 'logic/time.ts']);
  });

  it('formatTime (whole seconds, a countdown that is not a game clock) is used by Puzzle Rush alone', () => {
    const users = files.filter((file) => /\bformatTime\(/.test(readFileSync(file, 'utf8'))).map((file) => relative(SRC, file).replace(/\\/g, '/'));
    expect(users.sort()).toEqual(['logic/time.ts', 'screens/PuzzleRushScreen.tsx']);
  });

  it('every game clock goes through the shared formatter', () => {
    expect(read('components/ClockText.tsx')).toContain('formatClockSeconds(store.getSeconds(color))');
    expect(read('components/FourPlayerSeatStrip.tsx')).toContain('formatClockSeconds(seconds)');
    expect(read('components/FourPlayerSeatStrip.tsx')).toContain('formatClock(shownClockMs(');
    expect(read('components/MultiSeatSeatStrip.tsx')).toContain('formatClock(shownClockMs(');
    expect(read('logic/useMultiSeatClock.ts')).toContain('CLOCK_TENTHS_TICK_LOCAL_MS');
    expect(read('logic/bughouseView.ts')).toContain('formatClock(shownClockMs(');
    expect(read('logic/bughouseView.ts')).toContain('export const formatBughouseClock = formatClock;');
    expect(read('screens/SpectatorGameScreen.tsx')).toContain('playerClockText(');
    expect(read('logic/time.ts')).toContain('formatClock(ms)'); // playerClockText
    // the screens with a ticking store use the shared ticker, none keeps a setInterval of its own for a clock
    expect(read('logic/useChessClock.ts')).toContain('runClockTicker(store, turn, CLOCK_TENTHS_TICK_LOCAL_MS');
    expect(read('logic/useChessClock.ts')).not.toContain('setInterval');
    expect(read('screens/OnlineGameScreen.tsx')).toContain('runClockTicker(clockStore, turn, CLOCK_TENTHS_TICK_ONLINE_MS)');
  });

  it('the 4-seat model has no formatter of its own', () => {
    expect(read('logic/fourPlayer/presentation.ts')).not.toContain('formatSeatClock');
    expect(files.filter((file) => /formatSeatClock/.test(readFileSync(file, 'utf8')))).toEqual([]);
  });
});
