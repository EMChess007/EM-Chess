import { useEffect, useRef, type RefObject } from 'react';
import type { MultiSeatBotBridgeHandle } from '../engine/MultiSeatBotBridge';
import type { TimeControl } from '../types/timeControl';
import { getBotThinkTimeMs } from './bots';
import { CAPABLANCA_BOT_MAX_THINK_MS, CAPABLANCA_BOT_SLICE_MS, capablancaBotStopReason, runCapablancaBotSearch } from './capablancaBot';
import type { CapablancaBotLineFields } from './capablancaBotLine';
import { logDiagnostic } from './diagnosticLog';
import { findMove, legalMoves, type Move } from './multiSeat';
import { multiSeatBotLevel } from './multiSeat/bot';
import { formatMultiSeatBotLine } from './multiSeatBotLine';
import { multiSeatBotJob, multiSeatBotReplyOf, startMultiSeatBotRequestSearch, type MultiSeatBotReply } from './multiSeatBotProtocol';
import { remainingMs } from './multiSeatClock';
import type { LocalGame } from './multiSeatGame';
import type { MultiSeatSetup } from './multiSeatSetup';

/** A bot whose clock is nearly out still gets this long to look at the board. */
const MIN_SEARCH_MS = 100;

interface MultiSeatBotOptions {
  readonly game: LocalGame;
  /** Who plays each seat, and each bot's ELO. */
  readonly setup: MultiSeatSetup;
  readonly timeControl: TimeControl;
  /** The game's seeded random source: the think times, and one seed per search. */
  readonly rng: () => number;
  /** A legal move of the bot to move, at the moment it plays it. */
  readonly play: (move: Move) => void;
}

/**
 * The bots of a multi-seat game (command #90): when it is a bot's turn, ONE search on the position, played after the bot's think time (logic/bots.ts, as every bot of the app). Any new position
 * (a move, a resignation, Undo, a new game) cancels it.
 *
 * The search runs in the hidden WebView (MultiSeatBotBridge: a JIT); when that is unavailable, fails, is too slow or answers something that is not a legal move, the in-app sliced JS runner
 * runs the SAME request, whose seed makes both paths give the same move. Give the returned ref to the bridge.
 */
export function useMultiSeatBot(options: MultiSeatBotOptions): RefObject<MultiSeatBotBridgeHandle | null> {
  const bridgeRef = useRef<MultiSeatBotBridgeHandle>(null);
  const latest = useRef(options);
  latest.current = options;
  const { state } = options.game;
  const mover = options.setup[state.turn];
  /** The ELO of the bot whose turn it is; null when a human is to move or the game is over. */
  const elo = !state.result && mover.kind === 'bot' ? mover.elo : null;

  useEffect(() => {
    if (elo === null) return;
    const { game, timeControl, rng } = latest.current;
    const seat = state.turn;
    const started = Date.now();
    const thinkMs = getBotThinkTimeMs({ timeControl, remainingSeconds: remainingMs(game.clock, state, seat, started) / 1000, legalMoveCount: legalMoves(state).length, rng });
    const paceMs = Math.min(thinkMs, CAPABLANCA_BOT_MAX_THINK_MS);
    const job = multiSeatBotJob(state, elo, Math.floor(rng() * 0x100000000), Math.max(MIN_SEARCH_MS, Math.round(paceMs)));
    let cancelled = false;
    let cancelJs: (() => void) | null = null;
    let paceTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (reply: MultiSeatBotReply, move: Move, runner: 'webview' | 'js', tail: CapablancaBotLineFields['tail']) => {
      const stop = capablancaBotStopReason(reply, { nodeBudget: job.nodeBudget, maxDepth: multiSeatBotLevel(elo).depth, thinkMs });
      const { depth, nodes, budgetReached, ms } = reply;
      logDiagnostic(formatMultiSeatBotLine({ runner, seat, elo, depth, nodes, budget: job.nodeBudget, budgetReached, stop, thinkMs: Math.round(thinkMs), capMs: job.maxMs, ms, tail }));
      paceTimer = setTimeout(() => latest.current.play(move), Math.max(0, paceMs - (Date.now() - started)));
    };
    const runJs = (why: string) => {
      if (cancelled) return;
      logDiagnostic(`[multi-seat-bot] webview not used (${why}) -> runner js`);
      const search = startMultiSeatBotRequestSearch(job);
      cancelJs = runCapablancaBotSearch(
        search,
        { sliceMs: CAPABLANCA_BOT_SLICE_MS, hardCapMs: job.maxMs, now: () => Date.now(), schedule: (fn) => setTimeout(fn, 0) },
        (answer, stats) => {
          if (answer === null) return; // no legal move: the engine never leaves such a seat to move
          finish(multiSeatBotReplyOf(0, answer, search, Math.round(stats.wallMs)), answer.move, 'js', { kind: 'js', slices: stats.slices, busyMs: Math.round(stats.busyMs) });
        },
      );
    };
    const bridge = bridgeRef.current;
    if (bridge === null) runJs('no bridge');
    else
      bridge.request(job).then(
        (reply) => {
          if (cancelled) return;
          const move = reply.move === null ? null : findMove(state, reply.move);
          if (move === null) runJs(`its answer ${reply.move ?? 'none'} is not a legal move`);
          else finish(reply, move, 'webview', { kind: 'webview', roundtripMs: Date.now() - started });
        },
        (error: unknown) => runJs(error instanceof Error ? error.message : String(error)),
      );
    return () => {
      cancelled = true;
      cancelJs?.();
      if (paceTimer !== null) clearTimeout(paceTimer);
    };
  }, [state, elo]);

  return bridgeRef;
}
