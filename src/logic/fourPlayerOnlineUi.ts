/**
 * 4 Player Chess ONLINE — the wording and list-building the screens need, kept pure for the same reason as `fourPlayerOnline.ts` (no
 * renderer in the tests): who is sitting where and what to call them, the queue line, the result table, the combined Spectate list and the
 * chat log. Nothing here talks to the socket or to React.
 *
 * Both variants share these helpers (4 Player Giveaway, FOUR_PLAYER_GIVEAWAY_SPEC.md section 8): the variant-dependent wording lives in
 * `fourPlayerVariant.ts`, and every function here that needs it takes the variant as an OPTIONAL last argument defaulting to 4 Player Chess, so the
 * Chess screens' behaviour is exactly what it was.
 *
 * The seat names and badges are the spec's exact wording (FOUR_PLAYER_ONLINE_SPEC.md §6.2, §8): a fill bot is "Bot (Amateur)"; a seat a
 * bot took over keeps the human's name and gets a "bot playing" badge; a human who dropped shows "offline" with the grace countdown.
 */

import { SEAT_NAMES, deserialize, rulesFor, type FourPlayerState, type Seat } from './fourPlayer';
import { chaturajiResultRows } from './chaturajiUi';
import type { FourOnlineView } from './fourPlayerOnline';
import { describeResultNote, rankSeats, statusSuffix } from './fourPlayerVariant';
import { fourVariantOf, validateFourVariant, type FourActiveGameSummary, type FourGameOverPayload, type FourMatchFoundPayload, type FourQueueUpdatePayload, type FourSeatInfo, type FourVariant } from './fourPlayerWire';
import type { ActiveGameSummary } from '../types/multiplayer';
import { variantFromWireFlags, variantTitlePrefix } from './onlineVariants';
import type { BugActiveGameSummary } from './bughouse/wire';
import { multiSeatTitle } from './multiSeatUi';
import { MULTI_SEATS, MULTI_VARIANTS, type MultiActiveGameSummary } from './multiSeatWire';

// --- Seats --------------------------------------------------------------------------------------------------------------------------

export interface FourSeatLabel {
  /** The line under the clock: the player's name, "(you)" for the viewer's own seat. */
  name: string;
  /** A second small line, or null: "bot playing" (a takeover) or "offline · 32s" (a human inside the grace period). */
  badge: string | null;
}

/** Whole seconds of the 45 s grace left for a disconnected human, counted down from when the seats were received; never below 0. */
export function graceSecondsLeft(seat: Pick<FourSeatInfo, 'graceMsLeft'>, seatsAt: number, now: number): number | null {
  if (seat.graceMsLeft === undefined) return null;
  return Math.max(0, Math.ceil((seat.graceMsLeft - Math.max(0, now - seatsAt)) / 1000));
}

export function seatLabel(seat: FourSeatInfo, isMe: boolean, seatsAt: number, now: number): FourSeatLabel {
  const name = isMe ? `${seat.name} (you)` : seat.name;
  if (seat.kind === 'bot') return { name, badge: seat.botReason === 'takeover' ? 'bot playing' : null };
  if (!seat.connected) {
    const left = graceSecondsLeft(seat, seatsAt, now);
    return { name, badge: left === null ? 'offline' : `offline · ${left}s` };
  }
  return { name, badge: null };
}

export function seatLabels(view: Pick<FourOnlineView, 'seats' | 'seatsAt' | 'mySeat'>, now: number): FourSeatLabel[] {
  return view.seats.map((seat, index) => seatLabel(seat, view.mySeat === index, view.seatsAt, now));
}

// --- Status and result ---------------------------------------------------------------------------------------------------------------

const seatName = (seat: Seat): string => SEAT_NAMES[seat];

function describeWinners(winners: readonly Seat[]): string {
  const names = winners.map(seatName).join(' & ');
  return winners.length > 1 ? `Game over — ${names} tie` : `Game over — ${names} wins`;
}

/** The status line above the board. */
export function describeStatus(view: FourOnlineView): string {
  if (view.gameOver) return view.gameOver.reason === 'abandoned' ? 'Game abandoned — no result' : describeWinners(view.gameOver.winners);
  const result = view.state.result;
  if (result) return describeWinners(result.winners);
  const turn = view.state.turn;
  const info = view.seats[turn];
  const check = statusSuffix(view.state, turn); // " — in check!" (Chess) / " — must capture" (Giveaway)
  if (view.mySeat === turn) return `Your move${check}`;
  if (info.kind === 'bot') return `${seatName(turn)} (bot) is thinking…`;
  if (!info.connected) return `${seatName(turn)} (${info.name}) is offline${check}`;
  return `${seatName(turn)} (${info.name}) to move${check}`;
}

export interface FourResultRow {
  place: number;
  seat: Seat;
  name: string;
  score: number;
  winner: boolean;
}

/**
 * The final ranking. 4 Player Chess: highest score first, ties by seat order. Giveaway (`scores` are PIECES LEFT there): the winner first, then the fewest pieces.
 * Empty for an abandoned game: it has no result, so no scores are shown.
 */
export function resultRows(gameOver: FourGameOverPayload, seats: readonly FourSeatInfo[], variant: FourVariant = 'ffa'): FourResultRow[] {
  if (gameOver.reason === 'abandoned') return [];
  return rankSeats(variant, gameOver.scores, gameOver.winners)
    .map((seat, index) => ({ place: index + 1, seat, name: seats[seat]?.name ?? seatName(seat), score: gameOver.scores[seat] ?? 0, winner: gameOver.winners.includes(seat) }));
}

export interface ChaturajiOnlineRow extends FourResultRow {
  /** Points that are the surviving-kings bonus (0 for everyone but the last seat standing). */
  bonus: number;
  /** "12 points — 3 from play + 9 for 3 kings left" (or just "9 points"). */
  detail: string;
}

/**
 * Chaturaji's final table with its points breakdown. The scores are the SERVER's (`four_game_over.scores`); the final snapshot in the same payload says how many kings were
 * left for the bonus. An unreadable snapshot costs only the breakdown (every row still shows the server's score). Empty for an abandoned game.
 */
export function chaturajiOnlineRows(gameOver: FourGameOverPayload, seats: readonly FourSeatInfo[]): ChaturajiOnlineRow[] {
  if (gameOver.reason === 'abandoned') return [];
  let final: Pick<FourPlayerState, 'rules' | 'status' | 'kings'> | null = null;
  try {
    final = deserialize(gameOver.state, rulesFor('chaturaji'));
  } catch {
    final = null;
  }
  const rules = rulesFor('chaturaji');
  const fallback = { rules, status: ['frozen', 'frozen', 'frozen', 'frozen'] as FourPlayerState['status'], kings: [-1, -1, -1, -1] };
  return chaturajiResultRows(final ?? fallback, gameOver.scores, gameOver.winners, gameOver.reason).map((row) => ({
    place: row.place,
    seat: row.seat,
    name: seats[row.seat]?.name ?? seatName(row.seat),
    score: row.total,
    winner: row.winner,
    bonus: row.bonus,
    detail: row.detail,
  }));
}

export function describeFourResultNote(reason: FourGameOverPayload['reason'], variant: FourVariant = 'ffa', winners: readonly Seat[] = []): string {
  return describeResultNote({ reason, winners }, variant);
}

/** Whether leaving now abandons a live seat (so the screen must confirm, and the menu can offer "Return to your game"). */
export function isLiveSeat(view: Pick<FourOnlineView, 'mySeat' | 'gameOver' | 'state'>): boolean {
  return view.mySeat !== null && !view.gameOver && !view.state.result;
}

/** The leave dialog, exactly as decided: a bot plays on after the grace period, and the player can come back until the game ends. */
export const LEAVE_GAME_TITLE = 'Leave the game?';
export const LEAVE_GAME_MESSAGE = 'A bot takes your seat after 45s. You can return until the game ends.';

// --- Queue ----------------------------------------------------------------------------------------------------------------------------

/** Whole seconds until the bots fill the table, or null while fewer than two people are waiting. Counted from when the update arrived. */
export function fillSecondsLeft(update: FourQueueUpdatePayload | null, receivedAt: number, now: number): number | null {
  // EQUIVALENT-MUTANT NOTE (mutation set W5, "ui: fill countdown for one player"): `=== null` is spelled out for the reader; `Number.isFinite(null)`
  // is already false, so dropping it changes no result (the null/NaN/Infinity cases are pinned in the tests anyway).
  if (!update || update.fillInMs === null || !Number.isFinite(update.fillInMs)) return null;
  return Math.max(0, Math.ceil((update.fillInMs - Math.max(0, now - receivedAt)) / 1000));
}

export function describeQueue(update: FourQueueUpdatePayload | null, secondsLeft: number | null): { title: string; detail: string } {
  if (!update) return { title: 'Looking for a game…', detail: 'Joining the queue.' };
  const people = `${update.queued} ${update.queued === 1 ? 'player' : 'players'} waiting`;
  if (secondsLeft === null) return { title: people, detail: 'Waiting for at least one more player. Bots fill the empty seats once two are here.' };
  return { title: people, detail: `Bots fill the empty seats in ${secondsLeft}s, sooner if more players join.` };
}

// --- Queue: asking for a variant, and checking that is what we got --------------------------------------------------------------

/**
 * The `four_join_queue` payload (before validation). The `variant` field is sent ONLY for a variant other than 4 Player Chess (decision D15): a Chess player's payload is
 * byte-for-byte what every released client sends, so an older server and this one see the same thing.
 */
export function joinQueueRequest(timeControl: { initialSeconds: number; incrementSeconds: number; label: string }, variant: FourVariant): Record<string, unknown> {
  return {
    timeControl: { initialSeconds: timeControl.initialSeconds, incrementSeconds: timeControl.incrementSeconds },
    timeControlLabel: timeControl.label,
    ...(variant !== 'ffa' ? { variant } : {}),
  };
}

export type FourMatchCheck = { ok: true } | { ok: false; error: string };

/**
 * Decision D15 (rollout safety): an older server ignores a `variant` it does not know and would queue the player into a Chess game, so the client plays on
 * only when `four_match_found` EXPLICITLY names the game it asked for. Chess is the default for a missing field (an older server only has Chess), Giveaway and Chaturaji need
 * its echo. Any other mismatch - or a value that is not a known variant - is refused.
 */
export function checkMatchVariant(requested: FourVariant, match: Pick<FourMatchFoundPayload, 'variant'>): FourMatchCheck {
  const echoed = validateFourVariant(match.variant);
  if (echoed.ok && echoed.value === requested) return { ok: true };
  return {
    ok: false,
    error:
      requested === 'giveaway' || requested === 'chaturaji'
        ? `This server does not support ${requested === 'chaturaji' ? 'Chaturaji' : '4 Player Giveaway'} yet, so it started a different game. You have left it. Please try again later.`
        : 'The server started a different game than the one you asked for. You have left it.',
  };
}

// --- Chat ----------------------------------------------------------------------------------------------------------------------------

export interface FourChatEntry {
  id: number;
  /** null for the viewer's own line. (A number: the chat of 5 and 6 Player Chess is this one too.) */
  fromSeat: number | null;
  name: string;
  text: string;
  mine: boolean;
}

export const FOUR_CHAT_LOG_MAX = 200;

/** Appends a line, keeping the newest FOUR_CHAT_LOG_MAX (a chatty room cannot grow the log for ever). Ids only grow. */
export function appendChat(log: readonly FourChatEntry[], entry: Omit<FourChatEntry, 'id'>, max: number = FOUR_CHAT_LOG_MAX): FourChatEntry[] {
  const id = (log.length > 0 ? log[log.length - 1].id : 0) + 1;
  const next = [...log, { ...entry, id }];
  return next.length > max ? next.slice(next.length - max) : next;
}

// --- Spectate list -------------------------------------------------------------------------------------------------------------------

export type SpectateRow =
  | { key: string; kind: 'header'; title: string }
  | { key: string; kind: 'two'; game: ActiveGameSummary }
  | { key: string; kind: 'four'; game: FourActiveGameSummary }
  | { key: string; kind: 'bughouse'; game: BugActiveGameSummary }
  | { key: string; kind: 'multiSeat'; game: MultiActiveGameSummary };

/** "A + D vs B + C": Team 1 holds seats 0 and 3 (Board A White and Board B Black), Team 2 seats 1 and 2 (bughouse/types.ts). */
export const describeBughouseGame = (game: BugActiveGameSummary): string => {
  const name = (seat: number) => game.seats[seat]?.name ?? '?';
  return `${name(0)} + ${name(3)} vs ${name(1)} + ${name(2)}`;
};

/**
 * One list for all kinds of game. A section appears only when it has games; `four`, `bughouse` and `multiSeat` are null when the server could not list those games at all (an older
 * server without the handlers), which must not hide the 2-player list.
 */
export function buildSpectateRows(
  two: readonly ActiveGameSummary[],
  four: readonly FourActiveGameSummary[] | null,
  bughouse: readonly BugActiveGameSummary[] | null = null,
  multiSeat: readonly MultiActiveGameSummary[] | null = null,
): SpectateRow[] {
  const rows: SpectateRow[] = [];
  // Each 4-seat variant gets its own section (the list rows are tagged by the header they sit under); a server that predates Giveaway sends no variant = Chess.
  // A game of a variant this client does not know (a newer server) is left out rather than listed under the wrong name - opening it could not work anyway.
  const chess = (four ?? []).filter((game) => fourVariantOf(game) === 'ffa');
  const giveaway = (four ?? []).filter((game) => fourVariantOf(game) === 'giveaway');
  if (chess.length > 0) {
    rows.push({ key: 'header:four', kind: 'header', title: '4 Player Chess' });
    for (const game of chess) rows.push({ key: `four:${game.roomId}`, kind: 'four', game });
  }
  if (giveaway.length > 0) {
    rows.push({ key: 'header:fourGiveaway', kind: 'header', title: '4 Player Giveaway' });
    for (const game of giveaway) rows.push({ key: `four:${game.roomId}`, kind: 'four', game });
  }
  const chaturaji = (four ?? []).filter((game) => fourVariantOf(game) === 'chaturaji');
  if (chaturaji.length > 0) {
    rows.push({ key: 'header:fourChaturaji', kind: 'header', title: 'Chaturaji' });
    for (const game of chaturaji) rows.push({ key: `four:${game.roomId}`, kind: 'four', game });
  }
  if (bughouse !== null && bughouse.length > 0) {
    rows.push({ key: 'header:bughouse', kind: 'header', title: 'Crazy Bughouse' });
    for (const game of bughouse) rows.push({ key: `bughouse:${game.roomId}`, kind: 'bughouse', game });
  }
  // A section for each number of players. As above: a game of this family this client does not know (a newer server) is left out.
  for (const variant of MULTI_VARIANTS) {
    const games = (multiSeat ?? []).filter((game) => game.variant === variant);
    if (games.length === 0) continue;
    rows.push({ key: `header:${variant}`, kind: 'header', title: multiSeatTitle(MULTI_SEATS[variant]) });
    for (const game of games) rows.push({ key: `multiSeat:${game.roomId}`, kind: 'multiSeat', game });
  }
  if (two.length > 0) {
    if (rows.length > 0) rows.push({ key: 'header:two', kind: 'header', title: 'Head to head' });
    for (const game of two) rows.push({ key: `two:${game.roomId}`, kind: 'two', game });
  }
  return rows;
}

/**
 * A 2-player row of the Spectate list: "Capablanca · ana vs ben" (command #83). The variant comes from the server's wire flags (variantTitlePrefix: the same words as the
 * matchmaking title); a plain game has no prefix. An older server sends only `isChess960`, which still names Chess960 and leaves every other game unprefixed.
 */
export const describeTwoPlayerGame = (game: ActiveGameSummary): string => `${variantTitlePrefix(variantFromWireFlags(game))}${game.whiteUsername} vs ${game.blackUsername}`;

export const describeFourGame = (game: FourActiveGameSummary): string => game.seats.map((seat) => seat.name).join(' · ');
