import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMatch, settle } from '../bughouse';
import { BUGHOUSE_CLOCKS_CHANNEL, BUGHOUSE_CLOCKS_EVERY_MS, bughouseClockReporter, bughouseClockState } from '../../dev/e2eBughouseClocks';
import { isE2eBuild } from '../../dev/e2eBeacon';

/**
 * Command #69 (TODO.md "Flake close-out (command #66)", item 1): the e2e build reports the Bughouse clocks on the beacon so the Android run can print them next to a "could not get idle
 * state". The report exists ONLY behind the existing e2e gate (isE2eBuild); every other build has no reporter, no registration and no subscription. Literals for the channel and the throttle.
 */
const ROOT = join(__dirname, '../../..');
const code = (path: string) => readFileSync(join(ROOT, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const TC = { initialMs: 180000, incrementMs: 0 };
const start = () => createMatch({ timeControl: TC, roomNumber: 2, startMs: 0 });

describe('the gate', () => {
  it('no reporter when the e2e gate is off (the default of a test run, a release build, a development build without EXPO_PUBLIC_E2E=1)', () => {
    expect(isE2eBuild()).toBe(false);
    expect(bughouseClockReporter()).toBeNull();
    expect(bughouseClockReporter(false, () => {})).toBeNull();
    expect(bughouseClockReporter(isE2eBuild('1', false), () => {})).toBeNull();
    expect(bughouseClockReporter(isE2eBuild('0', true), () => {})).toBeNull();
  });

  it('a reporter when the gate is on: the payload on channel "bughouse-clocks" carries the running boards and the ms left per seat', () => {
    const sent: { channel: string; state: Record<string, unknown> }[] = [];
    const report = bughouseClockReporter(isE2eBuild('1', true), (channel, state) => void sent.push({ channel, state }));
    expect(report).not.toBeNull();
    report!(start(), 1500);
    expect(BUGHOUSE_CLOCKS_CHANNEL).toBe('bughouse-clocks');
    expect(sent).toEqual([{ channel: 'bughouse-clocks', state: { running: ['A', 'B'], runningSeats: [0, 2], msLeft: [178500, 180000, 178500, 180000], matchNowMs: 1500, over: false, result: null } }]);
  });

  it('only src/dev/registerE2e.ts registers it, inside the isE2eBuild() block; the screen calls it only when it is not null', () => {
    const registration = code('src/dev/registerE2e.ts');
    const gated = registration.slice(registration.indexOf('if (isE2eBuild()) {'));
    expect(gated).toContain('const clocks = bughouseClockReporter();');
    expect(gated).toContain('if (clocks) registerE2eBughouseClocks(clocks);');
    const screen = code('src/screens/BughouseGameScreen.tsx');
    expect(screen).toContain('const e2eClocks = getE2eBughouseClocks();');
    expect(screen).toContain('if (e2eClocks === null) return;');
    expect(screen).not.toContain('e2eBughouseClocks');
  });
});

describe('the payload', () => {
  it('after White moves on A: board A runs Black (seat 1), board B still runs White (seat 2); a running clock counts down from its start, a stopped one keeps its time', () => {
    const moved = settle(start(), { seat: 0, action: { kind: 'move', board: 'A', from: 'e2', to: 'e4' } }, 2000);
    if (moved.kind !== 'applied') throw new Error(moved.kind);
    expect(bughouseClockState(moved.match, 5000)).toEqual({ running: ['A', 'B'], runningSeats: [1, 2], msLeft: [178000, 177000, 175000, 180000], matchNowMs: 5000, over: false, result: null });
  });

  it('a finished match: no clock running, over', () => {
    const ended = settle(start(), { seat: 1, action: { kind: 'resign' } }, 3000);
    const state = bughouseClockState(ended.match, 9000);
    expect(state.running).toEqual([]);
    expect(state.runningSeats).toEqual([]);
    expect(state.over).toBe(true);
    expect(state.msLeft).toEqual([177000, 180000, 177000, 180000]);
    // command #71c: the driver reads how it ended (and who) from here, never from a tree
    expect(state.result).toEqual({ reason: 'resign', loserSeat: 1 });
  });

  it('throttled: the same running set reports at most once per 1000 ms of match time; a change of the running set reports at once', () => {
    expect(BUGHOUSE_CLOCKS_EVERY_MS).toBe(1000);
    const at: number[] = [];
    const report = bughouseClockReporter(true, (_c, state) => void at.push(state.matchNowMs as number))!;
    const m = start();
    for (let t = 0; t <= 2500; t += 250) report(m, t);
    expect(at).toEqual([0, 1000, 2000]);
    const moved = settle(m, { seat: 0, action: { kind: 'move', board: 'A', from: 'e2', to: 'e4' } }, 2600);
    if (moved.kind !== 'applied') throw new Error(moved.kind);
    report(moved.match, 2600);
    expect(at).toEqual([0, 1000, 2000, 2600]);
  });
});
