import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Beacon } from '../../../scripts/android/lib/beacon.mjs';
import { comparePlies, fenAtPly, fenPly, lastPly, moveListLines } from '../../../scripts/android/lib/plyCompare.mjs';

/** Command #84c: the online Capablanca scenario compares its three clients by ply. The FENs are the ones of the red run (PR 70, job 157062091544). */
const START = 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1';
const A3 = 'rnabqkbcnr/pppppppppp/10/10/10/P9/1PPPPPPPPP/RNABQKBCNR b KQkq - 0 1';
const A3_NJ6 = 'rnabqkbc1r/pppppppppp/9n/10/10/P9/1PPPPPPPPP/RNABQKBCNR w KQkq - 1 2';
const move = (ply: number, san: string, fen: string, at = 1000 * ply) => ({ ply, san, fen, at });
const full = { startFen: START, moves: [move(1, 'a3', A3), move(2, 'Nj6', A3_NJ6)] };
const clients = (phone: object) => ({ phone, opponent: full, spectator: full }) as never;

describe('the clients of one game are compared at the same ply', () => {
  it('the ply of a FEN is read from its own counters', () => {
    expect([START, A3, A3_NJ6].map(fenPly)).toEqual([0, 1, 2]);
    expect(fenPly('rnabq2rk1/pppppppbpp/7pcn/10/PP8/2P7/3PPPPPPP/RNABQKBCNR w KQ - 1 6')).toBe(10);
    expect(fenPly('rnabq2rk1/pppppppbpp/7pcn/10/PPP7/10/3PPPPPPP/RNABQKBCNR b KQ - 0 6')).toBe(11);
    expect([fenPly(null), fenPly('8/8'), fenPly('8/8 x - - 0 1')]).toEqual([null, null, null]);
  });

  it('the red run`s false alarm: a client read one move earlier agrees at every ply it has', () => {
    expect(comparePlies(clients({ startFen: START, moves: [move(1, 'a3', A3)], fen: A3 }))).toEqual([]);
    expect(comparePlies(clients({ startFen: START, moves: [], fen: START }))).toEqual([]);
  });

  it('but a client that never reaches the game`s ply has LOST a move', () => {
    const behind = { startFen: START, moves: [move(1, 'a3', A3)], fen: A3 };
    expect(comparePlies(clients(behind), { atLeast: 2 })).toEqual(['phone: it is at ply 1, the game is at ply 2: a move is missing']);
    expect(comparePlies(clients({ ...full, fen: A3_NJ6 }), { atLeast: 2 })).toEqual([]);
  });

  it('a different start, or a different FEN at the same ply, is a failure (the first one is named)', () => {
    const otherStart = START.replace('KQkq', 'KQ');
    expect(comparePlies(clients({ startFen: otherStart, moves: [] }))[0]).toContain('did not receive the same start FEN: phone "rnabqkbcnr');
    const b3 = 'rnabqkbcnr/pppppppppp/10/10/10/1P8/P1PPPPPPPP/RNABQKBCNR b KQkq - 0 1';
    const found = comparePlies(clients({ startFen: START, moves: [move(1, 'b3', b3)] }));
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('at ply 1 the clients have different positions');
  });

  it('a move missing from the MIDDLE of a list, or a board that shows another position than its list, is a failure', () => {
    expect(comparePlies(clients({ startFen: START, moves: [move(1, 'Nj6', A3_NJ6)] }))[0]).toContain('phone: at ply 1 (Nj6) its FEN counts another ply');
    expect(comparePlies(clients({ ...full, fen: A3 }))).toEqual([`phone: the position shown "${A3}" is not the one after its last move (ply 2)`]);
  });

  it('a client that reported nothing is a failure, never a pass', () => {
    expect(comparePlies({ phone: null, opponent: full, spectator: { startFen: null, moves: [] } } as never)).toEqual(['phone: it never reported a start FEN', 'spectator: it never reported a start FEN']);
    expect([lastPly(null), lastPly({ startFen: START, moves: [] }), lastPly(full)]).toEqual([-1, 0, 2]);
    expect([fenAtPly(full, 0), fenAtPly(full, 2), fenAtPly(full, 3)]).toEqual([START, A3_NJ6, null]);
  });

  it('the evidence names every move with its ply and time, per client', () => {
    expect(moveListLines({ phone: full, opponent: null } as never)).toEqual([`phone: start "${START}"; 1.a3@00:00:01.000 2.Nj6@00:00:02.000; last "${A3_NJ6}"`, 'opponent: (nothing reported)']);
  });
});

describe('the wiring of the scenario', () => {
  const root = join(__dirname, '../../..');
  const read = (file: string) => readFileSync(join(root, file), 'utf8');

  it('a report that a newer one overtook does not replace it; a new screen (session) does; unnumbered channels are untouched', () => {
    const beacon = new Beacon();
    beacon.channels.set('online-game', { state: { session: 5, n: 3 }, seq: 1, at: 0 } as never);
    expect([
      beacon.overtaken('online-game', { session: 5, n: 2 }),
      beacon.overtaken('online-game', { session: 4, n: 9 }),
      beacon.overtaken('online-game', { session: 5, n: 4 }),
      beacon.overtaken('online-game', { session: 6, n: 1 }),
      beacon.overtaken('state-board-2p', { fen: START }),
    ]).toEqual([true, true, false, false, false]);
  });

  it('the opponent is paused before the castling, released only after the comparison, and no live positions are compared', () => {
    const source = read('scripts/android/e2e.mjs');
    const body = source.slice(source.indexOf('async function capablancaOnline(dev)'), source.indexOf("const crcName = 'online: Capablanca Random"));
    const order = ["tellOpponent('pause')", 's.waiting', "'after the castling', castledPly", 'dev.stop()', "'after the rejoin', castledPly", "tellOpponent('go')", "'the first move after the rejoin', castledPly + 1"].map((t) => body.indexOf(t));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(source).not.toMatch(/spectatorFen|playerFen/);
    expect(read('scripts/android/backend.sh')).toContain('node ../scripts/android/capablanca-opponent.mjs "$code" --state="$state/capablanca-opponent.json" --control="$state/capablanca-opponent.control"');
  });

  it('the scripted opponent refuses a bad call and any server that is not local, without printing the URL', () => {
    const run = (args: string[], url = '') => spawnSync(process.execPath, [join(root, 'scripts/android/capablanca-opponent.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, BACKEND_URL: url } });
    const ok = ['K7M2PQ', '--state=/tmp/x.json', '--control=/tmp/x.control'];
    for (const args of [ok.slice(1), ok.slice(0, 2), [ok[0], ok[2]], ['K7M2P0', ...ok.slice(1)], [...ok, '--delay=60001'], [...ok, '--hold=900001']]) expect(run(args).status, args.join(' ')).toBe(2);
    const deployed = run(ok, 'https://example.invalid');
    expect(deployed.status).toBe(2);
    expect(deployed.stderr).toContain('must be a local backend');
    expect(deployed.stderr + deployed.stdout).not.toContain('example.invalid');
  }, 60_000);
});
