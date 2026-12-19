import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MoreScreen from '../MoreScreen';
import OpenSourceLicensesScreen from '../OpenSourceLicensesScreen';

/**
 * More -> About -> Open-source licenses (command #71, CHECKLIST.md K13), rendered. The screen shows the same data as THIRD_PARTY_NOTICES.md (licenseNotices.test.ts
 * checks the files agree); here: the About entry opens it, the GPL statement and the engine's licence are on it, and the npm list renders. Literals on purpose.
 */
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('@sentry/react-native', () => ({ init: () => {}, captureException: () => {}, captureMessage: () => {}, wrap: (c: unknown) => c, addBreadcrumb: () => {}, setUser: () => {}, setTag: () => {} }));
vi.mock('../../api/client', () => ({ api: {} }));

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const noop = () => {};

describe('More -> About -> Open-source licenses', () => {
  it('the More tab has an About section whose "Open-source licenses" entry calls onOpenLicenses', () => {
    const onOpenLicenses = vi.fn();
    render(
      <MoreScreen
        authUser={null}
        onAuthPress={noop}
        onLogout={noop}
        onOpenEngines={noop}
        onOpenThemes={noop}
        onOpenAchievements={noop}
        onOpenLeaderboard={noop}
        onOpenRatingHistory={noop}
        onOpenDiagnosticLogs={noop}
        onOpenLicenses={onOpenLicenses}
      />,
    );
    expect(screen.getByText('About')).toBeTruthy();
    fireEvent.click(screen.getByText('Open-source licenses'));
    expect(onOpenLicenses).toHaveBeenCalledTimes(1);
  });

  it('the screen states the app licence and lists Stockfish (GPL-3.0), the pieces, the font, and npm packages', () => {
    const onBack = vi.fn();
    render(<OpenSourceLicensesScreen onBack={onBack} />);
    expect(screen.getByText('Open-source licenses')).toBeTruthy();
    expect(screen.getByText(/GNU General Public License, version 3 or later\. Copyright \(c\) 2026 Emmanouil Kyriakis/)).toBeTruthy();
    expect(screen.getByText('Stockfish 19 (stockfish.js)')).toBeTruthy();
    expect(screen.getAllByText('GPL-3.0').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Cburnett chess pieces')).toBeTruthy();
    expect(screen.getByText('OFL-1.1')).toBeTruthy();
    expect(screen.getByText(/^npm packages \(\d+\)$/)).toBeTruthy();
    expect(screen.getAllByText(/^@babel\/core /).length).toBe(1); // the first rows of the npm list are rendered
    fireEvent.click(screen.getByText('‹ Back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
