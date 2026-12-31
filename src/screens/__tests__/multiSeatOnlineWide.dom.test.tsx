import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import * as ScreenOrientation from 'expo-screen-orientation';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppAlertHost from '../../components/AppAlert';
import { MULTI_SEAT_COLORS } from '../../logic/multiSeatBoardView';
import { cellOf, fireTouch, setWindowSize, type FakeTouch } from '../../test/domKit';
import { FakeBugSocket } from '../../test/fakeBugSocket';
import { FakeMultiRoom, ROOM_ID, TOKEN, friendRoom, human } from '../../test/fakeMultiRoom';
import type { MultiSeatInfo } from '../../logic/multiSeatWire';
import type { TimeControl } from '../../types/timeControl';
import FourPlayerRoomScreen from '../FourPlayerRoomScreen';
import MultiSeatMatchmakingScreen from '../MultiSeatMatchmakingScreen';
import MultiSeatOnlineGameScreen from '../MultiSeatOnlineGameScreen';
import SpectateListScreen from '../SpectateListScreen';

/**
 * ONLINE 5 AND 6 PLAYER CHESS, RENDERED (command #97): the queue and the friend room with as many seats, and the game in LANDSCAPE with its zoom, as a player and as a spectator. What the three games
 * share is tested with three seats (multiSeatOnline.dom.test.tsx); here is what the wide layout adds. The real screens, engine, session and touch layer on fake timers; the server is
 * test/fakeMultiRoom.ts. A finger goes where the board DRAWS a cell now, so a tap on a zoomed board that reached another cell would fail here.
 */
const fake = vi.hoisted(() => ({ socket: null as unknown, disconnects: 0 }));
vi.mock('../../api/socket', () => ({ connectSocket: () => fake.socket, disconnectSocket: () => void fake.disconnects++ }));
vi.mock('@sentry/react-native', () => ({ addBreadcrumb: () => undefined }));
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => undefined }));

const FIVE: TimeControl = { id: 'blitz-5', label: '5 min', initialSeconds: 300, incrementSeconds: 0, category: 'blitz' };
const FRAME = { left: 60, top: 8 };
const LANDSCAPE = 5;
const PORTRAIT_UP = 3;
const PREMOVE_COLOR = '#8ec5ff';
const NAMES = ['ana', 'ben', 'cy', 'dan', 'eve', 'fay'];
const COLORS = ['Red', 'Blue', 'Yellow', 'Green', 'Purple', 'Cyan'];
const people = (seats: number): MultiSeatInfo[] => NAMES.slice(0, seats).map((name, seat) => human(seat, name));

let socket: FakeBugSocket;
let room: FakeMultiRoom;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
  vi.mocked(ScreenOrientation.lockAsync).mockClear();
  setWindowSize(800, 360);
  socket = new FakeBugSocket();
  fake.socket = socket;
  fake.disconnects = 0;
  room = new FakeMultiRoom(people(6));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const fire = (event: string, payload?: unknown) => act(() => socket.fire(event, payload));
const answer = (event: string, ack: unknown) => act(() => void socket.answer(event, ack));
const silence = (event: string) => act(() => socket.silence(event));
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const locks = () => vi.mocked(ScreenOrientation.lockAsync).mock.calls.map(([lock]) => lock);
const text = (id: string) => screen.queryByTestId(id)?.textContent ?? null;
const press = (label: string) => fireEvent.click(screen.getByText(label));
const pressLabel = (label: string) => fireEvent.click(screen.getByLabelText(label));

// --- The board in its frame, by the finger (as multiSeatWide.dom.test.tsx) ---------------------------------------------------------------------------------
const surface = (): HTMLElement => {
  const element = screen.queryByTestId('multi-seat-surface') ?? screen.getByTestId('multi-seat-board');
  Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => ({ left: FRAME.left, top: FRAME.top }) });
  return element;
};
const px = (value: string): number => Number(value.replace('px', ''));
/** Where the board lies in the frame, and how large it is: the camera, as drawn. */
const camera = () => {
  const { left, top, width, height } = screen.getByTestId('multi-seat-content').style;
  return { left: px(left), top: px(top), width: px(width), height: px(height) };
};
const nameIndex = (name: string): number => Number(name[0]) * 32 + (Number(name[2]) - 1) * 8 + 'abcdefgh'.indexOf(name[1]);
const polygons = () =>
  Array.from(screen.getByTestId('multi-seat-content').querySelector('[data-svg="Svg"]')!.querySelectorAll('[data-svg="Polygon"]'), (el) => JSON.parse(el.getAttribute('data-props')!) as { points: string; fill: string });
function inFrame(name: string): { x: number; y: number } {
  const corners = polygons()[nameIndex(name)].points.split(' ').map((pair) => pair.split(',').map(Number));
  const { left, top } = camera();
  return { x: left + corners.reduce((sum, [x]) => sum + x, 0) / 4, y: top + corners.reduce((sum, [, y]) => sum + y, 0) / 4 };
}
const finger = ({ x, y }: { x: number; y: number }): FakeTouch => ({ id: 0, x: FRAME.left + x, y: FRAME.top + y, locationX: x, locationY: y });
function tap(...names: string[]): void {
  for (const name of names) for (const type of ['touchstart', 'touchend'] as const) fireTouch(type, surface(), [finger(inFrame(name))]);
}
const pieceOn = (name: string) => cellOf(name).querySelector('[data-seat-piece]')?.getAttribute('data-seat-piece') ?? null;
const premoved = () => polygons().filter(({ fill }) => fill === PREMOVE_COLOR).length;
const lowest = (seats: number) => Array.from({ length: seats }, (_, seat) => seat).reduce((low, seat) => (inFrame(`${seat}e1`).y > inFrame(`${low}e1`).y ? seat : low));

type PlayerProps = Extract<ComponentProps<typeof MultiSeatOnlineGameScreen>, { match: unknown }>;
function play(seat = 0, props: Partial<PlayerProps> = {}) {
  const calls = { onExit: vi.fn(), onPlayAgain: vi.fn(), onGameEnded: vi.fn() };
  const { unmount } = render(
    <>
      <MultiSeatOnlineGameScreen authToken="t" match={room.match(seat)} resume={false} {...calls} {...props} />
      <AppAlertHost />
    </>,
  );
  // a fresh game reads the room once, for what was sent while the screen was opening (command #97d): here that was nothing
  if (!props.match && !props.resume) answer('multi_rejoin', room.rejoin(seat));
  return { ...calls, unmount };
}

describe('the queue and the friend room', () => {
  it.each([['fivePlayer', '5 Player Chess', 5], ['sixPlayer', '6 Player Chess', 6]] as const)('%s: the queue asks for its own game, counts to its own number and takes no other match', (variant, title, seats) => {
    const calls = { onMatchFound: vi.fn(), onCancel: vi.fn() };
    render(<MultiSeatMatchmakingScreen variant={variant} authToken="t" timeControl={FIVE} {...calls} />);
    expect(screen.getByText(`${title} · 5 min`)).toBeTruthy();
    expect(socket.pending('multi_join_queue')).toMatchObject([{ payload: { variant } }]);
    answer('multi_join_queue', { ok: true });
    fire('multi_queue_update', { queued: 2, needed: seats });
    expect(text('multi-queue-title')).toBe(`2 of ${seats} players`);
    room = new FakeMultiRoom(people(seats));
    fire('multi_match_found', room.match(seats - 1));
    expect(calls.onMatchFound).toHaveBeenCalledTimes(1);
    fire('multi_match_found', { ...room.match(0), variant: 'threePlayer' });
    expect(calls.onMatchFound).toHaveBeenCalledTimes(1);
    expect(socket.plain.at(-1)).toEqual({ event: 'multi_resign', args: [{ roomId: ROOM_ID }] });
  });

  it('a server that does not know the game yet is named with the game', () => {
    render(<MultiSeatMatchmakingScreen variant="sixPlayer" authToken="t" timeControl={FIVE} onMatchFound={vi.fn()} onCancel={vi.fn()} />);
    silence('multi_join_queue');
    expect(screen.getByText('The server did not answer. Online 6 Player Chess may not be available on this server yet.')).toBeTruthy();
  });

  it('the room of six: a line for every seat, bots in the empty ones, and the match goes on', () => {
    const onMatchFound = vi.fn();
    const slots = () => [1, 2, 3, 4, 5, 6, 7].map((n) => text(`four-room-slot-${n}`));
    const BOT = 'Bot fills this seat';
    render(<FourPlayerRoomScreen authToken="t" mode={{ kind: 'create', variant: 'sixPlayer', timeControl: { initialSeconds: 300, incrementSeconds: 0 } }} onMatchFound={onMatchFound} onExit={vi.fn()} />);
    expect(socket.pending('multi_room_create')).toMatchObject([{ payload: { variant: 'sixPlayer' } }]);
    const six = { variant: 'sixPlayer', maxMembers: 6 } as const;
    answer('multi_room_create', { ok: true, room: friendRoom(six) });
    expect(text('four-room-headline')).toBe('6 Player Chess · 5 min - send your code to up to five friends.');
    expect(slots()).toEqual(['ana (you, host)', BOT, BOT, BOT, BOT, BOT, null]);
    fire('multi_room_update', friendRoom({ ...six, members: ['ana', 'ben', 'cy'] }));
    expect(slots()).toEqual(['ana (you, host)', 'ben', 'cy', BOT, BOT, BOT, null]);
    expect(text('four-room-start')).toBe('Start - 3 bots fill the empty seats');
    fireEvent.click(screen.getByTestId('four-room-start'));
    expect(socket.pending('multi_room_start')).toHaveLength(1);
    const match = room.match(0);
    fire('multi_match_found', match);
    expect(onMatchFound).toHaveBeenCalledWith(match);
    expect(locks()).toEqual([]); // the room itself stays as the phone is
  });

  it('Spectate lists the games of five and of six under their own names', () => {
    const onWatch = vi.fn();
    render(<SpectateListScreen authToken={null} onWatch={vi.fn()} onWatchFour={vi.fn()} onWatchMultiSeat={onWatch} onBack={vi.fn()} />);
    const game = (roomId: string, variant: string, seats: number) => ({ roomId, variant, timeControlLabel: '5 min', seats: people(seats).map(({ name, kind }) => ({ name, kind })) });
    const games = [game('r6', 'sixPlayer', 6), game('r5', 'fivePlayer', 5)];
    answer('list_active_games', { ok: true, games: [] });
    for (const event of ['four_list_active_games', 'bug_list_active_games']) silence(event);
    answer('multi_list_active_games', { ok: true, games });
    expect(screen.getAllByText(/^[356] Player Chess$/).map((el) => el.textContent)).toEqual(['5 Player Chess', '6 Player Chess']);
    fireEvent.click(screen.getByTestId('spectate-multi-seat-r6'));
    expect(onWatch).toHaveBeenCalledWith(games[0]);
  });
});

describe.each([5, 6])('a player among %i', (seats) => {
  beforeEach(() => {
    room = new FakeMultiRoom(people(seats));
  });

  it('plays in landscape, portrait after: the side panel has every seat, the board is turned to the own army', async () => {
    const mine = seats - 1;
    const { unmount } = play(mine);
    await settle();
    expect(locks()).toEqual([LANDSCAPE]);
    expect(screen.getByTestId('wide-body').style.flexDirection).toBe('row');
    const panel = within(screen.getByTestId('side-panel'));
    expect(panel.getByText(`${seats} Player Chess`)).toBeTruthy();
    expect(panel.getByText('Online · 5 min')).toBeTruthy();
    expect(panel.getAllByTestId(/^seat-player-/).map((el) => el.textContent)).toEqual(NAMES.slice(0, seats).map((name, seat) => (seat === mine ? `${name} (you)` : name)));
    expect(panel.getAllByTestId(/^seat-time-/).map((el) => el.textContent)).toEqual(Array(seats).fill('5:00'));
    expect(text('game-status')).toBe('Red (ana) to move');
    expect(lowest(seats)).toBe(mine);
    unmount();
    await settle();
    expect(locks()).toEqual([LANDSCAPE, PORTRAIT_UP]);
  });

  it('the zoom and the place on the board stay through the own move, the others\' moves, a refused move and a return to the room', () => {
    play(0);
    pressLabel('Zoom in');
    const chosen = camera();
    expect(chosen.width).toBeGreaterThan(500);
    tap('0e2', '0e4');
    expect(pieceOn('0e4')).toBe('0:p'); // at once
    expect(socket.pending('multi_make_move')).toMatchObject([{ payload: { roomId: ROOM_ID, move: '0e2-0e4' } }]);
    answer('multi_make_move', { ok: false, error: 'Please try again.' });
    expect([pieceOn('0e4'), text('move-error')]).toEqual([null, 'Please try again.']);
    expect(camera()).toEqual(chosen);
    fire('multi_state', room.play('0e2-0e4'));
    for (let seat = 1; seat < seats; seat++) {
      fire('multi_state', room.play(`${seat}e2-${seat}e4`));
      expect(pieceOn(`${seat}e4`)).toBe(`${seat}:p`);
      expect(camera()).toEqual(chosen);
    }
    expect(text('game-status')).toBe('Your move');
    socket.connected = false;
    fire('disconnect');
    expect(text('connection-lost')).not.toBeNull();
    socket.connected = true;
    act(() => socket.fireManager('reconnect'));
    answer('multi_rejoin', room.rejoin(0));
    expect([text('connection-lost'), pieceOn('0e4')]).toEqual([null, '0:p']);
    expect(camera()).toEqual(chosen);
    pressLabel('Show the whole board');
    expect(camera().width).toBeLessThan(chosen.width);
  });

  it('a premove on the zoomed board waits through every other seat and is sent when the turn is back', () => {
    play(0);
    pressLabel('Zoom in');
    fire('multi_state', room.play('0e2-0e4'));
    tap('0d2', '0d4');
    expect([premoved(), text('premove-queued')]).toEqual([2, 'Premove queued: 0d2-0d4Cancel']);
    for (let seat = 1; seat < seats; seat++) {
      expect(socket.pending('multi_make_move')).toHaveLength(0);
      fire('multi_state', room.play(`${seat}e2-${seat}e4`));
    }
    expect(socket.pending('multi_make_move')).toMatchObject([{ payload: { move: '0d2-0d4' } }]);
    expect(pieceOn('0d4')).toBe('0:p');
  });

  it('everybody else goes out, each in another way; the places of all, Play again and Back to menu are in the panel', () => {
    const { onGameEnded, onPlayAgain, onExit } = play(0);
    const ways = ['clock', 'resign', 'abandon'] as const;
    const why = ['out of time', 'resigned', 'resigned'];
    for (let seat = 1; seat < seats; seat++) {
      const applied = room.out(seat, ways[(seat - 1) % 3]);
      fire('multi_state', applied);
      expect(text(`seat-status-${seat}`)).toBe(`eliminated: ${why[(seat - 1) % 3]}`);
    }
    expect(text('departure')).toContain(`${COLORS[seats - 1]} (${NAMES[seats - 1]})`);
    fire('multi_game_over', room.over());
    expect(text('game-status')).toBe('Game over — Red wins');
    const panel = within(screen.getByTestId('side-panel'));
    expect(panel.getAllByTestId(/^result-row-/)).toHaveLength(seats);
    expect(panel.getByTestId('result-row-0').textContent).toContain('ana (you)');
    expect(onGameEnded).toHaveBeenCalledTimes(1);
    fireEvent.click(panel.getByTestId('play-again'));
    fireEvent.click(panel.getByTestId('back-to-menu'));
    expect([onPlayAgain.mock.calls.length, onExit.mock.calls]).toEqual([1, [[false]]]);
  });
});

describe('only bots left (command #97c)', () => {
  const bot = (seat: number): MultiSeatInfo => ({ seat, kind: 'bot', name: 'Bot (Amateur)', elo: 1200, connected: true });
  /** The last human goes out: the server sends the position, then the end, once. */
  const lastHumanOut = (seat: number) => {
    fire('multi_state', room.out(seat, 'resign'));
    fire('multi_game_over', room.over());
  };
  const card = () => within(screen.getByTestId('result-card'));

  it.each([
    [3, 'Blue & Yellow'],
    [5, 'Blue & Yellow & Green & Purple'],
    [6, 'Blue & Yellow & Green & Purple & Cyan'],
  ] as const)('%i seats: the card says why the game ended and that the bots share first place; no bot is thinking, Resign is over', (seats, first) => {
    room = new FakeMultiRoom([human(0, 'ana'), ...Array.from({ length: seats - 1 }, (_, i) => bot(i + 1))]);
    const { onGameEnded } = play(0);
    lastHumanOut(0);
    expect(text('game-status')).toBe(`Game over — draw: ${first} share first place`);
    expect(card().getByText('Only bots were left, so the game ended.')).toBeTruthy();
    expect(card().getAllByText('shared first place')).toHaveLength(seats - 1);
    expect(text('result-row-0')).toBe(`${seats}.Red (ana (you))eliminated first: resigned`);
    expect(screen.queryByText(/thinking/)).toBeNull();
    expect(screen.getByTestId('play-again')).toBeTruthy();
    expect(onGameEnded).toHaveBeenCalledTimes(1);
  });

  it('a spectator sees the same card', () => {
    room = new FakeMultiRoom([human(0, 'ana'), human(1, 'ben'), bot(2), bot(3), bot(4), bot(5)]);
    render(<MultiSeatOnlineGameScreen authToken={null} watch={ROOM_ID} onExit={vi.fn()} />);
    answer('multi_spectate_game', { ok: true, state: room.room() });
    fire('multi_state', room.out(1, 'resign'));
    expect(screen.queryByTestId('result-card')).toBeNull(); // ana still plays
    lastHumanOut(0);
    expect(text('game-status')).toBe('Game over — draw: Yellow & Green & Purple & Cyan share first place');
    expect(card().getByText('Only bots were left, so the game ended.')).toBeTruthy();
    expect(text('result-row-0')).toContain('eliminated second: resigned');
  });
});

describe('a player among six', () => {
  it('after an app restart: straight into landscape; nothing is played until the server answers, then the board is the server\'s', async () => {
    const saved = room.match(0);
    room.playAll('0b1-0a3 1g2-1g4 2b1-2c3 3e2-3e4 4d2-4d4 5g1-5f3');
    play(0, { match: saved, resume: true });
    await settle();
    expect(locks()).toEqual([LANDSCAPE]);
    tap('0e2', '0e4');
    expect(socket.pending('multi_make_move')).toHaveLength(0);
    expect(socket.pending('multi_rejoin')).toMatchObject([{ payload: { roomId: ROOM_ID, playerToken: TOKEN } }]);
    answer('multi_rejoin', room.rejoin(0));
    expect(['0a3', '1g4', '2c3', '3e4', '4d4', '5f3', '0e4'].map(pieceOn)).toEqual(['0:n', '1:p', '2:n', '3:p', '4:p', '5:n', null]);
    expect(text('game-status')).toBe('Your move');
    tap('0e2', '0e4');
    expect(socket.pending('multi_make_move')).toHaveLength(1);
  });

  it('Resign asks first and is sent again when the answer was lost; ‹ Menu asks about the seat', () => {
    const { onExit } = play(3);
    press('Resign');
    expect(socket.pending('multi_resign')).toHaveLength(0);
    fireEvent.click(screen.getAllByText('Resign').at(-1)!);
    expect(socket.pending('multi_resign')).toHaveLength(1);
    silence('multi_resign');
    answer('multi_rejoin', room.rejoin(3));
    expect(socket.pending('multi_resign')).toHaveLength(1);
    press('‹ Menu');
    expect(screen.getByText(/Come back within 45s/)).toBeTruthy();
    press('Leave');
    expect(onExit.mock.calls).toEqual([[true]]);
  });

  it('the chat is in the panel, and the names of the fifth and the sixth player have the colours of their armies', () => {
    play(0);
    fire('multi_chat_message', { fromSeat: 4, name: 'eve', text: 'hi', sentAt: 1 });
    fire('multi_chat_message', { fromSeat: 5, name: 'fay', text: 'hello', sentAt: 2 });
    press('Chat (2)');
    const panel = within(screen.getByTestId('side-panel'));
    const probe = document.createElement('i');
    for (const [name, seat] of [['eve', 4], ['fay', 5]] as const) {
      probe.style.color = MULTI_SEAT_COLORS[seat];
      const inChat = panel.getAllByText(name).filter((el) => el.parentElement?.textContent?.includes(': h'));
      expect(inChat.map((el) => el.style.color)).toEqual([probe.style.color]);
    }
    expect(panel.getByPlaceholderText('Message the table...')).toBeTruthy();
  });

  it('a long name is shortened to what a small card holds; the rules are those of six', () => {
    room = new FakeMultiRoom([human(0, 'ana'), human(1, 'the_unbeatable_pawnstorm'), ...people(6).slice(2)]);
    play(0);
    // the panel of an 800 dp window (272 dp): 10 characters on a card, 17 in a sentence, "…" counted as two of them; read aloud the name is whole
    expect(text('seat-player-1')).toBe('the_unbe…');
    fire('multi_state', room.play('0e2-0e4'));
    expect(text('game-status')).toBe('Blue (the_unbeatable… to move');
    expect(screen.getByTestId('game-status').getAttribute('aria-label')).toBe('Blue (the_unbeatable_pawnstorm) to move');
    press('Rules');
    expect(screen.getByText('How to play 6 Player Chess')).toBeTruthy();
  });
});

describe('a spectator of six', () => {
  it('watches in landscape: zooms, turns the board, moves nothing; the zoom stays on the players\' moves; Back leaves', async () => {
    const onExit = vi.fn();
    const { unmount } = render(<MultiSeatOnlineGameScreen authToken={null} watch={ROOM_ID} onExit={onExit} />);
    expect(text('online-problem')).toBe('Loading…');
    answer('multi_spectate_game', { ok: true, state: room.room() });
    await settle();
    expect(locks()).toEqual([LANDSCAPE]);
    const panel = within(screen.getByTestId('side-panel'));
    expect([panel.getByText('Spectating'), panel.getByText('6 Player Chess · 5 min')]).toHaveLength(2);
    expect(screen.queryByText('Resign')).toBeNull();
    for (let seat = 0; seat < 6; seat++) {
      expect(lowest(6)).toBe(seat);
      press('Rotate');
    }
    expect(lowest(6)).toBe(0);
    pressLabel('Zoom in');
    const chosen = camera();
    tap('0e2', '0e4');
    expect([pieceOn('0e4'), socket.asked.length]).toEqual([null, 0]);
    fire('multi_state', room.play('0e2-0e4'));
    expect([pieceOn('0e4'), text('game-status')]).toEqual(['0:p', 'Blue (ben) to move']);
    expect(camera()).toEqual(chosen);
    press('‹ Back');
    expect(onExit).toHaveBeenCalledTimes(1);
    unmount();
    await settle();
    expect(locks()).toEqual([LANDSCAPE, PORTRAIT_UP]);
    expect(socket.plain.map(({ event }) => event)).toEqual(['multi_stop_spectating']);
  });
});
