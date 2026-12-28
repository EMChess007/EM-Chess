import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Platform } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MultiSeatBoard from '../../components/MultiSeatBoard';
import { cellName, findMove, geometryForSeats, legalMoves, moveText, playMove, removeSeat, startGame, type MultiSeatState, type SeatCount } from '../../logic/multiSeat';
import { AVAILABLE_BOARD_THEMES } from '../../logic/boardThemes';
import { setActiveBoardTheme, setActivePieceTheme } from '../../logic/themeSettings';
import { cellOf, fireMouse, fireTouch } from '../../test/domKit';
import DiagnosticLogsScreen from '../DiagnosticLogsScreen';
import MultiSeatPreviewScreen from '../MultiSeatPreviewScreen';

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('@sentry/react-native', () => ({ addBreadcrumb: vi.fn() }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));

/**
 * THE 3-PLAYER BOARD PREVIEW, RENDERED (command #88): the real screen, engine and touch layer. A finger goes where the board DRAWS a cell (the corners of the rendered polygon), so a hit test
 * that disagreed with the drawing would fail here for every seat at the bottom.
 */
const BOARD = { left: 13, top: 200 };
const platform = Platform as { OS: string };
const realOS = platform.OS;

afterEach(async () => {
  cleanup();
  platform.OS = realOS;
  await setActivePieceTheme('default');
  await setActiveBoardTheme('default');
});

const board = (): HTMLElement => {
  const element = screen.getByTestId('multi-seat-board');
  Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => ({ left: BOARD.left, top: BOARD.top }) });
  return element;
};
const polygons = (): { points: string; fill: string }[] =>
  Array.from(screen.getByTestId('multi-seat-board').querySelector('[data-svg="Svg"]')!.querySelectorAll('[data-svg="Polygon"]'), (el) => JSON.parse(el.getAttribute('data-props')!) as { points: string; fill: string });
const nameIndex = (name: string): number => Number(name[0]) * 32 + (Number(name[2]) - 1) * 8 + 'abcdefgh'.indexOf(name[1]);

/** The middle of a cell as drawn, in the board's frame. */
function middleOf(name: string): { x: number; y: number } {
  const corners = polygons()[nameIndex(name)].points.split(' ').map((pair) => pair.split(',').map(Number));
  return { x: corners.reduce((sum, [x]) => sum + x, 0) / 4, y: corners.reduce((sum, [, y]) => sum + y, 0) / 4 };
}
const pageOf = (name: string) => ({ x: BOARD.left + middleOf(name).x, y: BOARD.top + middleOf(name).y });

function tap(name: string): void {
  const point = pageOf(name);
  fireTouch('touchstart', board(), [{ id: 0, ...point }]);
  fireTouch('touchend', board(), [{ id: 0, ...point }]);
}
function drag(from: string, to: string): void {
  fireTouch('touchstart', board(), [{ id: 0, ...pageOf(from) }]);
  fireTouch('touchmove', board(), [{ id: 0, ...pageOf(to) }]);
  fireTouch('touchend', board(), [{ id: 0, ...pageOf(to) }]);
}
/** The cells offered as targets, sorted. */
const offered = (): string[] => screen.queryAllByLabelText(/can move here/).map((el) => el.getAttribute('aria-label')!.slice(0, 3)).sort();
const targetsOf = (state: MultiSeatState, from: string): string[] => legalMoves(state).map(moveText).filter((text) => text.startsWith(from)).map((text) => text.slice(4, 7)).sort();
const moves = () => screen.getByTestId('multi-seat-moves').textContent;
const status = () => screen.getByTestId('multi-seat-status').textContent;
const pieceOn = (name: string) => cellOf(name).querySelector('[data-seat-piece]')?.getAttribute('data-seat-piece') ?? null;
const show = () => render(<MultiSeatPreviewScreen onBack={() => undefined} />);
const load = (label: string) => fireEvent.click(screen.getByText(label));

describe('the preview', () => {
  it('opens from Diagnostics', () => {
    const open = vi.fn();
    render(<DiagnosticLogsScreen onBack={() => undefined} onOpenPieceGallery={() => undefined} onOpenMultiSeatPreview={open} />);
    fireEvent.click(screen.getByText('Multi-player boards'));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('shows the start position: 96 cells, 48 pieces, each where the engine has it', () => {
    show();
    expect(polygons()).toHaveLength(96);
    const letters = ['', 'p', 'n', 'b', 'r', 'q', 'k'];
    startGame(3).cells.forEach((piece, cell) => expect(pieceOn(cellName(cell)), cellName(cell)).toBe(piece === 0 ? null : `${piece >> 3}:${letters[piece & 7]}`));
    expect(cellOf('0e1').getAttribute('aria-label')).toBe('0e1, Red king');
    expect(status()).toBe('Red to move (seat 0)');
    expect(moves()).toBe('None yet');
  });

  it.each([0, 1, 2])('seen from seat %i: tap 0e2, its two targets are offered, tap 0e4 plays it', (seat) => {
    show();
    fireEvent.click(screen.getByTestId(`view-seat-${seat}`));
    tap('0e2');
    expect(offered()).toEqual(['0e3', '0e4']);
    expect(polygons()[nameIndex('0e2')].fill).toBe('#a2d149');
    tap('0e4');
    expect(moves()).toBe('0e2-0e4');
    expect(status()).toBe('Blue to move (seat 1)');
    expect(pieceOn('0e4')).toBe('0:p');
    expect(pieceOn('0e2')).toBeNull();
    expect(offered()).toEqual([]);
    expect(polygons().flatMap(({ fill }, cell) => (fill === '#f7ec74' ? [cellName(cell)] : []))).toEqual(['0e2', '0e4']);
  });

  it('the turn goes round the three seats, by dragging: a knight, then a pawn of each neighbour', () => {
    show();
    drag('0g1', '0f3');
    expect(pieceOn('0f3')).toBe('0:n');
    expect(status()).toBe('Blue to move (seat 1)');
    drag('1d2', '1d4');
    expect(status()).toBe('Yellow to move (seat 2)');
    drag('2b1', '2c3');
    expect(status()).toBe('Red to move (seat 0)');
    expect(moves()).toBe('0g1-0f3  1d2-1d4  2b1-2c3');
  });

  it('while a piece is dragged it follows the finger and its cell keeps a ghost; dropped on an illegal cell it stays selected, outside the board too', () => {
    show();
    fireTouch('touchstart', board(), [{ id: 0, ...pageOf('0g1') }]);
    expect(screen.queryByTestId('dragged-piece')).toBeNull();
    fireTouch('touchmove', board(), [{ id: 0, ...pageOf('0h3') }]);
    expect(screen.getByTestId('dragged-piece').querySelector('[data-seat-piece]')?.getAttribute('data-seat-piece')).toBe('0:n');
    expect(offered()).toEqual(['0f3', '0h3']);
    fireTouch('touchmove', board(), [{ id: 0, ...pageOf('0e3') }]);
    fireTouch('touchend', board(), [{ id: 0, ...pageOf('0e3') }]);
    expect(screen.queryByTestId('dragged-piece')).toBeNull();
    expect(moves()).toBe('None yet');
    expect(offered()).toEqual(['0f3', '0h3']);
    fireTouch('touchstart', board(), [{ id: 0, ...pageOf('0g1') }]);
    fireTouch('touchmove', board(), [{ id: 0, x: 1, y: 1 }]);
    fireTouch('touchend', board(), [{ id: 0, x: 1, y: 1 }]);
    expect(moves()).toBe('None yet');
  });

  it('a cancelled touch, another seat\'s piece and a drag from an empty cell do nothing; a second tap or a tap elsewhere deselects', () => {
    show();
    fireTouch('touchstart', board(), [{ id: 0, ...pageOf('0g1') }]);
    fireTouch('touchmove', board(), [{ id: 0, ...pageOf('0f3') }]);
    fireTouch('touchcancel', board(), [{ id: 0, ...pageOf('0f3') }]);
    expect(moves()).toBe('None yet');
    drag('0e3', '0e4');
    drag('1e2', '1e4');
    expect(moves()).toBe('None yet');
    tap('0b1');
    expect(offered()).toEqual(['0a3', '0c3']);
    tap('0b1');
    expect(offered()).toEqual([]);
    tap('0b1');
    tap('0d4');
    expect(offered()).toEqual([]);
    tap('1e2');
    expect(offered()).toEqual([]);
  });

  it('a second finger is ignored, and a finger whose lift was never reported does not lock the board', () => {
    show();
    const first = { id: 0, ...pageOf('0e2') };
    const second = { id: 1, ...pageOf('0d2') };
    fireTouch('touchstart', board(), [first]);
    fireTouch('touchstart', board(), [first, second]);
    fireTouch('touchend', board(), [second]);
    expect(offered()).toEqual([]);
    fireTouch('touchend', board(), [first]);
    expect(offered()).toEqual(['0e3', '0e4']);
    fireTouch('touchstart', board(), [{ id: 5, ...pageOf('0a2') }]); // and never lifted
    tap('0d2');
    expect(offered()).toEqual(['0d3', '0d4']);
  });

  it('a lifted finger is not followed by a click of the browser (it cancelled the promotion picker the tap had just opened)', () => {
    show();
    const lifts: boolean[] = [];
    const listen = (event: Event) => lifts.push(event.defaultPrevented);
    document.addEventListener('touchend', listen);
    tap('0e2');
    document.removeEventListener('touchend', listen);
    expect(lifts).toEqual([true]);
  });

  it('a mouse plays too: press, move, release', () => {
    show();
    fireMouse('pointerdown', board(), pageOf('0e2'));
    fireMouse('pointermove', board(), pageOf('0e4'));
    fireMouse('pointerup', board(), pageOf('0e4'));
    expect(moves()).toBe('0e2-0e4');
  });

  it('on a phone the touch lands on the cover, in ITS frame, wherever the page is: tap, and a drag that ends outside the frame of the cover', () => {
    platform.OS = 'android';
    show();
    const touch = (type: 'touchstart' | 'touchmove' | 'touchend', name: string, local = true) => {
      const { x, y } = middleOf(name);
      // The page is somewhere no rectangle on this screen says (a status bar, a scrolled page).
      fireTouch(type, screen.getByTestId('multi-seat-surface'), [{ id: 0, x: x + 777, y: y + 555, locationX: local ? x : 3, locationY: local ? y : 3 }]);
    };
    touch('touchstart', '0e2');
    touch('touchend', '0e2');
    expect(offered()).toEqual(['0e3', '0e4']);
    touch('touchstart', '0g1');
    // Once the finger is over another view the phone's locationX is that view's: only the start is read from it.
    touch('touchmove', '0f3', false);
    touch('touchend', '0f3', false);
    expect(moves()).toBe('0g1-0f3');
  });
});

describe('what only a position shows', () => {
  it('a bishop at the centre: both branches are offered, the cell tapped names the branch, and the line behind it follows', () => {
    show();
    load('Centre');
    tap('0b2');
    expect(offered()).toEqual(expect.arrayContaining(['0d4', '1d4', '1c3', '1b2', '1a1', '2d4', '2c3', '2b2', '2a1']));
    tap('2c3');
    expect(moves()).toBe('0b2-2c3');
    expect(pieceOn('2c3')).toBe('0:b');
    load('Reset');
    expect(moves()).toBe('None yet');
    drag('0b2', '1c3');
    expect(moves()).toBe('0b2-1c3');
  });

  it('a promotion asks for the piece: cancel plays nothing, a choice plays it, by tap and by drag', () => {
    show();
    load('Promotion');
    tap('1b2');
    expect(offered()).toEqual(['1a1', '1b1']);
    tap('1b1');
    expect(moves()).toBe('None yet');
    fireEvent.click(screen.getByLabelText('Cancel promotion'));
    expect(moves()).toBe('None yet');
    // (the picker is still fading out: a late tap on it plays nothing either)
    fireEvent.click(screen.getByLabelText('Promote to Queen'));
    expect(moves()).toBe('None yet');
    expect(offered()).toEqual([]);
    drag('1b2', '1a1');
    fireEvent.click(screen.getByLabelText('Promote to Knight'));
    expect(moves()).toBe('1b2-1a1=N');
    expect(pieceOn('1a1')).toBe('0:n');
    load('Reset');
    tap('1b2');
    tap('1b1');
    fireEvent.click(screen.getByLabelText('Promote to Queen'));
    expect(moves()).toBe('1b2-1b1=Q');
    // the queen now stands next to Blue's king's rank: a check is ringed on that king only
    expect(screen.getAllByTestId('check-ring')).toHaveLength(1);
    expect(cellOf('1e1').getAttribute('aria-label')).toBe('1e1, Blue king, in check');
  });

  it('an eliminated seat turns grey, says so, and can be captured', () => {
    show();
    load('Mate in 1');
    const grey = '#8f8f8f';
    const fillOf = (name: string) => cellOf(name).querySelector('[data-svg="Path"]')?.getAttribute('data-fill');
    expect(fillOf('1g1')).toBe('#1976d2');
    tap('0d1');
    tap('1e1');
    expect(moves()).toBe('0d1-1e1  (Blue is out: checkmate)');
    expect(status()).toBe('Yellow to move (seat 2)');
    for (const name of ['1g1', '1f2', '1g2', '1h2', '1a3']) {
      expect(fillOf(name), name).toBe(grey);
      expect(cellOf(name).getAttribute('aria-label')).toMatch(/^1.., eliminated Blue /);
    }
    expect(fillOf('0g1')).toBe('#d32f2f');
    expect(fillOf('2g1')).toBe('#f9a825');
    tap('2f2');
    tap('2f3');
    tap('1e1');
    expect(offered()).toContain('1g1');
    tap('1g1');
    expect(pieceOn('1g1')).toBe('0:r');
  });
});

describe('the board on its own', () => {
  const props = { viewSeat: 0, width: 385, lastMove: null, onMove: () => undefined };

  it.each([5, 6] as SeatCount[])('%i seats render and play from every seat', (seats) => {
    const start = startGame(seats);
    for (let viewSeat = 0; viewSeat < seats; viewSeat++) {
      const onMove = vi.fn();
      const { unmount } = render(<MultiSeatBoard {...props} state={start} viewSeat={viewSeat} onMove={onMove} />);
      expect(polygons()).toHaveLength(seats * 32);
      expect(document.querySelectorAll('[data-seat-piece]')).toHaveLength(seats * 16);
      tap('0b1');
      expect(offered()).toEqual(targetsOf(start, '0b1'));
      tap('0c3');
      expect(onMove.mock.calls.map(([move]) => moveText(move))).toEqual(['0b1-0c3']);
      unmount();
    }
  });

  it('light and dark come from the board theme, and neighbours over an edge differ', async () => {
    for (const { id, lightColor, darkColor } of AVAILABLE_BOARD_THEMES) {
      await setActiveBoardTheme(id);
      const { unmount } = render(<MultiSeatBoard {...props} state={startGame(3)} />);
      const fills = polygons().map(({ fill }) => fill);
      expect(fills[nameIndex('0a1')]).toBe(darkColor);
      expect(fills[nameIndex('2h1')]).toBe(lightColor);
      geometryForSeats(3).neighbours.forEach((near, cell) => [...near.forward, ...near.right].forEach((other) => expect(fills[other]).not.toBe(fills[cell])));
      unmount();
    }
  });

  it.each(['cburnett', 'merida', 'checkers'])('the image theme %s: its own art on the seat\'s disc, grey once the seat is out', async (theme) => {
    await setActivePieceTheme(theme);
    render(<MultiSeatBoard {...props} state={removeSeat(startGame(3), 1, 'resignation').state} />);
    expect(document.querySelectorAll('[data-seat-piece]')).toHaveLength(48);
    const disc = (name: string) => getComputedStyle(cellOf(name).querySelector('[data-seat-piece]')!).backgroundColor;
    expect([disc('0d1'), disc('1d1'), disc('2d1')]).toEqual(['rgb(211, 47, 47)', 'rgb(143, 143, 143)', 'rgb(249, 168, 37)']);
    for (const name of ['0d1', '1d1', '2d1']) expect(cellOf(name).querySelector('img, [style*="background-image"]'), name).not.toBeNull();
  });

  it('a new position drops the selection made on the old one', () => {
    const start = startGame(3);
    const { rerender } = render(<MultiSeatBoard {...props} state={start} />);
    tap('0e2');
    expect(offered()).toEqual(['0e3', '0e4']);
    rerender(<MultiSeatBoard {...props} state={playMove(start, findMove(start, '0d2-0d4')!).state} />);
    expect(offered()).toEqual([]);
  });
});
