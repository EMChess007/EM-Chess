/**
 * The judgements of the Android end-to-end driver (command #29), all PURE (a tree, a screenshot in, an issue text out) so `androidE2e.test.ts` proves with synthetic inputs that each one
 * reports what it claims - the old Android-only bugs among them (a clipped label, a black king drawn white, a touch one rank low).
 */
import { analyseCell, bodyLuminance, BLACK_BODY_MAX, LIGHT_SHARE_BY_THEME, lightShare, judgeCell, judgeImageCell } from '../../browser/android-matrix-pieces.mjs';
import { GEAR_ZONE } from '../../browser/android-matrix-def.mjs';
import { crop } from './png.mjs';

export const PACKAGE = 'com.emchess.app';

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * The narrowest a one-word label may be, as width / (letters x height): Inter at ordinary line heights is 0.35 - 0.45, "Hom" for "Home" (the phone's clip of command #20) is 0.30. The limit
 * is deliberately low (a narrow word like "Filter" is 0.29 and must not fail); the on-device text-fit probe (below) is the sharp instrument, this is the net for every other label.
 */
export const MIN_WIDTH_PER_LETTER = 0.2;
/** The tallest a one-line label's box may be for the narrowness check (dp); the first emulator run met a 41 dp seat badge whose "Yellow" box was square. */
export const MAX_LABEL_HEIGHT_DP = 36;

/**
 * Problems with the TEXT on a screen, from its tree: a text box with no size, a text that runs out of the window sideways, a one-word label far too narrow for its letters.
 * `screen` is { w, h, scale? } in pixels (scale = density / 160). Returns [{ kind, text, detail }].
 */
export function textIssues(nodes, screen) {
  const issues = [];
  for (const n of nodes) {
    if (!n.text || n.cls.endsWith('EditText') || n.bounds === null) continue;
    const { w, h, x1, x2 } = n.bounds;
    // A box with no positive size is a text the scroll view has moved out of sight (uiautomator reports its bounds clipped to nothing, even negative): not on the screen, nothing to judge.
    if (w <= 0 || h <= 0) continue;
    if (x1 < -1 || x2 > screen.w + 1) issues.push({ kind: 'outside', text: n.text, detail: `box x ${x1}..${x2} in a window ${screen.w} px wide` });
    const letters = n.text.length;
    // a label is one line: a box taller than a line (36 dp) is a container around it, not the label's own box
    const oneLine = h / (screen.scale ?? 1) <= MAX_LABEL_HEIGHT_DP;
    // (a clock reading - "5:00", "0:59" - is narrow by its colon and its digits, not clipped: the first run that could read the online game's tree flagged "0:00" at 0.198)
    if (oneLine && /^\S+$/.test(n.text) && !/\d:\d/.test(n.text) && letters >= 4 && letters <= 16 && w / (letters * h) < MIN_WIDTH_PER_LETTER) {
      issues.push({ kind: 'narrow', text: n.text, detail: `${w}x${h} px for ${letters} letters (${(w / (letters * h)).toFixed(2)} per letter, minimum ${MIN_WIDTH_PER_LETTER})` });
    }
  }
  return issues;
}

/**
 * THE FLOATING GEAR BUTTON (command #34; android-matrix-def.mjs GEAR_ZONE has the reasoning): no tappable node of the app may intersect the zone in the top right corner that the host's
 * round settings button floats over. `screen` is { w, h, scale } in pixels (scale = density / 160); the zone is `GEAR_ZONE.width` dp wide at the right edge, from the top of the window down to
 * the emulator's 24 dp status bar plus `GEAR_ZONE.below` dp (the matrix's "three-button" profile; a taller status bar only moves the controls down with it). Window-sized layers (a dimming
 * backdrop that dismisses on tap) are not buttons. Returns [{ text, detail }] for the nodes of the app's own package that are clickable and enabled.
 */
export const STATUS_BAR_DP = 24;
/** The share of a control's area the gear zone may cover before the control counts as hidden (a corner of a wide card is fine, a chip under the button is not). */
export const GEAR_MAX_COVERED = 0.25;
/** A node shorter than this (dp) is the clipped edge of a scrolling control, not a control (the smallest real control is a 20 dp chip; AppPressable's floor is 44 dp). */
export const GEAR_SLIVER_DP = 8;
/** A swipe of the run that moves this share of the window's height or more is a SCROLL (the driver's scrolls move 0.30 - 0.60 of it; a press is a swipe of 0). */
export const SCROLL_SWIPE_SHARE = 0.25;
/**
 * Is node `n` inside a scroll view of the app (an ancestor with scrollable="true")? `nodes` is the whole tree in document order (`parseHierarchy`: `parent` is an index into it).
 */
export function insideAppScrollView(nodes, n) {
  for (let p = n.parent; p !== undefined && p >= 0; p = nodes[p]?.parent) {
    const a = nodes[p];
    if (a === undefined) return false;
    if (a.scrollable && a.pkg === PACKAGE) return true;
  }
  return false;
}
/**
 * `scrolledByRun` (command #71b): the RUN itself has swiped the screen this tree shows since it arrived there (Device `scrolledByRun`). A control is judged where it stands AT REST, as the web
 * matrix does since command #35b (scrolled ancestors added back): content that the run scrolled under the host's button is how every long page behaves, and its at-rest place was judged in the
 * trees read before the first swipe. PR #56: "Diagnostics" is the last row of More; the swipe that reaches it rests More at its END, and the "About" section #71 added below "Sound" lifted the
 * "Dark mode" switch from about 204 px to 0..44 px (signed in: 59..113 px), into the zone. The nodes OUTSIDE every scroll view (a header, a bar, a tab bar) stay at rest when a list scrolls:
 * they are judged in every tree, scrolled or not.
 */
export function gearIssues(nodes, screen, { scrolledByRun = false } = {}) {
  const scale = screen.scale ?? 1;
  const zone = { x1: screen.w - GEAR_ZONE.width * scale, y1: 0, x2: screen.w, y2: (STATUS_BAR_DP + GEAR_ZONE.below) * scale };
  const issues = [];
  for (const n of nodes) {
    if (n.pkg !== PACKAGE || !n.clickable || !n.enabled || n.bounds === null) continue;
    if (scrolledByRun && insideAppScrollView(nodes, n)) continue;
    const { x1, y1, x2, y2, w, h } = n.bounds;
    if (w <= 0 || h <= 0) continue;
    if (w >= screen.w * 0.9 && h >= screen.h * 0.9) continue;
    // A SLIVER (under GEAR_SLIVER_DP tall) is the edge of a control that a scroll view clips at its top edge, caught while a list moves (command #35b: a 12 px strip of the "Fog of War" chip, 5 dp,
    // at the top of the Play menu, failed the large-touch slice once): its tappable part is the rest of the control, which is on screen elsewhere and judged there.
    if (h < GEAR_SLIVER_DP * scale) continue;
    const overlapW = Math.min(x2, zone.x2) - Math.max(x1, zone.x1);
    const overlapH = Math.min(y2, zone.y2) - Math.max(y1, zone.y1);
    // A WIDE control (a menu card) whose zone overlap is only a corner of it is not hidden: the gear covers a quarter of it at most and its middle stays tappable. A control is
    // reported when the zone covers more than GEAR_MAX_COVERED of its area, or its centre lies inside the zone (the first phone run: the Play menu's cards clipped the corner by 5-25 %).
    const covered = (overlapW * overlapH) / (w * h);
    const centreIn = n.bounds.cx >= zone.x1 && n.bounds.cx <= zone.x2 && n.bounds.cy >= zone.y1 && n.bounds.cy <= zone.y2;
    if (overlapW > 2 * scale && overlapH > 2 * scale && (covered > GEAR_MAX_COVERED || centreIn)) {
      const name = n.desc || n.text || n.id || n.cls;
      issues.push({ text: name, detail: `box ${x1}..${x2} x ${y1}..${y2} px reaches into the gear zone ${Math.round(zone.x1)}..${zone.x2} x 0..${Math.round(zone.y2)} px` });
    }
  }
  return issues;
}

/** The smallest width-per-letter ratio of the one-word labels on a screen (printed, so the minimum can be tuned from real data). */
export function narrowestLabel(nodes) {
  let worst = null;
  for (const n of nodes) {
    if (!n.text || n.cls.endsWith('EditText') || !n.bounds || n.bounds.h <= 0 || !/^\S+$/.test(n.text) || n.text.length < 4) continue;
    const ratio = n.bounds.w / (n.text.length * n.bounds.h);
    if (worst === null || ratio < worst.ratio) worst = { text: n.text, ratio };
  }
  return worst;
}

/** The text-fit probe's lines (More > Diagnostics > "Run text-fit check") from the log on screen: the verdict per font, or null while it has not reported. */
export function parseTextFit(words) {
  const lines = words.flatMap((w) => w.split('\n')).filter((l) => l.includes('[TextFit]'));
  const fonts = lines.filter((l) => /\] (app|system) font:/.test(l));
  if (fonts.length < 2) return null;
  return {
    lines,
    mismatches: fonts.filter((l) => l.includes('MISMATCH')),
    bundledFontMissing: lines.some((l) => l.includes('NOT loaded')),
  };
}

/** The app crashed, hung or shows an error screen / a system dialog on top of it. */
export function crashIssues(nodes) {
  const issues = [];
  const bad = /keeps stopping|isn't responding|has stopped|Unable to load script|Unhandled JS Exception|Render Error|Invariant Violation|ReferenceError|TypeError:|Could not connect to development server/i;
  for (const n of nodes) {
    for (const w of [n.text, n.desc]) if (w && bad.test(w)) issues.push(`error on screen: "${w.slice(0, 120)}"`);
  }
  const top = nodes.find((n) => n.pkg);
  if (top && top.pkg !== PACKAGE) issues.push(`another app is on top: ${top.pkg}`);
  return [...new Set(issues)];
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Boards and touches
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

const FILES = 'abcdefgh';

/** The rectangle of `square` ("e2") on a board whose grid is `board` ({x1, y1, w}), seen from `orientation` ('w': white at the bottom). Pixels. */
export function squareRect(board, orientation, square) {
  const cell = board.w / 8;
  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]);
  const col = orientation === 'w' ? file : 7 - file;
  const row = orientation === 'w' ? 8 - rank : rank - 1;
  const x = board.x1 + col * cell;
  const y = board.y1 + row * cell;
  return { x, y, w: cell, h: cell, cx: Math.round(x + cell / 2), cy: Math.round(y + cell / 2) };
}

/** The Classic board theme's two square colours, as literals (src/logic/boardThemes.ts '#f0d9b5' / '#b58863'). */
export const CLASSIC_LIGHT = [0xf0, 0xd9, 0xb5];
export const CLASSIC_DARK = [0xb5, 0x88, 0x63];

/**
 * The board's grid read from a SCREENSHOT, for the screens whose accessibility tree lags the screen: the bounding box of the Classic dark squares (a1 and h8 are dark, so it is the
 * whole grid). { x1, y1, w, h } in pixels, or null when no square-shaped region of that colour is there.
 */
export function boardFromScreenshot(png, dark = CLASSIC_DARK, tolerance = 2) {
  const columns = new Int32Array(png.width);
  const rows = new Int32Array(png.height);
  let count = 0;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4;
      if (Math.abs(png.data[i] - dark[0]) <= tolerance && Math.abs(png.data[i + 1] - dark[1]) <= tolerance && Math.abs(png.data[i + 2] - dark[2]) <= tolerance) {
        count++;
        columns[x]++;
        rows[y]++;
      }
    }
  }
  if (count < 64) return null;
  // A column / row of the grid holds the dark squares of a whole line (at least 3 cells' worth of pixels); a stray pixel of the same colour in the text or an icon does not count.
  const extent = (counts) => {
    const peak = Math.max(...counts);
    const limit = Math.max(8, peak * 0.4);
    let first = -1;
    let last = -1;
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] >= limit) {
        if (first < 0) first = i;
        last = i;
      }
    }
    return first < 0 ? null : [first, last];
  };
  const across = extent(columns);
  const down = extent(rows);
  if (across === null || down === null) return null;
  const [x1, x2] = across;
  const [y1, y2] = down;
  const w = x2 - x1 + 1;
  const h = y2 - y1 + 1;
  // the grid is square (to within a cell's anti-aliasing: 1 %), and its dark squares are about half of its area
  if (Math.abs(w - h) > Math.max(6, w * 0.02) || count < w * h * 0.2) return null;
  // the rectangle of the grid is a square: its side is the smaller measure, from its top-left corner
  const side = Math.min(w, h);
  return { x1, y1, x2: x1 + side, y2: y1 + side, w: side, h: side };
}

/** What `boardFromScreenshot` measured (for the failure message when it finds no board): the extent of the dark-square colour and how many pixels have it. */
export function darkSquareMeasure(png, dark = CLASSIC_DARK, tolerance = 2) {
  let x1 = png.width;
  let y1 = png.height;
  let x2 = -1;
  let y2 = -1;
  let count = 0;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4;
      if (Math.abs(png.data[i] - dark[0]) <= tolerance && Math.abs(png.data[i + 1] - dark[1]) <= tolerance && Math.abs(png.data[i + 2] - dark[2]) <= tolerance) {
        count++;
        x1 = Math.min(x1, x);
        x2 = Math.max(x2, x);
        y1 = Math.min(y1, y);
        y2 = Math.max(y2, y);
      }
    }
  }
  return { count, x1, y1, x2, y2, image: `${png.width}x${png.height}` };
}

/**
 * The tree shows a FINISHED game: the Bughouse result card (testID `game-over`, its `bughouse-rematch` button) or a "Rematch" / "Play again" button (command #67b: PR #51 small-screens-2 judged
 * "bughouse-game-single" 196 s into a 3-minute game; the screen had scrolled to the result card and the white pieces of rank 1 were read through it as rgb(26,27,33)). A finished game is never a
 * piece check. A missing or unreadable tree (null, []) is not a finished game.
 */
export function gameOverShown(nodes) {
  if (!Array.isArray(nodes)) return false;
  return nodes.some((n) => n.id === 'game-over' || n.id === 'bughouse-rematch' || n.text === 'Rematch' || n.text === 'Play again');
}

/**
 * How old a game is, in whole seconds, measured from the TAP that started it (the time-control tap; command #67c). PR #51 small-screens-1 said "13 s after the game started" when 195 s had
 * passed since "3 min" was tapped: the clock was started after `runSteps` returned, and the last step's own wait for a settled tree (a screen whose bots keep playing is never idle) took 182 s.
 * `tappedAt` null (no tap recorded) falls back to `fallbackAt`.
 */
export function gameAgeS({ tappedAt, fallbackAt, now }) {
  const from = typeof tappedAt === 'number' && Number.isFinite(tappedAt) ? tappedAt : fallbackAt;
  return Math.max(0, Math.round((now - from) / 1000));
}

/**
 * The cells that were the SAME before and after a photograph (command #56). On a screen where bots keep playing, the position the app reports (the beacon) and the photograph are
 * taken at different moments: a bot's capture in between puts a white pawn where the position says "black pawn" (the Android run reported "br on a8: drawn rgb(255,255,255)" and "bp on a7: 18.4 %
 * of the piece is light" - an emptied or recaptured square, not a wrong colour). A cell is judged only if the same marker stood on the same square, in the same rectangle, in BOTH reports.
 * A cell is `{ marker, rect: {x, y, w, h}, where }` (e2e.mjs `cellsFromBeacon`); the result keeps the `after` cells.
 */
export function stableCells(before, after) {
  const key = (c) => `${c.where}|${c.marker}|${Math.round(c.rect.x)},${Math.round(c.rect.y)},${Math.round(c.rect.w)},${Math.round(c.rect.h)}`;
  const was = new Set(before.map(key));
  return after.filter((c) => was.has(key(c)));
}

/** The pieces of the standard start position by square, as markers ("wk", "bp"): what a fresh game shows. */
export function startPositionMarkers() {
  const out = {};
  const back = 'rnbqkbnr';
  for (let f = 0; f < 8; f++) {
    const file = 'abcdefgh'[f];
    out[`${file}1`] = `w${back[f]}`;
    out[`${file}2`] = 'wp';
    out[`${file}7`] = 'bp';
    out[`${file}8`] = `b${back[f]}`;
  }
  return out;
}

/** Which way a board faces, from where its a1 cell is: 'w' (a1 bottom-left) or 'b' (top-right). */
export function orientationFromA1(board, a1) {
  return a1.cx < board.x1 + board.w / 2 && a1.cy > board.y1 + board.h / 2 ? 'w' : 'b';
}

/** The colour of a selected square, as a literal (Square.tsx / BughouseBoard.tsx '#a2d149'). */
export const SELECTED_RGB = [0xa2, 0xd1, 0x49];
const near = (a, b, tolerance) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])) <= tolerance;

/** The mean colour of a small patch near a cell's top-left corner (a piece covers 90 % of its cell, a legal-move dot sits in the middle, so the corner is the square's own colour). */
export function cornerColour(png, rect, inset = 3, size = 3) {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = Math.round(rect.x) + inset + x;
      const py = Math.round(rect.y) + inset + y;
      if (px < 0 || py < 0 || px >= png.width || py >= png.height) continue;
      const i = (py * png.width + px) * 4;
      sum[0] += png.data[i];
      sum[1] += png.data[i + 1];
      sum[2] += png.data[i + 2];
      n++;
    }
  }
  return n === 0 ? null : sum.map((s) => Math.round(s / n));
}

export const isSelectedColour = (colour) => colour !== null && near(colour, SELECTED_RGB, 14);

/** Every square of a board that is drawn selected, read from a screenshot. */
export function selectedSquares(png, board, orientation) {
  const out = [];
  for (const file of FILES) {
    for (let rank = 1; rank <= 8; rank++) {
      const square = file + rank;
      if (isSelectedColour(cornerColour(png, squareRect(board, orientation, square)))) out.push(square);
    }
  }
  return out;
}

/** The squares a tap on the middle of `target` must leave selected: exactly it. An issue text, or null. */
export function judgeSelection(png, board, orientation, target) {
  const selected = selectedSquares(png, board, orientation);
  if (selected.length === 1 && selected[0] === target) return null;
  return `tapped ${target}, the board shows ${selected.length === 0 ? 'nothing selected' : `${selected.join(', ')} selected`}`;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

const KINDS = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };

/** "white king" / "Black Queen" -> "wk" / "bq", or null. */
export function markerFromWords(words) {
  const m = /\b(white|black)\s+(pawn|knight|bishop|rook|queen|king)\b/i.exec(words);
  return m ? m[1][0].toLowerCase() + KINDS[m[2].toLowerCase()] : null;
}

/** A gallery cell's label: "Merida on the Ocean board: black king on a dark square". */
export function parseGalleryLabel(label) {
  const m = /^(.+) on the (.+) board: (white|black) (pawn|knight|bishop|rook|queen|king) on a (light|dark) square$/.exec(label);
  return m ? { theme: m[1], board: m[2], marker: m[3][0] + KINDS[m[4]], square: m[5] } : null;
}

/**
 * The verdict on one cell of a screenshot: a vector piece by its ink, an image piece by looking like its own asset (`assets`: { wk: image, ... }; the piece fills 85 % of the cell,
 * centred). `cell` is the rectangle of the SQUARE in the screenshot. Returns an issue text or null.
 */
export function judgePieceCell(screenshot, cell, marker, assets = null, lightMax = undefined, hasBadge = false) {
  // The cell is cropped 2 px inside the bounds the tree gives: the judges take the square's colour from the crop's top-left pixel, and a bound off by one pixel (cells that touch, a light row
  // under a dark one) would put a neighbour's colour there (the first emulator run judged every black piece on a light square as "blank" for that reason).
  const inset = CELL_INSET_PX;
  const png = crop(screenshot, { x: cell.x + inset, y: cell.y + inset, w: cell.w - 2 * inset, h: cell.h - 2 * inset });
  if (png.width < 8 || png.height < 8) return `${marker}: the cell is ${png.width}x${png.height} px, too small to judge`;
  // A king's cell in Bughouse carries a team badge (a blue diamond or a yellow circle) in its top-right corner: it is not part of the piece, and the yellow one is LIGHT (command #30: a black
  // king read "20 % light" on the small phone). The corner is painted over with the square's own colour before the piece is judged.
  if (hasBadge) paintCorner(png);
  if (assets === null) return judgeCell(marker, png, lightMax ?? LIGHT_SHARE_BY_THEME.default);
  const rect = { x: cell.w * 0.075 - inset, y: cell.h * 0.075 - inset, w: cell.w * 0.85, h: cell.h * 0.85 };
  return judgeImageCell(marker, png, assets, rect, lightMax);
}

export const CELL_INSET_PX = 2;

/** Paints the top-right corner (the badge's place: its box starts 4 % in from the corner and is 18 % wide) with the cell's top-left pixel. Changes `png` in place. */
export function paintCorner(png) {
  const colour = [png.data[0], png.data[1], png.data[2], 255];
  for (let y = 0; y < Math.ceil(png.height * 0.3); y++) {
    for (let x = Math.floor(png.width * 0.7); x < png.width; x++) png.data.set(colour, (y * png.width + x) * 4);
  }
}

/** The light share (android-matrix-pieces.mjs `lightShare`) of one cell of a screenshot, cropped as judgePieceCell crops it. */
export function lightShareOfCell(screenshot, cell) {
  const inset = CELL_INSET_PX;
  return lightShare(crop(screenshot, { x: cell.x + inset, y: cell.y + inset, w: cell.w - 2 * inset, h: cell.h - 2 * inset }));
}

export { analyseCell, bodyLuminance, BLACK_BODY_MAX, LIGHT_SHARE_BY_THEME, lightShare };
