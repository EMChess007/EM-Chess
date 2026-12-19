/**
 * THE ONLINE BUGHOUSE SCENARIO ONLY PLAYS LEGAL MOVES (command #70d). PR #54 (f0b0968, job "emulator (online)", 10:29:39): "touched g1 twice: the app selected null; my move g1-f3 never showed".
 * The beacon's board B was "rnbqk1nr/pppp1ppp/8/4p3/1b1PP3/8/PPP2PPP/RNBQKBNR w KQkq - 1 3": White is in check from the bishop on b4 (d2 is empty), so the knight on g1 has no legal move and the
 * app correctly selected nothing. The scenario played a FIXED list of moves and ignored the position, and the bots' replies differ from run to run (the realistic pace of #71e).
 *
 * `pickBughouseMove(fen, colour, preferred)` reads the position the app reports (the board's FEN from the beacon) and picks a LEGAL move for the phone's side, deterministically:
 *   1. the first move of `preferred` (the scenario's own list: e2-e4, d2-d4, g1-f3 ...) that is legal in this position;
 *   2. otherwise the first legal move in a FIXED order: knights, bishops, pawns, queens, rooks, the king last; then by from-square, then by to-square (so two runs from the same position
 *      choose the same move, and a position in check is answered by a move that ends the check - chess.js lists only legal moves).
 * Castling and promotions are chosen only when nothing else is legal (a castling is two squares of the king, a promotion opens a dialog: neither is what this scenario tests).
 * A position where it is NOT the phone's turn (the second move is a PREMOVE, made while the opponent is to move) is read as if it were the phone's turn: the opponent's answer is not known, and
 * the scenario already treats a premove that did not run as "not a failure".
 * No drops: a pocket is never needed to find a legal move for the phone's side.
 *
 * Returns
 *   { state: 'move', from, to, piece, san, flipped, fen }   `piece` is the letter the board shows on `to` afterwards (upper case for White);
 *   { state: 'none', reason }                               checkmate / stalemate / no legal move: the scenario finishes on the result;
 *   { state: 'unreadable', reason }                         no FEN, or one chess.js cannot load: the caller plays its fixed move as before.
 * Pure: `androidBughouseMove.test.ts` pins it.
 */
import { Chess } from 'chess.js';

/** The order of the fallback choice: a knight first, the king last (a literal list, pinned by the test). */
const PIECE_ORDER = ['n', 'b', 'p', 'q', 'r', 'k'];

/**
 * @param {string | null | undefined} fen the board's FEN as the app reports it
 * @param {'White' | 'Black'} colour the phone's side
 * @param {Array<[string, string]>} [preferred] moves tried first, in order, as [from, to]
 * @returns {{ state: 'move', from: string, to: string, piece: string, san: string, flipped: boolean, fen: string } | { state: 'none' | 'unreadable', reason: string }}
 */
export function pickBughouseMove(fen, colour, preferred = []) {
  if (typeof fen !== 'string' || fen.split(' ').length < 4) return { state: 'unreadable', reason: `no usable position: ${JSON.stringify(fen ?? null)}` };
  const mine = colour === 'White' ? 'w' : 'b';
  const fields = fen.split(' ');
  const flipped = fields[1] !== mine;
  if (flipped) {
    fields[1] = mine;
    fields[3] = '-'; // (an en passant square belongs to the side that is to move)
  }
  let game;
  try {
    game = new Chess(fields.join(' '));
  } catch (e) {
    return { state: 'unreadable', reason: `chess.js cannot load "${fen}": ${String(e && e.message).slice(0, 120)}` };
  }
  const legal = game.moves({ verbose: true });
  if (legal.length === 0) return { state: 'none', reason: game.isCheckmate() ? 'checkmate' : game.isStalemate() ? 'stalemate' : 'no legal move' };
  const plain = legal.filter((m) => !m.promotion && !m.isKingsideCastle() && !m.isQueensideCastle());
  const pool = plain.length > 0 ? plain : legal;
  let chosen = null;
  for (const [from, to] of preferred) {
    chosen = pool.find((m) => m.from === from && m.to === to) ?? null;
    if (chosen) break;
  }
  if (!chosen) {
    const rank = (m) => PIECE_ORDER.indexOf(m.piece);
    chosen = [...pool].sort((a, b) => rank(a) - rank(b) || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) || (a.to < b.to ? -1 : a.to > b.to ? 1 : 0))[0];
  }
  return {
    state: 'move',
    from: chosen.from,
    to: chosen.to,
    piece: colour === 'White' ? chosen.piece.toUpperCase() : chosen.piece,
    san: chosen.san,
    flipped,
    fen,
  };
}

/**
 * One log / scenario-line fragment for a choice: the move and the position it was chosen from.
 * @param {ReturnType<typeof pickBughouseMove>} pick
 */
export function moveWords(pick) {
  if (pick.state === 'move') return `${pick.san} (${pick.from}-${pick.to})${pick.flipped ? ' as a premove' : ''} from "${pick.fen}"`;
  return `no move: ${pick.reason}`;
}
