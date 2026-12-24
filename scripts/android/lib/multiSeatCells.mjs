// Where the emulator driver touches the 3-player board (command #90). Its cells are not squares, so there is no grid to divide: these are the centres of the cells the scenario uses, as
// fractions of the board's rectangle, with seat 0 (Red) at the bottom. src/logic/__tests__/multiSeatCells.test.ts pins them to the app's own drawing (boardView): the harness cannot import
// TypeScript.
const CENTRES = { '0e2': [0.5365, 0.8229], '0e4': [0.5443, 0.5885] };

/** The middle of `cell` in window pixels; `rect` is the board's rectangle from the app's beacon ({ x1, y1, w, h }). */
export function cellCentre(rect, cell) {
  const centre = CENTRES[cell];
  if (!centre) throw new Error(`no centre for cell ${cell} (scripts/android/lib/multiSeatCells.mjs)`);
  return { x: Math.round(rect.x1 + centre[0] * rect.w), y: Math.round(rect.y1 + centre[1] * rect.h) };
}
