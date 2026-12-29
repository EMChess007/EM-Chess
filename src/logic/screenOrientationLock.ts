import { useEffect } from 'react';
import { AppState, Dimensions, useWindowDimensions } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { logDiagnostic } from './diagnosticLog';

/**
 * Capablanca C3 (command #78): the one place that turns the screen. The app is portrait (app.json `orientation`); a Capablanca game locks the window to LANDSCAPE
 * (either side: OrientationLock.LANDSCAPE is Android's sensorLandscape) while it is open and gives PORTRAIT back when it closes.
 *
 * - `useLandscapeLock()` is called by the Capablanca game screen: landscape on mount, again whenever the app comes back to the foreground (the system may have
 *   handed the window another orientation meanwhile), portrait on unmount (back, Menu, a navigation reset - every way the screen goes away unmounts it). A
 *   rematch keeps the screen mounted, so it stays landscape.
 * - `restorePortraitAtLaunch()` is called once by App at start: after a crash or a JS reload the Activity keeps the orientation it last had, so a launch that is not
 *   inside a landscape screen locks portrait again.
 * Every lock goes through ONE queue, in order (leaving one Capablanca game and opening the next one must end landscape, whatever the native side's timing), and
 * a refused lock (web outside fullscreen, iOS 27 resizable windows: the SDK 58 docs) is logged and ignored: the screen lays itself out for whatever window it
 * gets (capablancaLandscapeLayout / isLandscapeWindow), so a refused lock never breaks the game.
 */

let landscapeHolders = 0;
let queue: Promise<void> = Promise.resolve();

/** ScreenOrientation.Orientation (expo-screen-orientation 58) by number, for the Diagnostics lines. */
const ORIENTATION_NAMES: Record<number, string> = { 0: 'UNKNOWN', 1: 'PORTRAIT_UP', 2: 'PORTRAIT_DOWN', 3: 'LANDSCAPE_LEFT', 4: 'LANDSCAPE_RIGHT' };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** "800x360 landscape": the app's own window (dp), as useWindowDimensions reads it. */
export function describeWindow(width: number, height: number): string {
  return `${Math.round(width)}x${Math.round(height)} ${width > height ? 'landscape' : 'portrait'}`;
}

/**
 * Command #78b: EVIDENCE. The release APK's Capablanca game stayed at display rotation 0 on the emulator and the app said nothing about its lock, so the log could not tell
 * whether the lock was refused, applied without turning the screen, or turned it after the check. Every request is now written to Diagnostics (More -> Diagnostics, which
 * the Android run prints on a failure): the request, its outcome (applied or the error), and once it has settled what the native side reports
 * (ScreenOrientation.getOrientationAsync) and the window the app has at that moment. The window the app gets AFTER the rotation is logged by useLandscapeLock.
 */
async function applyLock(lock: ScreenOrientation.OrientationLock, what: string): Promise<void> {
  logDiagnostic(`[orientation] ${what} lock requested (OrientationLock ${lock})`);
  try {
    await ScreenOrientation.lockAsync(lock);
  } catch (error: unknown) {
    logDiagnostic(`[orientation] ${what} lock refused: ${errorText(error)}`);
    return;
  }
  let reported: string;
  try {
    const orientation = await ScreenOrientation.getOrientationAsync();
    reported = `${ORIENTATION_NAMES[orientation] ?? 'UNKNOWN'} (${orientation})`;
  } catch (error: unknown) {
    reported = `unreadable: ${errorText(error)}`;
  }
  const window = Dimensions.get('window');
  logDiagnostic(`[orientation] ${what} lock applied; native orientation ${reported}; window ${describeWindow(window.width, window.height)}`);
}

function enqueueLock(lock: ScreenOrientation.OrientationLock, what: string): Promise<void> {
  // applyLock never rejects (it logs instead), so one refused lock never stops the ones queued after it
  queue = queue.then(() => applyLock(lock, what));
  return queue;
}

export function lockLandscape(): Promise<void> {
  return enqueueLock(ScreenOrientation.OrientationLock.LANDSCAPE, 'landscape');
}

export function restorePortrait(): Promise<void> {
  return enqueueLock(ScreenOrientation.OrientationLock.PORTRAIT_UP, 'portrait');
}

/** App start: portrait again unless a landscape screen already holds the lock (a child's effect runs before App's own). */
export function restorePortraitAtLaunch(): Promise<void> {
  return landscapeHolders === 0 ? restorePortrait() : queue;
}

/** How many mounted screens hold the landscape lock (tests). */
export function landscapeHolderCount(): number {
  return landscapeHolders;
}

/** `game` only names the screen in the Diagnostics lines (5 and 6 Player Chess use it too: command #94, MultiSeatWideBody). */
export function useLandscapeLock(game = 'Capablanca'): void {
  // Command #78b: the window this screen really gets, on mount and on every change (the rotation lands AFTER lockAsync resolves): proof of what the lock did.
  const { width, height } = useWindowDimensions();
  useEffect(() => {
    logDiagnostic(`[orientation] window ${describeWindow(width, height)} (${game} game open)`);
  }, [width, height, game]);
  useEffect(() => {
    landscapeHolders += 1;
    void lockLandscape();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void lockLandscape();
    });
    return () => {
      subscription.remove();
      landscapeHolders -= 1;
      if (landscapeHolders === 0) void restorePortrait();
    };
  }, []);
}
