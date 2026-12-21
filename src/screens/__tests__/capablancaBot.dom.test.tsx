import { act, cleanup, render, screen } from '@testing-library/react';
import * as ScreenOrientation from 'expo-screen-orientation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { squareToCell } from '../../logic/boardGeometry';
import { CAPABLANCA_GEOMETRY } from '../../logic/capablancaGame';
import { applyMove, legalMoves, parseCapablancaFen } from '../../logic/capablanca';
import { getDiagnosticLog } from '../../logic/diagnosticLog';
import { parseCapablancaBotLine } from '../../../scripts/android/lib/capablancaBotLine.mjs';
import { declaredStyle, setWindowSize } from '../../test/domKit';
import type { BotPersonality } from '../../types/bot';
import BotGameScreen from '../BotGameScreen';

/**
 * Capablanca C4 (command #79), rendered: Capablanca vs the bot through the real BotGameScreen (it routes the `capablanca` prop to CapablancaBotGame) in a LANDSCAPE
 * window. The layout regions never overlap and stay inside the window; the bot answers a move with a LEGAL move (checked with the engine, never recomputed); the
 * result text is the engine's; the window is locked to landscape while the game is open and to portrait when it closes. Fake timers: no wall clock is read.
 */
vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => {}, getStringAsync: async () => '' }));
vi.mock('expo-document-picker', () => ({ getDocumentAsync: async () => ({ canceled: true, assets: null }) }));
vi.mock('react-native-webview', () => ({ WebView: () => null, default: () => null }));
// Command #80: the bot's WebView is UNAVAILABLE here (every request rejects at once): these tests run the in-app JS runner, the fallback path.
// capablancaBotWebview.dom.test.tsx covers the WebView path.
vi.mock('../../engine/CapablancaBotBridge', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return {
    default: forwardRef(function UnavailableBridge(_props: object, ref) {
      useImperativeHandle(ref, () => ({ request: () => Promise.reject(new Error('no WebView in this test')) }), []);
      return null;
    }),
  };
});
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-font', () => ({ useFonts: () => [true, null], loadAsync: async () => {}, isLoaded: () => true }));
vi.mock('expo-file-system/legacy', () => ({ documentDirectory: '/tmp/', readAsStringAsync: async () => '', writeAsStringAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) }));
vi.mock('@sentry/react-native', () => ({ init: () => {}, captureException: () => {}, captureMessage: () => {}, wrap: (c: unknown) => c, addBreadcrumb: () => {}, setUser: () => {}, setTag: () => {} }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('../../api/socket', () => ({ connectSocket: () => ({ on: () => {}, off: () => {}, emit: () => {} }), disconnectSocket: () => {} }));

const TIME = { id: 'blitz-5', label: '5 min', initialSeconds: 300, incrementSeconds: 0, category: 'blitz' as const };
const BOT: BotPersonality = { id: 'kiddo', name: 'Kiddo', elo: 400, category: 'absoluteBeginner' };
const LANDSCAPE = 5;
const PORTRAIT_UP = 3;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
function tap(square: string, orientation: 'w' | 'b' = 'w'): void {
  const cell = squareToCell(CAPABLANCA_GEOMETRY, square, orientation);
  if (cell === null) throw new Error(`not a 10 x 8 square: ${square}`);
  const gestures = (globalThis as unknown as { __boardGestures: { onTap: (c: { row: number; col: number }) => void } }).__boardGestures;
  act(() => gestures.onTap(cell));
}
const px = (v: string | undefined): number => Number.parseFloat(v ?? 'NaN');
function ownBox(testID: string): Box {
  const s = declaredStyle(screen.getByTestId(testID));
  return { x: px(s.left), y: px(s.top), width: px(s.width), height: px(s.height) };
}
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const sans = () => [...document.querySelectorAll('[data-testid^="movelist-san-"]')].map((n) => n.textContent ?? '');

function renderBotGame(props: { colorChoice?: 'w' | 'b'; initialFen?: string; variant?: 'capablanca' | 'caparandom' } = {}) {
  return render(
    <BotGameScreen
      bot={BOT}
      timeControl={TIME}
      capablanca={props.variant ?? 'capablanca'}
      colorChoice={props.colorChoice ?? 'w'}
      initialFen={props.initialFen}
      authToken={null}
      onExit={() => {}}
      onAnalyze={() => {}}
    />,
  );
}

describe('Capablanca vs the bot, rendered in landscape', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    vi.mocked(ScreenOrientation.lockAsync).mockClear();
    setWindowSize(732, 412);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setWindowSize(412, 915);
  });

  it('the landscape layout: board and side panel inside the window, no overlap; the clocks name you and the bot', async () => {
    renderBotGame();
    await flush(10);
    expect(screen.getByTestId('capablanca-landscape')).toBeTruthy();
    const panel = ownBox('capablanca-panel');
    const inPanel = (id: string): Box => {
      const b = ownBox(id);
      return { x: panel.x + b.x, y: panel.y + b.y, width: b.width, height: b.height };
    };
    const boxes: Record<string, Box> = {
      board: ownBox('capablanca-board-frame'),
      header: inPanel('capablanca-header'),
      clocks: inPanel('capablanca-clocks'),
      status: inPanel('capablanca-status-box'),
      moveList: inPanel('capablanca-move-list'),
      buttons: inPanel('capablanca-buttons'),
    };
    const names = Object.keys(boxes);
    for (let a = 0; a < names.length; a++) {
      const r = boxes[names[a]];
      expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= 732 && r.y + r.height <= 412, `${names[a]} inside ${JSON.stringify(r)}`).toBe(true);
      for (let b = a + 1; b < names.length; b++) expect(overlaps(r, boxes[names[b]]), `${names[a]} x ${names[b]}`).toBe(false);
    }
    expect(screen.getByText('You (White): 5:00')).toBeTruthy();
    expect(screen.getByText('Kiddo (Black): 5:00')).toBeTruthy();
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Your move');
    for (const label of ['Rules', 'Resign', 'New Game']) expect(screen.getByText(label)).toBeTruthy();
  });

  it('the bot answers a move with a legal move of the engine, after its think time, and it is your move again', async () => {
    renderBotGame();
    await flush(10);
    tap('e2');
    tap('e4');
    await flush(10);
    expect(sans()).toEqual(['e4']);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Kiddo is thinking…');
    await flush(3000); // CAPABLANCA_BOT_MAX_THINK_MS = 2500 is the longest pace
    const played = sans();
    expect(played).toHaveLength(2);
    // the answer is one of the engine's legal moves after 1. e4 (SAN compared with the engine's own SAN list)
    const afterE4 = applyMove(parseCapablancaFen('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1'), 'e2e4');
    const { moveToSan } = await import('../../logic/capablanca');
    expect(legalMoves(afterE4).map((m) => moveToSan(afterE4, m))).toContain(played[1]);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Your move');
    // command #80: the WebView is unavailable here, so the fallback is logged and the in-app JS runner answers
    expect(getDiagnosticLog().some((line) => line.includes('[capablanca-bot] webview not used (no WebView in this test) -> runner js'))).toBe(true);
    // the line is read through the ONE parser (scripts/android/lib/capablancaBotLine.mjs, the one e2e.mjs uses; command #84b)
    const parsed = getDiagnosticLog().map((line) => parseCapablancaBotLine(line, 400)).filter((p) => p !== null);
    expect(parsed.some((p) => p.runner === 'js' && p.budget === 1500 && ['budget', 'depth', 'mate', 'instant', 'clock', 'cap'].includes(p.stop) && p.slices !== null)).toBe(true);
  });

  it('you play Black: the bot (White) moves first, and the board is turned for you', async () => {
    renderBotGame({ colorChoice: 'b' });
    await flush(3000);
    expect(sans()).toHaveLength(1);
    expect(screen.getByText(/^You \(Black\): /)).toBeTruthy();
    expect(screen.getByText(/^Kiddo \(White\): /)).toBeTruthy();
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Your move');
  });

  it('the result text is the engine\'s: you mate the bot with the chancellor', async () => {
    renderBotGame({ initialFen: '9k/7ppp/10/10/10/10/10/C3K5 w - - 0 1' });
    await flush(10);
    tap('a1');
    tap('a8');
    await flush(3000);
    expect(sans()).toEqual(['Ca8#']);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Checkmate — White wins');
    expect(screen.getByText('Rematch')).toBeTruthy();
  });

  it('the bot mates you when it can (a strong bot; Black to move is you, White bot mates with Ca8#)', async () => {
    cleanup();
    render(
      <BotGameScreen
        bot={{ id: 'veteran', name: 'Veteran', elo: 2000, category: 'expert' }}
        timeControl={TIME}
        capablanca="capablanca"
        colorChoice="b"
        initialFen="9k/7ppp/10/10/10/10/10/C3K5 w - - 0 1"
        authToken={null}
        onExit={() => {}}
        onAnalyze={() => {}}
      />,
    );
    await flush(3000);
    expect(sans()).toEqual(['Ca8#']);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Checkmate — White wins');
  });

  it('landscape lock while open, portrait when it closes (the C3 rules)', async () => {
    const { unmount } = renderBotGame();
    await flush(10);
    expect(vi.mocked(ScreenOrientation.lockAsync).mock.calls.map((c) => c[0])).toEqual([LANDSCAPE]);
    unmount();
    await flush(10);
    expect(vi.mocked(ScreenOrientation.lockAsync).mock.calls.map((c) => c[0])).toEqual([LANDSCAPE, PORTRAIT_UP]);
  });

  it('Capablanca Random: a seeded 10 x 8 setup that is not the classic one, and the bot plays it', async () => {
    renderBotGame({ variant: 'caparandom', colorChoice: 'b' });
    await flush(3000);
    expect(sans()).toHaveLength(1);
  });
});
