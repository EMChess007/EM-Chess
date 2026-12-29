/**
 * Every sentence of the multi-seat games (3 players: command #89; 5 and 6: command #94): the game's name, the seats' states, the result, the rules sheet. PURE, so the tests read them without a screen.
 * The rules sheet says what MULTISEAT_SPEC.md decides (sections 3, 5, 6, 7; Q1 - Q8); a change of a rule there changes the sheet here.
 */
import { MULTI_SEAT_NAMES } from './multiSeatBoardView';
import type { SeatStatus } from './multiSeatGame';
import type { EliminationReason, MultiSeatState, ResultReason, SeatCount } from './multiSeat';

export const multiSeatTitle = (seats: SeatCount): string => `${seats} Player Chess`;
export const THREE_PLAYER_TITLE = multiSeatTitle(3);
export const MULTI_SEAT_SUBTITLE = 'Last player standing';

/** (2 seats are the geometry's own proof against classic chess, no game of the app.) */
const NUMBER_WORDS: Readonly<Record<SeatCount, string>> = { 2: 'Two', 3: 'Three', 5: 'Five', 6: 'Six' };
/** Each half-board has two of the board's edges. */
const SIDES: Readonly<Record<SeatCount, string>> = { 2: 'four-sided', 3: 'six-sided', 5: 'ten-sided', 6: 'twelve-sided' };
/** The names in turn order. */
const turnOrder = (seats: SeatCount): string => MULTI_SEAT_NAMES.slice(0, seats).join(', ');

/** The setup screen's words about the game. */
export function multiSeatIntro(seats: SeatCount): string {
  const [first, ...rest] = MULTI_SEAT_NAMES.slice(0, seats);
  const order = seats === 3 ? `${first} moves first, then ${rest.join(', then ')}.` : `${first} moves first, then ${rest.join(', ')}. The game is played with the phone on its side.`;
  return `${NUMBER_WORDS[seats]} players, one ${SIDES[seats]} board. Checkmate a player to put them out — the last one standing wins. ${order}`;
}

/** Under the seats of the setup when no bot can take one (`botsAvailable`). */
export const BOTS_COMING_SOON = 'Bots for 5/6 players: coming soon';

const ELIMINATION_TEXT: Readonly<Record<EliminationReason, string>> = { checkmate: 'checkmated', resignation: 'resigned', timeout: 'out of time' };

/** The word on a seat's card. */
export function seatStatusText(status: SeatStatus): string {
  switch (status.kind) {
    case 'eliminated':
      return `eliminated: ${ELIMINATION_TEXT[status.reason]}`;
    case 'stalemated':
      return 'stalemated: skips';
    case 'check':
      return 'in check';
    case 'toMove':
      return 'to move';
    case 'waiting':
      return 'waiting';
    case 'first':
      return status.shared ? 'shared first' : 'winner';
  }
}

const namesOf = (seats: readonly number[]): string => seats.map((seat) => MULTI_SEAT_NAMES[seat]).join(' & ');

/** The line above the board. */
export function gameStatusText(state: MultiSeatState, turn: SeatStatus): string {
  if (!state.result) return `${MULTI_SEAT_NAMES[state.turn]} to move${turn.kind === 'check' ? ' — in check!' : ''}`;
  const { winners } = state.result;
  return winners.length === 1 ? `Game over — ${namesOf(winners)} wins` : `Game over — draw: ${namesOf(winners)} share first place`;
}

const RESULT_NOTES: Readonly<Record<ResultReason, string>> = {
  lastStanding: 'Last player standing.',
  repetition: 'Draw: the same position came up three times.',
  fiftyRounds: 'Draw: 50 rounds without a capture or a pawn move.',
  kingsOnly: 'Draw: only kings are left.',
  stalemate: 'Draw: stalemate with two players left.',
  allStalemated: 'Draw: nobody has a legal move.',
};

export const resultNote = (reason: ResultReason): string => RESULT_NOTES[reason];

export interface ResultRow {
  readonly seat: number;
  readonly place: number;
  readonly winner: boolean;
  /** "winner", "shared first place", or how and when the seat went out. */
  readonly text: string;
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];

/** The final table, best place first; the eliminated in the reverse order of their elimination (the engine's places). */
export function resultRows(state: MultiSeatState): ResultRow[] {
  const { result } = state;
  if (!result) return [];
  return result.places
    .map((place, seat): ResultRow => {
      const order = state.out.findIndex((gone) => gone.seat === seat);
      const winner = result.winners.includes(seat);
      const text = winner ? (result.winners.length === 1 ? 'winner' : 'shared first place') : `eliminated ${ORDINALS[order]}: ${ELIMINATION_TEXT[state.out[order].reason]}`;
      return { seat, place, winner, text };
    })
    .sort((a, b) => a.place - b.place || a.seat - b.seat);
}

export interface RulesSection {
  readonly title: string;
  readonly lines: readonly string[];
}

/** 5 and 6 players only: how the board that does not fit a phone is seen. */
const ZOOM_RULES: RulesSection = {
  title: 'Zoom',
  lines: ['Pinch with two fingers to zoom, or press + and -. Drag an empty square with one finger to move the zoomed board.', 'Fit shows the whole board again. Moves work the same at any zoom.'],
};

export const multiSeatRules = (seats: SeatCount): RulesSection[] => [
  {
    title: 'The goal',
    lines: [
      `${NUMBER_WORDS[seats]} armies, everyone against everyone. The last player standing wins.`,
      `Red moves first, then the turn goes clockwise: ${turnOrder(seats)}.`,
    ],
  },
  {
    title: 'The board',
    lines: [
      `Each player owns half a chessboard. The ${NUMBER_WORDS[seats].toLowerCase()} halves meet at one point in the middle.`,
      'The pieces move as in normal chess. A straight line simply runs on into the next half.',
    ],
  },
  ...(seats === 3 ? [] : [ZOOM_RULES]),
  {
    title: 'Through the centre',
    lines: [
      `A bishop, a queen moving diagonally or a capturing pawn that passes the centre may go on into ${seats === 3 ? 'either' : 'any'} other half, always on its own colour. The square you choose names the way.`,
      'Rooks, and queens moving straight, have only one way.',
      'Near the centre a knight can reach up to ten squares.',
    ],
  },
  {
    title: 'Pawns',
    lines: [
      `A pawn walks away from its own side and promotes on the back rank of ${seats === 3 ? 'either' : 'any'} opponent.`,
      'En passant: only the player who moves right after the double step may capture.',
    ],
  },
  {
    title: 'Check and mate',
    lines: [
      'You may never leave your own king attacked by anyone. A king is never captured.',
      'Mate is decided when your turn comes. Until then another player may break it up.',
      'Checkmate, resigning or running out of time eliminates a player.',
      'An eliminated army turns grey: it does not move or give check, it blocks the way, and anyone may capture it, the king too.',
    ],
  },
  {
    title: 'Stalemate and draws',
    lines: [
      'With three or more players left, a player who has no legal move but is not in check skips the turn and plays again when a move exists.',
      'With two players left, stalemate is a draw.',
      'It is also a draw after the same position three times, 50 rounds without a capture or a pawn move, or when only kings are left. The players still in the game share first place.',
    ],
  },
];
