import { describe, expect, it } from 'vitest';
import { multiSeatBotEvidence, parseMultiSeatBotLine } from '../../../scripts/android/lib/multiSeatBotLine.mjs';
import { parseCapablancaBotLine } from '../../../scripts/android/lib/capablancaBotLine.mjs';
import { formatMultiSeatBotLine, type MultiSeatBotLineFields } from '../multiSeatBotLine';

/** The multi-seat bot's Diagnostics line (command #90): one formatter (the app), one parser (the emulator driver and the dom tests). The words are literals. */
const WEBVIEW: MultiSeatBotLineFields = {
  runner: 'webview',
  seat: 2,
  elo: 2400,
  depth: 4,
  nodes: 45000,
  budget: 45000,
  budgetReached: true,
  stop: 'budget',
  thinkMs: 3710,
  capMs: 2500,
  ms: 600,
  tail: { kind: 'webview', roundtripMs: 640 },
};
const JS: MultiSeatBotLineFields = { ...WEBVIEW, runner: 'js', seat: 1, budgetReached: false, stop: 'clock', tail: { kind: 'js', slices: 7, busyMs: 530 } };

describe('the multi-seat bot line', () => {
  it('says the runner, the seat and what the search cost', () => {
    expect(formatMultiSeatBotLine(WEBVIEW)).toBe(
      '[multi-seat-bot] runner webview seat 2 elo 2400 depth 4 nodes 45000 budget 45000 reached yes stop budget think 3710 cap 2500 ms 600 roundtrip ms 640',
    );
    expect(formatMultiSeatBotLine(JS)).toBe('[multi-seat-bot] runner js seat 1 elo 2400 depth 4 nodes 45000 budget 45000 reached no stop clock think 3710 cap 2500 ms 600 slices 7 busy ms 530');
  });

  it('the parser reads both back, behind a logcat prefix', () => {
    const flat = ({ tail, ...fields }: MultiSeatBotLineFields) => ({
      ...fields,
      roundtripMs: tail.kind === 'webview' ? tail.roundtripMs : null,
      slices: tail.kind === 'js' ? tail.slices : null,
      busyMs: tail.kind === 'js' ? tail.busyMs : null,
    });
    for (const fields of [WEBVIEW, JS]) expect(parseMultiSeatBotLine(`12-24 15:38:36.101  4242  4300 I ReactNativeJS: ${formatMultiSeatBotLine(fields)}`)).toEqual(flat(fields));
  });

  it('asked for a seat it reads only that seat; other lines are not its own, nor its lines the Capablanca bot\'s', () => {
    const line = formatMultiSeatBotLine(WEBVIEW);
    expect(parseMultiSeatBotLine(line, 2)).not.toBeNull();
    expect(parseMultiSeatBotLine(line, 1)).toBeNull();
    for (const other of [undefined, '', line.replace('seat 2 ', ''), line.replace('[multi-seat-bot]', '[capablanca-bot]')]) expect(parseMultiSeatBotLine(other)).toBeNull();
    expect(parseCapablancaBotLine(line)).toBeNull();
  });

  it('the evidence names the nodes per second', () => {
    expect(multiSeatBotEvidence(parseMultiSeatBotLine(formatMultiSeatBotLine(WEBVIEW))!)).toBe(
      'seat 2 elo 2400 runner webview depth 4 nodes 45000 of budget 45000 reached yes stop budget think 3710 ms cap 2500 ms in 600 ms = 75000 nodes/s',
    );
  });
});
