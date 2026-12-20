export type PieceColor = 'w' | 'b';

// A user's color preference before a bot game starts — 'random' is resolved to an actual
// PieceColor once the game begins (see BotGameScreen).
export type ColorChoice = PieceColor | 'random';

/** 'm' (Commoner) only ever appears in Knightmate, where 'k' is the ROYAL KNIGHT and there is no 'n' -- see knightmate.ts. */
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k' | 'm' | 'a' | 'c';
// 'a' (archbishop = bishop + knight) and 'c' (chancellor = rook + knight) only ever appear in Capablanca / Capablanca Random (logic/capablanca, 10 x 8 board).

export interface Piece {
  type: PieceType;
  color: PieceColor;
}

export type Square = string;

export interface BoardSquare {
  square: Square;
  piece: Piece | null;
}

/** A piece an Atomic explosion removed from the board, and where it stood — see Move.exploded. */
export interface ExplodedPiece {
  square: Square;
  piece: Piece;
}

/** Spell Chess only — a spell cast as the first half of a turn, before the move; see spellChess.ts
 * and Move.spell below. Defined here (like ExplodedPiece above) rather than in spellChess.ts so that
 * module can import it alongside Move/Piece/PieceColor without types/chess.ts depending on logic/. */
export type SpellCast = { type: 'freeze'; center: Square; squares: Square[] } | { type: 'jump'; square: Square };

import type { CrazyhouseState } from '../logic/crazyhouse';

export interface Move {
  from: Square;
  to: Square;
  /** 'k' only ever appears in Giveaway (Antichess), where a pawn may promote to a king — see
   * ChessEngineOptions.giveaway. */
  promotion?: 'n' | 'b' | 'r' | 'q' | 'k' | 'm' | 'a' | 'c';
  san: string;
  /** Fog of War only - the notation WITH its '+'/'#' as chess.js computed it on the engine's own board; `san` has them stripped
   * because no Fog of War player is ever told about a check (see fogOfWarNotation.ts). Never show this to a player in a live game. */
  trueSan?: string;
  /** The type of piece captured by this move (regular capture or en passant), if any. */
  captured?: PieceType;
  /** Atomic only — every piece the move's explosion removed: the capturing piece, the captured
   * piece and every non-pawn neighbour of the landing square, each on the square it stood on (the
   * captured pawn of an en passant capture is on its own square, not the landing square). Absent
   * for every other mode and for non-capturing moves. */
  exploded?: ExplodedPiece[];
  /** Duck Chess only — the square the duck was placed on as the second half of this turn (see
   * duckChess.ts); shown after the move as "e4 @g6" and carried per ply in GameHistoryEntry.duckSquare.
   * Absent for every other mode, and for the move that captures a king (the game ends with no placement). */
  duck?: string;
  /** Spell Chess only — the spell (if any) cast immediately before this move, see spellChess.ts's
   * SpellCast and spellMoveNotation. Absent for every other mode, and for a turn nothing was cast on. */
  spell?: SpellCast;
  /** Crazyhouse only — set for a DROP: the type of the piece placed from the reserve onto `to` (`from` equals `to`; a drop is a
   * single-action turn, not a two-step one like Duck Chess). Its SAN is "N@f3". Absent for every ordinary move. */
  drop?: PieceType;
  /** Crazyhouse only — the reserve and promoted-piece state AFTER this ply (see crazyhouse.ts). Screens copy it into
   * GameHistoryEntry.crazyhouse, exactly as Duck Chess copies move.duck into duckSquare. */
  crazyhouse?: CrazyhouseState;
}

export type GameStatus = 'playing' | 'checkmate' | 'stalemate' | 'draw' | 'check';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
