import { describe, expect, it } from 'vitest';
import type { TimeControl } from '../../types/timeControl';
import { activeSeats, findMove, gameFrom, moveText, parsePosition, startGame, type MultiSeatState } from '../multiSeat';
import { clockAfterMove, hasFlagged, remainingMs, settleClock, startClock } from '../multiSeatClock';
import { canUndo, capturedBy, flagIfDue, materialOf, newLocalGame, playLocal, resignLocal, seatStatus, undoLocal, type LocalGame } from '../multiSeatGame';
import { gameStatusText, multiSeatIntro, multiSeatRules, multiSeatTitle, resultNote, resultRows, seatStatusText } from '../multiSeatUi';
import { positionEpoch } from '../multiSeatBoardView';

/** The local 3-player game without a screen (command #89): clocks, log, Undo, the texts. Every instant is given, no test waits for a clock. */
const BLITZ_3_2: TimeControl = { id: 'blitz-3-2', label: '3 | 2', initialSeconds: 180, incrementSeconds: 2, category: 'blitz' };
const UNLIMITED: TimeControl = { id: 'unlimited', label: 'No time limit', initialSeconds: 0, incrementSeconds: 0, category: 'unlimited' };
const DAILY: TimeControl = { id: 'daily-1', label: '1 day', initialSeconds: 86400, incrementSeconds: 0, category: 'daily' };
const T0 = 1_000_000;

const at = (text: string): MultiSeatState => gameFrom(parsePosition(text)!).state;
/** Plays the moves in order, one second apart. */
function play(game: LocalGame, moves: string, from = T0): LocalGame {
  return moves.split(' ').reduce((now, text, i) => {
    const move = findMove(now.state, text);
    if (!move) throw new Error(`illegal: ${text}`);
    return playLocal(now, move, from + (i + 1) * 1000);
  }, game);
}
const texts = (game: LocalGame): string[] =>
  game.log.map((entry) => (entry.kind === 'move' ? `${entry.seat} ${entry.text}` : entry.kind === 'passed' ? `${entry.seat} passed` : `${entry.seat} out ${entry.reason}`));

/** A whole game from the real start: Yellow's queen mates Red, Blue's queen mates Yellow. */
const RED_MATED = '0g2-0g4 1c2-1c4 2c2-2c3 0f2-0f4 1f2-1f4 2d1-2a4 0f4-2c4 1g1-1h3 2a4-0h4';
const BLUE_WINS = '1d1-1b3 2b2-2b4 1b3-1a3 2d2-2d3 1a3-2c1';
/** Seat 2 has no move and is not in check once seat 1 has moved (MULTISEAT_SPEC.md 9.7). */
const STUCK = '8/8/8/4,0K,3|8/8/8/4,1K,3|8/1,0Q,6/8/2K,7 1 - - - 0';

describe('the clocks', () => {
  const red = { turn: 0, result: null };
  const blue = { turn: 1, result: null };

  it('only the seat to move is charged; its increment comes after its move', () => {
    const clock = startClock(3, BLITZ_3_2, T0);
    expect(clock.ms).toEqual([180000, 180000, 180000]);
    expect([0, 1, 2].map((seat) => remainingMs(clock, red, seat, T0 + 5000))).toEqual([175000, 180000, 180000]);
    const next = clockAfterMove(clock, red, T0 + 5000);
    expect(next).toEqual({ enabled: true, incrementMs: 2000, ms: [177000, 180000, 180000], since: T0 + 5000 });
    expect([0, 1, 2].map((seat) => remainingMs(next, blue, seat, T0 + 9000))).toEqual([177000, 176000, 180000]);
    expect(settleClock(next, blue, T0 + 9000).ms).toEqual([177000, 176000, 180000]);
  });

  it('the flag falls exactly at zero, never below, and not after the end of the game', () => {
    const clock = startClock(3, BLITZ_3_2, T0);
    expect(hasFlagged(clock, red, T0 + 179999)).toBe(false);
    expect(hasFlagged(clock, red, T0 + 180000)).toBe(true);
    expect(remainingMs(clock, red, 0, T0 + 999999)).toBe(0);
    const over = { turn: 0, result: { reason: 'kingsOnly' as const, winners: [0, 1, 2], places: [1, 1, 1] } };
    expect(hasFlagged(clock, over, T0 + 999999)).toBe(false);
    expect(remainingMs(clock, over, 0, T0 + 999999)).toBe(180000);
  });

  it('a phone clock that was set back takes nothing off', () => {
    expect(remainingMs(startClock(3, BLITZ_3_2, T0), red, 0, T0 - 60000)).toBe(180000);
  });

  it.each([UNLIMITED, DAILY])('$label runs no clock and nobody can lose on time', (control) => {
    const clock = startClock(3, control, T0);
    expect(clock.enabled).toBe(false);
    expect(hasFlagged(clock, red, T0 + 1e12)).toBe(false);
    expect(clockAfterMove(clock, red, T0 + 5000).ms).toEqual(clock.ms);
  });
});

describe('a whole game', () => {
  it('Red is mated: out, grey, its turn is skipped; then Yellow is mated and Blue wins', () => {
    const mated = play(newLocalGame(3, UNLIMITED, T0), RED_MATED);
    expect(mated.state.out).toEqual([{ seat: 0, reason: 'checkmate' }]);
    expect([activeSeats(mated.state), mated.state.turn]).toEqual([[1, 2], 1]);
    expect(texts(mated).slice(-3)).toEqual(['1 N1g1-1h3', '2 Q2a4-0h4', '0 out checkmate']); // the mate is its own entry, so the move has no "+"
    expect(seatStatus(mated, 0)).toEqual({ kind: 'eliminated', reason: 'checkmate' });
    const won = play(mated, BLUE_WINS);
    // after Yellow's moves the turn goes straight back to Blue: Red never gets one
    expect(won.log.slice(10).map((entry) => entry.seat)).toEqual([1, 2, 1, 2, 1, 2]);
    expect(won.state.result).toEqual({ reason: 'lastStanding', winners: [1], places: [3, 1, 2] });
    expect(seatStatus(won, 1)).toEqual({ kind: 'first', shared: false });
    expect(gameStatusText(won.state, seatStatus(won, won.state.turn))).toBe('Game over — Blue wins');
    expect(resultRows(won.state).map((row) => `${row.place} ${row.seat} ${row.text}`)).toEqual(['1 1 winner', '2 2 eliminated second: checkmated', '3 0 eliminated first: checkmated']);
    expect(resultNote('lastStanding')).toBe('Last player standing.');
    expect(canUndo(won)).toBe(false);
    expect(undoLocal(won, T0)).toBe(won);
  });

  it('material and captures: the pawn Red took counts for Red and is off Yellow', () => {
    const start = newLocalGame(3, UNLIMITED, T0);
    expect([0, 1, 2].map((seat) => materialOf(start.state, seat))).toEqual([39, 39, 39]);
    const taken = play(newLocalGame(3, UNLIMITED, T0, at('8/8/5,0P,0P,0P/3,0R,2,0K,1|8/1N,7/5,1P,1P,1P/6,1K,1|8/8/5,2P,2P,2P/3,2R,2,2K,1 0 - - - 0')), '0d1-1e1 2f2-2f3 1e1-1g1');
    // Blue was mated by the first move, so its king is taken as a grey piece
    expect(capturedBy(taken.log, 0)).toEqual([{ piece: 14, grey: true }]);
    expect(capturedBy(taken.log, 2)).toEqual([]);
    expect([0, 1, 2].map((seat) => materialOf(taken.state, seat))).toEqual([8, 6, 8]);
    expect(texts(taken)).toEqual(['0 R0d1-1e1', '1 out checkmate', '2 2f2-2f3', '0 R1e1x1g1']);
  });

  it('captured pieces are listed pawns first, whatever the order they were taken in', () => {
    const entry = (piece: number) => ({ kind: 'move' as const, seat: 0, text: '', captured: { piece, grey: false } });
    expect(capturedBy([entry(13), entry(9), entry(20), entry(17)], 0).map(({ piece }) => piece)).toEqual([9, 17, 20, 13]);
  });

  it('labels: castling, a promotion and a check', () => {
    const castle = play(newLocalGame(3, UNLIMITED, T0, at('8/8/8/0R,3,0K,2,0R|8/8/8/4,1K,3|8/8/8/4,2K,3 0 0a0h - - 0')), '0e1-0g1');
    expect(texts(castle)).toEqual(['0 O-O']);
    const long = play(newLocalGame(3, UNLIMITED, T0, at('8/8/8/0R,3,0K,2,0R|8/8/8/4,1K,3|8/8/8/4,2K,3 0 0a0h - - 0')), '0e1-0c1');
    expect(texts(long)).toEqual(['0 O-O-O+']); // the d-file runs on into Blue's e-file, where its king stands
    const queen = play(newLocalGame(3, UNLIMITED, T0, at('8/8/8/4,0K,3|8/8/1,0P,6/1R,3,1K,3|8/8/8/4,2K,3 0 - - - 0')), '1b2-1b1=Q');
    expect(texts(queen)).toEqual(['0 1b2-1b1=Q+']);
    expect(seatStatus(queen, 1)).toEqual({ kind: 'check' });
    expect(gameStatusText(queen.state, seatStatus(queen, 1))).toBe('Blue to move — in check!');
  });

  it('Q2: a stalemated seat is skipped and says so, until its next own turn', () => {
    const skipped = play(newLocalGame(3, UNLIMITED, T0, at(STUCK)), '1e1-1f1');
    expect(texts(skipped)).toEqual(['1 K1e1-1f1', '2 passed']);
    expect(skipped.state.turn).toBe(0);
    expect(seatStatusText(seatStatus(skipped, 2))).toBe('stalemated: skips');
    const freed = play(skipped, '2b3-2b4 1f1-1e1 2a1-2a2');
    expect(seatStatusText(seatStatus(freed, 2))).toBe('waiting');
  });

  it('a draw is shared first place', () => {
    const drawn = newLocalGame(3, UNLIMITED, T0, at('8/8/8/4,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3 0 - - - 0'));
    expect(drawn.state.result?.reason).toBe('kingsOnly');
    expect(seatStatusText(seatStatus(drawn, 2))).toBe('shared first');
    expect(gameStatusText(drawn.state, seatStatus(drawn, 0))).toBe('Game over — draw: Red & Blue & Yellow share first place');
    expect(resultRows(drawn.state).map((row) => row.text)).toEqual(['shared first place', 'shared first place', 'shared first place']);
  });
});

describe('time, resigning, Undo', () => {
  it('a seat that runs out of time is out; the next one is charged only from that instant', () => {
    const game = newLocalGame(3, BLITZ_3_2, T0);
    expect(flagIfDue(game, T0 + 179999)).toBe(game);
    const flagged = flagIfDue(game, T0 + 180000);
    expect(texts(flagged)).toEqual(['0 out timeout']);
    expect([flagged.state.turn, flagged.clock.ms, flagged.clock.since]).toEqual([1, [0, 180000, 180000], T0 + 180000]);
    expect(seatStatusText(seatStatus(flagged, 0))).toBe('eliminated: out of time');
    // no snapshot of its own: with nothing played there is nothing to take back
    expect(canUndo(flagged)).toBe(false);
  });

  it('a move that arrives after the flag fell is not played', () => {
    const game = newLocalGame(3, BLITZ_3_2, T0);
    const late = playLocal(game, findMove(game.state, '0e2-0e4')!, T0 + 180000);
    expect(texts(late)).toEqual(['0 out timeout']);
    expect(positionEpoch(late.state)).toBe(positionEpoch(startGame(3)));
  });

  it('two flags in a row leave a winner', () => {
    const first = flagIfDue(newLocalGame(3, BLITZ_3_2, T0), T0 + 180000);
    const second = flagIfDue(first, T0 + 360000);
    expect(second.state.result).toEqual({ reason: 'lastStanding', winners: [2], places: [3, 2, 1] });
    expect(flagIfDue(second, T0 + 999999)).toBe(second);
  });

  it('a seat resigns out of turn: the turn stays, the clock of the seat to move keeps what it had used', () => {
    const game = newLocalGame(3, BLITZ_3_2, T0);
    const resigned = resignLocal(game, 2, T0 + 4000);
    expect([resigned.state.turn, activeSeats(resigned.state), resigned.clock.ms[0]]).toEqual([0, [0, 1], 176000]);
    expect(resignLocal(resigned, 2, T0 + 5000)).toBe(resigned);
    const back = undoLocal(resigned, T0 + 9000);
    expect([activeSeats(back.state), back.clock.ms[0], back.clock.since, back.log, canUndo(back)]).toEqual([[0, 1, 2], 176000, T0 + 9000, [], false]);
  });

  it('Undo takes back one move at a time with its clocks, last move and log, also the move that eliminated a seat', () => {
    const one = play(newLocalGame(3, BLITZ_3_2, T0), '0e2-0e4');
    const two = playLocal(one, findMove(one.state, '1e2-1e4')!, T0 + 31000);
    const back = undoLocal(two, T0 + 100000);
    expect(back.state).toBe(one.state);
    expect(moveText(back.lastMove!)).toBe('0e2-0e4');
    expect(texts(back)).toEqual(['0 0e2-0e4']);
    expect([back.clock.ms, back.clock.since]).toEqual([[181000, 150000, 180000], T0 + 100000]);
    const start = undoLocal(back, T0 + 100000);
    expect([start.lastMove, start.log, canUndo(start)]).toEqual([null, [], false]);

    const mated = play(newLocalGame(3, UNLIMITED, T0), RED_MATED);
    const alive = undoLocal(mated, T0);
    expect([activeSeats(alive.state), alive.state.turn, alive.log.length]).toEqual([[0, 1, 2], 2, 8]);
  });

  it('Undo after a flag takes back the move before it, not the flag alone', () => {
    const moved = play(newLocalGame(3, BLITZ_3_2, T0), '0e2-0e4');
    const flagged = flagIfDue(moved, T0 + 1000 + 180000);
    expect(texts(flagged)).toEqual(['0 0e2-0e4', '1 out timeout']);
    const back = undoLocal(flagged, T0 + 200000);
    expect([activeSeats(back.state), back.log, back.clock.ms]).toEqual([[0, 1, 2], [], [179000, 180000, 180000]]);
  });
});

describe('the rules sheet', () => {
  it('says what MULTISEAT_SPEC.md decides: the order, the centre, both back ranks, grey, the skip, the draws', () => {
    const text = multiSeatRules(3).flatMap(({ title, lines }) => [title, ...lines]).join('\n');
    expect(text).not.toContain('zoom');
    for (const said of [
      'Red, Blue, Yellow',
      'last player standing wins',
      'may go on into either other half',
      'the back rank of either opponent',
      'only the player who moves right after the double step',
      'Mate is decided when your turn comes',
      'turns grey',
      'skips the turn',
      'With two players left, stalemate is a draw',
      'same position three times, 50 rounds',
    ])
      expect(text, said).toContain(said);
  });

  it.each([
    [5, ['5 Player Chess', 'Five players, one ten-sided board', 'then Blue, Yellow, Green, Purple.'], ['Five armies', 'Red, Blue, Yellow, Green, Purple.', 'The five halves']],
    [6, ['6 Player Chess', 'Six players, one twelve-sided board', 'then Blue, Yellow, Green, Purple, Cyan.'], ['Six armies', 'Red, Blue, Yellow, Green, Purple, Cyan.', 'The six halves']],
  ] as const)('with %i players: the seats by name, every other half and back rank, and the zoom', (seats, intro, rules) => {
    for (const said of intro) expect([multiSeatTitle(seats), multiSeatIntro(seats)].join('\n'), said).toContain(said);
    const text = multiSeatRules(seats).flatMap(({ title, lines }) => [title, ...lines]).join('\n');
    for (const said of [...rules, 'may go on into any other half', 'the back rank of any opponent', 'With three or more players left', 'Pinch with two fingers', 'Fit shows the whole board']) expect(text, said).toContain(said);
  });
});

describe('six players: the final table', () => {
  it('names the place and the order of every seat that went out', () => {
    let game = newLocalGame(6, UNLIMITED, T0);
    for (const seat of [2, 4, 0, 5, 1]) game = resignLocal(game, seat, T0);
    expect(resultRows(game.state).map(({ seat, place, text }) => `${place} ${seat} ${text}`)).toEqual([
      '1 3 winner',
      '2 1 eliminated fifth: resigned',
      '3 5 eliminated fourth: resigned',
      '4 0 eliminated third: resigned',
      '5 4 eliminated second: resigned',
      '6 2 eliminated first: resigned',
    ]);
  });
});
