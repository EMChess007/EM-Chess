import { describe, expect, it } from 'vitest';
import type { TimeControl } from '../../types/timeControl';
import { findMove, gameFrom, parseCell, parsePosition, startGame, type MultiSeatState } from '../multiSeat';
import { botGameStatusText, botSeatsOf, defaultBotSetup, playersOf, withBotElo, withHumanSeat, withSameLevel } from '../multiSeatBotGame';
import { canUndo, newLocalGame, playLocal, resignLocal, seatStatus, undoLocal, type LocalGame } from '../multiSeatGame';
import { canPremove, describePremove, isPromotionPremove, resolvePremove } from '../multiSeatPremove';

/** The pure parts of 3 Player Chess against bots (command #90): the setup, the status line, Undo back to the human, premoves. The rendered game: multiSeatBotGame.dom.test.tsx. */
const at = (text: string): MultiSeatState => gameFrom(parsePosition(text)!).state;
const UNLIMITED: TimeControl = { id: 'unlimited', label: 'No time limit', initialSeconds: 0, incrementSeconds: 0, category: 'unlimited' };
const THREE_MIN: TimeControl = { id: 'blitz-3', label: '3 min', initialSeconds: 180, incrementSeconds: 0, category: 'blitz' };
const T0 = 1_700_000_000_000;
const play = (game: LocalGame, moves: string, now = T0) => moves.split(' ').reduce((next, text) => playLocal(next, findMove(next.state, text)!, now), game);
const cell = (name: string) => parseCell(name, 3);

describe('who plays what', () => {
  it('starts with Red for the human and one 1200 bot on both other seats', () => {
    const setup = defaultBotSetup(3);
    expect(setup).toEqual({ humanSeat: 0, elos: [1200, 1200, 1200], sameLevel: true });
    expect(botSeatsOf(setup)).toEqual([1, 2]);
    expect(playersOf(setup)).toEqual(['You', 'Amateur', 'Amateur']);
  });

  it('one level for both, or one for each; the human may take any colour without changing the others\' bots', () => {
    const both = withBotElo(defaultBotSetup(3), 1, 2400);
    expect(playersOf(both)).toEqual(['You', 'Maestro', 'Maestro']);
    const apart = withBotElo(withSameLevel(both, false), 2, 400);
    expect(playersOf(apart)).toEqual(['You', 'Maestro', 'Kiddo']);
    expect(playersOf(withHumanSeat(apart, 1))).toEqual(['Maestro', 'You', 'Kiddo']);
    expect(playersOf(withSameLevel(withHumanSeat(apart, 1), true))).toEqual(['Maestro', 'You', 'Maestro']);
    expect(playersOf(withSameLevel(apart, true))).toEqual(['You', 'Maestro', 'Maestro']);
  });

  it('the status line says whose move it is and who is thinking', () => {
    const setup = withBotElo(defaultBotSetup(3), 1, 1600);
    const line = (state: MultiSeatState) => botGameStatusText(state, seatStatus({ state, log: [] }, state.turn), setup);
    expect(line(startGame(3))).toBe('Your move');
    expect(line(play(newLocalGame(3, UNLIMITED, T0), '0e2-0e4').state)).toBe('Blue (Club Player) is thinking…');
    expect(line(at('8/8/8/3,1R,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3 0 - - - 0'))).toBe('Your move — you are in check!');
    expect(line(at('8/8/8/4,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3 0 - - - 0'))).toBe('Game over — draw: Red & Blue & Yellow share first place');
  });
});

describe('Undo against bots', () => {
  const game = newLocalGame(3, THREE_MIN, T0);

  it('goes back to the human\'s last turn, over the bots\' moves, with the clock of that instant', () => {
    const played = play(play(game, '0e2-0e4', T0 + 5000), '1e2-1e4 2e2-2e4', T0 + 9000);
    expect(undoLocal(played, T0 + 20_000, 0)).toEqual({ ...game, clock: { ...game.clock, ms: [175_000, 180_000, 180_000], since: T0 + 20_000 } });
    const later = play(played, '0d2-0d4 1d2-1d4', T0 + 9000);
    const back = undoLocal(later, T0 + 20_000, 0);
    expect(back.state).toBe(played.state);
    expect(undoLocal(back, T0 + 21_000, 0).state).toBe(game.state);
  });

  it('nothing to undo before the human has moved, or after the game', () => {
    expect(canUndo(game, 0)).toBe(false);
    const botsFirst = play(game, '0e2-0e4');
    expect(canUndo(botsFirst, 1)).toBe(false); // the human is Blue: only the bot has moved
    expect(undoLocal(botsFirst, T0, 1)).toBe(botsFirst);
    expect(canUndo(botsFirst, 0)).toBe(true);
    const over = resignLocal(resignLocal(botsFirst, 1, T0), 2, T0);
    expect(over.state.result).not.toBeNull();
    expect(canUndo(over, 0)).toBe(false);
  });

  it('brings a human back who resigned', () => {
    const out = resignLocal(play(game, '0e2-0e4 1e2-1e4 2e2-2e4'), 0, T0);
    expect(out.state.out).toHaveLength(1);
    expect(undoLocal(out, T0, 0).state).toMatchObject({ out: [], turn: 0 });
  });

  it('without a seat it is the local game\'s: one move', () => {
    const played = play(game, '0e2-0e4 1e2-1e4');
    expect(undoLocal(played, T0).state.turn).toBe(1);
  });
});

describe('premoves', () => {
  const blueToMove = play(newLocalGame(3, UNLIMITED, T0), '0e2-0e4').state;

  it('only while another seat is to move, and only for a seat still in the game', () => {
    expect(canPremove(blueToMove, 0)).toBe(true);
    expect(canPremove(blueToMove, 1)).toBe(false);
    expect(canPremove({ ...blueToMove, out: [{ seat: 0, reason: 'checkmate' }] }, 0)).toBe(false);
    expect(canPremove({ ...blueToMove, result: { reason: 'repetition', winners: [0, 1, 2], places: [1, 1, 1] } }, 0)).toBe(false);
  });

  it('means a move only once the turn is back, if it is legal then', () => {
    const premove = { from: cell('0d2'), to: cell('0d4'), promotion: 0 };
    expect(resolvePremove(blueToMove, 0, premove)).toBeNull();
    const back = play(play(newLocalGame(3, UNLIMITED, T0), '0e2-0e4'), '1e2-1e4 2e2-2e4').state;
    expect(resolvePremove(back, 0, premove)).toEqual(findMove(back, '0d2-0d4'));
    expect(resolvePremove(back, 0, { ...premove, to: cell('1d4') })).toBeNull();
    expect(describePremove(premove)).toBe('0d2-0d4');
  });

  it('a pawn onto the back rank of another half needs a piece; nothing else does', () => {
    const state = at('8/8/8/4,0K,3|8/8/1,0P,6/7,1K|8/8/8/4,2K,3 1 - - - 0');
    expect(isPromotionPremove(state, 0, cell('1b2'), cell('1b1'))).toBe(true);
    expect(isPromotionPremove(state, 0, cell('1b2'), cell('1b3'))).toBe(false);
    expect(isPromotionPremove(state, 0, cell('0e1'), cell('1b1'))).toBe(false);
    expect(isPromotionPremove(state, 1, cell('1b2'), cell('1b1'))).toBe(false);
    const knight = { from: cell('1b2'), to: cell('1b1'), promotion: 2 };
    expect(describePremove(knight)).toBe('1b2-1b1=N');
    expect(resolvePremove({ ...state, turn: 0 }, 0, knight)).toMatchObject({ promotion: 2 });
    expect(resolvePremove({ ...state, turn: 0 }, 0, { ...knight, promotion: 0 })).toBeNull();
  });
});
