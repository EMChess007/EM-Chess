import { describe, expect, it } from 'vitest';
import { cellName, geometryForSeats, parseCell, type Point, type SeatCount } from '../multiSeat';
import { MULTI_SEAT_COLORS, MULTI_SEAT_NAMES, MULTI_SEAT_PIECE_SET, boardView, boardWidthFor, cellAtPoint, type BoardView } from '../multiSeatBoardView';

/** The multi-seat board as drawn and hit-tested (command #88; MULTISEAT_SPEC.md section 13). Sizes are literals. */
const GAMES: readonly SeatCount[] = [3, 5, 6];
/** Every board size with every seat at the bottom. */
const EVERY_VIEW = GAMES.flatMap((seats) => Array.from({ length: seats }, (_, viewSeat) => ({ seats, viewSeat })));

const mean = (points: readonly Point[]): Point => ({ x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length });
const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const near = (a: Point, b: Point): boolean => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;
const at = (view: BoardView, name: string) => view.cells[parseCell(name, view.seats)];
/** The cells one of whose drawn corners is this point. */
const touching = (view: BoardView, corner: Point): number[] => view.cells.flatMap((shape, cell) => (shape.points.some((p) => near(p, corner)) ? [cell] : []));

describe.each(EVERY_VIEW)('$seats seats, seat $viewSeat at the bottom', ({ seats, viewSeat }) => {
  const view = boardView(seats, viewSeat, 385);

  it('the centre of every cell is in that cell, and so is a point just inside each of its corners', () => {
    expect(view.cells).toHaveLength(seats * 32);
    view.cells.forEach((shape, cell) => {
      expect(cellAtPoint(view, shape.centre), cellName(cell)).toBe(cell);
      expect(cellAtPoint(view, mean(shape.points)), cellName(cell)).toBe(cell);
      for (const corner of shape.points) expect(cellAtPoint(view, mix(corner, shape.centre, 0.01)), cellName(cell)).toBe(cell);
    });
  });

  it('a point on an edge belongs to one of the cells that share the edge, never to none', () => {
    view.cells.forEach((shape, cell) => {
      shape.points.forEach((a, i) => {
        const b = shape.points[(i + 1) % 4];
        const sharing = touching(view, a).filter((other) => touching(view, b).includes(other));
        expect(sharing).toContain(cell);
        for (const t of [0.1, 0.5, 0.77]) expect(sharing).toContain(cellAtPoint(view, mix(a, b, t)));
        expect(touching(view, a)).toContain(cellAtPoint(view, a));
      });
    });
  });

  it('outside the board there is no cell: the corners of the box and a point just past every side', () => {
    const { outline } = geometryForSeats(seats);
    const middle = { x: view.width / 2, y: view.height / 2 };
    // The outline's corners as drawn: the outer corners of the a1 and h1 cells.
    const corners = view.cells.flatMap((shape, cell) => (/a1$/.test(cellName(cell)) ? [shape.points[0]] : /h1$/.test(cellName(cell)) ? [shape.points[1]] : []));
    expect(corners).toHaveLength(outline.length);
    for (const corner of corners) expect(cellAtPoint(view, mix(middle, corner, 1.01))).toBe(-1);
    for (const [x, y] of [[0, 0], [385, 0], [0, view.height], [385, view.height], [-5, view.height / 2], [390, view.height / 2]]) expect(cellAtPoint(view, { x, y })).toBe(-1);
  });

  it('the seat at the bottom has its back rank along the bottom edge, a1 on the left and h1 on the right', () => {
    const a1 = at(view, `${viewSeat}a1`);
    const h1 = at(view, `${viewSeat}h1`);
    for (const corner of [a1.points[0], h1.points[1]]) expect(corner.y).toBeCloseTo(view.height, 6);
    expect(a1.centre.x).toBeLessThan(h1.centre.x);
    expect(a1.centre.x + h1.centre.x).toBeCloseTo(385, 6);
  });

  it('a piece fits its cell: the circle around the centre touches the nearest edge and stays inside', () => {
    view.cells.forEach((shape, cell) => {
      for (let i = 0; i < 24; i++) {
        const angle = (i * Math.PI) / 12;
        expect(cellAtPoint(view, { x: shape.centre.x + 0.999 * shape.radius * Math.cos(angle), y: shape.centre.y + 0.999 * shape.radius * Math.sin(angle) }), cellName(cell)).toBe(cell);
      }
    });
  });

  it('the board fills its box', () => {
    const points = view.cells.flatMap((shape) => shape.points);
    expect(Math.min(...points.map((p) => p.x))).toBeCloseTo(0, 6);
    expect(Math.max(...points.map((p) => p.x))).toBeCloseTo(385, 6);
    expect(Math.min(...points.map((p) => p.y))).toBeCloseTo(0, 6);
    expect(Math.max(...points.map((p) => p.y))).toBeCloseTo(view.height, 6);
  });
});

describe('sizes', () => {
  const smallest = (seats: SeatCount, windowWidth: number, windowHeight: number): number =>
    Math.min(...boardView(seats, 0, boardWidthFor(seats, windowWidth, windowHeight)).cells.map((shape) => shape.radius * 2));

  it('a portrait board takes the window but 4 dp on each side', () => {
    expect(boardWidthFor(3, 393, 839)).toBe(385);
    expect(boardWidthFor(3, 360, 640)).toBe(352);
    expect(boardWidthFor(3, 320, 568)).toBe(312);
  });

  it('a landscape board is as tall as the height allows, but never under 312 dp wide', () => {
    expect(boardWidthFor(3, 915, 700)).toBe(658);
    expect(boardWidthFor(3, 740, 360)).toBe(312);
  });

  it('on a 393 x 839 phone a back-rank cell holds a circle of 24 - 25 dp, a cell at the centre one of 34', () => {
    const view = boardView(3, 0, boardWidthFor(3, 393, 839));
    const sizes = ['0a1', '0b1', '0d1', '0e1', '0h1', '0e4'].map((name) => Number((at(view, name).radius * 2).toFixed(1)));
    expect(sizes).toEqual([24.3, 24.9, 25.1, 25.1, 24.3, 34.1]);
  });

  it('the smallest cell with 3 players, by window (the matrix wants 19.7), and with 5 and 6 (Q7 is open)', () => {
    expect([393, 360, 320].map((width) => Number(smallest(3, width, 800).toFixed(1)))).toEqual([24.3, 22.2, 19.7]);
    expect(Number(smallest(5, 393, 839).toFixed(1))).toBe(14.9);
    expect(Number(smallest(6, 393, 839).toFixed(1))).toBe(13.4);
  });
});

it('there are six seat colours and names, and only the light one (Yellow) takes the black pieces of a theme', () => {
  expect(new Set(MULTI_SEAT_COLORS).size).toBe(6);
  expect(MULTI_SEAT_NAMES).toEqual(['Red', 'Blue', 'Yellow', 'Green', 'Purple', 'Teal']);
  expect(MULTI_SEAT_PIECE_SET).toEqual(['w', 'w', 'b', 'w', 'w', 'w']);
});
