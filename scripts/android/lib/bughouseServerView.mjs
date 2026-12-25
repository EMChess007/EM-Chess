/**
 * THE SERVER'S VIEW OF THE PHONE'S BUGHOUSE GAME, AND THE END OF IT (command #90b). PR #76 (job 159590115286, "emulator (online)"): the Resign after the network drop never reached the server,
 * the scenario failed - and the match, still running on the server, kept the run's account seated, so the next scenario ("online: friend room") was refused: one failure, two red scenarios.
 * The log could not say whether the server had seen the resignation, and it printed a clock as "0:00", which is only how the end-to-end build DRAWS every clock (src/components/AppText.tsx
 * freezes the digits), not the time left.
 *
 *  - `serverGames(url, name)` asks the run's OWN backend (localhost, a guest socket, read-only events) which live Bughouse games hold a seat with that name, with their true clocks;
 *  - `evidenceLines` puts the server's clocks and result next to the app's last beacon report;
 *  - `endBughouseGame` makes sure the scenario leaves no game behind: through the app's Resign first, else by taking both humans away (the server voids a match nobody is connected to), and it
 *    waits ON THE SERVER'S ANSWER, never for a fixed time. It hides nothing: the scenario's own findings are already recorded when it runs, and what it had to do is printed.
 * The verbs are passed in so `androidBughouseServerView.test.ts` can drive it without a phone.
 */
import { io } from 'socket.io-client';

/** The server voids a match after 45 s without a connected human (backend BUG_ALL_GONE_MS); twice that bounds the wait. */
export const ABANDON_BOUND_MS = 90_000;
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;
const SEATS = ['A white', 'A black', 'B white', 'B black'];

const ask = (socket, event, payload) =>
  new Promise((resolve, reject) => socket.timeout(8000).emit(event, payload, (err, ack) => (err ? reject(new Error(`${event} was not answered`)) : resolve(ack))));

/** The live games in `list` (a `bug_list_active_games` answer) where a seat carries `name`. */
export const gamesOf = (list, name) => (Array.isArray(list) ? list : []).filter((game) => game.seats?.some((seat) => seat.name === name));

/** "A white 3456 s running, A black 3600 s, ..." from a room the server described (`bug_spectate_game`): the clocks as the SERVER counts them. */
export function serverClockWords(state) {
  const match = JSON.parse(state.state);
  return match.clocks
    .map((clock, seat) => {
      const left = clock.runningSince === null ? clock.remainingMs : Math.max(0, clock.remainingMs - (state.serverNowMs - clock.runningSince));
      return `${SEATS[seat]} ${Math.round(left / 1000)} s${clock.runningSince === null ? '' : ' running'}`;
    })
    .join(', ');
}

/** The live Bughouse games of `name` on the run's own backend: `[{ roomId, seq, clocks, seats }]`. Throws when the backend cannot be asked. */
export async function serverGames(url, name) {
  if (!LOCAL.test(url)) throw new Error('the server view is read from a backend on this machine only');
  const socket = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  try {
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', (e) => reject(new Error(`cannot reach the backend: ${e.message}`)));
    });
    const listed = await ask(socket, 'bug_list_active_games', {});
    const found = [];
    for (const game of gamesOf(listed?.games, name)) {
      const room = await ask(socket, 'bug_spectate_game', { roomId: game.roomId });
      if (!room?.ok) continue; // it ended between the two questions
      found.push({ roomId: game.roomId, seq: room.state.seq, clocks: serverClockWords(room.state), seats: room.state.seats.map((s) => `${s.name} (${s.kind}${s.connected ? '' : ', not connected'})`).join(', ') });
    }
    return found;
  } finally {
    socket.disconnect();
  }
}

/** The app's own last clock report (`bughouse-clocks` beacon entry) in words: the true time left, which the screen's text does not show in this build. */
export function appClockWords(entry, nowMs) {
  const s = entry?.state;
  if (!s || !Array.isArray(s.msLeft)) return 'no Bughouse clock report';
  const clocks = s.msLeft.map((ms, seat) => `${SEATS[seat]} ${Math.round(ms / 1000)} s${s.runningSeats?.includes(seat) ? ' running' : ''}`).join(', ');
  return `${clocks}; over: ${s.over}${s.result ? ` (${s.result.reason})` : ''}; reported ${Math.round((nowMs - entry.at) / 1000)} s ago`;
}

/** The app's Bughouse session lines in a logcat: every resign, its answer or timeout, every drop / reconnect / rejoin and the clocks after it. */
export const sessionLines = (logcat, max = 40) =>
  String(logcat)
    .split('\n')
    .filter((l) => /\[Bughouse(Online|Room)\]/.test(l))
    .map((l) => l.trimEnd().slice(0, 300))
    .slice(-max);

/** The evidence of one failed online Bughouse game. `games` = `serverGames`' answer, or an Error's message in words. */
export function evidenceLines({ games, clocks, session, backendLog }) {
  const server = typeof games === 'string' ? games : games.length === 0 ? 'no live Bughouse game holds this account' : games.map((g) => `LIVE room ${g.roomId}, seq ${g.seq}; clocks: ${g.clocks}; seats: ${g.seats}`).join(' | ');
  return [
    `the SERVER: ${server}`,
    `the APP's clocks (the screen draws every clock as 0:00 in this build): ${clocks}`,
    `the app's Bughouse session log (${session.length}):${session.map((l) => `\n    ${l}`).join('') || ' (none)'}`,
    `the backend's log tail (${backendLog.length}):${backendLog.map((l) => `\n    ${l}`).join('') || ' (none)'}`,
  ];
}

/**
 * Leaves no live game of this account behind. `games()` asks the server; `resign()` ends the game through the app ('' = done, else the problem); `abandon()` takes both humans away.
 * Returns '' when the server has no game of the account, else the sentence to record as a failure.
 */
export async function endBughouseGame({ games, resign, abandon, log = () => {}, sleep, now = Date.now, resignBoundMs = 20_000, abandonBoundMs = ABANDON_BOUND_MS }) {
  const gone = async (boundMs) => {
    const until = now() + boundMs;
    for (;;) {
      if ((await games()).length === 0) return true;
      if (now() >= until) return false;
      await sleep(1000);
    }
  };
  if (await gone(0)) return '';
  log('the match is still running on the server: ending it before the next scenario (one account, one seat)');
  const problem = await resign().catch((e) => String(e?.message ?? e));
  if (await gone(resignBoundMs)) {
    log('the match was ended through the app\'s Resign');
    return '';
  }
  log(`Resign did not end it (${problem || 'the app showed a finished game, the server did not have it'}): the phone and its opponent leave, the server voids the match`);
  await abandon();
  if (await gone(abandonBoundMs)) {
    log('the server voided the match');
    return '';
  }
  return `the Bughouse match of this scenario is still running on the server ${Math.round(abandonBoundMs / 1000)} s after both humans left: the next scenario would find this account seated`;
}
