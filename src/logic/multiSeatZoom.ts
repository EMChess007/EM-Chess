/**
 * ZOOM AND PAN of the 5 and 6 player boards (command #94, MULTISEAT_SPEC.md section 18, decision Q7), and the layout of their game screen. PURE: no React.
 *
 * The board is seen through a FRAME of a fixed size, and a CAMERA says how large the board is and where it lies: a point p of the board drawn at `fit` size is at `camera + p * scale` in the
 * frame. The board is laid out at the camera's scale, never stretched, so the polygons the finger is tested against stay the polygons that are drawn: touch point - camera = board point, at any zoom.
 *
 * Every function returns a camera that is in bounds: between the whole board and `maxScale`, and never showing empty space beside the board while the board could fill it.
 */
import { boardRatio } from './multiSeatBoardView';
import type { Point, SeatCount } from './multiSeat';

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface BoardCamera {
  /** 1 = the whole board. */
  readonly scale: number;
  /** The board's top-left corner in the frame, dp (negative when it is off the frame). */
  readonly x: number;
  readonly y: number;
}

/** What a camera looks at: the window onto the board, and the board's size at scale 1. */
export interface ZoomArea {
  readonly frame: Size;
  readonly fit: Size;
}

/** One press of + or -. */
export const ZOOM_STEP = 1.5;
/** At most this many times the whole board .. */
const MAX_SCALE = 3.2;
/** .. and at most about this wide (dp): a phone paints the board into one bitmap of its full size, so a tablet's already large board grows less. Twice is always possible. */
const MAX_BOARD_WIDTH = 1100;
const MIN_MAX_SCALE = 2;

export const zoomArea = (seats: SeatCount, frame: Size): ZoomArea => {
  const ratio = boardRatio(seats);
  const width = Math.floor(Math.min(frame.width, frame.height * ratio));
  return { frame, fit: { width, height: width / ratio } };
};

export const maxScale = ({ fit }: ZoomArea): number => Math.min(MAX_SCALE, Math.max(MIN_MAX_SCALE, MAX_BOARD_WIDTH / fit.width));

/** Where the board begins on one axis: in the middle when it is smaller than the frame, else anywhere that leaves no gap. */
const place = (at: number, board: number, frame: number): number => (board <= frame ? (frame - board) / 2 : Math.min(0, Math.max(frame - board, at)));

export function clampCamera(area: ZoomArea, camera: BoardCamera): BoardCamera {
  const scale = Math.min(maxScale(area), Math.max(1, camera.scale));
  return { scale, x: place(camera.x, area.fit.width * scale, area.frame.width), y: place(camera.y, area.fit.height * scale, area.frame.height) };
}

/** The whole board, in the middle of the frame. */
export const fitCamera = (area: ZoomArea): BoardCamera => clampCamera(area, { scale: 1, x: 0, y: 0 });

export const isZoomed = (camera: BoardCamera): boolean => camera.scale > 1;

/** The scale times `factor`, with what lies under `from` brought to `to` (frame points). */
function moveCamera(area: ZoomArea, camera: BoardCamera, factor: number, from: Point, to: Point): BoardCamera {
  const scale = Math.min(maxScale(area), Math.max(1, camera.scale * factor));
  const by = scale / camera.scale;
  return clampCamera(area, { scale, x: to.x - (from.x - camera.x) * by, y: to.y - (from.y - camera.y) * by });
}

const middleOf = (points: readonly Point[]): Point => ({ x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length });
/** Two fingers on one spot are one dp apart, so nothing is divided by zero. */
const spread = ([a, b]: readonly Point[]): number => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));

/**
 * The camera after one finger (pan) or two (pinch and pan) went from `from` to `to`, frame points; `camera` is the one the gesture began with. What was under the fingers' middle stays under it.
 */
export const gestureCamera = (area: ZoomArea, camera: BoardCamera, from: readonly Point[], to: readonly Point[]): BoardCamera =>
  moveCamera(area, camera, from.length === 2 ? spread(to) / spread(from) : 1, middleOf(from), middleOf(to));

/** Is this board point (at the camera's scale) in the frame? A cell whose middle is not can neither be touched nor heard: it is only drawn, for the moment it is panned in (command #94b). */
export const inFrame = (frame: Size, camera: BoardCamera, { x, y }: Point): boolean =>
  camera.x + x >= 0 && camera.y + y >= 0 && camera.x + x <= frame.width && camera.y + y <= frame.height;

/**
 * The + and - buttons: about the middle of the frame. While the lower edge of the board is in view (as with the whole board) it stays where it is, so that + brings the player at the bottom nearer to
 * their own pieces, never past them.
 */
export function stepCamera(area: ZoomArea, camera: BoardCamera, direction: 1 | -1): BoardCamera {
  const { width, height } = area.frame;
  const bottom = camera.y + area.fit.height * camera.scale;
  const at = { x: width / 2, y: bottom <= height + 1 ? bottom : height / 2 };
  return moveCamera(area, camera, direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP, at, at);
}

// --- The screen ----------------------------------------------------------------------------------------------------------------------------------------------

/** Free space around the board and the panel, dp. */
export const WIDE_MARGIN = 8;
/** The column of the zoom buttons (the 44 dp touch floor). */
export const ZOOM_BUTTON = 44;
/** The side panel: a third of the window, within these bounds (three seat cards side by side; a tablet's board needs the room more than its panel does). */
const PANEL_MIN_WIDTH = 260;
const PANEL_MAX_WIDTH = 360;
const PANEL_SHARE = 0.34;
/** In a portrait window (the lock was refused, or it has not turned the screen yet) the board takes at most this much of the height; the panel under it scrolls. */
const PORTRAIT_BOARD_SHARE = 0.55;
/** In a portrait window the board is as wide as the window, so it begins below the host's gear button (components/gearReserve.ts, CHECKLIST 21): 64 dp under the status bar. In landscape the side panel is under the gear. */
const PORTRAIT_FRAME_TOP = 64;

export interface WideLayout {
  readonly landscape: boolean;
  /** The window onto the board. */
  readonly frame: Size;
  /** The frame's top left corner in the window, dp. */
  readonly frameAt: Point;
  /** Landscape only; in portrait the panel is as wide as the window. */
  readonly panelWidth: number;
}

/** Landscape: zoom buttons, the board at full height, the side panel. Portrait: the board, the zoom buttons, the panel. */
export function wideLayout(seats: SeatCount, window: Size, insets: { top: number; bottom: number; left: number; right: number }): WideLayout {
  const width = window.width - insets.left - insets.right;
  const height = window.height - insets.top - insets.bottom;
  if (window.width > window.height) {
    const panelWidth = Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, width * PANEL_SHARE)));
    return {
      landscape: true,
      frame: { width: width - panelWidth - ZOOM_BUTTON - 4 * WIDE_MARGIN, height: height - 2 * WIDE_MARGIN },
      frameAt: { x: insets.left + 2 * WIDE_MARGIN + ZOOM_BUTTON, y: insets.top + WIDE_MARGIN },
      panelWidth,
    };
  }
  const across = width - 2 * WIDE_MARGIN;
  return {
    landscape: false,
    frame: { width: across, height: Math.floor(Math.min(across / boardRatio(seats), height * PORTRAIT_BOARD_SHARE)) },
    frameAt: { x: insets.left + WIDE_MARGIN, y: insets.top + PORTRAIT_FRAME_TOP },
    panelWidth: across,
  };
}
