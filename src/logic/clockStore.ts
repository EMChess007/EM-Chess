import { createNowStore, type NowSource } from '../components/NowClock';
import type { PieceColor } from '../types/chess';

/**
 * THE 2-PLAYER CLOCKS LIVE OUTSIDE THE SCREEN (command #72, the same cure as the Bughouse screen's #71c / #71d).
 *
 * `useChessClock` (Local, Bot, Engine-vs-Engine) and the online screen used to keep the seconds in React state and tick it once a second, so every tick re-rendered the WHOLE game screen:
 * header, board wrapper, captured-piece rows, move list, options (twoPlayerClockRenders.dom.test.tsx counted 10 screen renders in 10 s before the fix, 0 after). The seconds now live in
 * this tiny store; the screen owns what they MEAN (the tick, the server's value, the increment, the flag), it only no longer re-renders to publish them. The store IS a `NowSource` (its
 * value is a version number bumped on every change), so `components/ClockText.tsx` reuses `NowProvider` + `useNowValue` unchanged: it re-renders only when the TEXT it draws changes
 * (`m:ss`, whole seconds, so at most once a second).
 *
 * No React Native import here on purpose: `useChessClock` (and so the logic test project) imports this file.
 */
export interface ClockStore extends NowSource {
  getSeconds: (color: PieceColor) => number;
  /** Sets one side's remaining seconds; subscribers are told only when the number changed. */
  setSeconds: (color: PieceColor, seconds: number) => void;
}

export function createClockStore(whiteSeconds: number, blackSeconds: number): ClockStore {
  const seconds = { w: whiteSeconds, b: blackSeconds };
  const version = createNowStore(0);
  return {
    get: version.get,
    subscribe: version.subscribe,
    getSeconds: (color) => seconds[color],
    setSeconds: (color, next) => {
      if (seconds[color] === next) return;
      seconds[color] = next;
      version.set(version.get() + 1);
    },
  };
}
