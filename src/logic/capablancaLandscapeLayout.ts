/**
 * Capablanca C3 (command #78): the LANDSCAPE layout of a Capablanca game (10 x 8). A pure function of the window and the safe-area insets, so a test can check every
 * rectangle the screen will draw (CapablancaLocalGame renders each region at exactly the rectangle given here) without a layout engine.
 *
 * The board is on the LEFT and takes the full height left by the insets: square = floor((available height - border) / 8), unless that would leave the side panel
 * narrower than PANEL_MIN_WIDTH (then the square is what the width allows). The panel is on the RIGHT, so the host's gear button (Expo Go, top-right corner,
 * CHECKLIST 21) sits over the panel's title text and the clocks, never over a board square or a button.
 * The panel, top to bottom: a header (Menu button + title), the two clocks in one row, each player's captured pieces in one row (command #79b), the status / result line (two lines), the move list (the rest; it scrolls)
 * and the action buttons (two rows of three). Every text in the panel is capped at DENSE_MAX_FONT_SIZE_MULTIPLIER, so these heights hold at any system text size.
 * When the window is too short for the panel (a very small or zoomed landscape window), `scroll` is true: the panel becomes a vertical scroll view and the move
 * list gets MOVE_LIST_SCROLL_HEIGHT (CHECKLIST 6b: content reachable at any window size, never clipped).
 * Nothing here changes the 8 x 8 portrait sizes (components/boardSize.ts): the 400 dp width cap is lifted for this layout only.
 */

export interface Insets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Margin around the board and the panel, in dp. */
export const LANDSCAPE_MARGIN = 8;
/** Vertical gap between the panel's sections, in dp. */
export const PANEL_GAP = 6;
/** The side panel never gets narrower than this (two clocks side by side, three buttons per row). */
export const PANEL_MIN_WIDTH = 260;
/** The board's border on each side (ChessBoard `styles.border`). */
export const BOARD_BORDER = 2;
/** The smallest square this layout will draw (the matrix's `capablancaLandscape` minimum cell is the same number). */
export const LANDSCAPE_MIN_SQUARE = 24;
export const HEADER_HEIGHT = 44;
export const CLOCKS_HEIGHT = 36;
/**
 * Command #79b: the captured pieces + "+N" of each player, in one row of two cells under the clocks (each cell under its player's clock). ONE line of 18 dp icons
 * (two lines would leave a 360 dp window with a system bar less than one move-list row): a longer row scrolls sideways inside its cell and follows the newest
 * capture, so the "+N" at its end stays in view; it never grows over another region.
 */
export const CAPTURED_HEIGHT = 20;
export const STATUS_HEIGHT = 48;
/** One row of action buttons (the 44 dp touch floor). */
export const BUTTON_ROW_HEIGHT = 44;
export const BUTTONS_HEIGHT = 2 * BUTTON_ROW_HEIGHT + PANEL_GAP;
/** The move list is at least one row tall, or the panel scrolls. */
export const MOVE_LIST_MIN_HEIGHT = 44;
/** The move list's height when the panel scrolls (three rows). */
export const MOVE_LIST_SCROLL_HEIGHT = 132;

export interface CapablancaLandscapeLayout {
  squareSize: number;
  /** The board's outer rectangle (border included), in window coordinates. */
  board: Rect;
  panel: Rect;
  /** The panel's sections, in window coordinates (when `scroll`, in the coordinates of the panel's content at rest). */
  header: Rect;
  clocks: Rect;
  /** Each player's captured pieces and material lead, under the clocks (command #79b). */
  captured: Rect;
  status: Rect;
  moveList: Rect;
  buttons: Rect;
  /** True when the panel is too short for its sections: it scrolls (see above). */
  scroll: boolean;
}

/** A window is landscape when it is wider than tall; the Capablanca screen uses this layout then (and its portrait one before the lock has turned the window). */
export function isLandscapeWindow(width: number, height: number): boolean {
  return width > height;
}

export function capablancaLandscapeLayout(window: { width: number; height: number }, insets: Insets, files = 10, ranks = 8): CapablancaLandscapeLayout {
  const m = LANDSCAPE_MARGIN;
  const availH = window.height - insets.top - insets.bottom - 2 * m;
  const availW = window.width - insets.left - insets.right - 3 * m;
  const byHeight = Math.floor((availH - 2 * BOARD_BORDER) / ranks);
  const byWidth = Math.floor((availW - PANEL_MIN_WIDTH - 2 * BOARD_BORDER) / files);
  const squareSize = Math.max(Math.min(byHeight, byWidth), LANDSCAPE_MIN_SQUARE);
  const boardW = squareSize * files + 2 * BOARD_BORDER;
  const boardH = squareSize * ranks + 2 * BOARD_BORDER;
  const board: Rect = { x: insets.left + m, y: insets.top + m + Math.max(0, Math.floor((availH - boardH) / 2)), width: boardW, height: boardH };
  const panelX = board.x + boardW + m;
  const panel: Rect = { x: panelX, y: insets.top + m, width: window.width - insets.right - m - panelX, height: Math.max(availH, 0) };

  const x = panel.x;
  const width = panel.width;
  const header: Rect = { x, y: panel.y, width, height: HEADER_HEIGHT };
  const clocks: Rect = { x, y: header.y + HEADER_HEIGHT + PANEL_GAP, width, height: CLOCKS_HEIGHT };
  const captured: Rect = { x, y: clocks.y + CLOCKS_HEIGHT + PANEL_GAP, width, height: CAPTURED_HEIGHT };
  const status: Rect = { x, y: captured.y + CAPTURED_HEIGHT + PANEL_GAP, width, height: STATUS_HEIGHT };
  const listTop = status.y + STATUS_HEIGHT + PANEL_GAP;
  const fixedBottom = panel.y + panel.height - BUTTONS_HEIGHT - PANEL_GAP;
  const scroll = fixedBottom - listTop < MOVE_LIST_MIN_HEIGHT;
  const listHeight = scroll ? MOVE_LIST_SCROLL_HEIGHT : fixedBottom - listTop;
  const moveList: Rect = { x, y: listTop, width, height: listHeight };
  const buttons: Rect = { x, y: listTop + listHeight + PANEL_GAP, width, height: BUTTONS_HEIGHT };
  return { squareSize, board, panel, header, clocks, captured, status, moveList, buttons, scroll };
}

/** The height of the panel's content: its own height, or more when it scrolls. */
export function panelContentHeight(layout: CapablancaLandscapeLayout): number {
  return Math.max(layout.panel.height, layout.buttons.y + layout.buttons.height - layout.panel.y);
}
