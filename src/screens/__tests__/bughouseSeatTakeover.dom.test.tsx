import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppAlertHost from '../../components/AppAlert';
import { createMatch, serializeMatch } from '../../logic/bughouse';
import type { BugMatchFoundPayload, BugSeats } from '../../logic/bughouse/wire';
import { FakeBugSocket } from '../../test/fakeBugSocket';
import BughouseOnlineGameScreen from '../BughouseOnlineGameScreen';

/**
 * COMMAND #69: the online Bughouse screen when the same account rejoins its seat on another tab / device (`bug_seat_taken_over`, the twin of
 * `seat_taken_over` / `four_seat_taken_over`; seatTakeover.ts). The screen shows the shared message, does NOT report the game as ended (that would clear
 * the shared rejoin record, which is the other tab's now), never rejoins, and its exit carries the reason 'seatTakenOver'. The session's own rules are in
 * bughouseOnlineSession.test.ts.
 */
const fake = vi.hoisted(() => ({ socket: null as unknown, disconnect: null as unknown }));
vi.mock('../../api/socket', () => ({ connectSocket: () => fake.socket, disconnectSocket: () => (fake.disconnect as () => void)() }));
vi.mock('../../logic/moveSounds', () => ({ playMoveSound: vi.fn() }));
vi.mock('../../logic/haptics', () => ({ triggerMoveHaptics: vi.fn(), triggerGameEndHaptics: vi.fn() }));
vi.mock('../../logic/diagnosticLog', () => ({ logDiagnostic: vi.fn() }));

const MESSAGE = 'This game was opened on another tab or device signed in to your account. It continues there.';
const TC = { initialMs: 180000, incrementMs: 0 };
const SEATS: BugSeats = [
  { seat: 0, kind: 'human', name: 'Ana', connected: true },
  { seat: 1, kind: 'bot', botReason: 'fill', name: 'Bot (Amateur)', connected: true },
  { seat: 2, kind: 'bot', botReason: 'fill', name: 'Bot (Beginner)', connected: true },
  { seat: 3, kind: 'human', name: 'Ben', connected: true },
];
const found = (): BugMatchFoundPayload => ({
  roomId: 'room-1',
  seat: 0,
  playerToken: 'tok',
  seats: SEATS,
  timeControl: TC,
  timeControlLabel: '3 min',
  seq: 0,
  state: serializeMatch(createMatch({ timeControl: TC, roomNumber: 2, startMs: 0 })),
  serverNowMs: 0,
});

let socket: FakeBugSocket;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  socket = new FakeBugSocket();
  fake.socket = socket;
  fake.disconnect = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount() {
  const onExit = vi.fn();
  const onGameEnded = vi.fn();
  render(
    <>
      <BughouseOnlineGameScreen authToken="t" match={found()} resume={false} onExit={onExit} onPlayAgain={vi.fn()} onGameEnded={onGameEnded} />
      <AppAlertHost />
    </>
  );
  act(() => void vi.advanceTimersByTime(500));
  return { onExit, onGameEnded };
}

describe('online Bughouse: the seat was taken over by another tab / device of this account', () => {
  it('leaves the game for the shared message and keeps the rejoin record (no "game ended")', () => {
    const { onExit, onGameEnded } = mount();
    expect(screen.getByTestId('bughouse-online')).toBeTruthy();
    act(() => socket.fire('bug_seat_taken_over', { roomId: 'room-1' }));
    expect(screen.queryByTestId('bughouse-online')).toBeNull();
    expect(screen.getByText(MESSAGE)).toBeTruthy();
    act(() => void vi.advanceTimersByTime(2000));
    expect(onGameEnded).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
  });

  it('never rejoins on its own afterwards (a reconnect sends no bug_rejoin)', () => {
    mount();
    act(() => socket.fire('bug_seat_taken_over', { roomId: 'room-1' }));
    act(() => {
      socket.fire('disconnect');
      socket.fireManager('reconnect');
    });
    expect(socket.pending('bug_rejoin')).toHaveLength(0);
    expect(screen.getByText(MESSAGE)).toBeTruthy();
  });

  it('"Back to menu" exits with the takeover reason (App.tsx then keeps the record), not as a resumable seat', () => {
    const { onExit } = mount();
    act(() => socket.fire('bug_seat_taken_over', { roomId: 'room-1' }));
    fireEvent.click(screen.getByTestId('bughouse-seat-taken-over-exit'));
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith(false, 'seatTakenOver');
    expect(fake.disconnect).toHaveBeenCalledTimes(1);
  });

  it('a takeover for another room changes nothing', () => {
    const { onGameEnded } = mount();
    act(() => socket.fire('bug_seat_taken_over', { roomId: 'room-2' }));
    expect(screen.getByTestId('bughouse-online')).toBeTruthy();
    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(onGameEnded).not.toHaveBeenCalled();
  });
});
