/**
 * Capablanca (command #79b): the captured pieces and the material lead shown next to each player's clock, exactly the way the classic vs-Bot screen counts them
 * (BotGameScreen: computeCapturedMaterial + materialValue of logic/material.ts). A player's row lists the opponent's pieces they took, in play order; the side ahead
 * shows "+N" (N = the difference of the captured values). A promotion counts the way the classic screen counts it: only captures count, and a promoted piece
 * that is taken counts as the piece it became (the move's `captured` is the piece standing on the square).
 *
 * Point values: logic/analysis.ts PIECE_VALUES (P 1, N 3, B 3, R 5, Q 9, archbishop 7, chancellor 8). A 7 / C 8 are OUR OWN choice (CAPABLANCA_SPEC.md, "Captured
 * pieces and material"): no published table could be read from this project's sessions. They are display points only; the bot evaluates with its own
 * centipawns (capablancaBot.ts PIECE_VALUES).
 */
import type { Move, PieceColor, PieceType } from '../types/chess';
import { computeCapturedMaterial, materialValue } from './material';

export interface CapablancaMaterialRow {
  /** The opponent's pieces this player took, in play order. */
  readonly captured: PieceType[];
  /** The colour the captured icons are drawn in (the opponent's). */
  readonly iconColor: PieceColor;
  /** This player's lead in points; 0 when level or behind. */
  readonly advantage: number;
}

/** Both players' rows after `moves` (the game's moves in order; `firstMover` = the side to move in the game's first position). */
export function capablancaMaterialRows(moves: readonly Pick<Move, 'captured'>[], firstMover: PieceColor): Record<PieceColor, CapablancaMaterialRow> {
  const second: PieceColor = firstMover === 'w' ? 'b' : 'w';
  const { whiteCaptured, blackCaptured } = computeCapturedMaterial(moves.map((m, i) => ({ captured: m.captured, moverColor: i % 2 === 0 ? firstMover : second })));
  const diff = materialValue(whiteCaptured) - materialValue(blackCaptured);
  return {
    w: { captured: whiteCaptured, iconColor: 'b', advantage: diff > 0 ? diff : 0 },
    b: { captured: blackCaptured, iconColor: 'w', advantage: diff < 0 ? -diff : 0 },
  };
}

/** The side to move of a Capablanca FEN (its second field). */
export function capablancaFenTurn(fen: string): PieceColor {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}
