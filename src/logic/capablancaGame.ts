/**
 * Capablanca C2 (command #77): the app side of a Capablanca / Capablanca Random game - the adapter that lets the ONE 2-player board (ChessBoard, its touches,
 * its promotion picker) play the 10 x 8 engine of logic/capablanca, the game's start position, its result and its texts. Spec: CAPABLANCA_SPEC.md.
 *
 * The rules are the engine's (logic/capablanca, proven against Fairy-Stockfish); nothing here decides a rule. A position travels as its FEN
 * (capablancaFen, the variant's own castling field), exactly as an 8 x 8 position travels through ChessBoard as a FEN.
 */
import {
  CAPABLANCA_START,
  applyMove,
  capablancaFen,
  capablancaGameResult,
  crcSetupFromSeed,
  gameStatus,
  isInCheck,
  legalMoves,
  moveToSan,
  parseCapablancaFen,
  pieceAt,
  type CapablancaMove,
  type CapablancaPosition,
  type CapablancaResult,
  type CapablancaVariant,
} from './capablanca';
import { CAPABLANCA_GEOMETRY } from './capablanca/engine';
import { displayGrid } from './boardGeometry';
import type { ChessEngine } from './ChessEngine';
import type { BoardSquare, GameStatus, Move, Piece, PieceColor, PieceType } from '../types/chess';

export type { CapablancaVariant } from './capablanca';
export { CAPABLANCA_GEOMETRY };

/** The name a player sees. */
export function capablancaVariantName(variant: CapablancaVariant): string {
  return variant === 'caparandom' ? 'Capablanca Random' : 'Capablanca';
}

/** The start of a new game: the classic array, or (CRC) the setup a 32-bit seed chooses - the same seed gives the same setup on every device (crcSetupFromSeed). */
export function capablancaStartFen(variant: CapablancaVariant, seed: number): string {
  return variant === 'caparandom' ? crcSetupFromSeed(seed).fen : capablancaFen(parseCapablancaFen(CAPABLANCA_START), 'capablanca');
}

/** A fresh 32-bit seed for a CRC game (Math.random: which setup a NEW game gets is not a rule; a test passes its own seed). */
export function newCrcSeed(): number {
  return Math.floor(Math.random() * 0x100000000) >>> 0;
}

function toPiece(letter: string | null): Piece | null {
  if (letter === null) return null;
  const lower = letter.toLowerCase();
  return { type: lower as PieceType, color: letter === lower ? 'b' : 'w' };
}

/** The engine's move as an app Move: from, to (a castling king's destination), the promotion, SAN, the captured piece. */
function toAppMove(pos: CapablancaPosition, move: CapablancaMove): Move {
  const isCastle = move.kind === 'castleKingside' || move.kind === 'castleQueenside';
  const captured = move.kind === 'enPassant' ? 'p' : isCastle ? null : pieceAt(pos, move.to);
  return {
    from: move.from,
    to: move.to,
    san: moveToSan(pos, move),
    ...(move.promotion ? { promotion: move.promotion as Move['promotion'] } : {}),
    ...(captured ? { captured: captured.toLowerCase() as PieceType } : {}),
  };
}

/**
 * Which legal move a tap from `from` to `to` means. A plain move to that square first; then a castling move whose KING lands there; then a castling move whose
 * ROOK stands there ("king takes rook", the way a CRC castle that shares its squares with a king step is reached - Fairy-Stockfish's chess960 UCI does the same).
 */
export function resolveCapablancaTap(moves: readonly CapablancaMove[], from: string, to: string, promotion?: string): CapablancaMove | null {
  const fromHere = moves.filter((m) => m.from === from);
  const castles = (m: CapablancaMove) => m.kind === 'castleKingside' || m.kind === 'castleQueenside';
  return (
    fromHere.find((m) => !castles(m) && m.to === to && (m.promotion ?? undefined) === (promotion ?? undefined)) ??
    fromHere.find((m) => castles(m) && m.to === to) ??
    fromHere.find((m) => castles(m) && m.rookFrom === to) ??
    null
  );
}

/** The methods of ChessEngine that ChessBoard calls on a 2-player position. The Capablanca adapter has exactly these (the compiler checks the signatures). */
export type BoardRulesEngine = Pick<ChessEngine, 'getBoard' | 'getTurn' | 'getStatus' | 'isGameOver' | 'getLegalMoves' | 'getPieceAt' | 'move' | 'getFen' | 'getLegalDropSquares'>;

/**
 * A Capablanca position behind ChessBoard's engine interface (BoardRulesEngine). `move` advances THIS object (like ChessEngine.move on its chess.js board), so the
 * board uses it the same way: a scratch instance per tried move, a memoized one per FEN.
 */
export class CapablancaBoardEngine implements BoardRulesEngine {
  private pos: CapablancaPosition;
  private movesCache: CapablancaMove[] | null = null;

  constructor(
    fen: string,
    private readonly variant: CapablancaVariant,
  ) {
    this.pos = parseCapablancaFen(fen);
  }

  private moves(): CapablancaMove[] {
    this.movesCache ??= legalMoves(this.pos);
    return this.movesCache;
  }

  getBoard(): BoardSquare[][] {
    return displayGrid(CAPABLANCA_GEOMETRY, 'w').map((row) => row.map((square) => ({ square, piece: toPiece(pieceAt(this.pos, square)) })));
  }

  getTurn(): PieceColor {
    return this.pos.turn;
  }

  /** 'checkmate' / 'stalemate' from the engine, 'draw' for the other automatic draws (capablancaGameResult needs the history: the 50-move rule is visible here,
   * repetition only to the screen), else 'check' / 'playing'. */
  getStatus(): GameStatus {
    const status = gameStatus(this.pos);
    if (status.kind === 'checkmate') return 'checkmate';
    if (status.kind === 'stalemate') return 'stalemate';
    const result = capablancaGameResult([this.pos]);
    if (result.kind !== 'ongoing') return 'draw';
    return isInCheck(this.pos) ? 'check' : 'playing';
  }

  isGameOver(): boolean {
    const status = this.getStatus();
    return status === 'checkmate' || status === 'stalemate' || status === 'draw';
  }

  /** Every square a tap can send this piece to: each move's destination, and for a castling move also its rook's square (king takes rook). */
  getLegalMoves(square: string): string[] {
    const out = new Set<string>();
    for (const m of this.moves()) {
      if (m.from !== square) continue;
      out.add(m.to);
      if (m.rookFrom !== undefined) out.add(m.rookFrom);
    }
    return [...out];
  }

  getPieceAt(square: string): Piece | null {
    return toPiece(pieceAt(this.pos, square));
  }

  move(from: string, to: string, promotion?: Move['promotion']): Move | null {
    const move = resolveCapablancaTap(this.moves(), from, to, promotion);
    if (move === null) return null;
    const appMove = toAppMove(this.pos, move);
    this.pos = applyMove(this.pos, move);
    this.movesCache = null;
    return appMove;
  }

  getFen(): string {
    return capablancaFen(this.pos, this.variant);
  }

  getLegalDropSquares(): string[] {
    return [];
  }
}

/** The result of a game from its FENs (start first): the engine's decision (capablancaGameResult, Fairy-Stockfish's order). */
export function capablancaResultOfFens(fens: readonly string[]): CapablancaResult {
  return capablancaGameResult(fens.map(parseCapablancaFen));
}

/** The status line of a finished game, or null while it goes on. */
export function capablancaResultText(result: CapablancaResult): string | null {
  switch (result.kind) {
    case 'checkmate':
      return `Checkmate — ${result.winner === 'w' ? 'White' : 'Black'} wins`;
    case 'stalemate':
      return 'Draw by stalemate';
    case 'insufficientMaterial':
      return 'Draw by insufficient material';
    case 'fiftyMoves':
      return 'Draw by the 50-move rule';
    case 'threefold':
      return 'Draw by threefold repetition';
    default:
      return null;
  }
}
