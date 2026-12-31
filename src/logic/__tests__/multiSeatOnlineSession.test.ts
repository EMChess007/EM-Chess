import { beforeEach, describe, expect, it } from 'vitest';
import { FakeBugSocket } from '../../test/fakeBugSocket';
import { FakeMultiRoom, ROOM_ID, TOKEN, human } from '../../test/fakeMultiRoom';
import { findMove } from '../multiSeat';
import { displayState } from '../multiSeatOnline';
import { MultiSeatOnlineSession, type MultiOnlineRole } from '../multiSeatOnlineSession';

/** THE CLIENT SESSION OF AN ONLINE 3 PLAYER CHESS GAME (command #93) on a fake socket: what is sent and when, what silence and refusals do, and the resignation that is kept until the server has it. */
class Socket extends FakeBugSocket {
  closed = 0;
  constructor() {
    super();
    Object.assign(this.io, { engine: { close: () => void this.closed++ } });
  }
}

let room: FakeMultiRoom;
let socket: Socket;
let sounds: { san: string; captured?: 'p' }[];
let ended: number;
let lines: string[];
let notes: (string | null)[];
beforeEach(() => {
  room = new FakeMultiRoom();
  socket = new Socket();
  sounds = [];
  ended = 0;
  lines = [];
  notes = [];
});
const reconnect = () => {
  socket.connected = true;
  socket.fireManager('reconnect');
};
const disconnect = () => {
  socket.connected = false;
  socket.fire('disconnect');
};

const start = (role: MultiOnlineRole): MultiSeatOnlineSession => {
  const session = new MultiSeatOnlineSession(socket, role, {
    now: () => 1_700_000_000_000,
    moveSound: (move) => void sounds.push(move),
    gameEnded: () => void ended++,
    log: (line) => void lines.push(line),
  });
  session.start();
  return session;
};
/** A fresh game whose screen has just begun to listen: the room it asks for (command #97d) has not been answered. */
const opening = (seat = 0, match = room.match(seat)) => start({ kind: 'player', match, resume: false });
/** A fresh game, the answer in: nothing was missed. */
const play = (seat = 0) => {
  const session = opening(seat);
  socket.answer('multi_rejoin', room.rejoin(seat));
  return session;
};
const resume = (seat = 0) => start({ kind: 'player', match: new FakeMultiRoom().match(seat), resume: true });
const watch = () => start({ kind: 'spectator', roomId: ROOM_ID });
const move = (session: MultiSeatOnlineSession, text: string) => session.sendMove(findMove(session.state.view!.state, text)!);
const resign = (session: MultiSeatOnlineSession) => session.resign((message) => void notes.push(message));

describe('a move', () => {
  it('is sent once with the 6 s limit and heard once; the snapshot settles it; the others\' moves are heard when they come', () => {
    const session = play();
    move(session, '0g2-0g4');
    move(session, '0g2-0g4');
    expect(socket.pending('multi_make_move')).toMatchObject([{ ms: 6000, payload: { roomId: ROOM_ID, move: '0g2-0g4' } }]);
    socket.fire('multi_state', room.play('0g2-0g4'));
    socket.answer('multi_make_move', { ok: true, seq: 1 });
    socket.fire('multi_state', room.play('1c2-1c4'));
    expect(session.state.view).toMatchObject({ seq: 2, pending: null, moveError: null });
    expect(sounds).toEqual([{ san: '0g2-0g4' }, { san: '1c2-1c4' }]);
  });

  it('refused: taken back, said, and the board is keyed anew', () => {
    const session = play();
    move(session, '0g2-0g4');
    socket.answer('multi_make_move', { ok: false, error: 'It is not your turn.' });
    expect(session.state).toMatchObject({ boardKey: 1, view: { pending: null, moveError: 'It is not your turn.', seq: 0 } });
    expect(displayState(session.state.view!)).toBe(session.state.view!.state);
    expect(socket.pending('multi_rejoin')).toHaveLength(0);
  });

  it('not answered: taken back, and the room is read again, which knows whether it was played', () => {
    const session = play();
    move(session, '0g2-0g4');
    room.play('0g2-0g4');
    socket.silence('multi_make_move');
    expect(session.state.view).toMatchObject({ pending: null, resyncing: true, moveError: 'The move was not confirmed by the server.' });
    socket.answer('multi_rejoin', room.rejoin(0));
    expect(session.state.view).toMatchObject({ seq: 1, resyncing: false, moveError: null });
  });
});

/**
 * COMMAND #97d. The server starts the game with `multi_match_found`, which the room (or queue) screen hears; the game screen listens to `multi_state` only once it is open. A move made in between has no
 * listener, and when it is the player's own turn after it, no later message comes that would show the gap: the app said "Red to move", the server waited for Blue, for ever.
 */
describe('a move made while the game screen was opening', () => {
  it.each([3, 5, 6])('%i seats: Red moved before the screen listened; the room is read, and it is Blue\'s turn', (seats) => {
    room = new FakeMultiRoom(Array.from({ length: seats }, (_, seat) => human(seat, `player ${seat}`)));
    const match = room.match(1);
    room.play('0a2-0a3');
    const session = opening(1, match);
    expect(session.state.view).toMatchObject({ seq: 0, state: { turn: 0 } });
    expect(socket.pending('multi_rejoin')).toMatchObject([{ ms: 6000, payload: { roomId: ROOM_ID, playerToken: TOKEN } }]);
    socket.answer('multi_rejoin', room.rejoin(1));
    expect(session.state).toMatchObject({ connection: 'connected', problem: null, view: { seq: 1, resyncing: false, state: { turn: 1 } } });
    expect(session.state.view!.log).toHaveLength(1);
    move(session, '1e2-1e4');
    expect(socket.pending('multi_make_move')).toMatchObject([{ payload: { move: '1e2-1e4' } }]);
  });

  it('nothing was missed: the player is not held up while the question is out, and the answer disturbs nothing', () => {
    const session = opening(0);
    move(session, '0g2-0g4');
    expect(socket.pending('multi_make_move')).toHaveLength(1);
    const before = session.state;
    expect(before.view).toMatchObject({ resyncing: false, pending: { id: 1 } });
    socket.answer('multi_rejoin', room.rejoin(0)); // read before the move arrived
    expect(session.state).toBe(before);
  });

  it('an answer older than what has come since is dropped', () => {
    const session = opening(0);
    const early = room.rejoin(0);
    socket.fire('multi_state', room.play('0g2-0g4'));
    const before = session.state;
    socket.answer('multi_rejoin', early);
    expect(session.state).toBe(before);
  });

  it('a gap was seen first: its own question settles it, and the first answer does not end that wait', () => {
    const match = room.match(2);
    room.play('0g2-0g4');
    const session = opening(2, match);
    socket.fire('multi_state', room.play('1c2-1c4'));
    expect(socket.pending('multi_rejoin')).toHaveLength(2);
    socket.answer('multi_rejoin', room.rejoin(2));
    expect(session.state).toMatchObject({ boardKey: 0, view: { seq: 0, resyncing: true } });
    socket.answer('multi_rejoin', room.rejoin(2));
    expect(session.state).toMatchObject({ boardKey: 1, view: { seq: 2, resyncing: false, state: { turn: 2 } } });
  });

  it('not answered: asked again with the player held up; without a connection the reconnect asks', () => {
    const match = room.match(1);
    room.play('0g2-0g4');
    const session = opening(1, match);
    socket.silence('multi_rejoin');
    expect(session.state.view).toMatchObject({ resyncing: true });
    socket.answer('multi_rejoin', room.rejoin(1));
    expect(session.state.view).toMatchObject({ seq: 1, resyncing: false });
    const offline = opening(1, match);
    disconnect();
    socket.silence('multi_rejoin');
    expect(socket.asked).toEqual([]);
    reconnect();
    socket.answer('multi_rejoin', room.rejoin(1)); // (the first session asks too)
    socket.answer('multi_rejoin', room.rejoin(1));
    expect(offline.state.view).toMatchObject({ seq: 1, resyncing: false });
  });

  it('everybody left while the screen was opening: it shows the result', () => {
    const match = room.match(0);
    room.out(1, 'resign');
    room.out(2, 'resign');
    const session = opening(0, match);
    socket.answer('multi_rejoin', { ok: true, finished: true, gameOver: room.over() });
    expect(session.state).toMatchObject({ connection: 'connected', view: { state: { result: { winners: [0] } } } });
  });
});

describe('losing and finding the room', () => {
  it('a gap asks for the room with the token, once', () => {
    const session = play(1);
    room.play('0g2-0g4');
    const later = room.playAll('1c2-1c4 2c2-2c3');
    for (const payload of later) socket.fire('multi_state', payload);
    expect(socket.pending('multi_rejoin')).toMatchObject([{ ms: 6000, payload: { roomId: ROOM_ID, playerToken: TOKEN } }]);
    socket.answer('multi_rejoin', room.rejoin(1));
    expect(session.state.view).toMatchObject({ seq: 3, resyncing: false });
  });

  it('a lost connection: nothing can be sent; the reconnect reads the room, also when a question was out', () => {
    const session = play();
    move(session, '0g2-0g4');
    socket.silence('multi_make_move'); // the room is asked for...
    disconnect(); // ...and the connection goes
    expect(session.state).toMatchObject({ connection: 'reconnecting', view: { resyncing: false } });
    move(session, '0g2-0g4');
    expect(socket.pending('multi_make_move')).toHaveLength(0);
    reconnect();
    expect(socket.pending('multi_rejoin')).toHaveLength(2);
    socket.answer('multi_rejoin', room.rejoin(0));
    expect(session.state.connection).toBe('connected');
  });

  it('a resumed game is asked for at once and never live before the answer; no answer asks again', () => {
    room.playAll('0g2-0g4 1c2-1c4 2c2-2c3');
    const session = resume();
    expect(session.state.connection).toBe('reconnecting');
    socket.silence('multi_rejoin');
    expect(session.state).toMatchObject({ connection: 'reconnecting', view: { seq: 0 } });
    socket.answer('multi_rejoin', room.rejoin(0));
    expect(session.state).toMatchObject({ connection: 'connected', problem: null, view: { seq: 3, clock: { ms: [299_000, 299_000, 299_000] } } });
    expect(session.state.view!.log).toHaveLength(3);
  });

  it('a resumed game that has ended shows its result; one the server no longer has says so', () => {
    room.out(0, 'abandon');
    room.out(1, 'resign');
    const session = resume();
    socket.answer('multi_rejoin', { ok: true, finished: true, gameOver: room.over() });
    expect(session.state).toMatchObject({ connection: 'connected', view: { state: { result: { winners: [2], places: [3, 2, 1] } } } });
    const gone = resume();
    socket.answer('multi_rejoin', { ok: false, error: 'This game is no longer available.' });
    expect(gone.state).toMatchObject({ connection: 'unavailable', problem: 'This game is no longer available.' });
  });

  it('the seat was opened on another device: nothing is sent any more, not even after a reconnect', () => {
    const session = play();
    socket.fire('multi_seat_taken_over', { roomId: ROOM_ID });
    expect(session.state).toMatchObject({ seatTakenOver: true, connection: 'unavailable', view: null });
    disconnect();
    reconnect();
    expect(socket.asked).toEqual([]);
  });

  it('a handler that is given nonsense drops it', () => {
    const session = play();
    const before = session.state.view;
    for (const event of ['multi_state', 'multi_seat_update', 'multi_game_over', 'multi_chat_message']) for (const nonsense of [undefined, null, 5, {}]) socket.fire(event, nonsense);
    expect(session.state.view).toBe(before);
  });
});

describe('the end', () => {
  it('is felt once, and nothing is asked afterwards', () => {
    const session = play();
    socket.fire('multi_state', room.out(1, 'resign'));
    socket.fire('multi_state', room.out(2, 'clock'));
    socket.fire('multi_game_over', room.over());
    socket.fire('multi_game_over', room.over());
    expect(ended).toBe(1);
    expect(session.state.view!.state.result).toMatchObject({ winners: [0], places: [1, 3, 2] });
    disconnect();
    reconnect();
    expect(socket.asked).toEqual([]);
  });
});

describe('a resignation is kept until the server has it', () => {
  it('answered: sent once; pressed twice it is still one', () => {
    const session = play();
    resign(session);
    resign(session);
    expect(socket.pending('multi_resign')).toMatchObject([{ ms: 6000, payload: { roomId: ROOM_ID } }]);
    socket.answer('multi_resign', { ok: true });
    expect(notes).toEqual([]);
  });

  it('without a connection it waits, says so, and goes after the rejoin', () => {
    const session = play();
    disconnect();
    resign(session);
    expect(socket.pending('multi_resign')).toHaveLength(0);
    expect(notes).toEqual(['No connection right now: your resignation is sent as soon as it is back.']);
    reconnect();
    expect(socket.pending('multi_resign')).toHaveLength(0); // the new connection does not hold the seat yet
    socket.answer('multi_rejoin', room.rejoin(0));
    expect(socket.pending('multi_resign')).toHaveLength(1);
    socket.answer('multi_resign', { ok: true });
    expect(notes.at(-1)).toBeNull();
  });

  it('lost on the way: the dead connection is closed, and after the rejoin it is sent again', () => {
    const session = play();
    resign(session);
    socket.silence('multi_resign');
    expect(socket.closed).toBe(1);
    disconnect();
    reconnect();
    socket.answer('multi_rejoin', room.rejoin(0));
    expect(socket.pending('multi_resign')).toHaveLength(1);
  });

  it('the server had it, only the answer was lost: the rejoin shows the seat out and nothing more is sent', () => {
    const session = play();
    resign(session);
    room.out(0, 'resign');
    disconnect();
    reconnect();
    socket.answer('multi_rejoin', room.rejoin(0));
    expect(socket.pending('multi_resign')).toHaveLength(1); // only the one that went with the old connection
    expect(session.state.view!.state.out).toEqual([{ seat: 0, reason: 'resignation' }]);
    expect(notes.at(-1)).toBeNull();
  });

  it('refused (the connection holds no seat): the room is read again; after three tries the person is told', () => {
    const session = play();
    resign(session);
    for (let i = 0; i < 2; i++) {
      socket.answer('multi_resign', { ok: false, error: 'No active game found for this connection.' });
      socket.answer('multi_rejoin', room.rejoin(0));
    }
    socket.answer('multi_resign', { ok: false, error: 'No active game found for this connection.' });
    expect(notes).toEqual(['The server did not accept it. Try again.']);
    expect(socket.asked).toEqual([]);
  });
});

describe('watching', () => {
  it('asks for the room, follows it, can send nothing, and stops watching at the end', () => {
    room.playAll('0g2-0g4 1c2-1c4');
    const session = watch();
    expect(session.state.view).toBeNull();
    socket.answer('multi_spectate_game', { ok: true, state: room.room() });
    socket.fire('multi_state', room.play('2c2-2c3'));
    expect(session.state.view).toMatchObject({ mySeat: null, seq: 3 });
    move(session, '0f2-0f4');
    resign(session);
    session.sendChat('hello');
    expect(socket.asked).toEqual([]);
    session.stop();
    expect(socket.plain.map(({ event }) => event)).toEqual(['multi_stop_spectating']);
    expect(socket.listenerCount('multi_state')).toBe(0);
  });

  it('a game that is gone says so; no answer asks again; a reconnect asks again', () => {
    const session = watch();
    socket.silence('multi_spectate_game');
    expect(session.state).toMatchObject({ view: null, problem: "Can't reach the server." });
    socket.answer('multi_spectate_game', { ok: false, error: 'This game is no longer available.' });
    expect(session.state).toMatchObject({ connection: 'unavailable', problem: 'This game is no longer available.' });
  });
});

describe('the chat', () => {
  it('shows my line at once, counts the others\' unread, and refuses an empty one', () => {
    const session = play();
    session.sendChat('  hi  ');
    session.sendChat('   ');
    expect(socket.pending('multi_send_chat')).toMatchObject([{ payload: { roomId: ROOM_ID, text: 'hi' } }]);
    socket.fire('multi_chat_message', { fromSeat: 1, name: 'ben', text: 'hello', sentAt: 1 });
    expect(session.state.chat.map(({ name, text, mine }) => [name, text, mine])).toEqual([['You', 'hi', true], ['ben', 'hello', false]]);
    expect(session.state.chatUnread).toBe(1);
    session.markChatRead();
    expect(session.state.chatUnread).toBe(0);
  });
});
