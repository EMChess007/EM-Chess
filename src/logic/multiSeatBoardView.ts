/**
 * The multi-seat board as it is DRAWN (command #88, MULTISEAT_SPEC.md section 13): the unit-space polygons of multiSeat/geometry.ts turned for the viewing seat and scaled to dp, and the
 * hit test. One source of truth: `cells[cell].points` is what the board draws and what `cellAtPoint` tests, so a finger can never land on a cell that is drawn somewhere else.
 * PURE: no React. It lives outside logic/multiSeat because that folder is mirrored to the backend, which draws nothing.
 *
 * Every point is in the BOARD'S OWN FRAME: dp from the top-left corner of the board's bounding box (the touch layer's frame, CHECKLIST.md section 12). The board is a polygon, so the corners
 * of that box are outside it: `cellAtPoint` answers -1 there.
 */
import { geometryForSeats, rotateCell, type MultiSeatState, type Point, type SeatCount } from './multiSeat';
import { SEAT_COLORS, SEAT_NAMES } from './fourPlayer';

/**
 * Seat 0, 1, 2, .. (3 players use the first three). The first four are the 4 Player seats' own colours; Purple and Cyan were chosen so that no two of the six come closer to each other than the
 * four already do, for normal sight and for each kind of colour blindness (multiSeatBoardView.test.ts simulates them; a dark teal was too close to Green and Blue).
 */
export const MULTI_SEAT_COLORS: readonly string[] = [...SEAT_COLORS, '#6a1b9a', '#26c6da'];
export const MULTI_SEAT_NAMES: readonly string[] = [...SEAT_NAMES, 'Purple', 'Cyan'];
/** Which half of a two-colour piece theme stands on the seat's disc: the one that contrasts with it (black pieces on the light discs, Yellow and Cyan). */
export const MULTI_SEAT_PIECE_SET: readonly ('w' | 'b')[] = ['w', 'w', 'b', 'w', 'w', 'b'];

export interface CellShape {
  /** The cell's four corners, in order around it. */
  readonly points: readonly Point[];
  /** The centroid: where the piece stands. */
  readonly centre: Point;
  /** The radius of the largest circle around `centre` inside the cell: a piece is at most twice this wide. */
  readonly radius: number;
}

export interface BoardView {
  readonly seats: SeatCount;
  /** The seat at the bottom. */
  readonly viewSeat: number;
  readonly width: number;
  readonly height: number;
  /** By cell index (the engine's). */
  readonly cells: readonly CellShape[];
}

/** Free space left and right of the board, dp each. */
export const BOARD_MARGIN = 4;
/** What a landscape window keeps free for the header and the status line; the board never gets narrower than MIN_LANDSCAPE_WIDTH for it (the screen scrolls instead). */
const CHROME_HEIGHT = 130;
const MIN_LANDSCAPE_WIDTH = 312;

/** A point this close (dp) to an edge counts as on it: far below a pixel, far above the rounding of the coordinates, so no point between two cells is lost. */
const EDGE_TOLERANCE = 1e-6;

function boundsOf(points: readonly Point[]) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** The signed distance of `p` from the line a -> b (its sign says on which side of the line it is). */
const sideOf = (a: Point, b: Point, p: Point): number => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);

const edgesOf = (points: readonly Point[]): (readonly [Point, Point])[] => points.map((p, i) => [p, points[(i + 1) % points.length]]);

function centroidOf(points: readonly Point[]): Point {
  let twiceArea = 0;
  let x = 0;
  let y = 0;
  for (const [a, b] of edgesOf(points)) {
    const cross = a.x * b.y - b.x * a.y;
    twiceArea += cross;
    x += (a.x + b.x) * cross;
    y += (a.y + b.y) * cross;
  }
  return { x: x / (3 * twiceArea), y: y / (3 * twiceArea) };
}

/** The board `width` dp wide with `viewSeat` at the bottom. Turning the board is a renaming of its cells (its rotational symmetry), so every seat sees the very same polygons. */
export function boardView(seats: SeatCount, viewSeat: number, width: number): BoardView {
  const geometry = geometryForSeats(seats);
  const bounds = boundsOf(geometry.outline);
  const scale = width / bounds.width;
  const toBoard = (p: Point): Point => ({ x: (p.x - bounds.left) * scale, y: (p.y - bounds.top) * scale });
  const cells = geometry.polygons.map((_, cell): CellShape => {
    const points = geometry.polygons[rotateCell(cell, seats - viewSeat, seats)].map(toBoard);
    const centre = centroidOf(points);
    return { points, centre, radius: Math.min(...edgesOf(points).map(([a, b]) => Math.abs(sideOf(a, b, centre)))) };
  });
  return { seats, viewSeat, width, height: bounds.height * scale, cells };
}

/** The cell under a point of the board's frame, -1 outside the board. A point on an edge or a corner belongs to exactly one of the cells that share it (the first by index). */
export function cellAtPoint(view: BoardView, point: Point): number {
  return view.cells.findIndex(({ points }) => {
    const sides = edgesOf(points).map(([a, b]) => sideOf(a, b, point));
    return sides.every((side) => side >= -EDGE_TOLERANCE) || sides.every((side) => side <= EDGE_TOLERANCE);
  });
}

/**
 * This board's POSITION EPOCH for the app-wide annotation invariant (logic/annotationLifecycle.ts): what stands on every cell. Every move changes it, Undo too; a turn that passes without a
 * move (a stalemated seat skipped, a mate found when the turn arrives, a resignation, a flag fall) does not: grey is not stored on the cells (multiSeat/state.ts).
 */
export const positionEpoch = (state: Pick<MultiSeatState, 'cells'>): string => state.cells.join();

/** The board's width divided by its height. */
export function boardRatio(seats: SeatCount): number {
  const bounds = boundsOf(geometryForSeats(seats).outline);
  return bounds.width / bounds.height;
}

/** How wide the board is drawn in a window (dp, without the side insets): all of a portrait window, in landscape as much as the height allows. */
export function boardWidthFor(seats: SeatCount, windowWidth: number, windowHeight: number): number {
  const byHeight = (windowHeight - CHROME_HEIGHT) * boardRatio(seats);
  return Math.floor(Math.min(windowWidth - 2 * BOARD_MARGIN, Math.max(MIN_LANDSCAPE_WIDTH, byHeight)));
}
