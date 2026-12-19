import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { boardGeometry } from '../../logic/boardGeometry';
import ChessBoard from '../ChessBoard';

/**
 * The 2-player board (Local, Bot, Online, Spectator, Engine vs Engine, Analysis; command #32): the arrow gesture works on ANY turn - `disabled` (the opponent's turn, a spectator, a finished game, a lost
 * connection) gates MOVES, never the gesture - several arrows stay, and they are cleared when the position changes (a move was played) and at no other time. The seam of domSetup.ts hands the test the
 * options the gesture hook was given (what it would call after a real long-press drag).
 */
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
type Options = { enableAnnotations: boolean; onArrow: (a: { row: number; col: number }, b: { row: number; col: number }) => void; onHighlight: (c: { row: number; col: number }) => void };
const options = (): Options => (globalThis as unknown as { __boardGestures: Options }).__boardGestures;
const arrows = (): number => screen.getByTestId('chess-board').querySelectorAll('[data-svg="Polygon"]').length;
const marked = (): number => screen.getByTestId('chess-board').querySelectorAll('[data-svg="Rect"]').length;

describe('2-player board arrows', () => {
  it.each([false, true])('a disabled=%s board takes arrows: several stay, a mark toggles', (disabled) => {
    render(<ChessBoard fen={START} onMove={() => {}} disabled={disabled} enableAnnotations />);
    expect(options().enableAnnotations).toBe(true);
    act(() => options().onArrow({ row: 6, col: 4 }, { row: 4, col: 4 }));
    act(() => options().onArrow({ row: 0, col: 6 }, { row: 2, col: 5 }));
    expect(arrows()).toBe(2);
    act(() => options().onHighlight({ row: 3, col: 3 }));
    expect(marked()).toBe(1);
    act(() => options().onHighlight({ row: 3, col: 3 }));
    expect(marked()).toBe(0);
  });

  it('a board without the flag draws no arrows (puzzles)', () => {
    render(<ChessBoard fen={START} onMove={() => {}} disabled />);
    expect(options().enableAnnotations).toBe(false);
  });

  it('a move (the position changed) clears every arrow and mark; a rerender with the SAME position clears none', () => {
    const { rerender } = render(<ChessBoard fen={START} onMove={() => {}} disabled enableAnnotations />);
    act(() => options().onArrow({ row: 6, col: 4 }, { row: 4, col: 4 }));
    act(() => options().onHighlight({ row: 3, col: 3 }));
    rerender(<ChessBoard fen={START} onMove={() => {}} disabled={false} enableAnnotations />); // the turn changed hands in the screen, the position did not
    expect([arrows(), marked()]).toEqual([1, 1]);
    rerender(<ChessBoard fen={AFTER_E4} onMove={() => {}} disabled enableAnnotations />);
    expect([arrows(), marked()]).toEqual([0, 0]);
  });
});

/**
 * Capablanca C0 (command #74): the board takes a geometry. In the default 412 x 915 test window (domSetup.ts) an 8 x 8 board is 376 px (47 px squares) exactly as before; a 10 x 8 board is
 * 380 x 304 (38 px squares: ten files fit the 380 px width budget). The position still comes from the 8 x 8 engine (rules and pieces are C1+), so files i and j are drawn empty.
 * Every number is a literal.
 */
describe('the board geometry (Capablanca C0)', () => {
  const CAPA = boardGeometry(10, 8);
  type Seam = Options & { rows: number; cols: number; squareSize: number; onTap: (c: { row: number; col: number }) => void };
  const seam = (): Seam => (globalThis as unknown as { __boardGestures: Seam }).__boardGestures;
  const grid = (): HTMLElement => screen.getByTestId('chess-board');
  /** The drawn squares: the board's children that carry a square's inline size (the overlays carry none). */
  const squares = (size: number): HTMLElement[] => [...grid().children].filter((el) => (el as HTMLElement).style.width === `${size}px` && (el as HTMLElement).style.height === `${size}px`) as HTMLElement[];
  const played = (onMove: ReturnType<typeof vi.fn>) => onMove.mock.calls.map(([move]) => `${(move as { from: string }).from}-${(move as { to: string }).to}`);
  const tap = (row: number, col: number) => act(() => seam().onTap({ row, col }));

  it.each(['w', 'b'] as const)('8 x 8 (no geometry given) is unchanged, orientation %s: 376 x 376, 47 px squares, 64 cells, the gesture grid 8 x 8', (orientation) => {
    const onMove = vi.fn();
    render(<ChessBoard fen={START} onMove={onMove} orientation={orientation} enableAnnotations />);
    expect([grid().style.width, grid().style.height]).toEqual(['376px', '376px']);
    expect([seam().rows, seam().cols, seam().squareSize]).toEqual([8, 8, 47]);
    const cells = squares(47);
    expect(cells).toHaveLength(64);
    // the colour belongs to the square: top-left and bottom-right are light (a8 / h1, or h1 / a8), top-right is dark
    expect(cells[0].style.backgroundColor).toBe(cells[63].style.backgroundColor);
    expect(cells[0].style.backgroundColor).not.toBe(cells[7].style.backgroundColor);
    // e2-e4 by its display cells: (6, 4) -> (4, 4) for White, (1, 3) -> (3, 3) for Black
    if (orientation === 'w') {
      tap(6, 4);
      tap(4, 4);
    } else {
      tap(1, 3);
      tap(3, 3);
    }
    expect(played(onMove)).toEqual(['e2-e4']);
  });

  it.each(['w', 'b'] as const)('10 x 8, orientation %s: 380 x 304, 38 px squares, 80 cells, the gesture grid 8 rows x 10 columns, the tap map is the 10 x 8 one', (orientation) => {
    const onMove = vi.fn();
    render(<ChessBoard fen={START} onMove={onMove} orientation={orientation} enableAnnotations geometry={CAPA} />);
    expect([grid().style.width, grid().style.height]).toEqual(['380px', '304px']);
    expect([seam().rows, seam().cols, seam().squareSize]).toEqual([8, 10, 38]);
    const cells = squares(38);
    expect(cells).toHaveLength(80);
    // a8 (or j1) top-left is light, j8 (or a1) top-right is dark, a1 (or j8) bottom-left dark, j1 (or a8) bottom-right light
    expect(cells[0].style.backgroundColor).not.toBe(cells[9].style.backgroundColor);
    expect(cells[0].style.backgroundColor).toBe(cells[79].style.backgroundColor);
    expect(cells[9].style.backgroundColor).toBe(cells[70].style.backgroundColor);
    // e2-e4: (6, 4) -> (4, 4) for White; for Black e2 is (1, 5) and e4 (3, 5) - on 8 x 8 they would be column 3
    if (orientation === 'w') {
      tap(6, 4);
      tap(4, 4);
    } else {
      tap(1, 5);
      tap(3, 5);
    }
    expect(played(onMove)).toEqual(['e2-e4']);
  });

  it('10 x 8: an arrow a1 -> j8 is drawn between the corner centres of a 380 x 304 overlay; a mark on j1 sits in the bottom-right cell', () => {
    render(<ChessBoard fen={START} onMove={() => {}} disabled enableAnnotations geometry={CAPA} />);
    act(() => seam().onArrow({ row: 7, col: 0 }, { row: 0, col: 9 }));
    act(() => seam().onHighlight({ row: 7, col: 9 }));
    const polygon = grid().querySelector('[data-svg="Polygon"]')!;
    const svg = polygon.closest('[data-svg="Svg"]') as HTMLElement; // the overlay (the pieces are SVGs too)
    expect(svg.getAttribute('data-width')).toBe('380');
    expect(JSON.parse(svg.getAttribute('data-props')!).height).toBe(304);
    const head = JSON.parse(polygon.getAttribute('data-props')!) as { points: string };
    expect(head.points.split(' ')[0]).toBe('361,19'); // the tip: the centre of j8 = (9 * 38 + 19, 19)
    const line = JSON.parse(svg.querySelector('[data-svg="Line"]')!.getAttribute('data-props')!) as { x1: number; y1: number };
    // the line starts 0.32 of a square from a1's centre (19, 285), along the diagonal to (361, 19)
    expect(Math.round(line.x1)).toBe(29);
    expect(Math.round(line.y1)).toBe(278);
    const mark = JSON.parse(svg.querySelector('[data-svg="Rect"]')!.getAttribute('data-props')!) as { x: number; y: number; height: number };
    expect([mark.x, mark.y, mark.height]).toEqual([342, 266, 38]);
  });

  it('10 x 8: a tap on file j, which the 8 x 8 position does not have yet, selects nothing and plays nothing', () => {
    const onMove = vi.fn();
    render(<ChessBoard fen={START} onMove={onMove} geometry={CAPA} />);
    tap(7, 9); // j1
    tap(5, 9); // j3
    tap(6, 4); // e2
    tap(4, 4); // e4
    expect(played(onMove)).toEqual(['e2-e4']);
  });
});
