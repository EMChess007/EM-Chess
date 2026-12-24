import { act, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMatch, serializeMatch } from '../../logic/bughouse';
import type { BugMatchFoundPayload, BugSeats } from '../../logic/bughouse/wire';
import { FakeBugSocket } from '../../test/fakeBugSocket';
import { allRenderCounts, resetRenderCounts } from '../../test/renderCounter';
import BughouseOnlineGameScreen from '../BughouseOnlineGameScreen';

/**
 * THE CLOCK TEXTS CHANGE ONLY WHEN WHAT THEY SHOW CHANGES (command #71c). PR #56's Android run: on the online Bughouse game EVERY `uiautomator dump` failed with "could not get idle state", also with
 * every clock at minutes. This test renders the real online screen (fake socket, fake timers, both boards' clocks running as in the run's beacon: board A in the strip, board B in the
 * thumbnail) and counts, per second of game time:
 *   - React commits (a `Profiler` around the screen): every tick that re-renders anything commits once; a tick whose shown values did not change must commit NOTHING;
 *   - text changes: text nodes whose content changed in the rendered tree (a MutationObserver on the document) - what a native TextView would be told;
 *   - the renders of the screen and the boards (must stay 0, bughouseIdle.dom.test.tsx).
 * MEASURED (command #71c, this test): before the fix 4 commits a second at >= 10 s, each re-rendering the 4 clock texts (16 clock renders a second: every subscriber of the instant store,
 * stopped clocks included, re-rendered on every 250 ms tick); after it 1 commit a second. The TEXT changes were 2 a second both times (React writes an identical string to no node), so the
 * wasted renders cost JavaScript time only. What remains is by design: each running clock changes its text once a second (2 running clocks = 2 changes a second, at different phases in a real
 * game), so a screen with a running clock never stays still for the ~1 s that `uiautomator dump` waits for - the Android run reads that screen from the beacon instead (TODO.md, #71c).
 * Command #71d: above 10 s every clock is now drawn at ONE shared whole-second tick (bughouseClockText), so the texts change in one batch a second, ~1 s apart (bughouseClockTick.dom.test.tsx).
 */
const fake = vi.hoisted(() => ({ socket: null as unknown, disconnect: null as unknown }));
vi.mock('../../api/socket', () => ({ connectSocket: () => fake.socket, disconnectSocket: () => (fake.disconnect as () => void)() }));
vi.mock('../../logic/moveSounds', () => ({ playMoveSound: vi.fn() }));
vi.mock('../../logic/haptics', () => ({ triggerMoveHaptics: vi.fn(), triggerGameEndHaptics: vi.fn() }));
vi.mock('../../logic/diagnosticLog', () => ({ logDiagnostic: vi.fn() }));
vi.mock('../BughouseGameScreen', async (importOriginal) => (await import('../../test/renderCounter')).countModule('BughouseGameScreen', await importOriginal()));
vi.mock('../../components/BughouseBoard', async (importOriginal) => (await import('../../test/renderCounter')).countModule('BughouseBoard', await importOriginal()));

const TC = { initialMs: 300000, incrementMs: 0 };
const SEATS: BugSeats = [
  { seat: 0, kind: 'human', name: 'Ana', connected: true },
  { seat: 1, kind: 'bot', botReason: 'fill', name: 'Bot (Amateur)', connected: true },
  { seat: 2, kind: 'bot', botReason: 'fill', name: 'Bot (Beginner)', connected: true },
  { seat: 3, kind: 'human', name: 'Ben', connected: true },
];

/** A match whose clocks run on BOTH boards (the beacon of PR #56: "running on A+B"), with `msLeft` on the two running seats. */
function runningMatch(msLeft: number): BugMatchFoundPayload {
  // createMatch starts both WHITE clocks (one per board) at startMs
  const snapshot = JSON.parse(serializeMatch(createMatch({ timeControl: TC, roomNumber: 2, startMs: 0 }))) as { clocks: { remainingMs: number; runningSince: number | null }[] };
  const clocks = snapshot.clocks.map((c) => (c.runningSince !== null ? { ...c, remainingMs: msLeft } : c));
  return { roomId: 'room-1', seat: 0, playerToken: 'tok', seats: SEATS, timeControl: TC, timeControlLabel: '5 min', state: JSON.stringify({ ...snapshot, clocks }), serverNowMs: 0, seq: 0 };
}

const commits = { n: 0 };
const mount = (msLeft: number) =>
  render(
    <Profiler id="screen" onRender={() => void commits.n++}>
      <BughouseOnlineGameScreen authToken="t" match={runningMatch(msLeft)} resume={false} onExit={vi.fn()} onPlayAgain={vi.fn()} />
    </Profiler>
  );

/** Lets `seconds` of game time pass in 50 ms steps and counts what changed. */
function measure(seconds: number) {
  let textChanges = 0;
  const count = (records: MutationRecord[]) => {
    for (const r of records) if (r.type === 'characterData' || (r.type === 'childList' && [...r.addedNodes].some((n) => n.nodeType === Node.TEXT_NODE))) textChanges++;
  };
  const observer = new MutationObserver(count);
  observer.observe(document.body, { subtree: true, characterData: true, childList: true });
  resetRenderCounts();
  commits.n = 0;
  for (let i = 0; i < seconds * 20; i++) act(() => void vi.advanceTimersByTime(50));
  // (records are delivered in a microtask that fake timers never run: take them before disconnecting, which would drop them)
  count(observer.takeRecords());
  observer.disconnect();
  return { commitsPerSecond: commits.n / seconds, textChangesPerSecond: textChanges / seconds, screenRenders: allRenderCounts() };
}

let socket: FakeBugSocket;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  socket = new FakeBugSocket();
  fake.socket = socket;
  fake.disconnect = vi.fn();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the online Bughouse clocks while both boards run', () => {
  it('at >= 10 s: the clock texts re-render only when a shown value changes (once a second per running clock), nothing else re-renders', () => {
    mount(180000);
    act(() => void vi.advanceTimersByTime(2000));
    const before = screen.getByTestId('clock-A-white').textContent;
    const thumbBefore = screen.getByTestId('thumb-line-B-white').textContent;
    const m = measure(10);
    console.info(`[measured >= 10 s] ${JSON.stringify(m)}`);
    // both running clocks did move on the screen (a frozen clock would pass every bound below)
    expect(screen.getByTestId('clock-A-white').textContent).not.toBe(before);
    expect(screen.getByTestId('thumb-line-B-white').textContent).not.toBe(thumbBefore);
    expect(m.screenRenders).toEqual({});
    // 2 running clocks (A white in the strip, B white in the thumbnail), each changes its text once a second; both started at the same instant, so they change in the same tick - but the
    // bound allows them two separate commits. 4 a second (every tick) is the bug.
    expect(m.commitsPerSecond).toBeLessThanOrEqual(2);
    expect(m.textChangesPerSecond).toBeLessThanOrEqual(2);
  });

  it('a stopped clock keeps its text while the running ones move', () => {
    mount(180000);
    act(() => void vi.advanceTimersByTime(2000));
    measure(5);
    expect(screen.getByTestId('clock-A-black').textContent).toBe('5:00');
    expect(screen.getByTestId('clock-A-white').textContent).toBe('2:53');
  });

  // Command #90b: a phone that corrects its time by an hour moved every running clock by an hour ("0:00.0" forward, frozen at "3:00" back) until the next snapshot.
  it.each([
    ['forward', 3_600_000],
    ['back', -3_600_000],
  ])('the phone\'s time corrected by an hour (%s) does not touch the clocks, and the server is asked for the room once', (_way, jump) => {
    mount(180000);
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.getByTestId('clock-A-white').textContent).toBe('2:55');
    vi.setSystemTime(Date.now() + jump);
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.getByTestId('clock-A-white').textContent).toBe('2:50');
    expect(screen.getByTestId('thumb-line-B-white').textContent).toContain('2:50');
    expect(socket.pending('bug_rejoin')).toHaveLength(1);
  });

  it('under 10 s the tenths show: the running clocks redraw on each 250 ms tick, never more often', () => {
    mount(9000);
    act(() => void vi.advanceTimersByTime(500));
    const m = measure(3);
    console.info(`[measured < 10 s] ${JSON.stringify(m)}`);
    expect(m.screenRenders).toEqual({});
    expect(m.commitsPerSecond).toBeLessThanOrEqual(4);
    expect(screen.getByTestId('clock-A-white').textContent).toMatch(/^0:0\d\.\d$/);
  });
});
