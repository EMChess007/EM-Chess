// The ONE parser of the multi-seat bot's Diagnostics line (command #90). The line is made by formatMultiSeatBotLine (src/logic/multiSeatBotLine.ts); e2e.mjs (threePlayerBots) and the dom
// tests read it through this file, and src/logic/__tests__/multiSeatBotLine.test.ts feeds it lines from the REAL formatter, so a format change fails in vitest.
//   [multi-seat-bot] runner <webview|js> seat N elo N depth N nodes N budget N reached <yes|no> stop <reason> think N cap N ms N  (+ "roundtrip ms N" | "slices N busy ms N")

const LINE =
  /\[multi-seat-bot\] runner (webview|js) seat (\d+) elo (\d+) depth (\d+) nodes (\d+) budget (\d+) reached (yes|no) stop (\w+) think (\d+) cap (\d+) ms (\d+) (?:roundtrip ms (\d+)|slices (\d+) busy ms (\d+))/;

const numberOrNull = (text) => (text === undefined ? null : Number(text));

/** Matches a line anywhere in a logcat row; with a `seat` only that seat's lines. Returns null when the line is not in the current format. */
export function parseMultiSeatBotLine(text, seat) {
  const m = LINE.exec(String(text ?? ''));
  if (m === null) return null;
  const parsed = {
    runner: m[1],
    seat: Number(m[2]),
    elo: Number(m[3]),
    depth: Number(m[4]),
    nodes: Number(m[5]),
    budget: Number(m[6]),
    budgetReached: m[7] === 'yes',
    stop: m[8],
    thinkMs: Number(m[9]),
    capMs: Number(m[10]),
    ms: Number(m[11]),
    roundtripMs: numberOrNull(m[12]),
    slices: numberOrNull(m[13]),
    busyMs: numberOrNull(m[14]),
  };
  return seat === undefined || parsed.seat === seat ? parsed : null;
}

/** The EVIDENCE words of a parsed line. */
export function multiSeatBotEvidence(p) {
  const nodesPerSecond = Math.round((p.nodes / Math.max(1, p.ms)) * 1000);
  return `seat ${p.seat} elo ${p.elo} runner ${p.runner} depth ${p.depth} nodes ${p.nodes} of budget ${p.budget} reached ${p.budgetReached ? 'yes' : 'no'} stop ${p.stop} think ${p.thinkMs} ms cap ${p.capMs} ms in ${p.ms} ms = ${nodesPerSecond} nodes/s`;
}
