/**
 * One LOCAL multi-seat game as the screen keeps it (command #89, MULTISEAT_SPEC.md section 14): the engine's state, the clocks, what was played, and the earlier positions for Undo.
 * PURE and immutable; every rule is the engine's (logic/multiSeat), nothing here decides who is out or who won.
 *
 * UNDO goes back to before the last move or resignation, with the clocks of that instant. A flag fall leaves no snapshot of its own: a position restored with 0 ms on the clock would fall
 * again at once, so Undo after a flag takes back the move before it.
 */
import type { TimeControl } from '../types/timeControl';
import {
  EMPTY,
  KNIGHT,
  PAWN,
  BISHOP,
  ROOK,
  QUEEN,
  PIECE_LETTERS,
  activeSeats,
  cellName,
  fileOf,
  isActive,
  isInCheck,
  playMove,
  removeSeat,
  seatOf,
  startGame,
  typeOf,
  type Applied,
  type EliminationReason,
  type Move,
  type MultiSeatEvent,
  type MultiSeatState,
  type SeatCount,
} from './multiSeat';
import { clockAfterMove, hasFlagged, settleClock, startClock, type MultiSeatClock } from './multiSeatClock';

export interface CapturedPiece {
  /** The engine's piece code (its owner and its type). */
  readonly piece: number;
  /** Its owner was already out when it was taken. */
  readonly grey: boolean;
}

export type LogEntry =
  | { readonly kind: 'move'; readonly seat: number; readonly text: string; readonly captured: CapturedPiece | null }
  | { readonly kind: 'passed'; readonly seat: number }
  | { readonly kind: 'eliminated'; readonly seat: number; readonly reason: EliminationReason };

interface Moment {
  readonly state: MultiSeatState;
  readonly clock: MultiSeatClock;
  readonly lastMove: Move | null;
  readonly log: readonly LogEntry[];
}

export interface LocalGame extends Moment {
  readonly past: readonly Moment[];
}

/** `state`: a test seam, a position to begin from instead of the start. */
export const newLocalGame = (seats: SeatCount, timeControl: TimeControl, now: number, state: MultiSeatState = startGame(seats)): LocalGame => ({
  state,
  clock: startClock(state.seats, timeControl, now),
  lastMove: null,
  log: [],
  past: [],
});

/**
 * A move as the players read it: the piece's letter (none for a pawn), from and to by the names of MULTISEAT_SPEC.md section 2, `x` for a capture, `=Q` for a promotion, `+` when the move
 * leaves any other player's king attacked (a mate is said by the log entry after it: the seat is out). Castling is O-O / O-O-O.
 */
export function moveLabel(before: MultiSeatState, move: Move, after: MultiSeatState): string {
  const type = typeOf(before.cells[move.from]);
  const check = activeSeats(after).some((seat) => seat !== before.turn && isInCheck(after, seat)) ? '+' : '';
  if (move.kind === 'castle') return `${fileOf(move.to) === 6 ? 'O-O' : 'O-O-O'}${check}`;
  const letter = type === PAWN ? '' : PIECE_LETTERS[type];
  const promotion = move.promotion ? `=${PIECE_LETTERS[move.promotion]}` : '';
  return `${letter}${cellName(move.from)}${move.captured === EMPTY ? '-' : 'x'}${cellName(move.to)}${promotion}${check}`;
}

/** What the move list says about one step of the engine (the online game's list is made of the same entries, multiSeatOnline.ts). */
export function entriesOf(before: MultiSeatState, applied: Applied): LogEntry[] {
  return applied.events.flatMap((event: MultiSeatEvent): LogEntry[] => {
    switch (event.kind) {
      case 'move': {
        const { captured } = event.move;
        const taken = captured === EMPTY ? null : { piece: captured, grey: !isActive(before, seatOf(captured)) };
        return [{ kind: 'move', seat: event.seat, text: moveLabel(before, event.move, applied.state), captured: taken }];
      }
      case 'gameOver':
        return [];
      default:
        return [event];
    }
  });
}

const momentOf = (game: LocalGame, clock: MultiSeatClock): Moment => ({ state: game.state, clock, lastMove: game.lastMove, log: game.log });

/** The seat to move has run out of time: it is out. The same game when it still has some. */
export function flagIfDue(game: LocalGame, now: number): LocalGame {
  if (!hasFlagged(game.clock, game.state, now)) return game;
  const applied = removeSeat(game.state, game.state.turn, 'timeout');
  return { ...game, state: applied.state, clock: settleClock(game.clock, game.state, now), log: [...game.log, ...entriesOf(game.state, applied)] };
}

/** Plays a legal move of the seat to move. A move that arrives after its flag fell is not played: the seat is out. */
export function playLocal(game: LocalGame, move: Move, now: number): LocalGame {
  if (hasFlagged(game.clock, game.state, now)) return flagIfDue(game, now);
  const applied = playMove(game.state, move);
  return {
    state: applied.state,
    clock: clockAfterMove(game.clock, game.state, now),
    lastMove: move,
    log: [...game.log, ...entriesOf(game.state, applied)],
    past: [...game.past, momentOf(game, settleClock(game.clock, game.state, now))],
  };
}

/** `seat` resigns, on its turn or not. */
export function resignLocal(game: LocalGame, seat: number, now: number): LocalGame {
  if (game.state.result || !isActive(game.state, seat)) return game;
  const clock = settleClock(game.clock, game.state, now);
  const applied = removeSeat(game.state, seat, 'resignation');
  return { ...game, state: applied.state, clock, log: [...game.log, ...entriesOf(game.state, applied)], past: [...game.past, momentOf(game, clock)] };
}

/** Where Undo goes: the last moment, or with `humans` (bots play the other seats) the last one in which it was one of those seats' turn. -1 = nowhere. */
const undoTarget = (game: LocalGame, humans?: readonly number[]): number =>
  game.state.result ? -1 : game.past.reduce((found, moment, i) => (humans === undefined || humans.includes(moment.state.turn) ? i : found), -1);

export const canUndo = (game: LocalGame, humans?: readonly number[]): boolean => undoTarget(game, humans) >= 0;

export function undoLocal(game: LocalGame, now: number, humans?: readonly number[]): LocalGame {
  const target = undoTarget(game, humans);
  if (target < 0) return game;
  const moment = game.past[target];
  return { ...moment, clock: { ...moment.clock, since: now }, past: game.past.slice(0, target) };
}

// --- What the screen shows, read from the game -------------------------------------------------------------------------------------------------------------

/** Usual piece values, by engine type (1 pawn .. 6 king). Only shown, never part of a rule: this game has no points. */
const VALUE_OF_TYPE: Readonly<Record<number, number>> = { [PAWN]: 1, [KNIGHT]: 3, [BISHOP]: 3, [ROOK]: 5, [QUEEN]: 9 };

/** The value of the pieces a seat still has on the board (the king counts nothing). */
export const materialOf = (state: MultiSeatState, seat: number): number =>
  state.cells.reduce((sum, piece) => (piece !== EMPTY && seatOf(piece) === seat ? sum + (VALUE_OF_TYPE[typeOf(piece)] ?? 0) : sum), 0);

/** What a seat has taken, the pawns first. */
export function capturedBy(log: readonly LogEntry[], seat: number): CapturedPiece[] {
  return log.flatMap((entry) => (entry.kind === 'move' && entry.seat === seat && entry.captured ? [entry.captured] : [])).sort((a, b) => typeOf(a.piece) - typeOf(b.piece));
}

export type SeatStatus =
  | { readonly kind: 'eliminated'; readonly reason: EliminationReason }
  /** Its last turn was skipped (stalemate), and it has not been its turn since. */
  | { readonly kind: 'stalemated' }
  | { readonly kind: 'check' }
  | { readonly kind: 'toMove' }
  | { readonly kind: 'waiting' }
  /** The game is over and the seat is first, alone or not. */
  | { readonly kind: 'first'; readonly shared: boolean };

export function seatStatus({ state, log }: Pick<LocalGame, 'state' | 'log'>, seat: number): SeatStatus {
  const gone = state.out.find((one) => one.seat === seat);
  if (gone) return { kind: 'eliminated', reason: gone.reason };
  if (state.result) return { kind: 'first', shared: state.result.winners.length > 1 };
  if (isInCheck(state, seat)) return { kind: 'check' };
  if (state.turn === seat) return { kind: 'toMove' };
  const own = log.filter((entry) => entry.seat === seat);
  return { kind: own.length > 0 && own[own.length - 1].kind === 'passed' ? 'stalemated' : 'waiting' };
}
