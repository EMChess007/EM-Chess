/**
 * Comparing the clients of one online game BY PLY (command #84c). Two clients read at different moments show different positions of the same game, so a live position proves nothing: the
 * online Capablanca scenario failed because the opponent had moved between two readings. Here every client gives the start FEN it received and its move list (`{ ply, san, fen, at }`), and
 * the rule is strict: the same start, and at every ply that two clients know, the same FEN. Pure functions (tests: src/logic/__tests__/androidPlyCompare.test.ts).
 *
 * A client is `{ startFen, moves: [{ ply, san, fen, at }], fen? }`; `fen` (the phone) is the position its board shows: it must be the one after its last listed move.
 */

/** Half moves since move 1 with White to move, from a FEN's own counters; null when it has none. */
export function fenPly(fen) {
  const parts = String(fen ?? '').split(' ');
  const full = Number(parts[parts.length - 1]);
  if (parts.length < 6 || !Number.isInteger(full) || full < 1 || !['w', 'b'].includes(parts[1])) return null;
  return (full - 1) * 2 + (parts[1] === 'b' ? 1 : 0);
}

/** The last ply a client knows (0 = only the start), or -1 when it has reported nothing. */
export function lastPly(client) {
  if (!client?.startFen) return -1;
  return client.moves?.length ? client.moves[client.moves.length - 1].ply : 0;
}

/** The FEN a client has after `ply` moves (0 = its start), or null. */
export function fenAtPly(client, ply) {
  if (ply === 0) return client?.startFen ?? null;
  return client?.moves?.find((m) => m.ply === ply)?.fen ?? null;
}

/**
 * Command #88b: is the board the phone reports (`board` = the latest state of its board channel) a board of THIS game? `server` = the opponent's list (the server's own start and FENs). The
 * position is looked up at the ply its own FEN counts, so a move made in between is no disagreement; a board of an earlier game, or none, is one. Returns { ok, why }.
 */
export function gameBoardVerdict(board, server) {
  if (lastPly(server) < 0) return { ok: false, why: 'the server has named no start position yet' };
  if (typeof board?.fen !== 'string') return { ok: false, why: 'the board has reported no position since this game was opened' };
  const ply = fenPly(board.fen) - fenPly(server.startFen);
  const expected = fenAtPly(server, ply);
  if (board.fen === expected) return { ok: true, why: `the server's position at ply ${ply}` };
  return { ok: false, why: `the board draws "${board.fen}", the server's position at ply ${ply} is ${expected === null ? 'not known' : `"${expected}"`} (start "${server.startFen}")` };
}

/** What is wrong inside ONE client: a ply missing from its list, a FEN whose own move counter is not that ply's, a shown position that is not the last listed one. */
function ownIssues(name, client) {
  const issues = [];
  const start = fenPly(client.startFen);
  (client.moves ?? []).forEach((m, i) => {
    if (m.ply !== i + 1) issues.push(`${name}: move ${i + 1} of its list is numbered ply ${m.ply}`);
    if (start === null || fenPly(m.fen) !== start + m.ply) issues.push(`${name}: at ply ${m.ply} (${m.san}) its FEN counts another ply: "${m.fen}"`);
  });
  if (client.fen !== undefined && client.fen !== fenAtPly(client, lastPly(client))) issues.push(`${name}: the position shown "${client.fen}" is not the one after its last move (ply ${lastPly(client)})`);
  return issues;
}

/**
 * The disagreements of the clients (`{ phone, opponent, spectator }`): none = [].
 * `atLeast`: the ply every client must have reached (a client that lost a move is a failure even when all it has agrees).
 */
export function comparePlies(clients, { atLeast = 0 } = {}) {
  const issues = [];
  const entries = Object.entries(clients);
  for (const [name, client] of entries) {
    if (lastPly(client) < 0) {
      issues.push(`${name}: it never reported a start FEN`);
      continue;
    }
    issues.push(...ownIssues(name, client));
    if (lastPly(client) < atLeast) issues.push(`${name}: it is at ply ${lastPly(client)}, the game is at ply ${atLeast}: a move is missing`);
  }
  const top = Math.max(0, ...entries.map(([, c]) => lastPly(c)));
  for (let ply = 0; ply <= top; ply++) {
    const known = entries.map(([name, c]) => [name, fenAtPly(c, ply)]).filter(([, fen]) => fen !== null);
    if (new Set(known.map(([, fen]) => fen)).size > 1) {
      issues.push(`${ply === 0 ? 'the clients did not receive the same start FEN' : `at ply ${ply} the clients have different positions`}: ${known.map(([name, fen]) => `${name} "${fen}"`).join(' | ')}`);
      break; // (every later ply differs too: the first one is the cause)
    }
  }
  return issues;
}

/** One line per client, for a failure: every applied move with its ply and the time the client had it. */
export function moveListLines(clients) {
  const clock = (at) => (Number.isFinite(at) ? new Date(at).toISOString().slice(11, 23) : '?');
  return Object.entries(clients).map(([name, c]) =>
    lastPly(c) < 0 ? `${name}: (nothing reported)` : `${name}: start "${c.startFen}"; ${(c.moves ?? []).map((m) => `${m.ply}.${m.san}@${clock(m.at)}`).join(' ') || '(no moves)'}; last "${fenAtPly(c, lastPly(c))}"`,
  );
}
