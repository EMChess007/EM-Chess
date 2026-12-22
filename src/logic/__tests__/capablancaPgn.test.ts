import { describe, expect, it } from 'vitest';
import { applyMove, legalMoves, moveToSan } from '../capablanca';
import { capablancaFen, parseCapablancaFen } from '../capablanca/fen';
import { capablancaStartFen } from '../capablancaGame';
import {
  buildCapablancaGamePayload,
  buildCapablancaPgn,
  capablancaMovetextTokens,
  capablancaPgnResult,
  capablancaVariantOfPgn,
  replayCapablancaPgn,
} from '../capablancaPgn';
import { parseCapablancaImport, parsePgn } from '../pgnImport';
import { replayPgn } from '../pgnReplay';
import type { TimeControl } from '../../types/timeControl';

/**
 * Capablanca C6c (command #84): the PGN of a Capablanca / Capablanca Random game. The two server PGNs below are LITERALS produced once by the backend's own
 * buildPgn + variantPgnTag on a CapablancaGame (backend src/game/pgn.ts, rooms.ts, capablancaRoom.ts at d1929f4) - a frontend test never reads backend/.
 */

const SERVER_CLASSIC_PGN = `[Result "1/2-1/2"]
[Variant "Capablanca"]
[SetUp "1"]
[FEN "rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1"]

1.e4 e5 2.Ad3 Ad6 3.Ci3 Ci6 4.Ch5 Axe4 1/2-1/2`;
const SERVER_CLASSIC_END = 'rn1bqkb1nr/pppp1ppppp/8c1/4p2C2/4a5/3A6/PPPP1PPPPP/RN1BQKB1NR w KQkq - 0 5';

const SERVER_CRC_PGN = `[Result "0-1"]
[Variant "Caparandom"]
[SetUp "1"]
[FEN "crqknnarbb/pppppppppp/10/10/10/10/PPPPPPPPPP/CRQKNNARBB w HBhb - 0 1"]

1.Cb3 Cb6 2.Nf3 Nf6 3.Ah3 Ah6 4.e4 Cc4 0-1`;
const SERVER_CRC_END = '1rqk1n1rbb/pppppppppp/5n1a2/10/2c1P5/1C3N1A2/PPPP1PPPPP/1RQK1N1RBB w HBhb - 1 5';

const BLITZ: TimeControl = { id: 'blitz-5', label: 'Blitz 5 min', category: 'blitz', initialSeconds: 300, incrementSeconds: 0 } as TimeControl;

/** A deterministic game: `plies` moves, each the (i * 7 + 3)-th legal move (mod the count) of its position; stops early at a game end. */
function scriptedGame(startFen: string, plies: number): { sans: string[] } {
  let pos = parseCapablancaFen(startFen);
  const sans: string[] = [];
  for (let i = 0; i < plies; i++) {
    const moves = legalMoves(pos);
    if (moves.length === 0) break;
    const move = moves[(i * 7 + 3) % moves.length];
    sans.push(moveToSan(pos, move));
    pos = applyMove(pos, move);
  }
  return { sans };
}

describe('Capablanca PGN: the server format reads back exactly (literal from the backend buildPgn)', () => {
  it('classic: the moves (A and C included), the final FEN and the result', () => {
    const replay = replayCapablancaPgn(SERVER_CLASSIC_PGN);
    expect(replay).not.toBeNull();
    expect(replay!.variant).toBe('capablanca');
    expect(replay!.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Ad3', 'Ad6', 'Ci3', 'Ci6', 'Ch5', 'Axe4']);
    expect(replay!.fens).toHaveLength(9);
    expect(replay!.fens[8]).toBe(SERVER_CLASSIC_END);
    expect(replay!.result).toBe('1/2-1/2');
    expect(replay!.moves[7]).toMatchObject({ from: 'd6', to: 'e4', captured: 'p' });
  });

  it('Capablanca Random: starts from the [FEN] setup (castling as rook files) and ends where the server ended', () => {
    const replay = replayCapablancaPgn(SERVER_CRC_PGN);
    expect(replay).not.toBeNull();
    expect(replay!.variant).toBe('caparandom');
    expect(replay!.initialFen).toBe('crqknnarbb/pppppppppp/10/10/10/10/PPPPPPPPPP/CRQKNNARBB w HBhb - 0 1');
    expect(replay!.moves.map((m) => m.san)).toEqual(['Cb3', 'Cb6', 'Nf3', 'Nf6', 'Ah3', 'Ah6', 'e4', 'Cc4']);
    expect(replay!.fens[8]).toBe(SERVER_CRC_END);
    expect(replay!.result).toBe('0-1');
  });

  it('the app writes the server format byte for byte (same tags, same movetext) for a CRC game', () => {
    const replay = replayCapablancaPgn(SERVER_CRC_PGN)!;
    expect(buildCapablancaPgn('caparandom', replay.initialFen, replay.moves.map((m) => m.san), '0-1')).toBe(SERVER_CRC_PGN);
  });
});

describe('Capablanca PGN: export', () => {
  it('classic from the start: [Variant "Capablanca"], no [SetUp] / [FEN], SAN with move numbers', () => {
    const start = capablancaStartFen('capablanca', 0);
    expect(buildCapablancaPgn('capablanca', start, ['e4', 'e5', 'Ad3'], '*')).toBe('[Result "*"]\n[Variant "Capablanca"]\n\n1.e4 e5 2.Ad3 *');
  });

  it('Capablanca Random: [Variant "Caparandom"] + [SetUp "1"] + [FEN] of the setup, always', () => {
    const start = capablancaStartFen('caparandom', 12345);
    const pgn = buildCapablancaPgn('caparandom', start, ['e4'], '1-0');
    expect(pgn).toBe(`[Result "1-0"]\n[Variant "Caparandom"]\n[SetUp "1"]\n[FEN "${start}"]\n\n1.e4 1-0`);
  });

  it('a classic game from another position carries its [FEN]; a game started by Black numbers "1..."', () => {
    const fen = '9k/P9/10/10/10/10/10/K9 b - - 0 7';
    expect(buildCapablancaPgn('capablanca', fen, ['Kj7'], '*')).toBe(`[Result "*"]\n[Variant "Capablanca"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n7...Kj7 *`);
  });
});

describe('Capablanca PGN: round trip (export -> import -> the same moves and FENs)', () => {
  for (const [variant, seed] of [
    ['capablanca', 0],
    ['caparandom', 1],
    ['caparandom', 74400],
    ['caparandom', 4242],
  ] as const) {
    it(`${variant} seed ${seed}: 60 scripted plies`, () => {
      const start = capablancaStartFen(variant, seed);
      const game = scriptedGame(start, 60);
      expect(game.sans.length).toBeGreaterThan(10);
      const pgn = buildCapablancaPgn(variant, start, game.sans, '*');
      const replay = replayCapablancaPgn(pgn)!;
      expect(replay).not.toBeNull();
      expect(replay.variant).toBe(variant);
      expect(replay.initialFen).toBe(start);
      expect(replay.moves.map((m) => m.san)).toEqual(game.sans);
      // every FEN is the engine's own position after that move (written the variant's way) - and writing the replay again gives the same PGN
      let pos = parseCapablancaFen(start);
      replay.moves.forEach((m, i) => {
        const move = legalMoves(pos).find((l) => moveToSan(pos, l) === m.san)!;
        pos = applyMove(pos, move);
        expect(replay.fens[i + 1]).toBe(capablancaFen(pos, variant));
      });
      expect(buildCapablancaPgn(variant, replay.initialFen, replay.moves.map((m) => m.san), '*')).toBe(pgn);
    });
  }

  it('castling both ways (O-O / O-O-O) and promotions to the archbishop and the chancellor', () => {
    const castleFen = 'r4k3r/10/10/10/10/10/10/R4K3R w KQkq - 0 1';
    const castles = replayCapablancaPgn(buildCapablancaPgn('capablanca', castleFen, ['O-O', 'O-O-O'], '*'))!;
    expect(castles.moves.map((m) => m.san)).toEqual(['O-O', 'O-O-O']);
    expect(castles.fens[2]).toBe('2kr5r/10/10/10/10/10/10/R6RK1 w - - 2 2');
    const promoFen = '9k/P8P/10/10/10/10/10/K9 w - - 0 1';
    const promo = replayCapablancaPgn(buildCapablancaPgn('capablanca', promoFen, ['a8=A', 'Kxj7', 'Ab6'], '*'))!;
    expect(promo).not.toBeNull();
    expect(promo.moves[0]).toMatchObject({ from: 'a7', to: 'a8', promotion: 'a', san: 'a8=A' });
    const chancellor = replayCapablancaPgn(buildCapablancaPgn('capablanca', promoFen, ['a8=C+'], '*'))!;
    expect(chancellor.moves[0]).toMatchObject({ promotion: 'c' });
  });
});

describe('Capablanca PGN: import of other programs\' forms; refusals', () => {
  it('reads comments, NAGs, variations, "0-0", "e4!" and a lower-case [Variant "caparandom"]', () => {
    const pgn = SERVER_CRC_PGN.replace('Caparandom', 'caparandom').replace('1.Cb3 Cb6', '1. Cb3 {a chancellor} $1 Cb6 (1... Nf6?! 2. Nf3) ; line comment\n');
    const replay = replayCapablancaPgn(pgn)!;
    expect(replay).not.toBeNull();
    expect(replay.fens[8]).toBe(SERVER_CRC_END);
    expect(capablancaMovetextTokens('1. e4! {x} e5 (1... c5) 2. 0-0 $2 *')).toEqual(['e4!', 'e5', '0-0']);
  });

  it('the variant names it accepts, and none other', () => {
    expect(capablancaVariantOfPgn('[Variant "Capablanca"]')).toBe('capablanca');
    expect(capablancaVariantOfPgn('[Variant "Caparandom"]')).toBe('caparandom');
    expect(capablancaVariantOfPgn('[Variant "Capablanca Random"]')).toBe('caparandom');
    expect(capablancaVariantOfPgn('[Variant "CRC"]')).toBe('caparandom');
    expect(capablancaVariantOfPgn('[Variant "Chess960"]')).toBeNull();
    expect(capablancaVariantOfPgn('1.e4 e5 *')).toBeNull();
  });

  it('an illegal or ambiguous move, a bad FEN or a missing tag: no replay (never a partial game)', () => {
    expect(replayCapablancaPgn(SERVER_CLASSIC_PGN.replace('Axe4', 'Axe5'))).toBeNull();
    expect(replayCapablancaPgn(SERVER_CLASSIC_PGN.replace('rnabqkbcnr/', 'rnabqkbcnrx/'))).toBeNull();
    expect(replayCapablancaPgn(SERVER_CLASSIC_PGN.replace('[Variant "Capablanca"]\n', ''))).toBeNull();
  });

  it('the import screen\'s reader: a replay for a Capablanca PGN, an error for a broken one, null for an 8 x 8 PGN', () => {
    const ok = parseCapablancaImport(`  ${SERVER_CRC_PGN}\n`);
    expect(ok).toMatchObject({ ok: true });
    expect(ok!.ok && ok!.replay.moves).toHaveLength(8);
    expect(parseCapablancaImport(SERVER_CRC_PGN.replace('Cc4', 'Cc9'))).toEqual({ ok: false, error: 'Invalid Capablanca PGN — could not read the start position or a move.' });
    expect(parseCapablancaImport('1. e4 e5 *')).toBeNull();
  });

  it('the 8 x 8 analysis never takes a Capablanca game (parsePgn refuses it, replayPgn returns null)', () => {
    expect(parsePgn(SERVER_CLASSIC_PGN)).toEqual({ ok: false, error: "Capablanca games can't be analysed — they open in the 10 x 8 replay." });
    expect(parsePgn(SERVER_CRC_PGN)).toEqual({ ok: false, error: "Caparandom games can't be analysed — they open in the 10 x 8 replay." });
    expect(replayPgn(SERVER_CLASSIC_PGN, false)).toBeNull();
    expect(replayPgn(SERVER_CRC_PGN, false)).toBeNull();
  });
});

describe('Capablanca PGN: the saved game (history payload)', () => {
  const ongoing = { kind: 'ongoing' } as const;
  it('the result: the engine first, then the flag, a resignation, a draw by agreement; null while it goes on', () => {
    const base = { result: ongoing, timeoutWinner: null, resignedBy: null, drawAgreed: false };
    expect(capablancaPgnResult(base)).toBeNull();
    expect(capablancaPgnResult({ ...base, result: { kind: 'checkmate', winner: 'b' } })).toBe('0-1');
    expect(capablancaPgnResult({ ...base, result: { kind: 'checkmate', winner: 'w' } })).toBe('1-0');
    expect(capablancaPgnResult({ ...base, result: { kind: 'stalemate' } })).toBe('1/2-1/2');
    expect(capablancaPgnResult({ ...base, timeoutWinner: 'w' })).toBe('1-0');
    expect(capablancaPgnResult({ ...base, resignedBy: 'w' })).toBe('0-1');
    expect(capablancaPgnResult({ ...base, resignedBy: 'b' })).toBe('1-0');
    expect(capablancaPgnResult({ ...base, drawAgreed: true })).toBe('1/2-1/2');
  });

  it('a finished game gives the POST /games payload with the tagged PGN; an unfinished or empty one gives none', () => {
    const replay = replayCapablancaPgn(SERVER_CRC_PGN)!;
    const args = {
      variant: 'caparandom' as const,
      initialFen: replay.initialFen,
      moves: replay.moves,
      ending: { result: ongoing, timeoutWinner: null, resignedBy: 'w' as const, drawAgreed: false },
      timeControl: BLITZ,
      opponentType: 'bot' as const,
      opponentElo: 1500,
    };
    expect(buildCapablancaGamePayload(args)).toEqual({
      opponentType: 'bot',
      opponentElo: 1500,
      result: '0-1',
      pgn: SERVER_CRC_PGN,
      timeControl: 'Blitz 5 min',
      isChess960: false,
    });
    expect(buildCapablancaGamePayload({ ...args, ending: { ...args.ending, resignedBy: null } })).toBeNull();
    expect(buildCapablancaGamePayload({ ...args, moves: [] })).toBeNull();
  });
});
