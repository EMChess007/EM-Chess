import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * How a pass-and-play multi-seat game turns its board (command #89): to the player to move after every move (the default), or not at all. Kept between games and restarts; the same
 * in-memory cache as soundSettings.ts. Only the game screen reads it, when it opens.
 */
const STORAGE_KEY = 'settings:multiSeatAutoTurn';

let autoTurn = true;

export const isAutoTurn = (): boolean => autoTurn;

/** Call once at app startup (App.tsx). */
export async function restoreMultiSeatViewSetting(): Promise<void> {
  try {
    const value = await AsyncStorage.getItem(STORAGE_KEY);
    if (value !== null) autoTurn = value === '1';
  } catch {
    // Non-critical: keep the default.
  }
}

export async function setAutoTurn(enabled: boolean): Promise<void> {
  autoTurn = enabled;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Non-critical: worst case the choice does not survive a restart.
  }
}
