import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AFTER_FIVE, AFTER_FOUR, AFTER_SIX, FIVE_MOVES, FIVE_OVER, FOUR_MOVES, SERVERS, SIX_MOVES, SIX_OVER, START, answerSocket } from '../../../scripts/browser/android-matrix-fake-server.mjs';
import { SCREENS } from '../../../scripts/browser/android-matrix-screens.mjs';
import { endWithOnlyBots, findMove, playMove, removeSeat, serializePosition, startGame } from '../multiSeat';
import { applyGameOver, viewFromMatch, viewFromRoom } from '../multiSeatOnline';
import type { MultiGameOverPayload, MultiMatchFoundPayload, MultiRoomState } from '../multiSeatWire';

/** Command #93: the online screens of the device matrix are fed by scripts/browser/android-matrix-fake-server.mjs. What it says must be what the app accepts from the real server. */
type Answer = { ack: unknown; then?: [string, unknown, number?][] };
const servers = SERVERS as unknown as Record<string, { signedIn: boolean; answers: Record<string, Answer> }>;

describe('the device matrix\'s server for the online screens', () => {
  it('its positions are the engine\'s own, and the app opens its match and its watched room', () => {
    let state = startGame(3);
    expect(serializePosition(state)).toBe(START);
    for (const text of FOUR_MOVES) state = playMove(state, findMove(state, text)!).state;
    expect(serializePosition(state)).toBe(AFTER_FOUR);
    const match = servers.threeGame.answers.multi_join_queue.then![0][1] as MultiMatchFoundPayload;
    expect(viewFromMatch(match, 0)).toMatchObject({ mySeat: 0, seq: 4, log: [{}, {}, {}, { captured: expect.anything() }] });
    const watched = servers.threeWatch.answers.multi_spectate_game.ack as { state: MultiRoomState };
    expect(viewFromRoom(watched.state, null, 0)).toMatchObject({ mySeat: null, seq: 4 });
  });

  it.each([
    [5, FIVE_MOVES, AFTER_FIVE, 'fiveGame', 0],
    [6, SIX_MOVES, AFTER_SIX, 'sixGame', 2],
  ] as const)('the same with %i seats (command #97)', (seats, moves, after, server, mySeat) => {
    let state = startGame(seats);
    for (const text of moves) state = playMove(state, findMove(state, text)!).state;
    expect(serializePosition(state)).toBe(after);
    const match = servers[server].answers.multi_join_queue.then![0][1] as MultiMatchFoundPayload;
    expect(match.variant).toBe(seats === 5 ? 'fivePlayer' : 'sixPlayer');
    expect([match.seats.length, match.clocksMs.length]).toEqual([seats, seats]);
    expect(viewFromMatch(match, 0)).toMatchObject({ mySeat, seq: moves.length, state: { seats } });
    if (seats === 6) {
      const watched = servers.sixWatch.answers.multi_spectate_game.ack as { state: MultiRoomState };
      expect(viewFromRoom(watched.state, null, 0)).toMatchObject({ mySeat: null, seq: 7, state: { seats: 6 } });
    }
  });

  it('every game it starts answers the question a fresh game asks (command #97d), with nothing newer than the match, so the screen judged stands still', () => {
    const games = Object.values(servers).filter(({ answers }) => answers.multi_join_queue?.then?.[0][0] === 'multi_match_found');
    expect(games).toHaveLength(5);
    for (const { answers } of games) {
      const match = answers.multi_join_queue.then![0][1] as MultiMatchFoundPayload;
      const { playerToken, ...state } = match;
      expect(playerToken).toBe('matrix');
      expect(answers.multi_rejoin).toEqual({ ack: { ok: true, state } });
    }
  });

  it('speaks the client\'s protocol: opens, connects, answers a request by its number, sends what follows; an unknown request is left alone; no server = closed', () => {
    const sent: string[] = [];
    let heard: (message: string) => void = () => undefined;
    let closed = 0;
    const ws = { send: (text: string) => void sent.push(text), close: () => void closed++, onMessage: (handler: (message: string) => void) => void (heard = handler) };
    answerSocket(ws, () => servers.threeQueue);
    heard('40{"token":"x"}');
    heard('4217["multi_join_queue",{"variant":"threePlayer"}]');
    heard('4218["something_else",{}]');
    heard('3');
    expect(sent.map((text) => text.slice(0, 2))).toEqual(['0{', '40', '43', '42']);
    expect(sent.slice(2)).toEqual(['4317[{"ok":true}]', '42["multi_queue_update",{"queued":2,"needed":3}]']);
    answerSocket(ws, () => null);
    expect([closed, sent.length]).toEqual([1, 4]);
  });

  it('the queue, the friend room, the game, the watched game and the two pickers are screens of the matrix, each with a server that exists', () => {
    const online = (SCREENS as { id: string; server?: string; webOnly?: boolean; boardKind?: string }[]).filter((screen) => screen.server);
    expect(online.map(({ id, server }) => [id, server])).toEqual([
      ['online-three-player-queue', 'threeQueue'],
      ['online-three-player-room', 'threeRoom'],
      ['online-three-player-game', 'threeGame'],
      ['online-three-player-watch', 'threeWatch'],
      ['online-six-player-queue', 'sixQueue'],
      ['online-six-player-room', 'sixRoom'],
      ['online-five-player-game', 'fiveGame'],
      ['online-five-player-only-bots', 'fiveOver'],
      ['online-six-player-only-bots', 'sixOver'],
      ['online-six-player-game', 'sixGame'],
      ['online-six-player-chat', 'sixGame'],
      ['online-six-player-resign', 'sixGame'],
      ['online-six-player-list', 'sixWatch'],
      ['online-six-player-watch', 'sixWatch'],
      ['online-quick-match', 'threeQueue'],
      ['online-create-challenge', 'threeRoom'],
    ]);
    for (const { server, webOnly } of online) expect([server! in servers, webOnly]).toEqual([true, true]);
    expect(online.filter(({ boardKind }) => boardKind === 'multiSeat')).toHaveLength(2);
    expect(online.filter(({ boardKind }) => boardKind === 'multiSeatWide')).toHaveLength(7);
  });

  it.each([
    [5, FIVE_MOVES, FIVE_OVER, 'fiveOver'],
    [6, SIX_MOVES, SIX_OVER, 'sixOver'],
  ] as const)('the game of %i whose humans have all resigned ends as the engine ends it, and the app reads that end (command #97c)', (seats, moves, over, server) => {
    let state = startGame(seats);
    for (const text of moves) state = playMove(state, findMove(state, text)!).state;
    for (const seat of [0, 1, 2]) state = removeSeat(state, seat, 'resignation').state;
    expect(serializePosition(state)).toBe(over);
    const [[, match], [event, payload]] = servers[server].answers.multi_join_queue.then!;
    expect(event).toBe('multi_game_over');
    const ended = applyGameOver(viewFromMatch(match as MultiMatchFoundPayload, 0)!, payload as MultiGameOverPayload, 0);
    expect(ended.state.result).toEqual(endWithOnlyBots(state).state.result);
    expect(ended.state.result).toEqual({ reason: 'onlyBots', winners: seats === 5 ? [3, 4] : [3, 4, 5], places: seats === 5 ? [5, 4, 3, 1, 1] : [6, 5, 4, 1, 1, 1] });
  });

  it('Resign is reachable on the game screens: by the scroll with 3 players, without one with 5 and 6 (command #97c)', () => {
    const reach = new Map((SCREENS as { id: string; reach?: { text: string; fixed?: boolean } }[]).map((screen) => [screen.id, screen.reach]));
    expect(reach.get('online-three-player-game')).toEqual({ text: 'Resign' });
    for (const id of ['online-five-player-game', 'online-six-player-game']) expect(reach.get(id)).toEqual({ text: 'Resign', fixed: true });
  });

  it('the runner gives every screen its server, or none', () => {
    const runner = readFileSync(path.join(__dirname, '../../../scripts/browser/android-matrix.mjs'), 'utf8');
    expect(runner).toContain('await setAccount(page, server);');
    expect(runner).toContain('await routeSocket(page, () => matrixServer.get(page) ?? null);');
  });
});
