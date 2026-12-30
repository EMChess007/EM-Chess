import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUGHOUSE_CLOCKS_CHANNEL, bughouseClockLine, idleStateEvidence, isIdleStateFailure, renderRateLine } from '../../../scripts/android/lib/idleStateEvidence.mjs';

/**
 * Command #69 (TODO.md "Flake close-out (command #66)", item 1): on "could not get idle state" the Android harness prints the Bughouse clocks the e2e build last reported
 * (src/dev/e2eBughouseClocks.ts, channel "bughouse-clocks") next to the error. The printed line is pinned here as a literal.
 */
const IDLE = 'ERROR: could not get idle state.';
const entry = { state: { running: ['A', 'B'], runningSeats: [0, 2], msLeft: [179100, 180000, 9050, 180000], matchNowMs: 900, over: false }, seq: 12, at: 10_000 };
const beaconWith = (channels: [string, unknown][]) => ({ channels: new Map(channels) });

describe('the evidence line next to "could not get idle state"', () => {
  it('names the running boards and seats and the ms left per seat (raw and as the clock shows it), with the report age', () => {
    expect(BUGHOUSE_CLOCKS_CHANNEL).toBe('bughouse-clocks');
    expect(bughouseClockLine(entry, 10_400)).toBe(
      'bughouse clocks: running on A+B (seats 0, 2); ms left 0=179100 1=180000 2=9050 3=180000 (2:59.1 3:00.0 0:09.0 3:00.0); report #12, 0.4 s old'
    );
  });

  it('no clock running / one board / game over', () => {
    const none = { state: { running: [], runningSeats: [], msLeft: [1000, 2000, 3000, 4000], over: true }, seq: 3, at: 0 };
    expect(bughouseClockLine(none, 2000)).toBe('bughouse clocks: NO clock running, game over; ms left 0=1000 1=2000 2=3000 3=4000 (0:01.0 0:02.0 0:03.0 0:04.0); report #3, 2.0 s old');
    const one = { state: { running: ['B'], runningSeats: [3], msLeft: [1, 2, 3, 61000], over: false }, seq: 4, at: 0 };
    expect(bughouseClockLine(one, 0)).toContain('running on B (seat 3);');
  });

  it('no report (another screen, or not the e2e build) says so', () => {
    expect(bughouseClockLine(null, 0)).toBe('bughouse clocks: no Bughouse clock report');
    expect(bughouseClockLine({ state: {} }, 0)).toBe('bughouse clocks: no Bughouse clock report');
  });

  it('only "could not get idle state" gets the line; it reads the beacon channel "bughouse-clocks"', () => {
    expect(isIdleStateFailure(IDLE)).toBe(true);
    expect(isIdleStateFailure('ERROR: null root node returned by UiTestAutomationBridge.')).toBe(false);
    expect(idleStateEvidence('ERROR: null root node returned by UiTestAutomationBridge.', beaconWith([['bughouse-clocks', entry]]), 10_400)).toBeNull();
    expect(idleStateEvidence(IDLE, beaconWith([['bughouse-clocks', entry]]), 10_400)).toBe(bughouseClockLine(entry, 10_400));
    expect(idleStateEvidence(IDLE, beaconWith([['state-board-A', entry]]), 10_400)).toBe('bughouse clocks: no Bughouse clock report');
    expect(idleStateEvidence(IDLE, undefined, 0)).toBe('bughouse clocks: no Bughouse clock report');
  });

  describe('how busy the boards were (command #97b)', () => {
    const perf = (now: number, boards: Record<string, { renders: number; changes: number }>, lateMs = 0, startedAt = 1) => ({ startedAt, now, lateMs, boards });
    const HISTORY = [perf(10_000, { 'board-3p': { renders: 5, changes: 5 }, 'board-2p': { renders: 9, changes: 9 } }, 100), perf(20_000, { 'board-3p': { renders: 26, changes: 26 }, 'board-2p': { renders: 9, changes: 9 } }, 1300)];
    const LINE = "boards in the app's last 10.0 s: board-3p 2.1 renders/s, 2.1 changes/s; JavaScript thread busy 12%, last report 0.4 s old";

    it('names the renders and the changes per second of every board that rendered', () => {
      expect(renderRateLine(HISTORY, 20_400)).toBe(LINE);
    });

    it('renders without a change (a render loop) and a still board read differently', () => {
      expect(renderRateLine([perf(0, { b: { renders: 0, changes: 0 } }), perf(10_000, { b: { renders: 600, changes: 0 } })], 10_000)).toContain('b 60.0 renders/s, 0.0 changes/s');
      expect(renderRateLine([perf(0, { b: { renders: 4, changes: 4 } }), perf(10_000, { b: { renders: 4, changes: 4 } })], 10_000)).toContain('s: none rendered; ');
    });

    it('never across two processes of the app, and nothing without two reports', () => {
      expect(renderRateLine([HISTORY[0], perf(25_000, {}, 0, 2)], 25_000)).toBe('');
      expect([renderRateLine([], 0), renderRateLine(undefined, 0), renderRateLine([HISTORY[0]], 10_000)]).toEqual(['', '', '']);
    });

    it('stands before the clocks next to a failed dump; the beacon keeps the reports it needs', () => {
      expect(idleStateEvidence(IDLE, { channels: new Map(), perfHistory: HISTORY }, 20_400)).toBe(`${LINE} | bughouse clocks: no Bughouse clock report`);
    });
  });

  it('device.mjs prints it next to the dump error, counted apart from the first 6 failure lines', () => {
    const device = readFileSync(join(__dirname, '../../../scripts/android/lib/device.mjs'), 'utf8');
    expect(device).toContain("import { idleStateEvidence } from './idleStateEvidence.mjs';");
    expect(device).toContain('export const IDLE_EVIDENCE_LINES = 12;');
    expect(device).toContain('const clocks = idleStateEvidence(message, this.beacon, Date.now());');
    expect(device).toContain('this.log(`  [dump failed] ${message} | ${clocks}`);');
  });
});
