/**
 * Multi-seat chess: the engine side of premoves (command #90; the rules and the shared step / hook are in premove.ts and usePremove.ts, as for the 4 Player games).
 * A premove is from / to CELLS, and the piece to promote to when a pawn reaches the back rank of another half. Nothing about it is checked when it is queued: `resolvePremove` asks the
 * engine once the turn is back. PURE.
 */
import { PAWN, PIECE_LETTERS, cellName, isActive, legalMoves, ownerOf, pieceOf, rankOf, type Move, type MultiSeatState } from './multiSeat';

export interface MultiSeatPremove {
  readonly from: number;
  readonly to: number;
  /** 0 = not a promotion. */
  readonly promotion: number;
}

/** Whether `seat` may queue a premove now: still in the game, and somebody else is to move (on its own turn it simply moves). */
export const canPremove = (state: MultiSeatState, seat: number): boolean => !state.result && isActive(state, seat) && state.turn !== seat;

/** Whether moving `seat`'s piece from -> to would promote it, i.e. the premove needs a piece. */
export const isPromotionPremove = (state: MultiSeatState, seat: number, from: number, to: number): boolean =>
  state.cells[from] === pieceOf(seat, PAWN) && rankOf(to) === 0 && ownerOf(to) !== seat;

/** The legal move the premove means in THIS position, or null (blocked, captured, pinned, in check, not this seat's turn). */
export function resolvePremove(state: MultiSeatState, seat: number, premove: MultiSeatPremove): Move | null {
  if (state.turn !== seat) return null;
  return legalMoves(state).find((move) => move.from === premove.from && move.to === premove.to && move.promotion === premove.promotion) ?? null;
}

/** "0e2-0e4", "0b2-1b1=N": for the "Premove queued" line. */
export const describePremove = ({ from, to, promotion }: MultiSeatPremove): string => `${cellName(from)}-${cellName(to)}${promotion ? `=${PIECE_LETTERS[promotion]}` : ''}`;
