import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseMultiSeatBotLine } from '../../../scripts/android/lib/multiSeatBotLine.mjs';
import AppAlertHost from '../../components/AppAlert';
import { clearDiagnosticLog, getDiagnosticLog } from '../../logic/diagnosticLog';
import { runMultiSeatBotRequest, type MultiSeatBotJob, type MultiSeatBotReply } from '../../logic/multiSeatBotProtocol';
import { defaultSetup, type MultiSeatSetup } from '../../logic/multiSeatSetup';
import { setAutoTurn } from '../../logic/multiSeatViewSettings';
import { cellOf, fireTouch, setWindowSize, type FakeTouch } from '../../test/domKit';
import type { TimeControl } from '../../types/timeControl';
import MultiSeatGameScreen from '../MultiSeatGameScreen';

/**
 * 5 AND 6 PLAYER CHESS WITH BOTS, RENDERED (command #96): any mix of humans and bots on the landscape screen, on the real engine, search, clocks, zoom and touch layer; only the WebView is replaced
 * (`bridge.answer`, as in multiSeatMixed.dom.test.tsx). What is asked here is what these boards add: the zoom and the pan are the player's own and no bot's move touches them, a premove on the zoomed
 * board, and a round of four or five bots. A finger goes where the board DRAWS a cell now.
 */
const bridge = vi.hoisted(() => ({ jobs: [] as unknown[], answer: (() => Promise.reject(new Error('not set'))) as (job: never) => Promise<unknown> }));
vi.mock('@sentry/react-native', () => ({ addBreadcrumb: () => undefined })); // reached through diagnosticLog
vi.mock('../../engine/MultiSeatBotBridge', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return {
    default: forwardRef(function MockBridge(_props: object, ref) {
      useImperativeHandle(ref, () => ({ request: (job: never) => (bridge.jobs.push(job), bridge.answer(job)) }), []);
      return null;
    }),
  };
});

const H = { kind: 'human' } as const;
const bot = (elo: number) => ({ kind: 'bot', elo }) as const;
const NO_CLOCK: TimeControl = { id: 'unlimited', label: 'No time limit', initialSeconds: 0, incrementSeconds: 0, category: 'unlimited' };
const FRAME = { left: 60, top: 8 };
/** Longer than any bot thinks (at most 2.5 s a move). */
const ONE_BOT = 2600;
const platform = Platform as { OS: string };
const realOS = platform.OS;

const inProcess = (job: MultiSeatBotJob): MultiSeatBotReply => runMultiSeatBotRequest({ v: 1, id: 1, ...job }, () => 0);
/** The bots play these moves, in this order; then nothing comes any more. */
function script(moves: string): void {
  const queue = moves.split(' ');
  bridge.answer = async () => {
    const move = queue.shift();
    return move === undefined ? new Promise(() => undefined) : { v: 1, id: 1, move, depth: 2, nodes: 100, ms: 5, budgetReached: true };
  };
}
/** King's pawn two steps, for each of these seats. */
const kingPawns = (...seats: number[]) => seats.map((seat) => `${seat}e2-${seat}e4`).join(' ');

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
  setWindowSize(800, 360);
  bridge.jobs = [];
  bridge.answer = async (job) => inProcess(job);
  await clearDiagnosticLog();
  await setAutoTurn(true);
});
afterEach(() => {
  cleanup();
  platform.OS = realOS;
  vi.useRealTimers();
});

/** In steps of one bot's move at most: React shows a move, and so asks the next bot, only when an `act` ends. */
async function rounds(bots: number): Promise<void> {
  for (let i = 0; i < bots; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(ONE_BOT)));
}
const show = (setup: MultiSeatSetup, props: Partial<ComponentProps<typeof MultiSeatGameScreen>> = {}) =>
  render(
    <>
      <MultiSeatGameScreen setup={setup} timeControl={NO_CLOCK} seed={5} onExit={() => undefined} {...props} />
      <AppAlertHost />
    </>,
  );

/** What the fingers touch: the board itself in a browser, the cover over it on a phone. */
const surface = (): HTMLElement => {
  const element = screen.queryByTestId('multi-seat-surface') ?? screen.getByTestId('multi-seat-board');
  Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => ({ left: FRAME.left, top: FRAME.top }) });
  return element;
};
const px = (value: string): number => Number(value.replace('px', ''));
/** The laid-out board in the frame. */
const content = () => {
  const { left, top, width, height, transform } = screen.getByTestId('multi-seat-content').style;
  return { left: px(left), top: px(top), width: px(width), height: px(height), transform };
};
const nameIndex = (name: string): number => Number(name[0]) * 32 + (Number(name[2]) - 1) * 8 + 'abcdefgh'.indexOf(name[1]);
type At = { x: number; y: number };
/** The middle of a cell as drawn, in the frame. */
function inFrame(name: string): At {
  const polygon = screen.getByTestId('multi-seat-content').querySelector('[data-svg="Svg"]')!.querySelectorAll('[data-svg="Polygon"]')[nameIndex(name)];
  const corners = (JSON.parse(polygon.getAttribute('data-props')!) as { points: string }).points.split(' ').map((pair) => pair.split(',').map(Number));
  const { left, top } = content();
  return { x: left + corners.reduce((sum, [x]) => sum + x, 0) / 4, y: top + corners.reduce((sum, [, y]) => sum + y, 0) / 4 };
}
const finger = (id: number, { x, y }: At): FakeTouch => ({ id, x: FRAME.left + x, y: FRAME.top + y, locationX: x, locationY: y });
const fire = (type: Parameters<typeof fireTouch>[0], ...fingers: FakeTouch[]) => fireTouch(type, surface(), fingers);
function tap(...names: string[]): void {
  for (const name of names) {
    fire('touchstart', finger(0, inFrame(name)));
    fire('touchend', finger(0, inFrame(name)));
  }
}
const text = (id: string) => screen.getByTestId(id).textContent;
const status = () => text('game-status');
const pieceOn = (name: string) => cellOf(name).querySelector('[data-seat-piece]')?.getAttribute('data-seat-piece') ?? null;
const bottomSeat = (seats: number) => Array.from({ length: seats }, (_, seat) => seat).reduce((low, seat) => (inFrame(`${seat}e1`).y > inFrame(`${low}e1`).y ? seat : low));
const lines = () => getDiagnosticLog().map((line) => parseMultiSeatBotLine(line)).filter((line) => line !== null);

describe('one human and bots', () => {
  it.each([5, 6] as const)('%i players: after the human\'s move every bot plays the WebView\'s move at its own level, and the turn is back; one Diagnostics line each', async (seats) => {
    const elos = [400, 1200, 800, 1000, 600].slice(0, seats - 1);
    show([H, ...elos.map(bot)]);
    expect(status()).toBe('Your move');
    expect(text('seat-player-0')).toBe('You');
    expect(text(`seat-player-${seats - 1}`)).toBe(seats === 5 ? 'Apprentice' : 'Toddler');
    expect(bridge.jobs).toEqual([]);
    tap('0e2', '0e4');
    expect(status()).toBe('Blue (Kiddo) is thinking…');
    for (let seat = 1; seat < seats; seat++) {
      const reply = inProcess(bridge.jobs[seat - 1] as MultiSeatBotJob);
      const [from, to] = reply.move!.split('-');
      expect(from[0]).toBe(String(seat));
      await rounds(1);
      expect([pieceOn(from), pieceOn(to)?.[0]]).toEqual([null, String(seat)]);
      expect(text('move-list')).toContain(from);
      expect(bottomSeat(seats)).toBe(0);
    }
    expect(status()).toBe('Your move');
    const budgets: Record<number, number> = { 400: 1500, 600: 2500, 800: 4000, 1000: 6000, 1200: 8000 };
    expect(lines().map(({ runner, seat, elo, budget }) => ({ runner, seat, elo, budget }))).toEqual(elos.map((elo, i) => ({ runner: 'webview', seat: i + 1, elo, budget: budgets[elo] })));
    for (const line of lines()) expect(line.capMs).toBeLessThanOrEqual(2500);
  });

  it('Undo goes back over all five bots to the human\'s last turn; New Game while a bot thinks starts again, and the old answer is never played', async () => {
    script(kingPawns(1, 2, 3, 4, 5, 1));
    show(defaultSetup(6));
    tap('0e2', '0e4');
    await rounds(5);
    expect(pieceOn('5e4')).toBe('5:p');
    fireEvent.click(screen.getByText('Undo'));
    expect([0, 1, 2, 3, 4, 5].map((seat) => pieceOn(`${seat}e2`))).toEqual(['0:p', '1:p', '2:p', '3:p', '4:p', '5:p']);
    expect(status()).toBe('Your move');
    tap('0d2', '0d4');
    expect(status()).toBe('Blue (Amateur) is thinking…');
    fireEvent.click(screen.getByText('New Game'));
    await rounds(2);
    expect([pieceOn('0d2'), pieceOn('1e2'), status()]).toEqual(['0:p', '1:p', 'Your move']);
  });

  it('the human resigns: grey, and the four bots play on among themselves', async () => {
    script(kingPawns(1, 2, 3, 4) + ' 1d2-1d4');
    show(defaultSetup(5));
    fireEvent.click(screen.getByText('Resign'));
    fireEvent.click(screen.getAllByText('Resign').at(-1)!);
    await rounds(5);
    expect(text('seat-status-0')).toBe('eliminated: resigned');
    expect(pieceOn('1d4')).toBe('1:p'); // Red is skipped: the turn went 1, 2, 3, 4, 1
    expect(status()).toBe('Yellow (Amateur) is thinking…');
  });
});

describe.each(['web', 'android'])('the zoom is the player\'s (%s)', (os) => {
  beforeEach(() => {
    platform.OS = os;
  });

  it.each([5, 6] as const)('%i players: zoomed in and panned, it stays exactly so through every bot\'s move and the human\'s own', async (seats) => {
    const bots = Array.from({ length: seats - 1 }, (_, i) => i + 1);
    script(kingPawns(...bots));
    show(defaultSetup(seats));
    fireEvent.click(screen.getByLabelText('Zoom in'));
    const empty = inFrame('0d3');
    fire('touchstart', finger(0, empty));
    fire('touchmove', finger(0, { x: empty.x + 24, y: empty.y + 10 }));
    fire('touchend', finger(0, { x: empty.x + 24, y: empty.y + 10 }));
    const mine = content();
    tap('0e2', '0e4');
    expect(pieceOn('0e4')).toBe('0:p');
    for (const seat of bots) {
      await rounds(1);
      expect(content()).toEqual(mine);
      expect(text('move-list')).toContain(`${seat}e2-${seat}e4`);
    }
    expect(status()).toBe('Your move');
    fireEvent.click(screen.getByLabelText('Show the whole board'));
    expect(bots.map((seat) => pieceOn(`${seat}e4`))).toEqual(bots.map((seat) => `${seat}:p`));
  });

  it('a pinch goes on through a bot\'s move: the board follows the fingers and ends where they end', async () => {
    script(kingPawns(1, 2));
    show(defaultSetup(5));
    const whole = content();
    tap('0e2', '0e4');
    const middle = inFrame('0e2');
    fire('touchstart', finger(0, { x: middle.x - 30, y: middle.y }), finger(1, { x: middle.x + 30, y: middle.y }));
    fire('touchmove', finger(0, { x: middle.x - 45, y: middle.y }), finger(1, { x: middle.x + 45, y: middle.y }));
    expect(content().transform).toContain('scale(1.5)');
    await rounds(1);
    expect(status()).toBe('Yellow (Amateur) is thinking…');
    expect(content().transform).toContain('scale(1.5)');
    fire('touchmove', finger(0, { x: middle.x - 60, y: middle.y }), finger(1, { x: middle.x + 60, y: middle.y }));
    fire('touchend', finger(0, { x: middle.x - 60, y: middle.y }));
    fire('touchend', finger(1, { x: middle.x + 60, y: middle.y }));
    expect(content().width / whole.width).toBeCloseTo(2, 9);
    expect(content().transform).toBe('');
    await rounds(1);
    expect(content().width / whole.width).toBeCloseTo(2, 9);
  });

  it('a premove on the zoomed board: queued while the first bot thinks, kept through all of them, played when the turn is back', async () => {
    script(kingPawns(1, 2, 3, 4, 5));
    show(defaultSetup(6));
    fireEvent.click(screen.getByLabelText('Zoom in'));
    const mine = content();
    tap('0e2', '0e4');
    tap('0g1');
    await rounds(1);
    tap('0f3'); // the piece chosen before the bot's move is still chosen
    expect(text('premove-queued')).toContain('Premove queued: 0g1-0f3');
    await rounds(3);
    expect(text('premove-queued')).toContain('0g1-0f3');
    expect(pieceOn('0g1')).toBe('0:n');
    await rounds(1);
    expect(pieceOn('0f3')).toBe('0:n');
    expect(screen.queryByTestId('premove-queued')).toBeNull();
    expect(status()).toBe('Blue (Amateur) is thinking…');
    expect(content()).toEqual(mine);
  });
});

describe('several humans and bots', () => {
  it('six seats, humans on Red, Green and Cyan: the board turns to the human to move, and to the next one while bots play; the zoom stays', async () => {
    script(kingPawns(1, 2, 4));
    show([H, bot(1200), bot(1200), H, bot(1200), H]);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    const mine = content();
    expect([0, 1, 2, 3, 4, 5].map((seat) => text(`seat-player-${seat}`))).toEqual(['Human', 'Amateur', 'Amateur', 'Human', 'Amateur', 'Human']);
    const seen = () => [bottomSeat(6), status()];
    expect(seen()).toEqual([0, 'Red to move']);
    tap('0e2', '0e4');
    expect(seen()).toEqual([3, 'Blue (Amateur) is thinking…']);
    await rounds(1);
    expect(seen()).toEqual([3, 'Yellow (Amateur) is thinking…']);
    tap('3d2', '3d4'); // Green waits for the bots: a premove
    expect(text('premove-queued')).toContain('3d2-3d4');
    await rounds(1);
    expect(seen()).toEqual([5, 'Purple (Amateur) is thinking…']); // Green's premove was played
    expect(screen.queryByTestId('premove-queued')).toBeNull();
    await rounds(1);
    expect(seen()).toEqual([5, 'Cyan to move']);
    tap('5e2', '5e4');
    expect(seen()).toEqual([0, 'Red to move']);
    expect(content()).toEqual(mine);
    expect(bridge.jobs).toHaveLength(3);
    fireEvent.click(screen.getByLabelText('Show the whole board'));
    expect([1, 2, 4, 5].map((seat) => pieceOn(`${seat}e4`))).toEqual(['1:p', '2:p', '4:p', '5:p']);
    expect(pieceOn('3d4')).toBe('3:p');
  });
});
