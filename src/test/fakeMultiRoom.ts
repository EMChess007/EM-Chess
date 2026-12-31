import { endWithOnlyBots, findMove, isActive, moveText, playMove, removeSeat, serializePosition, startGame, type Applied, type EliminationReason, type MultiSeatState, type SeatCount } from '../logic/multiSeat';
import type {
  MultiActor,
  MultiFriendRoomView,
  MultiGameOverPayload,
  MultiLogEntry,
  MultiMatchFoundPayload,
  MultiRejoinState,
  MultiRoomState,
  MultiSeatInfo,
  MultiSeatUpdatePayload,
  MultiStatePayload,
  MultiTimeControl,
  MultiVariant,
} from '../logic/multiSeatWire';

export const FIVE_MINUTES: MultiTimeControl = { initialSeconds: 300, incrementSeconds: 0 };
export const ROOM_ID = 'room-3p';
export const TOKEN = 'token-of-the-seat';

export const human = (seat: number, name: string): MultiSeatInfo => ({ seat, kind: 'human', name, connected: true });
const THREE_HUMANS = [human(0, 'ana'), human(1, 'ben'), human(2, 'cy')];

const VARIANT_OF: Readonly<Record<number, MultiVariant>> = { 3: 'threePlayer', 5: 'fivePlayer', 6: 'sixPlayer' };

/**
 * The server's side of ONE 3, 5 or 6 Player Chess room, as many as it is given seats, for the client's tests (commands #93, #97): the real engine, and the payloads backend/src/game/multiSeatRooms.ts sends (one `seq` per change, a log of moves
 * only, a player who stays away goes out with the actor `abandon` and the engine's reason `resignation`). Nothing is delivered by itself: a test takes a payload and fires it, late, twice or never.
 */
export class FakeMultiRoom {
  state: MultiSeatState;
  seq = 0;
  log: MultiLogEntry[] = [];
  clocksMs: number[];
  constructor(
    readonly seats: MultiSeatInfo[] = THREE_HUMANS,
    readonly timeControl: MultiTimeControl = FIVE_MINUTES,
    /** A test seam: begin from this position. */
    from: MultiSeatState = startGame(seats.length as SeatCount),
  ) {
    this.state = from;
    this.clocksMs = seats.map(() => timeControl.initialSeconds * 1000);
  }

  room(): MultiRoomState {
    const { seats, timeControl, seq, clocksMs, log, state } = this;
    return { roomId: ROOM_ID, variant: VARIANT_OF[seats.length], seats, timeControl, timeControlLabel: '5 min', seq, position: serializePosition(state), clocksMs: [...clocksMs], log: [...log] };
  }
  match = (seat: number): MultiMatchFoundPayload => ({ ...this.room(), seat, playerToken: TOKEN });
  rejoin = (seat: number): { ok: true; state: MultiRejoinState } => ({ ok: true, state: { ...this.room(), seat } });

  private step(applied: Applied, actor: MultiActor, move: MultiLogEntry | null): MultiStatePayload {
    // (command #97c) as the server does: with no human left among the active seats the game ends with this step
    const ending = this.seats.some(({ kind, seat }) => kind === 'human' && isActive(applied.state, seat)) ? null : endWithOnlyBots(applied.state);
    this.state = ending?.state ?? applied.state;
    this.seq++;
    if (move) this.log.push(move);
    return { roomId: ROOM_ID, seq: this.seq, actor, move, events: [...applied.events, ...(ending?.events ?? [])], position: serializePosition(this.state), clocksMs: [...this.clocksMs] };
  }
  /** The seat to move plays `text`; `spentMs` leaves its clock. */
  play(text: string, spentMs = 1000): MultiStatePayload {
    const { turn } = this.state;
    const move = findMove(this.state, text);
    if (!move) throw new Error(`${text} is not legal`);
    this.clocksMs[turn] -= spentMs;
    return this.step(playMove(this.state, move), this.seats[turn].kind, { seat: turn, text: moveText(move) });
  }
  playAll = (moves: string): MultiStatePayload[] => moves.split(' ').map((text) => this.play(text));
  out(seat: number, actor: 'clock' | 'resign' | 'abandon'): MultiStatePayload {
    if (!isActive(this.state, seat)) throw new Error(`seat ${seat} is out already`);
    const reason: EliminationReason = actor === 'clock' ? 'timeout' : 'resignation';
    return this.step(removeSeat(this.state, seat, reason), actor, null);
  }
  /** The end the engine reached, or `abandoned`. */
  over(): MultiGameOverPayload {
    const { result } = this.state;
    const position = serializePosition(this.state);
    return result ? { roomId: ROOM_ID, reason: result.reason, winners: [...result.winners], places: [...result.places], position } : { roomId: ROOM_ID, reason: 'abandoned', winners: [], places: [], position };
  }
  seatUpdate(seat: number, change: Partial<MultiSeatInfo>): MultiSeatUpdatePayload {
    return { roomId: ROOM_ID, seats: this.seats.map((one) => (one.seat === seat ? { ...one, ...change } : one)) };
  }
}

export const friendRoom = (over: Partial<MultiFriendRoomView> = {}): MultiFriendRoomView => ({
  code: 'K7M2PQ',
  variant: 'threePlayer',
  timeControl: FIVE_MINUTES,
  timeControlLabel: '5 min',
  youAre: 'host',
  hostName: 'ana',
  members: ['ana'],
  maxMembers: 3,
  phase: 'open',
  expiresInMs: 600_000,
  ...over,
});
