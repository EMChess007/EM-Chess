import type { CapablancaBotLineFields } from './capablancaBotLine';

/**
 * The multi-seat bot's Diagnostics line (command #90). ONE formatter, here; its ONE parser is `scripts/android/lib/multiSeatBotLine.mjs` (e2e.mjs cannot import TypeScript), and
 * `multiSeatBotLine.test.ts` feeds the parser a line made by THIS formatter, so a change of the format fails in vitest, not on the emulator. The same fields as the Capablanca bot's
 * line plus the seat that moved.
 */
export interface MultiSeatBotLineFields extends CapablancaBotLineFields {
  readonly seat: number;
}

export function formatMultiSeatBotLine(f: MultiSeatBotLineFields): string {
  const tail = f.tail.kind === 'webview' ? `roundtrip ms ${f.tail.roundtripMs}` : `slices ${f.tail.slices} busy ms ${f.tail.busyMs}`;
  return `[multi-seat-bot] runner ${f.runner} seat ${f.seat} elo ${f.elo} depth ${f.depth} nodes ${f.nodes} budget ${f.budget} reached ${f.budgetReached ? 'yes' : 'no'} stop ${f.stop} think ${f.thinkMs} cap ${f.capMs} ms ${f.ms} ${tail}`;
}
