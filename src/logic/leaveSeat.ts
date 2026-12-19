/**
 * LEAVING A LIVE ONLINE GAME AS A DECISION (command #70b). Since command #70 the server holds ONE seat per account (backend `accountSeats.ts`): an account seated in a
 * live game cannot queue, challenge or open a friend room from any device. The app treats "‹ Menu" out of a live 2-player game as a decision - it drops the rejoin record
 * (App.tsx `clearActiveGame`) - but it used to only DISCONNECT, and a disconnect keeps the seat for the abandonment window: the account could neither queue again nor
 * rejoin (no record). The fix: a decision tells the server with the event that already means "I give this seat up", so the account is free at once.
 *
 * Which event, per family (decided from the server's semantics, not invented):
 * - 2-player (`OnlineGameScreen`): `resign`. Leaving with the record dropped ends the game as a loss anyway (the abandonment forfeit); `resign` makes it immediate.
 *   A tournament game (the socket is kept alive for the standings) resigns the same way.
 * - 4-seat and Bughouse: their in-game "Leave" is NOT a decision - its dialog says the player can come back (a bot plays the seat after 45 s), the record is kept and
 *   the menu offers "Return to your game"; the decision there is Resign (`four_resign` frees a 4-seat account at once - a resigned seat has nothing left to play -
 *   and `bug_resign` ends the Bughouse match). Their "‹ Menu" from the loading view (no game shown yet, so nothing was decided) now keeps the record too
 *   (`keepsRecordOnLoadingExit`).
 * - Friend rooms (before the game): leaving the room screen already sends `four_room_leave` / `bug_room_leave`.
 * - Not a decision, so the seat is kept for the rejoin exactly as before: a disconnect (network, app killed) and a seat taken over by another device ('seatTakenOver').
 */

import { classifyRejoinAck } from './onlineRejoin';
import type { RejoinAck } from '../types/multiplayer';

/** The minimal socket surface: `emit` with an acknowledgement callback (socket.io-client `Socket`). */
export interface ResignSocket {
  emit(event: 'resign', payload: { roomId: string }, ack: (res: { ok: boolean; error?: string }) => void): unknown;
}

/** Whether leaving a 2-player game screen gives the seat up: the game is still being played and the seat is still this screen's (not taken over). */
export function leaveGivesSeatUp(state: { gameOver: boolean; seatTakenOver: boolean; reason?: 'seatTakenOver' }): boolean {
  return !state.gameOver && !state.seatTakenOver && state.reason !== 'seatTakenOver';
}

/** How long the old connection waits for the resign's answer before it is closed anyway (the player has already left the screen). */
export const LEAVE_RESIGN_WAIT_MS = 3000;

/**
 * Sends the 2-player `resign` for a decision exit and calls `done` (the caller's disconnect) only once the server ANSWERED, or after LEAVE_RESIGN_WAIT_MS.
 * NOT "emit, then disconnect at once": the socket.io server dispatches an event on the next tick and DROPS it when the socket's disconnect arrived in the same
 * read ("ignore packet received after disconnection") - backend `scripts/test-one-seat-per-account.mjs` section 8 found exactly that over real sockets: the game
 * never ended. The caller hands this the RELEASED connection (api/socket.ts `releaseSocket`), so the menu's next screen opens its own and this late `done` can never
 * close it. A refusal (the game ended meanwhile) is only logged: the player is leaving either way.
 */
export function resignOnLeave(
  socket: ResignSocket,
  roomId: string,
  log: (line: string) => void,
  done: () => void = () => {},
  schedule: (fn: () => void, ms: number) => unknown = setTimeout
): void {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    done();
  };
  try {
    socket.emit('resign', { roomId }, (res) => {
      if (!res?.ok) log(`[leaveSeat] the resign of a left game was refused: ${res?.error ?? 'no reason'}`);
      finish();
    });
    log(`[leaveSeat] left a live game as a decision: resign sent for room ${roomId}`);
    schedule(() => {
      if (!finished) log(`[leaveSeat] no answer to the resign within ${LEAVE_RESIGN_WAIT_MS} ms: closing the connection anyway`);
      finish();
    }, LEAVE_RESIGN_WAIT_MS);
  } catch (err) {
    log(`[leaveSeat] could not send the resign of a left game: ${err instanceof Error ? err.message : String(err)}`);
    finish();
  }
}

/**
 * THE "‹ Menu" CONFIRMATION (command #70c, the owner's decision). Out of a LIVE 2-player game "‹ Menu" first asks: Resign leaves through the resign-on-leave path above
 * (the account is free at once); Stay does nothing. A finished game, a seat taken over by another device and a game the server no longer has leave at once, as before.
 * 4-seat and Bughouse keep their own "Leave" (a temporary absence: their Resign button is the decision).
 */
export const LEAVE_LIVE_GAME_TITLE = 'Resign and leave?';
export const LEAVE_LIVE_GAME_MESSAGE = 'Leaving a game in progress resigns it: it ends as a loss.';
export const LEAVE_LIVE_GAME_RESIGN = 'Resign';
export const LEAVE_LIVE_GAME_STAY = 'Stay';

/** Whether "‹ Menu" asks first: the seat would be given up (leaveGivesSeatUp) and the game is still there to give up (not 'unavailable'). */
export function menuAsksFirst(state: { gameOver: boolean; seatTakenOver: boolean; connection: 'connected' | 'reconnecting' | 'unavailable' }): boolean {
  return leaveGivesSeatUp(state) && state.connection !== 'unavailable';
}

/**
 * WHAT THE SERVER KNOWS OF THIS SOCKET'S SEAT (command #70c). The server answers `resign` only for the socket that holds the seat: a socket that has not rejoined yet (a game
 * resumed after a restart, a restored connection) is refused ("No active game found for this connection."; backend test-one-seat-per-account.mjs section 10).
 * - 'confirmed': this socket holds it (the match was found on it, or its rejoin was answered with the game's state);
 * - 'pending': its `rejoin_game` is in flight - `answered` resolves true when it was answered with the state (seated), false for any other answer;
 * - 'unconfirmed': no rejoin was asked on this socket yet (it is still connecting, or the connection dropped).
 */
export type SeatOnSocket = { kind: 'confirmed' } | { kind: 'pending'; answered: Promise<boolean> } | { kind: 'unconfirmed' };

/** How long a decision exit waits for the rejoin's answer before it resigns anyway (the player has already left the screen; a refusal is only logged). */
export const LEAVE_REJOIN_WAIT_MS = 5000;

/** `resign` plus the `rejoin_game` a decision exit may have to ask first (socket.io-client `Socket`). */
export interface LeaveSocket {
  emit(event: 'resign' | 'rejoin_game', payload: { roomId: string; playerToken?: string }, ack: (res: RejoinAck) => void): unknown;
}

/**
 * A decision exit (Resign in the "‹ Menu" dialog) that the server can act on: the resign is sent only once this socket holds the seat - at once when it is 'confirmed', after
 * the in-flight rejoin's answer when 'pending', after its own `rejoin_game` when 'unconfirmed' - bounded by LEAVE_REJOIN_WAIT_MS (then it resigns anyway). A rejoin answered
 * with anything but the state (the game ended meanwhile, or is gone) has nothing left to resign: `done` is called without one. `done` is called exactly once.
 */
export function leaveAfterRejoin(
  socket: LeaveSocket,
  game: { roomId: string; playerToken: string },
  seat: SeatOnSocket,
  log: (line: string) => void,
  done: () => void = () => {},
  schedule: (fn: () => void, ms: number) => unknown = setTimeout
): void {
  if (seat.kind === 'confirmed') {
    resignOnLeave(socket, game.roomId, log, done, schedule);
    return;
  }
  let decided = false;
  const decide = (seated: boolean | 'timeout') => {
    if (decided) return;
    decided = true;
    if (seated === false) {
      log(`[leaveSeat] the rejoin of room ${game.roomId} was not answered with the game: nothing to resign`);
      done();
      return;
    }
    if (seated === 'timeout') log(`[leaveSeat] no answer to the rejoin within ${LEAVE_REJOIN_WAIT_MS} ms: resigning anyway`);
    resignOnLeave(socket, game.roomId, log, done, schedule);
  };
  let answered: Promise<boolean>;
  if (seat.kind === 'pending') answered = seat.answered;
  else {
    log(`[leaveSeat] this connection has not rejoined room ${game.roomId} yet: rejoining before the resign`);
    answered = new Promise<boolean>((resolve) => {
      try {
        socket.emit('rejoin_game', { roomId: game.roomId, playerToken: game.playerToken }, (res) => resolve(classifyRejoinAck(res).kind === 'state'));
      } catch {
        resolve(false);
      }
    });
  }
  answered.then(decide, () => decide('timeout'));
  schedule(() => decide('timeout'), LEAVE_REJOIN_WAIT_MS);
}

/** 4-seat / Bughouse: "‹ Menu" from the loading view (no game shown yet) keeps the rejoin record unless the game is gone or could not be read (a problem is shown). */
export function keepsRecordOnLoadingExit(connection: string, problem: string | null = null): boolean {
  return connection !== 'unavailable' && problem === null;
}
