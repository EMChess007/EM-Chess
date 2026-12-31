import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { endOnlineGame, multiSeatOut, RESIGN_TITLE, resignDialogButton, seatGivenUp } from '../../../scripts/android/lib/endGame.mjs';

/**
 * Command #70b (PR #54, job 137106215992 "emulator (online)"): "online: friend room" started a Bughouse match with bots and moved on; one account holds one seat, so
 * "online: premove notice" was refused "This account is already playing a game on another ...". Every online scenario that starts a game now ends it through the app's
 * Resign (scripts/android/lib/endGame.mjs). Driven here with a fake phone.
 */
type Box = [number, number, number, number];
let index = 0;
const node = (text: string, [x1, y1, x2, y2]: Box, extra: Record<string, unknown> = {}) => ({
  index: index++, parent: -1, text, desc: '', id: '', cls: 'android.widget.TextView', clickable: false, enabled: true,
  bounds: { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1, cx: Math.round((x1 + x2) / 2), cy: Math.round((y1 + y2) / 2) }, ...extra,
});
const GAME = () => [node('Crazy Bughouse', [20, 60, 400, 110]), node('Resign', [442, 1180, 616, 1268], { id: 'bughouse-resign', clickable: true })];
const DIALOG = () => [...GAME(), node(RESIGN_TITLE, [100, 500, 620, 560]), node('Your team loses the game.', [100, 570, 620, 620]), node('Cancel', [120, 660, 340, 720]), node('Resign', [380, 660, 600, 720])];
const OVER = () => [node('Game over', [20, 400, 700, 460], { id: 'game-over-card' })];

function fakePhone(script: (taps: number) => unknown[][]) {
  let screen = GAME() as unknown[];
  const taps: [number, number][] = [];
  let steps = 0;
  return {
    taps,
    get steps() { return steps; },
    dump: async () => screen,
    runSteps: async () => { steps++; screen = DIALOG(); },
    tap: (x: number, y: number) => { taps.push([x, y]); screen = script(taps.length)[0]; },
    waitFor: async (what: string, test: (l: unknown[]) => unknown) => {
      const answer = test(screen);
      if (!answer) throw new Error(`timed out waiting for ${what}`);
      return answer === true ? screen : answer;
    },
  };
}

describe('every online scenario that starts a game ends it (lib/endGame.mjs)', () => {
  it('the dialog button is the one right below the "Resign?" title, not the game control further down', () => {
    expect(RESIGN_TITLE).toBe('Resign?');
    const b = resignDialogButton(DIALOG(), 'Resign');
    expect(b?.bounds.y1).toBe(660);
    expect(resignDialogButton(GAME(), 'Resign')).toBeNull();
  });

  it('judges the seat given up: a finished game, a disabled Resign control (a resigned 4-seat seat); NOT a live game or "Connection lost"', () => {
    expect(seatGivenUp(OVER())).toBe(true);
    expect(seatGivenUp([node('You resigned', [0, 0, 300, 40])])).toBe(true);
    expect(seatGivenUp(GAME())).toBe(false);
    expect(seatGivenUp([...GAME(), node('Connection lost — trying to reconnect...', [0, 0, 600, 40])])).toBe(false);
    expect(seatGivenUp([node('Resign', [0, 0, 100, 40], { clickable: true, enabled: false })])).toBe(true);
    expect(seatGivenUp(DIALOG())).toBe(false);
  });

  it('taps the control, confirms in the dialog and returns "" once the game is over', async () => {
    const phone = fakePhone(() => [OVER()]);
    expect(await endOnlineGame(phone, { id: 'bughouse-resign' })).toBe('');
    expect(phone.steps).toBe(1);
    expect(phone.taps).toEqual([[490, 690]]);
  });

  it('a game that never ends is reported (the next scenario would find the account seated), after a bounded number of tries', async () => {
    const phone = fakePhone(() => [GAME()]);
    const problem = await endOnlineGame(phone, { id: 'bughouse-resign' }, { attempts: 2 });
    expect(phone.steps).toBe(2);
    expect(problem).toMatch(/could not be ended through Resign/);
    expect(problem).toMatch(/the next scenario would find this account seated/);
  });

  it('the app itself names a multi-seat seat that is out (command #97b): the fifth field of its position, or a result', () => {
    const at = (out: string, result: unknown = null) => ({ position: `8/8 1 KQkq - ${out} 0`, result });
    expect(multiSeatOut(at('-'), 0)).toBe(false);
    expect(multiSeatOut(at('0r'), 0)).toBe(true);
    expect(multiSeatOut(at('0r4r'), 4)).toBe(true);
    expect(multiSeatOut(at('0r4m'), 1)).toBe(false);
    expect(multiSeatOut(at('2t'), 2)).toBe(true);
    expect(multiSeatOut(at('-', { reason: 'lastStanding' }), 3)).toBe(true);
    expect([multiSeatOut(null, 0), multiSeatOut({}, 0)]).toEqual([false, false]);
  });

  it('with `gaveUp` the app judges the result: every dump after the tap may fail (the others play on)', async () => {
    let out = false;
    const phone = fakePhone(() => { out = true; return [[]]; });
    const waits: number[] = [];
    const gaveUp = async (ms: number) => { waits.push(ms); return out; };
    phone.dump = async () => { throw new Error('ERROR: could not get idle state.'); };
    expect(await endOnlineGame(phone, { text: 'Resign' }, { gaveUp, resultMs: 7000 })).toBe('');
    expect([phone.steps, phone.taps.length, waits]).toEqual([1, 1, [0, 7000]]);
  });

  it('with `gaveUp` a seat the app never calls given up is reported, whatever the tree shows', async () => {
    const phone = fakePhone(() => [OVER()]);
    const problem = await endOnlineGame(phone, { text: 'Resign' }, { gaveUp: async () => false, resultMs: 7000, attempts: 2 });
    expect(phone.steps).toBe(2);
    expect(problem).toContain('the app did not say within 7000 ms that the seat is given up');
  });

  it('pins the scenarios: "online: friend room" and "online: 4-seat friend room" end their game, "online: premove notice" leaves through "‹ Menu"', () => {
    const e2e = readFileSync(join(__dirname, '..', '..', '..', 'scripts', 'android', 'e2e.mjs'), 'utf8');
    const body = (fn: string) => {
      const start = e2e.indexOf(`async function ${fn}(dev`);
      expect(start).toBeGreaterThan(-1);
      const next = e2e.indexOf('\nasync function ', start + 10);
      return e2e.slice(start, next === -1 ? undefined : next);
    };
    const friend = body('friendRoom');
    expect(friend.indexOf("endOnlineGame(dev, { id: 'bughouse-resign' })")).toBeGreaterThan(friend.indexOf('Start with bots: the game screen did not appear'));
    expect(body('fourFriendRoom')).toMatch(/endOnlineGame\(dev, \{ text: 'Resign' \}\)/);
    // (command #70c) "‹ Menu" out of a live game asks "Resign and leave?" first: the scenario answers Resign
    expect(body('premoveNotice')).toMatch(/runSteps\(\[\{ text: '‹ Menu' \}, \{ text: 'Resign' \}\]\)/);
  });
});
