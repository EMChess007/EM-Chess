import { act, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Seat } from '../../logic/fourPlayer';
import { CJ_ROOM, ChaturajiSim, cjSeats } from '../../logic/__tests__/chaturajiKit';

/**
 * THE 4-SEAT CLOCKS CHANGE THEIR TEXT ON ONE SHARED TICK A SECOND (command #71d, the 4-seat side of the Bughouse fix). The online 4-seat screen redrew from a local `now` ticked every 250 ms
 * (#71c measured 4-5 renders a second). Only the seat to move has a running clock, but a disconnected human's grace countdown ("offline · 32s") counts down on a phase of its own (the
 * instant the seat list arrived), so the clock and the countdown changed their texts at two different moments a second. This test renders the real online screen with the REAL hook (the
 * socket is a fake) and counts the BATCHES of text changes per 50 ms step, as in bughouseClockTick.dom.test.tsx.
 * MEASURED (command #71d, this test, 10 s): before the fix, the running clock alone = 10 batches; the clock + one grace countdown on another phase = 20 batches (every gap 500 ms) and
 * 40 commits of the screen (a new `now` every 250 ms); after it (`now` changes only when the whole second turns), 10 batches either way, every gap 1000 ms, and 10 commits.
 */
const harness = vi.hoisted(() => ({ handlers: new Map<string, ((...args: unknown[]) => void)[]>() }));
vi.mock('../../api/socket', () => ({
  connectSocket: () => ({
    connected: true,
    on: (event: string, handler: (...args: unknown[]) => void) => void harness.handlers.set(event, [...(harness.handlers.get(event) ?? []), handler]),
    off: () => {},
    emit: () => {},
    timeout: () => ({ emit: () => {} }),
    io: { on: () => {}, off: () => {} },
  }),
  disconnectSocket: vi.fn(),
}));
vi.mock('../../logic/moveSounds', () => ({ playMoveSound: vi.fn() }));
vi.mock('../../logic/haptics', () => ({ triggerMoveHaptics: vi.fn(), triggerGameEndHaptics: vi.fn() }));
vi.mock('../../logic/diagnosticLog', () => ({ logDiagnostic: vi.fn() }));
// the screen's own renders (command #73): the header is drawn again exactly when the screen is (the Profiler below also counts a re-render of one clock text inside it)
vi.mock('../../components/ScreenHeader', async (importOriginal) => (await import('../../test/renderCounter')).countModule('ScreenHeader', await importOriginal()));

import { renderCount, resetRenderCounts } from '../../test/renderCounter';
import FourPlayerOnlineGameScreen from '../FourPlayerOnlineGameScreen';

const RED = 0 as Seat;
const commits = { n: 0 };
const fire = (event: string, payload: unknown) => act(() => (harness.handlers.get(event) ?? []).forEach((h) => h(payload)));

/** Lets `seconds` pass in 50 ms steps; returns the instants (ms from the start) of the steps in which any text in the document changed. */
function batches(seconds: number): number[] {
  const at: number[] = [];
  const observer = new MutationObserver(() => {});
  observer.observe(document.body, { subtree: true, characterData: true, childList: true });
  for (let step = 1; step <= seconds * 20; step++) {
    act(() => void vi.advanceTimersByTime(50));
    const records = observer.takeRecords();
    if (records.some((r) => r.type === 'characterData' || (r.type === 'childList' && [...r.addedNodes].some((n) => n.nodeType === Node.TEXT_NODE)))) at.push(step * 50);
  }
  observer.disconnect();
  return at;
}
const gaps = (at: number[]) => at.slice(1).map((t, i) => t - at[i]);

beforeEach(() => {
  // the match arrives 370 ms into a second: the clock's own whole seconds fall at .370
  vi.useFakeTimers({ now: 1_700_000_000_370 });
  harness.handlers.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const mount = () => {
  const sim = new ChaturajiSim();
  render(
    <Profiler id="screen" onRender={() => void commits.n++}>
      <FourPlayerOnlineGameScreen authToken="t" match={sim.match(RED)} resume={false} onExit={() => {}} onPlayAgain={() => {}} />
    </Profiler>
  );
  return sim;
};

describe('the online 4-seat clocks show tenths under 10 s (command #73)', () => {
  it('a seat with 12 s left: whole seconds on the shared tick down to 10 s, then tenths every 250 ms - and the screen still commits only once a second', () => {
    const sim = new ChaturajiSim();
    // Red (to move) has 12 s, the others 5:00; the match arrives 370 ms into a second, the hook reads the time every 250 ms
    render(
      <Profiler id="screen" onRender={() => void commits.n++}>
        <FourPlayerOnlineGameScreen authToken="t" match={{ ...sim.match(RED), clocksMs: [12_000, 300_000, 300_000, 300_000] }} resume={false} onExit={() => {}} onPlayAgain={() => {}} />
      </Profiler>
    );
    const red = () => screen.getByTestId('seat-0').textContent ?? '';
    expect(red()).toContain('0:12');
    act(() => void vi.advanceTimersByTime(1000));
    expect(red()).toMatch(/0:1[01]$|0:1[01]Ana/); // still whole seconds above 10 s
    expect(red()).not.toMatch(/0:\d\d\.\d/);
    resetRenderCounts();
    const seen: string[] = [];
    for (let step = 0; step < 4 * 4; step++) {
      act(() => void vi.advanceTimersByTime(250));
      seen.push(red());
    }
    // 4 s later (5 s since the match): 7.0 s left, drawn at the exact instant with its tenth; the other seats are untouched
    expect(red()).toContain('0:07.0');
    expect(screen.getByTestId('seat-1').textContent).toContain('5:00');
    // tenths came through at every 250 ms reading below 10 s: seven different texts with a tenth in these 4 s, not one a second
    const tenths = new Set(seen.filter((t) => /0:\d\d\.\d/.test(t)));
    expect(tenths.size).toBeGreaterThanOrEqual(6);
    // the SCREEN is rendered only on the shared whole second (the grace and label reads): at most 4 times in 4 s, never once per tenth (16 readings)
    expect(renderCount('ScreenHeader')).toBeLessThanOrEqual(4);
  });
});

describe('the online 4-seat clocks change their text on ONE shared tick a second', () => {
  it('the running clock and a grace countdown on another phase: one batch a second, ~1 s apart', () => {
    mount();
    act(() => void vi.advanceTimersByTime(500));
    // Blue goes offline 700 ms into a second (the clock's seconds fall at .370, the 250 ms ticks at .370 / .620 / .870 / .120): its 45 s grace counts down on its own phase, seen at .870
    act(() => void vi.advanceTimersByTime(830));
    fire('four_seat_update', { roomId: CJ_ROOM, seats: cjSeats({ 1: { connected: false, graceMsLeft: 45000 } }) });
    const before = screen.getByTestId('seat-1').textContent;
    const clockBefore = screen.getByTestId('seat-0').textContent;
    act(() => void vi.advanceTimersByTime(2000));
    commits.n = 0;
    const at = batches(10);
    console.info(`[measured 4-seat clock + grace] batches=${at.length} gaps=${JSON.stringify(gaps(at))} commits=${commits.n}`);
    // the screen re-renders once per shared tick, not on every 250 ms read of the local time
    expect(commits.n).toBeLessThanOrEqual(10);
    // both moved: the seat to move's clock and the offline seat's countdown
    expect(screen.getByTestId('seat-0').textContent).not.toBe(clockBefore);
    expect(screen.getByTestId('seat-1').textContent).not.toBe(before);
    expect(screen.getByTestId('seat-1').textContent).toMatch(/offline · \d+s/);
    expect(at.length).toBeGreaterThanOrEqual(9);
    expect(at.length).toBeLessThanOrEqual(10);
    for (const gap of gaps(at)) expect(gap).toBeGreaterThanOrEqual(950);
  });

  it('the running clock alone: one batch a second, and it never shows less than the true time', () => {
    mount();
    // 5:00 at receipt (local .370; the hook reads the time at .370 / .620 / .870 / .120). The whole second 2.63 s after receipt is seen at the next reading (.120): drawn at that second,
    // the clock had 4:57.37, shown as the app-wide clock shows it (command #73: whole seconds floored, no longer rounded up): 4:57
    act(() => void vi.advanceTimersByTime(2750));
    expect(screen.getByTestId('seat-0').textContent).toContain('4:57');
    // 999 ms later the true time is 4:56.25 (would show 4:56) but the next whole second has not been read yet: still 4:57, never below the true time
    act(() => void vi.advanceTimersByTime(999));
    expect(screen.getByTestId('seat-0').textContent).toContain('4:57');
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.getByTestId('seat-0').textContent).toContain('4:56');
    const at = batches(10);
    expect(at.length).toBeGreaterThanOrEqual(9);
    expect(at.length).toBeLessThanOrEqual(10);
    for (const gap of gaps(at)) expect(gap).toBeGreaterThanOrEqual(950);
  });
});
