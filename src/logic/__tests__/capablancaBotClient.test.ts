import { describe, expect, it } from 'vitest';
import { BRIDGE_FAILED_PREFIX, BRIDGE_RESTARTED_LINE, createBridgeSupervisor } from '../../engine/bridgeSupervisor';
import { CAPABLANCA_BOT_ERROR_PREFIX, CAPABLANCA_BOT_READY_LINE, createCapablancaBotClient } from '../../engine/capablancaBotClient';
import type { CapablancaBotReply, CapablancaBotRequest } from '../capablancaBotProtocol';

/**
 * Command #80: the app side of the Capablanca bot WebView, with injected timers (a manual list; nothing waits). Queued until ready, matched by id, rejected on a
 * timeout (and reported, so the supervisor remounts the WebView once), on a restart, on a failure for good, and on the page's error line.
 */

const JOB = { fens: ['rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1'], elo: 2400, seed: 1, nodeBudget: 45000, maxMs: 2500 };

function harness() {
  const posted: CapablancaBotRequest[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  const timeouts: string[] = [];
  let nextTimer = 1;
  const client = createCapablancaBotClient({
    post: (text) => posted.push(JSON.parse(text)),
    setTimer: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id) => timers.delete(id as number),
    onTimeout: (reason) => timeouts.push(reason),
  });
  const fire = () => {
    const all = [...timers.entries()];
    timers.clear();
    for (const [, t] of all) t.fn();
  };
  const reply = (id: number, extra: Partial<CapablancaBotReply> = {}) =>
    JSON.stringify({ v: 1, id, move: { from: 'e2', to: 'e4', uci: 'e2e4', kind: 'normal' }, depth: 4, nodes: 45000, ms: 300, budgetReached: true, ...extra });
  const outcome = <T,>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: Error) => ({ ok: false as const, e: e.message }));
  return { client, posted, timers, timeouts, fire, reply, outcome };
}

describe('Capablanca bot WebView client (command #80)', () => {
  it('queues a request until the page is ready, then sends it; the reply with its id resolves it', async () => {
    const h = harness();
    expect(h.client.state()).toBe('starting');
    const p = h.outcome(h.client.request(JOB));
    expect(h.posted).toHaveLength(0);
    expect([...h.timers.values()].map((t) => t.ms)).toEqual([5000]); // CAPABLANCA_BOT_READY_TIMEOUT_MS
    h.client.onLine(CAPABLANCA_BOT_READY_LINE);
    expect(h.client.state()).toBe('ready');
    expect(h.posted).toEqual([{ v: 1, id: 1, ...JOB }]);
    expect([...h.timers.values()].map((t) => t.ms)).toEqual([4500]); // maxMs + CAPABLANCA_BOT_REPLY_MARGIN_MS (2000)
    h.client.onLine(h.reply(1));
    expect(await p).toEqual({ ok: true, v: JSON.parse(h.reply(1)) });
    expect(h.timers.size).toBe(0);
  });

  it('drops a reply to an unknown id, a malformed reply and a reply of another protocol version', async () => {
    const h = harness();
    h.client.onLine(CAPABLANCA_BOT_READY_LINE);
    let settled = false;
    void h.client.request(JOB).then(() => (settled = true));
    for (const line of [h.reply(77), '{"nonsense":true}', 'not json', h.reply(1, { v: 2 } as never), h.reply(1, { nodes: 1.5 })]) h.client.onLine(line);
    await Promise.resolve();
    expect(settled).toBe(false);
  });

  it('no reply in time: rejected and reported (the supervisor remounts once, then gives up for good)', async () => {
    const h = harness();
    const lines: string[] = [];
    const supervisor = createBridgeSupervisor({ remount: () => {}, emit: (line) => (lines.push(line), h.client.onLine(line)), log: () => {} });
    h.client.onLine(CAPABLANCA_BOT_READY_LINE);
    const first = h.outcome(h.client.request(JOB));
    h.fire();
    expect(await first).toEqual({ ok: false, e: 'no reply within 4500 ms' });
    expect(h.timeouts).toEqual(['no reply within 4500 ms']);
    supervisor.fail(h.timeouts[0]);
    expect(lines).toEqual([BRIDGE_RESTARTED_LINE]);
    expect(h.client.state()).toBe('starting');
    const second = h.outcome(h.client.request(JOB));
    h.fire(); // the new page never says ready either
    expect(await second).toEqual({ ok: false, e: 'the bot WebView did not start within 5000 ms' });
    supervisor.fail(h.timeouts[1]);
    expect(h.client.state()).toBe('failed');
    expect(await h.outcome(h.client.request(JOB))).toEqual({ ok: false, e: 'the bot WebView is unavailable: the bot WebView did not start within 5000 ms' });
  });

  it('a restart rejects the requests already sent; a failure rejects every request; the error line rejects what was sent', async () => {
    const h = harness();
    h.client.onLine(CAPABLANCA_BOT_READY_LINE);
    const sent = h.outcome(h.client.request(JOB));
    h.client.onLine(BRIDGE_RESTARTED_LINE);
    expect(await sent).toEqual({ ok: false, e: 'the bot WebView was restarted' });
    const queued = h.outcome(h.client.request(JOB));
    h.client.onLine(CAPABLANCA_BOT_READY_LINE);
    h.client.onLine(`${CAPABLANCA_BOT_ERROR_PREFIX} boom`);
    expect(await queued).toEqual({ ok: false, e: 'the bot WebView reported: boom' });
    const last = h.outcome(h.client.request(JOB));
    h.client.onLine(`${BRIDGE_FAILED_PREFIX}gone`);
    expect(await last).toEqual({ ok: false, e: 'the bot WebView is unavailable: gone' });
    h.client.onLine(CAPABLANCA_BOT_READY_LINE); // a ready line after giving up changes nothing
    expect(h.client.state()).toBe('failed');
    expect(h.timers.size).toBe(0);
  });
});
