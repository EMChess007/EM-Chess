import { useCallback, useEffect, useRef, useState } from 'react';
import { connectSocket, disconnectSocket } from '../api/socket';
import { createNowStore } from '../components/NowClock';
import { type Move } from './fourPlayer';
import { logDiagnostic } from './diagnosticLog';
import { FourOnlineSession, initialSessionState, type FourOnlineRole, type FourSessionEffects, type FourSessionState, type FourSocket } from './fourPlayerOnlineSession';
import { triggerGameEndHaptics, triggerMoveHaptics } from './haptics';
import { playMoveSound } from './moveSounds';

export type { FourConnection, FourOnlineRole } from './fourPlayerOnlineSession';

/** How often the local time is read for the cosmetic clocks and the grace countdown (a new whole second is seen at most this late). */
const READ_EVERY_MS = 250;

/** The shared display tick (command #71d): whole seconds of the local time. */
export const FOUR_DISPLAY_TICK_MS = 1000;

/**
 * The `now` the screens draw the clocks and the grace countdowns at (command #71d): the last whole second of the local time, the SAME instant for every seat. Drawn at the exact time, the
 * running clock (whose seconds fall at the instant its snapshot arrived) and a disconnected seat's grace countdown (at the instant the seat list arrived) changed their texts at two different
 * moments a second, so the Android `uiautomator dump` never found the screen quiet for ~1 s. Drawn at the shared tick, they change in one batch a second, and the screen re-renders once a second
 * instead of 4 times. The shown time is never below the true one and at most 1 s above it at the last reading (every 250 ms); the server settles every flag and grace.
 */
export function displayTickOf(localMs: number): number {
  return Math.floor(localMs / FOUR_DISPLAY_TICK_MS) * FOUR_DISPLAY_TICK_MS;
}

const REAL_EFFECTS: FourSessionEffects = {
  now: () => Date.now(),
  moveSound: (move) => {
    playMoveSound(move);
    triggerMoveHaptics(move);
  },
  gameEnded: triggerGameEndHaptics,
  log: logDiagnostic,
};

/**
 * The React side of an online 4 Player game, for a player or a spectator (FOUR_PLAYER_ONLINE_SPEC.md §8). Everything that matters is in
 * `FourOnlineSession` (what to send and when, on top of the pure reducer in `fourPlayerOnline.ts`) and is unit-tested there against a fake
 * socket; this hook only owns the session for the lifetime of the screen, mirrors its state into React state, and ticks a clock so the
 * cosmetic countdowns redraw once a second, all on one shared tick (command #71d). The socket is the app's singleton (`connectSocket`): the same connection that queued
 * the player must carry the game, because the server finds a seat by socket.
 *
 * `leave()` drops that connection (the server then starts the 45 s grace for the seat). A spectator's connection is dropped when the
 * screen unmounts, as in the 2-player spectator screen.
 */
export function useFourPlayerOnlineGame(authToken: string | null, role: FourOnlineRole) {
  const roomId = role.kind === 'player' ? role.match.roomId : role.roomId;
  const [state, setState] = useState<FourSessionState>(() => initialSessionState(role, Date.now()));
  const [now, setNow] = useState(() => displayTickOf(Date.now()));
  // The clock instant OUTSIDE React state (command #73, the Bughouse pattern of #33): the seat times subscribe to it (FourPlayerSeatStrip `live`), so a tenth turning under 10 s re-renders that one
  // text and never the screen. `now` above stays the whole-second tick the screen itself reads (grace countdowns, labels).
  const [nowSource] = useState(() => createNowStore(Date.now()));
  const sessionRef = useRef<FourOnlineSession | null>(null);

  useEffect(() => {
    const session = new FourOnlineSession(connectSocket(authToken) as unknown as FourSocket, role, REAL_EFFECTS);
    sessionRef.current = session;
    const unsubscribe = session.subscribe(setState);
    session.start();
    return () => {
      unsubscribe();
      session.stop();
      sessionRef.current = null;
      if (role.kind === 'spectator') disconnectSocket();
    };
    // The room and token are fixed for this screen's lifetime (set once by the caller).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken, roomId]);

  // Cosmetic clocks and the grace countdown: redraw once a second, on the shared tick (displayTickOf), while the game is on.
  const live = state.view !== null && !state.view.gameOver;
  useEffect(() => {
    if (!live) return;
    // the local time is read every 250 ms, but `now` changes only when the whole second turns (command #71d): the screen renders once a second, every text on the same tick
    let shown = displayTickOf(Date.now());
    setNow(shown);
    nowSource.set(Date.now());
    const timer = setInterval(() => {
      const instant = Date.now();
      nowSource.set(instant); // the seat times read the exact instant (tenths under 10 s) and draw it themselves on the shared tick above 10 s
      const tick = displayTickOf(instant);
      if (tick === shown) return;
      shown = tick;
      setNow(tick);
    }, READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [live, nowSource]);

  const sendMove = useCallback((move: Move) => sessionRef.current?.sendMove(move), []);
  const resign = useCallback((onError: (message: string) => void) => sessionRef.current?.resign(onError), []);
  const sendChat = useCallback((text: string) => sessionRef.current?.sendChat(text), []);
  const markChatRead = useCallback(() => sessionRef.current?.markChatRead(), []);
  const leave = useCallback(() => disconnectSocket(), []);

  return { ...state, now, nowSource, sendMove, resign, sendChat, markChatRead, leave };
}
