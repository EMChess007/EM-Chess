import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveGameSummary } from '../../types/multiplayer';

/**
 * The Spectate list NAMES the variant of a 2-player game (command #83, Capablanca C6b): the server sends every variant wire flag with each live game, and the row reads
 * "Capablanca · ana vs ben". The socket is the only thing replaced: the list is answered exactly as the server's `list_active_games` ack, rendered by the real screen.
 * An older server sends only `isChess960`: its rows must still render (a plain game unprefixed, a Chess960 game named).
 */
const harness = vi.hoisted(() => ({ two: [] as unknown[] }));
vi.mock('../../api/socket', () => ({
  connectSocket: () => ({
    on: () => {},
    off: () => {},
    timeout: () => ({
      emit: (event: string, _payload: unknown, ack?: (err: unknown, response?: unknown) => void) => {
        if (event === 'list_active_games') ack?.(null, { ok: true, games: harness.two });
        else ack?.(null, { ok: true, games: [] });
      },
    }),
  }),
  disconnectSocket: vi.fn(),
}));

import SpectateListScreen from '../SpectateListScreen';

// Every wire flag false, as LITERALS (the server's 16 keys; backend scripts/test-capablanca.mjs section 5 pins the server side).
const NONE = {
  isChess960: false,
  isKingOfTheHill: false,
  isThreeCheck: false,
  isSetupChess: false,
  isFogOfWar: false,
  isGiveaway: false,
  isAtomic: false,
  isDuckChess: false,
  isSpellChess: false,
  isHorde: false,
  isRacingKings: false,
  isTorpedo: false,
  isKnightmate: false,
  isCapablanca: false,
  isCapablancaRandom: false,
  isCrazyhouse: false,
};
const game = (roomId: string, white: string, black: string, flags: Partial<typeof NONE> = {}): ActiveGameSummary => ({ roomId, timeControlLabel: '10 min', whiteUsername: white, blackUsername: black, ...NONE, ...flags });

beforeEach(() => {
  harness.two = [];
});

describe('the Spectate list names a 2-player game\u2019s variant', () => {
  it('Capablanca and Capablanca Random rows carry their names; a Classic row has none', () => {
    harness.two = [game('r-capa', 'ana', 'ben', { isCapablanca: true }), game('r-crc', 'cy', 'di', { isCapablancaRandom: true }), game('r-cl', 'ed', 'flo')];
    render(<SpectateListScreen authToken={null} onWatch={() => {}} onWatchFour={() => {}} onBack={() => {}} />);
    expect(screen.getByTestId('spectate-two-r-capa').textContent).toContain('Capablanca · ana vs ben');
    expect(screen.getByTestId('spectate-two-r-crc').textContent).toContain('Capablanca Random · cy vs di');
    expect(screen.getByTestId('spectate-two-r-cl').textContent).toContain('ed vs flo');
    expect(screen.getByTestId('spectate-two-r-cl').textContent).not.toContain('·');
    expect(screen.getByTestId('spectate-two-r-capa').textContent).not.toContain('Capablanca Random');
  });

  it('every other variant is named the way its matchmaking title names it', () => {
    harness.two = [
      game('r-horde', 'a', 'b', { isHorde: true }),
      game('r-rk', 'c', 'd', { isRacingKings: true }),
      game('r-zh', 'e', 'f', { isCrazyhouse: true }),
      game('r-fow', 'g', 'h', { isFogOfWar: true }),
    ];
    render(<SpectateListScreen authToken={null} onWatch={() => {}} onWatchFour={() => {}} onBack={() => {}} />);
    expect(screen.getByTestId('spectate-two-r-horde').textContent).toContain('Horde · a vs b');
    expect(screen.getByTestId('spectate-two-r-rk').textContent).toContain('Racing Kings · c vs d');
    expect(screen.getByTestId('spectate-two-r-zh').textContent).toContain('Crazyhouse · e vs f');
    expect(screen.getByTestId('spectate-two-r-fow').textContent).toContain('Fog of War · g vs h');
  });

  it('an older server that sends only isChess960 still renders: Chess960 named, a plain game unprefixed', () => {
    harness.two = [
      { roomId: 'old-960', timeControlLabel: '5 min', isChess960: true, whiteUsername: 'x', blackUsername: 'y' },
      { roomId: 'old-plain', timeControlLabel: '5 min', isChess960: false, whiteUsername: 'u', blackUsername: 'v' },
    ];
    render(<SpectateListScreen authToken={null} onWatch={() => {}} onWatchFour={() => {}} onBack={() => {}} />);
    expect(screen.getByTestId('spectate-two-old-960').textContent).toContain('Chess960 · x vs y');
    expect(screen.getByTestId('spectate-two-old-plain').textContent).toContain('u vs v');
    expect(screen.getByTestId('spectate-two-old-plain').textContent).not.toContain('·');
  });

  it('tapping a Capablanca row opens THAT game to watch', () => {
    harness.two = [game('r-cl', 'ed', 'flo'), game('r-capa', 'ana', 'ben', { isCapablanca: true })];
    const onWatch = vi.fn();
    render(<SpectateListScreen authToken={null} onWatch={onWatch} onWatchFour={() => {}} onBack={() => {}} />);
    fireEvent.click(screen.getByTestId('spectate-two-r-capa'));
    expect(onWatch).toHaveBeenCalledTimes(1);
    expect((onWatch.mock.calls[0][0] as ActiveGameSummary).roomId).toBe('r-capa');
    expect((onWatch.mock.calls[0][0] as ActiveGameSummary).isCapablanca).toBe(true);
  });
});
