// Pure (no React Native import): the app side of the Capablanca bot WebView (command #80), unit-tested in capablancaBotClient.test.ts.
//
// The bridge component (CapablancaBotBridge.tsx) feeds every line the page posts into `onLine` and gives `post` the WebView's postMessage. The client:
//   - queues a request until the page says CAPABLANCA_BOT_READY_LINE, then sends it (JSON, capablancaBotProtocol.ts);
//   - matches a reply to its request by id (a late reply to an abandoned or timed-out request is dropped), and never trusts it beyond the protocol's shape
//     (the screen also checks the move against the legal moves);
//   - rejects a request that waits too long for the page to start (CAPABLANCA_BOT_READY_TIMEOUT_MS) or for its reply (maxMs + CAPABLANCA_BOT_REPLY_MARGIN_MS) and
//     reports it with `onTimeout`, which the bridge sends to its supervisor (bridgeSupervisor.ts): one remount, then "failed" for good;
//   - after BRIDGE_RESTARTED_LINE waits for the new page's ready line; after BRIDGE_FAILED_PREFIX rejects every request at once (the screen then runs the bot in
//     the app's own JS runner, unchanged).

import { BRIDGE_FAILED_PREFIX, BRIDGE_RESTARTED_LINE } from './bridgeSupervisor';
import { CAPABLANCA_BOT_PROTOCOL_VERSION, parseCapablancaBotReply, type CapablancaBotReply, type CapablancaBotRequest } from '../logic/capablancaBotProtocol';

/** The page's first line once the bundle is loaded (capablancaBotHtml.ts). */
export const CAPABLANCA_BOT_READY_LINE = 'CAPA_BOT_READY';
/** The page's line when the bundle failed to load or a request threw (no id: it fails every request already sent). */
export const CAPABLANCA_BOT_ERROR_PREFIX = 'CAPA_BOT_ERROR:';
/** How long a request waits for the page to start (a 56 KB script; well under a second on a phone). */
export const CAPABLANCA_BOT_READY_TIMEOUT_MS = 5000;
/** A sent request's reply may come this long after its maxMs (the message hops and a slow phone). */
export const CAPABLANCA_BOT_REPLY_MARGIN_MS = 2000;

export type CapablancaBotClientState = 'starting' | 'ready' | 'failed';

export interface CapablancaBotClientDeps {
  readonly post: (text: string) => void;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  /** A request timed out (the page is stuck or never started): the bridge remounts it once, then gives up (bridgeSupervisor). */
  readonly onTimeout: (reason: string) => void;
}

export type CapablancaBotJob = Omit<CapablancaBotRequest, 'v' | 'id'>;

export interface CapablancaBotClient {
  onLine(line: string): void;
  request(job: CapablancaBotJob): Promise<CapablancaBotReply>;
  state(): CapablancaBotClientState;
}

interface Pending {
  readonly request: CapablancaBotRequest;
  readonly resolve: (reply: CapablancaBotReply) => void;
  readonly reject: (error: Error) => void;
  timer: unknown;
  sent: boolean;
}

export function createCapablancaBotClient(deps: CapablancaBotClientDeps): CapablancaBotClient {
  let state: CapablancaBotClientState = 'starting';
  let failure = '';
  let nextId = 1;
  const pending = new Map<number, Pending>();

  const settle = (p: Pending) => {
    deps.clearTimer(p.timer);
    pending.delete(p.request.id);
  };
  const rejectWhere = (which: (p: Pending) => boolean, reason: string) => {
    for (const p of [...pending.values()]) {
      if (!which(p)) continue;
      settle(p);
      p.reject(new Error(reason));
    }
  };
  const timeout = (p: Pending, reason: string) => {
    if (!pending.has(p.request.id)) return;
    settle(p);
    p.reject(new Error(reason));
    deps.onTimeout(reason);
  };
  const send = (p: Pending) => {
    p.sent = true;
    deps.clearTimer(p.timer);
    p.timer = deps.setTimer(() => timeout(p, `no reply within ${p.request.maxMs + CAPABLANCA_BOT_REPLY_MARGIN_MS} ms`), p.request.maxMs + CAPABLANCA_BOT_REPLY_MARGIN_MS);
    deps.post(JSON.stringify(p.request));
  };

  return {
    onLine(line: string) {
      if (line === CAPABLANCA_BOT_READY_LINE) {
        if (state === 'failed') return;
        state = 'ready';
        for (const p of [...pending.values()]) if (!p.sent) send(p);
        return;
      }
      if (line === BRIDGE_RESTARTED_LINE) {
        if (state !== 'failed') state = 'starting';
        rejectWhere((p) => p.sent, 'the bot WebView was restarted');
        return;
      }
      if (line.startsWith(BRIDGE_FAILED_PREFIX)) {
        state = 'failed';
        failure = line.slice(BRIDGE_FAILED_PREFIX.length);
        rejectWhere(() => true, `the bot WebView is unavailable: ${failure}`);
        return;
      }
      if (line.startsWith(CAPABLANCA_BOT_ERROR_PREFIX)) {
        rejectWhere((p) => p.sent, `the bot WebView reported: ${line.slice(CAPABLANCA_BOT_ERROR_PREFIX.length).trim()}`);
        return;
      }
      const reply = parseCapablancaBotReply(line);
      if (reply === null) return;
      const p = pending.get(reply.id);
      if (p === undefined || !p.sent) return;
      settle(p);
      p.resolve(reply);
    },
    request(job: CapablancaBotJob): Promise<CapablancaBotReply> {
      if (state === 'failed') return Promise.reject(new Error(`the bot WebView is unavailable: ${failure}`));
      return new Promise<CapablancaBotReply>((resolve, reject) => {
        const request: CapablancaBotRequest = { v: CAPABLANCA_BOT_PROTOCOL_VERSION, id: nextId++, ...job };
        const p: Pending = { request, resolve, reject, timer: null, sent: false };
        pending.set(request.id, p);
        if (state === 'ready') send(p);
        else p.timer = deps.setTimer(() => timeout(p, `the bot WebView did not start within ${CAPABLANCA_BOT_READY_TIMEOUT_MS} ms`), CAPABLANCA_BOT_READY_TIMEOUT_MS);
      });
    },
    state: () => state,
  };
}
