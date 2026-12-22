// The ONE parser of the Capablanca bot's Diagnostics line (command #84b). The line is made by formatCapablancaBotLine (src/logic/capablancaBotLine.ts); e2e.mjs (capablancaBot2p)
// and the dom tests read it through this file, and src/logic/__tests__/capablancaBotLine.test.ts feeds it a line from the REAL formatter, so a format change fails in vitest.
//   [capablanca-bot] runner <webview|js> elo N depth N nodes N budget N reached <yes|no> stop <reason> think N cap N ms N  (+ " roundtrip ms N" | " slices N busy ms N")

const LINE =
  /\[capablanca-bot\] runner (webview|js) elo (\d+) depth (\d+) nodes (\d+) budget (\d+) reached (yes|no) stop (\w+) think (\d+) cap (\d+) ms (\d+)(?: roundtrip ms (\d+)| slices (\d+) busy ms (\d+))?/;

/** Matches a line anywhere in a logcat row; with an `elo` only that bot's lines. Returns null when the line is not in the current format. */
export function parseCapablancaBotLine(text, elo) {
  const m = LINE.exec(String(text ?? ''));
  if (m === null) return null;
  const parsed = {
    runner: m[1],
    elo: Number(m[2]),
    depth: Number(m[3]),
    nodes: Number(m[4]),
    budget: Number(m[5]),
    budgetReached: m[6] === 'yes',
    stop: m[7],
    thinkMs: Number(m[8]),
    capMs: Number(m[9]),
    ms: Number(m[10]),
    roundtripMs: m[11] === undefined ? null : Number(m[11]),
    slices: m[12] === undefined ? null : Number(m[12]),
    busyMs: m[13] === undefined ? null : Number(m[13]),
  };
  return elo === undefined || parsed.elo === elo ? parsed : null;
}

/** The EVIDENCE words of a parsed line (stop / think / cap included). */
export function capablancaBotEvidence(p) {
  const nodesPerSecond = Math.round((p.nodes / Math.max(1, p.ms)) * 1000);
  return `runner ${p.runner} depth ${p.depth} nodes ${p.nodes} of budget ${p.budget} reached ${p.budgetReached ? 'yes' : 'no'} stop ${p.stop} think ${p.thinkMs} ms cap ${p.capMs} ms in ${p.ms} ms = ${nodesPerSecond} nodes/s`;
}
