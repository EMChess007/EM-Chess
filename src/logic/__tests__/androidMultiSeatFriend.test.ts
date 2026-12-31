import { describe, expect, it } from 'vitest';
import { MultiSeatFriend } from '../../../scripts/android/lib/multiSeatFriend.mjs';
import { FakeMultiRoom, human } from '../../test/fakeMultiRoom';
import { legalMoves, moveText } from '../multiSeat';

/**
 * THE FRIEND of the emulator's 3 and 6 Player Chess rooms (commands #93, #97b, #97d), played against the real engine: it moves on every turn of its own whatever the number of seats, and once the phone's
 * player has resigned the number of seats decides. Seat 0 is the friend's, seat 1 the phone's, the rest are bots.
 */
const roomOf = (seats: number) =>
  new FakeMultiRoom(Array.from({ length: seats }, (_, seat) => (seat < 2 ? human(seat, `person ${seat}`) : { seat, kind: 'bot' as const, name: 'Bot (Amateur)', elo: 1200, connected: true })));

const anyMove = (room: FakeMultiRoom) => moveText(legalMoves(room.state)[0]);

describe.each([3, 5, 6])('the friend in a room of %i', (seats) => {
  it('moves at once when it begins, and again when the turn is back; not in between', () => {
    const room = roomOf(seats);
    const friend = new MultiSeatFriend(room.match(0));
    expect(friend.toMove).toBe(true);
    expect(friend.onState(room.play(friend.moves[0]))).toBe('wait');
    for (let seat = 1; seat < seats; seat++) {
      expect(friend.toMove).toBe(false);
      expect(friend.onState(room.play(anyMove(room)))).toBe(seat === seats - 1 ? 'move' : 'wait');
    }
    expect(room.state.turn).toBe(0);
    expect(friend.moves.slice(0, 2)).toEqual(['0a2-0a3', '0b2-0b3']); // the first is spent, the server refuses it, the second is tried
  });

  it('waits when another seat begins', () => {
    const friend = new MultiSeatFriend(roomOf(seats).match(1));
    expect(friend.toMove).toBe(false);
    expect(friend.moves[7]).toBe('1h2-1h3');
  });

  it('hears nothing of another room, nor of a seat that went out by its clock', () => {
    const room = roomOf(seats);
    const friend = new MultiSeatFriend(room.match(0));
    expect(friend.onState({ ...room.out(1, 'resign'), roomId: 'another room' })).toBe('wait');
    const other = roomOf(seats);
    expect(new MultiSeatFriend(other.match(0)).onState(other.out(2, 'clock'))).toBe('move');
  });
});

it('3 seats: the phone resigned, so does the friend; one bot is left and the game is over', () => {
  const room = roomOf(3);
  const friend = new MultiSeatFriend(room.match(0));
  expect(friend.onState(room.out(1, 'resign'))).toBe('resign');
  expect(friend.onState(room.out(0, 'resign'))).not.toBe('resign'); // its own resignation is not the phone's
  expect(room.over()).toMatchObject({ reason: 'lastStanding', winners: [2] });
});

it.each([5, 6])('%i seats: the phone resigned, the friend stays and moves no more, so the game stands still at its turn; it leaves when the phone has left', (seats) => {
  const room = roomOf(seats);
  const friend = new MultiSeatFriend(room.match(0));
  friend.onState(room.play('0a2-0a3'));
  expect(friend.phoneHasLeft(room.seatUpdate(1, { connected: false }))).toBe(false); // away for a moment (the scenario kills the app): it comes back
  expect(friend.onState(room.out(1, 'resign'))).toBe('stay');
  for (let seat = 2; seat < seats; seat++) expect(friend.onState(room.play(anyMove(room)))).toBe('wait');
  expect([room.state.turn, room.state.result, friend.toMove]).toEqual([0, null, false]);
  expect(friend.phoneHasLeft(room.seatUpdate(1, {}))).toBe(false);
  expect(friend.phoneHasLeft(room.seatUpdate(1, { connected: false }))).toBe(true);
});
