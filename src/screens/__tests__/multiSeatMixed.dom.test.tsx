import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseMultiSeatBotLine } from '../../../scripts/android/lib/multiSeatBotLine.mjs';
import AppAlertHost from '../../components/AppAlert';
import { clearDiagnosticLog, getDiagnosticLog } from '../../logic/diagnosticLog';
import { findMove, gameFrom, parsePosition, playMove, serializePosition, startGame, type MultiSeatState } from '../../logic/multiSeat';
import { runMultiSeatBotRequest, type MultiSeatBotJob, type MultiSeatBotReply } from '../../logic/multiSeatBotProtocol';
import { defaultSetup, type MultiSeatSetup } from '../../logic/multiSeatSetup';
import { setAutoTurn } from '../../logic/multiSeatViewSettings';
import { cellOf, fireTouch } from '../../test/domKit';
import type { TimeControl } from '../../types/timeControl';
import MultiSeatGameScreen from '../MultiSeatGameScreen';
import MultiSeatSetupScreen from '../MultiSeatSetupScreen';

/**
 * 3 PLAYER CHESS WITH BOTS, RENDERED (commands #90, #91): one human and two bots, two humans and a bot, and the setup screen. The real screen, engine, search, clocks and touch layer on fake timers; only the WebView is replaced. `bridge.answer` answers as the page
 * does (the protocol, in-process), with a scripted move, or not at all: then the in-app JS runner plays. A finger goes where the board DRAWS a cell.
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

const HUMAN = { kind: 'human' } as const;
const AMATEUR = { kind: 'bot', elo: 1200 } as const;
const BLUE_ALONE: MultiSeatSetup = [AMATEUR, HUMAN, AMATEUR];
const TWO_HUMANS: MultiSeatSetup = [HUMAN, HUMAN, AMATEUR];
const NO_CLOCK: TimeControl = { id: 'unlimited', label: 'No time limit', initialSeconds: 0, incrementSeconds: 0, category: 'unlimited' };
const FIVE_MINUTES: TimeControl = { id: 'blitz-5', label: '5 min', initialSeconds: 300, incrementSeconds: 0, category: 'blitz' };
const BOARD = { left: 13, top: 200 };
const PREMOVE_COLOR = '#8ec5ff';
/** Longer than any bot thinks (at most 2.5 s a move). */
const ONE_BOT = 2600;

const inProcess = (job: MultiSeatBotJob): MultiSeatBotReply => runMultiSeatBotRequest({ v: 1, id: 1, ...job }, () => 0);
/** The bots play these moves, in this order; then nothing comes any more. */
function script(moves: string): void {
  const queue = moves.split(' ');
  bridge.answer = async () => {
    const move = queue.shift();
    return move === undefined ? new Promise(() => undefined) : { v: 1, id: 1, move, depth: 2, nodes: 100, ms: 5, budgetReached: true };
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
  bridge.jobs = [];
  bridge.answer = async (job) => inProcess(job);
  await clearDiagnosticLog();
  await setAutoTurn(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = (text: string): MultiSeatState => gameFrom(parsePosition(text)!).state;
/** In steps of one bot's move at most: React shows a move, and so asks the next bot, only when an `act` ends. */
async function wait(ms: number): Promise<void> {
  for (let left = ms; left >= 0; left -= ONE_BOT) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, ONE_BOT))));
}
const show = (props: Partial<ComponentProps<typeof MultiSeatGameScreen>> = {}) =>
  render(
    <>
      <MultiSeatGameScreen setup={defaultSetup(3)} timeControl={NO_CLOCK} seed={5} onExit={() => undefined} {...props} />
      <AppAlertHost />
    </>,
  );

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
const touch = (type: 'touchstart' | 'touchmove' | 'touchend', name: string) => fireTouch(type, board(), [{ id: 0, ...pageOf(name) }]);
function tap(...names: string[]): void {
  for (const name of names) {
    touch('touchstart', name);
    touch('touchend', name);
  }
}
const premoved = (): string[] => polygons().flatMap(({ fill }, cell) => (fill === PREMOVE_COLOR ? [`${cell >> 5}${'abcdefgh'[cell & 7]}${((cell >> 3) & 3) + 1}`] : []));
/** The seat whose back rank is drawn lowest: the one at the bottom. */
const lowest = () => [0, 1, 2].reduce((low, seat) => (pageOf(`${seat}e1`).y > pageOf(`${low}e1`).y ? seat : low));
const pieceOn = (name: string) => cellOf(name).querySelector('[data-seat-piece]')?.getAttribute('data-seat-piece') ?? null;
const text = (id: string) => screen.getByTestId(id).textContent;
const status = () => text('game-status');
const press = (label: string) => fireEvent.click(screen.getByText(label));
const lines = () => getDiagnosticLog().map((line) => parseMultiSeatBotLine(line)).filter((line) => line !== null);

describe('the bots answer', () => {
  it('after the human\'s move both bots play the WebView\'s moves, each for its seat, and the turn is back; the search is the protocol\'s', async () => {
    show();
    expect([0, 1, 2].map((seat) => text(`seat-player-${seat}`))).toEqual(['You', 'Amateur', 'Amateur']);
    expect(status()).toBe('Your move');
    await wait(ONE_BOT);
    expect(bridge.jobs).toEqual([]); // the human's own turn asks nobody

    tap('0e2', '0e4');
    expect(status()).toBe('Blue (Amateur) is thinking…');
    const first = bridge.jobs[0] as MultiSeatBotJob;
    expect(first).toMatchObject({ elo: 1200, nodeBudget: 8000 });
    expect(first.maxMs).toBeLessThanOrEqual(2500);
    const blue = inProcess(first).move!;
    await wait(700); // it thinks for at least 0.8 s
    expect(status()).toBe('Blue (Amateur) is thinking…');
    await wait(ONE_BOT - 700);
    const [from, to] = blue.split('-');
    expect([pieceOn(from), pieceOn(to)?.[0]]).toEqual([null, '1']);
    expect(status()).toBe('Yellow (Amateur) is thinking…');
    await wait(ONE_BOT);
    expect(status()).toBe('Your move');
    expect(bridge.jobs).toHaveLength(2);
    expect(lines().map(({ runner, seat, elo, budget }) => ({ runner, seat, elo, budget }))).toEqual([
      { runner: 'webview', seat: 1, elo: 1200, budget: 8000 },
      { runner: 'webview', seat: 2, elo: 1200, budget: 8000 },
    ]);
  });

  it('without the WebView the JS runner plays, the same move', async () => {
    let would: MultiSeatBotReply | null = null;
    bridge.answer = async (job) => {
      would ??= inProcess(job);
      throw new Error('no WebView here');
    };
    show();
    tap('0e2', '0e4');
    await wait(ONE_BOT);
    expect(getDiagnosticLog().some((line) => line.includes('[multi-seat-bot] webview not used (no WebView here) -> runner js'))).toBe(true);
    expect(lines()[0]).toMatchObject({ runner: 'js', seat: 1, nodes: would!.nodes });
    const [, to] = would!.move!.split('-');
    expect(pieceOn(to)?.[0]).toBe('1');
  });

  it('an illegal answer is never played: the JS runner answers instead', async () => {
    script('1e2-1e2');
    show();
    tap('0e2', '0e4');
    await wait(ONE_BOT);
    expect(getDiagnosticLog().some((line) => line.includes('webview not used (its answer 1e2-1e2 is not a legal move) -> runner js'))).toBe(true);
    expect(status()).toBe('Yellow (Amateur) is thinking…');
  });

  it('the human plays Blue: Red\'s bot begins, the board is Blue\'s and stays Blue\'s', async () => {
    script('0e2-0e4 2e2-2e4');
    show({ setup: BLUE_ALONE });
    expect(screen.queryByText('Auto-turn')).toBeNull(); // nothing to turn to
    expect(screen.queryByText('Rotate')).toBeNull();
    expect(status()).toBe('Red (Amateur) is thinking…');
    expect(lowest()).toBe(1);
    await wait(ONE_BOT);
    expect(status()).toBe('Your move');
    expect(lowest()).toBe(1);
    tap('1d2', '1d4');
    expect(pieceOn('1d4')).toBe('1:p');
    await wait(ONE_BOT);
    expect(pieceOn('2e4')).toBe('2:p');
    expect(lowest()).toBe(1);
  });

  it('a bot\'s think time comes off its own clock', async () => {
    script('1e2-1e4');
    show({ timeControl: FIVE_MINUTES });
    tap('0e2', '0e4');
    await wait(ONE_BOT);
    expect(text('seat-time-0')).toBe('5:00');
    expect(text('seat-time-1')).toMatch(/^4:5\d$/);
  });

  it('the human cannot move a bot\'s pieces', async () => {
    script('');
    show();
    tap('0e2', '0e4');
    tap('1e2', '1e4');
    expect(pieceOn('1e2')).toBe('1:p');
    expect(screen.queryByTestId('premove-queued')).toBeNull();
  });
});

describe('premoves', () => {
  /** Red has moved; the bots play these two moves, one per ONE_BOT. */
  function start(bots: string): void {
    script(bots);
    show();
    tap('0e2', '0e4');
  }

  it('queued by tapping while a bot thinks, shown, kept through both bots\' moves, and played on the human\'s turn', async () => {
    start('1e2-1e4 2e2-2e4');
    tap('0d2', '0d4');
    expect(text('premove-queued')).toContain('Premove queued: 0d2-0d4');
    expect(premoved().sort()).toEqual(['0d2', '0d4']);
    expect(pieceOn('0d2')).toBe('0:p');
    await wait(ONE_BOT);
    expect(status()).toContain('Yellow');
    expect(premoved()).toHaveLength(2);
    await wait(ONE_BOT);
    expect(pieceOn('0d4')).toBe('0:p');
    expect(screen.queryByTestId('premove-queued')).toBeNull();
    expect(premoved()).toEqual([]);
    expect(status()).toBe('Blue (Amateur) is thinking…');
  });

  it('by dragging too; a new one replaces the old one; Cancel drops it', async () => {
    start('1e2-1e4 2e2-2e4');
    touch('touchstart', '0g1');
    touch('touchmove', '0f3');
    touch('touchend', '0f3');
    expect(text('premove-queued')).toContain('0g1-0f3');
    tap('0b1', '0c3');
    expect(text('premove-queued')).toContain('0b1-0c3');
    expect(premoved().sort()).toEqual(['0b1', '0c3']);
    fireEvent.click(screen.getByLabelText('Cancel premove'));
    expect(premoved()).toEqual([]);
    await wait(2 * ONE_BOT);
    expect(status()).toBe('Your move');
    expect(pieceOn('0b1')).toBe('0:n');
  });

  it('a piece selected for a premove stays selected through a bot\'s move', async () => {
    start('1e2-1e4 2e2-2e4');
    tap('0d2');
    await wait(ONE_BOT);
    tap('0d4');
    expect(text('premove-queued')).toContain('0d2-0d4');
  });

  it('no longer legal when the turn comes: not played, and the player is told; the line goes after a few seconds', async () => {
    start('1e2-1e4 2e2-2e4');
    tap('0a1', '0a4'); // through its own pawn
    expect(text('premove-queued')).toContain('0a1-0a4');
    await wait(2 * ONE_BOT);
    expect(status()).toBe('Your move');
    expect(pieceOn('0a1')).toBe('0:r');
    expect(text('premove-cancelled')).toBe('Premove was no longer legal — cancelled.');
    await wait(5000);
    expect(screen.queryByTestId('premove-cancelled')).toBeNull();
  });

  it('a promotion asks for the piece when it is queued', async () => {
    script('1h1-1h2 2e1-2d1');
    show({ startFrom: at('8/8/8/4,0K,3|8/8/1,0P,6/7,1K|8/8/8/4,2K,3 0 - - - 0') });
    tap('0e1', '0d1');
    tap('1b2', '1b1');
    fireEvent.click(screen.getByLabelText('Promote to Knight'));
    expect(text('premove-queued')).toContain('1b2-1b1=N');
    await wait(2 * ONE_BOT);
    expect(pieceOn('1b1')).toBe('0:n');
  });

  it('dropped with a word when the human goes out, and nobody can premove any more', async () => {
    // Yellow's rook holds Red's second rank; its other one mates on the first.
    script('1d1-1c1 0a3-0a1');
    show({ startFrom: at('8/2R,7/1,2R,6/5,0K,2|8/8/8/3,1K,4|8/8/8/4,2K,3 0 - - - 0') });
    tap('0f1', '0e1');
    tap('0e1', '0d1');
    expect(text('premove-queued')).toContain('0e1-0d1');
    await wait(2 * ONE_BOT);
    expect(text('seat-status-0')).toBe('eliminated: checkmated');
    expect(screen.queryByTestId('premove-queued')).toBeNull();
    expect(premoved()).toEqual([]);
    expect(pieceOn('0e1')).toBe('0:k');
    expect(status()).toBe('Blue (Amateur) is thinking…');
    tap('0e1', '0d1');
    expect(screen.queryByTestId('premove-queued')).toBeNull();
  });

  it('Undo and New Game drop it', async () => {
    start('1e2-1e4 2e2-2e4');
    tap('0d2', '0d4');
    press('Undo');
    expect(status()).toBe('Your move');
    expect(premoved()).toEqual([]);
    expect(pieceOn('0e2')).toBe('0:p');
    await wait(2 * ONE_BOT);
    expect(status()).toBe('Your move'); // the cancelled search plays nothing
  });
});

describe('out and over', () => {
  // Red mates Blue with 0d1-1e1; then Yellow plays on.
  const MATE_IN_ONE = '8/7,0P/5,0P,0P,1/3,0R,2,0K,1|8/1N,7/5,1P,1P,1P/6,1K,1|8/8/5,2P,2P,2P/3,2R,2,2K,1 0 - - - 0';

  it('a mated bot turns grey and is skipped', async () => {
    script('2f2-2f3');
    show({ startFrom: at(MATE_IN_ONE) });
    tap('0d1', '1e1');
    expect(text('seat-status-1')).toBe('eliminated: checkmated');
    expect(cellOf('1a3').getAttribute('aria-label')).toBe('1a3, eliminated Blue knight');
    expect(status()).toBe('Yellow (Amateur) is thinking…');
    await wait(ONE_BOT);
    expect(status()).toBe('Your move');
    expect(bridge.jobs).toHaveLength(1);
  });

  it('the last bot is mated: the result card names the players, Rematch starts a new game', async () => {
    show({ startFrom: at('8/8/8/4,0K,3|1,0R,6/8/0R,7/6,1K,1|8/8/8/4,2K,3 0 - - 2r 0') });
    tap('1b4', '1b1');
    expect(status()).toBe('Game over — Red wins');
    const rows = within(screen.getByTestId('result-card')).getAllByTestId(/^result-row-/).map((row) => row.textContent);
    expect(rows).toEqual(['1.Red (You)winner', '2.Blue (Amateur)eliminated second: checkmated', '3.Yellow (Amateur)eliminated first: resigned']);
    await wait(ONE_BOT);
    expect(bridge.jobs).toEqual([]);
    press('Rematch');
    expect(screen.queryByTestId('result-card')).toBeNull();
    expect(status()).toBe('Your move');
    expect(pieceOn('0e2')).toBe('0:p');
  });

  it('the human resigns: grey, and the bots play on; no Resign any more, a tap does nothing', async () => {
    show();
    press('Resign');
    fireEvent.click(screen.getAllByText('Resign').at(-1)!);
    await wait(0);
    expect(text('seat-status-0')).toBe('eliminated: resigned');
    expect(status()).toBe('Blue (Amateur) is thinking…');
    await wait(ONE_BOT);
    expect(status()).toBe('Yellow (Amateur) is thinking…');
    tap('0e2', '0e4');
    expect(screen.queryByTestId('premove-queued')).toBeNull();
    expect(pieceOn('0e2')).toBe('0:p');
    await wait(ONE_BOT);
    expect(status()).toBe('Blue (Amateur) is thinking…');
  });

  it('Undo takes the human back to the last own turn', async () => {
    script('1e2-1e4 2e2-2e4');
    show();
    tap('0e2', '0e4');
    await wait(2 * ONE_BOT);
    expect(pieceOn('2e4')).toBe('2:p');
    press('Undo');
    expect([pieceOn('0e2'), pieceOn('1e2'), pieceOn('2e2')]).toEqual(['0:p', '1:p', '2:p']);
    expect(status()).toBe('Your move');
  });
});

describe('two humans and a bot', () => {
  it('the board turns to the human to move; while the bot plays it is already the next human\'s', async () => {
    script('2e2-2e4');
    show({ setup: TWO_HUMANS });
    expect([0, 1, 2].map((seat) => text(`seat-player-${seat}`))).toEqual(['Human', 'Human', 'Amateur']);
    expect([lowest(), status()]).toEqual([0, 'Red to move']);
    tap('0e2', '0e4');
    expect([lowest(), status()]).toEqual([1, 'Blue to move']);
    expect(bridge.jobs).toEqual([]); // the bot is not asked yet
    tap('1e2', '1e4');
    expect(pieceOn('1e4')).toBe('1:p');
    expect([lowest(), status()]).toEqual([0, 'Yellow (Amateur) is thinking…']);
    await wait(ONE_BOT);
    expect(pieceOn('2e4')).toBe('2:p');
    expect([lowest(), status()]).toEqual([0, 'Red to move']);
    expect(lines().map(({ runner, seat }) => ({ runner, seat }))).toEqual([{ runner: 'webview', seat: 2 }]);
  });

  it('only the human at the bottom premoves, and only while the bot plays; it is played on that turn', async () => {
    script('2e2-2e4');
    show({ setup: TWO_HUMANS });
    tap('0e2', '0e4');
    tap('0d2', '0d4'); // Blue, a human, is to move: Red queues nothing
    expect(screen.queryByTestId('premove-queued')).toBeNull();
    tap('1e2', '1e4');
    tap('1d2', '1d4'); // Red is next, not Blue
    expect(screen.queryByTestId('premove-queued')).toBeNull();
    tap('0d2', '0d4');
    expect(text('premove-queued')).toContain('0d2-0d4');
    await wait(ONE_BOT);
    expect(pieceOn('0d4')).toBe('0:p');
    expect(screen.queryByTestId('premove-queued')).toBeNull();
    expect(status()).toBe('Blue to move');
  });

  it('a queued premove dies with its owner and never becomes the other human\'s', async () => {
    script('2e2-2e4 2e2-2e4'); // the resignation makes a new position: the bot is asked again
    show({ setup: TWO_HUMANS });
    tap('0e2', '0e4');
    tap('1e2', '1e4');
    tap('0d2', '0d4');
    press('Resign');
    press('Red resigns');
    await wait(0);
    expect(text('seat-status-0')).toBe('eliminated: resigned');
    expect(screen.queryByTestId('premove-queued')).toBeNull();
    expect(lowest()).toBe(1);
    await wait(ONE_BOT);
    expect(status()).toBe('Blue to move');
    expect(pieceOn('0d2')).toBe('0:p');
  });

  it('Undo: over the bot\'s move to the last human\'s, then one human move at a time', async () => {
    script('2e2-2e4');
    show({ setup: TWO_HUMANS });
    tap('0e2', '0e4');
    tap('1e2', '1e4');
    await wait(ONE_BOT);
    press('Undo');
    expect([pieceOn('0e4'), pieceOn('1e2'), pieceOn('2e2')]).toEqual(['0:p', '1:p', '2:p']);
    expect([lowest(), status()]).toEqual([1, 'Blue to move']);
    press('Undo');
    expect([lowest(), status()]).toEqual([0, 'Red to move']);
    expect(pieceOn('0e2')).toBe('0:p');
  });

  it('only the humans may resign; Auto-turn off keeps the board as it is, Rotate turns it by hand', () => {
    show({ setup: TWO_HUMANS });
    press('Resign');
    expect(screen.getByText('Red resigns')).toBeTruthy();
    expect(screen.getByText('Blue resigns')).toBeTruthy();
    expect(screen.queryByText('Yellow resigns')).toBeNull();
    fireEvent.click(screen.getByText('Cancel'));
    press('Auto-turn');
    tap('0e2', '0e4');
    expect([lowest(), status()]).toEqual([0, 'Blue to move']);
    press('Rotate');
    expect(lowest()).toBe(1);
  });
});

describe('the setup screen', () => {
  function Host({ onPickBot, onContinue, onSetup }: { onPickBot: (seat: number) => void; onContinue: () => void; onSetup: (setup: MultiSeatSetup) => void }) {
    const [setup, setSetup] = useState(defaultSetup(3));
    onSetup(setup);
    return <MultiSeatSetupScreen setup={setup} onChange={setSetup} onPickBot={onPickBot} onContinue={onContinue} onBack={() => undefined} />;
  }
  function open() {
    const seen = { setup: defaultSetup(3), onPickBot: vi.fn(), onContinue: vi.fn() };
    render(<Host onPickBot={seen.onPickBot} onContinue={seen.onContinue} onSetup={(next) => (seen.setup = next)} />);
    return seen;
  }
  const kinds = (setup: MultiSeatSetup) => setup.map(({ kind }) => kind);

  it('three seats, Red the human; each seat is switched between Human and Bot by itself', () => {
    const seen = open();
    expect([0, 1, 2, 3].map((seat) => screen.queryByTestId(`seat-card-${seat}`)?.textContent?.match(/^(Red|Blue|Yellow)/)?.[0])).toEqual(['Red', 'Blue', 'Yellow', undefined]);
    expect(kinds(seen.setup)).toEqual(['human', 'bot', 'bot']);
    expect(screen.queryByTestId('pick-bot-0')).toBeNull();
    fireEvent.click(screen.getByLabelText('Yellow: human'));
    expect(kinds(seen.setup)).toEqual(['human', 'bot', 'human']);
    expect(screen.queryByTestId('pick-bot-2')).toBeNull();
    fireEvent.click(screen.getByLabelText('Red: bot'));
    expect(seen.setup).toEqual([AMATEUR, AMATEUR, HUMAN]);
    expect(screen.getByLabelText('Red bot: Amateur, change')).toBeTruthy();
  });

  it('a level for each bot; then the time control', () => {
    const seen = open();
    fireEvent.click(screen.getByLabelText('Blue bot: Amateur, change'));
    expect(seen.onPickBot).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByLabelText('Yellow bot: Amateur, change'));
    expect(seen.onPickBot).toHaveBeenLastCalledWith(2);
    fireEvent.click(screen.getByText('Choose time control'));
    expect(seen.onContinue).toHaveBeenCalledTimes(1);
  });

  it('three bots cannot start', () => {
    const seen = open();
    fireEvent.click(screen.getByLabelText('Red: bot'));
    expect(screen.getByText('At least one seat must be a human.')).toBeTruthy();
    fireEvent.click(screen.getByText('Choose time control'));
    expect(seen.onContinue).not.toHaveBeenCalled();
  });

  it('says what the game is, and opens its rules', () => {
    open();
    fireEvent.click(screen.getByTestId('how-to-play'));
    expect(screen.getAllByText(/3 Player Chess/).length).toBeGreaterThan(1);
  });
});

it('the job a bot gets is the position on the board, with its history', () => {
  show();
  tap('0g1', '0f3');
  const expected = playMove(startGame(3), findMove(startGame(3), '0g1-0f3')!).state;
  const job = bridge.jobs[0] as MultiSeatBotJob;
  expect(job.position).toBe(serializePosition(expected));
  expect(job.seen).toEqual(expected.seen);
  expect(Object.keys(job.seen)).toHaveLength(2);
});
