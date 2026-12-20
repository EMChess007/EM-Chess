import { useEffect } from 'react';
import { AppState } from 'react-native';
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

function enqueueLock(lock: ScreenOrientation.OrientationLock, what: string): Promise<void> {
  queue = queue
    .then(() => ScreenOrientation.lockAsync(lock))
    .catch((error: unknown) => {
      logDiagnostic(`[orientation] ${what} lock refused: ${error instanceof Error ? error.message : String(error)}`);
    });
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

export function useLandscapeLock(): void {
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
