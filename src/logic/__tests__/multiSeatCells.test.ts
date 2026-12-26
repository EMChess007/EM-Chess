import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cellCentre } from '../../../scripts/android/lib/multiSeatCells.mjs';
import { parseCell } from '../multiSeat';
import { boardView, cellAtPoint } from '../multiSeatBoardView';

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

  it('a cell without a centre is an error, not a touch somewhere', () => {
    expect(() => cellCentre({ x1: 0, y1: 0, w: 100, h: 100 }, '1a1')).toThrow('no centre for cell 1a1');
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
