import { act, fireEvent, render, screen } from '@testing-library/react';
import * as ScreenOrientation from 'expo-screen-orientation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerE2eOnlineGame, type E2eOnlineGameState } from '../../components/devOverlayRegistry';
import { squareToCell } from '../../logic/boardGeometry';
import { applyMove, capablancaFen, parseCapablancaFen } from '../../logic/capablanca';
import { CAPABLANCA_GEOMETRY } from '../../logic/capablancaGame';
import { declaredStyle, setWindowSize } from '../../test/domKit';
import type { MatchFoundPayload } from '../../types/multiplayer';
import OnlineGameScreen from '../OnlineGameScreen';
import SpectatorGameScreen from '../SpectatorGameScreen';

/**
 * Capablanca C6a (command #82), rendered: an ONLINE Capablanca / Capablanca Random game and a spectator of one, in a LANDSCAPE window, with the socket mocked
 * (no server). What is checked: the screen shows the SERVER's FEN (never a position of its own), a move the engine refuses is never sent, a promotion to the
 * Chancellor is sent as "c", a CRC castle is sent king-takes-rook, the result text comes from the server's game_over, a rejoin restores the position, the side
 * and the clocks, and no two regions of the landscape layout overlap. The positions are written as FENs; the ones after a move come from the capablanca engine.
 * Fake timers: no wall clock is read.
 */
vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});
type Handler = (...args: unknown[]) => void;
const sock = vi.hoisted(() => {
  const handlers = new Map<string, Handler[]>();
  const emitted: { event: string; payload: unknown; ack?: (...args: unknown[]) => void }[] = [];
  const fake = {
    connected: true,
    on: (event: string, h: Handler) => handlers.set(event, [...(handlers.get(event) ?? []), h]),
    once: (event: string, h: Handler) => handlers.set(event, [...(handlers.get(event) ?? []), h]),
    off: (event: string, h: Handler) => handlers.set(event, (handlers.get(event) ?? []).filter((x) => x !== h)),
    emit: (event: string, payload: unknown, ack?: (...args: unknown[]) => void) => {
      emitted.push({ event, payload, ack });
    },
    timeout: () => fake,
    disconnect: () => {},
    // (the manager's own events, "reconnect", are kept under an "io:" name)
    io: {
      on: (event: string, h: Handler) => fake.on(`io:${event}`, h),
      off: (event: string, h: Handler) => fake.off(`io:${event}`, h),
    },
  };
  return { handlers, emitted, fake };
});
vi.mock('../../api/socket', () => ({ connectSocket: () => sock.fake, disconnectSocket: () => {}, releaseSocket: () => sock.fake }));
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => {}, getStringAsync: async () => '' }));
vi.mock('react-native-webview', () => ({ WebView: () => null, default: () => null }));
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-font', () => ({ useFonts: () => [true, null], loadAsync: async () => {}, isLoaded: () => true }));
vi.mock('expo-file-system/legacy', () => ({ documentDirectory: '/tmp/', readAsStringAsync: async () => '', writeAsStringAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) }));
vi.mock('@sentry/react-native', () => ({ init: () => {}, captureException: () => {}, captureMessage: () => {}, wrap: (c: unknown) => c, addBreadcrumb: () => {}, setUser: () => {}, setTag: () => {} }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));

const START = 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1';
// OrientationLock values (expo-screen-orientation 58): literals, so a swapped lock is caught
const LANDSCAPE = 5;
const PORTRAIT_UP = 3;

const after = (fen: string, uci: string, variant: 'capablanca' | 'caparandom' = 'capablanca') => capablancaFen(applyMove(parseCapablancaFen(fen), uci), variant);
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
async function play(from: string, to: string, orientation: 'w' | 'b' = 'w'): Promise<void> {
  tap(from, orientation);
  tap(to, orientation);
  await flush(10);
}
function serverSays(event: string, payload: unknown): void {
  act(() => {
    for (const h of sock.handlers.get(event) ?? []) h(payload);
  });
}
const sent = (event: string) => sock.emitted.filter((e) => e.event === event);
function match(over: Partial<MatchFoundPayload> = {}): MatchFoundPayload {
  return {
    roomId: 'room-1',
    color: 'w',
    playerToken: 'tok',
    timeControl: { initialSeconds: 300, incrementSeconds: 0 },
    isCapablanca: true,
    fen: START,
    whiteMs: 300_000,
    blackMs: 300_000,
    ...over,
  } as MatchFoundPayload;
}
function renderOnline(m: MatchFoundPayload, extra: { resume?: boolean; onExit?: () => void } = {}) {
  return render(<OnlineGameScreen authToken="t" match={m} onExit={extra.onExit ?? (() => {})} onAnalyze={() => {}} resume={extra.resume} />);
}
/** The piece the screen DRAWS on a square (its `data-piece`), read from the rendered board: the board's first 80 children are its cells in display order. */
function drawnPiece(square: string, orientation: 'w' | 'b' = 'w'): string | null {
  const cell = squareToCell(CAPABLANCA_GEOMETRY, square, orientation);
  if (cell === null) throw new Error(`not a 10 x 8 square: ${square}`);
  const node = screen.getByTestId('chess-board').children[cell.row * 10 + cell.col];
  return node?.querySelector('[data-piece]')?.getAttribute('data-piece') ?? null;
}
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
const px = (v: string | undefined) => Number.parseFloat(v ?? 'NaN');
function ownBox(testID: string): Box {
  const s = declaredStyle(screen.getByTestId(testID));
  return { x: px(s.left), y: px(s.top), width: px(s.width), height: px(s.height) };
}
function noOverlap(width: number, height: number): void {
  const panel = ownBox('capablanca-panel');
  const inPanel = (id: string): Box => {
    const b = ownBox(id);
    return { x: panel.x + b.x, y: panel.y + b.y, width: b.width, height: b.height };
  };
  const boxes: Record<string, Box> = {
    board: ownBox('capablanca-board-frame'),
    header: inPanel('capablanca-header'),
    clocks: inPanel('capablanca-clocks'),
    captured: inPanel('capablanca-captured'),
    status: inPanel('capablanca-status-box'),
    moveList: inPanel('capablanca-move-list'),
    buttons: inPanel('capablanca-buttons'),
  };
  const names = Object.keys(boxes);
  const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  for (let a = 0; a < names.length; a++) {
    const r = boxes[names[a]];
    expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= width && r.y + r.height <= height, `${names[a]} inside`).toBe(true);
    for (let b = a + 1; b < names.length; b++) expect(overlaps(r, boxes[names[b]]), `${names[a]} x ${names[b]}`).toBe(false);
  }
}

describe('Online Capablanca, rendered (socket mocked)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    sock.handlers.clear();
    sock.emitted.length = 0;
    vi.mocked(ScreenOrientation.lockAsync).mockClear();
    setWindowSize(800, 360);
  });
  afterEach(() => {
    vi.useRealTimers();
    setWindowSize(412, 915);
  });

  it('opens in landscape (lock), lays out without overlap at 640 x 360 and 800 x 360, and locks portrait again on leaving', async () => {
    const view = renderOnline(match());
    await flush(10);
    expect(vi.mocked(ScreenOrientation.lockAsync).mock.calls.map((c) => c[0])).toEqual([LANDSCAPE]);
    expect(screen.getByTestId('capablanca-landscape')).toBeTruthy();
    noOverlap(800, 360);
    setWindowSize(640, 360);
    await flush(10);
    noOverlap(640, 360);
    expect(screen.getByText('You (White): 5:00')).toBeTruthy();
    expect(screen.getByText('Opponent (Black): 5:00')).toBeTruthy();
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Your turn');
    view.unmount();
    await flush(10);
    expect(vi.mocked(ScreenOrientation.lockAsync).mock.calls.map((c) => c[0])).toEqual([LANDSCAPE, PORTRAIT_UP]);
  });

  it('a legal move is sent as from + to; the SERVER`s answer is the position shown; the opponent`s move comes from the server', async () => {
    renderOnline(match());
    await flush(10);
    await play('e2', 'e4');
    const moves = sent('make_move');
    expect(moves.map((m) => m.payload)).toEqual([{ roomId: 'room-1', from: 'e2', to: 'e4' }]);
    const afterE4 = after(START, 'e2e4');
    act(() => moves[0].ack!(null, { ok: true, fen: afterE4, san: 'e4', turn: 'b', whiteMs: 299_000, blackMs: 300_000 }));
    await flush(10);
    expect(screen.getByTestId('movelist-san-0').textContent).toBe('e4');
    expect(screen.getByTestId('capablanca-status').textContent).toBe("Opponent's turn");
    // the opponent's move: the screen draws the FEN the server sent
    const afterE5 = after(afterE4, 'e7e5');
    serverSays('opponent_move', { from: 'e7', to: 'e5', san: 'e5', fen: afterE5, turn: 'w', whiteMs: 299_000, blackMs: 298_000 });
    await flush(10);
    expect(screen.getByTestId('movelist-san-1').textContent).toBe('e5');
    expect(drawnPiece('e5')).not.toBeNull();
    expect(drawnPiece('e7')).toBeNull();
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Your turn');
  });

  it('an illegal move is never sent, and a move the server refuses is taken back with its reason', async () => {
    renderOnline(match());
    await flush(10);
    await play('e2', 'e6'); // three squares: not a move
    await play('a1', 'a3'); // through its own pawn
    expect(sent('make_move')).toEqual([]);
    await play('d2', 'd4');
    const [m] = sent('make_move');
    act(() => m.ack!(null, { ok: false, error: 'Not your turn' }));
    await flush(10);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Not your turn');
    expect(screen.queryByTestId('movelist-san-0')).toBeNull();
    expect(drawnPiece('d4')).toBeNull();
    expect(drawnPiece('d2')).not.toBeNull();
  });

  it('a promotion to the Chancellor is sent as "c"', async () => {
    const fen = '6k3/1P8/10/10/10/10/10/6K3 w - - 0 1';
    renderOnline(match({ fen }));
    await flush(10);
    tap('b7');
    tap('b8');
    await flush(10);
    fireEvent.click(screen.getByLabelText('Promote to Chancellor'));
    await flush(10);
    expect(sent('make_move').map((m) => m.payload)).toEqual([{ roomId: 'room-1', from: 'b7', to: 'b8', promotion: 'c' }]);
    expect(screen.getByTestId('movelist-san-0').textContent).toBe('b8=C+');
  });

  it('Capablanca Random: a castle that shares its squares with a king step is sent king-takes-rook (h1 -> j1)', async () => {
    const fen = '4k5/10/10/10/10/10/10/R6K1R w JA - 0 1';
    renderOnline(match({ isCapablanca: false, isCapablancaRandom: true, fen }));
    await flush(10);
    await play('h1', 'j1');
    expect(sent('make_move').map((m) => m.payload)).toEqual([{ roomId: 'room-1', from: 'h1', to: 'j1' }]);
    expect(screen.getByTestId('movelist-san-0').textContent).toBe('O-O');
  });

  it('the result is the server`s game_over: status text, the board stops, "Back to menu" leaves', async () => {
    const onExit = vi.fn();
    renderOnline(match(), { onExit });
    await flush(10);
    serverSays('game_over', { winner: 'b', reason: 'resignation' });
    await flush(10);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('You lost by Resignation');
    await play('e2', 'e4');
    expect(sent('make_move')).toEqual([]);
    fireEvent.click(screen.getByText('Back to menu'));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('rejoin (app killed and reopened): the server`s position, side, clocks and move list come back, in landscape; the CRC start is the server`s', async () => {
    const crcStart = 'r7kr/pppppppppp/10/10/10/10/PPPPPPPPPP/R7KR w JAja - 0 1';
    const f1 = after(crcStart, 'a2a4', 'caparandom');
    const f2 = after(f1, 'j7j5', 'caparandom');
    renderOnline(match({ color: 'b', isCapablanca: false, isCapablancaRandom: true, fen: crcStart }), { resume: true });
    await flush(10);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('Reconnecting...');
    const [rejoin] = sent('rejoin_game');
    expect(rejoin.payload).toEqual({ roomId: 'room-1', playerToken: 'tok' });
    act(() =>
      rejoin.ack!({
        ok: true,
        state: {
          fen: f2,
          initialFen: crcStart,
          turn: 'w',
          color: 'b',
          timeControl: { initialSeconds: 300, incrementSeconds: 0 },
          whiteMs: 250_000,
          blackMs: 7_400,
          moves: [
            { from: 'a2', to: 'a4', san: 'a4' },
            { from: 'j7', to: 'j5', san: 'j5' },
          ],
          isCapablancaRandom: true,
          opponentConnected: true,
        },
      }),
    );
    await flush(10);
    expect(screen.getByTestId('capablanca-landscape')).toBeTruthy();
    expect(screen.getByTestId('movelist-san-1').textContent).toBe('j5');
    expect(screen.getByTestId('capablanca-status').textContent).toBe("Opponent's turn");
    expect(screen.getByText('Opponent (White): 4:10')).toBeTruthy();
    expect(screen.getByText('You (Black): 0:07.4')).toBeTruthy();
    // the black player sees the board Black's way up
    expect(drawnPiece('j5', 'b')).not.toBeNull();
    expect(drawnPiece('j7', 'b')).toBeNull();
    expect(drawnPiece('a4', 'b')).not.toBeNull();
  });

  // Command #84c: an opponent move emitted around the rejoin. The server seats the new socket and answers with a snapshot in one step (rooms.rejoin), so a move is either IN the snapshot
  // or arrives as an opponent_move AFTER the ack on the same socket; both must end on the server's position, whatever the renderer did in between.
  describe('an opponent move around the rejoin (command #84c)', () => {
    const F1 = after(START, 'e2e4');
    const F2 = after(F1, 'd7d5');
    const F3 = after(F2, 'e4d5');
    const E4 = { from: 'e2', to: 'e4', san: 'e4' };
    const D5 = { from: 'd7', to: 'd5', san: 'd5' };
    const TAKES = { from: 'e4', to: 'd5', san: 'exd5' };
    const snapshot = (fen: string, turn: 'w' | 'b', moves: unknown[]) => ({
      ok: true,
      state: { fen, turn, color: 'b', timeControl: { initialSeconds: 300, incrementSeconds: 0 }, whiteMs: 250_000, blackMs: 240_000, moves, isCapablanca: true, opponentConnected: true },
    });
    const takesPayload = { ...TAKES, fen: F3, turn: 'b', whiteMs: 249_000, blackMs: 240_000 };
    const expectServerPosition = () => {
      expect([0, 1, 2].map((i) => screen.getByTestId(`movelist-san-${i}`).textContent)).toEqual(['e4', 'd5', 'exd5']);
      expect(screen.queryByTestId('movelist-san-3')).toBeNull();
      expect(drawnPiece('e4', 'b')).toBeNull();
      expect(drawnPiece('d5', 'b')).toBe('wp');
      expect(screen.getByTestId('capablanca-status').textContent).toBe('Your turn');
      expect(screen.getByTestId('capablanca-captured-top').textContent).toContain('+1'); // White (the opponent, on top) has taken the pawn
    };

    it('BEFORE the ack: the move is in the snapshot', async () => {
      renderOnline(match({ color: 'b' }), { resume: true });
      await flush(10);
      act(() => sent('rejoin_game')[0].ack!(snapshot(F3, 'b', [E4, D5, TAKES])));
      await flush(10);
      expectServerPosition();
    });

    it('DURING: the ack and the move arrive back to back, before the screen has drawn the snapshot', async () => {
      renderOnline(match({ color: 'b' }), { resume: true });
      await flush(10);
      act(() => {
        sent('rejoin_game')[0].ack!(snapshot(F2, 'w', [E4, D5]));
        for (const h of sock.handlers.get('opponent_move') ?? []) h(takesPayload);
      });
      await flush(10);
      expectServerPosition();
    });

    it('the end-to-end build is told the start FEN and every applied ply, across the rejoin (scripts/android/lib/plyCompare.mjs reads it)', async () => {
      const reports: E2eOnlineGameState[] = [];
      registerE2eOnlineGame((game) => reports.push(game));
      try {
        renderOnline(match({ color: 'b' }), { resume: true });
        await flush(10);
        expect(reports.at(-1)).toMatchObject({ connected: false, startFen: START, fen: START, moves: [] });
        act(() => sent('rejoin_game')[0].ack!(snapshot(F2, 'w', [E4, D5])));
        await flush(1000);
        serverSays('opponent_move', takesPayload);
        await flush(10);
        const last = reports.at(-1)!;
        expect(last).toMatchObject({ connected: true, startFen: START, fen: F3 });
        expect(last.moves.map((m) => [m.ply, m.san, m.fen])).toEqual([
          [1, 'e4', F1],
          [2, 'd5', F2],
          [3, 'exd5', F3],
        ]);
        expect(last.moves[2].at - last.moves[1].at).toBe(1000); // (the instant each move was first applied, on the fake clock)
      } finally {
        registerE2eOnlineGame(null);
      }
    });

    it('AFTER: the move arrives once the snapshot is drawn', async () => {
      renderOnline(match({ color: 'b' }), { resume: true });
      await flush(10);
      act(() => sent('rejoin_game')[0].ack!(snapshot(F2, 'w', [E4, D5])));
      await flush(10);
      expect(screen.getByTestId('capablanca-status').textContent).toBe("Opponent's turn");
      serverSays('opponent_move', takesPayload);
      await flush(10);
      expectServerPosition();
    });

    it('the connection drops with the phone`s own move unanswered: the server had it (and the reply), so the snapshot brings both back', async () => {
      renderOnline(match({ color: 'b', fen: F1 }));
      await flush(10);
      await play('d7', 'd5', 'b');
      const [mine] = sent('make_move');
      // socket.io-client fails the unanswered ack when the socket closes, then says "disconnect"
      act(() => {
        mine.ack!(new Error('socket has been disconnected'));
        for (const h of sock.handlers.get('disconnect') ?? []) h('transport close');
      });
      await flush(10);
      expect(screen.getByTestId('capablanca-status').textContent).toBe('Reconnecting...');
      act(() => {
        for (const h of sock.handlers.get('io:reconnect') ?? []) h();
      });
      act(() => sent('rejoin_game')[0].ack!({ ...snapshot(F3, 'b', [E4, D5, TAKES]), state: { ...snapshot(F3, 'b', [E4, D5, TAKES]).state, initialFen: START } }));
      await flush(10_000); // (past the 8 s answer limit of make_move)
      expect(drawnPiece('d5', 'b')).toBe('wp');
      expect(screen.getByTestId('movelist-san-2').textContent).toBe('exd5');
    });
  });
});

describe('Spectating a Capablanca game, rendered (socket mocked)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    sock.handlers.clear();
    sock.emitted.length = 0;
    vi.mocked(ScreenOrientation.lockAsync).mockClear();
    setWindowSize(800, 360);
  });
  afterEach(() => {
    vi.useRealTimers();
    setWindowSize(412, 915);
  });

  it('shows the server`s position and moves in landscape, follows a spectator_move, the captured row and the result', async () => {
    const f1 = after(START, 'e2e4');
    const f2 = after(f1, 'f7f5');
    render(<SpectatorGameScreen authToken={null} roomId="room-1" whiteUsername="alice" blackUsername="bob" onExit={() => {}} />);
    await flush(10);
    const [spectate] = sent('spectate_game');
    act(() =>
      spectate.ack!(null, {
        ok: true,
        state: {
          fen: f2,
          turn: 'w',
          timeControl: { initialSeconds: 300, incrementSeconds: 0 },
          whiteMs: 300_000,
          blackMs: 300_000,
          moves: [
            { from: 'e2', to: 'e4', san: 'e4' },
            { from: 'f7', to: 'f5', san: 'f5' },
          ],
          isCapablanca: true,
        },
      }),
    );
    await flush(10);
    expect(vi.mocked(ScreenOrientation.lockAsync).mock.calls.map((c) => c[0])).toEqual([LANDSCAPE]);
    noOverlap(800, 360);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('alice to move');
    expect(drawnPiece('f5')).not.toBeNull();
    const f3 = after(f2, 'e4f5');
    serverSays('spectator_move', { from: 'e4', to: 'f5', san: 'exf5', fen: f3, turn: 'b', whiteMs: 299_000, blackMs: 300_000 });
    await flush(10);
    expect(screen.getByTestId('movelist-san-2').textContent).toBe('exf5');
    expect(screen.getByTestId('capablanca-captured-bottom').textContent).toContain('+1');
    expect(drawnPiece('e4')).toBeNull();
    serverSays('game_over', { winner: 'w', reason: 'checkmate' });
    await flush(10);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('alice won by Checkmate');
  });
});
