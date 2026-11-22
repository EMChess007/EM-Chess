/**
 * THE "ALREADY PLAYING ON ANOTHER DEVICE" REFUSAL (command #70b). The server (backend `accountSeats.ts`, ACCOUNT_BUSY_PLAYING) refuses a queue, a challenge or a friend
 * room while the account holds a seat in a live game. The sentence alone left the player stuck when the game was held for THIS device (the app had left it, or was
 * restarted): so the screen that shows it offers what can free the seat -
 * - this device has the game's rejoin record (activeGameStorage) -> a "Return to your game" button that reopens it;
 * - it does not -> how to free it: resign it on the device that plays it, or wait - it ends by itself (its clock, or the abandonment of a seat left away).
 */

/** The start of the server's sentence (mirrors `ACCOUNT_BUSY_PLAYING` in backend src/game/accountSeats.ts; pinned there and here as literals). */
export const ACCOUNT_BUSY_PLAYING_PREFIX = 'This account is already playing a game on another device';

/** The button shown when this device holds the game's rejoin record. */
export const ACCOUNT_BUSY_REJOIN_LABEL = 'Return to your game';

/** The line shown when it does not. */
export const ACCOUNT_BUSY_FREE_HELP =
  'To free this account: resign that game on the device that plays it, or wait - the game ends by itself when its clock runs out or the seat stays away too long.';

/** Whether a refusal is the server's "already playing a game" one (not the "searching" one: a search on another device ends when that device cancels it). */
export function isAccountBusyPlaying(error: string | null | undefined): boolean {
  return typeof error === 'string' && error.startsWith(ACCOUNT_BUSY_PLAYING_PREFIX);
}

/** What the refusal offers: the rejoin when this device has the record, else the help line. */
export type AccountBusyOffer = { kind: 'rejoin'; label: string; rejoin: () => void } | { kind: 'help'; text: string };

export function accountBusyOffer(rejoin: (() => void) | null): AccountBusyOffer {
  return rejoin ? { kind: 'rejoin', label: ACCOUNT_BUSY_REJOIN_LABEL, rejoin } : { kind: 'help', text: ACCOUNT_BUSY_FREE_HELP };
}

/** Finds this device's rejoin for the signed-in account (App.tsx gives it to the screens): resolves to the action that reopens the saved game, or null. */
export type FindSavedGame = () => Promise<(() => void) | null>;
