/**
 * Capablanca C6c (command #84): the PGN of a Capablanca / Capablanca Random game - written when a Local or Bot game ends (saved to the history like every other
 * variant) and read back to replay a game from the history (Local, Bot, and Online games whose PGN the server stored) or from a pasted / imported PGN.
 *
 * The format is the server's (backend src/game/pgn.ts buildPgn + rooms.ts variantPgnTag), which is the app's buildPgn (logic/pgn.ts) with the variant tag:
 *   [Result "..."] [Variant "Capablanca" | "Caparandom"] ([SetUp "1"] [FEN "<start>"] when the game did not start from the classic Capablanca array: always for
 *   Capablanca Random), a blank line, the movetext with the engine's SAN (archbishop A, chancellor C, castling O-O / O-O-O; capablanca/san.ts) and the result.
 * "Caparandom" is Fairy-Stockfish's / pychess's name of Capablanca Random Chess. The server writes [FEN] for a classic game too (its start differs from the 8 x 8
 * one); reading accepts both. Reading accepts the forms sanToMove accepts, plus PGN comments, NAGs and variations (skipped).
 *
 * The moves are never judged here: every SAN goes through the 10 x 8 engine (sanToMove), and a PGN with one move the engine cannot read is refused whole (null).
 * Analysis of a Capablanca game is NOT offered (roadmap "analysis for all variants"): the replay only steps through the moves.
 */
import type { GamePayload } from '../api/client';
import type { Move, PieceColor } from '../types/chess';
import type { TimeControl } from '../types/timeControl';
import { parseCapablancaFen, sanToMove, type CapablancaResult } from './capablanca';
import { CapablancaBoardEngine, capablancaStartFen, type CapablancaVariant } from './capablancaGame';
import { formatSanMoves } from './sanFormat';

/** The [Variant] tag of each variant (the server's variantPgnTag writes the same two names). */
export const CAPABLANCA_PGN_VARIANT_TAGS: Readonly<Record<CapablancaVariant, string>> = { capablanca: 'Capablanca', caparandom: 'Caparandom' };

/** Which Capablanca variant a PGN's [Variant] tag names, or null for any other game. Also accepted: "Capablanca Random", "CRC" (any letter case). */
export function capablancaVariantOfPgn(pgn: string): CapablancaVariant | null {
  const tag = /\[Variant\s+"([^"]*)"\s*\]/i.exec(pgn)?.[1]?.trim().toLowerCase();
  if (tag === 'capablanca') return 'capablanca';
  if (tag === 'caparandom' || tag === 'capablanca random' || tag === 'crc') return 'caparandom';
  return null;
}

/** The classic start array as the app writes it (capablancaFen, the `capablanca` castling field). */
const CLASSIC_START_FEN = capablancaStartFen('capablanca', 0);

/** The PGN of a game: `initialFen` = its start, `sans` = its moves' SAN (the engine's), `result` = "1-0" / "0-1" / "1/2-1/2" / "*". */
export function buildCapablancaPgn(variant: CapablancaVariant, initialFen: string, sans: readonly string[], result: string): string {
  const fenParts = initialFen.split(' ');
  const startTurn: 'w' | 'b' = fenParts[1] === 'b' ? 'b' : 'w';
  const startMoveNumber = parseInt(fenParts[5], 10) || 1;
  const tags = [`[Result "${result}"]`, `[Variant "${CAPABLANCA_PGN_VARIANT_TAGS[variant]}"]`];
  if (variant === 'caparandom' || initialFen !== CLASSIC_START_FEN) tags.push('[SetUp "1"]', `[FEN "${initialFen}"]`);
  return `${tags.join('\n')}\n\n${formatSanMoves(startTurn, startMoveNumber, [...sans])} ${result}`.trim();
}

/** A game read back from its PGN: the start FEN, every FEN after it (fens[0] = the start), the moves (app Move objects with the engine's SAN). */
export interface CapablancaReplay {
  readonly variant: CapablancaVariant;
  readonly initialFen: string;
  readonly fens: readonly string[];
  readonly moves: readonly Move[];
  /** The [Result] tag, when the PGN has one ("1-0" / "0-1" / "1/2-1/2" / "*"). */
  readonly result: string | null;
}

const RESULT_TOKENS = new Set(['1-0', '0-1', '1/2-1/2', '*']);

/** The SAN tokens of a PGN's movetext: tags, {comments}, ;comments, (nested variations), NAGs, move numbers and the result removed. */
export function capablancaMovetextTokens(pgn: string): string[] {
  const text = pgn
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/;[^\n]*/g, ' ');
  let depth = 0;
  let flat = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else flat += depth > 0 ? ' ' : ch;
  }
  return flat
    .split(/\s+/)
    .filter((t) => t.length > 0 && !/^\$\d+$/.test(t))
    .map((t) => t.replace(/^\d+\.+/, ''))
    .filter((t) => t.length > 0 && !RESULT_TOKENS.has(t));
}

/**
 * Reads a Capablanca / Capablanca Random PGN (the app's, the server's or another program's) and replays every move through the 10 x 8 engine. null when the PGN
 * is not a Capablanca game (no such [Variant] tag), its [FEN] is not a valid 10 x 8 position, or any move is not exactly one legal move of its position.
 */
export function replayCapablancaPgn(pgn: string): CapablancaReplay | null {
  const variant = capablancaVariantOfPgn(pgn);
  if (variant === null) return null;
  const fenTag = /\[FEN\s+"([^"]+)"\s*\]/i.exec(pgn)?.[1];
  let fen: string;
  try {
    fen = new CapablancaBoardEngine(fenTag ?? CLASSIC_START_FEN, variant).getFen();
  } catch {
    return null;
  }
  const initialFen = fen;
  const fens = [fen];
  const moves: Move[] = [];
  for (const san of capablancaMovetextTokens(pgn)) {
    const move = sanToMove(parseCapablancaFen(fen), san);
    if (move === null) return null;
    const engine = new CapablancaBoardEngine(fen, variant);
    // Castling goes by its rook's square ("king takes rook"): in Capablanca Random the king's square can also be a plain king step (resolveCapablancaTap).
    const played = engine.move(move.from, move.rookFrom ?? move.to, move.promotion as Move['promotion']);
    if (played === null) return null;
    fen = engine.getFen();
    moves.push(played);
    fens.push(fen);
  }
  const result = /\[Result\s+"([^"]*)"\s*\]/i.exec(pgn)?.[1] ?? null;
  return { variant, initialFen, fens, moves, result };
}

/** How a finished Local / Bot game ended, beyond the engine's own result. */
export interface CapablancaEnding {
  readonly result: CapablancaResult;
  readonly timeoutWinner: PieceColor | null;
  readonly resignedBy: PieceColor | null;
  readonly drawAgreed: boolean;
}

/** The PGN result of a game: the engine's result first (it ended the game before any later click could), then the flag, a resignation, a draw by agreement; null while it goes on. */
export function capablancaPgnResult(ending: CapablancaEnding): '1-0' | '0-1' | '1/2-1/2' | null {
  const { result } = ending;
  if (result.kind === 'checkmate') return result.winner === 'w' ? '1-0' : '0-1';
  if (result.kind !== 'ongoing') return '1/2-1/2';
  if (ending.timeoutWinner !== null) return ending.timeoutWinner === 'w' ? '1-0' : '0-1';
  if (ending.resignedBy !== null) return ending.resignedBy === 'w' ? '0-1' : '1-0';
  if (ending.drawAgreed) return '1/2-1/2';
  return null;
}

/**
 * The POST /games (or on-device history) payload of a finished Local / Bot Capablanca game, null while it goes on or before the first move - the same contract as
 * buildGamePayload (logic/gamePayload.ts) for the 8 x 8 games. `isChess960` stays false: a CRC game is told apart by its [Variant] tag, never by that flag.
 */
export function buildCapablancaGamePayload(args: {
  variant: CapablancaVariant;
  initialFen: string;
  moves: readonly Move[];
  ending: CapablancaEnding;
  timeControl: TimeControl;
  opponentType: 'bot' | 'human';
  opponentElo?: number | null;
}): GamePayload | null {
  const result = capablancaPgnResult(args.ending);
  if (result === null || args.moves.length === 0) return null;
  return {
    opponentType: args.opponentType,
    opponentElo: args.opponentElo ?? null,
    result,
    pgn: buildCapablancaPgn(args.variant, args.initialFen, args.moves.map((m) => m.san), result),
    timeControl: args.timeControl.label,
    isChess960: false,
  };
}
