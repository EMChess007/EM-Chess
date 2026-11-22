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

/** 4-seat / Bughouse: "‹ Menu" from the loading view (no game shown yet) keeps the rejoin record unless the game is gone or could not be read (a problem is shown). */
export function keepsRecordOnLoadingExit(connection: string, problem: string | null = null): boolean {
  return connection !== 'unavailable' && problem === null;
}
