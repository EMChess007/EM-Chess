import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appClockWords, endBughouseGame, evidenceLines, gamesOf, serverClockWords, serverGames, sessionLines } from '../../../scripts/android/lib/bughouseServerView.mjs';
import { createMatch, serializeMatch, settle } from '../bughouse';

/**
 * Command #90b: PR #76's online slice failed twice for one cause - the Bughouse match its Resign did not end kept the account seated, and the friend room was refused. The scenario now prints
 * what the server says about the match and never leaves one behind; nothing it does turns the failed check green.
 */
const root = join(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

describe('what the server and the app say', () => {
  it('finds the account\'s games by its name, and only those', () => {
    const list = [{ roomId: 'a', seats: [{ name: 'buddy' }, { name: 'phone' }] }, { roomId: 'b', seats: [{ name: 'phone2' }] }];
    expect(gamesOf(list, 'phone').map((g: { roomId: string }) => g.roomId)).toEqual(['a']);
    expect(gamesOf(undefined, 'phone')).toEqual([]);
  });

  it('reads the clocks as the SERVER counts them, from a real snapshot', () => {
    const start = createMatch({ timeControl: { initialMs: 3600000, incrementMs: 0 }, roomNumber: 2, startMs: 0 });
    const moved = settle(start, { seat: 0, action: { kind: 'move', board: 'A', from: 'e2', to: 'e4' } }, 10000);
    if (moved.kind !== 'applied') throw new Error('not applied');
    expect(serverClockWords({ state: serializeMatch(moved.match), serverNowMs: 60000 })).toBe('A white 3590 s, A black 3550 s running, B white 3540 s running, B black 3600 s');
  });

  it('says the app\'s TRUE time left, which the screen of this build never shows ("0:00" is frozen text)', () => {
    const entry = { at: 1000, state: { msLeft: [3421000, 3500000, 3400000, 3600000], runningSeats: [0], over: false, result: null } };
    expect(appClockWords(entry, 8000)).toBe('A white 3421 s running, A black 3500 s, B white 3400 s, B black 3600 s; over: false; reported 7 s ago');
    expect(appClockWords(undefined, 0)).toBe('no Bughouse clock report');
    expect(read('src/components/AppText.tsx')).toContain("c.replace(CLOCK_TAIL, '0:00$1')");
  });

  it('keeps the session\'s lines of the log and prints the four views', () => {
    const session = sessionLines('x I ReactNativeJS: [api] GET /games\nx I ReactNativeJS: t [BughouseOnline] bug_resign sent (try 1 of 3, room r)\n');
    expect(session).toEqual(['x I ReactNativeJS: t [BughouseOnline] bug_resign sent (try 1 of 3, room r)']);
    const lines = evidenceLines({ games: [], clocks: 'c', session, backendLog: [] });
    expect(lines[0]).toBe('the SERVER: no live Bughouse game holds this account');
    expect(lines[2]).toContain('bug_resign sent');
    expect(lines).toHaveLength(4);
  });

  it('asks a backend on this machine only', async () => {
    await expect(serverGames('https://example.com', 'x')).rejects.toThrow(/this machine only/);
  });
});

describe('endBughouseGame', () => {
  /** A server whose match ends when `endsOn` happens; the clock moves only when the code sleeps. */
  const world = (endsOn: 'already' | 'resign' | 'abandon' | 'never') => {
    let now = 0;
    let live = endsOn !== 'already';
    const calls: string[] = [];
    return {
      calls,
      verbs: {
        games: async () => (live ? [{ roomId: 'r' }] : []),
        resign: async () => {
          calls.push('resign');
          if (endsOn === 'resign') live = false;
          return endsOn === 'resign' ? '' : 'the dialog did not open';
        },
        abandon: async () => {
          calls.push('abandon');
          if (endsOn === 'abandon') live = false;
        },
        sleep: async (ms: number) => void (now += ms),
        now: () => now,
      },
      elapsed: () => now,
    };
  };

  it('does nothing when the server has no game of the account', async () => {
    const w = world('already');
    expect(await endBughouseGame(w.verbs)).toBe('');
    expect(w.calls).toEqual([]);
  });

  it('ends a live one through Resign; if that does not reach the server, both humans leave and the server voids it', async () => {
    const resigned = world('resign');
    expect(await endBughouseGame(resigned.verbs)).toBe('');
    expect(resigned.calls).toEqual(['resign']);
    const abandoned = world('abandon');
    expect(await endBughouseGame(abandoned.verbs)).toBe('');
    expect(abandoned.calls).toEqual(['resign', 'abandon']);
  });

  it('a match that nothing ends is a failure in words, after a bounded wait', async () => {
    const w = world('never');
    expect(await endBughouseGame(w.verbs)).toMatch(/still running on the server 90 s after both humans left/);
    expect(w.elapsed()).toBeLessThanOrEqual(112_000);
  });
});

it('the scenario calls it in its `finally`, after its own findings are recorded; a failed check stays failed', () => {
  const e2e = read('scripts/android/e2e.mjs');
  const scenario = e2e.slice(e2e.indexOf("await scenario(dev, 'online: Bughouse game'"), e2e.indexOf('await friendRoom(dev);'));
  expect(scenario).toMatch(/finally \{\s*await leaveNoBughouseGame\(dev, account, threw \|\| results\.slice\(firstOfGame\)\.some\(\(r\) => !r\.ok\)\);/);
  // the checks of the end of the game are still there
  expect(e2e).toContain("issues.push('no sign of a finished game 30 s after the dialog was confirmed");
  expect(e2e).toContain("issues.push('the result card was below the visible screen: it was only found by scrolling')");
  expect(read('scripts/android/backend.sh')).toMatch(/stop-buddy\)[\s\S]*?stop_one "\$state\/buddy3\.pid"/);
});
