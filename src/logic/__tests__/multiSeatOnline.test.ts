import { describe, expect, it } from 'vitest';
import { FakeMultiRoom, ROOM_ID, human } from '../../test/fakeMultiRoom';
import { findMove, gameFrom, parsePosition } from '../multiSeat';
import { newLocalGame, playLocal, type LogEntry } from '../multiSeatGame';
import {
  adoptSnapshot,
  applyGameOver,
  applyMultiState,
  applySeatUpdate,
  beginMove,
  beginResync,
  canMove,
  displayLastMove,
  displayState,
  isLiveSeat,
  moveRejected,
  rebuildLog,
  viewFromMatch,
  viewFromRoom,
  wireMove,
  type MultiOnlineView,
} from '../multiSeatOnline';
import { awayText, cardWordLimit, departureText, describeMultiGame, gridWordLimit, isMatchOf, leaveMessage, multiQueueText, multiVariantTitle, onlineStatusText, panelWordLimit, playerNames } from '../multiSeatOnlineUi';
import { resultNote } from '../multiSeatUi';
import { classifyMultiRejoinAck } from '../onlineRejoin';

/** 3 PLAYER CHESS ONLINE, THE CLIENT'S VIEW (command #93): every way a message can be late, doubled, lost or broken, against the real engine as the server (test/fakeMultiRoom.ts). */
const T0 = 1_700_000_000_000;
/** The two halves of the game of multiSeatGame.test.ts: Red is mated, then Blue wins. */
const RED_MATED = '0g2-0g4 1c2-1c4 2c2-2c3 0f2-0f4 1f2-1f4 2d1-2a4 0f4-2c4 1g1-1h3 2a4-0h4';
const BLUE_WINS = '1d1-1b3 2b2-2b4 1b3-1a3 2d2-2d3 1a3-2c1';
const UNLIMITED = { id: 'unlimited', label: 'No time limit', initialSeconds: 0, incrementSeconds: 0, category: 'unlimited' } as const;

const open = (room: FakeMultiRoom, seat = 0): MultiOnlineView => viewFromMatch(room.match(seat), T0)!;
const take = (view: MultiOnlineView, ...payloads: Parameters<typeof applyMultiState>[1][]): MultiOnlineView => payloads.reduce((now, payload) => applyMultiState(now, payload, T0).view, view);
const texts = (log: readonly LogEntry[]) => log.map((entry) => (entry.kind === 'move' ? entry.text : `${entry.seat} ${entry.kind}`));
const at = (text: string) => gameFrom(parsePosition(text)!).state;
const moveOf = (view: MultiOnlineView, text: string) => findMove(view.state, text)!;

describe('opening a room', () => {
  it('reads the match: my seat, the clocks, the start position; a spectator has no seat', () => {
    const view = open(new FakeMultiRoom(), 2);
    expect(view).toMatchObject({ roomId: ROOM_ID, mySeat: 2, seq: 0, timeControlLabel: '5 min', gameOver: null, pending: null, resyncing: false });
    expect(view.clock).toEqual({ enabled: true, incrementMs: 0, ms: [300_000, 300_000, 300_000], since: T0 });
    expect(viewFromRoom(new FakeMultiRoom().room(), null, T0)!.mySeat).toBeNull();
    expect(viewFromMatch(new FakeMultiRoom(undefined, { initialSeconds: 0, incrementSeconds: 0 }).match(0), T0)!.clock.enabled).toBe(false);
  });

  it.each([
    ['another variant', { variant: 'ffa' }],
    ['a position that is none', { position: 'x' }],
    ['a two-seat position', { position: '8/8/8/4,0K,3|8/8/8/4,1K,3 0 - - - 0' }],
    ['two clocks', { clocksMs: [1, 2] }],
    ['a negative clock', { clocksMs: [1, 2, -3] }],
    ['a seat without a name', { seats: [human(0, 'a'), human(1, 'b'), { seat: 2, kind: 'human', connected: true }] }],
    ['seats out of order', { seats: [human(1, 'a'), human(0, 'b'), human(2, 'c')] }],
    ['no time control', { timeControl: null }],
    ['a broken seq', { seq: 1.5 }],
    ['a seat that is not on the board', { seat: 3 }],
  ])('refuses %s', (_, broken) => {
    expect(viewFromMatch({ ...new FakeMultiRoom().match(0), ...broken } as never, T0)).toBeNull();
  });
});

describe('one multi_state after the other', () => {
  it('the next one is adopted, with its clocks, its move and its line in the list; the same one again changes nothing', () => {
    const room = new FakeMultiRoom();
    const start = open(room);
    const first = room.play('0g2-0g4', 4000);
    const { view, outcome } = applyMultiState(start, first, T0 + 5000);
    expect(outcome).toBe('applied');
    expect([view.seq, view.state.turn, texts(view.log), displayLastMove(view)?.from]).toEqual([1, 1, ['0g2-0g4'], 14]);
    expect(view.clock).toMatchObject({ ms: [296_000, 300_000, 300_000], since: T0 + 5000 });
    const again = applyMultiState(view, first, T0 + 9000);
    expect(again).toEqual({ view, outcome: 'old', resync: false });
    expect(again.view).toBe(view);
  });

  it('a gap asks for the room ONCE; another room\'s message is ignored', () => {
    const room = new FakeMultiRoom();
    const start = open(room);
    const [, second, third] = room.playAll('0g2-0g4 1c2-1c4 2c2-2c3');
    const gap = applyMultiState(start, second, T0);
    expect([gap.outcome, gap.resync, gap.view.resyncing, gap.view.seq]).toEqual(['gap', true, true, 0]);
    expect(applyMultiState(gap.view, third, T0)).toMatchObject({ outcome: 'gap', resync: false });
    expect(applyMultiState(start, { ...second, roomId: 'other' }, T0)).toEqual({ view: start, outcome: 'wrongRoom', resync: false });
  });

  it.each([[{ position: 'nonsense' }], [{ clocksMs: ['a'] }], [{ seq: '1' }]])('%o cannot be read: the room is asked for, nothing is thrown', (broken) => {
    const room = new FakeMultiRoom();
    const start = open(room);
    expect(applyMultiState(start, { ...room.play('0g2-0g4'), ...broken } as never, T0)).toMatchObject({ outcome: 'invalid', resync: true });
  });

  it('keeps the same move list as the local game: captures with their owner, a mate, the winner', () => {
    const room = new FakeMultiRoom();
    let local = newLocalGame(3, UNLIMITED, T0);
    let view = open(room, 1);
    for (const text of `${RED_MATED} ${BLUE_WINS}`.split(' ')) {
      local = playLocal(local, findMove(local.state, text)!, T0);
      view = take(view, room.play(text));
    }
    expect(view.log).toEqual(local.log);
    expect(view.state.out).toEqual([{ seat: 0, reason: 'checkmate' }, { seat: 2, reason: 'checkmate' }]);
  });

  it.each([
    ['clock', 'timeout', 'You ran out of time: the army is out and turns grey.'],
    ['resign', 'resignation', 'You resigned: the army is out and turns grey.'],
    ['abandon', 'resignation', 'You stayed away too long: the army is out and turns grey.'],
  ] as const)('a seat that goes out by %s: grey, in the list, and said once', (actor, reason, sentence) => {
    const room = new FakeMultiRoom();
    const view = take(open(room, 0), room.out(0, actor));
    expect(view.state.out).toEqual([{ seat: 0, reason }]);
    expect(texts(view.log)).toEqual(['0 eliminated']);
    expect(departureText(view)).toBe(sentence);
    expect([isLiveSeat(view), canMove(view, true)]).toEqual([false, false]);
  });
});

describe('the player\'s own move', () => {
  const setup = () => {
    const room = new FakeMultiRoom();
    const start = open(room);
    return { room, start, ...beginMove(start, moveOf(start, '0g2-0g4')) };
  };

  it('is shown at once, blocks the next one, and is settled by the snapshot', () => {
    const { room, start, view, id } = setup();
    expect(id).toBe(1);
    expect(wireMove(start, view.pending!.move)).toEqual({ roomId: ROOM_ID, move: '0g2-0g4' });
    expect([displayState(view).cells[14], displayState(view).cells[30]]).toEqual([0, start.state.cells[14]]);
    expect([view.state, displayState(view).turn, canMove(view, true)]).toEqual([start.state, 0, false]);
    expect(beginMove(view, moveOf(start, '0a2-0a3')).id).toBeNull();
    const settled = take(view, room.play('0g2-0g4'));
    expect([settled.pending, displayState(settled)]).toEqual([null, settled.state]);
    expect(settled.state.cells).toEqual(view.pending!.state.cells);
  });

  it('refused: the piece is back and the reason is kept; a late refusal of an older move takes nothing back', () => {
    const { start, view, id } = setup();
    const refused = moveRejected(view, id!, 'Illegal move.');
    expect(refused.rolledBack).toBe(true);
    expect([displayState(refused.view), refused.view.moveError]).toEqual([start.state, 'Illegal move.']);
    const second = beginMove(refused.view, moveOf(start, '0a2-0a3'));
    expect(second.id).toBe(2);
    expect(second.view.moveError).toBeNull();
    expect(moveRejected(second.view, 1, 'late')).toMatchObject({ rolledBack: false, view: { pending: { id: 2 } } });
  });

  it('nobody may move without a connection, while the room is being read, on another\'s turn, or watching', () => {
    const room = new FakeMultiRoom();
    const mine = open(room, 0);
    expect(canMove(mine, true)).toBe(true);
    expect(canMove(mine, false)).toBe(false);
    expect(canMove(beginResync(mine).view, true)).toBe(false);
    expect(canMove(open(room, 1), true)).toBe(false);
    expect(canMove(viewFromRoom(room.room(), null, T0)!, true)).toBe(false);
  });
});

describe('the whole room again', () => {
  it('a newer one replaces everything; the captured pieces and the list are rebuilt from the moves', () => {
    const room = new FakeMultiRoom();
    const start = open(room, 1);
    const live = take(start, ...room.playAll(RED_MATED));
    const { view, outcome } = adoptSnapshot(beginResync(start).view, room.room(), T0 + 60_000);
    expect(outcome).toBe('adopted');
    expect(view.log).toEqual(live.log);
    expect(view.lastMove).toEqual(live.lastMove);
    expect(view).toMatchObject({ seq: 9, resyncing: false, state: { turn: 1, out: [{ seat: 0, reason: 'checkmate' }] }, clock: { ms: [297_000, 297_000, 297_000], since: T0 + 60_000 } });
  });

  it('an older one only ends the wait; the same one keeps a move that is on its way; another room or a broken one is invalid', () => {
    const room = new FakeMultiRoom();
    const old = room.room();
    const view = take(open(room, 1), room.play('0g2-0g4'));
    expect(adoptSnapshot(beginResync(view).view, old, T0)).toEqual({ outcome: 'old', view });
    const moved = beginMove(view, moveOf(view, '1c2-1c4')).view;
    expect(adoptSnapshot(moved, room.room(), T0).view.pending).toBe(moved.pending);
    expect(adoptSnapshot(view, { ...room.room(), roomId: 'other' }, T0).outcome).toBe('invalid');
    expect(adoptSnapshot(view, null as never, T0).outcome).toBe('invalid');
  });

  it('eliminations without a move (a flag, a resignation on or out of turn) are found again in the list', () => {
    const room = new FakeMultiRoom();
    room.playAll('0g2-0g4 1c2-1c4');
    room.out(2, 'clock');
    room.playAll('0f2-0f4');
    const { log } = rebuildLog(room.log, room.state);
    expect(texts(log)).toEqual(['0g2-0g4', '1c2-1c4', '2 eliminated', '0f2-0f4']);
    room.out(0, 'resign'); // not its turn: Blue is alone
    expect(texts(rebuildLog(room.log, room.state).log)).toEqual(['0g2-0g4', '1c2-1c4', '2 eliminated', '0f2-0f4', '0 eliminated']);
  });

  it('a list the engine cannot follow is shown as the bare texts', () => {
    const state = new FakeMultiRoom().state;
    expect(rebuildLog([{ seat: 0, text: '0a1-0a8' }], state)).toEqual({ log: [{ kind: 'move', seat: 0, text: '0a1-0a8', captured: null }], lastMove: null });
  });
});

describe('the end', () => {
  const ended = () => {
    const room = new FakeMultiRoom();
    const view = take(open(room, 1), ...room.playAll(`${RED_MATED} ${BLUE_WINS}`));
    return { room, view };
  };

  it('puts the result on the board, once; what comes later is ignored', () => {
    const { room, view } = ended();
    const over = applyGameOver(view, room.over(), T0);
    expect(over.state.result).toEqual({ reason: 'lastStanding', winners: [1], places: [3, 1, 2] });
    expect([over.clock.enabled, onlineStatusText(over)]).toEqual([true, 'Game over — Blue wins']);
    expect(applyGameOver(over, { ...room.over(), winners: [2] }, T0)).toBe(over);
    expect(applyMultiState(over, { ...room.over(), seq: 99 } as never, T0).outcome).toBe('finished');
  });

  it('the game that ended while the player was away: the last position without clocks', () => {
    const { room } = ended();
    const over = applyGameOver(open(new FakeMultiRoom(), 1), room.over(), T0);
    expect([over.state.cells, over.clock.enabled]).toEqual([room.state.cells, false]);
  });

  it('abandoned = no result, no table; a payload that cannot be read changes nothing', () => {
    const room = new FakeMultiRoom();
    const view = open(room);
    const abandoned = applyGameOver(view, room.over(), T0);
    expect([abandoned.state.result, onlineStatusText(abandoned), abandoned.clock.enabled]).toEqual([null, 'Game abandoned — no result', false]);
    const { room: done, view: last } = ended();
    for (const broken of [{ reason: 'toString' }, { places: [] }, { winners: [] }, { winners: [0] }, { position: '' }, { roomId: 'x' }]) expect(applyGameOver(last, { ...done.over(), ...broken } as never, T0), JSON.stringify(broken)).toBe(last);
  });

  it('a draw: the players still in the game share first place (Q5)', () => {
    const room = new FakeMultiRoom(undefined, undefined, at('8/8/8/4,0K,3|8/8/8/3,2N,1K,3|8/8/8/4,2K,3 1 - - - 0'));
    const view = take(open(room, 1), room.play('1e1-1d1'));
    const over = applyGameOver(view, room.over(), T0);
    expect(over.state.result).toEqual({ reason: 'kingsOnly', winners: [0, 1, 2], places: [1, 1, 1] });
  });

  it('only bots left (Q9): the last human goes out and the bots share first place, for the player and for a spectator', () => {
    const bot = (seat: number) => ({ seat, kind: 'bot', name: 'Bot (Amateur)', elo: 1200, connected: true }) as const;
    const room = new FakeMultiRoom([human(0, 'ana'), bot(1), bot(2)]);
    const watching = viewFromRoom(room.room(), null, T0)!;
    const out = room.out(0, 'resign');
    for (const view of [open(room), watching]) {
      const over = applyGameOver(take(view, out), room.over(), T0);
      expect(over.state.result).toEqual({ reason: 'onlyBots', winners: [1, 2], places: [3, 1, 1] });
      expect(onlineStatusText(over)).toBe('Game over — draw: Blue & Yellow share first place');
    }
    expect(resultNote('onlyBots')).toBe('Only bots were left, so the game ended.');
  });
});

describe('the words', () => {
  it('whose turn it is', () => {
    const room = new FakeMultiRoom([human(0, 'ana'), human(1, 'ben'), { seat: 2, kind: 'bot', name: 'Bot (Amateur)', elo: 1200, connected: true }]);
    const start = open(room, 0);
    expect([onlineStatusText(start), playerNames(start)]).toEqual(['Your move', ['ana (you)', 'ben', 'Bot (Amateur)']]);
    const blue = take(start, room.play('0g2-0g4'));
    expect(onlineStatusText(blue)).toBe('Blue (ben) to move');
    expect(onlineStatusText(applySeatUpdate(blue, room.seatUpdate(1, { connected: false, graceMsLeft: 45_000 }), T0))).toBe('Blue (ben) is offline');
    expect(onlineStatusText(take(blue, room.play('1c2-1c4')))).toBe('Yellow (bot) is thinking…');
  });

  it('who is away, and for how long yet', () => {
    const away = { ...human(1, 'ben'), connected: false, graceMsLeft: 45_000 };
    expect([awayText(away, T0, T0), awayText(away, T0, T0 + 12_500), awayText(away, T0, T0 + 60_000)]).toEqual(['offline · 45s', 'offline · 33s', 'offline · 0s']);
    expect([awayText({ ...away, graceMsLeft: undefined }, T0, T0), awayText(human(1, 'ben'), T0, T0)]).toEqual(['offline', null]);
  });

  it('how long a word of a name a seat card shows: by the window and the seats, never under 6', () => {
    expect([320, 360, 412, 600].map((width) => cardWordLimit(width, 3))).toEqual([9, 11, 12, 19]);
    expect(cardWordLimit(200, 6)).toBe(6);
    // the small cards of the side panel of 5 and 6 players (command #97): its narrowest, a phone's, its widest
    expect([100, 260, 300, 360].map(gridWordLimit)).toEqual([6, 10, 11, 14]);
    // its sentences; the list of live games
    expect([100, 260, 300, 360].map(panelWordLimit)).toEqual([9, 16, 19, 24]);
    const seats = ['the_unbeatable_pawnstorm', 'exactly_eighteen_c'].map((name) => ({ name, kind: 'human' as const }));
    expect(describeMultiGame({ roomId: 'r', variant: 'fivePlayer', timeControlLabel: '10 min', seats })).toBe('the_unbeatable_pa… · exactly_eighteen_c');
  });

  it('the queue, the leave dialog, whose match it is', () => {
    expect(multiQueueText(null).title).toBe('Looking for a game…');
    expect(multiQueueText({ queued: 2, needed: 3 }).title).toBe('2 of 3 players');
    expect(multiQueueText({ queued: 4, needed: 6 }).title).toBe('4 of 6 players');
    for (const [needed, word] of [[3, 'three'], [5, 'five'], [6, 'six']] as const) expect(multiQueueText({ queued: 1, needed }).detail).toContain(`when ${word} players are here`);
    expect(['threePlayer', 'fivePlayer', 'sixPlayer'].map((variant) => multiVariantTitle(variant as never))).toEqual(['3 Player Chess', '5 Player Chess', '6 Player Chess']);
    expect([isMatchOf('sixPlayer', { variant: 'sixPlayer' }), isMatchOf('sixPlayer', { variant: 'fivePlayer' }), isMatchOf('fivePlayer', { variant: 'threePlayer' })]).toEqual([true, false, false]);
    expect(leaveMessage({ initialSeconds: 300 })).toContain('45s');
    expect(leaveMessage({ initialSeconds: 86_400 })).not.toContain('45s');
    expect([isMatchOf('threePlayer', { variant: 'threePlayer' }), isMatchOf('threePlayer', { variant: 'ffa' as never })]).toEqual([true, false]);
  });
});

describe('the answer to multi_rejoin', () => {
  it('the room, the result of a finished game, or why there is no game', () => {
    const room = new FakeMultiRoom();
    expect(classifyMultiRejoinAck(room.rejoin(1))).toEqual({ kind: 'state', state: { ...room.room(), seat: 1 } });
    expect(classifyMultiRejoinAck({ ok: true, finished: true, gameOver: room.over() })).toEqual({ kind: 'finished', gameOver: room.over() });
    expect(classifyMultiRejoinAck({ ok: false, error: 'This game is no longer available.' })).toEqual({ kind: 'unavailable', error: 'This game is no longer available.' });
    for (const broken of [undefined, 5, { ok: true }, { ok: false }]) expect(classifyMultiRejoinAck(broken as never)).toEqual({ kind: 'unavailable', error: 'Unexpected reply from the server.' });
  });
});
