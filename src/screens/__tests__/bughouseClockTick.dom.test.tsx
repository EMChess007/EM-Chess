import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BughouseBoardBlock from '../../components/BughouseBoardBlock';
import { createNowStore, NowProvider } from '../../components/NowClock';
import { createMatch, serializeMatch, type BoardId, type BughouseMatch, type SeatClock } from '../../logic/bughouse';
import type { BugMatchFoundPayload, BugSeats } from '../../logic/bughouse/wire';
import { FakeBugSocket } from '../../test/fakeBugSocket';
import BughouseOnlineGameScreen from '../BughouseOnlineGameScreen';

/**
 * ONE SHARED DISPLAY TICK FOR EVERY BUGHOUSE CLOCK (command #71d). PR #56's Android run (head 6da4999): with a 60 min control the game went on, yet every `uiautomator dump` of the online
 * Bughouse game failed with "could not get idle state". #71c had cut the clock RENDERS to 1 commit a second, but each running clock still changed its TEXT on its own phase (the instant its
 * own remaining time crossed a whole second), so two running clocks gave two text changes a second, never ~1 s apart: the accessibility tree was never quiet for the ~1 s the dump waits for.
 *
 * This test renders the real online screen (fake socket, fake timers) with the running clocks on DIFFERENT phases (as in a real game, where each clock started at its own move) and counts the
 * BATCHES of text changes: a 50 ms step in which at least one text node of the document changed. Every running clock at >= 10 s must change in the SAME batch, at most one batch a second,
 * so the screen is quiet for ~1 s between two batches.
 * MEASURED (command #71d, this test, 10 s of game time, the 250 ms clock store): before the fix, 2 running clocks = 20 batches (2 a second, gaps 250 / 750 ms), 4 running clocks = 30
 * batches (gaps 250 / 250 / 500 ms); after it, 10 batches either way, every gap 1000 ms.
 * (Bughouse runs at most ONE clock per board, so 2 at a time; the 4-running case is built by hand to prove that the tick is shared, not that two clocks happen to agree.)
 */
const fake = vi.hoisted(() => ({ socket: null as unknown, disconnect: null as unknown }));
vi.mock('../../api/socket', () => ({ connectSocket: () => fake.socket, disconnectSocket: () => (fake.disconnect as () => void)() }));
vi.mock('../../logic/moveSounds', () => ({ playMoveSound: vi.fn() }));
vi.mock('../../logic/haptics', () => ({ triggerMoveHaptics: vi.fn(), triggerGameEndHaptics: vi.fn() }));
vi.mock('../../logic/diagnosticLog', () => ({ logDiagnostic: vi.fn() }));

const TC = { initialMs: 3600000, incrementMs: 0 };
const SEATS: BugSeats = [
  { seat: 0, kind: 'human', name: 'Ana', connected: true },
  { seat: 1, kind: 'bot', botReason: 'fill', name: 'Bot (Amateur)', connected: true },
  { seat: 2, kind: 'bot', botReason: 'fill', name: 'Bot (Beginner)', connected: true },
  { seat: 3, kind: 'human', name: 'Ben', connected: true },
];

/**
 * A match whose clocks run with the given remaining times (ms) and start instants (server ms), index = seat as the snapshot stores it; `null` start = a stopped clock. Different
 * fractions of a second = different phases.
 */
function matchWith(clocks: readonly { remainingMs: number; runningSince: number | null }[], serverNowMs: number): BugMatchFoundPayload {
  const snapshot = JSON.parse(serializeMatch(createMatch({ timeControl: TC, roomNumber: 2, startMs: 0 }))) as { clocks: { remainingMs: number; runningSince: number | null }[] };
  const merged = snapshot.clocks.map((c, i) => ({ ...c, remainingMs: clocks[i].remainingMs, runningSince: clocks[i].runningSince }));
  return { roomId: 'room-1', seat: 0, playerToken: 'tok', seats: SEATS, timeControl: TC, timeControlLabel: '60 min', state: JSON.stringify({ ...snapshot, nowMs: serverNowMs, clocks: merged }), serverNowMs, seq: 0 };
}

/** Both boards' blocks under ONE clock store ticked every 250 ms (as the online binding does), the match's 4 clocks as given (no snapshot check: the server never runs 4 at once). */
function renderBlocks(clocks: readonly SeatClock[], startNow: number) {
  const base = createMatch({ timeControl: TC, roomNumber: 2, startMs: 0 });
  const match: BughouseMatch = { ...base, clocks: clocks as BughouseMatch['clocks'] };
  const store = createNowStore(startNow);
  let now = startNow;
  const timer = setInterval(() => store.set((now += 250)), 250);
  const noop = () => {};
  const block = (board: BoardId) => (
    <BughouseBoardBlock
      board={board}
      match={match}
      orientation="w"
      cell={30}
      lastMove={null}
      seatName={() => 'P'}
      badgeOf={() => null}
      actor={null}
      selected={null}
      moveTargets={[]}
      dropTargets={[]}
      pickedPiece={null}
      bank={null}
      statusYou
      onTapSquare={noop}
      onPickPocket={noop}
    />
  );
  render(
    <NowProvider value={store}>
      {block('A')}
      {block('B')}
    </NowProvider>
  );
  return () => clearInterval(timer);
}

const CLOCK_IDS = ['clock-A-white', 'clock-A-black', 'thumb-line-B-white', 'thumb-line-B-black'] as const;
const texts = () => CLOCK_IDS.map((id) => screen.getByTestId(id).textContent);

/** Lets `seconds` of game time pass in 50 ms steps; returns the instants (ms from the start) of the steps in which any text in the document changed. */
function batches(seconds: number): number[] {
  const at: number[] = [];
  const observer = new MutationObserver(() => {});
  observer.observe(document.body, { subtree: true, characterData: true, childList: true });
  for (let step = 1; step <= seconds * 20; step++) {
    act(() => void vi.advanceTimersByTime(50));
    // (records are delivered in a microtask that fake timers never run: take them after each step)
    const records = observer.takeRecords();
    if (records.some((r) => r.type === 'characterData' || (r.type === 'childList' && [...r.addedNodes].some((n) => n.nodeType === Node.TEXT_NODE)))) at.push(step * 50);
  }
  observer.disconnect();
  return at;
}

const gaps = (at: number[]) => at.slice(1).map((t, i) => t - at[i]);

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

describe('the online Bughouse clocks change their text on ONE shared tick a second', () => {
  it('2 running clocks (one per board) on different phases: one batch a second, ~1 s apart, both clocks in it', () => {
    // A white started at server 0 with 58:47.000, B white started at server 370 with 59:55.000: their own whole seconds fall 370 ms apart
    render(
      <BughouseOnlineGameScreen
        authToken="t"
        match={matchWith(
          [
            { remainingMs: 3527000, runningSince: 0 },
            { remainingMs: 3600000, runningSince: null },
            { remainingMs: 3595000, runningSince: 370 },
            { remainingMs: 3600000, runningSince: null },
          ],
          1200,
        )}
        resume={false}
        onExit={vi.fn()}
        onPlayAgain={vi.fn()}
      />
    );
    act(() => void vi.advanceTimersByTime(2000));
    const before = texts();
    const at = batches(10);
    const after = texts();
    console.info(`[measured 2 running] batches=${at.length} gaps=${JSON.stringify(gaps(at))}`);
    // both running clocks moved, both stopped ones did not
    expect(after[0]).not.toBe(before[0]);
    expect(after[2]).not.toBe(before[2]);
    expect(after[1]).toBe(before[1]);
    expect(after[3]).toBe(before[3]);
    // 10 s = at most 10 batches (one a second), and every batch is ~1 s after the one before: the dump's quiet window
    expect(at.length).toBeGreaterThanOrEqual(9);
    expect(at.length).toBeLessThanOrEqual(10);
    for (const gap of gaps(at)) expect(gap).toBeGreaterThanOrEqual(950);
  });

  it('4 running clocks (built by hand, both boards drawn in full) on 4 different phases: still one batch a second, ~1 s apart', () => {
    const stop = renderBlocks(
      [
        { remainingMs: 3527000, runningSince: 0, startSeq: 0 },
        { remainingMs: 3530250, runningSince: 120, startSeq: 0 },
        { remainingMs: 3595000, runningSince: 370, startSeq: 0 },
        { remainingMs: 3410900, runningSince: 810, startSeq: 0 },
      ],
      1200,
    );
    const ids = ['clock-A-white', 'clock-A-black', 'clock-B-white', 'clock-B-black'];
    const shown = () => ids.map((id) => screen.getByTestId(id).textContent);
    act(() => void vi.advanceTimersByTime(2000));
    const before = shown();
    const at = batches(10);
    const after = shown();
    stop();
    console.info(`[measured 4 running] batches=${at.length} gaps=${JSON.stringify(gaps(at))}`);
    for (let i = 0; i < 4; i++) expect(after[i]).not.toBe(before[i]);
    expect(at.length).toBeGreaterThanOrEqual(9);
    expect(at.length).toBeLessThanOrEqual(10);
    for (const gap of gaps(at)) expect(gap).toBeGreaterThanOrEqual(950);
  });

  it('the shown time is exact to the shared tick: never more than 1 s above the true remaining time, never below it', () => {
    render(
      <BughouseOnlineGameScreen
        authToken="t"
        match={matchWith(
          [
            { remainingMs: 3527000, runningSince: 0 },
            { remainingMs: 3600000, runningSince: null },
            { remainingMs: 3595000, runningSince: 370 },
            { remainingMs: 3600000, runningSince: null },
          ],
          1000,
        )}
        resume={false}
        onExit={vi.fn()}
        onPlayAgain={vi.fn()}
      />
    );
    // server now = 1000 + local time passed (the binding ticks every 250 ms). After 5 s (server 6000): A white has 3527000 - 6000 = 3521000 = 58:41; B white 3595000 - 5630 = 3589370 = 59:49.37.
    act(() => void vi.advanceTimersByTime(5000));
    // the last shared tick is server 6000: A white 58:41 exactly; B white at that tick 59:49 (its true time is 59:49.37, shown floored as always)
    expect(screen.getByTestId('clock-A-white').textContent).toBe('58:41');
    expect(screen.getByTestId('thumb-line-B-white').textContent).toContain('59:49');
    // 700 ms later (server 6700): B white is truly 59:48.67, but the shared tick has not come: still 59:49, 0.33 s above the truth (< 1 s)
    act(() => void vi.advanceTimersByTime(700));
    expect(screen.getByTestId('thumb-line-B-white').textContent).toContain('59:49');
    expect(screen.getByTestId('clock-A-white').textContent).toBe('58:41');
    // the next tick (server 7000): both move together
    act(() => void vi.advanceTimersByTime(300));
    expect(screen.getByTestId('clock-A-white').textContent).toBe('58:40');
    expect(screen.getByTestId('thumb-line-B-white').textContent).toContain('59:48');
  });

  it('under 10 s the tenths still show and change between the whole-second ticks', () => {
    render(
      <BughouseOnlineGameScreen
        authToken="t"
        match={matchWith(
          [
            { remainingMs: 9000, runningSince: 0 },
            { remainingMs: 3600000, runningSince: null },
            { remainingMs: 3595000, runningSince: 370 },
            { remainingMs: 3600000, runningSince: null },
          ],
          400,
        )}
        resume={false}
        onExit={vi.fn()}
        onPlayAgain={vi.fn()}
      />
    );
    act(() => void vi.advanceTimersByTime(500));
    const at = batches(3);
    expect(screen.getByTestId('clock-A-white').textContent).toMatch(/^0:0\d\.\d$/);
    // the tenths move on every 250 ms tick (4 a second), unchanged by the shared whole-second tick
    expect(at.length).toBeGreaterThanOrEqual(11);
  });
});
