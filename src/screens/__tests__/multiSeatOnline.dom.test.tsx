import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEAT_GAME_CHIPS } from '../../../scripts/android/lib/chipRow.mjs';
import AppAlertHost from '../../components/AppAlert';
import { cellOf, fireTouch } from '../../test/domKit';
import { FakeBugSocket } from '../../test/fakeBugSocket';
import { FakeMultiRoom, ROOM_ID, TOKEN, friendRoom, human } from '../../test/fakeMultiRoom';
import type { TimeControl } from '../../types/timeControl';
import ChallengeScreen from '../ChallengeScreen';
import FourPlayerRoomScreen, { type MultiSeatRoomMode } from '../FourPlayerRoomScreen';
import MultiSeatMatchmakingScreen from '../MultiSeatMatchmakingScreen';
import MultiSeatOnlineGameScreen from '../MultiSeatOnlineGameScreen';
import OnlineTimeControlSelectScreen from '../OnlineTimeControlSelectScreen';
import PlayModeSelectScreen from '../PlayModeSelectScreen';
import SpectateListScreen from '../SpectateListScreen';

/**
 * ONLINE 3 PLAYER CHESS, RENDERED (command #93): the way in (chips, queue, friend room, join by code, spectate list, "Return to your game"), and the game screen as a player and as a spectator. The
 * real screens, engine, session and touch layer on fake timers; the socket is a fake and the server is test/fakeMultiRoom.ts, so what is on screen is compared with the engine's own payloads.
 */
const fake = vi.hoisted(() => ({ socket: null as unknown, disconnects: 0 }));
vi.mock('../../api/socket', () => ({ connectSocket: () => fake.socket, disconnectSocket: () => void fake.disconnects++ }));
vi.mock('@sentry/react-native', () => ({ addBreadcrumb: () => undefined }));
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => undefined }));

const FIVE: TimeControl = { id: 'blitz-5', label: '5 min', initialSeconds: 300, incrementSeconds: 0, category: 'blitz' };
const BOARD = { left: 13, top: 200 };
const PREMOVE_COLOR = '#8ec5ff';

let socket: FakeBugSocket;
let room: FakeMultiRoom;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
  socket = new FakeBugSocket();
  fake.socket = socket;
  fake.disconnects = 0;
  room = new FakeMultiRoom([human(0, 'ana'), human(1, 'ben'), { seat: 2, kind: 'bot', name: 'Bot (Amateur)', elo: 1200, connected: true }]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const fire = (event: string, payload?: unknown) => act(() => socket.fire(event, payload));
const answer = (event: string, ack: unknown) => act(() => void socket.answer(event, ack));
const silence = (event: string) => act(() => socket.silence(event));
const disconnect = () => {
  socket.connected = false;
  fire('disconnect');
};
const reconnect = () => {
  socket.connected = true;
  act(() => socket.fireManager('reconnect'));
};
const passes = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const text = (id: string) => screen.queryByTestId(id)?.textContent ?? null;
const click = (id: string) => fireEvent.click(screen.getByTestId(id));
const press = (label: string) => fireEvent.click(screen.getByText(label));

// --- The board, by the finger (as multiSeatMixed.dom.test.tsx) ---------------------------------------------------------------------------------------------
const board = (): HTMLElement => {
  const element = screen.getByTestId('multi-seat-board');
  Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => ({ left: BOARD.left, top: BOARD.top }) });
  return element;
};
const nameIndex = (name: string): number => Number(name[0]) * 32 + (Number(name[2]) - 1) * 8 + 'abcdefgh'.indexOf(name[1]);
const polygons = () => Array.from(board().querySelector('[data-svg="Svg"]')!.querySelectorAll('[data-svg="Polygon"]'), (el) => JSON.parse(el.getAttribute('data-props')!) as { points: string; fill: string });
const pageOf = (name: string) => {
  const corners = polygons()[nameIndex(name)].points.split(' ').map((pair) => pair.split(',').map(Number));
  return { x: BOARD.left + corners.reduce((sum, [x]) => sum + x, 0) / corners.length, y: BOARD.top + corners.reduce((sum, [, y]) => sum + y, 0) / corners.length };
};
function tap(...names: string[]): void {
  for (const name of names) for (const type of ['touchstart', 'touchend'] as const) fireTouch(type, board(), [{ id: 0, ...pageOf(name) }]);
}
const lowest = () => [0, 1, 2].reduce((low, seat) => (pageOf(`${seat}e1`).y > pageOf(`${low}e1`).y ? seat : low));
const pieceOn = (name: string) => cellOf(name).querySelector('[data-seat-piece]')?.getAttribute('data-seat-piece') ?? null;
const premoved = () => polygons().filter(({ fill }) => fill === PREMOVE_COLOR).length;

type PlayerProps = Extract<ComponentProps<typeof MultiSeatOnlineGameScreen>, { match: unknown }>;
function play(seat = 0, props: Partial<PlayerProps> = {}) {
  const calls = { onExit: vi.fn(), onPlayAgain: vi.fn(), onGameEnded: vi.fn() };
  render(
    <>
      <MultiSeatOnlineGameScreen authToken="t" match={room.match(seat)} resume={false} {...calls} {...props} />
      <AppAlertHost />
    </>,
  );
  // a fresh game reads the room once, for what was sent while the screen was opening (command #97d): here that was nothing
  if (!props.match && !props.resume) answer('multi_rejoin', room.rejoin(seat));
  return calls;
}
function watch() {
  const onExit = vi.fn();
  const utils = render(<MultiSeatOnlineGameScreen authToken={null} watch={ROOM_ID} onExit={onExit} />);
  answer('multi_spectate_game', { ok: true, state: room.room() });
  return { ...utils, onExit };
}

describe('the way in', () => {
  it('both pickers list 3, 5 and 6 Player Chess right after the 2-player variants, then the 4 Player ones (commands #93b, #97)', () => {
    const lastEight = () => {
      const chips = [...document.querySelectorAll('[aria-selected]')].map((chip) => chip.getAttribute('aria-label'));
      return chips.slice(chips.indexOf('Classic')).slice(-8);
    };
    const wanted = ['Capablanca Random', '3 Player Chess', '5 Player Chess', '6 Player Chess', '4 Player Chess', '4 Player Giveaway', 'Chaturaji', 'Crazy Bughouse'];
    const first = render(<OnlineTimeControlSelectScreen onSelect={vi.fn()} onBack={() => undefined} />);
    expect(lastEight()).toEqual(wanted);
    expect(SEAT_GAME_CHIPS).toEqual(wanted.slice(1)); // what the phone's scenario looks for
    first.unmount();

    render(<ChallengeScreen authToken="t" onMatchFound={vi.fn()} onFriendRoom={vi.fn()} onSetupChessPaired={vi.fn()} onBack={vi.fn()} />);
    press('Create Challenge');
    expect(lastEight()).toEqual(wanted);
  });

  it.each([
    ['3 Player Chess', 'threePlayerChess', 'threePlayer'],
    ['5 Player Chess', 'fivePlayerChess', 'fivePlayer'],
    ['6 Player Chess', 'sixPlayerChess', 'sixPlayer'],
  ])('Quick Match and Challenge a Friend offer the chip %s beside the 4 Player games; the game and its time control go on', (label, game, variant) => {
    const onSelect = vi.fn();
    const first = render(<OnlineTimeControlSelectScreen onSelect={onSelect} onBack={() => undefined} />);
    fireEvent.click(screen.getByLabelText(label));
    press('5 min');
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ initialSeconds: 300, incrementSeconds: 0 }), game);
    first.unmount();

    const onFriendRoom = vi.fn();
    render(<ChallengeScreen authToken="t" onMatchFound={vi.fn()} onFriendRoom={onFriendRoom} onSetupChessPaired={vi.fn()} onBack={vi.fn()} />);
    press('Create Challenge');
    fireEvent.click(screen.getByLabelText(label));
    press('5 min');
    expect(onFriendRoom).toHaveBeenCalledWith({ kind: 'createMulti', variant, timeControl: expect.objectContaining({ initialSeconds: 300 }) });
    expect(socket.asked).toEqual([]); // no 2-player challenge is made
  });

  it('Join by Code finds a 3 Player Chess room after the other kinds', async () => {
    const onFriendRoom = vi.fn();
    render(<ChallengeScreen authToken="t" onMatchFound={vi.fn()} onFriendRoom={onFriendRoom} onSetupChessPaired={vi.fn()} onBack={vi.fn()} />);
    press('Join by Code');
    fireEvent.change(screen.getByPlaceholderText('ABC123'), { target: { value: 'K7M2PQ' } });
    press('Join');
    const joined = friendRoom({ youAre: 'friend', members: ['ana', 'ben'] });
    for (const event of ['join_challenge', 'bug_room_join', 'four_room_join']) await act(async () => void socket.answer(event, { ok: false, error: 'That code was not found or has expired.' }));
    await act(async () => void socket.answer('multi_room_join', { ok: true, room: joined }));
    expect(onFriendRoom).toHaveBeenCalledWith({ kind: 'joinedMulti', room: joined });
  });

  it('Spectate lists the games of three under their own name', () => {
    const onWatch = vi.fn();
    render(<SpectateListScreen authToken={null} onWatch={vi.fn()} onWatchFour={vi.fn()} onWatchMultiSeat={onWatch} onBack={vi.fn()} />);
    const game = { roomId: ROOM_ID, variant: 'threePlayer', timeControlLabel: '5 min', seats: room.seats.map(({ name, kind }) => ({ name, kind })) };
    answer('list_active_games', { ok: true, games: [] });
    for (const event of ['four_list_active_games', 'bug_list_active_games']) silence(event);
    answer('multi_list_active_games', { ok: true, games: [game] });
    expect(screen.getByText('3 Player Chess')).toBeTruthy();
    press('ana · ben · Bot (Amateur)');
    expect(onWatch).toHaveBeenCalledWith(game);
  });

  it('the Play menu offers the way back to a game that was left', () => {
    const onResume = vi.fn();
    for (const [multiSeatResumeVariant, title] of [['threePlayer', '3 Player Chess'], ['fivePlayer', '5 Player Chess'], ['sixPlayer', '6 Player Chess']]) {
      const props = { onMultiSeatResume: onResume, multiSeatResumeVariant, authUser: null } as unknown as ComponentProps<typeof PlayModeSelectScreen>;
      const { unmount } = render(<PlayModeSelectScreen {...props} />);
      expect(text('multi-seat-resume')).toContain(title);
      click('multi-seat-resume');
      unmount();
    }
    expect(onResume).toHaveBeenCalledTimes(3);
  });
});

describe('the queue', () => {
  const queue = (findSavedGame?: () => Promise<null>) => {
    const calls = { onMatchFound: vi.fn(), onCancel: vi.fn() };
    return { ...calls, ...render(<MultiSeatMatchmakingScreen variant="threePlayer" authToken="t" timeControl={FIVE} findSavedGame={findSavedGame} {...calls} />) };
  };

  it('asks for the game and the control, says how many are here, and hands the match over without leaving the queue', () => {
    const { onMatchFound, unmount } = queue();
    expect(socket.pending('multi_join_queue')).toMatchObject([{ ms: 6000, payload: { variant: 'threePlayer', timeControl: { initialSeconds: 300, incrementSeconds: 0 }, timeControlLabel: '5 min' } }]);
    answer('multi_join_queue', { ok: true });
    fire('multi_queue_update', { queued: 2, needed: 3 });
    expect(text('multi-queue-title')).toBe('2 of 3 players');
    const match = room.match(1);
    fire('multi_match_found', match);
    expect(onMatchFound).toHaveBeenCalledWith(match);
    unmount();
    expect(socket.plain).toEqual([]);
  });

  it('joins again after a lost connection; Cancel leaves the queue and the connection', () => {
    const { onCancel } = queue();
    answer('multi_join_queue', { ok: true });
    disconnect();
    reconnect();
    expect(socket.pending('multi_join_queue')).toHaveLength(1);
    press('Cancel');
    expect(socket.plain.map(({ event }) => event)).toEqual(['multi_leave_queue']);
    expect([fake.disconnects, onCancel.mock.calls.length]).toEqual([1, 1]);
  });

  it('a refusal and a silent server are said, not waited for; another game is not played', () => {
    const first = queue();
    answer('multi_join_queue', { ok: false, error: 'Finish your current game first.' });
    expect(screen.getByText('Finish your current game first.')).toBeTruthy();
    first.unmount();
    const second = queue();
    silence('multi_join_queue');
    expect(screen.getByText(/The server did not answer/)).toBeTruthy();
    fire('multi_match_found', { ...room.match(0), variant: 'fivePlayer' });
    expect(second.onMatchFound).not.toHaveBeenCalled();
    expect(socket.plain.at(-1)).toEqual({ event: 'multi_resign', args: [{ roomId: ROOM_ID }] });
  });
});

describe('the friend room', () => {
  const open = (mode: MultiSeatRoomMode) => {
    const onMatchFound = vi.fn();
    const onExit = vi.fn();
    render(<FourPlayerRoomScreen authToken="t" mode={mode} onMatchFound={onMatchFound} onExit={onExit} />);
    return { onMatchFound, onExit };
  };
  const slots = () => [1, 2, 3, 4].map((n) => text(`four-room-slot-${n}`));

  it('the host opens it: three seats, bots in the empty ones, Start with one friend, and the game begins', () => {
    const { onMatchFound } = open({ kind: 'create', variant: 'threePlayer', timeControl: { initialSeconds: 300, incrementSeconds: 0 } });
    expect(socket.pending('multi_room_create')).toMatchObject([{ ms: 6000, payload: { variant: 'threePlayer', timeControl: { initialSeconds: 300, incrementSeconds: 0 } } }]);
    answer('multi_room_create', { ok: true, room: friendRoom() });
    expect(text('four-room-headline')).toBe('3 Player Chess · 5 min - send your code to up to two friends.');
    expect(slots()).toEqual(['ana (you, host)', 'Bot fills this seat', 'Bot fills this seat', null]);
    fire('multi_room_update', friendRoom({ members: ['ana', 'ben'] }));
    expect([slots(), text('four-room-start')]).toEqual([['ana (you, host)', 'ben', 'Bot fills this seat', null], 'Start - 1 bot fills the empty seat']);
    click('four-room-start');
    answer('multi_room_start', { ok: true, outcome: 'started' });
    const match = room.match(0);
    fire('multi_match_found', match);
    expect(onMatchFound).toHaveBeenCalledWith(match);
  });

  it('a friend sees the same seats, hears the host closing it, and leaves with the room\'s own event', () => {
    open({ kind: 'joined', room: friendRoom({ youAre: 'friend', members: ['ana', 'ben'] }) });
    expect(text('four-room-headline')).toBe("3 Player Chess · 5 min - you joined ana's room.");
    click('four-room-leave');
    expect(socket.plain).toEqual([{ event: 'multi_room_leave', args: [{}] }]);
    cleanup();
    open({ kind: 'joined', room: friendRoom({ youAre: 'friend', members: ['ana', 'ben'] }) });
    fire('multi_room_closed', { reason: 'hostLeft' });
    expect(text('four-room-closed')).toBe('The host closed the room.');
  });
});

describe('a player', () => {
  it.each([0, 1, 2])('sits at the bottom (seat %i), with every name, clock and the state of the game', (seat) => {
    room = new FakeMultiRoom();
    play(seat);
    expect(lowest()).toBe(seat);
    expect([0, 1, 2].map((one) => text(`seat-player-${one}`))).toEqual(['ana', 'ben', 'cy'].map((name, one) => (one === seat ? `${name} (you)` : name)));
    expect([0, 1, 2].map((one) => text(`seat-time-${one}`))).toEqual(['5:00', '5:00', '5:00']);
    expect(text('game-status')).toBe(seat === 0 ? 'Your move' : 'Red (ana) to move');
    expect(screen.queryByText('Rotate')).toBeNull();
    expect(screen.queryByText(/draw/i)).toBeNull(); // no draw offers, as in 4 Player
  });

  it('Red moved while this screen was opening (command #97d: the game stood still for good): the move is on the board, it is my turn, and I can play', () => {
    const match = room.match(1);
    room.play('0a2-0a3');
    play(1, { match });
    expect([pieceOn('0a3'), text('game-status')]).toEqual([null, 'Red (ana) to move']);
    answer('multi_rejoin', room.rejoin(1));
    expect([pieceOn('0a2'), pieceOn('0a3'), text('game-status')]).toEqual([null, '0:p', 'Your move']);
    tap('1e2', '1e4');
    expect(socket.pending('multi_make_move')).toMatchObject([{ payload: { roomId: ROOM_ID, move: '1e2-1e4' } }]);
  });

  it('a move is on the board at once and sent; the others answer; only the running clock runs', () => {
    play(0);
    tap('0g2', '0g4');
    expect([pieceOn('0g2'), pieceOn('0g4')]).toEqual([null, '0:p']);
    expect(socket.pending('multi_make_move')).toMatchObject([{ payload: { roomId: ROOM_ID, move: '0g2-0g4' } }]);
    fire('multi_state', room.play('0g2-0g4', 3000));
    expect([text('game-status'), text('seat-time-0')]).toEqual(['Blue (ben) to move', '4:57']);
    passes(2000);
    expect([0, 1, 2].map((seat) => text(`seat-time-${seat}`))).toEqual(['4:57', '4:58', '5:00']);
    fire('multi_state', room.play('1c2-1c4', 2000));
    expect([pieceOn('1c4'), text('game-status')]).toEqual(['1:p', 'Yellow (bot) is thinking…']);
    tap('0f2', '0f4');
    expect(socket.pending('multi_make_move')).toHaveLength(1); // not our turn: that was a premove
  });

  it('a refused move goes back with the reason; the same move can be tried again', () => {
    play(0);
    tap('0g2', '0g4');
    answer('multi_make_move', { ok: false, error: 'It is not your turn.' });
    expect([pieceOn('0g2'), pieceOn('0g4'), text('move-error')]).toEqual(['0:p', null, 'It is not your turn.']);
    tap('0g2', '0g4');
    expect(socket.pending('multi_make_move')).toHaveLength(1);
    expect(text('move-error')).toBeNull();
  });

  it('a premove waits, is shown, and is sent when the turn is back; Cancel takes it away', () => {
    play(0);
    fire('multi_state', room.play('0g2-0g4'));
    tap('0f2', '0f4');
    expect([premoved(), text('premove-queued')]).toEqual([2, 'Premove queued: 0f2-0f4Cancel']);
    fireEvent.click(screen.getByLabelText('Cancel premove'));
    expect(premoved()).toBe(0);
    tap('0f2', '0f4');
    fire('multi_state', room.play('1c2-1c4'));
    expect(socket.pending('multi_make_move')).toHaveLength(0);
    fire('multi_state', room.play('2c2-2c3'));
    expect(socket.pending('multi_make_move')).toMatchObject([{ payload: { move: '0f2-0f4' } }]);
    expect(pieceOn('0f4')).toBe('0:p');
  });

  it('a player who is away: how long is left; then the army is out, grey, and it is said', () => {
    play(0);
    fire('multi_state', room.play('0g2-0g4'));
    fire('multi_seat_update', room.seatUpdate(1, { connected: false, graceMsLeft: 45_000 }));
    passes(5000);
    expect([text('seat-away-1'), text('game-status')]).toEqual(['offline · 40s', 'Blue (ben) is offline']);
    fire('multi_state', room.out(1, 'abandon'));
    expect(text('departure')).toBe('Blue (ben) stayed away too long: the army is out and turns grey.');
    expect([text('seat-status-1'), text('seat-away-1')]).toEqual(['eliminated: resigned', null]);
  });

  it('Resign asks first, waits for a connection that holds the seat, and is sent again when it was lost', () => {
    play(0);
    press('Resign');
    expect(socket.pending('multi_resign')).toHaveLength(0);
    const confirm = () => fireEvent.click(screen.getAllByText('Resign').at(-1)!);
    disconnect();
    confirm();
    expect([socket.pending('multi_resign').length, text('resign-note')]).toEqual([0, 'No connection right now: your resignation is sent as soon as it is back.']);
    passes(20_000);
    expect(text('resign-note')).not.toBeNull(); // it stays while it is true
    reconnect();
    answer('multi_rejoin', room.rejoin(0));
    expect(socket.pending('multi_resign')).toHaveLength(1);
    silence('multi_resign');
    answer('multi_rejoin', room.rejoin(0));
    expect(socket.pending('multi_resign')).toHaveLength(1);
    fire('multi_state', room.out(0, 'resign'));
    answer('multi_resign', { ok: true });
    expect([text('resign-note'), text('departure'), text('seat-status-0')]).toEqual([null, 'You resigned: the army is out and turns grey.', 'eliminated: resigned']);
  });

  it('the result: the table with places, the record is forgotten, Play again and Back to menu', () => {
    const { onGameEnded, onPlayAgain, onExit } = play(0);
    fire('multi_state', room.out(1, 'clock'));
    fire('multi_state', room.out(2, 'resign'));
    expect(onGameEnded).not.toHaveBeenCalled();
    fire('multi_game_over', room.over());
    expect(text('game-status')).toBe('Game over — Red wins');
    expect([0, 1, 2].map((seat) => text(`result-row-${seat}`))).toEqual(['1.Red (ana (you))winner', '3.Blue (ben)eliminated first: out of time', '2.Yellow (Bot (Amateur))eliminated second: resigned']);
    expect(onGameEnded).toHaveBeenCalledTimes(1);
    click('play-again');
    click('back-to-menu');
    expect([onPlayAgain.mock.calls.length, onExit.mock.calls]).toEqual([1, [[false]]]);
  });

  it('leaving a live game asks and keeps it resumable; a player who is out just leaves', () => {
    const { onExit } = play(0);
    press('‹ Menu');
    expect(screen.getByText(/Come back within 45s/)).toBeTruthy();
    press('Leave');
    expect([onExit.mock.calls, fake.disconnects]).toEqual([[[true]], 1]);
    fire('multi_state', room.out(0, 'resign'));
    press('‹ Menu');
    expect(onExit).toHaveBeenLastCalledWith(false);
  });

  it('the chat: the others\' lines are counted until it is opened, and mine are sent', () => {
    play(0);
    fire('multi_chat_message', { fromSeat: 1, name: 'ben', text: 'good luck', sentAt: 1 });
    press('Chat (1)');
    expect(document.body.textContent).toContain('ben: good luck');
    expect(screen.queryByText('Chat (1)')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Message the table...'), { target: { value: 'you too' } });
    press('Send');
    expect(socket.pending('multi_send_chat')).toMatchObject([{ payload: { roomId: ROOM_ID, text: 'you too' } }]);
  });
});

describe('coming back', () => {
  it('after an app restart: nothing can be played until the server answers; then board, moves, clocks and captured pieces are the server\'s', () => {
    const saved = room.match(0);
    room.playAll('0b1-0a3 1g2-1g4 2b1-2c3 0a3-1g4');
    play(0, { match: saved, resume: true });
    expect(text('connection-lost')).not.toBeNull();
    tap('0a2', '0a3');
    expect(socket.pending('multi_make_move')).toHaveLength(0);
    expect(socket.pending('multi_rejoin')).toMatchObject([{ payload: { roomId: ROOM_ID, playerToken: TOKEN } }]);
    answer('multi_rejoin', room.rejoin(0));
    expect(text('connection-lost')).toBeNull();
    for (const [name, piece] of [['1g4', '0:n'], ['2c3', '2:n'], ['0b1', null], ['1g2', null]] as const) expect(pieceOn(name), name).toBe(piece);
    expect(text('move-list')).toContain('N0a3x1g4');
    expect(screen.getByTestId('seat-0').getAttribute('aria-label')).toContain(', captured Blue pawn');
    expect([0, 1, 2].map((seat) => text(`seat-time-${seat}`))).toEqual(['4:58', '4:59', '4:59']);
    expect(text('game-status')).toBe('Blue (ben) to move');
  });

  it('a game the server no longer has: said, the record is forgotten, and Menu leaves at once', () => {
    const { onExit, onGameEnded } = play(0, { resume: true });
    answer('multi_rejoin', { ok: false, error: 'This game is no longer available.' });
    expect(text('online-problem')).toBe('This game is no longer available.');
    press('‹ Menu');
    expect([onGameEnded.mock.calls.length, onExit.mock.calls]).toEqual([1, [[false]]]);
  });

  it('opened on another device: this one leaves without touching the shared record', () => {
    const { onExit } = play(0);
    fire('multi_seat_taken_over', { roomId: ROOM_ID });
    press('‹ Menu');
    expect(onExit.mock.calls).toEqual([[false, 'seatTakenOver']]);
  });
});

describe('a spectator', () => {
  it('sees every name and clock, turns the board, and can move nothing', () => {
    watch();
    expect([0, 1, 2].map((seat) => text(`seat-player-${seat}`))).toEqual(['ana', 'ben', 'Bot (Amateur)']);
    expect([0, 1, 2].map((seat) => text(`seat-time-${seat}`))).toEqual(['5:00', '5:00', '5:00']);
    expect(lowest()).toBe(0);
    press('Rotate');
    expect(lowest()).toBe(1);
    tap('0g2', '0g4');
    expect(pieceOn('0g4')).toBeNull();
    expect(socket.asked).toEqual([]);
    expect(screen.queryByText('Resign')).toBeNull();
    fire('multi_state', room.play('0g2-0g4'));
    expect([pieceOn('0g4'), text('game-status')]).toEqual(['0:p', 'Blue (ben) to move']);
  });

  it('reads the chat, sees the end, and stops watching when it leaves', () => {
    const { onExit, unmount } = watch();
    press('Chat');
    expect(screen.queryByPlaceholderText('Message the table...')).toBeNull();
    fire('multi_game_over', room.over());
    expect(text('game-status')).toBe('Game abandoned — no result');
    expect(screen.queryByTestId('play-again')).toBeNull();
    press('‹ Back');
    expect(onExit).toHaveBeenCalledTimes(1);
    unmount();
    expect([socket.plain.map(({ event }) => event), fake.disconnects]).toEqual([['multi_stop_spectating'], 1]);
  });

  it('a game that is over already says so instead of loading for ever', () => {
    render(<MultiSeatOnlineGameScreen authToken={null} watch={ROOM_ID} onExit={() => undefined} />);
    expect(text('online-problem')).toBe('Loading…');
    answer('multi_spectate_game', { ok: false, error: 'This game is no longer available.' });
    expect(text('online-problem')).toBe('This game is no longer available.');
  });
});
