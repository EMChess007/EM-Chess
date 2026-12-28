// Where the emulator driver touches the 3-player board (command #90). Its cells are not squares, so there is no grid to divide: these are the centres of the cells the scenario uses, as
// fractions of the board's rectangle, with seat 0 (Red) at the bottom. src/logic/__tests__/multiSeatCells.test.ts pins them to the app's own drawing (boardView): the harness cannot import
// TypeScript.
const CENTRES = { '0e2': [0.5365, 0.8229], '0e4': [0.5443, 0.5885] };
// The boards of 5 and 6 (command #94), the same two cells of whichever seat is at the bottom.
const WIDE_CENTRES = {
  5: { e2: [0.5245, 0.8294], e4: [0.5323, 0.6046] },
  6: { e2: [0.5216, 0.8305], e4: [0.5288, 0.6076] },
};

/** The middle of `cell` in window pixels; `rect` is the board's rectangle from the app's beacon ({ x1, y1, w, h }). */
export function cellCentre(rect, cell) {
  const centre = CENTRES[cell];
  if (!centre) throw new Error(`no centre for cell ${cell} (scripts/android/lib/multiSeatCells.mjs)`);
  return { x: Math.round(rect.x1 + centre[0] * rect.w), y: Math.round(rect.y1 + centre[1] * rect.h) };
}

/**
 * The middle of `square` ("e2" / "e4" of the seat at the bottom) on a board of 5 or 6, which may be zoomed: `state` is the beacon's, with the touch surface `rect` ({ x, y, w, h }, pixels), the number of
 * `seats` and `box`, where the board lies in the surface as parts of it ([left, top, width, height]).
 */
export function wideCellCentre({ rect, seats, box }, square) {
  const centre = WIDE_CENTRES[seats]?.[square];
  if (!centre) throw new Error(`no centre for ${square} with ${seats} seats (scripts/android/lib/multiSeatCells.mjs)`);
  return { x: Math.round(rect.x + (box[0] + centre[0] * box[2]) * rect.w), y: Math.round(rect.y + (box[1] + centre[1] * box[3]) * rect.h) };
}
