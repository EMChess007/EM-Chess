import { act, render, renderHook, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ClockText from '../../components/ClockText';
import { createClockStore } from '../clockStore';
import type { PieceColor } from '../../types/chess';
import type { TimeControl } from '../../types/timeControl';
import { useChessClock } from '../useChessClock';

/**
 * The 2-player clock after command #72: the seconds live in a store, the screen (here: the hook's host) re-renders ONLY when the flag falls. Everything the clock did before is pinned:
 * the one-second tick for the side to move, the White-first flag, the increment, `consumeTime` (a bot's exact time), `autoTick: false`, `reset`, and a game with no clock.
 * Literals everywhere (no constant is read from the module under test); fake timers (no wall clock).
 */
const TC = (initialSeconds: number, incrementSeconds = 0): TimeControl => ({ id: 't', label: 't', initialSeconds, incrementSeconds, category: 'blitz' });

describe('useChessClock', () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => vi.useRealTimers());

  const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  function mount(timeControl: TimeControl, options?: { autoTick?: boolean }, over = false) {
    let renders = 0;
    const hook = renderHook(
      ({ turn }: { turn: PieceColor }) => {
        renders++;
        return useChessClock(timeControl, turn, over, options);
      },
      { initialProps: { turn: 'w' as PieceColor } }
    );
    return { hook, renders: () => renders };
  }

  it('ticks one second a second off the side to move, and the host does not render again', () => {
    const { hook, renders } = mount(TC(300));
    const first = renders();
    tick(3000);
    expect(hook.result.current.whiteSeconds).toBe(297);
    expect(hook.result.current.blackSeconds).toBe(300);
    expect(renders()).toBe(first);
    hook.rerender({ turn: 'b' });
    tick(2000);
    expect(hook.result.current.whiteSeconds).toBe(297);
    expect(hook.result.current.blackSeconds).toBe(298);
  });

  it('White running out ends the game for Black, with exactly one more render, and the clock stops at 0', () => {
    const { hook, renders } = mount(TC(3));
    const first = renders();
    tick(2000);
    expect(hook.result.current.timeoutWinner).toBeNull();
    expect(renders()).toBe(first);
    tick(1000);
    expect(hook.result.current.whiteSeconds).toBe(0);
    expect(hook.result.current.timeoutWinner).toBe('b');
    expect(renders()).toBe(first + 1);
    tick(5000);
    expect(hook.result.current.whiteSeconds).toBe(0);
    expect(hook.result.current.timeoutWinner).toBe('b');
    expect(renders()).toBe(first + 1);
  });

  it('Black running out ends the game for White', () => {
    const { hook } = mount(TC(2));
    hook.rerender({ turn: 'b' });
    tick(2000);
    expect(hook.result.current.timeoutWinner).toBe('w');
    expect(hook.result.current.blackSeconds).toBe(0);
  });

  it('applyIncrement adds the increment to that side only', () => {
    const { hook } = mount(TC(60, 5));
    act(() => hook.result.current.applyIncrement('b'));
    expect(hook.result.current.blackSeconds).toBe(65);
    expect(hook.result.current.whiteSeconds).toBe(60);
  });

  it('consumeTime subtracts exact milliseconds, never below 0, and a clock driven to 0 that way is a flag too', () => {
    const { hook } = mount(TC(10), { autoTick: false });
    tick(5000);
    expect(hook.result.current.whiteSeconds).toBe(10); // autoTick false: the wall clock does not run
    act(() => hook.result.current.consumeTime('w', 2500));
    expect(hook.result.current.whiteSeconds).toBe(7.5);
    act(() => hook.result.current.consumeTime('w', 60000));
    expect(hook.result.current.whiteSeconds).toBe(0);
    expect(hook.result.current.timeoutWinner).toBe('b');
  });

  it('reset restores both clocks and the flag', () => {
    const { hook } = mount(TC(2));
    tick(2000);
    expect(hook.result.current.timeoutWinner).toBe('b');
    act(() => hook.result.current.reset());
    expect(hook.result.current.timeoutWinner).toBeNull();
    expect(hook.result.current.whiteSeconds).toBe(2);
    expect(hook.result.current.blackSeconds).toBe(2);
    tick(1000);
    expect(hook.result.current.whiteSeconds).toBe(1);
  });

  it('a game over elsewhere stops the tick; a game with no clock never ticks or flags', () => {
    const over = mount(TC(300), undefined, true);
    tick(3000);
    expect(over.hook.result.current.whiteSeconds).toBe(300);
    const unlimited = mount({ id: 'u', label: 'u', initialSeconds: 0, incrementSeconds: 0, category: 'unlimited' });
    tick(3000);
    expect(unlimited.hook.result.current.hasClock).toBe(false);
    expect(unlimited.hook.result.current.timeoutWinner).toBeNull();
  });
});

describe('ClockText', () => {
  it('draws "label: m:ss" + suffix, follows the store, and draws only the label without a clock', () => {
    const store = createClockStore(125, 59.9);
    render(<ClockText store={store} color="w" label="White" showTime suffix=" · Checks: 1/3" />);
    render(<ClockText store={store} color="b" label="Black" showTime />);
    render(<ClockText store={store} color="b" label="You" showTime={false} />);
    expect(screen.getByText('White: 2:05 · Checks: 1/3')).toBeTruthy();
    expect(screen.getByText('Black: 0:59')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
    act(() => {
      store.setSeconds('w', 124);
      store.setSeconds('b', 3600);
    });
    expect(screen.getByText('White: 2:04 · Checks: 1/3')).toBeTruthy();
    expect(screen.getByText('Black: 1:00:00')).toBeTruthy();
  });

  it('re-renders only when its text changes: a sub-second change of the store is no render, and both clocks that change do so in the same commit', () => {
    const store = createClockStore(100, 100);
    let commits = 0;
    const texts = () => [screen.getByTestId('w').textContent, screen.getByTestId('b').textContent];
    render(
      <Profiler id="clocks" onRender={() => void commits++}>
        <div data-testid="w">
          <ClockText store={store} color="w" label="White" showTime />
        </div>
        <div data-testid="b">
          <ClockText store={store} color="b" label="Black" showTime />
        </div>
      </Profiler>
    );
    commits = 0; // the first draw does not count
    act(() => store.setSeconds('w', 99.5)); // 100 -> 99.5: floor 99, a new text
    expect(commits).toBe(1);
    act(() => store.setSeconds('w', 99.1)); // still 1:39: no render at all
    expect(commits).toBe(1);
    expect(texts()).toEqual(['White: 1:39', 'Black: 1:40']);
    act(() => {
      store.setSeconds('w', 98);
      store.setSeconds('b', 99);
    });
    expect(commits).toBe(2); // both texts changed in ONE commit
    expect(texts()).toEqual(['White: 1:38', 'Black: 1:39']);
  });
});
