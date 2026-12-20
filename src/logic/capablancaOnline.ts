/**
 * Capablanca C6a (command #82): the app side of an ONLINE Capablanca / Capablanca Random game. The server owns the rules and the position (its FEN is shown,
 * never one computed here); the capablanca engine (logic/capablanca, the same rules the server runs) is used only to (a) know which wire text a move of the
 * board is, (b) learn the captured piece of a move the server reports (for the captured pieces / "+N") and (c) rebuild the move list after a rejoin or for a
 * spectator. No chess.js anywhere: a 10 x 8 FEN is not an 8 x 8 one.
 */
import { applyMove, capablancaFen, legalMoves, moveToSan, parseCapablancaFen, pieceAt, type CapablancaMove, type CapablancaPosition } from './capablanca';
import { capablancaStartFen, type CapablancaVariant } from './capablancaGame';
import type { Move, PieceType } from '../types/chess';

/** The Capablanca variant a match / room payload carries, or null for every other game (the two flags are mutually exclusive on the server). */
export function capablancaVariantOfFlags(flags: { isCapablanca?: boolean; isCapablancaRandom?: boolean }): CapablancaVariant | null {
  if (flags.isCapablancaRandom === true) return 'caparandom';
  if (flags.isCapablanca === true) return 'capablanca';
  return null;
}

/** The position a game STARTED from: the server's own start (`initialFen`, which a CRC room always sends) or else the classic Capablanca array. */
export function capablancaOnlineStartFen(variant: CapablancaVariant, initialFen?: string | null): string {
  if (initialFen) return initialFen;
  return capablancaStartFen(variant, 0);
}

const isCastle = (m: CapablancaMove) => m.kind === 'castleKingside' || m.kind === 'castleQueenside';

function appMoveOf(pos: CapablancaPosition, move: CapablancaMove): Move {
  const captured = move.kind === 'enPassant' ? 'p' : isCastle(move) ? null : pieceAt(pos, move.to);
  return {
    from: move.from,
    to: move.to,
    san: moveToSan(pos, move),
    ...(move.promotion ? { promotion: move.promotion as Move['promotion'] } : {}),
    ...(captured ? { captured: captured.toLowerCase() as PieceType } : {}),
  };
}

/** A move as the server reports it (opponent_move, spectator_move, a rejoin / spectate history entry). */
export interface CapablancaServerMove {
  from?: string;
  to?: string;
  promotion?: string;
  san?: string;
}

/**
 * Which legal move of `fenBefore` the server reported. The SAN decides first (it names a CRC castle apart from a king step with the same squares); then
 * from + to + promotion (a castle as king from + king destination, the form the server reports). Null when nothing matches (a desync: the caller still shows
 * the server's SAN and FEN).
 */
export function capablancaMoveFromServer(fenBefore: string, reported: CapablancaServerMove): { move: Move; legal: CapablancaMove } | null {
  const pos = parseCapablancaFen(fenBefore);
  const moves = legalMoves(pos);
  const bySan = reported.san ? moves.find((m) => moveToSan(pos, m) === reported.san) : undefined;
  const byText =
    bySan ??
    moves.find((m) => !isCastle(m) && m.from === reported.from && m.to === reported.to && (m.promotion ?? undefined) === (reported.promotion ?? undefined)) ??
    moves.find((m) => isCastle(m) && m.from === reported.from && (m.to === reported.to || m.rookFrom === reported.to));
  if (!byText) return null;
  return { move: appMoveOf(pos, byText), legal: byText };
}

/**
 * The make_move text of a move the board played on `fenBefore`. A castle is ALWAYS sent "king takes rook" (king from + its rook's square): in Capablanca Random
 * the king's destination can also be a plain king step, and the server resolves both forms (capablancaRoom.ts), so the rook form is the one that cannot be
 * misread. Every other move is from + to (+ the promotion letter, 'a' / 'c' included). Null when the move is not legal there (never sent).
 */
export function capablancaWireMove(fenBefore: string, move: Pick<Move, 'from' | 'to' | 'promotion' | 'san'>): { from: string; to: string; promotion?: string } | null {
  const found = capablancaMoveFromServer(fenBefore, move);
  if (found === null) return null;
  const { legal } = found;
  if (isCastle(legal) && legal.rookFrom !== undefined) return { from: legal.from, to: legal.rookFrom };
  return { from: legal.from, to: legal.to, ...(legal.promotion ? { promotion: legal.promotion } : {}) };
}

/** One ply of a rebuilt history: the move (null when the engine could not follow the server: shown by its SAN only) and the FEN after it. */
export interface CapablancaPly {
  move: Move;
  fenAfter: string;
}

/**
 * The move list of a game from its start and the server's history (a rejoin, a spectator joining late). The FENs are the engine's replay of the server's
 * moves; when the replay cannot follow (a desync) the rest keeps the server's SAN with the last known position, and the caller shows the server's live FEN.
 */
export function capablancaReplayHistory(startFen: string, variant: CapablancaVariant, history: readonly CapablancaServerMove[]): CapablancaPly[] {
  const plies: CapablancaPly[] = [];
  let fen = startFen;
  let broken = false;
  for (const reported of history) {
    const found = broken ? null : capablancaMoveFromServer(fen, reported);
    if (found === null) {
      broken = true;
      plies.push({ move: { from: reported.from ?? '', to: reported.to ?? '', san: reported.san ?? '?' }, fenAfter: fen });
      continue;
    }
    fen = capablancaFen(applyMove(parseCapablancaFen(fen), found.legal), variant);
    plies.push({ move: found.move, fenAfter: fen });
  }
  return plies;
}
