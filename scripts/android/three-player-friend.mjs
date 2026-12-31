#!/usr/bin/env node
/**
 * A FRIEND for the phone's 3 or 6 Player Chess room (commands #93, #97: it plays whatever seat it gets). The twin of backend/scripts/four-friend-buddy.mjs, for the `multi_*` events: it registers a throw-away account on the LOCAL backend, joins
 * the room whose code is the argument, and PLAYS: on its turn it pushes the first pawn it can by one square (the server judges the move; a refused one is followed by the next).
 * What it does when, and how the number of seats changes it once the phone's player has resigned: lib/multiSeatFriend.mjs.
 *
 *   node scripts/android/three-player-friend.mjs K7M2PQ        (BACKEND_URL=http://localhost:3000 by default; scripts/android/backend.sh three-friend K7M2PQ)
 */
import { randomBytes } from 'node:crypto';
import { io } from 'socket.io-client';
import { MultiSeatFriend } from './lib/multiSeatFriend.mjs';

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

/** Set when the game begins. */
let friend = null;
let busy = false;

async function playIfMyTurn() {
  if (busy || !friend?.toMove) return;
  busy = true;
  for (const move of friend.moves) {
    const res = await ask('multi_make_move', { roomId: friend.roomId, move });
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
  friend = new MultiSeatFriend(match);
  say(`the game began (seat ${friend.seat})`);
  void playIfMyTurn();
});
socket.on('multi_state', (state) => {
  const next = friend?.onState(state);
  if (next === 'resign') {
    say('the phone resigned, so does the friend');
    void ask('multi_resign', { roomId: friend.roomId });
  } else if (next === 'stay') say(`the phone resigned (seat ${friend.phoneSeat}): stays and moves no more, so the game stops at its turn`);
  else if (next === 'move') void playIfMyTurn();
});
socket.on('multi_seat_update', (update) => {
  if (friend?.phoneHasLeft(update)) stop(0, 'the phone has left');
});

const joined = await ask('multi_room_join', { code: CODE });
if (!joined.ok) stop(1, `could not join the room: ${joined.error}`);
say(`joined the ${joined.room.variant} room as ${account.username}; start the game on the phone`);
