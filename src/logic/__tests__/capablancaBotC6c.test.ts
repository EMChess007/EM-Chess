import { describe, expect, it } from 'vitest';
import { gameStatus, legalMoves, applyMove } from '../capablanca/engine';
import { crcSetupFromSeed } from '../capablanca/crc';
import { parseCapablancaFen } from '../capablanca/fen';
import { capablancaBotLevel, capablancaBotRng, capablancaBotStopReason, chooseCapablancaBotMove, runCapablancaBotSearch, startCapablancaBotSearch } from '../capablancaBot';
import { capablancaBotReplyOf } from '../capablancaBotProtocol';
import { getBotThinkTimeMs } from '../bots';
import type { TimeControl } from '../../types/timeControl';

/**
 * Capablanca C6c (command #84): the bot's two open items from C4 / #80.
 * (a) the phone's "depth 3 ... reached no ... ms 430-660" lines: the cause, proven, and the Diagnostics word that now names the limit (capablancaBotStopReason).
 * (b) the two C4 mutants that survived (CAPABLANCA_SPEC.md section 10): the check extension and the stalemate score, killed with hand-built positions whose
 *     verdict is checked by brute force first. Constants are LITERALS here (a test that reads them from the module cannot kill a mutant of them).
 */

const BULLET_1: TimeControl = { id: 'bullet-1', label: '1 min', initialSeconds: 60, incrementSeconds: 0, category: 'bullet' };
const EXACT = { depth: 2, nodeBudget: 2_000_000, noiseCp: 0, randomMoveChance: 0 };

describe('C6c (a): what stops the bot\'s search, and why the phone saw "reached no" in 430-660 ms', () => {
  it('the word for each limit (literals: the 2500 ms cap)', () => {
    const limits = { nodeBudget: 30000, maxDepth: 4, thinkMs: 540 };
    expect(capablancaBotStopReason({ budgetReached: false, depth: 3, nodes: 9000 }, limits)).toBe('clock');
    expect(capablancaBotStopReason({ budgetReached: false, depth: 3, nodes: 9000 }, { ...limits, thinkMs: 2500 })).toBe('cap');
    expect(capablancaBotStopReason({ budgetReached: false, depth: 3, nodes: 9000 }, { ...limits, thinkMs: 2499 })).toBe('clock');
    expect(capablancaBotStopReason({ budgetReached: true, depth: 3, nodes: 30000 }, limits)).toBe('budget');
    expect(capablancaBotStopReason({ budgetReached: true, depth: 4, nodes: 29999 }, limits)).toBe('depth');
    expect(capablancaBotStopReason({ budgetReached: true, depth: 2, nodes: 500 }, limits)).toBe('mate');
    expect(capablancaBotStopReason({ budgetReached: true, depth: 0, nodes: 0 }, limits)).toBe('instant');
  });

  it('the cause: a bullet clock\'s think time is at most 1500 ms, so the screen\'s cap min(think, 2500) cuts a strong search short at the THINK time', () => {
    // getBotThinkTimeMs is the formula CapablancaBotGame uses; the screen's cap is Math.max(100, Math.min(thinkMs, 2500)).
    const rng = capablancaBotRng(84);
    for (let i = 0; i < 200; i++) {
      const thinkMs = getBotThinkTimeMs({ timeControl: BULLET_1, remainingSeconds: 60, legalMoveCount: undefined, rng });
      expect(thinkMs).toBeGreaterThanOrEqual(300);
      expect(thinkMs).toBeLessThanOrEqual(1500);
    }
    // A strong bot (ELO 2400) from a CRC start, on an injected clock that advances 1 ms per look: with a 540 ms cap (a phone value) the search is cut before its
    // own limits; with the 2500 ms cap on a fast enough machine (the clock does not advance) it ends by its node budget or depth. Same position, same seed.
    const history = [parseCapablancaFen(crcSetupFromSeed(7).fen)];
    const run = (hardCapMs: number, tick: number) => {
      const search = startCapablancaBotSearch(history, 2400, capablancaBotRng(1));
      let t = 0;
      const queue: (() => void)[] = [];
      let reply: ReturnType<typeof capablancaBotReplyOf> | null = null;
      runCapablancaBotSearch(search, { sliceMs: 12, hardCapMs, now: () => (t += tick), schedule: (fn) => queue.push(fn) }, (answer, stats) => {
        reply = capablancaBotReplyOf(0, answer, search, Math.round(stats.wallMs));
      });
      while (queue.length > 0) queue.shift()!();
      return reply!;
    };
    const level = capablancaBotLevel(2400);
    const cut = run(540, 1);
    expect(cut.budgetReached).toBe(false);
    expect(cut.nodes).toBeLessThan(level.nodeBudget);
    expect(capablancaBotStopReason(cut, { nodeBudget: level.nodeBudget, maxDepth: level.depth, thinkMs: 540 })).toBe('clock');
    const full = run(2500, 0);
    expect(full.budgetReached).toBe(true);
    expect(['budget', 'depth']).toContain(capablancaBotStopReason(full, { nodeBudget: level.nodeBudget, maxDepth: level.depth, thinkMs: 2500 }));
  });
});

describe('C6c (b): the two C4 survivors, killed', () => {
  it('the check extension: a mate in 2 whose first move is a check and whose mate is QUIET is seen at depth 2 only through the extension', () => {
    // White: rooks a6 and b1, king j1; Black: king e7. 1.Rb7+ K(d8/e8/f8) 2.Ra8# (no capture: quiescence never tries it).
    const pos = parseCapablancaFen('10/4k5/R9/10/10/10/10/1R7K w - - 0 1');
    // brute force first: after Rb7+ every Black reply allows Ra8 mate
    const check = legalMoves(pos).find((m) => m.uci === 'b1b7')!;
    const afterCheck = applyMove(pos, check);
    const replies = legalMoves(afterCheck);
    expect(replies.length).toBe(3);
    for (const r of replies) {
      const mate = legalMoves(applyMove(afterCheck, r)).find((m) => m.uci === 'a6a8')!;
      expect(gameStatus(applyMove(applyMove(afterCheck, r), mate))).toEqual({ kind: 'checkmate', winner: 'w' });
    }
    const result = chooseCapablancaBotMove([pos], 3000, capablancaBotRng(1), EXACT)!;
    expect(result.move.uci).toBe('b1b7');
    expect(result.score).toBe(100000 - 3); // MATE (100000) - 3 plies: the extension's line, literal
  });

  it('the stalemate score is exactly 0: a lost side that forces stalemate with a rook sacrifice scores the draw, not a guess', () => {
    // Black (a rook and a pawn against a queen and a rook) to move: 1...Ri1+ 2.Kxi1 (forced) and Black, king a8 and a blocked pawn, has no move.
    const pos = parseCapablancaFen('k9/p9/P9/8r1/10/4Q5/1R7P/9K b - - 0 1');
    const sac = legalMoves(pos).find((m) => m.uci === 'i5i1')!;
    const afterSac = applyMove(pos, sac);
    const forced = legalMoves(afterSac);
    expect(forced.map((m) => m.uci)).toEqual(['j1i1']);
    expect(gameStatus(applyMove(afterSac, forced[0]))).toEqual({ kind: 'stalemate' });
    const result = chooseCapablancaBotMove([pos], 3000, capablancaBotRng(1), EXACT)!;
    expect(result.move.uci).toBe('i5i1');
    expect(result.score).toBe(0); // DRAW, literal
  });
});
