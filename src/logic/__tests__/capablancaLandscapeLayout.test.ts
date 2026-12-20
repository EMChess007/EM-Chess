import { describe, expect, it } from 'vitest';
import { capablancaLandscapeLayout, isLandscapeWindow, panelContentHeight, type CapablancaLandscapeLayout, type Insets, type Rect } from '../capablancaLandscapeLayout';
import { getBoardDimensions } from '../../components/boardSize';
import { INSET_PROFILES, GEAR_ZONE } from '../../../scripts/browser/android-matrix-def.mjs';

/**
 * Capablanca C3 (command #78): the landscape layout model. Constants a mutation could change are written here as LITERALS (AGENTS.md). Every window the command
 * names (640x360, 732x412, 800x360, 915x412, a tablet) under every system-bar profile of the device matrix: no two regions overlap, all lie inside the safe window,
 * the move list keeps at least one row, and the square is floor(height / 8) unless the panel's 260 dp minimum width needs the room.
 */
const SIZES = [
  { width: 640, height: 360 },
  { width: 732, height: 412 },
  { width: 800, height: 360 },
  { width: 915, height: 412 },
  { width: 1280, height: 800 },
  { width: 740, height: 360 },
];
const NONE: Insets = { top: 0, bottom: 0, left: 0, right: 0 };
const PROFILES: Insets[] = [NONE, INSET_PROFILES['gesture-cutout'].landscape, INSET_PROFILES['three-button'].landscape, { top: 24, bottom: 0, left: 0, right: 0 }];

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const inside = (r: Rect, w: number, h: number, i: Insets) => r.x >= i.left && r.y >= i.top && r.x + r.width <= w - i.right && r.y + r.height <= h - i.bottom;
const regions = (l: CapablancaLandscapeLayout): [string, Rect][] => [
  ['board', l.board],
  ['header', l.header],
  ['clocks', l.clocks],
  ['captured', l.captured],
  ['status', l.status],
  ['moveList', l.moveList],
  ['buttons', l.buttons],
];

describe('capablancaLandscapeLayout', () => {
  it('is landscape only when the window is wider than tall', () => {
    expect(isLandscapeWindow(800, 360)).toBe(true);
    expect(isLandscapeWindow(360, 800)).toBe(false);
    expect(isLandscapeWindow(500, 500)).toBe(false);
  });

  for (const size of SIZES) {
    for (const insets of PROFILES) {
      it(`${size.width}x${size.height} insets ${JSON.stringify(insets)}: no overlap, inside the safe window, a move list of one row or more`, () => {
        const l = capablancaLandscapeLayout(size, insets);
        expect(l.scroll).toBe(false);
        const all = regions(l);
        for (let a = 0; a < all.length; a++) {
          expect(inside(all[a][1], size.width, size.height, insets), `${all[a][0]} inside`).toBe(true);
          for (let b = a + 1; b < all.length; b++) expect(overlaps(all[a][1], all[b][1]), `${all[a][0]} x ${all[b][0]}`).toBe(false);
        }
        expect(l.moveList.height).toBeGreaterThanOrEqual(44);
        expect(l.panel.width).toBeGreaterThanOrEqual(260);
        // the board is the 10 x 8 grid in its 2 dp border
        expect(l.board.width).toBe(l.squareSize * 10 + 4);
        expect(l.board.height).toBe(l.squareSize * 8 + 4);
        // full height: the square is as tall as the height allows unless the panel needs the width
        const byHeight = Math.floor((size.height - insets.top - insets.bottom - 16 - 4) / 8);
        const byWidth = Math.floor((size.width - insets.left - insets.right - 24 - 260 - 4) / 10);
        expect(l.squareSize).toBe(Math.min(byHeight, byWidth));
        // the host's gear (top right, CHECKLIST 21) never covers a button or the move list: only the title text and the clocks reach that corner
        const gear: Rect = { x: size.width - insets.right - GEAR_ZONE.width, y: 0, width: GEAR_ZONE.width, height: insets.top + GEAR_ZONE.below };
        expect(overlaps(gear, l.buttons) || overlaps(gear, l.moveList) || overlaps(gear, l.board) || overlaps(gear, l.captured)).toBe(false);
        // command #79b: the captured row sits right under the clocks, one line of 18 dp icons (literals)
        expect(l.captured.y).toBe(l.clocks.y + 36 + 6);
        expect(l.captured.height).toBe(20);
        expect(l.status.y).toBe(l.captured.y + 20 + 6);
      });
    }
  }

  it('the square sizes, as literals (800 x 360 phone: 42 dp; with a 24 dp status bar on top: 39 dp; 640 x 360: 35 dp, and 30 dp beside a three-button bar: the panel needs the width)', () => {
    expect(capablancaLandscapeLayout({ width: 800, height: 360 }, NONE).squareSize).toBe(42);
    expect(capablancaLandscapeLayout({ width: 800, height: 360 }, { top: 24, bottom: 0, left: 0, right: 0 }).squareSize).toBe(39);
    expect(capablancaLandscapeLayout({ width: 640, height: 360 }, NONE).squareSize).toBe(35);
    expect(capablancaLandscapeLayout({ width: 640, height: 360 }, INSET_PROFILES['three-button'].landscape).squareSize).toBe(30);
    expect(capablancaLandscapeLayout({ width: 915, height: 412 }, NONE).squareSize).toBe(49);
    expect(capablancaLandscapeLayout({ width: 1280, height: 800 }, NONE).squareSize).toBe(97);
  });

  it('lifts the 400 dp cap for this layout only: portrait 8 x 8 and 10 x 8 sizes are unchanged', () => {
    // the portrait Capablanca square on a 360 x 800 phone (C2) and the 8 x 8 boards
    expect(getBoardDimensions(360, 800, { files: 10, ranks: 8 } as never).squareSize).toBe(32);
    expect(getBoardDimensions(412, 915).squareSize).toBe(47);
    expect(getBoardDimensions(800, 1280).squareSize).toBe(50);
    // landscape on the same phone gives a bigger square
    expect(capablancaLandscapeLayout({ width: 800, height: 360 }, NONE).squareSize).toBeGreaterThan(32);
  });

  it('a window too short for the panel scrolls it (never clips): 657 x 320 with the gesture strip', () => {
    const l = capablancaLandscapeLayout({ width: 657, height: 320 }, INSET_PROFILES['gesture-cutout'].landscape);
    expect(l.scroll).toBe(true);
    expect(l.moveList.height).toBe(132);
    expect(panelContentHeight(l)).toBeGreaterThan(l.panel.height);
    // still nothing overlaps inside the scrolled content
    const all = regions(l).slice(1);
    for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) expect(overlaps(all[a][1], all[b][1])).toBe(false);
  });
});
