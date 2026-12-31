/**
 * A server for the ONLINE screens of the device matrix (command #93). The matrix runs no backend, so a screen that names one of `SERVERS` (its `server` key) gets the page's own WebSocket answered here:
 * a request is answered with fixed data, and what the server would send afterwards follows. Nothing leaves the browser: no port, no account, no deployed server. The data are literals, worst cases for
 * the text (long names, a player who is away) with 3, 5 and 6 seats; src/logic/__tests__/androidMatrixFakeServer.test.ts reads them with the app's own readers, so they stay what the real server sends.
 *
 * A server is { signedIn, answers: { <event>: { ack, then?: [[event, payload, laterMs?], ...] } } }. An event without an answer is left unanswered, as a silent server would.
 */
export const START = '8/8/0P,0P,0P,0P,0P,0P,0P,0P/0R,0N,0B,0Q,0K,0B,0N,0R|8/8/1P,1P,1P,1P,1P,1P,1P,1P/1R,1N,1B,1Q,1K,1B,1N,1R|8/8/2P,2P,2P,2P,2P,2P,2P,2P/2R,2N,2B,2Q,2K,2B,2N,2R 0 0a0h1a1h2a2h - - 0';
/** After 0b1-0a3 1g2-1g4 2b1-2c3 0a3x1g4: Blue is to move. */
export const AFTER_FOUR = '8/8/0P,0P,0P,0P,0P,0P,0P,0P/0R,1,0B,0Q,0K,0B,0N,0R|6,0N,1/8/1P,1P,1P,1P,1P,1P,1,1P/1R,1N,1B,1Q,1K,1B,1N,1R|8/2,2N,5/2P,2P,2P,2P,2P,2P,2P,2P/2R,1,2B,2Q,2K,2B,2N,2R 1 0a0h1a1h2a2h - - 0';
export const FOUR_MOVES = ['0b1-0a3', '1g2-1g4', '2b1-2c3', '0a3-1g4'];

/** The same for 5 and 6 Player Chess (command #97): one round each, and with six Red's capture of a pawn; then it is Red's, and Blue's, turn. */
export const FIVE_MOVES = ['0b1-0a3', '1g2-1g4', '2b1-2c3', '3e2-3e4', '4d2-4d4'];
export const AFTER_FIVE =
  '8/0N,7/0P,0P,0P,0P,0P,0P,0P,0P/0R,1,0B,0Q,0K,0B,0N,0R|6,1P,1/8/1P,1P,1P,1P,1P,1P,1,1P/1R,1N,1B,1Q,1K,1B,1N,1R|8/2,2N,5/2P,2P,2P,2P,2P,2P,2P,2P/2R,1,2B,2Q,2K,2B,2N,2R|4,3P,3/8/3P,3P,3P,3P,1,3P,3P,3P/3R,3N,3B,3Q,3K,3B,3N,3R|3,4P,4/8/4P,4P,4P,1,4P,4P,4P,4P/4R,4N,4B,4Q,4K,4B,4N,4R 0 0a0h1a1h2a2h3a3h4a4h 4d3 - 0';
export const SIX_MOVES = ['0b1-0a3', '1g2-1g4', '2b1-2c3', '3e2-3e4', '4d2-4d4', '5g1-5f3', '0a3-1g4'];
export const AFTER_SIX =
  '8/8/0P,0P,0P,0P,0P,0P,0P,0P/0R,1,0B,0Q,0K,0B,0N,0R|6,0N,1/8/1P,1P,1P,1P,1P,1P,1,1P/1R,1N,1B,1Q,1K,1B,1N,1R|8/2,2N,5/2P,2P,2P,2P,2P,2P,2P,2P/2R,1,2B,2Q,2K,2B,2N,2R|4,3P,3/8/3P,3P,3P,3P,1,3P,3P,3P/3R,3N,3B,3Q,3K,3B,3N,3R|3,4P,4/8/4P,4P,4P,1,4P,4P,4P,4P/4R,4N,4B,4Q,4K,4B,4N,4R|8/5,5N,2/5P,5P,5P,5P,5P,5P,5P,5P/5R,5N,5B,5Q,5K,5B,1,5R 1 0a0h1a1h2a2h3a3h4a4h5a5h - - 0';

const TIME = { initialSeconds: 300, incrementSeconds: 0 };
const human = (seat, name) => ({ seat, kind: 'human', name, connected: true });
const bot = (seat) => ({ seat, kind: 'bot', name: 'Bot (Amateur)', elo: 1200, connected: true });
const PEOPLE = ['magnificent_queen_47', 'grandmaster_wannabe', 'the_unbeatable_pawnstorm'];
/** Three people (the second one away) and bots in the other seats. */
const wideRoom = (roomId, variant, seats, moves, position) => ({
  roomId,
  variant,
  seats: Array.from({ length: seats }, (_, seat) => (seat < PEOPLE.length ? { ...human(seat, PEOPLE[seat]), ...(seat === 1 ? { connected: false, graceMsLeft: 45000 } : {}) } : bot(seat))),
  timeControl: TIME,
  timeControlLabel: '5 min',
  seq: moves.length,
  position,
  clocksMs: Array.from({ length: seats }, (_, seat) => 299000 - seat * 4000),
  log: moves.map((text, i) => ({ seat: i % seats, text })),
});
const ROOM_FIVE = wideRoom('matrix-5p', 'fivePlayer', 5, FIVE_MOVES, AFTER_FIVE);
const ROOM_SIX = wideRoom('matrix-6p', 'sixPlayer', 6, SIX_MOVES, AFTER_SIX);
const ROOM = {
  roomId: 'matrix-3p',
  variant: 'threePlayer',
  seats: [human(0, 'magnificent_queen_47'), { ...human(1, 'grandmaster_wannabe'), connected: false, graceMsLeft: 45000 }, { seat: 2, kind: 'bot', name: 'Bot (Amateur)', elo: 1200, connected: true }],
  timeControl: TIME,
  timeControlLabel: '5 min',
  seq: 4,
  position: AFTER_FOUR,
  clocksMs: [288000, 299000, 291000],
  log: FOUR_MOVES.map((text, i) => ({ seat: i % 3, text })),
};
/**
 * Command #97c: the three people have resigned one after the other, only bots are left, so the server has ended the game. The position after FIVE_MOVES / SIX_MOVES with seats 0, 1 and 2 out.
 */
export const FIVE_OVER = AFTER_FIVE.replace(/ 0 0a0h1a1h2a2h3a3h4a4h 4d3 - 0$/, ' 3 3a3h4a4h 4d3 0r1r2r 0');
export const SIX_OVER = AFTER_SIX.replace(/ 1 0a0h1a1h2a2h3a3h4a4h5a5h - - 0$/, ' 3 3a3h4a4h5a5h - 0r1r2r 0');
const endedForBots = (room, position) => {
  const seats = room.seats.length;
  const bots = room.seats.filter((one) => one.kind === 'bot').map((one) => one.seat);
  const over = { roomId: room.roomId, reason: 'onlyBots', winners: bots, places: room.seats.map(({ seat }) => (bots.includes(seat) ? 1 : seats - seat)), position };
  const server = started({ ...room, seq: room.seq + 3, position }, 0);
  server.answers.multi_join_queue.then.push(['multi_game_over', over, 300]); // the game's screen must be there to hear it
  return server;
};
const FRIEND_ROOM = {
  code: 'K7M2PQ',
  variant: 'threePlayer',
  timeControl: TIME,
  timeControlLabel: '5 min',
  youAre: 'host',
  hostName: 'magnificent_queen_47',
  members: ['magnificent_queen_47', 'grandmaster_wannabe'],
  maxMembers: 3,
  phase: 'open',
  expiresInMs: 600000,
};
const OK = { ok: true };
const started = (room, seat) => ({
  signedIn: true,
  answers: {
    multi_join_queue: { ack: OK, then: [['multi_match_found', { ...room, seat, playerToken: 'matrix' }]] },
    multi_rejoin: { ack: { ok: true, state: { ...room, seat } } }, // the game's screen reads the room once when it opens (command #97d)
  },
});

export const SERVERS = {
  sixQueue: { signedIn: true, answers: { multi_join_queue: { ack: OK, then: [['multi_queue_update', { queued: 4, needed: 6 }]] } } },
  sixRoom: { signedIn: true, answers: { multi_room_create: { ack: { ok: true, room: { ...FRIEND_ROOM, variant: 'sixPlayer', members: PEOPLE, maxMembers: 6 } } } } },
  fiveGame: started(ROOM_FIVE, 0),
  sixGame: started(ROOM_SIX, 2),
  fiveOver: endedForBots(ROOM_FIVE, FIVE_OVER),
  sixOver: endedForBots(ROOM_SIX, SIX_OVER),
  sixWatch: {
    signedIn: false,
    answers: {
      list_active_games: { ack: { ok: true, games: [] } },
      four_list_active_games: { ack: { ok: true, games: [] } },
      bug_list_active_games: { ack: { ok: true, games: [] } },
      multi_list_active_games: {
        ack: { ok: true, games: [ROOM_FIVE, ROOM_SIX].map(({ roomId, variant, timeControlLabel, seats }) => ({ roomId, variant, timeControlLabel, seats: seats.map(({ name, kind }) => ({ name, kind })) })) },
      },
      multi_spectate_game: { ack: { ok: true, state: ROOM_SIX } },
    },
  },
  threeQueue: { signedIn: true, answers: { multi_join_queue: { ack: OK, then: [['multi_queue_update', { queued: 2, needed: 3 }]] } } },
  threeRoom: { signedIn: true, answers: { multi_room_create: { ack: { ok: true, room: FRIEND_ROOM } } } },
  threeGame: started(ROOM, 0),
  threeWatch: {
    signedIn: false,
    answers: {
      list_active_games: { ack: { ok: true, games: [] } },
      four_list_active_games: { ack: { ok: true, games: [] } },
      bug_list_active_games: { ack: { ok: true, games: [] } },
      multi_list_active_games: { ack: { ok: true, games: [{ roomId: ROOM.roomId, variant: 'threePlayer', timeControlLabel: '5 min', seats: ROOM.seats.map(({ name, kind }) => ({ name, kind })) }] } },
      multi_spectate_game: { ack: { ok: true, state: ROOM } },
    },
  },
};

const SESSION = { token: 'matrix', user: { id: 'matrix', email: 'matrix@example.test', username: 'magnificent_queen_47', createdAt: '2026-01-01T00:00:00.000Z' } };

/**
 * The part of Engine.IO 4 + Socket.IO 5 the app's client uses, as text frames: `0{..}` opens, `40` connects the namespace, `42<id>["event", payload]` asks, `43<id>[ack]` answers, `2` / `3` keep alive.
 * `current()` = the server of the screen on the page now, or null: then the connection is closed, as with no server.
 */
export function answerSocket(ws, current) {
  if (!current()) return ws.close();
  ws.onMessage((message) => {
    const text = String(message);
    if (text.startsWith('40')) return ws.send('40{"sid":"matrix"}');
    const asked = /^42(\d*)(\[.*\])$/s.exec(text);
    if (!asked) return undefined;
    const [event] = JSON.parse(asked[2]);
    const answer = current()?.answers[event];
    if (!answer) return undefined;
    if (asked[1]) ws.send(`43${asked[1]}${JSON.stringify([answer.ack])}`);
    for (const [name, payload, laterMs] of answer.then ?? []) {
      const send = () => ws.send(`42${JSON.stringify([name, payload])}`);
      if (laterMs) setTimeout(send, laterMs);
      else send();
    }
    return undefined;
  });
  // no `pingInterval` of the real server's 25 s: a screen is judged for longer than that and nobody pings
  return ws.send(`0${JSON.stringify({ sid: 'matrix', upgrades: [], pingInterval: 3600000, pingTimeout: 3600000, maxPayload: 1000000 })}`);
}

/** Before the page's first load: its WebSocket to the backend goes to `answerSocket`. */
export function routeSocket(page, current) {
  return page.routeWebSocket(/\/socket\.io\//, (ws) => void answerSocket(ws, current));
}

/** Before a screen's load: signed in or a guest, and no online game to walk back into (the page, and so its storage, is reused from one screen to the next). */
export function setAccount(page, server) {
  return page.addInitScript((session) => {
    try {
      if (session) localStorage.setItem('auth_session', session);
      else localStorage.removeItem('auth_session');
      localStorage.removeItem('active_online_game');
    } catch {
      /* storage blocked: the screen's own steps then fail and say so */
    }
  }, server?.signedIn ? JSON.stringify(SESSION) : null);
}
