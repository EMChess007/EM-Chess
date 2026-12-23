import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { findMove, gameFrom, isInCheck, legalMoves, moveText, parsePosition, perft, playMove, serializePosition, startGame, type MultiSeatState } from '../multiSeat';

/**
 * MULTISEAT_SPEC.md, the self-check of section 2: with 2 seats the fused half-boards ARE the ordinary chessboard, so the generic engine must play ordinary
 * chess. chess.js (an independent implementation, imported by this test only) is the oracle: same legal moves, same checks, same ends, same perft.
 * Seat 0 is White, seat 1 is Black; Black's half is turned round, so e8 is `1d1` and a8 is `1h1`.
 */

const cellOf = (square: string): string => {
  const rank = Number(square[1]);
  return rank <= 4 ? `0${square}` : `1${'hgfedcba'['abcdefgh'.indexOf(square[0])]}${9 - rank}`;
};

/** A FEN as this engine's position string, written without the engine's own serializer. */
function fromFen(fen: string): string {
  const [placement, turn, castling, ep, half] = fen.split(' ');
  const rows = placement.split('/').map((row) =>
    [...row].flatMap((c) => (/\d/.test(c) ? new Array<string>(Number(c)).fill('') : [`${c === c.toUpperCase() ? 0 : 1}${c.toUpperCase()}`])),
  );
  const write = (row: string[]): string => {
    const tokens: string[] = [];
    let gap = 0;
    for (const piece of row) {
      if (piece && gap) tokens.push(String(gap));
      if (piece) tokens.push(piece);
      gap = piece ? 0 : gap + 1;
    }
    if (gap) tokens.push(String(gap));
    return tokens.join(',');
  };
  // rows[0] is rank 8. White's half reads ranks 4..1; Black's half reads its ranks 4..1 = 5..8, each from h to a.
  const white = [rows[4], rows[5], rows[6], rows[7]].map(write).join('/');
  const black = [rows[3], rows[2], rows[1], rows[0]].map((row) => write([...row].reverse())).join('/');
  const rights = [
    ['Q', '0a'],
    ['K', '0h'],
    ['k', '1a'],
    ['q', '1h'],
  ].map(([letter, corner]) => (castling.includes(letter) ? corner : ''));
  return [`${white}|${black}`, turn === 'w' ? 0 : 1, rights.join('') || '-', ep === '-' ? '-' : cellOf(ep), '-', half].join(' ');
}

const open = (fen: string): MultiSeatState => {
  const position = parsePosition(fromFen(fen));
  if (!position) throw new Error(`not read: ${fromFen(fen)}`);
  return gameFrom(position).state;
};

const ours = (state: MultiSeatState): string[] => legalMoves(state).map(moveText).sort();
const textOf = (move: { from: string; to: string; promotion?: string }): string =>
  `${cellOf(move.from)}-${cellOf(move.to)}${move.promotion ? `=${move.promotion.toUpperCase()}` : ''}`;

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const KIWIPETE = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
const ENDGAME = '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1';
const PROMOTIONS = 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1';
const PROMOTIONS_2 = 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8';

describe('2 seats = ordinary chess', () => {
  it('the start position is the ordinary one', () => {
    expect(serializePosition(startGame(2))).toBe(fromFen(START));
    expect(ours(startGame(2))).toEqual(new Chess().moves({ verbose: true }).map(textOf).sort());
  });

  it('perft from the start: 20 / 400 / 8902 / 197281', () => {
    const start = startGame(2);
    expect([1, 2, 3, 4].map((depth) => perft(start, depth))).toEqual([20, 400, 8902, 197281]);
  }, 120_000);

  it.each([
    ['castling, pins, en passant', KIWIPETE, [48, 2039, 97862]],
    ['a pinned en passant', ENDGAME, [14, 191, 2812, 43238]],
    ['promotions under check', PROMOTIONS, [6, 264, 9467]],
    ['promotions with capture', PROMOTIONS_2, [44, 1486, 62379]],
  ])('published perft: %s', (_, fen, counts) => {
    const state = open(fen);
    expect(counts.map((__, i) => perft(state, i + 1))).toEqual(counts);
  }, 120_000);

  it.each([1, 2, 3, 4])('seeded random games (batch %i): the same legal moves, checks, ends and position at every ply', (batch) => {
    const met = { positions: 0, castle: 0, enPassant: 0, promotion: 0, check: 0 };
    for (const [g, fen] of [START, KIWIPETE, PROMOTIONS].entries()) {
      const random = mulberry32(batch * 100 + g);
      const chess = new Chess(fen);
      let state = open(fen);
      for (let ply = 0; ply < 70; ply++) {
        const theirs = chess.moves({ verbose: true });
        const over = chess.isCheckmate() ? 'lastStanding' : chess.isStalemate() ? 'stalemate' : chess.isThreefoldRepetition() ? 'repetition' : null;
        if (state.result?.reason === 'kingsOnly') break;
        expect(state.result?.reason ?? null).toBe(over);
        if (over) break;
        expect(ours(state)).toEqual(theirs.map(textOf).sort());
        expect(isInCheck(state, state.turn)).toBe(chess.isCheck());
        met.positions++;
        if (chess.isCheck()) met.check++;
        // Special moves are rare at random: half of the time one is played when there is one.
        const special = theirs.filter((move) => move.isKingsideCastle() || move.isQueensideCastle() || move.isEnPassant() || move.isPromotion());
        const pool = special.length > 0 && random() < 0.5 ? special : theirs;
        const move = pool[Math.floor(random() * pool.length)];
        if (move.isKingsideCastle() || move.isQueensideCastle()) met.castle++;
        if (move.isEnPassant()) met.enPassant++;
        if (move.isPromotion()) met.promotion++;
        const mine = findMove(state, textOf(move));
        if (!mine) throw new Error(`${textOf(move)} is missing in ${chess.fen()}`);
        chess.move(move.san);
        state = playMove(state, mine).state;
        // chess.js writes the en passant square only when a capture is legal; this engine always writes the skipped cell. After a mate the loser is out and
        // the turn has moved on, which a FEN cannot say.
        const withoutEp = (text: string): string => text.split(' ').filter((_, i) => i !== 3).join(' ');
        if (!state.result) expect(withoutEp(serializePosition(state))).toBe(withoutEp(fromFen(chess.fen())));
      }
    }
    expect(met.positions).toBeGreaterThan(50);
    expect(met.check).toBeGreaterThan(0);
    expect(met.castle + met.enPassant + met.promotion).toBeGreaterThan(2);
  }, 120_000);

  it('en passant, castling on both sides and all four promotions are really compared', () => {
    for (const fen of [
      'rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3',
      '8/8/8/K2pP2r/8/8/8/4k3 w - d6 0 1',
      'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
      'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1',
      'r3k2r/8/8/8/8/5n2/8/R3K2R w KQkq - 0 1',
      'r3k2r/8/8/8/1Q6/8/8/R3K2R b KQkq - 0 1',
      'r3k2r/8/8/8/8/8/8/RN2K1NR w KQkq - 0 1',
      '1n2k3/P7/8/8/8/8/7p/4K1N1 w - - 0 1',
      '1n2k3/P7/8/8/8/8/7p/4K1N1 b - - 0 1',
    ]) {
      expect(ours(open(fen))).toEqual(new Chess(fen).moves({ verbose: true }).map(textOf).sort());
    }
  });

  it('mate, stalemate, threefold repetition and the 50-move rule end the game as in chess', () => {
    const play = (state: MultiSeatState, sans: string): [MultiSeatState, Chess] => {
      const chess = new Chess();
      let at = state;
      for (const san of sans.split(' ')) at = playMove(at, findMove(at, textOf(chess.move(san)))!).state;
      return [at, chess];
    };
    const [mate] = play(startGame(2), 'f3 e5 g4 Qh4');
    expect(mate.result).toEqual({ reason: 'lastStanding', winners: [1], places: [2, 1] });
    expect(open('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').result).toEqual({ reason: 'stalemate', winners: [0, 1], places: [1, 1] });
    const [twice] = play(startGame(2), 'Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1');
    expect(twice.result).toBeNull();
    const [threefold, chess] = play(startGame(2), 'Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8');
    expect(chess.isThreefoldRepetition()).toBe(true);
    expect(threefold.result?.reason).toBe('repetition');
    expect(open('7k/8/8/8/8/8/8/R3K3 w - - 99 80').result).toBeNull();
    expect(open('7k/8/8/8/8/8/8/R3K3 w - - 100 80').result?.reason).toBe('fiftyRounds');
  });
});
