/**
 * 3 Player Chess against bots (command #90, MULTISEAT_SPEC.md section 15): who sits where, and what the screen says. PURE. One human, a bot of the app's roster (logic/bots.ts) on every other seat.
 */
import { DEFAULT_BOT_ELO } from './fourPlayer';
import { botDisplayName } from './fourPlayerBots';
import type { MultiSeatState, SeatCount } from './multiSeat';
import { MULTI_SEAT_NAMES } from './multiSeatBoardView';
import type { SeatStatus } from './multiSeatGame';
import { gameStatusText } from './multiSeatUi';

export interface MultiSeatBotSetup {
  readonly humanSeat: number;
  /** One ELO per seat. The human's own is not used, but kept: changing colours changes no other seat's bot. */
  readonly elos: readonly number[];
  /** One level for all bots: choosing a bot for one seat chooses it for all. */
  readonly sameLevel: boolean;
}

export const defaultBotSetup = (seats: SeatCount): MultiSeatBotSetup => ({ humanSeat: 0, elos: new Array<number>(seats).fill(DEFAULT_BOT_ELO), sameLevel: true });

export const botSeatsOf = ({ humanSeat, elos }: MultiSeatBotSetup): number[] => elos.map((_, seat) => seat).filter((seat) => seat !== humanSeat);

export const withHumanSeat = (setup: MultiSeatBotSetup, humanSeat: number): MultiSeatBotSetup => ({ ...setup, humanSeat });

export const withBotElo = (setup: MultiSeatBotSetup, seat: number, elo: number): MultiSeatBotSetup => ({
  ...setup,
  elos: setup.elos.map((old, other) => (setup.sameLevel || other === seat ? elo : old)),
});

/** Turning it on gives every seat the first bot's level. */
export const withSameLevel = (setup: MultiSeatBotSetup, sameLevel: boolean): MultiSeatBotSetup => {
  const next = { ...setup, sameLevel };
  return sameLevel ? withBotElo(next, 0, setup.elos[botSeatsOf(setup)[0]]) : next;
};

/** Who plays each seat: "You", or the bot's name. */
export const playersOf = ({ humanSeat, elos }: MultiSeatBotSetup): string[] => elos.map((elo, seat) => (seat === humanSeat ? 'You' : botDisplayName(elo)));

/** The line above the board. */
export function botGameStatusText(state: MultiSeatState, turn: SeatStatus, setup: MultiSeatBotSetup): string {
  if (state.result) return gameStatusText(state, turn);
  if (state.turn === setup.humanSeat) return turn.kind === 'check' ? 'Your move — you are in check!' : 'Your move';
  return `${MULTI_SEAT_NAMES[state.turn]} (${botDisplayName(setup.elos[state.turn])}) is thinking…`;
}
