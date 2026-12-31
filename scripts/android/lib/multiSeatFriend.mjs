/**
 * WHAT THE FRIEND of the phone's 3, 5 or 6 Player Chess room does (commands #93, #97b, #97d), apart from its socket (../three-player-friend.mjs), so that a test can play a whole game with it.
 *
 * It plays whatever seat it gets: on its turn it moves AT ONCE, faster than any person. That is on purpose: it is how the online scenario found that the app lost a move made while its game screen was
 * still opening (command #97d). When the phone's player resigns, the number of seats decides:
 *   - 3 seats: it resigns too. One bot is left, so the game is over.
 *   - 5 or 6 seats: it stays and moves no more, so the game stops at its turn and the phone's screen stands still, which `uiautomator dump` needs: the resigned player still watches the others here. (If
 *     it resigned too, only bots would be left and the server would end the game at once: command #97c.) It leaves when the phone has left; with nobody connected the server ends the game.
 */

/** The seat to move is the second field of a position (src/logic/multiSeat/state.ts `serializePosition`). */
const turnOf = (position) => Number(position.split(' ')[1]);

export class MultiSeatFriend {
  /** @param match the payload of `multi_match_found` */
  constructor(match) {
    this.roomId = match.roomId;
    this.seat = match.seat;
    this.seats = match.seats.length;
    this.position = match.position;
    /** 5 or 6 seats: the phone's seat, once it has resigned. From then on no move is made. */
    this.phoneSeat = null;
  }

  /** It has a move to make now. */
  get toMove() {
    return this.phoneSeat === null && turnOf(this.position) === this.seat;
  }

  /** The moves it tries, in this order, until the server takes one: a pawn by one square. */
  get moves() {
    return [...'abcdefgh'].map((file) => `${this.seat}${file}2-${this.seat}${file}3`);
  }

  /** One `multi_state`. 'resign' or 'stay' when the phone has just resigned; else 'move' or 'wait'. */
  onState(state) {
    if (state.roomId !== this.roomId) return 'wait';
    this.position = state.position;
    const resigned = state.actor === 'resign' ? state.events.find((event) => event.kind === 'eliminated')?.seat : undefined;
    if (resigned !== undefined && resigned !== this.seat) {
      if (this.seats === 3) return 'resign';
      this.phoneSeat = resigned;
      return 'stay';
    }
    return this.toMove ? 'move' : 'wait';
  }

  /** One `multi_seat_update`: the phone has resigned and is gone. */
  phoneHasLeft({ roomId, seats }) {
    return roomId === this.roomId && this.phoneSeat !== null && !seats[this.phoneSeat].connected;
  }
}
