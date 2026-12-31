/**
 * 3, 5 and 6 Player Chess ONLINE - one client session with one room, as a plain class around a socket (commands #93, #97; MULTISEAT_SPEC.md sections 17, 20): the twin of fourPlayerOnlineSession.ts. The rules are in
 * the pure view (multiSeatOnline.ts); this decides WHEN to send what. Free of React, of the real socket (a `MultiSocket` is what Socket.IO's client satisfies) and of the sounds (`effects`).
 *
 * EVERY WAIT HAS A LIMIT (`emitWithin`, 6 s): a move that is not answered is taken back and the room is read again; a resignation is kept until the server has it, as in Bughouse (command #90b):
 * it waits for a connection that holds the seat, and it is sent again after an answer that did not come. The server answers a second one `ok` and does nothing, so that is safe.
 *
 * Nothing a handler does may throw out of it: a malformed event is logged and dropped.
 */
import type { Socket } from 'socket.io-client';
import { emitWithin, type AckResult } from '../api/socketAck';
import { appendChat, type FourChatEntry } from './fourPlayerOnlineUi';
import { normalizeFourChatText } from './fourPlayerWire';
import type { Move, MultiSeatState } from './multiSeat';
import { moveLabel, type LogEntry } from './multiSeatGame';
import {
  adoptSnapshot,
  applyGameOver,
  applyMultiState,
  applySeatUpdate,
  beginMove,
  beginResync,
  failResync,
  isLiveSeat,
  moveRejected,
  viewFromMatch,
  viewFromRoom,
  wireMove,
  type MultiOnlineView,
} from './multiSeatOnline';
import type {
  MultiAck,
  MultiChatMessagePayload,
  MultiGameOverPayload,
  MultiMatchFoundPayload,
  MultiRejoinAck,
  MultiRoomIdPayload,
  MultiRoomState,
  MultiSeatUpdatePayload,
  MultiStatePayload,
} from './multiSeatWire';
import { classifyMultiRejoinAck } from './onlineRejoin';
import { SEAT_TAKEN_OVER_MESSAGE, isSeatTakeoverFor } from './seatTakeover';

export type MultiOnlineRole =
  /** `resume` = the screen was reopened for a game in progress: rejoin at once. */
  { kind: 'player'; match: MultiMatchFoundPayload; resume: boolean } | { kind: 'spectator'; roomId: string };

export type MultiConnection = 'connected' | 'reconnecting' | 'unavailable';

/** The part of a Socket.IO client the session uses (so a test can fake it). */
export interface MultiSocket {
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

export interface MultiSessionEffects {
  now(): number;
  moveSound(move: { san: string; captured?: 'p' }): void;
  gameEnded(): void;
  log(message: string): void;
}

export interface MultiSessionState {
  view: MultiOnlineView | null;
  connection: MultiConnection;
  /** Why there is no usable game. */
  problem: string | null;
  chat: FourChatEntry[];
  chatUnread: number;
  /** Bumped when the position may have changed under the board's selection (a move taken back, a rejoin): the screen re-keys the board with it. */
  boardKey: number;
  /** The account opened this game on another device (seatTakeover.ts): this session never rejoins again, and the screen leaves without clearing the shared rejoin record. */
  seatTakenOver: boolean;
}

const UNEXPECTED_REPLY = 'Unexpected reply from the server.';
const UNREADABLE = 'The game could not be read from the server.';
export const CANT_REACH = "Can't reach the server.";
export const MOVE_UNCONFIRMED = 'The move was not confirmed by the server.';
export const RESIGN_WAITING = 'No connection right now: your resignation is sent as soon as it is back.';
/** How often a resignation is sent before the person is told to try again. */
const RESIGN_TRIES = 3;

export function initialSessionState(role: MultiOnlineRole, now: number): MultiSessionState {
  const view = role.kind === 'player' ? viewFromMatch(role.match, now) : null;
  return {
    view,
    connection: role.kind === 'player' && role.resume ? 'reconnecting' : 'connected',
    problem: role.kind === 'player' && !view ? UNREADABLE : null,
    chat: [],
    chatUnread: 0,
    boardKey: 0,
    seatTakenOver: false,
  };
}

const soundOf = (entry: LogEntry | undefined): { san: string; captured?: 'p' } | null =>
  entry?.kind === 'move' ? { san: entry.text, ...(entry.captured || entry.text.includes('x') ? { captured: 'p' as const } : {}) } : null;

/** The server's sentence, or that its answer was not one of ours. */
const refusalOf = (ack: MultiAck | undefined): string => (ack && !ack.ok && typeof ack.error === 'string' ? ack.error : UNEXPECTED_REPLY);

interface Resignation {
  /** Gets a sentence to show, or null when the one shown is out of date. */
  onMessage: (message: string | null) => void;
  /** Unanswered so far. */
  tries: number;
  /** The id of the emit that waits for its answer; 0 = none. */
  sent: number;
  told: boolean;
}

export class MultiSeatOnlineSession {
  private current: MultiSessionState;
  private subscriber: ((state: MultiSessionState) => void) | null = null;
  private disposed = false;
  /** False until a resumed game has really been read from the server: what is on screen till then is the start of the game. */
  private synced: boolean;
  private readonly roomId: string;
  private readonly handlers: { event: string; fn: (...args: never[]) => void }[] = [];
  private resignation: Resignation | null = null;
  private resignId = 0;

  constructor(
    private readonly socket: MultiSocket,
    private readonly role: MultiOnlineRole,
    private readonly effects: MultiSessionEffects
  ) {
    this.roomId = role.kind === 'player' ? role.match.roomId : role.roomId;
    this.synced = role.kind === 'player' && !role.resume;
    this.current = initialSessionState(role, effects.now());
  }

  get state(): MultiSessionState {
    return this.current;
  }

  subscribe(listener: (state: MultiSessionState) => void): () => void {
    this.subscriber = listener;
    return () => {
      if (this.subscriber === listener) this.subscriber = null;
    };
  }

  // --- Lifecycle ------------------------------------------------------------------------------------------------------------------------------------------

  start(): void {
    const listen = <T>(event: string, fn: (payload: T) => void) => {
      const guarded = (payload: T) => this.guard(event, () => fn(payload));
      this.handlers.push({ event, fn: guarded as unknown as (...args: never[]) => void });
      this.socket.on(event, guarded);
    };
    listen('multi_state', (payload: MultiStatePayload) => this.onState(payload));
    listen('multi_seat_update', (payload: MultiSeatUpdatePayload) => this.onSeatUpdate(payload));
    listen('multi_game_over', (payload: MultiGameOverPayload) => this.onGameOver(payload));
    listen('multi_chat_message', (payload: MultiChatMessagePayload) => this.onChat(payload));
    listen('multi_seat_taken_over', (payload: MultiRoomIdPayload) => this.onSeatTakenOver(payload));
    listen('disconnect', () => this.onDisconnect());
    this.socket.io.on('reconnect', this.reconnectHandler);
    if (!this.synced) this.startResync();
    else this.readMissedStart();
  }

  stop(): void {
    this.disposed = true;
    for (const { event, fn } of this.handlers) this.socket.off(event, fn as never);
    this.handlers.length = 0;
    this.socket.io.off('reconnect', this.reconnectHandler);
    if (this.role.kind === 'spectator') this.socket.emit('multi_stop_spectating', {});
  }

  private readonly reconnectHandler = (): void => this.guard('reconnect', () => this.onReconnect());

  private patch(change: Partial<MultiSessionState>): void {
    if (this.disposed) return;
    this.current = { ...this.current, ...change };
    this.subscriber?.(this.current);
  }
  private setView(view: MultiOnlineView | null): void {
    if (view !== this.current.view) this.patch({ view });
  }
  private guard(what: string, fn: () => void, onFail?: () => void): void {
    try {
      fn();
    } catch (error) {
      this.log(`${what} handler failed and was dropped: ${error instanceof Error ? error.message : String(error)}`);
      onFail?.();
    }
  }
  private log(line: string): void {
    this.effects.log(`[MultiSeatOnline] ${line} (room ${this.roomId})`);
  }
  /** Asks, and runs `done` with the answer or `unreachable`; nothing once the screen is gone. */
  private within<T>(event: string, payload: object, done: (result: AckResult<T>) => void, onFail?: () => void): void {
    emitWithin<T>(this.socket as unknown as Pick<Socket, 'timeout'>, event, payload, (result) => {
      if (!this.disposed) this.guard(`${event} ack`, () => done(result), onFail);
    });
  }

  // --- Server events --------------------------------------------------------------------------------------------------------------------------------------

  private onState(payload: MultiStatePayload): void {
    const view = this.current.view;
    if (!view || !payload || typeof payload !== 'object') return;
    const result = applyMultiState(view, payload, this.effects.now());
    this.setView(result.view);
    if (result.outcome === 'applied' && payload.move && payload.move.seat !== view.mySeat) {
      const sound = soundOf(result.view.log[view.log.length]); // the player's own move was heard when it was made
      if (sound) this.effects.moveSound(sound);
    }
    if (result.resync) {
      this.log(`${result.outcome} at seq ${payload.seq} (have ${view.seq}); asking for the room`);
      this.emitResync();
    }
  }

  private onSeatUpdate(payload: MultiSeatUpdatePayload): void {
    const view = this.current.view;
    if (view && payload && typeof payload === 'object') this.setView(applySeatUpdate(view, payload, this.effects.now()));
  }

  private onGameOver(payload: MultiGameOverPayload): void {
    const view = this.current.view;
    if (!view) return;
    const next = applyGameOver(view, payload, this.effects.now());
    if (next === view) return;
    this.patch({ view: next, connection: 'connected', problem: null });
    this.effects.gameEnded();
    this.endResignation(null);
  }

  private onChat(payload: MultiChatMessagePayload): void {
    if (!payload || typeof payload !== 'object' || typeof payload.text !== 'string' || typeof payload.name !== 'string') return;
    const seats = this.current.view?.state.seats ?? 0;
    const fromSeat = Number.isInteger(payload.fromSeat) && payload.fromSeat >= 0 && payload.fromSeat < seats ? payload.fromSeat : null;
    this.patch({ chat: appendChat(this.current.chat, { fromSeat, name: payload.name, text: payload.text, mine: false }), chatUnread: this.current.chatUnread + 1 });
  }

  private onSeatTakenOver(payload: MultiRoomIdPayload): void {
    if (this.role.kind !== 'player' || this.current.seatTakenOver || this.current.view?.gameOver || !isSeatTakeoverFor(payload, this.roomId)) return;
    this.log('seat taken over by another connection of this account');
    this.patch({ view: null, connection: 'unavailable', problem: SEAT_TAKEN_OVER_MESSAGE, seatTakenOver: true });
    this.endResignation(null);
  }

  private onDisconnect(): void {
    if (this.current.seatTakenOver || this.current.view?.gameOver) return;
    this.log('own connection dropped');
    // a question that was out went with the connection: the reconnect asks again
    this.endResync({ connection: 'reconnecting' });
    if (this.resignation) {
      this.resignation.sent = 0; // it went with the connection: sent again once the seat is back
      this.tellResignationWaits();
    }
  }

  private onReconnect(): void {
    if (this.current.seatTakenOver) return; // rejoining would steal the seat back
    if (this.current.view?.gameOver) return this.patch({ connection: 'connected' });
    this.log('own connection restored, rejoining');
    this.startResync();
  }

  // --- The whole room again (rejoin / spectate) -----------------------------------------------------------------------------------------------------------

  /**
   * A fresh game (command #97d). Whatever the server sent between `multi_match_found`, which the room or queue screen hears, and this moment had no listener. A first move lost there shows as a gap only
   * when another message comes, and none does when it is this player's turn: the game stood still for good. So the room is read once, WITHOUT holding the player up; an answer with nothing newer changes
   * nothing, and one that finds a gap already seen leaves it to that question's own answer.
   */
  private readMissedStart(): void {
    if (this.role.kind !== 'player' || !this.current.view) return;
    this.within<MultiRejoinAck>('multi_rejoin', { roomId: this.roomId, playerToken: this.role.match.playerToken }, (result) => {
      const view = this.current.view;
      if (!view || view.resyncing) return;
      if (result.unreachable) {
        if (this.socket.connected) this.startResync(); // (without a connection the reconnect asks)
        return;
      }
      const outcome = classifyMultiRejoinAck(result.ack);
      if (outcome.kind === 'state' && outcome.state.seq <= view.seq) return;
      this.onRejoinAnswer(result);
    });
  }

  private startResync(): void {
    const view = this.current.view;
    if (view) {
      const begun = beginResync(view);
      if (!begun.send) return;
      this.setView(begun.view);
    } else if (this.role.kind === 'player') return; // unreadable from the start: `problem` says so
    this.emitResync();
  }

  private endResync(change: Partial<MultiSessionState>): void {
    const view = this.current.view;
    this.patch({ view: view && failResync(view), ...change });
  }
  private gone(problem: string): void {
    this.endResync({ connection: 'unavailable', problem });
    this.endResignation(null); // no game to resign, and `problem` says why
  }
  private noAnswer(): void {
    const { connected } = this.socket;
    this.log('the room was asked for and not answered');
    if (!this.synced) {
      // What is on screen is the start of the game (or nothing): never live. With a connection ask again; without one the reconnect asks.
      this.endResync({ connection: 'reconnecting', problem: CANT_REACH });
      if (connected) this.startResync();
      return;
    }
    this.endResync({ connection: connected ? 'connected' : 'reconnecting' });
    if (connected && this.resignation?.sent === 0) this.resignationFailed(true);
  }

  /** The caller has marked the resync. One at a time. */
  private emitResync(): void {
    const failed = () => this.noAnswer();
    if (this.role.kind === 'player') {
      this.within<MultiRejoinAck>('multi_rejoin', { roomId: this.roomId, playerToken: this.role.match.playerToken }, (result) => this.onRejoinAnswer(result), failed);
      return;
    }
    this.within<MultiAck<{ state: MultiRoomState }>>(
      'multi_spectate_game',
      { roomId: this.roomId },
      (result) => {
        if (this.settledMeanwhile()) return;
        if (result.unreachable) return this.noAnswer();
        if (!result.ack || typeof result.ack !== 'object') return this.gone(UNEXPECTED_REPLY);
        if (!result.ack.ok) return this.gone(typeof result.ack.error === 'string' ? result.ack.error : UNEXPECTED_REPLY);
        this.adopt(result.ack.state);
      },
      failed
    );
  }

  /** The result, or the takeover, landed while the question was out: nothing the answer says may disturb it. */
  private settledMeanwhile(): boolean {
    if (this.current.seatTakenOver) return true;
    if (!this.current.view?.gameOver) return false;
    this.patch({ connection: 'connected' });
    return true;
  }

  private onRejoinAnswer(result: AckResult<MultiRejoinAck>): void {
    const view = this.current.view;
    if (!view || this.settledMeanwhile()) return;
    if (result.unreachable) return this.noAnswer();
    const outcome = classifyMultiRejoinAck(result.ack);
    this.log(`multi_rejoin ${outcome.kind === 'unavailable' ? `failed: ${outcome.error}` : outcome.kind}`);
    if (outcome.kind === 'unavailable') return this.gone(outcome.error);
    if (outcome.kind === 'state') return this.adopt(outcome.state);
    const ended = applyGameOver(view, outcome.gameOver, this.effects.now());
    if (ended === view) return this.gone(UNEXPECTED_REPLY);
    this.synced = true;
    this.patch({ view: ended, connection: 'connected', problem: null });
    this.endResignation(null);
  }

  private adopt(room: MultiRoomState): void {
    const view = this.current.view;
    const now = this.effects.now();
    const next = view ? adoptSnapshot(view, room, now) : { view: viewFromRoom(room, null, now), outcome: 'adopted' as const };
    if (!next.view || next.outcome === 'invalid') return this.gone(UNREADABLE);
    this.synced = true;
    this.patch({ view: next.view, connection: 'connected', problem: null, boardKey: this.current.boardKey + 1 });
    this.sendResignation();
  }

  // --- The player's actions -------------------------------------------------------------------------------------------------------------------------------

  /** Shown at once, sent, and taken back with a sentence when the server refuses; silence takes it back and reads the room again. */
  sendMove(move: Move): void {
    const view = this.current.view;
    if (!view || this.current.connection !== 'connected') return;
    const { view: shown, id } = beginMove(view, move);
    if (id === null) return;
    this.setView(shown);
    this.effects.moveSound({ san: labelOf(view.state, move), ...(move.captured ? { captured: 'p' as const } : {}) });
    this.within<MultiAck<{ seq: number }>>('multi_make_move', wireMove(view, move), (result) => {
      const latest = this.current.view;
      if (!latest || (!result.unreachable && result.ack?.ok)) return; // accepted: the snapshot it caused is what settles it
      const error = result.unreachable ? MOVE_UNCONFIRMED : refusalOf(result.ack);
      this.log(`multi_make_move ${result.unreachable ? 'was not answered' : `refused: ${error}`}`);
      const rejected = moveRejected(latest, id, error);
      this.patch({ view: rejected.view, boardKey: this.current.boardKey + (rejected.rolledBack ? 1 : 0) });
      if (result.unreachable) this.startResync(); // nobody knows whether it was played
    });
  }

  /** Kept until the server has it (see the header). */
  resign(onMessage: (message: string | null) => void): void {
    const view = this.current.view;
    if (!view || !isLiveSeat(view)) return;
    if (this.resignation) {
      this.resignation.onMessage = onMessage; // already on its way: one resignation, not two
      if (this.resignation.told) onMessage(RESIGN_WAITING);
      return;
    }
    this.resignation = { onMessage, tries: 0, sent: 0, told: false };
    this.sendResignation();
  }

  /** Sends the wanted resignation if this connection holds the seat and none is in flight; otherwise it waits (a rejoin that succeeds calls this again). */
  private sendResignation(): void {
    const wanted = this.resignation;
    const view = this.current.view;
    if (!wanted) return;
    if (!view || !isLiveSeat(view)) return this.endResignation(null);
    if (wanted.sent !== 0) return;
    if (this.current.connection !== 'connected' || view.resyncing || !this.socket.connected) {
      this.log('multi_resign waits for the connection');
      if (!this.socket.connected) this.tellResignationWaits();
      return;
    }
    const id = ++this.resignId;
    wanted.sent = id;
    this.log(`multi_resign sent (try ${wanted.tries + 1} of ${RESIGN_TRIES})`);
    this.within<MultiAck>('multi_resign', { roomId: this.roomId }, (result) => {
      if (this.resignation?.sent !== id) return; // an answer on a connection that has gone since
      this.resignation.sent = 0;
      if (!result.unreachable && result.ack?.ok) {
        this.log('multi_resign accepted');
        return this.endResignation(null);
      }
      this.log(`multi_resign ${result.unreachable ? 'was not answered' : `refused: ${refusalOf(result.ack)}`}`);
      this.resignationFailed(result.unreachable); // refused = this connection does not hold the seat, or the game is gone: the room says which
    });
  }

  /** One more try that did not reach the game. `dead`: the connection did not answer at all. */
  private resignationFailed(dead: boolean): void {
    const wanted = this.resignation;
    if (!wanted) return;
    wanted.tries++;
    if (wanted.tries >= RESIGN_TRIES) {
      this.log(`multi_resign given up after ${wanted.tries} tries`);
      return this.endResignation(`${dead ? CANT_REACH : 'The server did not accept it.'} Try again.`);
    }
    if (!dead) return this.startResync();
    this.tellResignationWaits();
    // The connection says it is up and answers nothing: close it, socket.io opens a new one (`disconnect`, `reconnect`, the rejoin, the resignation again).
    if (this.socket.connected && this.socket.io.engine) {
      this.log('closing a connection that does not answer');
      this.socket.io.engine.close();
    } else this.startResync();
  }

  private tellResignationWaits(): void {
    if (!this.resignation || this.resignation.told) return;
    this.resignation.told = true;
    this.resignation.onMessage(RESIGN_WAITING);
  }

  /** Accepted or pointless (null: a "waiting" sentence goes away), or failed (the sentence to show). */
  private endResignation(message: string | null): void {
    const wanted = this.resignation;
    this.resignation = null;
    if (wanted && (message !== null || wanted.told)) wanted.onMessage(message);
  }

  sendChat(text: string): void {
    const view = this.current.view;
    const normalized = normalizeFourChatText(text);
    if (!view || view.mySeat === null || !normalized.ok) return;
    this.patch({ chat: appendChat(this.current.chat, { fromSeat: null, name: 'You', text: normalized.value, mine: true }) });
    this.within<MultiAck>('multi_send_chat', { roomId: this.roomId, text: normalized.value }, (result) => {
      if (result.unreachable || !result.ack?.ok) this.log(`multi_send_chat ${result.unreachable ? 'was not answered' : `refused: ${refusalOf(result.ack)}`}`);
    });
  }

  markChatRead(): void {
    if (this.current.chatUnread !== 0) this.patch({ chatUnread: 0 });
  }
}

/** The name of the player's own move, for its sound. The check sign is left out: it is known when the server has played the move. */
const labelOf = (state: MultiSeatState, move: Move): string => moveLabel(state, move, state).replace(/\+$/, '');
