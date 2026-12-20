import { describe, expect, it } from 'vitest';
import { applyMove, capablancaFen, legalMoves, moveToSan, parseCapablancaFen } from '../capablanca';
import { CapablancaBoardEngine, capablancaStartFen } from '../capablancaGame';
import { capablancaMoveFromServer, capablancaOnlineStartFen, capablancaReplayHistory, capablancaVariantOfFlags, capablancaWireMove } from '../capablancaOnline';

/**
 * Capablanca C6a (command #82): the app's side of the online wire. What the board's move is SENT as (a castle always "king takes rook", which the server resolves
 * unambiguously - capablancaRoom.ts), how a move the server REPORTS is read back (by its SAN first: a CRC castle and a king step can share from + to), and the
 * rebuilt move list of a rejoin / a late spectator. Every expectation about a rule comes from the capablanca engine or is a literal square.
 */
const CLASSIC_START = capablancaStartFen('capablanca', 0);
// CRC position of capablancaCrc.test.ts: king h1, rook j1 - the king step h1 -> i1 and O-O land the king on the same square
const SHARED = '4k5/10/10/10/10/10/10/R6K1R w JA - 0 1';

describe('capablancaVariantOfFlags', () => {
  it('maps each flag alone; nothing for every other game', () => {
    expect(capablancaVariantOfFlags({ isCapablanca: true })).toBe('capablanca');
    expect(capablancaVariantOfFlags({ isCapablancaRandom: true })).toBe('caparandom');
    expect(capablancaVariantOfFlags({})).toBeNull();
    expect(capablancaVariantOfFlags({ isCapablanca: false, isCapablancaRandom: false })).toBeNull();
  });

  it('the start: the server`s own (CRC initialFen) wins; else the classic array', () => {
    expect(capablancaOnlineStartFen('caparandom', SHARED)).toBe(SHARED);
    expect(capablancaOnlineStartFen('capablanca', undefined)).toBe('rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1');
  });
});

describe('capablancaWireMove (what make_move carries)', () => {
  it('a plain move is from + to', () => {
    const engine = new CapablancaBoardEngine(CLASSIC_START, 'capablanca');
    const move = engine.move('e2', 'e4')!;
    expect(capablancaWireMove(CLASSIC_START, move)).toEqual({ from: 'e2', to: 'e4' });
  });

  it('a CRC castle is sent king-takes-rook (h1 -> j1), the king step that shares its squares as h1 -> i1', () => {
    const castle = new CapablancaBoardEngine(SHARED, 'caparandom').move('h1', 'j1')!;
    expect(castle.san).toBe('O-O');
    expect(capablancaWireMove(SHARED, castle)).toEqual({ from: 'h1', to: 'j1' });
    const step = new CapablancaBoardEngine(SHARED, 'caparandom').move('h1', 'i1')!;
    expect(step.san).not.toBe('O-O');
    expect(capablancaWireMove(SHARED, step)).toEqual({ from: 'h1', to: 'i1' });
  });

  it('a classic castle is sent king-takes-rook too (f1 -> j1), which the server resolves as O-O', () => {
    const fen = 'r4k3r/10/10/10/10/10/10/R4K3R w KQkq - 0 1';
    const castle = new CapablancaBoardEngine(fen, 'capablanca').move('f1', 'i1')!;
    expect(castle.san).toBe('O-O');
    const wire = capablancaWireMove(fen, castle)!;
    expect(wire).toEqual({ from: 'f1', to: 'j1' });
    // the server's engine (the same findMove) reads that text as the castle
    const pos = parseCapablancaFen(fen);
    const resolved = legalMoves(pos).find((m) => m.kind === 'castleKingside');
    expect(capablancaFen(applyMove(pos, `${wire.from}${wire.to}`), 'capablanca')).toBe(capablancaFen(applyMove(pos, resolved!), 'capablanca'));
  });

  it('a promotion to the Chancellor carries "c" (and to the Archbishop "a")', () => {
    const fen = '6k3/1P8/10/10/10/10/10/6K3 w - - 0 1';
    const toC = new CapablancaBoardEngine(fen, 'capablanca').move('b7', 'b8', 'c' as never)!;
    expect(capablancaWireMove(fen, toC)).toEqual({ from: 'b7', to: 'b8', promotion: 'c' });
    const toA = new CapablancaBoardEngine(fen, 'capablanca').move('b7', 'b8', 'a' as never)!;
    expect(capablancaWireMove(fen, toA)).toEqual({ from: 'b7', to: 'b8', promotion: 'a' });
  });

  it('a move that is not legal on the position is never sent', () => {
    expect(capablancaWireMove(CLASSIC_START, { from: 'e2', to: 'e5', san: 'e5' })).toBeNull();
    expect(capablancaWireMove(CLASSIC_START, { from: 'e7', to: 'e5', san: 'e5' })).toBeNull(); // Black's pawn, White to move
  });
});

describe('capablancaMoveFromServer (opponent_move / spectator_move)', () => {
  it('a castle the server reports as king from + king destination is the castle when its SAN says so, the step otherwise', () => {
    expect(capablancaMoveFromServer(SHARED, { from: 'h1', to: 'i1', san: 'O-O' })?.legal.kind).toBe('castleKingside');
    const stepSan = moveToSan(parseCapablancaFen(SHARED), legalMoves(parseCapablancaFen(SHARED)).find((m) => m.kind === 'normal' && m.from === 'h1' && m.to === 'i1')!);
    expect(capablancaMoveFromServer(SHARED, { from: 'h1', to: 'i1', san: stepSan })?.legal.kind).toBe('normal');
  });

  it('a capture carries the captured piece (for the captured row / "+N")', () => {
    const fen = '6k3/10/10/10/4c5/3P6/10/6K3 w - - 0 1';
    const found = capablancaMoveFromServer(fen, { from: 'd3', to: 'e4' });
    expect(found?.move.captured).toBe('c');
  });

  it('nothing for a move that is not on the position (a desync)', () => {
    expect(capablancaMoveFromServer(CLASSIC_START, { from: 'a1', to: 'a5', san: 'Ra5' })).toBeNull();
  });
});

describe('capablancaReplayHistory (rejoin, late spectator)', () => {
  it('rebuilds SANs and FENs from the start; the last FEN is the engine`s position after them', () => {
    const plies = capablancaReplayHistory(CLASSIC_START, 'capablanca', [
      { from: 'e2', to: 'e4', san: 'e4' },
      { from: 'e7', to: 'e5', san: 'e5' },
      { from: 'i1', to: 'h3', san: 'Nh3' },
    ]);
    expect(plies.map((p) => p.move.san)).toEqual(['e4', 'e5', 'Nh3']);
    let pos = parseCapablancaFen(CLASSIC_START);
    for (const uci of ['e2e4', 'e7e5', 'i1h3']) pos = applyMove(pos, uci);
    expect(plies[2].fenAfter).toBe(capablancaFen(pos, 'capablanca'));
  });

  it('a move the engine cannot follow keeps the server`s SAN, and every later one too (no guessed position)', () => {
    const plies = capablancaReplayHistory(CLASSIC_START, 'capablanca', [
      { from: 'e2', to: 'e4', san: 'e4' },
      { from: 'a1', to: 'a6', san: 'Ra6' },
      { from: 'e7', to: 'e5', san: 'e5' },
    ]);
    expect(plies.map((p) => p.move.san)).toEqual(['e4', 'Ra6', 'e5']);
    expect(plies[1].fenAfter).toBe(plies[0].fenAfter);
    expect(plies[2].fenAfter).toBe(plies[0].fenAfter);
  });
});
