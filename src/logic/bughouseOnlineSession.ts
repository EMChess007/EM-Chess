/**
 * Bughouse ONLINE (W4): one client session with one room, as a plain class around a socket - the twin of `fourPlayerOnlineSession.ts`. The rules are in the pure view
 * (`bughouseOnline.ts`); this decides WHEN to send what: one action in flight, a `bug_rejoin` after a gap or a reconnect, a rejoin that gets no answer, a refusal that becomes a sentence.
 * It is free of React and of the real socket (a `BugSocket` is what Socket.IO's client satisfies and the tests fake) and of sounds (injected `effects`).
 *
 * EVERY NETWORK WAIT HAS A HARD LIMIT (CHECKLIST 6b, the #27 pattern): moves, drops, resign and the rejoin go through `emitWithin` (`api/socketAck.ts`, 6 s). An answer that does not come is
 * "Can't reach the server" in words, ONE `[BughouseOnline]` line in the Diagnostic Log, and a way out: the action is retried by the person (the board is live again), the rejoin by `retry()`.
 *
 * THE SERVER DECIDES. Nothing here changes the board: the view is replaced only by a `bug_state`, a `bug_game_over` or a rejoin. A refused action leaves the position as it is and shows why.
 */
import type { Socket } from 'socket.io-client';
import { emitWithin, type AckResult } from '../api/socketAck';
import {
  actionAcked,
  actionFailed,
  adoptRejoin,
  applyBugState,
  applyGameOver,
  applySeatUpdate,
  beginAction,
  beginResync,
  endResync,
  isOver,
  refusalText,
  serverNowAt,
  viewFromMatchFound,
  viewFromSpectate,
  type BughouseOnlineAction,
  type BughouseOnlineView,
} from './bughouseOnline';
import { remainingAt } from './bughouse/clock';
import { appendTeamChat, quickNotice, type QuickNotice, type TeamChatEntry } from './bughouseOnlineUi';
import { SEAT_TAKEN_OVER_MESSAGE, isSeatTakeoverFor } from './seatTakeover';
import { classifyBugRejoinAck, type BugAck, type BugGameOverPayload, type BugMatchFoundPayload, type BugRejoinAck, type BugSeatUpdatePayload, type BugSpectateState, type BugStatePayload } from './bughouse/wire';

export type BughouseConnection = 'connected' | 'reconnecting' | 'unavailable';

/** A seated player (`match`, `resume`), or a SPECTATOR of a room (W4b): no seat, no token, nothing is ever sent but the request to join the stream. */
export type BughouseOnlineRole = { match: BugMatchFoundPayload; resume: boolean } | { spectate: { roomId: string } };

/** The part of a Socket.IO client the session uses (so a test can fake it). */
export interface BugSocket {
  connected: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, handler: (...args: any[]) => void): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  off(event: string, handler: (...args: any[]) => void): unknown;
  emit(event: string, ...args: unknown[]): unknown;
  timeout(ms: number): { emit(event: string, payload: object, cb: (err: unknown, ack?: unknown) => void): unknown };
  /** `engine` is the one connection under the socket: closing it makes socket.io report `disconnect` and open a new one by itself. */
  io: { on(event: string, handler: () => void): unknown; off(event: string, handler: () => void): unknown; engine?: { close(): unknown } };
}

/** Sound, the clock and the log, injected so the session needs no React Native module. */
export interface BughouseSessionEffects {
  now(): number;
  /** A move or a drop was heard (someone else's, or the player's own once the server confirmed it). */
  moveSound(): void;
  gameEnded(): void;
  log(message: string): void;
}

export interface BughouseSessionState {
  view: BughouseOnlineView | null;
  connection: BughouseConnection;
  /** Why there is no usable game, or why the room could not be read again ("Can't reach the server"); null when all is well. */
  problem: string | null;
  /** Bumped when the position may have changed under the board's half-made selection (a rejoin): the screen re-keys on it. */
  boardKey: number;
  /** The team chat (W4b): lines from my partner and the echo of mine. Nothing else ever arrives here (the server delivers a line to the sender and the sender's partner only). */
  chat: readonly TeamChatEntry[];
  /** The newest quick message my partner sent (the toast and the clock icon show it; `id` changes with every one). */
  quick: QuickNotice | null;
  /** `bug_seat_taken_over` (seatTakeover.ts, command #69): the same account rejoined this seat on another tab / device. No view, `problem` says why,
   * and this session never rejoins again; the screen leaves WITHOUT clearing the shared rejoin record. */
  seatTakenOver: boolean;
}

export const CANT_REACH = "Can't reach the server.";
const UNEXPECTED_REPLY = 'Unexpected reply from the server.';
/** How often a resignation is sent before the person is told to try again. */
const RESIGN_TRIES = 3;
export const RESIGN_WAITING = 'No connection right now: your resignation is sent as soon as it is back.';

export function initialSessionState(role: BughouseOnlineRole, now: number): BughouseSessionState {
  if ('spectate' in role) return { view: null, connection: 'reconnecting', problem: null, boardKey: 0, chat: [], quick: null, seatTakenOver: false };
  const view = viewFromMatchFound(role.match, now);
  return {
    view,
    connection: role.resume ? 'reconnecting' : 'connected',
    problem: view ? null : 'The game could not be read from the server.',
    boardKey: 0,
    chat: [],
    quick: null,
    seatTakenOver: false,
  };
}

/** What a quick message / chat line got back: null when it went through, else the sentence to show. */
export type SendOutcome = string | null;
const NOT_DELIVERED = 'Your partner is not connected right now: nothing was delivered.';

export class BughouseOnlineSession {
  private current: BughouseSessionState;
  private subscriber: ((state: BughouseSessionState) => void) | null = null;
  private disposed = false;
  private readonly roomId: string;
  private readonly handlers: { event: string; fn: (...args: never[]) => void }[] = [];
  private reconnectHandler: (() => void) | null = null;

  constructor(
    private readonly socket: BugSocket,
    private readonly role: BughouseOnlineRole,
    private readonly effects: BughouseSessionEffects
  ) {
    this.roomId = 'spectate' in role ? role.spectate.roomId : role.match.roomId;
    this.current = initialSessionState(role, effects.now());
  }

  get state(): BughouseSessionState {
    return this.current;
  }

  subscribe(listener: (state: BughouseSessionState) => void): () => void {
    this.subscriber = listener;
    return () => {
      if (this.subscriber === listener) this.subscriber = null;
    };
  }

  // --- Lifecycle -----------------------------------------------------------------------------------------------------------------

  start(): void {
    const listen = <T>(event: string, fn: (payload: T) => void) => {
      const guarded = (payload: T) => this.guard(event, () => fn(payload));
      this.handlers.push({ event, fn: guarded as unknown as (...args: never[]) => void });
      this.socket.on(event, guarded);
    };
    listen('bug_state', (payload: BugStatePayload) => this.onState(payload));
    listen('bug_seat_update', (payload: BugSeatUpdatePayload) => this.onSeatUpdate(payload));
    listen('bug_game_over', (payload: BugGameOverPayload) => this.onGameOver(payload));
    listen('bug_chat_from', (payload: unknown) => this.onChatFrom(payload));
    listen('bug_quick_from', (payload: unknown) => this.onQuickFrom(payload));
    listen('bug_seat_taken_over', (payload: unknown) => this.onSeatTakenOver(payload));
    listen('disconnect', () => this.onDisconnect());
    this.reconnectHandler = () => this.guard('reconnect', () => this.onReconnect());
    this.socket.io.on('reconnect', this.reconnectHandler);
    // A screen reopened for a game in progress: read the room now.
    if ('spectate' in this.role) this.spectate();
    else if (this.role.resume) this.startResync();
  }

  stop(): void {
    this.disposed = true;
    for (const { event, fn } of this.handlers) this.socket.off(event, fn as never);
    this.handlers.length = 0;
    if (this.reconnectHandler) this.socket.io.off('reconnect', this.reconnectHandler);
    this.reconnectHandler = null;
  }

  // --- State plumbing ------------------------------------------------------------------------------------------------------------

  /** Every request that waits for an answer goes through here: `emitWithin`, 6 s, then `{ unreachable: true }` (CHECKLIST 6b). */
  private within<T>(event: string, payload: unknown, done: (result: AckResult<T>) => void): void {
    emitWithin<T>(this.socket as unknown as Pick<Socket, 'timeout'>, event, payload, done);
  }

  private patch(change: Partial<BughouseSessionState>): void {
    if (this.disposed) return;
    this.current = { ...this.current, ...change };
    this.subscriber?.(this.current);
  }
  private setView(view: BughouseOnlineView | null): void {
    if (view !== this.current.view) this.patch({ view });
  }
  /** Runs a socket callback so that nothing it does can throw out of it. */
  private guard(what: string, fn: () => void, onFail?: () => void): void {
    try {
      fn();
    } catch (error) {
      try {
        this.effects.log(`[BughouseOnline] ${what} handler failed and was dropped: ${error instanceof Error ? error.message : String(error)}`);
      } catch {
        // nothing more can be done
      }
      try {
        onFail?.();
      } catch {
        // nothing more can be done
      }
    }
  }

  // --- Server events -------------------------------------------------------------------------------------------------------------

  /** Another connection of this account rejoined the seat (seatTakeover.ts): drop the game, say why, and stay out of it. A spectator has no seat to
   * lose; a finished game keeps its result on screen (nothing left to own); a payload about another room is dropped. */
  private onSeatTakenOver(payload: unknown): void {
    if ('spectate' in this.role || this.current.seatTakenOver || !isSeatTakeoverFor(payload, this.roomId)) return;
    const view = this.current.view;
    if (view && isOver(view)) return;
    this.effects.log(`[BughouseOnline] seat taken over by another connection of this account (room ${this.roomId})`);
    this.patch({ view: null, connection: 'unavailable', problem: SEAT_TAKEN_OVER_MESSAGE, seatTakenOver: true });
    this.endResignation(null);
  }

  private onState(payload: BugStatePayload): void {
    const view = this.current.view;
    if (!view) return;
    const result = applyBugState(view, payload, this.effects.now());
    this.setView(result.view);
    if (result.outcome === 'applied') {
      // The very sound of a commit: the player's own action is heard when the server confirms it, like everyone else's.
      if (Array.isArray(payload.events) && payload.events.some((e) => e.kind === 'move' || e.kind === 'drop')) this.effects.moveSound();
      if (result.view.match.result !== null) {
        this.effects.gameEnded();
        this.endResignation(null);
      }
    }
    if (result.resync) {
      this.effects.log(`[BughouseOnline] ${result.outcome} at seq ${String(payload?.seq)} (have ${view.match.seq}); asking the server for the room ${this.roomId}`);
      this.startResync();
    }
  }

  private onSeatUpdate(payload: BugSeatUpdatePayload): void {
    const view = this.current.view;
    if (view) this.setView(applySeatUpdate(view, payload, this.effects.now()));
  }

  private onGameOver(payload: BugGameOverPayload): void {
    const view = this.current.view;
    if (!view) return;
    const next = applyGameOver(view, payload, this.effects.now());
    if (next === view) return;
    this.patch({ view: next, connection: 'connected', problem: null });
    this.endResignation(null);
    if (view.match.result === null && view.gameOver === null) this.effects.gameEnded();
  }

  private eventId = 0;

  private onChatFrom(payload: unknown): void {
    const view = this.current.view;
    if (!view) return;
    const next = appendTeamChat(this.current.chat, payload, view.mySeat, ++this.eventId);
    if (next !== this.current.chat) this.patch({ chat: next });
  }

  private onQuickFrom(payload: unknown): void {
    const notice = quickNotice(payload, ++this.eventId);
    // Only my partner's message can arrive; one that names my own seat (an echo the server never sends) is ignored rather than shown as if my partner had said it.
    if (notice !== null && notice.seat !== this.current.view?.mySeat) this.patch({ quick: notice });
  }

  /** A quick message to my partner. `done` gets null when the server took it, else a sentence. One request, 6 s, like every other wait. */
  sendQuick(code: number, done: (outcome: SendOutcome) => void): void {
    const view = this.current.view;
    if (!view || view.spectator || isOver(view)) return done('The game is over.');
    this.within<BugAck<{ delivered: boolean }>>('bug_quick', { roomId: view.roomId, code }, (result) => this.finishSend('bug_quick', result, done));
  }

  /** A line for my partner's eyes only (the server computes the recipients from the seat map, not from anything sent here). */
  sendChat(text: string, done: (outcome: SendOutcome) => void): void {
    const view = this.current.view;
    const line = text.trim();
    if (!view || view.spectator || isOver(view)) return done('The game is over.');
    if (line === '') return done(null);
    this.within<BugAck<{ delivered: boolean }>>('bug_chat', { roomId: view.roomId, text: line }, (result) => this.finishSend('bug_chat', result, done));
  }

  private finishSend(event: string, result: AckResult<BugAck<{ delivered: boolean }>>, done: (outcome: SendOutcome) => void): void {
    this.guard(`${event} ack`, () => {
      if (result.unreachable) {
        this.effects.log(`[BughouseOnline] ${event} was not answered (room ${this.roomId})`);
        return done(`${CANT_REACH} Try again.`);
      }
      const reply = result.ack;
      if (!reply || typeof reply !== 'object' || !('ok' in reply)) return done(UNEXPECTED_REPLY);
      if (!reply.ok) return done(refusalText(reply.reason));
      done(reply.delivered === false ? NOT_DELIVERED : null);
    });
  }

  private onDisconnect(): void {
    if (this.current.seatTakenOver) return;
    const view = this.current.view;
    if (view && isOver(view)) return;
    this.effects.log(`[BughouseOnline] own connection dropped (room ${this.roomId})`);
    this.patch({ connection: 'reconnecting' });
    // whatever was in flight went with the connection: a resignation is sent again once the seat is back
    if (this.resignation !== null) {
      this.resignation.sent = 0;
      this.tellResignationWaits();
    }
  }

  private onReconnect(): void {
    if (this.current.seatTakenOver) return; // the seat is another connection's now: rejoining would steal it back
    const view = this.current.view;
    if (view && isOver(view)) {
      this.patch({ connection: 'connected' });
      return;
    }
    this.effects.log(`[BughouseOnline] own connection restored, rejoining (room ${this.roomId})`);
    this.startResync();
  }

  // --- Resync (rejoin) -----------------------------------------------------------------------------------------------------------

  /** The person's "Retry" after a rejoin that got no answer. */
  retry(): void {
    this.startResync();
  }

  private spectating = false;

  /**
   * SPECTATOR: join the room's stream and read the whole room (`bug_spectate_game`), at the start and again after a gap or a reconnect (the server drops a spectator whose socket
   * dropped). No seat, no token, no action: the room's `bug_state` / `bug_seat_update` / `bug_game_over` events are the same ones a player gets.
   */
  private spectate(): void {
    if (this.spectating || this.disposed) return;
    this.spectating = true;
    const gone = (error: string) => {
      const view = this.current.view;
      this.patch({ view: view ? endResync(view) : view, connection: 'unavailable', problem: error });
    };
    this.within<BugAck<{ state: BugSpectateState }>>('bug_spectate_game', { roomId: this.roomId }, (result) =>
      this.guard(
        'bug_spectate_game ack',
        () => {
          this.spectating = false;
          if (this.disposed) return;
          const latest = this.current.view;
          if (result.unreachable) {
            this.effects.log(`[BughouseOnline] bug_spectate_game was not answered (room ${this.roomId})`);
            this.patch({ view: latest ? endResync(latest) : latest, connection: this.socket.connected ? 'connected' : 'reconnecting', problem: CANT_REACH });
            return;
          }
          const ack = result.ack;
          if (!ack || typeof ack !== 'object' || !('ok' in ack)) return gone(UNEXPECTED_REPLY);
          if (!ack.ok) return gone(typeof ack.error === 'string' ? ack.error : UNEXPECTED_REPLY);
          if (latest && isOver(latest)) {
            this.patch({ view: endResync(latest), connection: 'connected', problem: null });
            return;
          }
          const fresh = viewFromSpectate(ack.state, this.effects.now());
          if (fresh === null) return gone('The game could not be read from the server.');
          // a live snapshot newer than the room we were just told about stays; otherwise the room replaces the view
          const view = latest && latest.match.seq > fresh.match.seq ? endResync(latest) : { ...fresh, lastMove: latest && latest.match.seq === fresh.match.seq ? latest.lastMove : fresh.lastMove, bank: latest && latest.match.seq === fresh.match.seq ? latest.bank : null };
          this.patch({ view, connection: 'connected', problem: null, boardKey: this.current.boardKey + 1 });
        },
        () => {
          this.spectating = false;
        },
      ),
    );
  }

  /** Leaves the room's stream (the server stops sending to this socket). Best effort: the socket is dropped right after by the screen. */
  stopSpectating(): void {
    if ('spectate' in this.role) this.socket.emit('bug_stop_spectating', {});
  }

  private startResync(): void {
    if (this.current.seatTakenOver) return; // never take the seat back from here (a Retry, a reconnect, a silent ack)
    if ('spectate' in this.role) {
      const current = this.current.view;
      if (current) {
        const begun = beginResync(current);
        if (!begun.send) return;
        this.setView(begun.view);
      }
      this.spectate();
      return;
    }
    const view = this.current.view;
    if (!view) return;
    const begun = beginResync(view);
    if (!begun.send) return;
    this.setView(begun.view);
    this.emitRejoin();
  }

  private emitRejoin(): void {
    const gone = (error: string) => {
      const view = this.current.view;
      this.patch({ view: view ? endResync(view) : view, connection: 'unavailable', problem: error });
      this.endResignation(null); // no game to resign, and `problem` says why
    };
    const noAnswer = () => {
      const view = this.current.view;
      this.effects.log(`[BughouseOnline] bug_rejoin was not answered (room ${this.roomId})`);
      this.patch({ view: view ? endResync(view) : view, connection: this.socket.connected ? 'connected' : 'reconnecting', problem: CANT_REACH });
      // a resignation waits for this answer: another unanswered try (off line it simply waits for the reconnect, which rejoins)
      if (this.socket.connected && this.resignation?.sent === 0) this.resignationFailed(true);
    };
    if ('spectate' in this.role) return; // a spectator reads the room with `bug_spectate_game` (below), never with a seat's token
    this.within<BugRejoinAck>('bug_rejoin', { roomId: this.roomId, playerToken: this.role.match.playerToken }, (result) =>
      this.guard('bug_rejoin ack', () => this.onRejoinAnswer(result, gone, noAnswer), noAnswer)
    );
  }

  private onRejoinAnswer(result: AckResult<BugRejoinAck>, gone: (error: string) => void, noAnswer: () => void): void {
    if (this.disposed) return;
    const view = this.current.view;
    if (!view) return;
    if (isOver(view)) {
      // a live bug_game_over landed while this request was in flight: the result is on screen and nothing here may touch it
      this.patch({ view: endResync(view), connection: 'connected', problem: null });
      this.endResignation(null);
      return;
    }
    if (result.unreachable) return noAnswer();
    if (typeof result.ack !== 'object' || result.ack === null) return gone(UNEXPECTED_REPLY);
    const outcome = classifyBugRejoinAck(result.ack);
    this.effects.log(`[BughouseOnline] bug_rejoin ${outcome.kind === 'unavailable' ? `failed: ${outcome.error}` : outcome.kind} (room ${this.roomId})`);
    if (outcome.kind === 'finished') {
      const ended = applyGameOver(view, outcome.gameOver, this.effects.now());
      if (ended === view) return gone(UNEXPECTED_REPLY);
      this.patch({ view: ended, connection: 'connected', problem: null });
      this.endResignation(null);
    } else if (outcome.kind === 'unavailable') {
      gone(typeof outcome.error === 'string' ? outcome.error : UNEXPECTED_REPLY);
    } else {
      const adopted = adoptRejoin(view, outcome.state, this.effects.now());
      if (adopted.outcome === 'invalid') return gone('The game could not be read from the server.');
      this.patch({ view: adopted.view, connection: 'connected', problem: null, boardKey: this.current.boardKey + 1 });
      this.effects.log(`[BughouseOnline] clocks after the rejoin: ${this.clockWords(adopted.view)} (room ${this.roomId})`);
      this.sendResignation();
    }
  }

  /** "seat 0: 3456 s running, seat 1: ..." as the screen draws them now: the evidence for "what did the clocks say after the reconnect". */
  private clockWords(view: BughouseOnlineView): string {
    const now = serverNowAt(view, this.effects.now());
    return view.match.clocks.map((clock, seat) => `seat ${seat}: ${Math.round(remainingAt(clock, now) / 1000)} s${clock.runningSince === null ? '' : ' running'}`).join(', ');
  }

  // --- The player's actions ------------------------------------------------------------------------------------------------------

  /** Sends a move or a drop. The board does NOT change here: the server's snapshot does. A refusal or silence ends the wait with a sentence. */
  sendAction(action: BughouseOnlineAction): void {
    const view = this.current.view;
    if (!view || view.spectator || this.current.connection !== 'connected') return;
    const begun = beginAction(view, action);
    this.setView(begun.view);
    if (begun.id === null || begun.payload === null) return;
    const id = begun.id;
    const event = action.kind === 'move' ? 'bug_move' : 'bug_drop';
    this.within<BugAck<{ seq: number }>>(event, begun.payload, (result) =>
      this.guard(`${event} ack`, () => {
        const latest = this.current.view;
        if (!latest) return;
        if (result.unreachable) {
          this.effects.log(`[BughouseOnline] ${event} was not answered (room ${this.roomId})`);
          this.setView(actionFailed(latest, id, `${CANT_REACH} Your ${action.kind} may not have gone through: check the board and try again.`));
          // Silence means we do not know whether the server applied it: read the room again.
          this.startResync();
          return;
        }
        const reply = result.ack;
        if (!reply || typeof reply !== 'object' || !('ok' in reply)) {
          this.setView(actionFailed(latest, id, UNEXPECTED_REPLY));
          return;
        }
        if (!reply.ok) {
          this.effects.log(`[BughouseOnline] ${event} refused (room ${this.roomId}): ${reply.reason}`);
          this.setView(actionFailed(latest, id, refusalText(reply.reason)));
          return;
        }
        this.setView(actionAcked(latest, id));
      })
    );
  }

  /**
   * RESIGN IS KEPT UNTIL THE SERVER HAS IT (command #90b). It used to be one emit: on a connection that had died without saying so it was lost (6 s, "Try again", the game and its clocks going
   * on), and pressed while the app was reconnecting it was sent by the new connection BEFORE that connection had its seat back ("You are not in this game any more", the game going on). The
   * person confirmed it once, so now it waits for a connection that holds the seat, an unanswered one is sent again after the rejoin (the dead connection is closed at once, not after
   * socket.io's ping timeout of up to 45 s), and after RESIGN_TRIES unanswered ones the person is told to try again.
   * `onMessage` gets a sentence to show, or null when the one shown is out of date.
   */
  resign(onMessage: (message: string | null) => void): void {
    const view = this.current.view;
    if (!view || view.spectator || isOver(view)) return;
    if (this.resignation !== null) {
      this.resignation.onMessage = onMessage; // already on its way: one resignation, not two
      if (this.resignation.told) onMessage(RESIGN_WAITING);
      return;
    }
    this.resignation = { onMessage, tries: 0, sent: 0, told: false };
    this.sendResignation();
  }

  private resignation: { onMessage: (message: string | null) => void; /** unanswered so far */ tries: number; /** the id of the emit that is waiting for its answer, 0 = none */ sent: number; told: boolean } | null = null;
  private resignId = 0;

  /** Sends the wanted resignation if this connection holds the seat and none is in flight; otherwise it waits (a rejoin that succeeds calls this again). */
  private sendResignation(): void {
    const wanted = this.resignation;
    const view = this.current.view;
    if (wanted === null) return;
    if (!view || isOver(view) || this.current.seatTakenOver) return this.endResignation(null);
    if (wanted.sent !== 0) return;
    if (this.current.connection !== 'connected' || view.resyncing || !this.socket.connected) {
      this.effects.log(`[BughouseOnline] bug_resign waits for the connection (${this.current.connection}${view.resyncing ? ', rejoining' : ''}, room ${this.roomId})`);
      if (!this.socket.connected) this.tellResignationWaits();
      return;
    }
    const id = ++this.resignId;
    wanted.sent = id;
    this.effects.log(`[BughouseOnline] bug_resign sent (try ${wanted.tries + 1} of ${RESIGN_TRIES}, room ${this.roomId})`);
    this.within<BugAck>('bug_resign', { roomId: view.roomId }, (result) =>
      this.guard('bug_resign ack', () => {
        // (an answer to an emit of a connection that has gone since: the resignation was sent again, or ended)
        if (this.disposed || this.resignation === null || this.resignation.sent !== id) return;
        this.resignation.sent = 0;
        if (result.unreachable) {
          this.effects.log(`[BughouseOnline] bug_resign was not answered (room ${this.roomId})`);
          return this.resignationFailed(true);
        }
        const reply = result.ack;
        if (!reply || typeof reply !== 'object' || !('ok' in reply)) return this.endResignation(UNEXPECTED_REPLY);
        if (reply.ok) {
          this.effects.log(`[BughouseOnline] bug_resign accepted (room ${this.roomId})`);
          return this.endResignation(null);
        }
        this.effects.log(`[BughouseOnline] bug_resign refused: ${reply.reason} (room ${this.roomId})`);
        // `noGame`: this connection does not hold the seat, or the game is gone. The room itself says which.
        if (reply.reason === 'noGame') return this.resignationFailed(false);
        this.endResignation(refusalText(reply.reason));
      })
    );
  }

  /** One more try that did not reach the match. `dead`: the connection did not answer at all. */
  private resignationFailed(dead: boolean): void {
    const wanted = this.resignation;
    if (wanted === null) return;
    wanted.tries++;
    if (wanted.tries >= RESIGN_TRIES) {
      this.effects.log(`[BughouseOnline] bug_resign given up after ${wanted.tries} tries (room ${this.roomId})`);
      return this.endResignation(dead ? `${CANT_REACH} Try again.` : refusalText('noGame'));
    }
    if (!dead) return this.startResync();
    this.tellResignationWaits();
    // The connection says it is up and answers nothing: close it, socket.io opens a new one (`disconnect`, then `reconnect` -> rejoin -> the resignation again).
    if (this.socket.connected && this.socket.io.engine) {
      this.effects.log(`[BughouseOnline] closing a connection that does not answer (room ${this.roomId})`);
      this.socket.io.engine.close();
    } else this.startResync();
  }

  private tellResignationWaits(): void {
    if (this.resignation === null || this.resignation.told) return;
    this.resignation.told = true;
    this.resignation.onMessage(RESIGN_WAITING);
  }

  /** The resignation is over: accepted or pointless (null: a "waiting" sentence on the screen goes), or failed (the sentence to show). */
  private endResignation(message: string | null): void {
    const wanted = this.resignation;
    this.resignation = null;
    if (wanted !== null && (message !== null || wanted.told)) wanted.onMessage(message);
  }

  // --- The local clock -----------------------------------------------------------------------------------------------------------

  /** The phone's wall clock and its steady clock came apart by `driftMs` (steadyClock.ts: a time correction, or the phone slept): only the server knows how much game time passed. */
  clockDrifted(driftMs: number): void {
    const view = this.current.view;
    if (!view || isOver(view)) return;
    this.effects.log(`[BughouseOnline] the phone's clock moved by ${Math.round(driftMs)} ms against its steady clock (time corrected, or asleep); asking the server for the clocks (room ${this.roomId})`);
    if (this.current.connection === 'connected') this.startResync(); // (otherwise the reconnect reads the room)
  }
}
