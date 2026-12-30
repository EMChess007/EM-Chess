/**
 * 3, 5 and 6 Player Chess ONLINE - every sentence of their screens (commands #93, #97; MULTISEAT_SPEC.md sections 17, 20), pure: who sits where, the line above the board, how a seat went out, the queue, the leave
 * dialog. The rules' own words stay in multiSeatUi.ts.
 */
import { graceSecondsLeft } from './fourPlayerOnlineUi';
import { MULTI_SEATS, validateMultiVariant, type MultiActiveGameSummary, type MultiMatchFoundPayload, type MultiQueueUpdatePayload, type MultiSeatInfo, type MultiTimeControl, type MultiVariant } from './multiSeatWire';
import { MULTI_SEAT_NAMES } from './multiSeatBoardView';
import { seatStatus } from './multiSeatGame';
import type { MultiDeparture, MultiOnlineView } from './multiSeatOnline';
import { gameStatusText, multiSeatTitle } from './multiSeatUi';
import { shortenWords } from './wordFit';

export const multiVariantTitle = (variant: MultiVariant): string => multiSeatTitle(MULTI_SEATS[variant]);

/** The names on the seat cards and in the result table: "Ana (you)", "Ben", "Bot (Amateur)". */
export const playerNames = ({ seats, mySeat }: Pick<MultiOnlineView, 'seats' | 'mySeat'>): string[] => seats.map(({ name }, seat) => (seat === mySeat ? `${name} (you)` : name));

/**
 * How many characters of one word a seat card shows on one line: `seats` cards side by side in the window (12 dp of strip padding, 4 dp between cards, 14 dp of card padding and border), 9 dp a character,
 * which holds in the widest font of the device matrix with the largest text. A longer word of an account's name is shortened (`shortenWords`).
 */
export const cardWordLimit = (windowWidth: number, seats: number): number => Math.max(6, Math.floor(((windowWidth - 12 - 4 * (seats - 1)) / seats - 14) / 9));

/**
 * The same for the small cards of the side panel (5 and 6 players), three to a row in `panelWidth`: 4 dp between cards, 6 dp of card padding and border (the name may use 2 dp of the padding on each
 * side), 8 dp a character of their smaller text. The narrowest panel (260 dp) gives 10, the length of the longest word of a bot's name.
 */
export const gridWordLimit = (panelWidth: number): number => Math.max(6, Math.floor(((panelWidth - 4 * 2) / 3 - 4) / 8));

/** The same for the sentences of that side panel (whose turn it is, who left): 12 dp of padding on each side, 14 dp a character. The accessibility label has the whole name. */
export const panelWordLimit = (panelWidth: number): number => Math.max(9, Math.floor((panelWidth - 12 * 2) / 14));

/** The longest word of a name in the list of live games: whole on a 320 dp window with the largest text. */
const LIST_WORD = 18;

/** The card's line for a player who is away: "offline · 32s" until the seat is out, "offline" when nothing counts (Daily, or the seat is out already). Null when the player is there. */
export function awayText(seat: MultiSeatInfo, seatsAt: number, now: number): string | null {
  if (seat.kind === 'bot' || seat.connected) return null;
  const left = graceSecondsLeft(seat, seatsAt, now);
  return left === null ? 'offline' : `offline · ${left}s`;
}

const seatAndName = (view: MultiOnlineView, seat: number): string => `${MULTI_SEAT_NAMES[seat]} (${view.seats[seat].name})`;

/** The line above the board. */
export function onlineStatusText(view: MultiOnlineView): string {
  const { state, gameOver, mySeat, seats } = view;
  if (gameOver?.reason === 'abandoned') return 'Game abandoned — no result';
  const status = seatStatus(view, state.turn);
  if (state.result) return gameStatusText(state, status);
  const { turn } = state;
  if (turn === mySeat) return status.kind === 'check' ? 'Your move — you are in check!' : 'Your move';
  if (seats[turn].kind === 'bot') return `${MULTI_SEAT_NAMES[turn]} (bot) is thinking…`;
  const check = status.kind === 'check' ? ' — in check!' : '';
  return seats[turn].connected ? `${seatAndName(view, turn)} to move${check}` : `${seatAndName(view, turn)} is offline${check}`;
}

const LEFT_TEXT: Readonly<Record<MultiDeparture['how'], string>> = { clock: 'ran out of time', resign: 'resigned', abandon: 'stayed away too long' };

/** How the last seat went out, when it was not by a move; the board shows its pieces grey. */
export function departureText(view: MultiOnlineView): string | null {
  if (!view.departure) return null;
  const { seat, how } = view.departure;
  return `${seat === view.mySeat ? 'You' : seatAndName(view, seat)} ${LEFT_TEXT[how]}: the army is out and turns grey.`;
}

// --- Leaving and resigning ----------------------------------------------------------------------------------------------------------------------------------

/** A control of a day or more is Daily: the app's live ones end at 60 minutes (logic/timeControls.ts). */
const DAILY_FROM_SECONDS = 86400;

export const LEAVE_TITLE = 'Leave the game?';
/** What the server does with an empty seat (MULTISEAT_SPEC.md section 16): out after 45 s; with a Daily control nobody is out for being away. */
export const leaveMessage = ({ initialSeconds }: Pick<MultiTimeControl, 'initialSeconds'>): string =>
  initialSeconds >= DAILY_FROM_SECONDS
    ? 'Your seat stays yours, and on your turn your clock keeps running. You can return until the game ends.'
    : 'Come back within 45s, or your army is out and turns grey. No bot takes your seat.';
export const RESIGN_MESSAGE = 'Your army turns grey: its pieces stay on the board, do nothing and can be captured. The others play on, and you can watch.';

// --- Queue --------------------------------------------------------------------------------------------------------------------------------------------------

const NUMBER_WORDS: Readonly<Record<number, string>> = { 3: 'three', 5: 'five', 6: 'six' };

export function multiQueueText(update: MultiQueueUpdatePayload | null): { title: string; detail: string } {
  if (!update) return { title: 'Looking for a game…', detail: 'Joining the queue.' };
  return {
    title: `${update.queued} of ${update.needed} players`,
    detail: `The game starts when ${NUMBER_WORDS[update.needed] ?? update.needed} players are here. No bots in Quick Match: to play with bots, open a room with Challenge Friend.`,
  };
}

/** Plays on only when the server names the game that was asked for. */
export const isMatchOf = (requested: MultiVariant, match: Pick<MultiMatchFoundPayload, 'variant'>): boolean => {
  const echoed = validateMultiVariant(match.variant);
  return echoed.ok && echoed.value === requested;
};
export const WRONG_MATCH = 'The server started a different game than the one you asked for. You have left it.';

export const describeMultiGame = (game: MultiActiveGameSummary): string => game.seats.map(({ name }) => shortenWords(name, LIST_WORD)).join(' · ');
