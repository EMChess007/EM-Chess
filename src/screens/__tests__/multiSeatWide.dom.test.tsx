import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useState, type ComponentProps } from 'react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppAlertHost from '../../components/AppAlert';
import { gameFrom, parsePosition, type MultiSeatState } from '../../logic/multiSeat';
import { defaultSetup, type MultiSeatSetup } from '../../logic/multiSeatSetup';
import { setAutoTurn } from '../../logic/multiSeatViewSettings';
import { cellOf, fireTouch, setWindowSize, type FakeTouch } from '../../test/domKit';
import type { TimeControl } from '../../types/timeControl';
import MultiSeatGameScreen from '../MultiSeatGameScreen';
import MultiSeatPreviewScreen from '../MultiSeatPreviewScreen';
import MultiSeatSetupScreen from '../MultiSeatSetupScreen';

vi.mock('@sentry/react-native', () => ({ addBreadcrumb: () => undefined })); // reached through diagnosticLog
vi.mock('../../engine/MultiSeatBotBridge', () => ({
  default: () => {
    throw new Error('a game of people only mounts no WebView');
  },
}));

/**
 * 5 AND 6 PLAYER CHESS, RENDERED (command #94): the setup, and with people only the landscape game screen and its zoom, on the real engine and touch layer (with bots: multiSeatWideBots.dom.test.tsx). A finger goes where the board DRAWS a cell now - the
 * corners of the rendered polygon, moved by the content's place in the frame -, so a tap on a zoomed and panned board that reached another cell would fail here.
 */
const NO_CLOCK: TimeControl = { id: 'unlimited', label: 'No time limit', initialSeconds: 0, incrementSeconds: 0, category: 'unlimited' };
const FIVE_MINUTES: TimeControl = { id: 'blitz-5', label: '5 min', initialSeconds: 300, incrementSeconds: 0, category: 'blitz' };
const LANDSCAPE = 5;
const PORTRAIT_UP = 3;
const FRAME = { left: 60, top: 8 };
const platform = Platform as { OS: string };
const realOS = platform.OS;

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
  vi.mocked(ScreenOrientation.lockAsync).mockClear();
  setWindowSize(800, 360);
  await setAutoTurn(true);
});
afterEach(() => {
  cleanup();
  platform.OS = realOS;
  vi.useRealTimers();
});

const at = (text: string): MultiSeatState => gameFrom(parsePosition(text)!).state;
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const locks = () => vi.mocked(ScreenOrientation.lockAsync).mock.calls.map(([lock]) => lock);

const show = (seats: 5 | 6, props: Partial<ComponentProps<typeof MultiSeatGameScreen>> = {}) =>
  render(
    <>
      <MultiSeatGameScreen setup={Array.from({ length: seats }, () => ({ kind: 'human' }) as const)} timeControl={NO_CLOCK} onExit={() => undefined} {...props} />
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
/** The middle of a cell as drawn, in the frame. */
function inFrame(name: string): { x: number; y: number } {
  const polygon = screen.getByTestId('multi-seat-content').querySelector('[data-svg="Svg"]')!.querySelectorAll('[data-svg="Polygon"]')[nameIndex(name)];
  const corners = (JSON.parse(polygon.getAttribute('data-props')!) as { points: string }).points.split(' ').map((pair) => pair.split(',').map(Number));
  const { left, top } = content();
  return { x: left + corners.reduce((sum, [x]) => sum + x, 0) / 4, y: top + corners.reduce((sum, [, y]) => sum + y, 0) / 4 };
}
type At = { x: number; y: number };
/** A finger at a point of the frame; a phone says where it began inside the view it touches. */
const finger = (id: number, { x, y }: At): FakeTouch => ({ id, x: FRAME.left + x, y: FRAME.top + y, locationX: x, locationY: y });
const fire = (type: Parameters<typeof fireTouch>[0], ...fingers: FakeTouch[]) => fireTouch(type, surface(), fingers);
function tap(name: string): void {
  fire('touchstart', finger(0, inFrame(name)));
  fire('touchend', finger(0, inFrame(name)));
}
const play = (moves: string) => moves.split(' ').forEach((move) => move.split('-').forEach(tap));
/** One finger from one point of the frame to another. */
function drag(from: At, to: At): void {
  fire('touchstart', finger(0, from));
  fire('touchmove', finger(0, to));
  fire('touchend', finger(0, to));
}
/** Two fingers from two points to two others. */
function pinch(from: [At, At], to: [At, At]): void {
  fire('touchstart', finger(0, from[0]), finger(1, from[1]));
  fire('touchmove', finger(0, to[0]), finger(1, to[1]));
  fire('touchend', finger(0, to[0]));
  fire('touchend', finger(1, to[1]));
}
const press = (label: string) => fireEvent.click(screen.getByLabelText(label));
const text = (id: string) => screen.getByTestId(id).textContent;
const pieceOn = (name: string) => cellOf(name).querySelector('[data-seat-piece]')?.getAttribute('data-seat-piece') ?? null;
const offered = () => screen.queryAllByLabelText(/can move here/).map((el) => el.getAttribute('aria-label')!.slice(0, 3)).sort();
/** The seat drawn at the bottom of the frame. */
const bottomSeat = (seats: number) => Array.from({ length: seats }, (_, seat) => seat).reduce((low, seat) => (inFrame(`${seat}e1`).y > inFrame(`${low}e1`).y ? seat : low));

describe('the setup of 5 and 6 players', () => {
  let chosen: MultiSeatSetup = [];
  function Setup({ seats, onPickBot }: { seats: 5 | 6; onPickBot: (seat: number) => void }) {
    const [setup, setSetup] = useState(defaultSetup(seats));
    chosen = setup;
    return <MultiSeatSetupScreen setup={setup} onChange={setSetup} onPickBot={onPickBot} onContinue={() => undefined} onBack={() => undefined} />;
  }

  it.each([[5, 'Purple'], [6, 'Cyan']] as const)('%i seats: you and a 1200 bot in every other seat, each with a level of its own to pick; any seat may be a human, not every seat a bot', (seats, last) => {
    const onPickBot = vi.fn();
    render(<Setup seats={seats} onPickBot={onPickBot} />);
    expect(screen.getByText(`${seats} Player Chess`)).toBeTruthy();
    expect(screen.queryByText(/coming soon/i)).toBeNull();
    expect(screen.getAllByTestId(/^seat-card-/)).toHaveLength(seats);
    expect(within(screen.getByTestId(`seat-card-${seats - 1}`)).getByText(last)).toBeTruthy();
    expect(chosen.map((controller) => (controller.kind === 'bot' ? controller.elo : 'human'))).toEqual(['human', ...Array(seats - 1).fill(1200)]);
    const picks = screen.getAllByTestId(/^pick-bot-/);
    expect(picks.map((row) => row.textContent)).toEqual(Array(seats - 1).fill('AmateurELO 1200›'));
    picks.forEach((row) => fireEvent.click(row));
    expect(onPickBot.mock.calls).toEqual(Array.from({ length: seats - 1 }, (_, i) => [i + 1]));

    press(`${last}: human`);
    expect(chosen[seats - 1]).toEqual({ kind: 'human' });
    for (const bot of screen.getAllByLabelText(/: bot$/)) {
      expect(bot.getAttribute('aria-disabled')).not.toBe('true');
      fireEvent.click(bot);
    }
    expect(screen.getAllByTestId(/^pick-bot-/)).toHaveLength(seats);
    expect(screen.getByText('At least one seat must be a human.')).toBeTruthy();
    expect(screen.getByTestId('choose-time-control').getAttribute('aria-disabled')).toBe('true');
  });
});

describe('the game in landscape', () => {
  it.each([5, 6] as const)('%i players: landscape while it is open, portrait after; board, zoom buttons and side panel; the board turns to the player to move', async (seats) => {
    const { unmount } = show(seats, { timeControl: FIVE_MINUTES });
    await settle();
    expect(locks()).toEqual([LANDSCAPE]);
    expect(screen.getByText(`${seats} Player Chess`)).toBeTruthy();
    const panel = within(screen.getByTestId('side-panel'));
    expect(panel.getAllByTestId(/^seat-\d$/)).toHaveLength(seats);
    expect(panel.getAllByTestId(/^seat-time-/).map((el) => el.textContent)).toEqual(Array(seats).fill('5:00'));
    expect(panel.getByTestId('move-list').textContent).toContain('No moves yet');
    expect(screen.getByTestId('multi-seat-board').style.height).toBe('344px');
    for (let seat = 0; seat < seats; seat++) {
      expect(bottomSeat(seats)).toBe(seat);
      play(`${seat}e2-${seat}e4`);
      expect(pieceOn(`${seat}e4`)).toBe(`${seat}:p`);
    }
    expect(text('game-status')).toBe('Red to move');
    expect(panel.getByTestId('move-list').textContent).toContain(`${seats - 1}e2-${seats - 1}e4`);
    fireEvent.click(panel.getByText('Undo'));
    expect(pieceOn(`${seats - 1}e2`)).toBe(`${seats - 1}:p`);
    unmount();
    await settle();
    expect(locks()).toEqual([LANDSCAPE, PORTRAIT_UP]);
  });

  it('a window that stays portrait (a refused lock) shows the same parts under one another, and a turned window keeps the game', () => {
    setWindowSize(360, 740);
    show(5);
    play('0e2-0e4');
    expect(screen.getByTestId('wide-body').style.flexDirection).toBe('column');
    setWindowSize(800, 360);
    expect(screen.getByTestId('wide-body').style.flexDirection).toBe('row');
    expect(pieceOn('0e4')).toBe('0:p');
  });

  it('six humans: anyone may resign, the army turns grey; at the end the places of all six; Rematch starts again with the whole board', () => {
    show(6);
    press('Zoom in');
    for (const name of ['Yellow', 'Purple', 'Red', 'Cyan', 'Blue']) {
      fireEvent.click(screen.getByText('Resign'));
      fireEvent.click(screen.getByText(`${name} resigns`));
    }
    expect(cellOf('2e1').getAttribute('aria-label')).toMatch(/^2e1, eliminated Yellow king/);
    expect(text('game-status')).toBe('Game over — Green wins');
    expect(screen.getAllByTestId(/^result-row-/).map((row) => row.textContent)).toEqual([
      '1.Greenwinner',
      '2.Blueeliminated fifth: resigned',
      '3.Cyaneliminated fourth: resigned',
      '4.Redeliminated third: resigned',
      '5.Purpleeliminated second: resigned',
      '6.Yelloweliminated first: resigned',
    ]);
    fireEvent.click(screen.getByText('Rematch'));
    expect(screen.queryByTestId('result-card')).toBeNull();
    expect(content().height).toBeCloseTo(344, 0);
  });

  it('a draw: those still in share first place (Q5)', () => {
    // only kings are left once Red has taken the last knight
    show(5, { startFrom: at('8/8/8/3,1N,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3|8/8/8/4,3K,3|8/8/8/4,4K,3 0 - - - 0') });
    play('0e1-0d1');
    expect(text('game-status')).toBe('Game over — draw: Red & Blue & Yellow & Green & Purple share first place');
    expect(screen.getAllByTestId(/^result-row-/)).toHaveLength(5);
  });
});

describe.each(['web', 'android'])('the zoom (%s)', (os) => {
  beforeEach(() => {
    platform.OS = os;
  });

  it('+ enlarges the board from its lower edge; a tap after zoom and pan plays the cell that is drawn there; Fit shows the whole board', () => {
    show(6);
    const whole = content();
    expect(screen.getByLabelText('Zoom out').getAttribute('aria-disabled')).toBe('true');
    press('Zoom in');
    expect(content().width / whole.width).toBeCloseTo(1.5, 9);
    const before = content();
    // an empty cell: one finger moves the board
    const empty = inFrame('0d3');
    drag(empty, { x: empty.x + 20, y: empty.y + 12 });
    const panned = content();
    expect([panned.left - before.left, panned.top - before.top, panned.width - before.width].map((moved) => moved.toFixed(0))).toEqual(['20', '12', '0']);
    expect(offered()).toEqual([]);

    tap('0b1');
    expect(offered()).toEqual(['0a3', '0c3']);
    tap('0c3');
    expect(pieceOn('0c3')).toBe('0:n');
    // the next player's half is at the same place, at the same zoom
    expect(bottomSeat(6)).toBe(1);
    expect(content()).toEqual(panned);
    play('1g2-1g4');
    expect(pieceOn('1g4')).toBe('1:p');

    press('Show the whole board');
    expect(content()).toEqual(whole);
    play('2e2-2e4');
    expect(pieceOn('2e4')).toBe('2:p');
  });

  it.each([[5, 800, 360], [6, 800, 360], [6, 360, 740]] as const)(
    '%i players, %i x %i: zoomed in and panned to every corner, no cell that can be tapped is off the frame or under the gear button; the cells off it are no buttons',
    (seats, width, height) => {
      setWindowSize(width, height);
      show(seats);
      const landscape = width > height;
      // The frame in the window: right of the column of zoom buttons (8 + 44 + 8), or below their row and the gear button.
      const frameAt = landscape ? { x: 60, y: 8 } : { x: 8, y: 64 };
      if (!landscape) expect(Number(screen.getByTestId('zoom-buttons').style.height.replace('px', '')) + 2 * 8).toBe(64);
      const board = screen.getByTestId('multi-seat-board').style;
      const frame = { width: px(board.width), height: px(board.height) };
      const cells = () => screen.getAllByLabelText(/^\d[a-h][1-4](,|$)/);
      expect(cells()).toHaveLength(seats * 32);
      press('Zoom in');
      press('Zoom in');
      const reached = new Set<string>();
      for (const [x, y] of [[0, 0], [1, 1], [-1, 1], [-1, -1], [1, -1]]) {
        // as + leaves it, then each corner: two fingers side by side pan whatever is under them
        const from: [At, At] = [{ x: 100, y: 100 }, { x: 160, y: 100 }];
        pinch(from, from.map((p) => ({ x: p.x + x * 2000, y: p.y + y * 2000 })) as [At, At]);
        const { left, top } = content();
        expect(cells().length).toBeLessThan(seats * 32);
        for (const cell of cells()) {
          const size = px(cell.style.width);
          const box = { left: left + px(cell.style.left), top: top + px(cell.style.top) };
          const middle = { x: box.left + size / 2, y: box.top + size / 2 };
          expect(middle.x >= 0 && middle.x <= frame.width && middle.y >= 0 && middle.y <= frame.height).toBe(true);
          // the part of it the frame shows
          const right = frameAt.x + Math.min(frame.width, box.left + size);
          const upper = frameAt.y + Math.max(0, box.top);
          expect(right <= width - 72 || upper >= 64).toBe(true);
          reached.add(cell.getAttribute('aria-label')!.slice(0, 3));
        }
      }
      // the player at the bottom reaches all of their pieces
      for (const file of 'abcdefgh') for (const rank of [1, 2]) expect(reached).toContain(`0${file}${rank}`);
    },
  );

  it('two fingers zoom about their middle, and only stretch the drawn board until they are lifted; then every cell answers where it is drawn', () => {
    show(5);
    const whole = content();
    const middle = inFrame('0e2');
    const from: [At, At] = [{ x: middle.x - 30, y: middle.y }, { x: middle.x + 30, y: middle.y }];
    const to: [At, At] = [{ x: middle.x - 60, y: middle.y }, { x: middle.x + 60, y: middle.y }];
    fire('touchstart', finger(0, from[0]), finger(1, from[1]));
    fire('touchmove', finger(0, to[0]), finger(1, to[1]));
    expect(content()).toMatchObject({ width: whole.width, transform: expect.stringContaining('scale(2)') });
    fire('touchend', finger(0, to[0]));
    expect(content().width / whole.width).toBeCloseTo(2, 9);
    expect(content().transform).toBe('');
    // (the lower edge of the board stops at the lower edge of the frame)
    expect(inFrame('0e2').x).toBeCloseTo(middle.x, 6);

    // the finger that is left moves nothing until it is lifted
    fire('touchmove', finger(1, { x: 20, y: 20 }));
    fire('touchend', finger(1, { x: 20, y: 20 }));
    expect(content().width / whole.width).toBeCloseTo(2, 9);
    expect(offered()).toEqual([]);

    play('0e2-0e4 1d2-1d3');
    pinch(to, from);
    expect(content().width).toBeCloseTo(whole.width, 6);
    // (read on the whole board: at twice its size these cells have turned away with their players, off the frame)
    expect([pieceOn('0e4'), pieceOn('1d3')]).toEqual(['0:p', '1:p']);
  });

  it('on a zoomed board a finger on a piece that can move still drags the piece, and a drop off the frame is no move', () => {
    show(6);
    press('Zoom in');
    const before = content();
    drag(inFrame('0e2'), inFrame('0e4'));
    expect(pieceOn('0e4')).toBe('0:p');
    expect(content()).toEqual(before);
    drag(inFrame('1e2'), { x: -40, y: 100 });
    expect(pieceOn('1e2')).toBe('1:p');
    expect(content()).toEqual(before);
  });

  it('a second finger takes over from a drag: the piece goes back, nothing is played', () => {
    show(6);
    const start = inFrame('0e2');
    fire('touchstart', finger(0, start));
    fire('touchmove', finger(0, inFrame('0e4')));
    expect(screen.getByTestId('dragged-piece')).toBeTruthy();
    const held = inFrame('0e4');
    fireTouch('touchstart', surface(), [finger(0, held), finger(1, { x: held.x + 50, y: held.y })]);
    expect(screen.queryByTestId('dragged-piece')).toBeNull();
    fire('touchend', finger(0, held));
    fire('touchend', finger(1, { x: held.x + 50, y: held.y }));
    expect(pieceOn('0e2')).toBe('0:p');
    expect(text('game-status')).toBe('Red to move');
  });

  it('a finger held first draws an arrow on the zoomed board, from cell to cell', () => {
    show(5);
    press('Zoom in');
    const before = content();
    fire('touchstart', finger(0, inFrame('0d3')));
    act(() => void vi.advanceTimersByTime(400));
    fire('touchmove', finger(0, inFrame('0f4')));
    fire('touchend', finger(0, inFrame('0f4')));
    expect(content()).toEqual(before);
    const line = JSON.parse(screen.getByTestId('multi-seat-annotations').querySelector('[data-svg="Line"]')!.getAttribute('data-props')!) as Record<string, string>;
    const start = inFrame('0d3');
    // it leaves from beside the middle of the cell (END_INSET_RATIO)
    expect(Math.hypot(before.left + Number(line.x1) - start.x, before.top + Number(line.y1) - start.y)).toBeLessThan(18);
  });
});

describe('the preview in Diagnostics', () => {
  it('shows the boards of 3, 5 and 6 with their seats; the bishop at the centre reaches every other half', () => {
    setWindowSize(393, 839);
    render(<MultiSeatPreviewScreen onBack={() => undefined} />);
    for (const seats of [5, 6, 3]) {
      fireEvent.click(screen.getByTestId(`players-${seats}`));
      expect(screen.getAllByTestId(/^view-seat-/)).toHaveLength(seats);
      fireEvent.click(screen.getByTestId('position-1'));
      tap('0b2');
      expect(new Set(offered().map((name) => name[0])).size).toBe(seats);
    }
  });
});
