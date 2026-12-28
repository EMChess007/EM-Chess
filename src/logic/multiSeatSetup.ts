/**
 * Who sits where in a local multi-seat game (command #91, MULTISEAT_SPEC.md section 15), and what follows from it. PURE. As in the 4 Player games there is no "mode": one controller per seat, a human
 * at the device or a bot of the app's roster, in any mix with at least one human. All human = pass and play; one human = against bots.
 */
import { DEFAULT_BOT_ELO, type SeatController } from './fourPlayer/setup';
import { controllerName } from './fourPlayerBots';
import { isActive, type MultiSeatState, type SeatCount } from './multiSeat';
import { MULTI_SEAT_NAMES } from './multiSeatBoardView';
import type { SeatStatus } from './multiSeatGame';
import { gameStatusText } from './multiSeatUi';

/** By seat; its length is the number of seats. */
export type MultiSeatSetup = readonly SeatController[];

/** The bots play 3 Player Chess only: on 5 and 6 seats their search is neither tuned nor measured yet (T7b). */
export const botsAvailable = (seats: number): boolean => seats === 3;

/** Red is the human, every other seat a bot, as the 4 Player setup begins too; where no bot can play, everybody is a human. */
export const defaultSetup = (seats: SeatCount): MultiSeatSetup =>
  Array.from({ length: seats }, (_, seat): SeatController => (seat === 0 || !botsAvailable(seats) ? { kind: 'human' } : { kind: 'bot', elo: DEFAULT_BOT_ELO }));

export const withSeat = (setup: MultiSeatSetup, seat: number, controller: SeatController): MultiSeatSetup => setup.map((old, other) => (other === seat ? controller : old));

export const isHuman = (setup: MultiSeatSetup, seat: number): boolean => setup[seat].kind === 'human';

export const humanSeatsOf = (setup: MultiSeatSetup): number[] => setup.flatMap(({ kind }, seat) => (kind === 'human' ? [seat] : []));

/**
 * The human whose turn it is, or the next one to come: the board is turned to that seat, and while bots play that seat may queue a premove. When no human is left in the game it is the one who went
 * out last (the board stays as it was).
 */
export function humanToPlay(state: MultiSeatState, setup: MultiSeatSetup): number {
  for (let step = 0; step < state.seats; step++) {
    const seat = (state.turn + step) % state.seats;
    if (isHuman(setup, seat) && isActive(state, seat)) return seat;
  }
  const gone = state.out.map(({ seat }) => seat).filter((seat) => isHuman(setup, seat));
  return gone.length > 0 ? gone[gone.length - 1] : 0;
}

/** Who plays each seat, for the seat cards and the result; undefined when everybody is a human at the device. The one human against bots is "You". */
export function playersOf(setup: MultiSeatSetup): string[] | undefined {
  const humans = humanSeatsOf(setup).length;
  if (humans === setup.length) return undefined;
  return setup.map((controller) => (controller.kind === 'human' && humans === 1 ? 'You' : controllerName(controller)));
}

/** The line above the board. */
export function statusLine(state: MultiSeatState, turn: SeatStatus, setup: MultiSeatSetup): string {
  const mover = setup[state.turn];
  if (!state.result && mover.kind === 'bot') return `${MULTI_SEAT_NAMES[state.turn]} (${controllerName(mover)}) is thinking…`;
  if (state.result || humanSeatsOf(setup).length > 1) return gameStatusText(state, turn);
  return turn.kind === 'check' ? 'Your move — you are in check!' : 'Your move';
}
