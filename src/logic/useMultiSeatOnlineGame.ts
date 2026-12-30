import { useCallback, useEffect, useRef, useState } from 'react';
import { connectSocket, disconnectSocket } from '../api/socket';
import { createNowStore } from '../components/NowClock';
import { logDiagnostic } from './diagnosticLog';
import { triggerGameEndHaptics, triggerMoveHaptics } from './haptics';
import { playMoveSound } from './moveSounds';
import type { Move } from './multiSeat';
import { MultiSeatOnlineSession, initialSessionState, type MultiOnlineRole, type MultiSessionEffects, type MultiSessionState, type MultiSocket } from './multiSeatOnlineSession';

export type { MultiOnlineRole } from './multiSeatOnlineSession';

/** How often the local time is read for the clocks (as useMultiSeatClock). */
const READ_EVERY_MS = 250;

const REAL_EFFECTS: MultiSessionEffects = {
  now: () => Date.now(),
  moveSound: (move) => {
    playMoveSound(move);
    triggerMoveHaptics(move);
  },
  gameEnded: triggerGameEndHaptics,
  log: logDiagnostic,
};

/**
 * The React side of an online 3, 5 or 6 Player Chess game, for a player or a spectator (MULTISEAT_SPEC.md sections 17, 20), as useFourPlayerOnlineGame: it owns a `MultiSeatOnlineSession` for the lifetime of the
 * screen, mirrors its state, and publishes the instant the clocks are drawn at OUTSIDE React state (`now`, components/NowClock.tsx), so a tick re-renders the clock texts and nothing else.
 *
 * The socket is the app's singleton: the server finds a seat by the socket that holds it. `leave()` drops it (the server starts the grace of the seat); a spectator's is dropped on unmount.
 */
export function useMultiSeatOnlineGame(authToken: string | null, role: MultiOnlineRole) {
  const roomId = role.kind === 'player' ? role.match.roomId : role.roomId;
  const [state, setState] = useState<MultiSessionState>(() => initialSessionState(role, Date.now()));
  const [now] = useState(() => createNowStore(Date.now()));
  const sessionRef = useRef<MultiSeatOnlineSession | null>(null);

  useEffect(() => {
    const session = new MultiSeatOnlineSession(connectSocket(authToken) as unknown as MultiSocket, role, REAL_EFFECTS);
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

  const live = state.view !== null && !state.view.gameOver;
  useEffect(() => {
    if (!live) return;
    now.set(Date.now());
    const timer = setInterval(() => now.set(Date.now()), READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [live, now]);

  const sendMove = useCallback((move: Move) => sessionRef.current?.sendMove(move), []);
  const resign = useCallback((onMessage: (message: string | null) => void) => sessionRef.current?.resign(onMessage), []);
  const sendChat = useCallback((text: string) => sessionRef.current?.sendChat(text), []);
  const markChatRead = useCallback(() => sessionRef.current?.markChatRead(), []);
  const leave = useCallback(() => disconnectSocket(), []);

  return { ...state, now, sendMove, resign, sendChat, markChatRead, leave };
}
