import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AccountBusyError from '../../components/AccountBusyError';

// command #70b: the "already playing a game on another device" refusal offers the rejoin when this device has the record, otherwise how to free the seat
const PLAYING = 'This account is already playing a game on another device. Rejoin that game or finish it first.';

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('AccountBusyError', () => {
  it('this device has the record: "Return to your game" reopens it', async () => {
    const rejoin = vi.fn();
    render(<AccountBusyError error={PLAYING} style={{}} findSavedGame={async () => rejoin} />);
    await flush();
    expect(screen.getByText(PLAYING)).toBeTruthy();
    fireEvent.click(screen.getByTestId('account-busy-rejoin'));
    expect(rejoin).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('account-busy-help')).toBeNull();
  });

  it('no record here: says how to free the seat, no button', async () => {
    render(<AccountBusyError error={PLAYING} style={{}} findSavedGame={async () => null} />);
    await flush();
    expect(screen.getByTestId('account-busy-help').textContent).toMatch(/resign that game on the device that plays it, or wait - the game ends by itself/);
    expect(screen.queryByTestId('account-busy-rejoin')).toBeNull();
  });

  it('any other error is shown exactly as before, and the record is not even looked up', async () => {
    const find = vi.fn(async () => null);
    render(<AccountBusyError error="Could not reach the server." style={{}} findSavedGame={find} />);
    await flush();
    expect(screen.getByText('Could not reach the server.')).toBeTruthy();
    expect(find).not.toHaveBeenCalled();
    expect(screen.queryByTestId('account-busy-help')).toBeNull();
  });
});
