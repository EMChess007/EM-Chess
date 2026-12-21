import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { squareToCell } from '../../logic/boardGeometry';
import { CAPABLANCA_GEOMETRY } from '../../logic/capablancaGame';
import { replayCapablancaPgn, type CapablancaReplay } from '../../logic/capablancaPgn';
import { capablancaReplayStatus } from '../CapablancaReplayScreen';
import { api, type StoredGame } from '../../api/client';
import { listLocalGames } from '../../logic/localGameHistory';
import { setWindowSize } from '../../test/domKit';
import LocalGameScreen from '../LocalGameScreen';
import GameHistoryScreen, { historyVariantLabel } from '../GameHistoryScreen';
import CapablancaReplayScreen from '../CapablancaReplayScreen';

/**
 * Capablanca C6c (command #84), rendered: a finished Local Capablanca game is saved to the history (on this device for a guest), the history list names the
 * variant, and tapping it opens the 10 x 8 replay (never the 8 x 8 analysis). An Online Capablanca Random game comes from the server's stored PGN (a LITERAL of
 * the backend's buildPgn format) through the same list. The replay steps through the moves from the game's own start FEN; the pieces it draws are compared with
 * the engine's FEN of that ply. Fake timers: no wall clock is read.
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

const TIME = { id: 'blitz-5', label: '5 min', initialSeconds: 300, incrementSeconds: 0, category: 'blitz' as const };
/** White mates in one: 1.Ra8# (the black king on j8 has i8 on the rook's rank and i7 / j7 next to the white king). */
const MATE_IN_ONE = '9k/10/8K1/10/10/10/10/R9 w - - 0 1';

/** The backend's stored PGN of an online Capablanca Random game (backend buildPgn + variantPgnTag, d1929f4): a LITERAL. */
const SERVER_CRC_PGN = `[Result "0-1"]
[Variant "Caparandom"]
[SetUp "1"]
[FEN "crqknnarbb/pppppppppp/10/10/10/10/PPPPPPPPPP/CRQKNNARBB w HBhb - 0 1"]

1.Cb3 Cb6 2.Nf3 Nf6 3.Ah3 Ah6 4.e4 Cc4 0-1`;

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
const pieceCount = (): number => document.querySelectorAll('[data-piece]').length;
/** The number of pieces in a FEN's placement (the engine's FEN of that ply). */
const piecesInFen = (fen: string): number => (fen.split(' ')[0].match(/[a-zA-Z]/g) ?? []).length;

describe('Capablanca history and replay, rendered', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a finished Local game is saved on the device, listed as "Capablanca", and opens the 10 x 8 replay (not the analysis)', async () => {
    const view = render(<LocalGameScreen timeControl={TIME} capablanca="capablanca" initialFen={MATE_IN_ONE} authToken={null} onExit={() => {}} onAnalyze={() => {}} />);
    await flush();
    tap('a1');
    tap('a8');
    await flush(10);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Checkmate — White wins');
    await flush(10);
    const saved = await listLocalGames();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ opponentType: 'human', result: '1-0', isChess960: false, timeControl: '5 min' });
    expect(saved[0].pgn).toBe(`[Result "1-0"]\n[Variant "Capablanca"]\n[SetUp "1"]\n[FEN "${MATE_IN_ONE}"]\n\n1.Ra8# 1-0`);
    view.unmount();

    const onAnalyze = vi.fn();
    const onReplay = vi.fn();
    render(<GameHistoryScreen authToken={null} onAnalyze={onAnalyze} onReplayCapablanca={onReplay} onAuthPress={() => {}} />);
    await flush(10);
    expect(screen.getByText('Local game · Capablanca')).toBeTruthy();
    expect(screen.getByText('White won')).toBeTruthy();
    fireEvent.click(screen.getByText('Local game · Capablanca'));
    expect(onAnalyze).not.toHaveBeenCalled();
    expect(onReplay).toHaveBeenCalledTimes(1);
    const [replay, subtitle] = onReplay.mock.calls[0] as [CapablancaReplay, string];
    expect(subtitle).toBe('Local game · 5 min');
    expect(replay).toEqual(replayCapablancaPgn(saved[0].pgn));
    expect(replay.fens[0]).toBe(MATE_IN_ONE);
    expect(replay.moves.map((m) => m.san)).toEqual(['Ra8#']);
  });

  it('an Online Capablanca Random game from the server\'s PGN: listed with its variant, replayed from the setup\'s FEN, move by move', async () => {
    const stored: StoredGame = {
      id: 'g1',
      userId: 'u1',
      opponentType: 'online',
      opponentUsername: 'alice',
      color: 'w',
      result: '0-1',
      pgn: SERVER_CRC_PGN,
      timeControl: '5 min',
      isChess960: false,
      playedAt: '2026-12-20T10:00:00.000Z',
    };
    vi.spyOn(api, 'listGames').mockResolvedValue([stored]);
    const onReplay = vi.fn();
    const history = render(<GameHistoryScreen authToken="token" onAnalyze={() => {}} onReplayCapablanca={onReplay} onAuthPress={() => {}} />);
    await flush(10);
    expect(screen.getByText('vs alice · Capablanca Random')).toBeTruthy();
    expect(screen.getByText('You lost')).toBeTruthy();
    fireEvent.click(screen.getByText('vs alice · Capablanca Random'));
    const [replay, subtitle] = onReplay.mock.calls[0] as [CapablancaReplay, string];
    expect(subtitle).toBe('vs alice · 5 min');
    history.unmount();

    // The replay screen, landscape (the window is wider than tall), opens at the last move and steps back to the setup.
    setWindowSize(800, 360);
    render(<CapablancaReplayScreen replay={replay} subtitle={subtitle} onExit={() => {}} />);
    await flush();
    const status = () => screen.getByTestId('capablanca-status').textContent;
    expect(status()).toBe('Black won · Move 8 of 8');
    expect(status()).toBe(capablancaReplayStatus(replay, 8));
    expect(pieceCount()).toBe(piecesInFen(replay.fens[8]));
    fireEvent.click(screen.getByTestId('capablanca-replay-first'));
    expect(status()).toBe('Start position · 8 moves');
    expect(pieceCount()).toBe(piecesInFen(replay.fens[0]));
    expect(pieceCount()).toBe(40);
    fireEvent.click(screen.getByTestId('capablanca-replay-next'));
    expect(status()).toBe('Move 1 of 8');
    expect(pieceCount()).toBe(piecesInFen(replay.fens[1]));
    fireEvent.click(screen.getByTestId('capablanca-replay-last'));
    expect(status()).toBe('Black won · Move 8 of 8');
    fireEvent.click(screen.getByTestId('capablanca-replay-prev'));
    expect(status()).toBe('Move 7 of 8');
    // No analysis is offered for a 10 x 8 game: none of the replay's buttons is one.
    expect(screen.queryByText(/analy/i)).toBeNull();
  });

  it('the list names the variant from the [Variant] tag, Chess960 by its flag, nothing for classic chess', () => {
    expect(historyVariantLabel({ pgn: SERVER_CRC_PGN, isChess960: false })).toBe('Capablanca Random');
    expect(historyVariantLabel({ pgn: '[Result "1-0"]\n[Variant "Capablanca"]\n\n1.e4 1-0', isChess960: false })).toBe('Capablanca');
    expect(historyVariantLabel({ pgn: '[Result "1-0"]\n\n1.e4 1-0', isChess960: true })).toBe('Chess960');
    expect(historyVariantLabel({ pgn: '[Result "1-0"]\n\n1.e4 1-0', isChess960: false })).toBeNull();
  });
});
