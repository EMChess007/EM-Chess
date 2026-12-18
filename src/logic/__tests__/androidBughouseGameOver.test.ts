import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTION_MARGIN_MS, ONLINE_BUGHOUSE_CONTROL, gameOverVerdict, overEvidence, seatWords } from '../../../scripts/android/lib/bughouseGameOver.mjs';
import { TIME_CONTROLS } from '../timeControls';

/**
 * Command #71c: the online Bughouse scenario of the Android run never acts on a game that may have ended (PR #56: a Resign tap ~70 s after a bot had flagged). The verdict is read from the app's
 * `bughouse-clocks` report (src/dev/e2eBughouseClocks.ts), never from a tree. Constants are literals here (a test that reads them from the module could not catch a changed value).
 */
const live = (msLeft: number[], runningSeats = [0, 2]) => ({ running: ['A', 'B'], runningSeats, msLeft, matchNowMs: 1000, over: false, result: null });
const code = (path: string) => readFileSync(join(__dirname, '..', '..', '..', path), 'utf8');

describe('gameOverVerdict', () => {
  it('no report: unknown (the scenario acts as before)', () => {
    expect(gameOverVerdict(null, 0, 90000)).toEqual({ state: 'unknown' });
    expect(gameOverVerdict(undefined, 0, 90000)).toEqual({ state: 'unknown' });
  });

  it('a running game with every running clock above the margin: live', () => {
    expect(gameOverVerdict(live([3000000, 3600000, 2900000, 3600000]), 5000, 90000)).toEqual({ state: 'live' });
    // a STOPPED seat low on time does not end the game before it runs again
    expect(gameOverVerdict(live([3000000, 1000, 2900000, 3600000]), 5000, 90000)).toEqual({ state: 'live' });
  });

  it('PR #56: seat 2 (a bot) at 1:13.7, report 0 s old, 90 s margin: ending, wait for the end (time left + 15 s), named', () => {
    const v = gameOverVerdict(live([185876, 187087, 73726, 299237], [1, 2]), 0, 90000, 2);
    expect(v.state).toBe('ending');
    expect(v.waitMs).toBe(73726 + 15000);
    expect(v.evidence).toBe('seat 2 (board B, White) = the phone has about 73.7 s left (report 0 s old), less than the 90 s the next action takes: waiting for the end instead of acting');
  });

  it('the report age is subtracted: 120 s left in a report 40 s old is 80 s now, under the margin', () => {
    const v = gameOverVerdict(live([120000, 3600000, 3600000, 3600000], [0]), 40000, 90000);
    expect(v.state).toBe('ending');
    expect(v.waitMs).toBe(80000 + 15000);
    // a clock that has already run out by the report's age: wait 15 s for the server's verdict
    expect(gameOverVerdict(live([10000, 3600000, 3600000, 3600000], [0]), 40000, 90000).waitMs).toBe(15000);
  });

  it('over, on time: names who flagged, from the result or (no seat in the result) from the clock at zero', () => {
    const flagged = { ...live([185000, 187000, 0, 299000], []), over: true, result: { reason: 'flag', loserSeat: 2 } };
    expect(gameOverVerdict(flagged, 3000, 90000, 3)).toEqual({ state: 'over', evidence: 'the game ended ON TIME: seat 2 (board B, White) flagged' });
    expect(overEvidence({ ...flagged, result: { reason: 'flag', loserSeat: null } })).toBe('the game ended ON TIME: seat 2 (board B, White) flagged');
  });

  it('over otherwise: the reason and the loser', () => {
    expect(overEvidence({ ...live([1, 1, 1, 1], []), over: true, result: { reason: 'checkmate', loserSeat: 1 } }, 1)).toBe('the game ended by checkmate: seat 1 (board A, Black) = the phone lost');
    expect(overEvidence({ ...live([1, 1, 1, 1], []), over: true, result: { reason: 'abandoned', loserSeat: null } })).toBe('the game ended (abandoned)');
    expect(overEvidence({ over: true })).toBe('the game ended (unknown)');
  });

  it('seat words', () => {
    expect(seatWords(0)).toBe('seat 0 (board A, White)');
    expect(seatWords(3, 3)).toBe('seat 3 (board B, Black) = the phone');
  });
});

describe('the constants and the wiring', () => {
  it('the margin is 90 s; the control is the 60 minute one, for the chip and the buddy alike', () => {
    expect(ACTION_MARGIN_MS).toBe(90000);
    expect(ONLINE_BUGHOUSE_CONTROL).toEqual({ chip: 'Rapid 60 min', buddyMinutes: 60 });
    // the chip exists in the ONE list of controls (label "60 min", category rapid) with no increment, as the buddy queues it
    expect(TIME_CONTROLS.find((tc) => tc.id === 'rapid-60')).toMatchObject({ label: '60 min', initialSeconds: 3600, incrementSeconds: 0, category: 'rapid' });
    expect(code('scripts/android/backend.sh')).toContain('TIME_CONTROL=60 nohup $tsx scripts/bughouse-buddy.mjs > "$state/buddy3.log"');
  });

  it('the scenario asks before every action: the moves, the Resign / Cancel check, the team bar, the restart, the final Resign', () => {
    const e2e = code('scripts/android/e2e.mjs');
    const scenario = e2e.slice(e2e.indexOf('async function onlineGame('));
    expect(scenario).toContain("{ label: 'Crazy Bughouse' }, { label: ONLINE_BUGHOUSE_CONTROL.chip }]);");
    for (const before of ['await gameEnded(`my move ${from}-${to}`)', "await gameEnded('the Resign / Cancel check')", "await gameEnded('the team bar')", "await gameEnded('the app restart')", "await gameEnded('the final Resign')"]) {
      expect(scenario).toContain(before);
    }
    // it reads the app's report, not a tree
    expect(scenario).toContain("dev.beacon.channels.get('bughouse-clocks')");
    expect(scenario).toContain('gameOverVerdict(entry?.state, entry ? Date.now() - entry.at : 0, ACTION_MARGIN_MS, mySeat)');
  });
});
