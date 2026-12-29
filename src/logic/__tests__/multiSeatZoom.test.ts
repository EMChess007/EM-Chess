import { describe, expect, it } from 'vitest';
import { parseCell } from '../multiSeat';
import { boardView, cellAtPoint } from '../multiSeatBoardView';
import { clampCamera, fitCamera, gestureCamera, inFrame, isZoomed, maxScale, stepCamera, wideLayout, zoomArea, type BoardCamera } from '../multiSeatZoom';

/** THE ZOOM of the 5 and 6 player boards (command #94): the camera's arithmetic, its bounds, and that a finger finds the cell it sees at any zoom. */
const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };
const area = zoomArea(6, { width: 400, height: 300 });
const round = ({ scale, x, y }: BoardCamera) => [scale, x, y].map((value) => Number(value.toFixed(2)));

describe('the camera', () => {
  it('begins with the whole board in the middle of the frame', () => {
    expect([area.fit.width, Math.round(area.fit.height)]).toEqual([300, 300]);
    expect(round(fitCamera(area))).toEqual([1, 50, 0]);
    expect(isZoomed(fitCamera(area))).toBe(false);
    expect(zoomArea(5, { width: 200, height: 300 }).fit.width).toBe(200);
  });

  it('never leaves a gap the board could fill, and stays between the whole board and the largest', () => {
    expect(round(clampCamera(area, { scale: 2, x: 30, y: 30 }))).toEqual([2, 0, 0]);
    expect(round(clampCamera(area, { scale: 2, x: -900, y: -900 }))).toEqual([2, -200, -300]);
    // 360 wide in a frame of 400: still in the middle across, but free up and down
    expect(round(clampCamera(area, { scale: 1.2, x: -40, y: -40 }))).toEqual([1.2, 20, -40]);
    expect(clampCamera(area, { scale: 9, x: 0, y: 0 }).scale).toBe(3.2);
    expect(round(clampCamera(area, { scale: 0.2, x: 7, y: 7 }))).toEqual([1, 50, 0]);
  });

  it('a large board grows less (one bitmap on a phone), but always twice', () => {
    expect(maxScale(area)).toBe(3.2);
    expect(maxScale(zoomArea(6, { width: 500, height: 440 }))).toBe(2.5);
    expect(maxScale(zoomArea(6, { width: 900, height: 800 }))).toBe(2);
  });

  it('+ keeps the lower edge of the board while it is in view (the pieces of the player at the bottom); - comes back to the whole board', () => {
    const one = stepCamera(area, fitCamera(area), 1);
    expect(round(one)).toEqual([1.5, -25, -150]);
    const two = stepCamera(area, one, 1);
    expect(round(two)).toEqual([2.25, -137.5, -375]);
    expect(round(stepCamera(area, two, -1))).toEqual([1.5, -25, -150]);
    expect(stepCamera(area, one, -1)).toEqual(fitCamera(area));
  });

  it('+ and - go about the middle of the frame once the lower edge is out of view', () => {
    const panned: BoardCamera = { scale: 1.5, x: -25, y: -75 };
    expect(round(stepCamera(area, panned, 1))).toEqual([2.25, -137.5, -187.5]);
  });

  it.each([3, 5, 6] as const)('after any number of presses of + the player at the bottom of %i sees their king and queen whole', (seats) => {
    const zoomed = zoomArea(seats, { width: 356, height: 320 });
    let camera = fitCamera(zoomed);
    for (let press = 0; press < 4; press++) {
      camera = stepCamera(zoomed, camera, 1);
      const drawn = boardView(seats, 0, zoomed.fit.width * camera.scale);
      for (const name of ['0d1', '0e1']) {
        const { centre, radius } = drawn.cells[parseCell(name, seats)];
        expect(camera.x + centre.x - radius).toBeGreaterThan(0);
        expect(camera.x + centre.x + radius).toBeLessThan(356);
        expect(camera.y + centre.y + radius).toBeLessThan(320.5);
      }
    }
  });

  it('two fingers: what was under their middle stays under it, also when they move; one finger moves the board with it', () => {
    const start: BoardCamera = { scale: 1.5, x: -25, y: -100 };
    const from = [{ x: 180, y: 150 }, { x: 220, y: 150 }];
    const pinched = gestureCamera(area, start, from, [{ x: 170, y: 160 }, { x: 250, y: 160 }]);
    expect(pinched.scale).toBe(3);
    // the board point under (200, 150) is now under (210, 160)
    expect((210 - pinched.x) / 3).toBeCloseTo((200 + 25) / 1.5, 9);
    expect((160 - pinched.y) / 3).toBeCloseTo((150 + 100) / 1.5, 9);
    expect(gestureCamera(area, start, [{ x: 100, y: 100 }], [{ x: 90, y: 130 }])).toEqual({ scale: 1.5, x: -35, y: -70 });
    expect(gestureCamera(area, fitCamera(area), [{ x: 5, y: 5 }, { x: 5, y: 5 }], [{ x: 5, y: 5 }, { x: 5, y: 5 }])).toEqual(fitCamera(area));
  });

  it('a pinch that is too wide or too narrow stops at the bounds', () => {
    const wide = gestureCamera(area, fitCamera(area), [{ x: 199, y: 150 }, { x: 201, y: 150 }], [{ x: 0, y: 150 }, { x: 400, y: 150 }]);
    expect(wide.scale).toBe(3.2);
    expect(gestureCamera(area, wide, [{ x: 0, y: 150 }, { x: 400, y: 150 }], [{ x: 199, y: 150 }, { x: 201, y: 150 }])).toEqual(fitCamera(area));
  });
});

describe('a finger on a zoomed board', () => {
  it.each([5, 6] as const)('%i seats: every cell is found where it is drawn, at every zoom', (seats) => {
    const zoomed = zoomArea(seats, { width: 404, height: 320 });
    const whole = boardView(seats, 0, zoomed.fit.width);
    for (const camera of [fitCamera(zoomed), stepCamera(zoomed, fitCamera(zoomed), 1), clampCamera(zoomed, { scale: 2.7, x: -300, y: -120 })]) {
      const drawn = boardView(seats, 0, zoomed.fit.width * camera.scale);
      whole.cells.forEach(({ centre }, cell) => {
        const finger = { x: camera.x + centre.x * camera.scale, y: camera.y + centre.y * camera.scale };
        expect(cellAtPoint(drawn, { x: finger.x - camera.x, y: finger.y - camera.y })).toBe(cell);
      });
    }
  });

  it.each([5, 6] as const)('%i seats, the largest zoom: every cell can be panned into the frame, so no piece is out of reach', (seats) => {
    const zoomed = zoomArea(seats, { width: 404, height: 320 });
    const scale = maxScale(zoomed);
    const drawn = boardView(seats, 0, zoomed.fit.width * scale);
    for (const { centre, radius } of drawn.cells) {
      const camera = clampCamera(zoomed, { scale, x: 202 - centre.x, y: 160 - centre.y });
      for (const side of [-1, 1]) expect(inFrame(zoomed.frame, camera, { x: centre.x + side * radius, y: centre.y + side * radius })).toBe(true);
    }
  });

  it('in the frame means between its edges, on both axes', () => {
    const camera: BoardCamera = { scale: 2, x: -100, y: -50 };
    const seen = (x: number, y: number) => inFrame({ width: 400, height: 300 }, camera, { x, y });
    expect([seen(100, 50), seen(500, 350), seen(300, 200)]).toEqual([true, true, true]);
    expect([seen(99, 200), seen(501, 200), seen(300, 49), seen(300, 351)]).toEqual([false, false, false, false]);
  });

  it('one press of + makes the smallest cell of a 740 x 360 phone one and a half times as large, the largest zoom gives at least 35 dp', () => {
    for (const [seats, whole] of [[5, 13], [6, 11.1]] as const) {
      const phone = zoomArea(seats, wideLayout(seats, { width: 740, height: 360 }, { ...NO_INSETS, top: 24 }).frame);
      const cell = boardView(seats, 0, phone.fit.width).cells[parseCell('0a1', seats)].radius * 2;
      expect(cell).toBeCloseTo(whole, 1);
      expect(cell * maxScale(phone)).toBeGreaterThan(35);
    }
  });
});

describe('the layout of the screen', () => {
  it('landscape: buttons 44, board, panel fill the window; the board has its full height', () => {
    for (const [width, height, panel] of [[640, 320, 260], [740, 360, 260], [915, 412, 311], [1280, 800, 360]]) {
      const { landscape, frame, panelWidth } = wideLayout(6, { width, height }, { ...NO_INSETS, top: 24 });
      expect([landscape, panelWidth]).toEqual([true, panel]);
      expect(8 + 44 + 8 + frame.width + 8 + panelWidth + 8).toBe(width);
      expect(frame.height).toBe(height - 24 - 16);
    }
  });

  it('the insets are taken off', () => {
    expect(wideLayout(5, { width: 800, height: 360 }, { top: 0, bottom: 10, left: 40, right: 24 }).frame).toEqual({ width: 800 - 64 - 260 - 44 - 32, height: 334 });
  });

  it('portrait (a refused lock): the board over the width, at most 55 percent of the height', () => {
    const phone = wideLayout(5, { width: 360, height: 740 }, NO_INSETS);
    expect(phone).toEqual({ landscape: false, frame: { width: 344, height: 327 }, frameAt: { x: 8, y: 64 }, panelWidth: 344 });
    expect(wideLayout(6, { width: 700, height: 800 }, NO_INSETS).frame.height).toBe(440);
  });

  it('the frame stays out of the corner of the host\'s gear button (72 dp wide, 64 dp under the status bar), in both orientations and beside a cutout', () => {
    for (const seats of [5, 6] as const) {
      for (const [short, long] of [[320, 640], [320, 658], [360, 740], [411, 914], [800, 1280]]) {
        for (const [width, height] of [[long, short], [short, long]]) {
          for (const insets of [NO_INSETS, { top: 24, bottom: 48, left: 0, right: 0 }, { top: 24, bottom: 24, left: 48, right: 48 }]) {
            const { frame, frameAt } = wideLayout(seats, { width, height }, insets);
            const clear = frameAt.x + frame.width <= width - insets.right - 72 || frameAt.y >= insets.top + 64;
            expect(clear, `${seats} seats, ${width}x${height}`).toBe(true);
            expect(frameAt.x).toBeGreaterThanOrEqual(insets.left + 8);
          }
        }
      }
    }
  });
});
