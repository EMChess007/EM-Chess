import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MatchmakingScreen from '../MatchmakingScreen';
import FourPlayerMatchmakingScreen from '../FourPlayerMatchmakingScreen';

/**
 * Command #70c (the #70b TODO): the "already playing a game on another device" refusal offers what frees the seat on EVERY screen that can be refused, not only on
 * Challenge a Friend - here the two queues that had no rendered test of it: Quick Match (2-player) and the 4-seat queue. "Return to your game" when this device holds
 * the game's rejoin record (App.tsx `findSavedGame`), else how to free the seat; any other refusal is shown exactly as before. (The Bughouse queue and both friend-room
 * screens: bughouseMatchmaking / bughouseRoom / fourPlayerRoom .dom tests.) Fake timers; the answers are scripted, nothing waits on the wall clock.
 */
const h = vi.hoisted(() => ({ answers: new Map<string, unknown>(), emits: [] as string[] }));
vi.mock('../../api/socket', () => {
  const socket = {
    io: { on: () => {}, off: () => {} },
    on: () => socket,
    off: () => socket,
    emit: (event: string, _payload: unknown, cb?: (ack: unknown) => void) => {
      h.emits.push(event);
      if (typeof cb === 'function' && h.answers.has(event)) cb(h.answers.get(event));
      return socket;
    },
    timeout: () => ({
      emit: (event: string, _payload: unknown, cb?: (err: unknown, ack: unknown) => void) => {
        h.emits.push(event);
        if (typeof cb === 'function' && h.answers.has(event)) cb(null, h.answers.get(event));
      },
    }),
  };
  return { connectSocket: () => socket, disconnectSocket: () => {} };
});

const PLAYING = 'This account is already playing a game on another device. Rejoin that game or finish it first.';
const TC = { id: 'blitz-5', label: '5 min', initialSeconds: 300, incrementSeconds: 0 } as never;
const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  h.answers.clear();
  h.emits.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const quickMatch = (findSavedGame: () => Promise<(() => void) | null>) =>
  render(<MatchmakingScreen authToken="t" timeControl={TC} variant="classic" onMatchFound={vi.fn()} onSetupChessPaired={vi.fn()} onCancel={vi.fn()} findSavedGame={findSavedGame} />);
const fourQueue = (findSavedGame: () => Promise<(() => void) | null>) =>
  render(<FourPlayerMatchmakingScreen authToken="t" timeControl={TC} onMatchFound={vi.fn()} onCancel={vi.fn()} findSavedGame={findSavedGame} />);

describe.each([
  ['Quick Match (2-player)', 'join_queue', quickMatch],
  ['the 4-seat queue', 'four_join_queue', fourQueue],
] as const)('%s: the "already playing" refusal', (_name, event, open) => {
  it('this device has the record: the sentence as the server words it, and "Return to your game" reopens it', async () => {
    h.answers.set(event, { ok: false, error: PLAYING });
    const rejoin = vi.fn();
    open(async () => rejoin);
    await settle();
    expect(h.emits).toContain(event);
    expect(screen.getByText(PLAYING)).toBeTruthy();
    fireEvent.click(screen.getByText('Return to your game'));
    expect(rejoin).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('account-busy-help')).toBeNull();
  });

  it('no record on this device: how to free the seat, no button', async () => {
    h.answers.set(event, { ok: false, error: PLAYING });
    open(async () => null);
    await settle();
    expect(screen.getByTestId('account-busy-help').textContent).toMatch(/resign that game on the device that plays it, or wait - the game ends by itself/);
    expect(screen.queryByText('Return to your game')).toBeNull();
  });

  it('any other refusal is shown exactly as before, with no offer', async () => {
    h.answers.set(event, { ok: false, error: 'You are already in a queue.' });
    const find = vi.fn(async () => null);
    open(find);
    await settle();
    expect(screen.getByText('You are already in a queue.')).toBeTruthy();
    expect(find).not.toHaveBeenCalled();
    expect(screen.queryByTestId('account-busy-help')).toBeNull();
  });
});
