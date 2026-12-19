import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { moveWords, pickBughouseMove } from '../../../scripts/android/lib/bughouseMove.mjs';

/**
 * Command #70d: the online Bughouse scenario of the Android run plays only LEGAL moves. PR #54 (f0b0968): White was in check from a bishop on b4, the fixed move g1-f3 was illegal, the app
 * selected nothing and the scenario failed with "touched g1 twice". The picker reads the board's FEN (the app's beacon) and chooses a legal move deterministically.
 */
const IN_CHECK = 'rnbqk1nr/pppp1ppp/8/4p3/1b1PP3/8/PPP2PPP/RNBQKBNR w KQkq - 1 3'; // the exact beacon state of PR #54: white king in check from b4, d2 empty
const WHITE_PLAN: Array<[string, string]> = [['e2', 'e4'], ['d2', 'd4'], ['g1', 'f3']];
const BLACK_PLAN: Array<[string, string]> = [['e7', 'e5'], ['d7', 'd5'], ['g8', 'f6']];
const code = (path: string) => readFileSync(join(__dirname, '..', '..', '..', path), 'utf8');

/** The move on the board `fen`, played by chess.js (throws if it is illegal). */
const play = (fen: string, from: string, to: string) => {
  const game = new Chess(fen);
  game.move({ from, to });
  return game;
};

describe('pickBughouseMove: the position of PR #54 (White in check from b4)', () => {
  it('g1-f3 is illegal there (the app was right), and the picked move is legal and ends the check', () => {
    expect(() => play(IN_CHECK, 'g1', 'f3')).toThrow();
    const pick = pickBughouseMove(IN_CHECK, 'White', WHITE_PLAN.slice(2));
    expect(pick.state).toBe('move');
    if (pick.state !== 'move') return;
    expect([pick.from, pick.to]).not.toEqual(['g1', 'f3']);
    const after = play(IN_CHECK, pick.from, pick.to);
    expect(after.isCheck()).toBe(false); // (it is Black's turn now: the check on White is gone - chess.js would have refused a move that left it)
    expect(new Chess(IN_CHECK).isCheck()).toBe(true);
    expect(pick.piece).toBe(pick.piece.toUpperCase()); // (White: an upper-case letter on the target square)
    expect(pick.flipped).toBe(false);
    expect(pick.fen).toBe(IN_CHECK);
  });

  it('the choice is exactly b1-c3 (a knight first, then the lowest square pair), the same on every call', () => {
    const first = pickBughouseMove(IN_CHECK, 'White', WHITE_PLAN.slice(2));
    expect(first).toMatchObject({ state: 'move', from: 'b1', to: 'c3', piece: 'N', san: 'Nc3' });
    for (let i = 0; i < 5; i++) expect(pickBughouseMove(IN_CHECK, 'White', WHITE_PLAN.slice(2))).toEqual(first);
    // (c3 lies on the line b4-c3-d2-e1: the knight blocks the check)
    expect(play(IN_CHECK, 'b1', 'c3').isCheck()).toBe(false);
  });

  it('every legal answer in that position (c2-c3, b1-c3, b1-d2, c1-d2, d1-d2, e1-e2) is one the picker could pick; nothing else is legal', () => {
    const legal = new Chess(IN_CHECK).moves({ verbose: true }).map((m) => `${m.from}${m.to}`).sort();
    expect(legal).toEqual(['b1c3', 'b1d2', 'c1d2', 'c2c3', 'd1d2', 'e1e2']);
  });
});

describe('pickBughouseMove: the preference order', () => {
  it('the start position: the scenario list comes first (e2-e4, then d2-d4, then g1-f3)', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(pickBughouseMove(start, 'White', WHITE_PLAN)).toMatchObject({ from: 'e2', to: 'e4', piece: 'P' });
    expect(pickBughouseMove(start, 'White', WHITE_PLAN.slice(1))).toMatchObject({ from: 'd2', to: 'd4', piece: 'P' });
    expect(pickBughouseMove(start, 'White', WHITE_PLAN.slice(2))).toMatchObject({ from: 'g1', to: 'f3', piece: 'N', san: 'Nf3' });
  });

  it('a listed move that is not legal is skipped for the next listed one that is', () => {
    // d2-d4 is blocked (a white pawn on d4), g1-f3 is legal
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 2';
    expect(pickBughouseMove(fen.replace(' b ', ' w '), 'White', [['d2', 'd4'], ['g1', 'f3']])).toMatchObject({ from: 'g1', to: 'f3' });
  });

  it('Black: its own list, and the piece letter is lower case', () => {
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(pickBughouseMove(afterE4, 'Black', BLACK_PLAN)).toMatchObject({ from: 'e7', to: 'e5', piece: 'p' });
    expect(pickBughouseMove(afterE4, 'Black', BLACK_PLAN.slice(2))).toMatchObject({ from: 'g8', to: 'f6', piece: 'n' });
  });

  it('nothing from the list is legal: the fixed order (knights, bishops, pawns, queens, rooks, the king last)', () => {
    // a lone white king plus a pawn: the pawn is chosen before the king
    expect(pickBughouseMove('4k3/8/8/8/8/8/P7/4K3 w - - 0 1', 'White', [['g1', 'f3']])).toMatchObject({ from: 'a2', to: 'a3', piece: 'P' });
    // only a king can move: the king
    expect(pickBughouseMove('7k/8/8/8/8/8/8/K7 w - - 0 1', 'White', [])).toMatchObject({ from: 'a1', to: 'a2', piece: 'K' });
  });
});

describe('pickBughouseMove: a premove (the opponent is to move) is read as if it were the phone\'s turn', () => {
  it('flipped: true, and the choice is legal for the phone\'s side', () => {
    const afterMyFirstMove = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    const pick = pickBughouseMove(afterMyFirstMove, 'White', WHITE_PLAN.slice(1));
    expect(pick).toMatchObject({ state: 'move', from: 'd2', to: 'd4', flipped: true });
    // legal for White in the same position with White to move (the en passant square is dropped: it belongs to the side to move)
    expect(() => play('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1', 'd2', 'd4')).not.toThrow();
    expect(moveWords(pick)).toBe(`d4 (d2-d4) as a premove from "${afterMyFirstMove}"`);
  });
});

describe('pickBughouseMove: no move, or no position', () => {
  it('checkmate and stalemate: { state: "none" } with the reason (the scenario then finishes on the result)', () => {
    expect(pickBughouseMove('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', 'White', WHITE_PLAN)).toEqual({ state: 'none', reason: 'checkmate' });
    expect(pickBughouseMove('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', 'Black', BLACK_PLAN)).toEqual({ state: 'none', reason: 'stalemate' });
    expect(moveWords({ state: 'none', reason: 'checkmate' })).toBe('no move: checkmate');
  });

  it('no FEN, or one chess.js cannot load: unreadable (the scenario plays its fixed move as before)', () => {
    expect(pickBughouseMove(undefined, 'White', WHITE_PLAN)).toMatchObject({ state: 'unreadable' });
    expect(pickBughouseMove('', 'White', WHITE_PLAN)).toMatchObject({ state: 'unreadable' });
    expect(pickBughouseMove('not a position at all x', 'White', WHITE_PLAN)).toMatchObject({ state: 'unreadable' });
  });

  it('castling and promotions are chosen only when nothing else is legal', () => {
    // White may castle either side, but also move other pieces: no castle is picked, and the lone-king-first rule keeps the king last
    const castleOrOther = pickBughouseMove('r3k2r/8/8/8/8/8/P7/R3K2R w KQkq - 0 1', 'White', []);
    expect(castleOrOther).toMatchObject({ state: 'move', piece: 'P', from: 'a2', to: 'a3' });
    // a pawn on the 7th: its promotions are legal, but the king's plain move comes first (no dialog)
    expect(pickBughouseMove('8/P7/8/8/8/8/k7/7K w - - 0 1', 'White', [])).toMatchObject({ piece: 'K', from: 'h1', to: 'g1' });
    // a pawn on the 7th that is the ONLY piece able to move (the king is boxed in): the promotion is chosen, nothing else is left
    const only = pickBughouseMove('7k/P7/8/8/8/8/5q2/7K w - - 0 1', 'White', []);
    expect(only.state === 'move' ? only.san : only.reason).toMatch(/^a8/);
  });
});

describe('pickBughouseMove: always legal, over seeded random games (both colours, premoves too)', () => {
  /** A tiny seeded generator (mulberry32): the same games on every run. */
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  it('3 seeded games of up to 60 plies: the pick in every position is legal for the phone\'s side, and a pick from a check ends the check', () => {
    const random = rng(70_4);
    let checked = 0;
    let inCheck = 0;
    for (let g = 0; g < 3; g++) {
      const game = new Chess();
      for (let ply = 0; ply < 60 && !game.isGameOver(); ply++) {
        for (const colour of ['White', 'Black'] as const) {
          const fen = game.fen();
          const mine = colour === 'White' ? 'w' : 'b';
          const pick = pickBughouseMove(fen, colour, colour === 'White' ? WHITE_PLAN : BLACK_PLAN);
          if (pick.state !== 'move') {
            expect(pick.state).toBe('none'); // (a mated or stalemated side: nothing to pick)
            continue;
          }
          // legal for the phone's side: in the same position with the phone to move
          const parts = fen.split(' ');
          parts[1] = mine;
          parts[3] = '-';
          const same = new Chess(parts.join(' '));
          const wasCheck = game.turn() === mine && game.isCheck();
          expect(() => same.move({ from: pick.from, to: pick.to })).not.toThrow();
          checked++;
          if (wasCheck) {
            inCheck++;
            const real = new Chess(fen);
            real.move({ from: pick.from, to: pick.to });
            expect(new Chess(real.fen().replace(/ [wb] /, ` ${mine} `)).isCheck()).toBe(false);
          }
        }
        const moves = game.moves();
        game.move(moves[Math.floor(random() * moves.length)]);
      }
    }
    expect(checked).toBeGreaterThan(100);
    expect(inCheck).toBeGreaterThan(0); // (the seeded games do contain positions with the phone's king in check: the PR #54 case, many times)
  });
});

describe('the scenario uses the picker (source pins on e2e.mjs)', () => {
  const e2e = code('scripts/android/e2e.mjs');
  const scenario = e2e.slice(e2e.indexOf("await scenario(dev, 'online: Bughouse game'"));

  it('imports it, picks from the beacon\'s FEN of the phone\'s board before each move, and no longer touches a fixed from-to', () => {
    expect(e2e).toContain("import { moveWords, pickBughouseMove } from './lib/bughouseMove.mjs';");
    expect(scenario).toContain('pickBughouseMove(dev.beacon.get(myChannel)?.fen, colour, plan.slice(index))');
    expect(scenario).toContain('for (const [index, plannedMove] of plan.entries())');
    expect(scenario).toContain("const [from, to] = pick.state === 'move' ? [pick.from, pick.to] : plannedMove;");
  });

  it('with no legal move it finishes on the game\'s result (the clocks report), and the scenario line names every choice with its position', () => {
    expect(scenario).toContain("if (pick.state === 'none')");
    expect(scenario).toContain("await dev.beacon.waitFor('bughouse-clocks', (s) => s.over === true, 20_000)");
    expect(scenario).toContain("await gameEnded(`my move ${index + 1} (no legal move)`)");
    expect(scenario).toContain('chosen: ${chosen.join(\' | \') || \'none\'}');
  });

  it('the move is judged by the piece that was chosen (not "a pawn or a knight")', () => {
    expect(scenario).toContain('pieceOnSquare(s.fen, to) === expected');
  });
});
