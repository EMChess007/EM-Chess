import { act, fireEvent, render, screen } from '@testing-library/react';
import { AppState } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { squareToCell } from '../../logic/boardGeometry';
import { CAPABLANCA_GEOMETRY } from '../../logic/capablancaGame';
import { capablancaLandscapeLayout } from '../../logic/capablancaLandscapeLayout';
import { clearDiagnosticLog, getDiagnosticLog } from '../../logic/diagnosticLog';
import { landscapeHolderCount, lockLandscape, restorePortraitAtLaunch } from '../../logic/screenOrientationLock';
import { declaredStyle, setWindowSize } from '../../test/domKit';
import LocalGameScreen from '../LocalGameScreen';

/**
 * Capablanca C3 (command #78), rendered: the Capablanca game in a LANDSCAPE window. Every region (board, header, clocks, status, move list, buttons) is read back
 * from the RENDERED styles (react-native-web: the absolute rectangle the screen gave it) and checked against the window: inside it, no two overlapping, the move list
 * a scroll view that keeps its height when the game grows. The square is compared with the layout model (logic/capablancaLandscapeLayout.ts), never recomputed here.
 * The orientation lock is the mocked expo-screen-orientation of domSetup.ts: landscape on open, portrait on close, nothing on a rematch, landscape again on foreground.
 * Fake timers: no wall clock is read.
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
// the windows the command names, and a tablet in landscape
const SIZES = [
  { width: 640, height: 360 },
  { width: 732, height: 412 },
  { width: 800, height: 360 },
  { width: 915, height: 412 },
  { width: 1280, height: 800 },
];
// OrientationLock values (expo-screen-orientation 58, ScreenOrientation.types): literals, so a swapped lock is caught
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
function tap(square: string): void {
  const cell = squareToCell(CAPABLANCA_GEOMETRY, square, 'w');
  if (cell === null) throw new Error(`not a 10 x 8 square: ${square}`);
  const gestures = (globalThis as unknown as { __boardGestures: { onTap: (c: { row: number; col: number }) => void } }).__boardGestures;
  act(() => gestures.onTap(cell));
}
async function play(from: string, to: string): Promise<void> {
  tap(from);
  tap(to);
  await flush(10);
}
const px = (v: string | undefined): number => {
  if (v === undefined) throw new Error('no such style');
  return Number.parseFloat(v);
};
/** The rendered rectangle of an absolutely placed element, relative to its parent's origin. */
function ownBox(testID: string): Box {
  const s = declaredStyle(screen.getByTestId(testID));
  expect(s.position).toBe('absolute');
  return { x: px(s.left), y: px(s.top), width: px(s.width), height: px(s.height) };
}
/** The panel's sections are placed inside the panel: their window rectangle adds the panel's own place. */
function sectionBoxes(): Record<string, Box> {
  const panel = ownBox('capablanca-panel');
  const inPanel = (id: string): Box => {
    const b = ownBox(id);
    return { x: panel.x + b.x, y: panel.y + b.y, width: b.width, height: b.height };
  };
  return {
    board: ownBox('capablanca-board-frame'),
    header: inPanel('capablanca-header'),
    clocks: inPanel('capablanca-clocks'),
    captured: inPanel('capablanca-captured'),
    status: inPanel('capablanca-status-box'),
    moveList: inPanel('capablanca-move-list'),
    buttons: inPanel('capablanca-buttons'),
  };
}
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function renderGame(props: Partial<Parameters<typeof LocalGameScreen>[0]> = {}) {
  return render(<LocalGameScreen timeControl={TIME} capablanca="capablanca" authToken={null} onExit={() => {}} onAnalyze={() => {}} {...props} />);
}

describe('Capablanca in landscape, rendered', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    vi.mocked(ScreenOrientation.lockAsync).mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    setWindowSize(412, 915);
  });

  for (const size of SIZES) {
    it(`${size.width} x ${size.height}: board, header, clocks, status, move list and buttons lie inside the window and never overlap; the board fills the height`, async () => {
      setWindowSize(size.width, size.height);
      renderGame();
      await flush(10);
      expect(screen.getByTestId('capablanca-landscape')).toBeTruthy();
      const boxes = sectionBoxes();
      const names = Object.keys(boxes);
      for (let a = 0; a < names.length; a++) {
        const r = boxes[names[a]];
        expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= size.width && r.y + r.height <= size.height, `${names[a]} inside ${JSON.stringify(r)}`).toBe(true);
        for (let b = a + 1; b < names.length; b++) expect(overlaps(r, boxes[names[b]]), `${names[a]} x ${names[b]}`).toBe(false);
      }
      // the drawn grid is the model's square x 10 by x 8, and the height is used: less than one square plus the margins is left over
      const model = capablancaLandscapeLayout(size, { top: 0, bottom: 0, left: 0, right: 0 });
      const grid = declaredStyle(screen.getByTestId('chess-board'));
      expect([px(grid.width), px(grid.height)]).toEqual([model.squareSize * 10, model.squareSize * 8]);
      expect(boxes.board.width).toBe(model.squareSize * 10 + 4);
      if (!model.scroll && model.squareSize === Math.floor((size.height - 20) / 8)) expect(size.height - boxes.board.height).toBeLessThan(model.squareSize + 16 + 4);
      // no 400 dp cap here: the board is wider than 400 dp on every one of these windows but the smallest
      if (size.width >= 732) expect(px(grid.width)).toBeGreaterThan(400);
      // the clocks, the status, the six buttons are there; the side to move is the highlighted clock
      expect(screen.getByText('White: 5:00')).toBeTruthy();
      expect(screen.getByText('Black: 5:00')).toBeTruthy();
      expect(screen.getByTestId('capablanca-status').textContent).toBe('White to move');
      for (const label of ['Flip', 'Rules', 'Undo', 'Resign', 'Draw', 'New Game']) expect(screen.getByText(label)).toBeTruthy();
    });
  }

  it('captured pieces and "+N" sit in the panel under the taker\'s clock (an archbishop counts 7), and the regions still never overlap (640 x 360)', async () => {
    setWindowSize(640, 360);
    // White's knight on h3 can take Black's archbishop on g5 (A = 7 points, CAPABLANCA_SPEC.md "Captured pieces and material").
    renderGame({ initialFen: 'rn1bqkbcnr/pppppppppp/10/6a3/10/7N2/PPPPPPPPPP/RNABQKBC1R w KQkq - 0 1' });
    await flush(10);
    const before = sectionBoxes();
    await play('h3', 'g5');
    expect(screen.getByTestId('movelist-san-0').textContent).toBe('Nxg5');
    // the board is White's way up: Black's clock on top (left cell), White's at the bottom (right cell); White took the archbishop
    const bottom = screen.getByTestId('capablanca-captured-bottom');
    expect(bottom.querySelector('[aria-label="captured black a"]')).not.toBeNull();
    expect(bottom.textContent).toContain('+7');
    expect(screen.getByTestId('capablanca-captured-top').textContent).toBe('');
    // a long row scrolls sideways inside its cell (react-native-web: an element that scrolls on its own axis) instead of growing over the status line
    expect(declaredStyle(bottom)['overflow-x'] ?? declaredStyle(bottom).overflow).toMatch(/auto|scroll/);
    const after = sectionBoxes();
    expect(after).toEqual(before);
    const names = Object.keys(after);
    for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) expect(overlaps(after[names[a]], after[names[b]]), `${names[a]} x ${names[b]}`).toBe(false);
  });

  it('a long move list scrolls inside its rectangle instead of growing (20 plies at 640 x 360)', async () => {
    setWindowSize(640, 360);
    renderGame();
    await flush(10);
    const before = sectionBoxes();
    for (const f of 'abcdefghij') {
      await play(`${f}2`, `${f}3`);
      await play(`${f}7`, `${f}6`);
    }
    expect(screen.getByTestId('movelist-san-19').textContent).toBe('j6');
    const after = sectionBoxes();
    expect(after).toEqual(before);
    // the list is a scroll view (react-native-web: an element that scrolls on its own axis) inside the fixed rectangle
    const scroller = declaredStyle(screen.getByTestId('capablanca-move-scroll'));
    expect(scroller['overflow-y'] ?? scroller.overflow).toMatch(/auto|scroll/);
  });

  it('the promotion picker (six pieces) fits the landscape window', async () => {
    setWindowSize(640, 360);
    renderGame({ initialFen: '9k/6P1pp/10/10/10/10/10/5K3R w - - 0 1' });
    await flush(10);
    tap('g7');
    tap('g8');
    await flush(10);
    const buttons = ['Queen', 'Rook', 'Bishop', 'Knight', 'Archbishop', 'Chancellor'].map((label) => screen.getByLabelText(`Promote to ${label}`));
    const side = px(declaredStyle(buttons[0]).width);
    expect(side).toBe(capablancaLandscapeLayout({ width: 640, height: 360 }, { top: 0, bottom: 0, left: 0, right: 0 }).squareSize * 1.15);
    // one row of six (8 dp gaps, 12 dp padding each side) fits the width, and the title + row + padding fit the height
    expect(6 * side + 5 * 8 + 24).toBeLessThanOrEqual(640);
    expect(10 + 18 + 8 + side + 10).toBeLessThanOrEqual(360);
    fireEvent.click(screen.getByLabelText('Promote to Archbishop'));
    await flush(10);
    expect(screen.getByText('g8=A')).toBeTruthy();
  });

  it('the rules sheet opens over the landscape game and scrolls inside the window', async () => {
    setWindowSize(640, 360);
    renderGame();
    await flush(10);
    fireEvent.click(screen.getByText('Rules'));
    await flush(10);
    const close = screen.getByText('Close');
    expect(close).toBeTruthy();
    const sheet = close.closest('[aria-label]') as HTMLElement;
    expect(declaredStyle(sheet)['max-height']).toBe('100%');
    fireEvent.click(close);
    await flush(10);
    expect(screen.queryByText('Close')).toBeNull();
  });

  it('a portrait window keeps the portrait layout (before the lock has turned the window, or a refused lock)', async () => {
    setWindowSize(412, 915);
    renderGame();
    await flush(10);
    expect(screen.queryByTestId('capablanca-landscape')).toBeNull();
    expect(screen.getByTestId('capablanca-new-game')).toBeTruthy();
  });
});

describe('Capablanca orientation lock (expo-screen-orientation mocked)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    vi.mocked(ScreenOrientation.lockAsync).mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const calls = () => vi.mocked(ScreenOrientation.lockAsync).mock.calls.map((c) => c[0]);

  it('locks landscape when the game opens and gives portrait back when it closes (Menu / back / a navigation reset unmount it)', async () => {
    const view = renderGame();
    await flush(10);
    expect(calls()).toEqual([LANDSCAPE]);
    expect(landscapeHolderCount()).toBe(1);
    view.unmount();
    await flush(10);
    expect(calls()).toEqual([LANDSCAPE, PORTRAIT_UP]);
    expect(landscapeHolderCount()).toBe(0);
  });

  it('a rematch keeps the screen (and landscape): no portrait lock', async () => {
    setWindowSize(800, 360);
    const view = renderGame();
    await flush(10);
    fireEvent.click(screen.getByText('New Game'));
    await flush(10);
    expect(calls()).toEqual([LANDSCAPE]);
    view.unmount();
    await flush(10);
    setWindowSize(412, 915);
  });

  it('back from the background: landscape again', async () => {
    const listeners: ((s: string) => void)[] = [];
    const spy = vi.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, fn: (s: string) => void) => {
      listeners.push(fn);
      return { remove: () => {} };
    }) as never);
    const view = renderGame();
    await flush(10);
    act(() => listeners.forEach((fn) => fn('background')));
    act(() => listeners.forEach((fn) => fn('active')));
    await flush(10);
    expect(calls()).toEqual([LANDSCAPE, LANDSCAPE]);
    view.unmount();
    await flush(10);
    spy.mockRestore();
  });

  it('App start restores portrait (a crash or reload kept the last orientation), but not under an open landscape screen', async () => {
    await act(async () => {
      await restorePortraitAtLaunch();
    });
    expect(calls()).toEqual([PORTRAIT_UP]);
    const view = renderGame();
    await flush(10);
    await act(async () => {
      await restorePortraitAtLaunch();
    });
    expect(calls()).toEqual([PORTRAIT_UP, LANDSCAPE]);
    view.unmount();
    await flush(10);
  });

  it('a refused lock is logged and the game goes on', async () => {
    vi.mocked(ScreenOrientation.lockAsync).mockRejectedValueOnce(new Error('denied'));
    const view = renderGame();
    await flush(10);
    expect(screen.getByTestId('capablanca-status').textContent).toBe('White to move');
    view.unmount();
    await flush(10);
  });
});

// Command #78b: the release APK stayed at rotation 0 and the app logged nothing about its lock. Every request, its outcome and what the native side and the
// window say once it settled now go to Diagnostics, in the order they happened (the Android run prints that log on a failure).
describe('Capablanca orientation lock: the evidence in Diagnostics (command #78b)', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    vi.mocked(ScreenOrientation.lockAsync).mockClear();
    vi.mocked(ScreenOrientation.getOrientationAsync).mockClear();
    await clearDiagnosticLog();
  });
  afterEach(() => {
    setWindowSize(412, 915);
    vi.useRealTimers();
  });
  // the log lines without their timestamp, only the orientation ones
  const orientationLines = () =>
    getDiagnosticLog()
      .map((line) => line.slice(line.indexOf(' ') + 1))
      .filter((line) => line.startsWith('[orientation]'));

  it('open: the window, the request, then "applied" with the native orientation and the window; close: the portrait request and its outcome', async () => {
    setWindowSize(412, 915);
    const view = renderGame();
    await flush(10);
    expect(orientationLines()).toEqual([
      '[orientation] window 412x915 portrait (Capablanca game open)',
      '[orientation] landscape lock requested (OrientationLock 5)',
      '[orientation] landscape lock applied; native orientation PORTRAIT_UP (1); window 412x915 portrait',
    ]);
    // the rotation arrives AFTER the lock resolved: the window the screen then gets is logged too
    setWindowSize(915, 412);
    await flush(10);
    expect(orientationLines().slice(3)).toEqual(['[orientation] window 915x412 landscape (Capablanca game open)']);
    view.unmount();
    await flush(10);
    expect(orientationLines().slice(4)).toEqual([
      '[orientation] portrait lock requested (OrientationLock 3)',
      '[orientation] portrait lock applied; native orientation PORTRAIT_UP (1); window 915x412 landscape',
    ]);
  });

  it('a refused lock logs the error, reads nothing more, and the next lock in the queue still runs', async () => {
    vi.mocked(ScreenOrientation.lockAsync).mockRejectedValueOnce(new Error('denied'));
    const view = renderGame();
    await flush(10);
    view.unmount();
    await flush(10);
    expect(orientationLines()).toEqual([
      '[orientation] window 412x915 portrait (Capablanca game open)',
      '[orientation] landscape lock requested (OrientationLock 5)',
      '[orientation] landscape lock refused: denied',
      '[orientation] portrait lock requested (OrientationLock 3)',
      '[orientation] portrait lock applied; native orientation PORTRAIT_UP (1); window 412x915 portrait',
    ]);
    expect(vi.mocked(ScreenOrientation.getOrientationAsync).mock.calls.length).toBe(1);
  });

  it('a native orientation the app cannot read is logged as such, the lock still counts as applied', async () => {
    vi.mocked(ScreenOrientation.getOrientationAsync).mockRejectedValueOnce(new Error('no activity'));
    vi.mocked(ScreenOrientation.getOrientationAsync).mockResolvedValueOnce(4);
    await act(async () => {
      await restorePortraitAtLaunch();
      await lockLandscape();
    });
    expect(orientationLines()).toEqual([
      '[orientation] portrait lock requested (OrientationLock 3)',
      '[orientation] portrait lock applied; native orientation unreadable: no activity; window 412x915 portrait',
      '[orientation] landscape lock requested (OrientationLock 5)',
      '[orientation] landscape lock applied; native orientation LANDSCAPE_RIGHT (4); window 412x915 portrait',
    ]);
  });
});
