/**
 * EVERY ONLINE SCENARIO THAT STARTS A GAME ENDS IT (command #70b). Since command #70 the server holds one seat per account: a game the run leaves running keeps the
 * run's account seated, and the NEXT scenario's queue / challenge / room is refused ("This account is already playing a game on another device ..."). The friend-room
 * scenario started a Bughouse match with bots and moved on (the app restarted = a disconnect, the seat kept for its rejoin); "online: premove notice" was then refused.
 * So a scenario that starts a game resigns it through the app's real control (the in-game Resign and its "Resign?" dialog) and waits until the app shows that the seat is
 * given up: a finished game, or (4-seat, where the others play on) the Resign control disabled.
 *
 * Pure helpers (judged on trees) + `endOnlineGame(dev, control)` that drives them; `androidEndGame.test.ts` pins both, and that the friend-room scenarios call it.
 */
import { findNodes } from './hierarchy.mjs';

/** The title of the app's own Resign dialog (src/components/AppAlert.tsx: `appAlert('Resign?', ...)` on the 2-player, 4-seat and Bughouse screens). */
export const RESIGN_TITLE = 'Resign?';

/** The dialog's title node, or null when no Resign dialog is up. */
export function resignDialogTitle(list) {
  return list.find((n) => n.text === RESIGN_TITLE && n.bounds) ?? null;
}

/** The dialog's button with these words: the nearest one BELOW its title (the game's own "Resign" control is further down, under the overlay). */
export function resignDialogButton(list, word = 'Resign') {
  const title = resignDialogTitle(list);
  if (!title) return null;
  return findNodes(list, { text: word }).filter((n) => n.bounds && n.bounds.y1 >= title.bounds.y2 - 2).sort((a, b) => a.bounds.y1 - b.bounds.y1)[0] ?? null;
}

/** Whether the tree shows the seat given up: a finished game (a game-over node, or the result's words), or the game's Resign control disabled (a resigned 4-seat seat). */
export function seatGivenUp(list) {
  // (not a bare "lost": "Connection lost - trying to reconnect" is a live game)
  if (list.some((n) => /^game-over/.test(n.id ?? '') || /\b(won|wins|resigned|game over|you lost|team lost)\b/i.test(n.text ?? ''))) return true;
  if (resignDialogTitle(list)) return false;
  return list.some((n) => {
    if ((n.text !== 'Resign' && n.desc !== 'Resign') || !n.bounds) return false;
    const owner = n.clickable ? n : list.find((p) => p.index === n.parent);
    return owner ? owner.enabled === false : false;
  });
}

/**
 * The same said by the app itself (command #97b): `state` is the beacon's report of a multi-seat board (src/components/MultiSeatBoard.tsx), whose position names who is out, how, in its fifth field
 * ("0r4m", "-" for nobody: src/logic/multiSeat/state.ts). It needs no accessibility dump, so it also works while the others play on and the screen never stands still.
 */
export function multiSeatOut(state, seat) {
  if (typeof state?.position !== 'string') return false;
  return Boolean(state.result) || new RegExp(`^(\\d[mrt])*${seat}[mrt]`).test(state.position.split(' ')[4] ?? '');
}

/**
 * Resigns the game on screen through the app's real control and waits until the seat is given up. `control` is the step that opens the dialog
 * (e.g. `{ id: 'bughouse-resign' }`, `{ text: 'Resign' }`). Bounded: 4 taps of the control, 15 s for the dialog each, 40 s for the result.
 * `gaveUp(ms)`: waits at most so long for the app to SAY that the seat is given up (the beacon); then no dump judges the result. Omitted: the tree does.
 * Returns '' when the game was ended (or already over), else the problem (the caller records it: the next scenario would find the account seated).
 */
export async function endOnlineGame(dev, control, { dialogMs = 15_000, resultMs = 40_000, attempts = 4, gaveUp = /** @type {null | ((ms: number) => Promise<boolean>)} */ (null) } = {}) {
  const read = async () => (await dev.dump().catch(() => null)) ?? [];
  const isGivenUp = async () => (gaveUp ? gaveUp(0) : seatGivenUp(await read()));
  if (await isGivenUp()) return '';
  let lastError = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await dev.runSteps([control]);
      const dialog = await dev.waitFor('the Resign dialog', (list) => resignDialogTitle(list) !== null, dialogMs);
      const confirm = resignDialogButton(dialog, 'Resign');
      if (!confirm) throw new Error('the Resign dialog has no Resign button below its title');
      dev.tap(confirm.bounds.cx, confirm.bounds.cy);
      if (!gaveUp) await dev.waitFor('the seat given up', seatGivenUp, resultMs);
      else if (!(await gaveUp(resultMs))) throw new Error(`the app did not say within ${resultMs} ms that the seat is given up`);
      return '';
    } catch (e) {
      lastError = String(e?.message ?? e).slice(0, 200);
      if (await isGivenUp()) return '';
    }
  }
  return `the game this scenario started could not be ended through Resign (${lastError}): the next scenario would find this account seated`;
}
