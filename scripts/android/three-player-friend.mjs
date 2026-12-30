#!/usr/bin/env node
/**
 * A FRIEND for the phone's 3 or 6 Player Chess room (commands #93, #97: it plays whatever seat it gets). The twin of backend/scripts/four-friend-buddy.mjs, for the `multi_*` events: it registers a throw-away account on the LOCAL backend, joins
 * the room whose code is the argument, and PLAYS: on its turn it pushes the first pawn it can by one square (the server judges the move; a refused one is followed by the next). When the phone's player
 * resigns it resigns too, so the room ends, and it leaves.
 *
 *   node scripts/android/three-player-friend.mjs K7M2PQ        (BACKEND_URL=http://localhost:3000 by default; scripts/android/backend.sh three-friend K7M2PQ)
 */
import { randomBytes } from 'node:crypto';
import { io } from 'socket.io-client';

const SERVER_URL = process.env.BACKEND_URL ?? 'http://localhost:3000';
const CODE = (process.argv[2] ?? '').trim().toUpperCase();
const say = (text) => console.log(`three player friend: ${text}`);
const stop = (code, text) => {
  say(text);
  process.exit(code);
};

if (!/^[A-HJKMNP-Z2-9]{6}$/.test(CODE)) stop(2, 'usage: node scripts/android/three-player-friend.mjs <6-character room code>');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(SERVER_URL).hostname)) stop(2, 'refused: a LOCAL backend only (no account is ever made on a deployed server)');

const tag = randomBytes(4).toString('hex');
const account = { username: `friend${tag}`, email: `e2e-friend-${tag}@example.test`, password: `Pw${randomBytes(8).toString('hex')}` };
const registered = await fetch(`${SERVER_URL}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(account) });
if (registered.status !== 201) stop(1, `could not register an account (HTTP ${registered.status})`);
const { token } = await registered.json();

const socket = io(SERVER_URL, { transports: ['websocket'], auth: { token } });
const ask = (event, payload) => new Promise((resolve) => socket.timeout(8000).emit(event, payload, (err, res) => resolve(err ? { ok: false, error: 'no answer' } : res)));
await new Promise((resolve) => {
  socket.once('connect', resolve);
  socket.once('connect_error', (err) => stop(1, `cannot reach the backend: ${err.message}`));
});

let game = null;
let busy = false;
/** The seat to move is the second field of a position (src/logic/multiSeat/state.ts `serializePosition`). */
const turnOf = (position) => Number(position.split(' ')[1]);

async function playIfMyTurn() {
  if (busy || !game || turnOf(game.position) !== game.seat) return;
  busy = true;
  const { seat, roomId } = game;
  for (const file of 'abcdefgh') {
    const move = `${seat}${file}2-${seat}${file}3`;
    const res = await ask('multi_make_move', { roomId, move });
    if (res.ok) {
      say(`played ${move}`);
      break;
    }
  }
  busy = false;
}

socket.on('multi_room_closed', () => stop(0, 'the room closed'));
socket.on('multi_game_over', ({ reason, winners }) => stop(0, `the game is over (${reason}, winners ${JSON.stringify(winners)})`));
socket.on('multi_match_found', (match) => {
  game = { roomId: match.roomId, seat: match.seat, position: match.position };
  say(`the game began (seat ${match.seat})`);
  void playIfMyTurn();
});
socket.on('multi_state', async (state) => {
  if (!game || state.roomId !== game.roomId) return;
  game.position = state.position;
  if (state.actor === 'resign') {
    say('the phone resigned');
    await ask('multi_resign', { roomId: game.roomId });
    return;
  }
  void playIfMyTurn();
});

const joined = await ask('multi_room_join', { code: CODE });
if (!joined.ok) stop(1, `could not join the room: ${joined.error}`);
say(`joined the ${joined.room.variant} room as ${account.username}; start the game on the phone`);
