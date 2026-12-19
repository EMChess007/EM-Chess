import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  keepsRecordOnLoadingExit,
  leaveAfterRejoin,
  leaveGivesSeatUp,
  LEAVE_LIVE_GAME_RESIGN,
  LEAVE_LIVE_GAME_STAY,
  LEAVE_LIVE_GAME_TITLE,
  LEAVE_REJOIN_WAIT_MS,
  LEAVE_RESIGN_WAIT_MS,
  menuAsksFirst,
  resignOnLeave,
} from '../leaveSeat';
import { ACCOUNT_BUSY_FREE_HELP, ACCOUNT_BUSY_PLAYING_PREFIX, ACCOUNT_BUSY_REJOIN_LABEL, accountBusyOffer, isAccountBusyPlaying } from '../accountBusy';

// command #70b: leaving a live game as a decision gives the seat up on the server (logic/leaveSeat.ts); the "already playing" refusal offers what frees it (accountBusy.ts)

function fakeSocket() {
  const sent: { event: string; payload: unknown; ack: (res: { ok: boolean; error?: string }) => void }[] = [];
  return { sent, emit: (event: 'resign', payload: { roomId: string }, ack: (res: { ok: boolean; error?: string }) => void) => sent.push({ event, payload, ack }) };
}

describe('leaving a live 2-player game', () => {
  it('a decision exit of a live game gives the seat up; a finished game or a taken-over seat does not', () => {
    expect(leaveGivesSeatUp({ gameOver: false, seatTakenOver: false })).toBe(true);
    expect(leaveGivesSeatUp({ gameOver: true, seatTakenOver: false })).toBe(false);
    expect(leaveGivesSeatUp({ gameOver: false, seatTakenOver: true })).toBe(false);
    expect(leaveGivesSeatUp({ gameOver: false, seatTakenOver: false, reason: 'seatTakenOver' })).toBe(false);
  });

  it('sends resign for the room and disconnects only AFTER the answer (the server drops an event read together with the disconnect)', () => {
    const socket = fakeSocket();
    const lines: string[] = [];
    let done = 0;
    const timers: { fn: () => void; ms: number }[] = [];
    resignOnLeave(socket, 'room-1', (l) => lines.push(l), () => done++, (fn, ms) => timers.push({ fn, ms }));
    expect(socket.sent).toHaveLength(1);
    expect(socket.sent[0].event).toBe('resign');
    expect(socket.sent[0].payload).toEqual({ roomId: 'room-1' });
    expect(done).toBe(0);
    socket.sent[0].ack({ ok: true });
    expect(done).toBe(1);
    timers[0].fn(); // the bound fires later: done is not called twice
    expect(done).toBe(1);
    expect(lines.some((l) => /resign sent for room room-1/.test(l))).toBe(true);
  });

  it('closes anyway after 3000 ms without an answer, and logs a refusal', () => {
    expect(LEAVE_RESIGN_WAIT_MS).toBe(3000);
    const socket = fakeSocket();
    const lines: string[] = [];
    let done = 0;
    const timers: { fn: () => void; ms: number }[] = [];
    resignOnLeave(socket, 'room-2', (l) => lines.push(l), () => done++, (fn, ms) => timers.push({ fn, ms }));
    expect(timers[0].ms).toBe(3000);
    timers[0].fn();
    expect(done).toBe(1);
    expect(lines.some((l) => /no answer to the resign within 3000 ms/.test(l))).toBe(true);
    socket.sent[0].ack({ ok: false, error: 'No active game found for this connection.' });
    expect(done).toBe(1);
    expect(lines.some((l) => /refused: No active game found/.test(l))).toBe(true);
  });

  it('a socket that throws still lets the player leave', () => {
    let done = 0;
    resignOnLeave({ emit: () => { throw new Error('closed'); } }, 'r', () => {}, () => done++, () => 0);
    expect(done).toBe(1);
  });

  it('4-seat / Bughouse: "‹ Menu" from the loading view keeps the record unless the game is gone', () => {
    expect(keepsRecordOnLoadingExit('connecting')).toBe(true);
    expect(keepsRecordOnLoadingExit('reconnecting')).toBe(true);
    expect(keepsRecordOnLoadingExit('unavailable')).toBe(false);
    expect(keepsRecordOnLoadingExit('connecting', 'The game could not be read from the server.')).toBe(false);
  });

  it('wiring: OnlineGameScreen resigns on a decision exit through a RELEASED socket; the 4-seat and Bughouse loading backs keep the record', () => {
    const src = (f: string) => readFileSync(join(__dirname, '..', '..', 'screens', f), 'utf8');
    const online = src('OnlineGameScreen.tsx');
    const exit = online.slice(online.indexOf('const handleExit = '), online.indexOf('const handleResign = '));
    expect(exit).toMatch(/leaveGivesSeatUp\(\{ gameOver: gameOver !== null, seatTakenOver, reason \}\)/);
    expect(exit).toMatch(/releaseSocket\(\)/);
    expect(exit).toMatch(/leaveAfterRejoin\(leaving, match, seatOnSocketRef\.current/);
    // command #70c: the header's "‹ Menu" goes through the confirmation; the game-over card's exit does not
    expect(online).toMatch(/onBack=\{handleMenu\}\s+backLabel="‹ Menu"/);
    expect(online).toMatch(/onNewGame=\{\(\) => handleExit\(\)\}/);
    expect(src('FourPlayerOnlineGameScreen.tsx')).toMatch(/leaveNow\(keepsRecordOnLoadingExit\(connection, problem\)\)/);
    expect(src('BughouseOnlineGameScreen.tsx')).toMatch(/leaveNow\(keepsRecordOnLoadingExit\(connection, problem\)\)/);
  });
});

describe('command #70c: the "‹ Menu" confirmation and a resign that waits for the rejoin', () => {
  type Sent = { event: string; payload: unknown; ack: (res: unknown) => void };
  function leaveSocket() {
    const sent: Sent[] = [];
    return { sent, emit: (event: 'resign' | 'rejoin_game', payload: { roomId: string; playerToken?: string }, ack: (res: never) => void) => sent.push({ event, payload, ack: ack as (res: unknown) => void }) };
  }
  const STATE = { ok: true, state: { fen: 'x', turn: 'w', color: 'w', whiteMs: 1, blackMs: 1, moves: [], opponentConnected: true } };

  it('asks only in a live game that is still there; the texts are the owner\'s', () => {
    expect(menuAsksFirst({ gameOver: false, seatTakenOver: false, connection: 'connected' })).toBe(true);
    expect(menuAsksFirst({ gameOver: false, seatTakenOver: false, connection: 'reconnecting' })).toBe(true);
    expect(menuAsksFirst({ gameOver: false, seatTakenOver: false, connection: 'unavailable' })).toBe(false);
    expect(menuAsksFirst({ gameOver: true, seatTakenOver: false, connection: 'connected' })).toBe(false);
    expect(menuAsksFirst({ gameOver: false, seatTakenOver: true, connection: 'connected' })).toBe(false);
    expect([LEAVE_LIVE_GAME_TITLE, LEAVE_LIVE_GAME_RESIGN, LEAVE_LIVE_GAME_STAY]).toEqual(['Resign and leave?', 'Resign', 'Stay']);
  });

  it('a confirmed seat resigns at once', () => {
    const s = leaveSocket();
    let done = 0;
    leaveAfterRejoin(s, { roomId: 'r', playerToken: 't' }, { kind: 'confirmed' }, () => {}, () => done++, () => 0);
    expect(s.sent.map((x) => x.event)).toEqual(['resign']);
    s.sent[0].ack({ ok: true });
    expect(done).toBe(1);
  });

  it('a pending rejoin: the resign waits for its answer; answered without the game -> no resign', async () => {
    let answer: (v: boolean) => void = () => {};
    const s = leaveSocket();
    leaveAfterRejoin(s, { roomId: 'r', playerToken: 't' }, { kind: 'pending', answered: new Promise((r) => (answer = r)) }, () => {}, () => {}, () => 0);
    expect(s.sent).toHaveLength(0);
    answer(true);
    await Promise.resolve();
    expect(s.sent.map((x) => x.event)).toEqual(['resign']);

    let no: (v: boolean) => void = () => {};
    const t = leaveSocket();
    let done = 0;
    leaveAfterRejoin(t, { roomId: 'r', playerToken: 't' }, { kind: 'pending', answered: new Promise((r) => (no = r)) }, () => {}, () => done++, () => 0);
    no(false);
    await Promise.resolve();
    expect(t.sent).toHaveLength(0);
    expect(done).toBe(1);
  });

  it('bounded: no rejoin answer within 5000 ms -> it resigns anyway, once', async () => {
    expect(LEAVE_REJOIN_WAIT_MS).toBe(5000);
    const timers: { fn: () => void; ms: number }[] = [];
    let answer: (v: boolean) => void = () => {};
    const s = leaveSocket();
    const lines: string[] = [];
    leaveAfterRejoin(s, { roomId: 'r', playerToken: 't' }, { kind: 'pending', answered: new Promise((r) => (answer = r)) }, (l) => lines.push(l), () => {}, (fn, ms) => timers.push({ fn, ms }));
    expect(timers[0].ms).toBe(5000);
    timers[0].fn();
    expect(s.sent.map((x) => x.event)).toEqual(['resign']);
    expect(lines.some((l) => /no answer to the rejoin within 5000 ms/.test(l))).toBe(true);
    answer(true); // a late answer does not resign twice
    await Promise.resolve();
    expect(s.sent).toHaveLength(1);
  });

  it('an unconfirmed socket asks rejoin_game itself (with the token), then resigns after the answer', async () => {
    const s = leaveSocket();
    leaveAfterRejoin(s, { roomId: 'r', playerToken: 'tok' }, { kind: 'unconfirmed' }, () => {}, () => {}, () => 0);
    expect(s.sent.map((x) => [x.event, x.payload])).toEqual([['rejoin_game', { roomId: 'r', playerToken: 'tok' }]]);
    s.sent[0].ack(STATE);
    await Promise.resolve();
    await Promise.resolve();
    expect(s.sent.map((x) => x.event)).toEqual(['rejoin_game', 'resign']);
  });
});

describe('the "already playing a game on another device" refusal', () => {
  const SERVER = 'This account is already playing a game on another device. Rejoin that game or finish it first.';
  it('recognises the server sentence (literal, mirrored from backend accountSeats.ts) and not the "searching" one', () => {
    expect(ACCOUNT_BUSY_PLAYING_PREFIX).toBe('This account is already playing a game on another device');
    expect(isAccountBusyPlaying(SERVER)).toBe(true);
    expect(isAccountBusyPlaying('This account is already searching or playing on another device.')).toBe(false);
    expect(isAccountBusyPlaying(null)).toBe(false);
  });
  it('offers the rejoin when this device has the record, else how to free the seat', () => {
    const rejoin = () => {};
    expect(accountBusyOffer(rejoin)).toEqual({ kind: 'rejoin', label: 'Return to your game', rejoin });
    expect(ACCOUNT_BUSY_REJOIN_LABEL).toBe('Return to your game');
    expect(accountBusyOffer(null)).toEqual({ kind: 'help', text: ACCOUNT_BUSY_FREE_HELP });
    expect(ACCOUNT_BUSY_FREE_HELP).toMatch(/resign that game on the device that plays it/);
    expect(ACCOUNT_BUSY_FREE_HELP).toMatch(/ends by itself/);
  });
});
