import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createClock, initialState, type FourPlayerClock, type SeatConfig } from '../../logic/fourPlayer';
import FourPlayerSeatStrip from '../FourPlayerSeatStrip';

/**
 * THE LOCAL 4-SEAT CLOCKS SHOW TENTHS UNDER 10 s (command #73): the strip draws every seat's time through the app-wide formatter (logic/time.ts). The local screen's clock state already
 * changes every 200 ms (useFourPlayerClock), which is the tenths rate; no extra tick was added. 'No time limit' draws no time at all.
 */
const SEATS: SeatConfig = [{ kind: 'human' }, { kind: 'human' }, { kind: 'human' }, { kind: 'human' }] as unknown as SeatConfig;

describe('FourPlayerSeatStrip clocks (local)', () => {
  it('whole seconds from 10 s up (floored), tenths under it, 0:00.0 at the end', () => {
    const clock: FourPlayerClock = { enabled: true, incrementSeconds: 0, seconds: [7.46, 600, 59.2, 0] };
    render(<FourPlayerSeatStrip state={initialState()} seats={SEATS} clock={clock} />);
    expect(screen.getByTestId('seat-0').textContent).toContain('0:07.4');
    expect(screen.getByTestId('seat-1').textContent).toContain('10:00');
    expect(screen.getByTestId('seat-2').textContent).toContain('0:59');
    expect(screen.getByTestId('seat-3').textContent).toContain('0:00.0');
    expect(screen.getByTestId('seat-0').getAttribute('aria-label')).toContain('0:07.4 left');
  });

  it('a game with no time limit draws no clock', () => {
    render(<FourPlayerSeatStrip state={initialState()} seats={SEATS} clock={createClock(300, 0, false)} />);
    expect(screen.getByTestId('seat-0').textContent).not.toMatch(/\d:\d\d/);
  });
});
