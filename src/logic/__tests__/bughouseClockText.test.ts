import { describe, expect, it } from 'vitest';
import { BUGHOUSE_DISPLAY_TICK_MS, bughouseClockText } from '../bughouseView';

/**
 * The shared display tick of the Bughouse clocks (command #71d): above 10 s a running clock is drawn at the last whole second of the clock instant (the same instant for every clock), so all
 * the running clocks change their text together; the shown time is never below the true one and at most 1 s above it. Literals on purpose (mutation-targeted constants).
 */
const running = (remainingMs: number, runningSince: number) => ({ remainingMs, runningSince, startSeq: 0 });

describe('bughouseClockText', () => {
  it('the tick is one second', () => {
    expect(BUGHOUSE_DISPLAY_TICK_MS).toBe(1000);
  });

  it('a stopped clock shows its remaining time, whatever the instant', () => {
    expect(bughouseClockText({ remainingMs: 61500, runningSince: null, startSeq: 0 }, 123456)).toBe('1:01');
    expect(bughouseClockText({ remainingMs: 7350, runningSince: null, startSeq: 0 }, 999)).toBe('0:07.3');
  });

  it('above 10 s a running clock is drawn at the last whole second of the instant', () => {
    // started at 370 with 59:55.000: at 6000 it has 3589370 (59:49); at 6999 truly 3588371 (59:48) but the tick is still 6000
    expect(bughouseClockText(running(3595000, 370), 6000)).toBe('59:49');
    expect(bughouseClockText(running(3595000, 370), 6999)).toBe('59:49');
    expect(bughouseClockText(running(3595000, 370), 7000)).toBe('59:48');
    // a clock started at a whole second changes exactly on the tick
    expect(bughouseClockText(running(3527000, 0), 5999)).toBe('58:42');
    expect(bughouseClockText(running(3527000, 0), 6000)).toBe('58:41');
  });

  it('two clocks on different phases change between the same two instants, and only there', () => {
    const a = running(3527000, 0);
    const b = running(3595000, 370);
    const changes: number[] = [];
    let prev = [bughouseClockText(a, 2000), bughouseClockText(b, 2000)].join();
    for (let t = 2050; t <= 5000; t += 50) {
      const now = [bughouseClockText(a, t), bughouseClockText(b, t)].join();
      if (now !== prev) changes.push(t);
      prev = now;
    }
    expect(changes).toEqual([3000, 4000, 5000]);
  });

  it('a clock that started after the last tick shows its full remaining time (never more)', () => {
    expect(bughouseClockText(running(179500, 6400), 6500)).toBe('2:59');
    expect(bughouseClockText(running(179500, 6400), 6999)).toBe('2:59');
    // the next tick charges it 600 ms: 178900 = 2:58
    expect(bughouseClockText(running(179500, 6400), 7000)).toBe('2:58');
  });

  it('under 10 s the tenths are drawn at the exact instant, between the ticks too', () => {
    expect(bughouseClockText(running(12000, 0), 2050)).toBe('0:09.9');
    expect(bughouseClockText(running(12000, 0), 2550)).toBe('0:09.4');
    // at exactly 10 s left the whole-second form still shows (the tenths begin under 10 s)
    expect(bughouseClockText(running(12000, 0), 2000)).toBe('0:10');
    // 10.4 s truly left, the last tick had 11 s: the whole-second form at the tick
    expect(bughouseClockText(running(12000, 0), 1600)).toBe('0:11');
    expect(bughouseClockText(running(12000, 0), 13000)).toBe('0:00.0');
  });
});
