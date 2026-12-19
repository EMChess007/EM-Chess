import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchFoundPayload } from '../../types/multiplayer';
import OnlineGameScreen from '../OnlineGameScreen';
import AppAlertHost from '../../components/AppAlert';

/**
 * Command #68 (TODO "Rejoin ... two known limits"), the 2-player online screen, rendered with a scripted fake socket:
 *  - `seat_taken_over` for THIS room (the same account rejoined on another tab / device; backend rooms.ts, test-rejoin-persist.mjs section 7) swaps the
 *    game for the message and a way out; the exit says 'seatTakenOver' (App keeps the shared rejoin record), and a later restored connection does NOT
 *    rejoin (that would steal the seat back). A takeover for another room is ignored.
 *  - a resumed TOURNAMENT game re-registers its new socket as the participant (`rejoin_tournament` with the tournament id) after the rejoin succeeds;
 *    a non-tournament game never sends it.
 * Fake timers: no wall clock is read.
 */
const h = vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  type Listener = (...args: unknown[]) => void;
  return {
    emits: [] as { event: string; payload: Record<string, unknown> }[],
    listeners: new Map<string, Listener[]>(),
    ioListeners: new Map<string, Listener[]>(),
    acks: new Map<string, unknown>(),
    // (command #70c) events whose answer the test gives later (a rejoin still in flight): their callbacks wait here
    hold: new Set<string>(),
    held: [] as { event: string; cb: (...args: unknown[]) => void }[],
  };
});
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => {}, getStringAsync: async () => '' }));
vi.mock('expo-document-picker', () => ({ getDocumentAsync: async () => ({ canceled: true, assets: null }) }));
vi.mock('react-native-webview', () => ({ WebView: () => null, default: () => null }));
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-font', () => ({ useFonts: () => [true, null], loadAsync: async () => {}, isLoaded: () => true }));
vi.mock('expo-file-system/legacy', () => ({ documentDirectory: '/tmp/', readAsStringAsync: async () => '', writeAsStringAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) }));
vi.mock('@sentry/react-native', () => ({ init: () => {}, captureException: () => {}, captureMessage: () => {}, wrap: (c: unknown) => c, addBreadcrumb: () => {}, setUser: () => {}, setTag: () => {} }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('expo-navigation-bar', () => ({ NavigationBar: () => null, setButtonStyleAsync: async () => {}, setBackgroundColorAsync: async () => {}, setVisibilityAsync: async () => {} }));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('../../api/useSaveGameOnEnd', () => ({ useSaveGameOnEnd: () => {} }));
vi.mock('../../engine/engineRegistry', () => ({
  getEngineRuntime: () => ({
    engine: { attachBridge: () => {}, isAttached: () => true, handleLine: () => {}, initEngine: async () => {}, setPosition: () => {}, getBestMove: async () => 'e2e4', analyzePosition: async () => ({ lines: [] }) },
    buildHtml: () => '<html></html>',
  }),
}));
vi.mock('../../engine/StockfishBridge', () => ({ default: () => null }));
vi.mock('../../logic/ratingStorage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../logic/ratingStorage')>()),
  recordRatedGame: async () => 1500,
}));
vi.mock('../../logic/achievementStorage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../logic/achievementStorage')>()),
  unlockAchievement: async () => {},
}));
vi.mock('../../api/socket', () => {
  const add = (map: Map<string, ((...args: unknown[]) => void)[]>, event: string, fn: (...args: unknown[]) => void) => map.set(event, [...(map.get(event) ?? []), fn]);
  const remove = (map: Map<string, ((...args: unknown[]) => void)[]>, event: string, fn?: (...args: unknown[]) => void) =>
    map.set(event, fn ? (map.get(event) ?? []).filter((l) => l !== fn) : []);
  const socket = {
    id: 'fake',
    connected: true,
    io: {
      on: (event: string, fn: (...args: unknown[]) => void) => add(h.ioListeners, event, fn),
      off: (event: string, fn?: (...args: unknown[]) => void) => remove(h.ioListeners, event, fn),
    },
    on: (event: string, fn: (...args: unknown[]) => void) => {
      add(h.listeners, event, fn);
      return socket;
    },
    once: (event: string, fn: (...args: unknown[]) => void) => socket.on(event, fn),
    off: (event: string, fn?: (...args: unknown[]) => void) => {
      remove(h.listeners, event, fn);
      return socket;
    },
    emit: (event: string, payload: Record<string, unknown>, cb?: (...args: unknown[]) => void) => {
      h.emits.push({ event, payload });
      if (typeof cb === 'function') {
        if (h.hold.has(event)) h.held.push({ event, cb });
        else cb(h.acks.get(event) ?? { ok: true });
      }
      return socket;
    },
    timeout: () => ({
      emit: (event: string, payload: Record<string, unknown>, cb?: (...args: unknown[]) => void) => {
        h.emits.push({ event, payload });
        if (typeof cb === 'function') cb(null, h.acks.get(event) ?? { ok: true });
      },
    }),
  };
  // (command #70b: a decision exit resigns on the RELEASED socket and closes it once answered - the disconnect is recorded as an emit so the order is visible)
  Object.assign(socket, { disconnect: () => h.emits.push({ event: '(disconnect)', payload: {} }) });
  return { connectSocket: () => socket, disconnectSocket: () => {}, releaseSocket: () => socket };
});

const serverEmit = (event: string, payload?: unknown) => {
  for (const fn of h.listeners.get(event) ?? []) fn(payload);
};
const ioEmit = (event: string) => {
  for (const fn of h.ioListeners.get(event) ?? []) fn();
};
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const sent = (event: string) => h.emits.filter((e) => e.event === event);
/** The screen plus the app's dialog host (the "‹ Menu" confirmation is an appAlert, command #70c). */
const renderWithAlerts = (ui: React.ReactElement) =>
  render(
    <>
      {ui}
      <AppAlertHost />
    </>
  );

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MESSAGE = 'This game was opened on another tab or device signed in to your account. It continues there.';
const ROOM = 'room-takeover';

function classicMatch(): MatchFoundPayload {
  return {
    roomId: ROOM,
    color: 'w',
    playerToken: 'token',
    opponent: { userId: null },
    timeControl: { initialSeconds: 300, incrementSeconds: 0 },
    isChess960: false,
    isKingOfTheHill: false,
    isThreeCheck: false,
    isSetupChess: false,
    isFogOfWar: false,
    isGiveaway: false,
    isAtomic: false,
    isDuckChess: false,
    isSpellChess: false,
    isHorde: false,
    isCrazyhouse: false,
    fen: START,
    whiteMs: 300_000,
    blackMs: 300_000,
  } as MatchFoundPayload;
}
const REJOIN_STATE_ACK = {
  ok: true,
  state: { fen: START, turn: 'w', color: 'w', timeControl: { initialSeconds: 300, incrementSeconds: 0 }, whiteMs: 290_000, blackMs: 300_000, moves: [], opponentConnected: true },
};

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  h.emits.length = 0;
  h.listeners.clear();
  h.ioListeners.clear();
  h.acks.clear();
  h.hold.clear();
  h.held.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('2-player online: the seat is taken over by another tab / device of the same account', () => {
  it('shows the message instead of the game; the exit says seatTakenOver; a restored connection does not rejoin', async () => {
    const exits: unknown[] = [];
    render(<OnlineGameScreen authToken="t" match={classicMatch()} onExit={(reason) => exits.push(reason)} onAnalyze={() => {}} />);
    await flush(50);
    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(screen.getByText('Your turn')).toBeTruthy();

    serverEmit('seat_taken_over', { roomId: 'some-other-room' });
    await flush();
    expect(screen.queryByText(MESSAGE)).toBeNull(); // another room's takeover is not ours

    serverEmit('seat_taken_over', { roomId: ROOM });
    await flush();
    expect(screen.getByText(MESSAGE)).toBeTruthy();
    expect(screen.getByTestId('online-seat-taken-over')).toBeTruthy();
    expect(screen.queryByText('Your turn')).toBeNull();
    expect(screen.queryByText('Resign')).toBeNull();

    // a dropped and restored connection must not take the seat back
    serverEmit('disconnect');
    ioEmit('reconnect');
    await flush();
    expect(sent('rejoin_game')).toHaveLength(0);
    expect(screen.getByText(MESSAGE)).toBeTruthy();

    fireEvent.click(screen.getByTestId('online-seat-taken-over-exit'));
    expect(exits).toEqual(['seatTakenOver']);
  });

  it('an ordinary exit passes no reason (App clears the rejoin record as before)', async () => {
    const exits: unknown[] = [];
    renderWithAlerts(<OnlineGameScreen authToken="t" match={classicMatch()} onExit={(reason) => exits.push(reason)} onAnalyze={() => {}} />);
    await flush(50);
    fireEvent.click(screen.getByText('‹ Menu'));
    fireEvent.click(screen.getByText('Resign'));
    expect(exits).toEqual([undefined]);
  });

  it('command #70b: "‹ Menu" out of a LIVE game gives the seat up - resign for the room, and the connection closes only after its answer', async () => {
    renderWithAlerts(<OnlineGameScreen authToken="t" match={classicMatch()} onExit={() => {}} onAnalyze={() => {}} />);
    await flush(50);
    const before = h.emits.length;
    fireEvent.click(screen.getByText('‹ Menu'));
    fireEvent.click(screen.getByText('Resign'));
    const after = h.emits.slice(before).map((e) => e.event);
    expect(after).toEqual(['resign', '(disconnect)']);
    expect(sent('resign').at(-1)?.payload).toEqual({ roomId: classicMatch().roomId });
  });

  it('command #70b: a taken-over seat sends no resign (the game goes on in the other tab)', async () => {
    render(<OnlineGameScreen authToken="t" match={classicMatch()} onExit={() => {}} onAnalyze={() => {}} />);
    await flush(50);
    serverEmit('seat_taken_over', { roomId: classicMatch().roomId });
    await flush(0);
    const before = sent('resign').length;
    fireEvent.click(screen.getByTestId('online-seat-taken-over-exit'));
    expect(sent('resign')).toHaveLength(before);
  });
});

describe('2-player online: "‹ Menu" out of a live game asks "Resign and leave?" first (command #70c, the owner\'s decision)', () => {
  it('a LIVE game shows the dialog; Stay sends nothing and stays; Resign sends resign, then leaves', async () => {
    const exits: unknown[] = [];
    renderWithAlerts(<OnlineGameScreen authToken="t" match={classicMatch()} onExit={(reason) => exits.push(reason)} onAnalyze={() => {}} />);
    await flush(50);
    const before = h.emits.length;
    fireEvent.click(screen.getByText('‹ Menu'));
    expect(screen.getByText('Resign and leave?')).toBeTruthy();
    expect(screen.getByText('Leaving a game in progress resigns it: it ends as a loss.')).toBeTruthy();
    expect(h.emits.length).toBe(before); // asking sends nothing
    expect(exits).toEqual([]);

    fireEvent.click(screen.getByText('Stay'));
    await flush();
    expect(screen.queryByText('Resign and leave?')).toBeNull();
    expect(h.emits.length).toBe(before); // Stay: nothing at all
    expect(exits).toEqual([]);
    expect(screen.getByText('Your turn')).toBeTruthy(); // still in the game

    fireEvent.click(screen.getByText('‹ Menu'));
    fireEvent.click(screen.getByText('Resign'));
    expect(h.emits.slice(before).map((e) => e.event)).toEqual(['resign', '(disconnect)']);
    expect(exits).toEqual([undefined]);
  });

  it('a FINISHED game leaves at once: no dialog, no resign', async () => {
    const exits: unknown[] = [];
    renderWithAlerts(<OnlineGameScreen authToken="t" match={classicMatch()} onExit={(reason) => exits.push(reason)} onAnalyze={() => {}} />);
    await flush(50);
    serverEmit('game_over', { reason: 'resignation', winner: 'b' });
    await flush();
    fireEvent.click(screen.getAllByText('‹ Menu')[0]);
    expect(screen.queryByText('Resign and leave?')).toBeNull();
    expect(sent('resign')).toHaveLength(0);
    expect(exits).toEqual([undefined]);
  });

  it('a game the server no longer has (rejoin unavailable) leaves at once: no dialog, no resign', async () => {
    h.acks.set('rejoin_game', { ok: false, error: 'The game was not found or has already ended.' });
    const exits: unknown[] = [];
    renderWithAlerts(<OnlineGameScreen authToken="t" match={classicMatch()} resume onExit={(reason) => exits.push(reason)} onAnalyze={() => {}} />);
    await flush(50);
    fireEvent.click(screen.getAllByText('‹ Menu')[0]);
    expect(screen.queryByText('Resign and leave?')).toBeNull();
    expect(exits).toEqual([undefined]);
  });
});

describe('2-player online: Resign before the rejoin is answered waits for the answer (command #70c, #70b TODO)', () => {
  it('a resumed game whose rejoin is in flight: the resign goes out only AFTER the rejoin answer, then the connection closes', async () => {
    h.hold.add('rejoin_game');
    const exits: unknown[] = [];
    renderWithAlerts(<OnlineGameScreen authToken="t" match={classicMatch()} resume onExit={(reason) => exits.push(reason)} onAnalyze={() => {}} />);
    await flush(50);
    expect(sent('rejoin_game')).toHaveLength(1);
    fireEvent.click(screen.getByText('‹ Menu'));
    fireEvent.click(screen.getByText('Resign'));
    expect(exits).toEqual([undefined]); // the player has left the screen
    expect(sent('resign')).toHaveLength(0); // ...but the server would refuse a resign from a socket that has not rejoined yet
    await flush(1000);
    expect(sent('resign')).toHaveLength(0);

    h.held.find((x) => x.event === 'rejoin_game')!.cb(REJOIN_STATE_ACK);
    await flush();
    expect(h.emits.map((e) => e.event).filter((e) => e === 'rejoin_game' || e === 'resign' || e === '(disconnect)')).toEqual(['rejoin_game', 'resign', '(disconnect)']);
    expect(sent('resign')[0].payload).toEqual({ roomId: ROOM });
  });

  it('the wait is bounded: no rejoin answer within 5000 ms -> it resigns anyway', async () => {
    h.hold.add('rejoin_game');
    renderWithAlerts(<OnlineGameScreen authToken="t" match={classicMatch()} resume onExit={() => {}} onAnalyze={() => {}} />);
    await flush(50);
    fireEvent.click(screen.getByText('‹ Menu'));
    fireEvent.click(screen.getByText('Resign'));
    await flush(4999);
    expect(sent('resign')).toHaveLength(0);
    await flush(1);
    expect(sent('resign')).toHaveLength(1);
  });

  it('a rejoin answered "the game already ended" sends no resign (nothing is left to give up)', async () => {
    h.hold.add('rejoin_game');
    renderWithAlerts(<OnlineGameScreen authToken="t" match={classicMatch()} resume onExit={() => {}} onAnalyze={() => {}} />);
    await flush(50);
    fireEvent.click(screen.getByText('‹ Menu'));
    fireEvent.click(screen.getByText('Resign'));
    h.held[0].cb({ ok: false, finished: true, gameOver: { reason: 'timeout', winner: 'b' } });
    await flush(6000);
    expect(sent('resign')).toHaveLength(0);
    expect(sent('(disconnect)')).toHaveLength(1);
  });

  it('a dropped connection (no rejoin asked on the new socket yet): the exit rejoins first, then resigns', async () => {
    renderWithAlerts(<OnlineGameScreen authToken="t" match={classicMatch()} onExit={() => {}} onAnalyze={() => {}} />);
    await flush(50);
    h.acks.set('rejoin_game', REJOIN_STATE_ACK);
    serverEmit('disconnect');
    await flush();
    const before = h.emits.length;
    fireEvent.click(screen.getByText('‹ Menu'));
    fireEvent.click(screen.getByText('Resign'));
    await flush();
    expect(h.emits.slice(before).map((e) => e.event)).toEqual(['rejoin_game', 'resign', '(disconnect)']);
    expect(h.emits[before].payload).toEqual({ roomId: ROOM, playerToken: 'token' });
  });
});

describe('2-player online: a resumed tournament game re-registers as the participant', () => {
  it('after the rejoin succeeds it sends rejoin_tournament with the tournament id', async () => {
    h.acks.set('rejoin_game', REJOIN_STATE_ACK);
    render(<OnlineGameScreen authToken="t" match={classicMatch()} resume tournamentId="tour-1" keepSocketAlive onExit={() => {}} onAnalyze={() => {}} />);
    await flush(50);
    expect(sent('rejoin_game')).toHaveLength(1);
    expect(sent('rejoin_tournament').map((e) => e.payload)).toEqual([{ tournamentId: 'tour-1' }]);

    // a restored connection is a new socket id too: it re-registers again
    ioEmit('reconnect');
    await flush();
    expect(sent('rejoin_tournament')).toHaveLength(2);
  });

  it('a failed rejoin sends no rejoin_tournament; a game outside a tournament never sends it', async () => {
    h.acks.set('rejoin_game', { ok: false, error: 'The game was not found or has already ended.' });
    const first = render(<OnlineGameScreen authToken="t" match={classicMatch()} resume tournamentId="tour-1" onExit={() => {}} onAnalyze={() => {}} />);
    await flush(50);
    expect(sent('rejoin_game')).toHaveLength(1);
    expect(sent('rejoin_tournament')).toHaveLength(0);
    first.unmount();

    h.emits.length = 0;
    h.acks.set('rejoin_game', REJOIN_STATE_ACK);
    render(<OnlineGameScreen authToken="t" match={classicMatch()} resume onExit={() => {}} onAnalyze={() => {}} />);
    await flush(50);
    expect(sent('rejoin_game')).toHaveLength(1);
    expect(sent('rejoin_tournament')).toHaveLength(0);
  });
});
