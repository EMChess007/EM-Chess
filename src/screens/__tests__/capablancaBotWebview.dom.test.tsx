import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { squareToCell } from '../../logic/boardGeometry';
import { CAPABLANCA_GEOMETRY } from '../../logic/capablancaGame';
import { applyMove, legalMoves, moveToSan, parseCapablancaFen, type CapablancaMove } from '../../logic/capablanca';
import { runCapablancaBotRequest, type CapablancaBotReply } from '../../logic/capablancaBotProtocol';
import { clearDiagnosticLog, getDiagnosticLog } from '../../logic/diagnosticLog';
import { parseCapablancaBotLine } from '../../../scripts/android/lib/capablancaBotLine.mjs';
import { setWindowSize } from '../../test/domKit';
import type { CapablancaBotJob } from '../../engine/capablancaBotClient';
import type { BotPersonality } from '../../types/bot';
import BotGameScreen from '../BotGameScreen';

/**
 * Command #80, rendered: the Capablanca bot screen with its WebView bridge MOCKED. The mock answers each request by running the request in-process through the
 * protocol (runCapablancaBotRequest, exactly what the WebView page runs), or with a scripted answer. Proved: the screen sends the game's positions, the ELO's node
 * budget and a seed; it plays the bridge's move (compared with the engine's legal moves, never recomputed) and logs `runner webview`; an ILLEGAL answer or a
 * rejected request falls back to the in-app JS runner (`runner js`). Fake timers: no wall clock is read.
 */
vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => {}, getStringAsync: async () => '' }));
vi.mock('expo-document-picker', () => ({ getDocumentAsync: async () => ({ canceled: true, assets: null }) }));
vi.mock('react-native-webview', () => ({ WebView: () => null, default: () => null }));
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-font', () => ({ useFonts: () => [true, null], loadAsync: async () => {}, isLoaded: () => true }));
vi.mock('expo-file-system/legacy', () => ({ documentDirectory: '/tmp/', readAsStringAsync: async () => '', writeAsStringAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) }));
vi.mock('@sentry/react-native', () => ({ init: () => {}, captureException: () => {}, captureMessage: () => {}, wrap: (c: unknown) => c, addBreadcrumb: () => {}, setUser: () => {}, setTag: () => {} }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('../../api/socket', () => ({ connectSocket: () => ({ on: () => {}, off: () => {}, emit: () => {} }), disconnectSocket: () => {} }));

const bridge = vi.hoisted(() => ({
  jobs: [] as unknown[],
  answer: null as null | ((job: unknown) => Promise<unknown>),
}));
vi.mock('../../engine/CapablancaBotBridge', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return {
    default: forwardRef(function MockBridge(_props: object, ref) {
      useImperativeHandle(
        ref,
        () => ({
          request: (job: unknown) => {
            bridge.jobs.push(job);
            return bridge.answer!(job);
          },
        }),
        [],
      );
      return null;
    }),
  };
});

const TIME = { id: 'blitz-5', label: '5 min', initialSeconds: 300, incrementSeconds: 0, category: 'blitz' as const };
const STUDENT: BotPersonality = { id: 'student', name: 'Student', elo: 800, category: 'beginner' };
const START = 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
function tap(square: string): void {
  const cell = squareToCell(CAPABLANCA_GEOMETRY, square, 'w');
  if (cell === null) throw new Error(`not a 10 x 8 square: ${square}`);
  const gestures = (globalThis as unknown as { __boardGestures: { onTap: (c: { row: number; col: number }) => void } }).__boardGestures;
  act(() => gestures.onTap(cell));
}
const sans = () => [...document.querySelectorAll('[data-testid^="movelist-san-"]')].map((n) => n.textContent ?? '');
const inProcess = (job: unknown) => Promise.resolve(runCapablancaBotRequest({ v: 1, id: 1, ...(job as CapablancaBotJob) }, () => 0));

function playE4AgainstTheBot() {
  render(<BotGameScreen bot={STUDENT} timeControl={TIME} capablanca="capablanca" colorChoice="w" authToken={null} onExit={() => {}} onAnalyze={() => {}} />);
  tap('e2');
  tap('e4');
}
const afterE4 = applyMove(parseCapablancaFen(START), 'e2e4');
const sanOf = (m: CapablancaMove) => moveToSan(afterE4, m);

describe('Capablanca bot: the WebView runner (bridge mocked)', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    setWindowSize(732, 412);
    bridge.jobs = [];
    bridge.answer = inProcess;
    await clearDiagnosticLog();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setWindowSize(412, 915);
  });

  it('sends the game, the ELO, its node budget and a seed; plays the WebView answer; logs runner webview', async () => {
    let reply: CapablancaBotReply | null = null;
    bridge.answer = async (job) => (reply = await inProcess(job));
    playE4AgainstTheBot();
    await flush(10);
    expect(bridge.jobs).toHaveLength(1);
    const job = bridge.jobs[0] as CapablancaBotJob;
    expect(job.fens).toHaveLength(2);
    expect(job.fens[0]).toBe(START);
    expect(job.fens[1].startsWith('rnabqkbcnr/pppppppppp/10/10/4P5/10/PPPP1PPPPP/RNABQKBCNR b ')).toBe(true);
    expect(job.elo).toBe(800);
    expect(job.nodeBudget).toBe(4000); // CAPABLANCA_BOT_LEVELS row 800, as a literal
    expect(Number.isInteger(job.seed) && job.seed >= 0 && job.seed < 2 ** 32).toBe(true);
    expect(job.maxMs >= 100 && job.maxMs <= 2500).toBe(true);
    await flush(3000);
    expect(reply).not.toBeNull();
    expect(sans()).toEqual(['e4', sanOf(reply!.move!)]);
    const log = getDiagnosticLog();
    // the line is read through the ONE parser (scripts/android/lib/capablancaBotLine.mjs, the one e2e.mjs uses; command #84b)
    const parsed = log.map((line) => parseCapablancaBotLine(line, 800)).filter((p) => p !== null);
    expect(parsed.some((p) => p.runner === 'webview' && p.budget === 4000 && p.budgetReached && ['budget', 'depth', 'mate', 'instant'].includes(p.stop) && p.roundtripMs !== null)).toBe(true);
    expect(log.some((line) => line.includes('runner js'))).toBe(false);
  });

  it('an ILLEGAL answer from the WebView is not played: the JS runner answers instead (and says why)', async () => {
    bridge.answer = async (job) => {
      const r = await inProcess(job);
      return { ...r, move: { from: 'a1', to: 'a8', uci: 'a1a8', kind: 'normal' } };
    };
    playE4AgainstTheBot();
    await flush(3000);
    const played = sans();
    expect(played).toHaveLength(2);
    expect(legalMoves(afterE4).map(sanOf)).toContain(played[1]);
    const log = getDiagnosticLog();
    expect(log.some((line) => line.includes('[capablanca-bot] webview not used (its answer a1a8 is not a legal move) -> runner js'))).toBe(true);
    const parsedJs = log.map((line) => parseCapablancaBotLine(line, 800)).filter((p) => p !== null);
    expect(parsedJs.some((p) => p.runner === 'js' && p.budget === 4000 && ['budget', 'depth', 'mate', 'instant', 'clock', 'cap'].includes(p.stop) && p.slices !== null && p.busyMs !== null)).toBe(true);
  });

  it('a rejected request (unavailable, timed out, restarted) falls back to the JS runner, which plays the SAME move as the WebView would', async () => {
    let webviewWould: CapablancaBotReply | null = null;
    bridge.answer = async (job) => {
      webviewWould = await inProcess(job);
      throw new Error('the bot WebView is unavailable: test');
    };
    playE4AgainstTheBot();
    await flush(3000);
    expect(webviewWould).not.toBeNull();
    expect(webviewWould!.budgetReached).toBe(true);
    expect(sans()).toEqual(['e4', sanOf(webviewWould!.move!)]);
    expect(getDiagnosticLog().some((line) => line.includes('webview not used (the bot WebView is unavailable: test) -> runner js'))).toBe(true);
  });
});
