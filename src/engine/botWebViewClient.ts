// Pure (no React Native import): the app side of a bot that searches in a hidden WebView. ONE implementation for every such bot (command #80 made it for Capablanca, command #90 shares it
// with the multi-seat bot); each bot gives its protocol: capablancaBotClient.ts, multiSeatBotClient.ts. Unit-tested through both.
//
// The bridge component (createBotBridge.tsx) feeds every line the page posts into `onLine` and gives `post` the WebView's postMessage. The client:
//   - queues a request until the page says its ready line, then sends it (JSON, the bot's protocol file);
//   - matches a reply to its request by id (a late reply to an abandoned or timed-out request is dropped), and never trusts it beyond the protocol's shape
//     (the screen also checks the move against the legal moves);
//   - rejects a request that waits too long for the page to start (BOT_READY_TIMEOUT_MS) or for its reply (its maxMs, plus the maxMs of every request the page still has to answer before it -
//     the page answers one at a time, and a search nobody waits for any more still occupies it -, plus BOT_REPLY_MARGIN_MS) and reports it with `onTimeout`, which the bridge sends to its
//     supervisor (bridgeSupervisor.ts): one remount, then "failed" for good;
//   - after BRIDGE_RESTARTED_LINE waits for the new page's ready line; after BRIDGE_FAILED_PREFIX rejects every request at once (the screen then runs the bot in the app's own JS runner).

import { BRIDGE_FAILED_PREFIX, BRIDGE_RESTARTED_LINE } from './bridgeSupervisor';

/** How long a request waits for the page to start (a script of well under 100 KB; well under a second on a phone). */
export const BOT_READY_TIMEOUT_MS = 5000;
/** A sent request's reply may come this long after its maxMs (the message hops and a slow phone). */
export const BOT_REPLY_MARGIN_MS = 2000;

/** What every bot request and reply have in common. */
export interface BotRequestBase {
  readonly v: number;
  readonly id: number;
  /** The safety cap on the search's time (ms). */
  readonly maxMs: number;
}
export interface BotReplyBase {
  readonly id: number;
}

export interface BotWire<Reply extends BotReplyBase> {
  readonly version: number;
  /** The page's first line once the bundle is loaded. */
  readonly readyLine: string;
  /** The page's line when the bundle failed to load or a request threw (no id: it fails every request already sent). */
  readonly errorPrefix: string;
  readonly parseReply: (line: string) => Reply | null;
}

export type BotWebViewState = 'starting' | 'ready' | 'failed';

export interface BotWebViewClientDeps {
  readonly post: (text: string) => void;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  /** A request timed out (the page is stuck or never started): the bridge remounts it once, then gives up (bridgeSupervisor). */
  readonly onTimeout: (reason: string) => void;
}

export interface BotWebViewClient<Job, Reply> {
  onLine(line: string): void;
  request(job: Job): Promise<Reply>;
  state(): BotWebViewState;
}

interface Pending<Request, Reply> {
  readonly request: Request;
  readonly resolve: (reply: Reply) => void;
  readonly reject: (error: Error) => void;
  timer: unknown;
  sent: boolean;
}

export function createBotWebViewClient<Request extends BotRequestBase, Reply extends BotReplyBase>(
  wire: BotWire<Reply>,
  deps: BotWebViewClientDeps,
): BotWebViewClient<Omit<Request, 'v' | 'id'>, Reply> {
  type Waiting = Pending<Request, Reply>;
  let state: BotWebViewState = 'starting';
  let failure = '';
  let nextId = 1;
  const pending = new Map<number, Waiting>();

  const settle = (p: Waiting) => {
    deps.clearTimer(p.timer);
    pending.delete(p.request.id);
  };
  const rejectWhere = (which: (p: Waiting) => boolean, reason: string) => {
    for (const p of [...pending.values()]) {
      if (!which(p)) continue;
      settle(p);
      p.reject(new Error(reason));
    }
  };
  const timeout = (p: Waiting, reason: string) => {
    if (!pending.has(p.request.id)) return;
    settle(p);
    p.reject(new Error(reason));
    deps.onTimeout(reason);
  };
  const send = (p: Waiting) => {
    let waitMs = p.request.maxMs + BOT_REPLY_MARGIN_MS;
    for (const other of pending.values()) if (other !== p && other.sent) waitMs += other.request.maxMs;
    p.sent = true;
    deps.clearTimer(p.timer);
    p.timer = deps.setTimer(() => timeout(p, `no reply within ${waitMs} ms`), waitMs);
    deps.post(JSON.stringify(p.request));
  };

  return {
    onLine(line) {
      if (line === wire.readyLine) {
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
      if (line.startsWith(wire.errorPrefix)) {
        rejectWhere((p) => p.sent, `the bot WebView reported: ${line.slice(wire.errorPrefix.length).trim()}`);
        return;
      }
      const reply = wire.parseReply(line);
      if (reply === null) return;
      const p = pending.get(reply.id);
      if (p === undefined || !p.sent) return;
      settle(p);
      p.resolve(reply);
    },
    request(job) {
      if (state === 'failed') return Promise.reject(new Error(`the bot WebView is unavailable: ${failure}`));
      return new Promise<Reply>((resolve, reject) => {
        const request = { v: wire.version, id: nextId++, ...job } as unknown as Request;
        const p: Waiting = { request, resolve, reject, timer: null, sent: false };
        pending.set(request.id, p);
        if (state === 'ready') send(p);
        else p.timer = deps.setTimer(() => timeout(p, `the bot WebView did not start within ${BOT_READY_TIMEOUT_MS} ms`), BOT_READY_TIMEOUT_MS);
      });
    },
    state: () => state,
  };
}
