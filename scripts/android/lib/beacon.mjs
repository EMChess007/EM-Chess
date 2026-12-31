/**
 * The driver's end of the app's state beacon (command #30; the app's end is src/dev/e2eBeacon.ts). The development build POSTs `{ channel, run, n, state }` to http://10.0.2.2:<port>/state whenever
 * a board changes (the position, the side to move, the selected square, the board's rectangle in screen pixels) and whenever its gesture layer sees a touch (counts of grant / release / tap).
 * The driver keeps the LATEST state of each channel and waits for it by a condition. This is how the run reads a game screen whose accessibility tree is not fresh: the app says what it
 * shows, and the tree and the photograph only confirm it.
 */
import { createServer } from 'node:http';

export const BEACON_PORT = 8765;
/** The app reports "perf" every 500 ms: these are its last 10 seconds, the time one failing `uiautomator dump` takes. */
export const PERF_HISTORY = 21;

export class Beacon {
  constructor() {
    /** channel -> { state, seq, at } */
    this.channels = new Map();
    /** The app processes that have reported, oldest first (command #88b). */
    this.runs = [];
    /** channel -> { run, n }: the newest report of the channel so far. `forget` keeps it: a report older than one already seen is old whatever screen is open now. */
    this.newest = new Map();
    /** channel -> how many late reports were dropped. */
    this.dropped = new Map();
    /** The last PERF_HISTORY reports of the channel "perf", oldest first (command #97b): two of them give the rate at which a board renders (idleStateEvidence.mjs). */
    this.perfHistory = [];
    this.seq = 0;
    this.server = null;
  }

  start(port = BEACON_PORT) {
    return new Promise((resolve, reject) => {
      this.server = createServer((req, res) => {
        if (req.method !== 'POST' || req.url !== '/state') {
          res.writeHead(404).end();
          return;
        }
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
          if (body.length > 1 << 16) req.destroy();
        });
        req.on('end', () => {
          try {
            this.receive(JSON.parse(body));
            res.writeHead(204).end();
          } catch {
            res.writeHead(400).end();
          }
        });
      });
      this.server.once('error', reject);
      this.server.listen(port, '0.0.0.0', () => resolve(this));
    });
  }

  /** Takes one report `{ channel, run, n, state }` of the app (src/dev/e2eBeacon.ts): the newest state of its channel, unless a newer one arrived first. */
  receive({ channel, run, n, state }) {
    if (typeof channel !== 'string' || !state || typeof state !== 'object') return;
    if (this.late(channel, run, n) || this.overtaken(channel, state)) {
      this.dropped.set(channel, (this.dropped.get(channel) ?? 0) + 1);
      return;
    }
    this.channels.set(channel, { state: this.withKnownRect(channel, state), seq: ++this.seq, n: n ?? null, at: Date.now() });
    if (channel === 'perf') {
      this.perfHistory.push(state);
      if (this.perfHistory.length > PERF_HISTORY) this.perfHistory.shift();
    }
  }

  /**
   * Command #88b: is this report older than one the channel already had? Two POSTs of the app travel on two connections, and while this process is blocked (every adb call and backend.sh is
   * synchronous) they pile up and are read in one burst, in any order. PR 74, job 159448976479: the board's portrait report was kept after its landscape one; the app does not repeat an
   * unchanged state, so the run judged "360x640 dp" for 20 s on a landscape screen. `run` = the app's process (an older process never speaks after a newer one), `n` = its report counter.
   */
  late(channel, run, n) {
    if (typeof run !== 'string' || !Number.isInteger(n)) return false;
    if (!this.runs.includes(run)) this.runs.push(run);
    if (run !== this.runs[this.runs.length - 1]) return true;
    const newest = this.newest.get(channel);
    if (newest?.run === run && n <= newest.n) return true;
    this.newest.set(channel, { run, n });
    return false;
  }

  /** Where the channel's state comes from, for an evidence line: which report, how old, what it said, and how many late ones were dropped. */
  describe(channel) {
    const entry = this.channels.get(channel);
    const dropped = `${this.dropped.get(channel) ?? 0} late report(s) dropped`;
    if (!entry) return `${channel}: no report since it was last forgotten; ${dropped}`;
    const { win, fen } = entry.state;
    return `${channel} report #${entry.seq} (the app's #${entry.n ?? '?'}), ${Date.now() - entry.at} ms old, window ${win ? `${win.w}x${win.h} dp` : '?'}, fen "${fen ?? '-'}"; ${dropped}`;
  }

  /**
   * A state that arrives without the board's rectangle (the probe sends the state at once and the measured rectangle a moment later; two POSTs can also overtake each other) keeps the
   * rectangle the same mounted board reported last: the rectangle is geometry, and the probe re-measures it every 1.5 s, so a board that moved is corrected by its next report.
   */
  withKnownRect(channel, state) {
    const previous = this.channels.get(channel)?.state;
    if (state.rect || !previous?.rect || previous.mount !== state.mount) return state;
    return { ...state, rect: previous.rect };
  }

  /** A numbered report of one screen (`session` + `n`: the "online-game" channel, command #84c) that a newer one overtook on the way: it must not replace the newer state. */
  overtaken(channel, state) {
    const previous = this.channels.get(channel)?.state;
    if (!previous || typeof state.session !== 'number' || typeof previous.session !== 'number') return false;
    return state.session < previous.session || (state.session === previous.session && state.n < previous.n);
  }

  stop() {
    this.server?.close();
    this.server = null;
  }

  /** The latest state of a channel, or null. */
  get(channel) {
    return this.channels.get(channel)?.state ?? null;
  }

  /** How long ago the channel's latest state arrived (ms), or null when it never reported (command #83b: lib/landscapeBoard.mjs judges a rectangle by its age). */
  ageMs(channel) {
    const entry = this.channels.get(channel);
    return entry ? Date.now() - entry.at : null;
  }

  /** Forgets a channel (before a screen is opened, so the next state is that screen's own). */
  forget(channel) {
    this.channels.delete(channel);
  }

  forgetAll() {
    this.channels.clear();
  }

  /**
   * Waits until none of the channels has reported anything for `quietMs`. The probe re-measures a board every 1.5 s and reports only a CHANGED rectangle, so a board whose layout is still
   * settling (the first run that touched the second board of the phone frame tapped a rank low: the board had shrunk from 819 to 777 px after its rectangle was read) keeps reporting,
   * and a board that has been quiet for several seconds stands where its last rectangle says. Returns false when a channel never reported or the bound ran out.
   */
  async settled(channels, quietMs = 4000, timeoutMs = 30_000) {
    const t0 = Date.now();
    for (;;) {
      const ages = channels.map((c) => (this.channels.has(c) ? Date.now() - this.channels.get(c).at : -1));
      if (ages.every((a) => a >= quietMs)) return true;
      if (Date.now() - t0 > timeoutMs) return false;
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /** Waits until `test(state)` is truthy for the channel's latest state; returns that state. The bound only turns a hang into a failure (null). */
  async waitFor(channel, test = () => true, timeoutMs = 20_000) {
    const t0 = Date.now();
    for (;;) {
      const state = this.get(channel);
      if (state !== null && test(state)) return state;
      if (Date.now() - t0 > timeoutMs) return null;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}
