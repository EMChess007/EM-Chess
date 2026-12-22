#!/usr/bin/env node
/**
 * The scripted Capablanca opponent AND a spectator of the Android end-to-end run (commands #83, #84c). Plain socket.io clients, guests, localhost only.
 *
 *   node scripts/android/capablanca-opponent.mjs <6-character challenge code> --state=<file> --control=<file> [--delay=1500] [--hold=300000]
 *
 * It joins the phone's Capablanca / Capablanca Random challenge (the colours are a coin flip on the server) and watches the same room on a second socket (the third client). It answers every
 * phone move `--delay` ms later with a quiet queenside pawn move (the phone's kingside stays free for its castling) and plays nothing after its 7 replies.
 *
 * PAUSE (command #84c): while the `--control` file holds the word "pause", a due reply is not sent (the state says `waiting: true`); "go" (or no file) releases it. The driver pauses it
 * around the kill, the rejoin and the comparison, so no move is made while the clients are being read.
 *
 * After every event it rewrites `--state` (a temporary file, then a rename: the driver never reads half a file):
 *   { roomId, color, isCapablanca, isCapablancaRandom, waiting, gameOver,
 *     opponent:  { startFen, moves: [{ ply, san, fen, at }] }   what the server told the player: the server's own positions
 *     spectator: { startFen, moves: [{ ply, san, fen, at }] } } what the server told the spectator
 */
import { io } from 'socket.io-client';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fenPly } from './lib/plyCompare.mjs';

const SERVER_URL = process.env.BACKEND_URL || 'http://localhost:3000';
const args = process.argv.slice(2);
const text = (name) => (args.find((a) => a.startsWith(`--${name}=`)) ?? '').slice(name.length + 3);
const number = (name, fallback) => (text(name) === '' ? fallback : Number(text(name)));
const STATE = text('state');
const CONTROL = text('control');
const CODE = (args.find((a) => !a.startsWith('--')) ?? '').trim().toUpperCase();
const DELAY_MS = number('delay', 1500);
const HOLD_MS = number('hold', 300000);

if (!/^[A-HJKMNP-Z2-9]{6}$/.test(CODE) || STATE === '' || CONTROL === '' || !(DELAY_MS >= 0 && DELAY_MS <= 60000) || !(HOLD_MS >= 1000 && HOLD_MS <= 900000)) {
  console.error('usage: node scripts/android/capablanca-opponent.mjs <6-character challenge code> --state=<file> --control=<file> [--delay=1500] [--hold=300000]');
  process.exit(2);
}
let host = '';
try {
  host = new URL(SERVER_URL).hostname;
} catch {
  // (not a URL: refused below)
}
if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) {
  console.error('capablanca-opponent: BACKEND_URL must be a local backend (it will not talk to a deployed server)');
  process.exit(2);
}

// The replies by the colour the SCRIPT plays: queenside pawns only (files a..d), so the phone's kingside castling path (f..i) is never attacked or blocked.
const REPLIES = {
  w: [['a2', 'a3'], ['b2', 'b3'], ['a3', 'a4'], ['b3', 'b4'], ['c2', 'c3'], ['c3', 'c4'], ['d2', 'd3']],
  b: [['a7', 'a6'], ['b7', 'b6'], ['a6', 'a5'], ['b6', 'b5'], ['c7', 'c6'], ['c6', 'c5'], ['d7', 'd6']],
};

const log = (...parts) => console.log(`[${new Date().toISOString().slice(11, 23)}] capablanca-opponent:`, ...parts);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const socketOf = () => io(SERVER_URL, { transports: ['websocket'], reconnection: false, forceNew: true });
const player = socketOf();
const watcher = socketOf();
const ask = (socket, event, payload) => new Promise((resolve) => socket.timeout(8000).emit(event, payload, (err, res) => resolve(err ? { ok: false, error: 'no answer' } : res)));

const state = {
  roomId: null,
  color: null,
  isCapablanca: null,
  isCapablancaRandom: null,
  waiting: false,
  gameOver: null,
  opponent: { startFen: null, moves: [] },
  spectator: { startFen: null, moves: [] },
};
const save = () => {
  const tmp = `${STATE}.tmp`;
  writeFileSync(tmp, JSON.stringify(state));
  renameSync(tmp, STATE);
};
/**
 * Adds a move the server reported to one client's list, with its ply and the time. The ply is the one the server's own FEN counts, not the order of arrival: a phone that answers at once can
 * have its move handled here before the answer to our own `make_move` is (seen against a local backend).
 */
function applied(client, move) {
  const entry = { ply: fenPly(move.fen) - fenPly(state.opponent.startFen), san: move.san ?? '?', fen: move.fen ?? null, at: Date.now() };
  state[client].moves.push(entry);
  state[client].moves.sort((a, b) => a.ply - b.ply);
  log(`${client} ply ${entry.ply} ${entry.san}: "${entry.fen}"`);
  save();
}
const paused = () => existsSync(CONTROL) && readFileSync(CONTROL, 'utf8').trim() === 'pause';

let replies = 0;
const done = (code) => {
  save();
  player.disconnect();
  watcher.disconnect();
  process.exit(code);
};
setTimeout(() => {
  log('hold time over: leaving');
  done(0);
}, HOLD_MS).unref();

async function reply() {
  const move = REPLIES[state.color]?.[replies];
  if (!move || state.gameOver) return;
  replies++;
  await sleep(DELAY_MS);
  if (paused()) {
    log(`${move[0]}-${move[1]} is held: paused by the driver`);
    state.waiting = true;
    save();
    while (paused() && !state.gameOver) await sleep(100);
    state.waiting = false;
    log('go');
  }
  if (state.gameOver) return;
  const res = await ask(player, 'make_move', { roomId: state.roomId, from: move[0], to: move[1] });
  if (res.ok) applied('opponent', res);
  else log(`${move[0]}-${move[1]} was REFUSED by the server: ${res.error}`);
}

player.on('match_found', async (m) => {
  Object.assign(state, { roomId: m.roomId, color: m.color, isCapablanca: m.isCapablanca, isCapablancaRandom: m.isCapablancaRandom });
  state.opponent.startFen = m.fen;
  log(`match found: I am ${m.color === 'w' ? 'White' : 'Black'} (room ${m.roomId}); capablanca ${m.isCapablanca} random ${m.isCapablancaRandom}; start "${m.fen}"`);
  save();
  const watched = await ask(watcher, 'spectate_game', { roomId: m.roomId });
  // The spectator joins before the script's first move and seconds before the phone can touch a piece: its first position IS its start (a CRC room also names the start itself).
  if (watched.ok && (watched.state.moves ?? []).length === 0) {
    state.spectator.startFen = watched.state.initialFen ?? watched.state.fen;
    log(`the spectator watches: "${watched.state.fen}"`);
  } else log(`the spectator could not watch from the start: ${watched.ok ? `${watched.state.moves.length} moves were already played` : watched.error}`);
  save();
  if (m.color === 'w') await reply();
});
player.on('opponent_move', async (p) => {
  applied('opponent', p);
  await reply();
});
watcher.on('spectator_move', (p) => applied('spectator', p));
player.on('game_over', (o) => {
  state.gameOver = o?.reason ?? 'over';
  log(`game over: ${state.gameOver}`);
  done(0);
});
player.on('disconnect', () => done(0));
player.on('connect', async () => {
  log(`connected to ${SERVER_URL} as a guest`);
  const res = await ask(player, 'join_challenge', { code: CODE });
  if (!res.ok) {
    log(`could not join ${CODE}: ${res.error}`);
    done(1);
  }
  log(`joined challenge ${CODE}`);
});
