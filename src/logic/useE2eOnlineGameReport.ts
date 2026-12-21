import { useEffect, useRef } from 'react';
import { getE2eOnlineGame } from '../components/devOverlayRegistry';

interface ReportedGame {
  startFen: string;
  fen: string;
  plies: readonly { move: { san: string }; fenAfter: string }[];
  connected: boolean;
}

/**
 * Tells the Android end-to-end driver which moves the online screen has APPLIED (command #84c, `registerE2eOnlineGame` in src/dev/registerE2e.ts): the start FEN it received, and every ply
 * with its number, SAN, the FEN after it and the instant it was first seen. The driver compares the clients at the SAME ply; a live position read at different moments proves nothing.
 * A no-op everywhere but the end-to-end build (`getE2eOnlineGame()` is null). `session` tells one mounted screen from the next (an app restart, a rejoin).
 */
export function useE2eOnlineGameReport({ startFen, fen, plies, connected }: ReportedGame): void {
  const session = useRef(0);
  const seenAt = useRef<number[]>([]);
  useEffect(() => {
    const report = getE2eOnlineGame();
    if (report === null) return;
    const now = Date.now();
    if (session.current === 0) session.current = now;
    seenAt.current = plies.map((_, i) => seenAt.current[i] ?? now);
    report({
      session: session.current,
      connected,
      startFen,
      fen,
      moves: plies.map((p, i) => ({ ply: i + 1, san: p.move.san, fen: p.fenAfter, at: seenAt.current[i] })),
    });
  }, [startFen, fen, plies, connected]);
}
