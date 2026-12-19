import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_PERSONALITIES } from '../../logic/bots';
import { renderCount, resetRenderCounts } from '../../test/renderCounter';
import type { MatchFoundPayload } from '../../types/multiplayer';
import type { TimeControl } from '../../types/timeControl';
import BotGameScreen from '../BotGameScreen';
import EngineVsEngineGameScreen from '../EngineVsEngineGameScreen';
import LocalGameScreen from '../LocalGameScreen';
import OnlineGameScreen from '../OnlineGameScreen';

/**
 * THE 2-PLAYER CLOCKS DO NOT RE-RENDER THE SCREEN (command #72). Command #71c measured that the Bughouse screen re-rendered on every clock tick and fixed it (NowClock.tsx `useNowValue`);
 * the 2-player screens kept the tick in the screen itself (`useChessClock` state in Local / Bot / Engine-vs-Engine, `displayWhiteMs` / `displayBlackMs` state in Online), so the WHOLE screen -
 * header, board wrapper, captured-piece rows, move list, options - re-rendered once a second for as long as a clock ran.
 *
 * Each screen is mounted for real (fake engine, fake socket, fake timers; no wall clock is read) with a 5 min clock running, and 10 s of game time are played in 250 ms steps. COUNTED:
 *  - screen renders = executions of the `ScreenHeader` the screen draws, unmemoized, on EVERY render of the screen (a header that is not drawn again means its screen was not rendered again);
 *  - clock text changes = steps in which the text of a clock line changed, and the steps where it did.
 * MEASURED (command #72, this file, 10 s, BEFORE the fix): screen renders 10 on each of Local, Bot, Engine-vs-Engine and Online (one a second); clock text changes 10, one a second.
 * AFTER the fix: screen renders 0 on every screen, clock text changes still 10, one every 1000 ms.
 */
const h = vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  type Listener = (...args: unknown[]) => void;
  return { emits: [] as { event: string; payload: Record<string, unknown> }[], listeners: new Map<string, Listener[]>() };
});
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => {}, getStringAsync: async () => '' }));
vi.mock('expo-document-picker', () => ({ getDocumentAsync: async () => ({ canceled: true, assets: null }) }));
vi.mock('react-native-webview', () => ({ WebView: () => null, default: () => null }));
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-font', () => ({ useFonts: () => [true, null], loadAsync: async () => {}, isLoaded: () => true }));
vi.mock('expo-file-system/legacy', () => ({ documentDirectory: '/tmp/', readAsStringAsync: async () => '', writeAsStringAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) }));
vi.mock('@sentry/react-native', () => ({ init: () => {}, captureException: () => {}, captureMessage: () => {}, wrap: (c: unknown) => c, addBreadcrumb: () => {}, setUser: () => {}, setTag: () => {} }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('../../api/useSaveGameOnEnd', () => ({ useSaveGameOnEnd: () => {} }));
vi.mock('../../logic/diagnosticLog', () => ({ logDiagnostic: vi.fn() }));
vi.mock('../../logic/moveSounds', () => ({ playMoveSound: vi.fn() }));
vi.mock('../../logic/haptics', () => ({ triggerMoveHaptics: vi.fn(), triggerGameEndHaptics: vi.fn() }));
vi.mock('../../components/ScreenHeader', async (importOriginal) => (await import('../../test/renderCounter')).countModule('ScreenHeader', await importOriginal()));
// An engine that never answers: no bot / engine move ever happens, so the only thing that moves in the game is the clock.
vi.mock('../../engine/engineRegistry', () => ({
  getEngineRuntime: () => ({
    engine: {
      attachBridge: () => {},
      isAttached: () => true,
      handleLine: () => {},
      initEngine: async () => {},
      setPosition: () => {},
      getBestMove: () => new Promise<string>(() => {}),
      analyzePosition: async () => ({ lines: [] }),
    },
    buildHtml: () => '<html></html>',
  }),
}));
vi.mock('../../engine/StockfishBridge', () => ({ default: () => null }));
vi.mock('../../api/socket', () => {
  const socket = {
    id: 'fake',
    connected: true,
    io: { on: () => {}, off: () => {} },
    on: (event: string, fn: (...args: unknown[]) => void) => {
      h.listeners.set(event, [...(h.listeners.get(event) ?? []), fn]);
      return socket;
    },
    once: (event: string, fn: (...args: unknown[]) => void) => socket.on(event, fn),
    off: (event: string, fn?: (...args: unknown[]) => void) => {
      h.listeners.set(event, fn ? (h.listeners.get(event) ?? []).filter((l) => l !== fn) : []);
      return socket;
    },
    emit: (event: string, payload: Record<string, unknown>, cb?: (...args: unknown[]) => void) => {
      h.emits.push({ event, payload });
      if (typeof cb === 'function') cb({ ok: true });
      return socket;
    },
    timeout: () => ({
      emit: (event: string, payload: Record<string, unknown>, cb?: (...args: unknown[]) => void) => {
        h.emits.push({ event, payload });
        if (typeof cb === 'function') cb(null, { ok: true });
      },
    }),
  };
  return { connectSocket: () => socket, disconnectSocket: () => {} };
});

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const TC5: TimeControl = { id: 'blitz-5', label: '5 min', initialSeconds: 300, incrementSeconds: 0, category: 'blitz' };
const STEP_MS = 250;
const STEPS = 40; // 10 s

function onlineMatch(seconds = 300): MatchFoundPayload {
  return {
    roomId: 'room-clock',
    color: 'w',
    playerToken: 'token',
    opponent: { userId: null },
    timeControl: { initialSeconds: seconds, incrementSeconds: 0 },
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
    whiteMs: seconds * 1000,
    blackMs: seconds * 1000,
  } as MatchFoundPayload;
}

/** Every clock line on the screen: a leaf with "<who>: m:ss" (White / Black, You / the bot, You / Opponent). */
function clockLines(): string[] {
  return Array.from(document.querySelectorAll('div,span'))
    .filter((el) => el.children.length === 0 && /^[^:]+: \d+:\d\d(\.\d)?$/.test(el.textContent ?? ''))
    .map((el) => el.textContent ?? '');
}

interface Measured {
  screenRenders: number;
  clockChanges: number[];
  firstLines: string[];
  lastLines: string[];
}

/** Plays 10 s of game time in 250 ms steps with the screen mounted and its clock running. */
async function measure(mount: () => void): Promise<Measured> {
  mount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  const firstLines = clockLines();
  expect(firstLines.length).toBe(2);
  resetRenderCounts();
  const clockChanges: number[] = [];
  let previous = firstLines.join('|');
  for (let step = 1; step <= STEPS; step++) {
    act(() => void vi.advanceTimersByTime(STEP_MS));
    const now = clockLines().join('|');
    if (now !== previous) clockChanges.push(step * STEP_MS);
    previous = now;
  }
  const result = { screenRenders: renderCount('ScreenHeader'), clockChanges, firstLines, lastLines: clockLines() };
  console.log(`2-player clock, 10 s: screen renders ${result.screenRenders}, clock text changes ${clockChanges.length} at ${JSON.stringify(clockChanges)} ms; ${firstLines.join(' / ')} -> ${result.lastLines.join(' / ')}`);
  return result;
}

const screensFor = (tc: TimeControl): { name: string; mount: () => void; runs: 'w' | 'b' }[] => [
  { name: 'LocalGameScreen', mount: () => void render(<LocalGameScreen timeControl={tc} authToken={null} onExit={() => {}} onAnalyze={() => {}} />), runs: 'w' },
  { name: 'BotGameScreen', mount: () => void render(<BotGameScreen bot={BOT_PERSONALITIES[0]} timeControl={tc} colorChoice="w" authToken={null} onExit={() => {}} onAnalyze={() => {}} />), runs: 'w' },
  {
    name: 'EngineVsEngineGameScreen',
    mount: () => void render(<EngineVsEngineGameScreen engine1={BOT_PERSONALITIES[0]} engine2={BOT_PERSONALITIES[1]} timeControl={tc} onExit={() => {}} onAnalyze={() => {}} />),
    runs: 'w',
  },
  { name: 'OnlineGameScreen', mount: () => void render(<OnlineGameScreen authToken="t" match={onlineMatch(tc.initialSeconds)} onExit={() => {}} onAnalyze={() => {}} />), runs: 'w' },
];
const screens = screensFor(TC5);
const TC15: TimeControl = { id: 'bullet-15s', label: '15 sec', initialSeconds: 15, incrementSeconds: 0, category: 'bullet' };

describe('a running 2-player clock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    h.emits.length = 0;
    h.listeners.clear();
    resetRenderCounts();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(screens)('$name: the screen is not rendered again by the clock; the text changes once a second, on the whole second', async ({ mount }) => {
    const result = await measure(mount);
    process.stdout.write(`[clock-measure] screen renders ${result.screenRenders}; text changes ${result.clockChanges.length} at ${JSON.stringify(result.clockChanges)}\n`);
    expect(result.screenRenders).toBe(0);
    expect(result.clockChanges).toEqual([1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000]);
    // 5:00 -> 4:50: exactly one of the two lines ran, by exactly ten seconds
    expect(result.lastLines.filter((line) => line.endsWith('4:50'))).toHaveLength(1);
    expect(result.lastLines.filter((line) => line.endsWith('5:00'))).toHaveLength(1);
  });

  // Command #73: under 10 s the running clock shows tenths, and still only its own text re-renders (the screen's header never does).
  it.each(screensFor(TC15))('$name: a 15 s clock changes once a second down to 10 s, then in tenths, and the screen is still not rendered again', async ({ mount }) => {
    const result = await measure(mount);
    process.stdout.write(`[clock-measure tenths] screen renders ${result.screenRenders}; text changes ${result.clockChanges.length} at ${JSON.stringify(result.clockChanges)}\n`);
    expect(result.screenRenders).toBe(0);
    // 15 -> 10 s: one change a second on the whole second, exactly as above 10 s always did
    expect(result.clockChanges.slice(0, 5)).toEqual([1000, 2000, 3000, 4000, 5000]);
    // under 10 s: a new text at (almost) every 250 ms step - several a second, never fewer than the whole-second phase gave
    expect(result.clockChanges.length).toBeGreaterThan(5 + 12);
    // 10 s played: the running side has exactly 5.0 s left, shown with its tenth; the other side is still at its full 15 s, whole seconds
    expect(result.lastLines.filter((line) => line.endsWith(': 0:05.0'))).toHaveLength(1);
    expect(result.lastLines.filter((line) => line.endsWith(': 0:15'))).toHaveLength(1);
  });
});
