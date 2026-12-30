import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Profiler, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppAlertHost from '../../components/AppAlert';
import { legalMoves, moveText, type SeatCount } from '../../logic/multiSeat';
import { setWindowSize } from '../../test/domKit';
import { FakeBugSocket } from '../../test/fakeBugSocket';
import { FakeMultiRoom, human } from '../../test/fakeMultiRoom';
import type { TimeControl } from '../../types/timeControl';
import MultiSeatGameScreen from '../MultiSeatGameScreen';
import MultiSeatOnlineGameScreen from '../MultiSeatOnlineGameScreen';

/**
 * HOW OFTEN A 3, 5 OR 6 PLAYER GAME RENDERS (command #97b). On the emulator of PR 84 every `uiautomator dump` failed with "could not get idle state" after Resign was confirmed in an online game of six.
 * The question was whether the screen renders for ever. It does not: these tests count React commits (a `Profiler` around the real screen, the server is test/fakeMultiRoom.ts, fake timers).
 *   - Nothing happens: ONE commit a second, the shown clock's new second, and none between; the same with 3, 5 and 6 seats, zoomed in, after a rejoin, with the Resign dialog open, and in a local game.
 *   - What kept the emulator's screen busy was the GAME: with both people out the four server bots played on, a move every ~480 ms, and a dump waits for a whole second without a change.
 *   - Each of those moves cost TWO commits of the whole board, the second one for clearing arrows that were not there. Now one.
 */
const fake = vi.hoisted(() => ({ socket: null as unknown }));
vi.mock('../../api/socket', () => ({ connectSocket: () => fake.socket, disconnectSocket: () => undefined }));
vi.mock('../../logic/moveSounds', () => ({ playMoveSound: vi.fn() }));
vi.mock('../../logic/haptics', () => ({ triggerMoveHaptics: vi.fn(), triggerGameEndHaptics: vi.fn() }));
vi.mock('../../logic/diagnosticLog', () => ({ logDiagnostic: vi.fn() }));

const TEN: TimeControl = { id: 'rapid-10', label: '10 min', initialSeconds: 600, incrementSeconds: 0, category: 'rapid' };
const NAMES = ['ana', 'ben', 'cy', 'dan', 'eve', 'fay'];

let socket: FakeBugSocket;
let room: FakeMultiRoom;
let commits = 0;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
  socket = new FakeBugSocket();
  fake.socket = socket;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const show = (shown: ReactNode) =>
  render(
    <>
      <Profiler id="screen" onRender={() => void commits++}>
        {shown}
      </Profiler>
      <AppAlertHost />
    </>,
  );

/** Ten seconds in steps of 10 ms: how many commits there were, and in how many of the steps. */
async function tenSeconds(): Promise<{ commits: number; steps: number }> {
  const first = commits;
  let steps = 0;
  for (let i = 0; i < 1000; i++) {
    const before = commits;
    await pass(10);
    if (commits !== before) steps++;
  }
  return { commits: commits - first, steps };
}
const ONCE_A_SECOND = { commits: 10, steps: 10 };

/** The online game of `seats` people as after an app restart: the room was asked for, and the server's position is on the board. The phone has seat 0. */
async function rejoined(seats: SeatCount): Promise<void> {
  if (seats === 3) setWindowSize(360, 640);
  else setWindowSize(640, 360);
  room = new FakeMultiRoom(NAMES.slice(0, seats).map((name, seat) => human(seat, name)));
  show(<MultiSeatOnlineGameScreen authToken="t" match={room.match(0)} resume onExit={vi.fn()} onPlayAgain={vi.fn()} onGameEnded={vi.fn()} />);
  act(() => void socket.answer('multi_rejoin', room.rejoin(0)));
  await pass(1000);
}
const publish = (payload: unknown) => act(() => socket.fire('multi_state', payload));

describe('nothing happens: one commit a second, the clock\'s', () => {
  it.each([3, 5, 6] as const)('online, %i seats: after a rejoin, zoomed in, and with the Resign dialog open', async (seats) => {
    await rejoined(seats);
    expect(await tenSeconds()).toEqual(ONCE_A_SECOND);
    if (seats !== 3) {
      fireEvent.click(screen.getByLabelText('Zoom in'));
      await pass(1000);
      expect(await tenSeconds()).toEqual(ONCE_A_SECOND);
    }
    fireEvent.click(screen.getByText('Resign'));
    expect(screen.getByText('Resign?')).toBeTruthy();
    await pass(1000);
    expect(await tenSeconds()).toEqual(ONCE_A_SECOND);
  });

  it('a local game of six', async () => {
    setWindowSize(640, 360);
    show(<MultiSeatGameScreen setup={Array.from({ length: 6 }, () => ({ kind: 'human' }) as const)} timeControl={TEN} onExit={vi.fn()} />);
    await pass(1000);
    expect(await tenSeconds()).toEqual(ONCE_A_SECOND);
  });
});

describe('both people are out and four play on', () => {
  it('a move is one commit, and when the moves stop the clock is all that is left', async () => {
    await rejoined(6);
    publish(room.out(0, 'resign'));
    publish(room.out(4, 'resign'));
    const perMove: number[] = [];
    for (let i = 0; i < 12; i++) {
      const before = commits;
      publish(room.play(moveText(legalMoves(room.state)[0])));
      await pass(0);
      perMove.push(commits - before);
    }
    expect(perMove).toEqual(Array(12).fill(1));
    await pass(1000);
    expect(await tenSeconds()).toEqual(ONCE_A_SECOND);
  });
});

describe('Resign on a landscape phone', () => {
  it.each([5, 6] as const)('%i seats: the buttons stand under the panel, not in what it scrolls; disabled once the seat is given up', async (seats) => {
    await rejoined(seats);
    expect(within(screen.getByTestId('side-panel')).queryByText('Resign')).toBeNull();
    const bar = within(screen.getByTestId('side-bar'));
    expect(['Resign', 'Chat', 'Rules'].map((label) => bar.queryByText(label) !== null)).toEqual([true, true, true]);
    fireEvent.click(bar.getByText('Resign'));
    fireEvent.click(screen.getAllByText('Resign').at(-1)!);
    expect(socket.pending('multi_resign')).toHaveLength(1);
    act(() => void socket.answer('multi_resign', { ok: true }));
    publish(room.out(0, 'resign'));
    fireEvent.click(bar.getByText('Resign'));
    expect(screen.queryByText('Resign?')).toBeNull();
  });
});
