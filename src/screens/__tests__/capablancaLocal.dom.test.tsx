import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { squareToCell } from '../../logic/boardGeometry';
import { CAPABLANCA_GEOMETRY } from '../../logic/capablancaGame';
import { crcSetupFromSeed } from '../../logic/capablanca';
import LocalGameScreen from '../LocalGameScreen';

/**
 * Capablanca C2 (command #77), rendered: LocalGameScreen with `capablanca` plays a 10 x 8 game on the shared ChessBoard (the real board, touches, engine adapter
 * and promotion picker; only the pixel -> cell step is replaced, as in every dom test: domSetup.ts). What the screen shows (SAN, the result) comes from the
 * capablanca engine; the test compares it with literals worked out with that engine. Fake timers: no wall clock is read.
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

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/** A tap on a square of the 10 x 8 board seen by White. */
function tap(square: string): void {
  const cell = squareToCell(CAPABLANCA_GEOMETRY, square, 'w');
  if (cell === null) throw new Error(`not a 10 x 8 square: ${square}`);
  const gestures = (globalThis as unknown as { __boardGestures: { onTap: (c: { row: number; col: number }) => void; rows: number; cols: number } }).__boardGestures;
  act(() => gestures.onTap(cell));
}
async function play(from: string, to: string): Promise<void> {
  tap(from);
  tap(to);
  await flush(10);
}
const pieces = (): string[] => [...document.querySelectorAll('[data-piece]')].map((n) => n.getAttribute('data-piece') as string);

function renderGame(props: Partial<Parameters<typeof LocalGameScreen>[0]> = {}) {
  return render(<LocalGameScreen timeControl={TIME} capablanca="capablanca" authToken={null} onExit={() => {}} onAnalyze={() => {}} {...props} />);
}

describe('Capablanca, Local, rendered', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('draws the 10 x 8 start (40 pieces, rank 8 = r n a b q k b c n r) with the formatClock clocks', async () => {
    renderGame();
    await flush(10);
    const gestures = (globalThis as unknown as { __boardGestures: { rows: number; cols: number } }).__boardGestures;
    expect([gestures.cols, gestures.rows]).toEqual([10, 8]);
    expect(pieces()).toHaveLength(40);
    expect(pieces().slice(0, 10)).toEqual(['br', 'bn', 'ba', 'bb', 'bq', 'bk', 'bb', 'bc', 'bn', 'br']);
    expect(screen.getByText('White: 5:00')).toBeTruthy();
    expect(screen.getByText('White to move')).toBeTruthy();
  });

  it('castles three squares: the king f1 -> i1 and the rook j1 -> h1 (SAN O-O)', async () => {
    renderGame();
    await flush(10);
    for (const [from, to] of [['i1', 'j3'], ['a7', 'a6'], ['h1', 'i3'], ['a6', 'a5'], ['h2', 'h3'], ['b7', 'b6'], ['g1', 'h2'], ['b6', 'b5']]) await play(from, to);
    await play('f1', 'i1'); // the king onto its castling square, three squares away
    expect(screen.getByText('O-O')).toBeTruthy();
    const rank1 = pieces().slice(-10);
    // rank 1 as drawn (a..j): R N A B Q . . . R K -> the king on i1, the rook on h1
    expect(rank1.slice(-2)).toEqual(['wr', 'wk']);
    expect(screen.getByText('Black to move')).toBeTruthy();
  });

  it('promotes to an ARCHBISHOP from the picker (Q R B N A C) and mates with it: g8=A i6 Ah6#', async () => {
    renderGame({ initialFen: '9k/6P1pp/10/10/10/10/10/5K3R w - - 0 1' });
    await flush(10);
    tap('g7');
    tap('g8');
    await flush(10);
    for (const label of ['Queen', 'Rook', 'Bishop', 'Knight', 'Archbishop', 'Chancellor']) expect(screen.getByLabelText(`Promote to ${label}`)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Promote to Archbishop'));
    await flush(10);
    expect(screen.getByText('g8=A')).toBeTruthy();
    expect(pieces()).toContain('wa');
    await play('i7', 'i6');
    await play('g8', 'h6');
    expect(screen.getByText('Ah6#')).toBeTruthy();
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Checkmate — White wins');
    expect(screen.getByText('Rematch')).toBeTruthy();
  });

  it('Capablanca Random: the same seed gives the same setup (the one crcSetupFromSeed names); the classic array is not it', async () => {
    const seed = 123456789;
    const setup = crcSetupFromSeed(seed).setup; // White's back rank, a..j
    const first = renderGame({ capablanca: 'caparandom', capablancaSeed: seed });
    await flush(10);
    const blackRank = pieces().slice(0, 10);
    const whiteRank = pieces().slice(-10);
    first.unmount();
    renderGame({ capablanca: 'caparandom', capablancaSeed: seed });
    await flush(10);
    expect(pieces().slice(0, 10)).toEqual(blackRank);
    expect(whiteRank).toEqual([...setup].map((letter) => `w${letter.toLowerCase()}`));
    expect(blackRank).toEqual([...setup].map((letter) => `b${letter.toLowerCase()}`));
    expect(screen.getByText('Capablanca Random')).toBeTruthy();
  });
});
