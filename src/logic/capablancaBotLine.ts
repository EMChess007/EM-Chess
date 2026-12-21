import type { CapablancaBotStopReason } from './capablancaBot';

/**
 * The Capablanca bot's own Diagnostics line (command #84b). ONE formatter, here; its ONE parser is `scripts/android/lib/capablancaBotLine.mjs` (e2e.mjs cannot import TypeScript),
 * and `capablancaBotLine.test.ts` feeds the parser a line made by THIS formatter, so a change of the format fails in vitest, not on the emulator. The dom tests of the screen read
 * the line through the same parser. Order of the words: runner, elo, depth, nodes, budget, reached, stop, think, cap, ms, then the runner's own tail.
 */
export interface CapablancaBotLineFields {
  readonly runner: 'webview' | 'js';
  readonly elo: number;
  readonly depth: number;
  readonly nodes: number;
  readonly budget: number;
  readonly budgetReached: boolean;
  /** The limit that ended the search (capablancaBotStopReason). */
  readonly stop: CapablancaBotStopReason;
  /** The clock's think time for this move (before the cap). */
  readonly thinkMs: number;
  /** The time cap the search ran under. */
  readonly capMs: number;
  /** The search's own time. */
  readonly ms: number;
  /** The webview path adds the round trip, the js path its slices and the time inside them (command #79b). */
  readonly tail: { readonly kind: 'webview'; readonly roundtripMs: number } | { readonly kind: 'js'; readonly slices: number; readonly busyMs: number };
}

export function formatCapablancaBotLine(f: CapablancaBotLineFields): string {
  const tail = f.tail.kind === 'webview' ? ` roundtrip ms ${f.tail.roundtripMs}` : ` slices ${f.tail.slices} busy ms ${f.tail.busyMs}`;
  return `[capablanca-bot] runner ${f.runner} elo ${f.elo} depth ${f.depth} nodes ${f.nodes} budget ${f.budget} reached ${f.budgetReached ? 'yes' : 'no'} stop ${f.stop} think ${f.thinkMs} cap ${f.capMs} ms ${f.ms}${tail}`;
}
