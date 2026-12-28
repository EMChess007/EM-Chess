import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ComponentProps } from 'react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppAlertHost from '../../components/AppAlert';
import { cellName, gameFrom, parsePosition, startGame, type MultiSeatState } from '../../logic/multiSeat';
import { boardView } from '../../logic/multiSeatBoardView';
import type { MultiSeatSetup } from '../../logic/multiSeatSetup';
import { restoreMultiSeatViewSetting, setAutoTurn } from '../../logic/multiSeatViewSettings';
import { cellOf, fireMouse, fireTouch } from '../../test/domKit';
import type { TimeControl } from '../../types/timeControl';
import { renderCount, resetRenderCounts } from '../../test/renderCounter';
import MultiSeatGameScreen from '../MultiSeatGameScreen';
import PlayModeSelectScreen from '../PlayModeSelectScreen';

vi.mock('../../components/ScreenHeader', async (importOriginal) => (await import('../../test/renderCounter')).countModule('ScreenHeader', await importOriginal()));
vi.mock('../../components/MultiSeatBoard', async (importOriginal) => (await import('../../test/renderCounter')).countModule('MultiSeatBoard', await importOriginal()));
vi.mock('../../components/MultiSeatSeatStrip', async (importOriginal) => (await import('../../test/renderCounter')).countModule('MultiSeatSeatStrip', await importOriginal()));

vi.mock('@sentry/react-native', () => ({ addBreadcrumb: () => undefined })); // reached through diagnosticLog
vi.mock('../../engine/MultiSeatBotBridge', () => ({
  default: () => {
    throw new Error('a game without bots mounts no WebView');
  },
}));

/**
 * THE 3-PLAYER GAME OF THREE HUMANS, RENDERED (command #89; with bots: multiSeatMixed.dom.test.tsx): the real screen, engine, clocks and touch layer on fake timers. A finger goes where the board DRAWS a cell now, so every tap also proves
 * which way the board is turned.
 */
const ALL_HUMAN: MultiSeatSetup = [{ kind: 'human' }, { kind: 'human' }, { kind: 'human' }];
const NO_CLOCK: TimeControl = { id: 'unlimited', label: 'No time limit', initialSeconds: 0, incrementSeconds: 0, category: 'unlimited' };
const ONE_MINUTE: TimeControl = { id: 'bullet-1', label: '1 min', initialSeconds: 60, incrementSeconds: 0, category: 'bullet' };
const BOARD = { left: 13, top: 200 };
const HOLD_MS = 400;
const platform = Platform as { OS: string };
const realOS = platform.OS;

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_700_000_000_000 }); // a whole second: the clocks tick on whole seconds
  await setAutoTurn(true);
});
afterEach(() => {
  cleanup();
  platform.OS = realOS;
  vi.useRealTimers();
});

const at = (text: string): MultiSeatState => gameFrom(parsePosition(text)!).state;
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

const show = (props: Partial<ComponentProps<typeof MultiSeatGameScreen>> = {}) =>
  render(
    <>
      <MultiSeatGameScreen setup={ALL_HUMAN} timeControl={NO_CLOCK} onExit={() => undefined} {...props} />
      <AppAlertHost />
    </>,
  );

const board = (): HTMLElement => {
  const element = screen.getByTestId('multi-seat-board');
  Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => ({ left: BOARD.left, top: BOARD.top }) });
  return element;
};
const nameIndex = (name: string): number => Number(name[0]) * 32 + (Number(name[2]) - 1) * 8 + 'abcdefgh'.indexOf(name[1]);
const propsOf = (el: Element) => JSON.parse(el.getAttribute('data-props')!) as Record<string, string>;
const drawnCells = (): string[] => Array.from(board().querySelector('[data-svg="Svg"]')!.querySelectorAll('[data-svg="Polygon"]'), (el) => propsOf(el).points);
const averageOf = (points: string) => {
  const corners = points.split(' ').map((pair) => pair.split(',').map(Number));
  return { x: corners.reduce((sum, [x]) => sum + x, 0) / corners.length, y: corners.reduce((sum, [, y]) => sum + y, 0) / corners.length };
};
const pageOf = (name: string) => {
  const { x, y } = averageOf(drawnCells()[nameIndex(name)]);
  return { x: BOARD.left + x, y: BOARD.top + y };
};
const touch = (type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', name: string) => fireTouch(type, board(), [{ id: 0, ...pageOf(name) }]);
function tap(name: string): void {
  touch('touchstart', name);
  touch('touchend', name);
}
/** "0e2-0e4 1e2-1e4": each by tapping both cells. */
function play(moves: string): void {
  for (const move of moves.split(' ')) for (const cell of move.split('-')) tap(cell);
}
/** A finger held on `from`, then moved to `to` and lifted. */
function hold(from: string, to: string): void {
  touch('touchstart', from);
  wait(HOLD_MS);
  // out of the cell and back, when it ends where it began
  if (from === to) fireTouch('touchmove', board(), [{ id: 0, x: pageOf(from).x + 40, y: pageOf(from).y }]);
  touch('touchmove', to);
  touch('touchend', to);
}

/** The seat drawn at the bottom: the one whose d1 and e1 are lowest. */
const bottomSeat = (): number => [0, 1, 2].reduce((low, seat) => (pageOf(`${seat}e1`).y > pageOf(`${low}e1`).y ? seat : low));
const pieceOn = (name: string) => cellOf(name).querySelector('[data-seat-piece]')?.getAttribute('data-seat-piece') ?? null;
const text = (id: string) => screen.getByTestId(id).textContent;
const statuses = () => [0, 1, 2].map((seat) => text(`seat-status-${seat}`));
const times = () => [0, 1, 2].map((seat) => text(`seat-time-${seat}`));
const press = (label: string) => fireEvent.click(screen.getByText(label));

const marks = () => screen.queryByTestId('multi-seat-annotations');
/** Each arrow as "from>to" page-free points: the start of its line and the tip of its head. */
const arrows = () => {
  const lines = Array.from(marks()?.querySelectorAll('[data-svg="Line"]') ?? [], propsOf);
  const heads = Array.from(marks()?.querySelectorAll('[data-svg="Polygon"]') ?? [], propsOf).filter(({ points }) => points.split(' ').length === 3);
  return lines.map((line, i) => ({ x1: Number(line.x1), y1: Number(line.y1), tip: heads[i].points.split(' ')[0].split(',').map(Number) }));
};
const highlighted = () => Array.from(marks()?.querySelectorAll('[data-svg="Polygon"]') ?? [], propsOf).filter(({ points }) => points.split(' ').length === 4).map(({ points }) => points);
const inBoard = (name: string) => averageOf(drawnCells()[nameIndex(name)]);

/** The arrow points at the middle of `to` and leaves from beside the middle of `from`, on the straight line between them. */
function expectArrow(index: number, from: string, to: string): void {
  const arrow = arrows()[index];
  const [a, b] = [inBoard(from), inBoard(to)];
  // (a cell's centre is the centre of its inscribed circle, within 3 dp of the average of its corners)
  expect(Math.hypot(arrow.tip[0] - b.x, arrow.tip[1] - b.y), `${from}>${to} tip`).toBeLessThan(3);
  expect(Math.hypot(arrow.x1 - a.x, arrow.y1 - a.y), `${from}>${to} start`).toBeLessThan(14);
}

const MATE_IN_ONE = '8/8/5,0P,0P,0P/3,0R,2,0K,1|8/1N,7/5,1P,1P,1P/6,1K,1|8/8/5,2P,2P,2P/3,2R,2,2K,1 0 - - - 0';
const STUCK = '8/8/8/4,0K,3|8/8/8/4,1K,3|8/1,0Q,6/8/2K,7 1 - - - 0';
const GREY = '#8f8f8f';

describe('the Play menu', () => {
  it('a button for 3, 5 and 6 players, on the Multi Player Variations card; none in the Online, Bots or Local card; no login', () => {
    const onMultiSeat = vi.fn();
    const props = { authUser: null, onAuthPress: vi.fn(), onMultiSeat } as unknown as ComponentProps<typeof PlayModeSelectScreen>;
    render(<PlayModeSelectScreen {...props} />);
    const card = screen.getByTestId('multi-player-variations-card');
    expect(within(card).getByText('Multi Player Variations')).toBeTruthy();
    for (const title of ['Online', 'Bots', 'Local']) expect(card.contains(screen.getByText(title)), title).toBe(false);
    for (const seats of [3, 5, 6]) {
      const game = `${seats} Player Chess`;
      expect(within(card).getAllByText(game)).toHaveLength(1);
      // the only one on the whole menu, so the other cards have none (the Online card's sentence names 3 Player Chess: command #93)
      expect(screen.getAllByText(game)).toHaveLength(1);
      expect(screen.getAllByLabelText(new RegExp(game))).toHaveLength(1);
      fireEvent.click(within(card).getByLabelText(game));
      expect(onMultiSeat).toHaveBeenLastCalledWith(seats);
    }
    expect(onMultiSeat).toHaveBeenCalledTimes(3);
  });
});

describe('a whole game, from the start to a winner', () => {
  it('Red is mated and turns grey, its turns are skipped, Yellow is mated, Blue wins; Rematch starts again', () => {
    show();
    expect(text('game-status')).toBe('Red to move');
    expect(statuses()).toEqual(['to move', 'waiting', 'waiting']);
    expect([0, 1, 2].map((seat) => text(`seat-material-${seat}`))).toEqual(['39', '39', '39']);
    expect(text('move-list')).toContain('No moves yet');
    play('0g2-0g4 1c2-1c4 2c2-2c3 0f2-0f4 1f2-1f4 2d1-2a4 0f4-2c4 1g1-1h3 2a4-0h4');

    expect(statuses()).toEqual(['eliminated: checkmated', 'to move', 'waiting']);
    expect(text('game-status')).toBe('Blue to move');
    for (const name of ['0e1', '0d1', '0a2']) {
      expect(cellOf(name).getAttribute('aria-label')).toMatch(/^0.., eliminated Red /);
      expect(cellOf(name).querySelector('[data-svg="Path"]')?.getAttribute('data-fill')).toBe(GREY);
    }
    expect(cellOf('1e1').getAttribute('aria-label')).toBe('1e1, Blue king');
    expect(text('move-list')).toContain('Red eliminated: checkmated');
    expect(screen.queryByTestId('result-card')).toBeNull();
    expect(bottomSeat()).toBe(1);

    play('1d1-1b3 2b2-2b4');
    expect(text('game-status')).toBe('Blue to move'); // Red, who is next after Yellow, is skipped
    expect(bottomSeat()).toBe(1);
    play('1b3-1a3 2d2-2d3 1a3-2c1');

    expect(text('game-status')).toBe('Game over — Blue wins');
    expect(statuses()).toEqual(['eliminated: checkmated', 'winner', 'eliminated: checkmated']);
    expect(Array.from(screen.getByTestId('result-card').querySelectorAll('[data-testid^="result-row"]'), (row) => row.textContent)).toEqual([
      '1.Bluewinner',
      '2.Yelloweliminated second: checkmated',
      '3.Redeliminated first: checkmated',
    ]);
    play('1e2-1e4');
    expect(pieceOn('1e4')).toBeNull(); // nothing moves after the end

    press('Rematch');
    expect(screen.queryByTestId('result-card')).toBeNull();
    expect(text('game-status')).toBe('Red to move');
    startGame(3).cells.forEach((piece, cell) => expect(pieceOn(cellName(cell)) !== null, cellName(cell)).toBe(piece !== 0));
    expect(text('new-game')).toBe('New Game');
  });

  it('a captured grey piece is listed for who took it; a check is said on the card, above the board and on the king', () => {
    show({ startFrom: at(MATE_IN_ONE) });
    play('0d1-1e1 2f2-2f3 1e1-1g1');
    expect(within(screen.getByTestId('seat-captured-0')).getAllByText((_, el) => el?.getAttribute('data-svg') === 'Path')[0].getAttribute('data-fill')).toBe(GREY);
    expect(screen.getByTestId('seat-0').getAttribute('aria-label')).toBe('Red, waiting, material 8, captured grey Blue king');
    cleanup();
    show({ startFrom: at('8/8/8/4,0K,3|8/8/1,0P,6/1R,3,1K,3|8/8/8/4,2K,3 0 - - - 0') });
    play('1b2-1b1');
    fireEvent.click(screen.getByLabelText('Promote to Queen'));
    expect(text('seat-status-1')).toBe('in check');
    expect(text('game-status')).toBe('Blue to move — in check!');
    expect(screen.getAllByTestId('check-ring')).toHaveLength(1);
  });

  it('Q2: a stalemated player is skipped and the card says so', () => {
    show({ startFrom: at(STUCK) });
    play('1e1-1f1');
    expect(text('seat-status-2')).toBe('stalemated: skips');
    expect(text('move-list')).toContain('Yellow skips');
    expect(text('game-status')).toBe('Red to move');
    expect(bottomSeat()).toBe(0);
  });

  it('a draw: with two players left a stalemate ends the game and they share first place', () => {
    show({ startFrom: at(STUCK) });
    press('Resign');
    press('Blue resigns');
    expect(text('game-status')).toBe('Game over — draw: Red & Yellow share first place');
    expect(statuses()).toEqual(['shared first', 'eliminated: resigned', 'shared first']);
    expect(text('result-row-0')).toBe('1.Redshared first place');
    expect(text('result-row-2')).toBe('1.Yellowshared first place');
    expect(text('result-row-1')).toBe('3.Blueeliminated first: resigned');
    expect(text('result-card')).toContain('Draw: stalemate with two players left.');
  });
});

describe('the clocks', () => {
  it('only the seat to move runs, in tenths under 10 s; at zero it is out, the next runs, and the last one left wins', () => {
    show({ timeControl: ONE_MINUTE });
    expect(times()).toEqual(['1:00', '1:00', '1:00']);
    wait(15_000);
    expect(times()).toEqual(['0:45', '1:00', '1:00']);
    play('0e2-0e4');
    wait(52_000);
    expect(times()).toEqual(['0:45', '0:08.0', '1:00']);
    wait(8_000);
    expect(statuses()).toEqual(['waiting', 'eliminated: out of time', 'to move']);
    expect(text('move-list')).toContain('Blue eliminated: out of time');
    expect(times()).toEqual(['0:45', '0:00.0', '1:00']);
    expect(bottomSeat()).toBe(2);
    wait(60_000);
    expect(text('game-status')).toBe('Game over — Red wins');
    const after = times();
    wait(30_000);
    expect(times()).toEqual(after);
  });

  it('ten ticks change the clock ten times and render neither the screen, nor the board, nor the cards again (CHECKLIST.md section 20)', () => {
    show({ timeControl: ONE_MINUTE });
    resetRenderCounts();
    const seen = new Set<string | null>();
    for (let second = 0; second < 10; second++) {
      wait(1000);
      seen.add(times()[0]);
    }
    expect(seen.size).toBe(10);
    expect(['ScreenHeader', 'MultiSeatBoard', 'MultiSeatSeatStrip'].map(renderCount)).toEqual([0, 0, 0]);
    play('0e2-0e4');
    expect(renderCount('MultiSeatBoard')).toBeGreaterThan(0); // the counter counts
  });

  it('no time limit: no clock is drawn', () => {
    show();
    expect(screen.queryByTestId('seat-time-0')).toBeNull();
    wait(10_000_000);
    expect(text('game-status')).toBe('Red to move');
  });

  it('Undo gives the clocks back as they were', () => {
    show({ timeControl: ONE_MINUTE });
    wait(20_000);
    play('0e2-0e4');
    wait(5_000);
    press('Undo');
    expect(times()).toEqual(['0:40', '1:00', '1:00']);
    expect(pieceOn('0e2')).toBe('0:p');
  });
});

describe('resigning', () => {
  it('any seat may resign, on its turn or not; Undo brings it back; two resignations leave a winner', () => {
    show();
    press('Resign');
    expect(screen.getByText('Who resigns?')).toBeTruthy();
    press('Yellow resigns');
    expect(statuses()).toEqual(['to move', 'waiting', 'eliminated: resigned']);
    expect(cellOf('2e1').getAttribute('aria-label')).toBe('2e1, eliminated Yellow king');
    press('Undo');
    expect(statuses()).toEqual(['to move', 'waiting', 'waiting']);
    press('Resign');
    press('Cancel');
    expect(statuses()).toEqual(['to move', 'waiting', 'waiting']);
    press('Resign');
    press('Red resigns');
    expect(text('game-status')).toBe('Blue to move');
    press('Resign');
    expect(screen.queryByText('Red resigns')).toBeNull();
    press('Blue resigns');
    expect(text('game-status')).toBe('Game over — Yellow wins');
  });

  it('the clock runs while the dialog is open: a seat whose flag fell meanwhile is out on time, and the choice still counts', () => {
    show({ timeControl: ONE_MINUTE });
    press('Resign');
    wait(60_000);
    press('Blue resigns');
    expect(statuses()).toEqual(['eliminated: out of time', 'eliminated: resigned', 'winner']);
  });
});

describe('the view', () => {
  it('turns to the seat to move; with Auto-turn off it stays, Rotate turns it by hand, and the choice is kept for the next game', async () => {
    show();
    expect(bottomSeat()).toBe(0);
    expect(screen.queryByText('Rotate')).toBeNull();
    play('0e2-0e4');
    expect(bottomSeat()).toBe(1);
    press('Auto-turn');
    expect(bottomSeat()).toBe(1); // nothing jumps when it is switched off
    play('1e2-1e4');
    expect(bottomSeat()).toBe(1);
    press('Rotate');
    expect(bottomSeat()).toBe(2);
    play('2e2-2e4'); // the fingers find the cells of the turned board
    expect(pieceOn('2e4')).toBe('2:p');
    press('Rotate');
    expect(bottomSeat()).toBe(0);
    expect(await AsyncStorage.getItem('settings:multiSeatAutoTurn')).toBe('0');
    cleanup();
    show();
    play('0e2-0e4');
    expect(bottomSeat()).toBe(0);
    press('Auto-turn');
    expect(bottomSeat()).toBe(1);
  });

  it('the stored choice is read at startup', async () => {
    await AsyncStorage.setItem('settings:multiSeatAutoTurn', '0');
    await restoreMultiSeatViewSetting();
    show();
    play('0e2-0e4');
    expect(bottomSeat()).toBe(0);
  });
});

describe('arrows and marked cells', () => {
  it.each([0, 1, 2])('seat %i at the bottom: hold, then drag draws an arrow from middle to middle, also across halves; nothing moves', (seat) => {
    show();
    press('Auto-turn');
    for (let i = 0; i < seat; i++) press('Rotate');
    expect(bottomSeat()).toBe(seat);
    hold('0g1', '1c3');
    expect(arrows()).toHaveLength(1);
    expectArrow(0, '0g1', '1c3');
    hold('2e2', '2e4');
    expect(arrows()).toHaveLength(2);
    expectArrow(1, '2e2', '2e4');
    expect(text('move-list')).toContain('No moves yet');
    expect(pieceOn('0g1')).toBe('0:n');
  });

  it('the same colours as every board; a hold that ends on its own cell marks the cell, and unmarks it', () => {
    show();
    hold('0e2', '0e4');
    expect(marks()!.querySelector('[data-svg="Line"]')!.getAttribute('data-stroke')).toBe('rgba(21, 120, 27, 0.8)');
    play('0e2-0e4');
    expect(marks()).toBeNull();
    press('Undo');
    hold('0d4', '0d4');
    expect(highlighted()).toEqual([drawnCells()[nameIndex('0d4')]]);
    expect(marks()!.querySelector('[data-svg="Polygon"]')!.getAttribute('data-fill')).toBe('rgba(235, 97, 80, 0.55)');
    hold('0d4', '0d4');
    expect(marks()).toBeNull();
  });

  it('while it is drawn the arrow follows the finger, no piece is lifted; let go outside the board, or cancelled, it is gone', () => {
    show();
    touch('touchstart', '0e2');
    wait(HOLD_MS);
    touch('touchmove', '0d4');
    expectArrow(0, '0e2', '0d4');
    expect(screen.queryByTestId('dragged-piece')).toBeNull();
    touch('touchmove', '1c3');
    expectArrow(0, '0e2', '1c3');
    fireTouch('touchend', board(), [{ id: 0, x: 1, y: 1 }]);
    expect(marks()).toBeNull();
    touch('touchstart', '0e2');
    wait(HOLD_MS);
    touch('touchmove', '0d4');
    touch('touchcancel', '0d4');
    expect(marks()).toBeNull();
  });

  it('a finger that leaves before the hold is over drags the piece as before, however long it then takes', () => {
    show();
    touch('touchstart', '0e2');
    wait(HOLD_MS - 1);
    touch('touchmove', '0e3');
    wait(5000);
    touch('touchmove', '0e4');
    expect(screen.getByTestId('dragged-piece')).toBeTruthy();
    expect(marks()).toBeNull();
    touch('touchend', '0e4');
    expect(pieceOn('0e4')).toBe('0:p');
  });

  it('a long press that never moves is still a tap, and the next quick drag is a move', () => {
    show();
    touch('touchstart', '0e2');
    wait(3000);
    touch('touchend', '0e2');
    expect(screen.queryAllByLabelText(/can move here/)).toHaveLength(2);
    touch('touchstart', '0g1');
    touch('touchmove', '0f3');
    touch('touchend', '0f3');
    expect(pieceOn('0f3')).toBe('0:n');
  });

  it('they stay on their cells when the board turns and when a seat goes out; a move clears them, and so does Undo', () => {
    show();
    press('Auto-turn');
    hold('0g1', '1c3');
    hold('2d4', '2d4');
    const before = arrows()[0];
    press('Rotate');
    expect(arrows()[0]).not.toEqual(before);
    expectArrow(0, '0g1', '1c3');
    expect(highlighted()).toEqual([drawnCells()[nameIndex('2d4')]]);
    press('Resign');
    press('Yellow resigns');
    expect(arrows()).toHaveLength(1);
    play('0e2-0e4');
    expect(marks()).toBeNull();
    hold('1e2', '1e4');
    expect(arrows()).toHaveLength(1);
    press('Undo');
    expect(marks()).toBeNull();
  });

  it('with a mouse, and with a finger on a phone', () => {
    show();
    fireMouse('pointerdown', board(), pageOf('0e2'));
    wait(HOLD_MS);
    fireMouse('pointermove', board(), pageOf('0e4'));
    fireMouse('pointerup', board(), pageOf('0e4'));
    expect(arrows()).toHaveLength(1);
    cleanup();
    platform.OS = 'android';
    show();
    const { cells } = boardView(3, 0, parseFloat(screen.getByTestId('multi-seat-board').style.width || getComputedStyle(screen.getByTestId('multi-seat-board')).width));
    const finger = (type: 'touchstart' | 'touchmove' | 'touchend', name: string) => {
      const { x, y } = cells[nameIndex(name)].centre;
      fireTouch(type, screen.getByTestId('multi-seat-surface'), [{ id: 0, x: x + 777, y: y + 555, locationX: x, locationY: y }]);
    };
    finger('touchstart', '0e2');
    wait(HOLD_MS);
    finger('touchmove', '1c3');
    finger('touchend', '1c3');
    expect(arrows()).toHaveLength(1);
    expectArrow(0, '0e2', '1c3');
  });
});

describe('the rest of the screen', () => {
  it('the rules sheet opens and closes', () => {
    show();
    press('Rules');
    expect(screen.getByText('How to play 3 Player Chess')).toBeTruthy();
    expect(screen.getByText('Through the centre')).toBeTruthy();
    fireEvent.click(screen.getByTestId('rules-close'));
    wait(1000);
    expect(screen.queryByText('Through the centre')).toBeNull();
  });

  it('back, and Back to menu after the end, leave the game; Undo is off at the start and after the end', () => {
    const onExit = vi.fn();
    show({ onExit });
    press('Undo');
    expect(text('game-status')).toBe('Red to move');
    fireEvent.click(screen.getByText('‹ Menu'));
    expect(onExit).toHaveBeenCalledTimes(1);
    for (const seat of ['Red', 'Blue']) {
      press('Resign');
      press(`${seat} resigns`);
    }
    press('Undo');
    expect(text('game-status')).toBe('Game over — Yellow wins');
    fireEvent.click(screen.getByTestId('back-to-menu'));
    expect(onExit).toHaveBeenCalledTimes(2);
  });
});
