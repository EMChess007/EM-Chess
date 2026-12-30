import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cellCentre, wideCellCentre } from '../../../scripts/android/lib/multiSeatCells.mjs';
import { parseCell } from '../multiSeat';
import { MULTI_SEAT_NAMES, boardView, cellAtPoint } from '../multiSeatBoardView';
import { fitCamera, stepCamera, wideLayout, zoomArea } from '../multiSeatZoom';

/** Command #90: the emulator scenario `threePlayerBots` touches the cells the app draws, opens the game by testIDs the app has, and proves the WebView runner. */
const read = (file: string) => readFileSync(join(__dirname, '../../..', file), 'utf8');

describe('the emulator driver and the 3-player board', () => {
  it.each(['0e2', '0e4'])('its touch on %s lands in the middle of the cell the board draws, at any size and place', (name) => {
    for (const width of [320, 412, 1080]) {
      const view = boardView(3, 0, width);
      const { x, y } = cellCentre({ x1: 40, y1: 300, w: view.width, h: view.height }, name);
      const cell = parseCell(name, 3);
      expect(cellAtPoint(view, { x: x - 40, y: y - 300 })).toBe(cell);
      expect(Math.abs(x - 40 - view.cells[cell].centre.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(y - 300 - view.cells[cell].centre.y)).toBeLessThanOrEqual(1);
    }
  });

  it('online the phone may have any seat (command #93): with that seat at the bottom its own e2 and e4 lie where Red\'s do', () => {
    for (const seat of [0, 1, 2]) {
      const view = boardView(3, seat, 412);
      for (const square of ['e2', 'e4']) {
        const { x, y } = cellCentre({ x1: 0, y1: 0, w: view.width, h: view.height }, `0${square}`);
        expect(cellAtPoint(view, { x, y }), `${seat}${square}`).toBe(parseCell(`${seat}${square}`, 3));
      }
    }
  });

  it('the online scenario: in the online phase, by the ids and labels the app has, with a friend who plays; a rejoin; its game is ended', () => {
    const e2e = read('scripts/android/e2e.mjs');
    expect(e2e).toContain("  await threePlayerOnline(dev);\n  await freshSignedIn(dev, account, 'after the 3 Player Chess room');");
    expect(read('scripts/android/smoke.mjs')).not.toContain('threePlayerOnline');
    const scenario = e2e.slice(e2e.indexOf('async function threePlayerOnline(dev)'));
    const body = scenario.slice(0, scenario.indexOf('\n}\n'));
    expect(body).toContain("{ label: '3 Player Chess' }, { label: 'Rapid 10 min' }");
    for (const id of ['four-room-code', 'four-room-start']) {
      expect(body).toContain(`'${id}'`);
      expect(read('src/screens/FourPlayerRoomScreen.tsx')).toContain(`testID="${id}"`);
    }
    expect(body.indexOf('dev.stop();')).toBeGreaterThan(body.indexOf('const back ='));
    expect(body).toMatch(/endOnlineGame\(dev, \{ text: 'Resign' \}\)/);
    expect(read('scripts/android/backend.sh')).toContain('node ../scripts/android/three-player-friend.mjs "$code"');
  });

  it('the online scenario of six (command #97): after the one of three, the same friend, six seats, landscape, the zoomed board, a rejoin; its game is ended', () => {
    const e2e = read('scripts/android/e2e.mjs');
    expect(e2e).toContain("  await freshSignedIn(dev, account, 'after the 3 Player Chess room');\n  await sixPlayerOnline(dev);\n  await freshSignedIn(dev, account, 'after the 6 Player Chess room');");
    expect(read('scripts/android/smoke.mjs')).not.toContain('sixPlayerOnline');
    const scenario = e2e.slice(e2e.indexOf('async function sixPlayerOnline(dev)'));
    const body = scenario.slice(0, scenario.indexOf('\n}\n'));
    expect(body).toContain("const name = 'online: 6 Player Chess, friend room, a move and a rejoin';");
    expect(body).toContain("{ label: '6 Player Chess' }, { label: 'Rapid 10 min' }");
    expect(body).toContain("slot(created, 6) !== 'Bot fills this seat' || slot(created, 7) !== null");
    expect(body).toContain("'three-friend'");
    expect(body).toContain("{ label: 'Zoom in' }");
    expect(read('src/components/MultiSeatWideBody.tsx')).toContain("'Zoom in'");
    expect(body).not.toContain('cellCentre(rectOfState'); // (that one is the board of three)
    expect(body.indexOf('dev.stop();')).toBeGreaterThan(body.indexOf('const back ='));
    expect(body.lastIndexOf("'landscape'")).toBeGreaterThan(body.indexOf('dev.stop();'));
    // Command #97b: Resign is in view without a scroll, the APP says that the seat is given up, and a failure names how busy the board was
    const end = body.indexOf("endOnlineGame(dev, { text: 'Resign' }, { gaveUp })");
    expect(end).toBeGreaterThan(body.indexOf('multiSeatOut(s, turn.viewSeat)'));
    expect(body.indexOf('multiSeatOut(s, turn.viewSeat)')).toBeGreaterThan(-1);
    expect(body).not.toContain('dev.swipe(');
    expect(body).toContain('if (notEnded) issues.push(`${notEnded}; ${renderRateLine(dev.beacon.perfHistory, Date.now())');
    expect(body.indexOf("'portrait'")).toBeGreaterThan(end);
  });

  it('the friend lets the game stand still once the phone is out (command #97b): bots alone would play on, and no accessibility dump works while the board moves', () => {
    const friend = read('scripts/android/three-player-friend.mjs');
    expect(friend).toContain("if (game.seats === 3) await ask('multi_resign', { roomId: game.roomId });");
    expect(friend.match(/'multi_resign'/g)).toHaveLength(1);
    expect(friend).toContain('if (busy || !game || phoneSeat !== null || turnOf(game.position) !== game.seat) return;');
    expect(friend).toContain("phoneSeat !== null && !seats[phoneSeat].connected) stop(0, 'the phone has left');");
  });

  it('a cell without a centre is an error, not a touch somewhere', () => {
    expect(() => cellCentre({ x1: 0, y1: 0, w: 100, h: 100 }, '1a1')).toThrow('no centre for cell 1a1');
    expect(() => wideCellCentre({ rect: { x: 0, y: 0, w: 100, h: 100 }, seats: 3, box: [0, 0, 1, 1] }, 'e2')).toThrow('no centre for e2 with 3 seats');
  });

  it.each([5, 6] as const)('with %i players (command #94) it finds e2 and e4 of the seat at the bottom, on the whole board and after a press of +, inside the frame', (seats) => {
    const density = 2.625;
    for (const window of [{ width: 640, height: 320 }, { width: 800, height: 360 }, { width: 915, height: 412 }]) {
      const { frame } = wideLayout(seats, window, { top: 24, bottom: 0, left: 0, right: 0 });
      const area = zoomArea(seats, frame);
      for (const camera of [fitCamera(area), stepCamera(area, fitCamera(area), 1)]) {
        for (const seat of [0, 1]) {
          const view = boardView(seats, seat, area.fit.width * camera.scale);
          const rect = { x: 150, y: 80, w: Math.round(frame.width * density), h: Math.round(frame.height * density) };
          const box = [camera.x / frame.width, camera.y / frame.height, view.width / frame.width, view.height / frame.height];
          for (const square of ['e2', 'e4']) {
            const { x, y } = wideCellCentre({ rect, seats, box }, square);
            const inFrame = { x: (x - 150) / density, y: (y - 80) / density };
            const cell = parseCell(`${seat}${square}`, seats);
            expect(cellAtPoint(view, { x: inFrame.x - camera.x, y: inFrame.y - camera.y })).toBe(cell);
            // no nearer to the cell's edge than half its radius, and well inside the frame
            expect(Math.hypot(inFrame.x - camera.x - view.cells[cell].centre.x, inFrame.y - camera.y - view.cells[cell].centre.y)).toBeLessThan(view.cells[cell].radius / 2);
            expect(inFrame.y).toBeLessThan(frame.height - 5);
          }
        }
      }
    }
  });

  it('the scenarios of 5 and 6 players run in the touch part, never in the smoke run, by the ids and labels the app has', () => {
    const e2e = read('scripts/android/e2e.mjs');
    for (const [seats, id] of [[5, 'five'], [6, 'six']]) {
      expect(e2e).toContain(`      await multiPlayerLandscape(dev, ${seats}, '${id}-player-chess-button');`);
      expect(read('src/screens/PlayModeSelectScreen.tsx')).toContain(`testID="${id}-player-chess-button"`);
    }
    expect(read('scripts/android/smoke.mjs')).not.toContain('multiPlayerLandscape');
    const scenario = e2e.slice(e2e.indexOf('async function multiPlayerLandscape('));
    const body = scenario.slice(0, scenario.indexOf('\n}\n'));
    expect(body).toContain("{ label: 'Zoom in' }");
    expect(read('src/components/MultiSeatWideBody.tsx')).toContain("'Zoom in'");
    expect(read('src/components/MultiSeatBoard.tsx')).toContain('box: [camera.x / frame.width, camera.y / frame.height, view.width / frame.width, view.height / frame.height]');
    for (const orientation of ["'landscape', channel", "'portrait', null"]) expect(body).toContain(`waitForRotation(dev, ${orientation}`);
    // the other seats open as bots (command #96): the scenario of people sets each one to Human by the label the setup has
    expect(body).toContain("['Blue', 'Yellow', 'Green', 'Purple', 'Cyan'].slice(0, seats - 1).map((color) => ({ label: `${color}: human` }))");
    expect(read('src/components/SeatSetup.tsx')).toContain('accessibilityLabel={`${name}: human`}');
    expect(MULTI_SEAT_NAMES).toEqual(['Red', 'Blue', 'Yellow', 'Green', 'Purple', 'Cyan']);
  });

  it('the scenarios of 5 and 6 players vs bots (command #96): in the touch part only; every bot seat must answer from the WebView with a row of its own game, and the zoom must stay', () => {
    const e2e = read('scripts/android/e2e.mjs');
    for (const [seats, id] of [[5, 'five'], [6, 'six']]) expect(e2e).toContain(`      await multiPlayerBots(dev, ${seats}, '${id}-player-chess-button');`);
    expect(read('scripts/android/smoke.mjs')).not.toContain('multiPlayerBots');
    const scenario = e2e.slice(e2e.indexOf('async function multiPlayerBots('));
    const body = scenario.slice(0, scenario.indexOf('\n}\n'));
    expect(body).toContain("{ id: 'pick-bot-1' }, { text: 'Maestro' }, { id: 'choose-time-control' }, { text: '5 min' }");
    expect(body).toContain('for (let seat = 1; seat < seats; seat++)');
    expect(body).toContain("line.runner !== 'webview'");
    expect(body).toContain('rows.slice(rows.lastIndexOf(lastOldRow) + 1)');
    expect(body.indexOf('const lastOldRow')).toBeLessThan(body.indexOf("await touch('e2'"));
    expect(body).toContain('JSON.stringify(back.box) !== box');
    for (const orientation of ["'landscape', channel", "'portrait', null"]) expect(body).toContain(`waitForRotation(dev, ${orientation}`);
  });

  it('the scenario runs in the touch part, by the app\'s testIDs, and requires runner webview for both bot seats', () => {
    const e2e = read('scripts/android/e2e.mjs');
    expect(e2e).toContain('      await threePlayerBots(dev);');
    const scenario = e2e.slice(e2e.indexOf('async function threePlayerBots(dev)'));
    const body = scenario.slice(0, scenario.indexOf('\n}\n'));
    expect(read('src/screens/PlayModeSelectScreen.tsx')).toContain('testID="three-player-chess-button"');
    expect(body).toContain("{ id: 'three-player-chess-button' }");
    expect(read('src/components/SeatSetup.tsx')).toContain('testID={`pick-bot-${seat}`}');
    expect(read('src/components/SeatSetup.tsx')).toContain('testID="choose-time-control"');
    expect(body).toContain("{ id: 'pick-bot-1' }, { text: 'Maestro' }, { id: 'pick-bot-2' }, { text: 'Maestro' }, { id: 'choose-time-control' }, { text: '5 min' }");
    expect(read('src/components/MultiSeatBoard.tsx')).toContain('channel="board-3p"');
    expect(body).toContain("'state-board-3p'");
    expect(body).toContain('for (const seat of [1, 2])');
    expect(body).toContain("line.runner !== 'webview'");
    expect(body).toContain('multiSeatBotEvidence(line)');
  });
});
