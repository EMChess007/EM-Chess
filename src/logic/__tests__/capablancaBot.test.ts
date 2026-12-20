import { describe, expect, it } from 'vitest';
import { applyMove, capablancaStartPosition, gameStatus, legalMoves, positionFromString, type CapablancaPosition } from '../capablanca/engine';
import { crcSetupFromSeed } from '../capablanca/crc';
import { parseCapablancaFen } from '../capablanca/fen';
import {
  CAPABLANCA_BOT_LEVELS,
  CAPABLANCA_BOT_MAX_THINK_MS,
  CAPABLANCA_BOT_SLICE_CHECK_NODES,
  CAPABLANCA_BOT_SLICE_MS,
  DELTA_MARGIN,
  DRAW,
  MATE,
  MATE_THRESHOLD,
  PIECE_VALUES,
  capablancaBotLevel,
  capablancaBotRng,
  chooseCapablancaBotMove,
  evaluateBoard,
  isCapablancaLegal,
  runCapablancaBotSearch,
  startCapablancaBotSearch,
  type CapablancaBotLevel,
} from '../capablancaBot';

/**
 * Capablanca C4 (command #79): the bot. Seeded randomness only, constants as LITERALS (a mutant of a constant must fail here), work counted in NODES (never ms).
 * Every puzzle position is checked by brute force inside the test first (it really is a mate in 1 / mate in 2 / a stalemate trap), so a wrong FEN cannot pass.
 */

const STRONG = 2000;
const pos = (text: string): CapablancaPosition => positionFromString(text);
const isMate = (p: CapablancaPosition) => gameStatus(p).kind === 'checkmate';
const mateInOneMoves = (p: CapablancaPosition) => legalMoves(p).filter((m) => isMate(applyMove(p, m)));
/** Every reply of the defender leaves a mate in one (the attacker's move `m` forces mate in 2). */
const forcesMateInTwo = (p: CapablancaPosition, uci: string) => {
  const after = applyMove(p, uci);
  if (isMate(after)) return true;
  const replies = legalMoves(after);
  return replies.length > 0 && replies.every((r) => mateInOneMoves(applyMove(after, r)).length > 0);
};

/** A cheap level for the many-position sweep: the real rows' noise and random-move rules, a small budget. */
const sweepLevel = (row: CapablancaBotLevel): CapablancaBotLevel => ({ ...row, nodeBudget: 300 });

describe('Capablanca bot: constants (literals)', () => {
  it('piece values P N B R Q K A C, mate / draw scores, margins, slice and think-time caps', () => {
    expect(PIECE_VALUES).toEqual([0, 100, 300, 325, 500, 950, 0, 825, 875]);
    expect(MATE).toBe(100000);
    expect(MATE_THRESHOLD).toBe(99000);
    expect(DRAW).toBe(0);
    expect(DELTA_MARGIN).toBe(200);
    expect(CAPABLANCA_BOT_SLICE_MS).toBe(12);
    expect(CAPABLANCA_BOT_SLICE_CHECK_NODES).toBe(8);
    expect(CAPABLANCA_BOT_MAX_THINK_MS).toBe(2500);
  });

  it('one level per ELO band of the bot personalities (400 .. 3000)', () => {
    expect(CAPABLANCA_BOT_LEVELS.map((r) => [r.minElo, r.level.depth, r.level.nodeBudget, r.level.noiseCp, r.level.randomMoveChance])).toEqual([
      [0, 1, 1500, 300, 0.25],
      [600, 1, 2500, 200, 0.15],
      [800, 2, 4000, 150, 0.1],
      [1000, 2, 6000, 100, 0.06],
      [1200, 2, 8000, 60, 0.03],
      [1400, 3, 10000, 40, 0.02],
      [1600, 3, 15000, 25, 0],
      [1800, 3, 20000, 15, 0],
      [2000, 4, 30000, 0, 0],
      [2400, 4, 45000, 0, 0],
      [2600, 5, 60000, 0, 0],
      [2800, 6, 80000, 0, 0],
    ]);
    expect(capablancaBotLevel(400).depth).toBe(1);
    expect(capablancaBotLevel(599).nodeBudget).toBe(1500);
    expect(capablancaBotLevel(600).nodeBudget).toBe(2500);
    expect(capablancaBotLevel(2200).depth).toBe(4);
    expect(capablancaBotLevel(3000).nodeBudget).toBe(80000);
  });

  it('the evaluation: the start is level, material counts with A and C, the side to move flips the sign', () => {
    const start = capablancaStartPosition();
    expect(evaluateBoard(start.board, 0)).toBe(0);
    // White has an extra chancellor on a1 (kings only otherwise): 875 + its square bonus (corner: centrality 0 -> 0 * 2 - 5)
    const c = pos('9k/10/10/10/10/10/10/C8K w - - 0 1');
    expect(evaluateBoard(c.board, 0)).toBe(870);
    expect(evaluateBoard(c.board, 1)).toBe(-870);
    const a = pos('9k/10/10/10/10/10/10/A8K w - - 0 1');
    expect(evaluateBoard(a.board, 0)).toBe(825 - 8);
  });
});

describe('Capablanca bot: always a legal move', () => {
  it('in 240 seeded random positions of Capablanca and Capablanca Random, at every level row', () => {
    const rng = capablancaBotRng(79);
    let checked = 0;
    for (let game = 0; game < 24; game++) {
      const start = game % 2 === 0 ? capablancaStartPosition() : parseCapablancaFen(crcSetupFromSeed(1000 + game).fen);
      let p = start;
      const history = [p];
      for (let ply = 0; ply < 10; ply++) {
        const plies = 1 + Math.floor(rng() * 6);
        for (let i = 0; i < plies && legalMoves(p).length > 0; i++) {
          const moves = legalMoves(p);
          p = applyMove(p, moves[Math.floor(rng() * moves.length)]);
          history.push(p);
        }
        if (legalMoves(p).length === 0) break;
        const row = CAPABLANCA_BOT_LEVELS[(game + ply) % CAPABLANCA_BOT_LEVELS.length];
        const result = chooseCapablancaBotMove(history, row.minElo, capablancaBotRng(game * 100 + ply), sweepLevel(row.level));
        expect(result).not.toBeNull();
        expect(isCapablancaLegal(p, result!.move)).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(200);
  });

  it('null only when there is no legal move (checkmate / stalemate)', () => {
    // the archbishop mate below, played: Black to move and mated
    const mated = pos('8rk/7App/10/10/10/10/10/K9 b - - 0 1');
    expect(isMate(mated)).toBe(true);
    expect(chooseCapablancaBotMove([mated], STRONG, capablancaBotRng(1))).toBeNull();
  });

  it('a single legal move is played without a search', () => {
    // Black king j8 in check from the rook on j1 (j-file); the white king on h6 covers i7: Ki8 is the only move
    const p = pos('9k/10/7K2/10/10/10/10/9R b - - 0 1');
    expect(legalMoves(p).map((m) => m.uci)).toEqual(['j8i8']);
    const result = chooseCapablancaBotMove([p], STRONG, capablancaBotRng(1))!;
    expect(result.nodes).toBe(0);
    expect(result.move.uci).toBe('j8i8');
  });
});

describe('Capablanca bot: tactics', () => {
  it('mate in 1 with the archbishop (Ah7#, a knight check no piece can answer)', () => {
    const p = pos('8rk/8pp/5A4/10/10/10/10/K9 w - - 0 1');
    expect(mateInOneMoves(p).map((m) => m.uci)).toContain('f6h7');
    const result = chooseCapablancaBotMove([p], STRONG, capablancaBotRng(2))!;
    expect(isMate(applyMove(p, result.move))).toBe(true);
    expect(result.score).toBe(MATE - 1);
  });

  it('mate in 1 with the chancellor (Ca8#, back rank)', () => {
    const p = pos('9k/7ppp/10/10/10/10/10/C3K5 w - - 0 1');
    expect(mateInOneMoves(p).map((m) => m.uci)).toContain('a1a8');
    const result = chooseCapablancaBotMove([p], STRONG, capablancaBotRng(3))!;
    expect(isMate(applyMove(p, result.move))).toBe(true);
  });

  it('mate in 1 for BLACK too (the chancellor mates on the first rank)', () => {
    const p = pos('c3k5/10/10/10/10/10/7PPP/9K b - - 0 1');
    expect(mateInOneMoves(p).length).toBeGreaterThan(0);
    const result = chooseCapablancaBotMove([p], STRONG, capablancaBotRng(4))!;
    expect(isMate(applyMove(p, result.move))).toBe(true);
  });

  it('mate in 2 with the chancellor and a rook battery (Cd8+ Rxd8 Rxd8#), where no mate in 1 exists', () => {
    const p = pos('1r7k/7ppp/10/10/10/10/3C6/3R5K w - - 0 1');
    expect(mateInOneMoves(p)).toEqual([]);
    expect(forcesMateInTwo(p, 'd2d8')).toBe(true);
    const result = chooseCapablancaBotMove([p], STRONG, capablancaBotRng(5))!;
    expect(forcesMateInTwo(p, result.move.uci)).toBe(true);
    expect(result.score).toBe(MATE - 3);
    // and after the forced reply the bot mates
    const after = applyMove(applyMove(p, result.move), legalMoves(applyMove(p, result.move))[0]);
    const second = chooseCapablancaBotMove([p, applyMove(p, result.move), after], STRONG, capablancaBotRng(6))!;
    expect(isMate(applyMove(after, second.move))).toBe(true);
  });

  it('takes a hanging chancellor', () => {
    const p = pos('9k/10/c9/10/10/10/10/R8K w - - 0 1');
    const result = chooseCapablancaBotMove([p], STRONG, capablancaBotRng(7))!;
    expect(result.move.uci).toBe('a1a6');
  });

  it('a middle level (1400, depth 3) takes it too', () => {
    const p = pos('9k/10/c9/10/10/10/10/R8K w - - 0 1');
    const result = chooseCapablancaBotMove([p], 1400, capablancaBotRng(8), { ...capablancaBotLevel(1400), randomMoveChance: 0, noiseCp: 0 })!;
    expect(result.move.uci).toBe('a1a6');
  });

  it('avoids a stalemate when winning: never takes the last black piece when that stalemates', () => {
    // Black: Ka8, pawn a7 blocked by the white pawn a6, a knight on j6. White: Kc7, Qj3. Qxj6 would leave Black without a move (stalemate).
    const p = pos('k9/p1K7/P8n/10/10/9Q/10/10 w - - 0 1');
    const stalemating = legalMoves(p).filter((m) => gameStatus(applyMove(p, m)).kind === 'stalemate');
    expect(stalemating.map((m) => m.uci)).toContain('j3j6');
    for (const elo of [1600, 2000, 2800]) {
      const result = chooseCapablancaBotMove([p], elo, capablancaBotRng(9), { ...capablancaBotLevel(elo), randomMoveChance: 0, noiseCp: 0 })!;
      expect(gameStatus(applyMove(p, result.move)).kind, `elo ${elo}`).not.toBe('stalemate');
      expect(result.score).toBeGreaterThan(DRAW);
    }
  });

  it('a lost side steers into a repetition of a GAME position (scored DRAW); without that history it cannot', () => {
    // Black: a bare king; White: king + chancellor. Kj8-i8, Ca1-a2, Ki8-j8, Ca2-a1 brings back the first position; Ki8 now repeats the second one.
    const p0 = pos('9k/10/10/10/10/10/10/C6K2 b - - 0 1');
    const history = [p0];
    for (const uci of ['j8i8', 'a1a2', 'i8j8', 'a2a1']) history.push(applyMove(history[history.length - 1], uci));
    const result = chooseCapablancaBotMove(history, STRONG, capablancaBotRng(10))!;
    expect(result.move.uci).toBe('j8i8');
    expect(result.score).toBe(DRAW);
    const fresh = chooseCapablancaBotMove([history[4]], STRONG, capablancaBotRng(10))!;
    expect(fresh.score).toBeLessThan(-500);
  });

  it('the 50-move rule is a draw for the search: at half-move 99 a lost side plays any move that does not lose at once (score DRAW)', () => {
    const p = pos('9k/10/10/10/10/10/10/C6K2 b - - 99 80');
    const result = chooseCapablancaBotMove([p], STRONG, capablancaBotRng(16))!;
    expect(result.score).toBe(DRAW);
    // one ply only: the position after Black's move has half-move 100 exactly, which is already the draw (>= 100, result.ts); at 98 it is not
    const onePly: CapablancaBotLevel = { depth: 1, nodeBudget: 5000, noiseCp: 0, randomMoveChance: 0 };
    expect(chooseCapablancaBotMove([p], STRONG, capablancaBotRng(16), onePly)!.score).toBe(DRAW);
    const earlier = pos('9k/10/10/10/10/10/10/C6K2 b - - 98 80');
    expect(chooseCapablancaBotMove([earlier], STRONG, capablancaBotRng(16), onePly)!.score).toBeLessThan(-500);
  });
});

describe('Capablanca bot: work is bounded and sliced (nodes, never ms)', () => {
  it('never visits more positions than the budget', () => {
    const start = capablancaStartPosition();
    for (const budget of [50, 300, 2000]) {
      const search = startCapablancaBotSearch([start], STRONG, capablancaBotRng(11), { depth: 6, nodeBudget: budget, noiseCp: 0, randomMoveChance: 0 });
      while (!search.step(1_000_000)) {
        /* run */
      }
      expect(search.nodes).toBeLessThanOrEqual(budget);
      expect(isCapablancaLegal(start, search.result()!.move)).toBe(true);
    }
  });

  it('a step stops after its slice: no slice is longer than the slice size', () => {
    const search = startCapablancaBotSearch([capablancaStartPosition()], STRONG, capablancaBotRng(12), { depth: 3, nodeBudget: 5000, noiseCp: 0, randomMoveChance: 0 });
    let previous = 0;
    let slices = 0;
    let done = false;
    while (!done) {
      done = search.step(150);
      expect(search.nodes - previous).toBeLessThanOrEqual(150);
      previous = search.nodes;
      slices++;
    }
    expect(slices).toBeGreaterThan(3);
  });

  it('stop() (the hard time cap) answers with the best move so far, also before any iteration finished', () => {
    const start = capablancaStartPosition();
    const early = startCapablancaBotSearch([start], STRONG, capablancaBotRng(13));
    early.step(5);
    early.stop();
    expect(isCapablancaLegal(start, early.result()!.move)).toBe(true);
    const later = startCapablancaBotSearch([start], STRONG, capablancaBotRng(13));
    for (let i = 0; i < 20; i++) later.step(150);
    later.stop();
    expect(later.result()!.depth).toBeGreaterThanOrEqual(1);
    expect(isCapablancaLegal(start, later.result()!.move)).toBe(true);
  });

  it('runCapablancaBotSearch: one slice per scheduled tick; the injected clock past the cap stops it with a legal move', () => {
    const start = capablancaStartPosition();
    const queue: (() => void)[] = [];
    let clock = 0;
    let answer: unknown = 'pending';
    let stats: unknown = null;
    const search = startCapablancaBotSearch([start], 3000, capablancaBotRng(14));
    // sliceMs 0: every slice ends at its first look at the clock, i.e. after exactly checkNodes (150) positions.
    runCapablancaBotSearch(search, { sliceMs: 0, checkNodes: 150, hardCapMs: 1000, now: () => clock, schedule: (fn) => queue.push(fn) }, (r, s) => {
      answer = r;
      stats = s;
    });
    let ticks = 0;
    while (queue.length > 0) {
      queue.shift()!();
      ticks++;
      clock += 100; // every tick "takes" 100 ms: the cap (1000) is reached on the 11th tick
    }
    expect(ticks).toBe(11);
    expect(search.nodes).toBeLessThanOrEqual(150 * 10 + 1);
    expect(isCapablancaLegal(start, (answer as { move: never }).move)).toBe(true);
    expect(stats).toEqual({ slices: 11, busyMs: 0, wallMs: 1000 });
  });

  it('a time-bounded slice: work runs until the slice time is used up (looked at every checkNodes positions), then waits for the next tick', () => {
    const start = capablancaStartPosition();
    const queue: (() => void)[] = [];
    let clock = 0;
    const search = startCapablancaBotSearch([start], STRONG, capablancaBotRng(16), { depth: 3, nodeBudget: 3000, noiseCp: 0, randomMoveChance: 0 });
    // Every look at the clock "takes" 1 ms: a 10 ms slice ends after 10 looks of 8 positions each (plus the slice's own start and end readings).
    const now = () => clock++;
    const perSlice: number[] = [];
    let previous = 0;
    let stats: { slices: number; busyMs: number; wallMs: number } | null = null;
    runCapablancaBotSearch(search, { sliceMs: 10, checkNodes: 8, hardCapMs: 1_000_000, now, schedule: (fn) => queue.push(fn) }, (_r, s) => (stats = s));
    while (queue.length > 0) {
      queue.shift()!();
      perSlice.push(search.nodes - previous);
      previous = search.nodes;
    }
    expect(Math.max(...perSlice)).toBeLessThanOrEqual(8 * 10);
    expect(search.nodes).toBeGreaterThan(8 * 10 * 3);
    expect(perSlice.length).toBeGreaterThanOrEqual(Math.ceil(search.nodes / (8 * 10)));
    expect(stats!.slices).toBe(perSlice.length);
    expect(stats!.busyMs).toBeLessThanOrEqual(stats!.wallMs);
  });

  it('where the search pauses never changes the move: same seed + same position, any slice size or time-bounded slices', () => {
    const histories: CapablancaPosition[][] = [[capablancaStartPosition()], [parseCapablancaFen(crcSetupFromSeed(5).fen)]];
    for (const history of histories) {
      for (const elo of [400, 1400, 2400]) {
        const level = { ...capablancaBotLevel(elo), nodeBudget: 2500 };
        const whole = chooseCapablancaBotMove(history, elo, capablancaBotRng(31), level)!;
        for (const slice of [1, 7, 150]) {
          const search = startCapablancaBotSearch(history, elo, capablancaBotRng(31), level);
          let looks = 0;
          while (!search.step(slice, () => ++looks % 3 !== 0)) {
            /* a slice goes on twice, then pauses */
          }
          const r = search.result()!;
          expect([r.move.uci, r.nodes, r.depth, r.score]).toEqual([whole.move.uci, whole.nodes, whole.depth, whole.score]);
        }
      }
    }
  });

  it('cancel drops the answer (a game that ended or a screen that closed)', () => {
    const queue: (() => void)[] = [];
    let called = false;
    const cancel = runCapablancaBotSearch(
      startCapablancaBotSearch([capablancaStartPosition()], 400, capablancaBotRng(15)),
      { sliceMs: 10, hardCapMs: 1000, now: () => 0, schedule: (fn) => queue.push(fn) },
      () => (called = true),
    );
    cancel();
    while (queue.length > 0) queue.shift()!();
    expect(called).toBe(false);
  });
});

describe('Capablanca bot: the weak rows make human-like mistakes from the SEEDED source', () => {
  it('the same seed gives the same move; different seeds give different moves sometimes', () => {
    const start = capablancaStartPosition();
    const a = chooseCapablancaBotMove([start], 400, capablancaBotRng(21))!.move.uci;
    expect(chooseCapablancaBotMove([start], 400, capablancaBotRng(21))!.move.uci).toBe(a);
    const seen = new Set<string>();
    for (let seed = 0; seed < 20; seed++) seen.add(chooseCapablancaBotMove([start], 400, capablancaBotRng(seed))!.move.uci);
    expect(seen.size).toBeGreaterThan(3);
  });

  it('the weakest bot sometimes misses a hanging chancellor, the strong one never does', () => {
    const p = pos('9k/10/c9/10/10/10/10/R8K w - - 0 1');
    let missed = 0;
    for (let seed = 0; seed < 40; seed++) {
      if (chooseCapablancaBotMove([p], 400, capablancaBotRng(seed))!.move.uci !== 'a1a6') missed++;
      if (seed < 8) expect(chooseCapablancaBotMove([p], 2000, capablancaBotRng(seed))!.move.uci).toBe('a1a6');
    }
    expect(missed).toBeGreaterThan(0);
    expect(missed).toBeLessThan(40);
  });
});
