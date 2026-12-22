import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { capablancaBotEvidence, parseCapablancaBotLine } from '../../../scripts/android/lib/capablancaBotLine.mjs';
import { formatCapablancaBotLine, type CapablancaBotLineFields } from '../capablancaBotLine';

/**
 * Command #84b. #84 added "stop <reason> think <n> cap <n>" to the bot's Diagnostics line and the e2e scenario's regex (scripts/android/e2e.mjs) no longer matched it: the
 * emulator run failed with "no [capablanca-bot] runner .. elo 2400 line". The line now has ONE formatter (capablancaBotLine.ts) and ONE parser (lib/capablancaBotLine.mjs); this test
 * feeds the parser lines from the REAL formatter, so a format change fails here.
 */
const WEBVIEW: CapablancaBotLineFields = {
  runner: 'webview',
  elo: 2400,
  depth: 4,
  nodes: 20038,
  budget: 45000,
  budgetReached: true,
  stop: 'cap',
  thinkMs: 3710,
  capMs: 2500,
  ms: 548,
  tail: { kind: 'webview', roundtripMs: 640 },
};
const JS: CapablancaBotLineFields = {
  runner: 'js',
  elo: 800,
  depth: 3,
  nodes: 1500,
  budget: 4000,
  budgetReached: false,
  stop: 'clock',
  thinkMs: 900,
  capMs: 900,
  ms: 912,
  tail: { kind: 'js', slices: 7, busyMs: 530 },
};

describe('the bot Diagnostics line: one formatter, one parser', () => {
  it('prints the literal words the emulator evidence showed (the format is pinned with literals)', () => {
    expect(formatCapablancaBotLine(WEBVIEW)).toBe(
      '[capablanca-bot] runner webview elo 2400 depth 4 nodes 20038 budget 45000 reached yes stop cap think 3710 cap 2500 ms 548 roundtrip ms 640',
    );
    expect(formatCapablancaBotLine(JS)).toBe(
      '[capablanca-bot] runner js elo 800 depth 3 nodes 1500 budget 4000 reached no stop clock think 900 cap 900 ms 912 slices 7 busy ms 530',
    );
  });

  it('parses a webview line from the real formatter, behind a logcat prefix', () => {
    const logcat = `12-21 15:38:36.101  4242  4300 I ReactNativeJS: ${formatCapablancaBotLine(WEBVIEW)}`;
    expect(parseCapablancaBotLine(logcat, 2400)).toEqual({
      runner: 'webview',
      elo: 2400,
      depth: 4,
      nodes: 20038,
      budget: 45000,
      budgetReached: true,
      stop: 'cap',
      thinkMs: 3710,
      capMs: 2500,
      ms: 548,
      roundtripMs: 640,
      slices: null,
      busyMs: null,
    });
  });

  it('parses a js line from the real formatter', () => {
    expect(parseCapablancaBotLine(formatCapablancaBotLine(JS))).toEqual({
      runner: 'js',
      elo: 800,
      depth: 3,
      nodes: 1500,
      budget: 4000,
      budgetReached: false,
      stop: 'clock',
      thinkMs: 900,
      capMs: 900,
      ms: 912,
      roundtripMs: null,
      slices: 7,
      busyMs: 530,
    });
  });

  it('round-trips every stop reason and both runners', () => {
    for (const stop of ['budget', 'depth', 'mate', 'instant', 'clock', 'cap'] as const) {
      for (const tail of [{ kind: 'webview', roundtripMs: 5 }, { kind: 'js', slices: 2, busyMs: 3 }] as const) {
        const line = formatCapablancaBotLine({ ...WEBVIEW, runner: tail.kind, stop, tail });
        expect(parseCapablancaBotLine(line)?.stop).toBe(stop);
        expect(parseCapablancaBotLine(line)?.runner).toBe(tail.kind);
      }
    }
  });

  it('refuses another elo, the old format and a line that is not the bot\'s', () => {
    expect(parseCapablancaBotLine(formatCapablancaBotLine(WEBVIEW), 400)).toBeNull();
    // the format before #84 (no stop / think / cap): the parser must NOT accept it silently
    expect(parseCapablancaBotLine('[capablanca-bot] runner webview elo 2400 depth 4 nodes 20038 budget 45000 reached yes ms 548 roundtrip ms 640')).toBeNull();
    expect(parseCapablancaBotLine('[capablanca-bot] webview not used (no bridge) -> runner js')).toBeNull();
    expect(parseCapablancaBotLine('')).toBeNull();
    expect(parseCapablancaBotLine(undefined)).toBeNull();
  });

  it('prints the evidence words with stop, think and cap', () => {
    const parsed = parseCapablancaBotLine(formatCapablancaBotLine(WEBVIEW), 2400);
    expect(capablancaBotEvidence(parsed)).toBe(
      'runner webview depth 4 nodes 20038 of budget 45000 reached yes stop cap think 3710 ms cap 2500 ms in 548 ms = 36566 nodes/s',
    );
  });

  it('e2e.mjs reads the line through the parser and keeps no regex of its own for it', () => {
    const e2e = readFileSync(join(__dirname, '../../../scripts/android/e2e.mjs'), 'utf8');
    expect(e2e).toContain("from './lib/capablancaBotLine.mjs'");
    expect(e2e).not.toMatch(/runner \(\\w\+\) elo/);
    expect(e2e).not.toMatch(/\\\[capablanca-bot\\\] runner/);
  });
});
