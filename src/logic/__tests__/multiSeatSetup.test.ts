import { describe, expect, it } from 'vitest';
import type { TimeControl } from '../../types/timeControl';
import { findMove, gameFrom, parseCell, parsePosition, startGame, type MultiSeatState } from '../multiSeat';
import { canUndo, newLocalGame, playLocal, resignLocal, seatStatus, undoLocal, type LocalGame } from '../multiSeatGame';
import { canPremove, describePremove, isPromotionPremove, resolvePremove } from '../multiSeatPremove';
import { botsAvailable, defaultSetup, humanSeatsOf, humanToPlay, playersOf, statusLine, withSeat, type MultiSeatSetup } from '../multiSeatSetup';

/** The pure parts of 3 Player Chess with any mix of humans and bots (commands #90, #91): the setup, whose board it is, the status line, Undo, premoves. Rendered: multiSeatMixed.dom.test.tsx. */
const at = (text: string): MultiSeatState => gameFrom(parsePosition(text)!).state;
const UNLIMITED: TimeControl = { id: 'unlimited', label: 'No time limit', initialSeconds: 0, incrementSeconds: 0, category: 'unlimited' };
const THREE_MIN: TimeControl = { id: 'blitz-3', label: '3 min', initialSeconds: 180, incrementSeconds: 0, category: 'blitz' };
const T0 = 1_700_000_000_000;
const play = (game: LocalGame, moves: string, now = T0) => moves.split(' ').reduce((next, text) => playLocal(next, findMove(next.state, text)!, now), game);
const cell = (name: string) => parseCell(name, 3);
const H = { kind: 'human' } as const;
const bot = (elo: number) => ({ kind: 'bot', elo }) as const;

describe('who plays what', () => {
  it('starts like the 4 Player setup: Red is the human, a 1200 bot on every other seat; with 5 and 6 players no bot can play yet, so everybody is a human (command #94)', () => {
    expect(defaultSetup(3)).toEqual([H, bot(1200), bot(1200)]);
    expect(defaultSetup(5)).toEqual([H, H, H, H, H]);
    expect(defaultSetup(6)).toEqual([H, H, H, H, H, H]);
    expect([3, 5, 6].map(botsAvailable)).toEqual([true, false, false]);
    expect(humanSeatsOf(defaultSetup(3))).toEqual([0]);
  });

  it('changing one seat changes no other', () => {
    const setup = withSeat(withSeat(defaultSetup(3), 1, bot(2400)), 2, H);
    expect(setup).toEqual([H, bot(2400), H]);
    expect(humanSeatsOf(setup)).toEqual([0, 2]);
    expect(withSeat(setup, 0, bot(400))).toEqual([bot(400), bot(2400), H]);
  });

  it('the names: nobody\'s when all are human, "You" for the one human, "Human" for each of several beside a bot', () => {
    expect(playersOf([H, H, H])).toBeUndefined();
    expect(playersOf([bot(2400), H, bot(400)])).toEqual(['Maestro', 'You', 'Kiddo']);
    expect(playersOf([H, bot(1200), H])).toEqual(['Human', 'Amateur', 'Human']);
  });

  it('the status line says whose move it is and who is thinking', () => {
    const line = (state: MultiSeatState, setup: MultiSeatSetup) => statusLine(state, seatStatus({ state, log: [] }, state.turn), setup);
    const start = startGame(3);
    const blueToMove = play(newLocalGame(3, UNLIMITED, T0), '0e2-0e4').state;
    const inCheck = at('8/8/8/3,1R,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3 0 - - - 0');
    const alone = [H, bot(1600), bot(1200)];
    expect(line(start, alone)).toBe('Your move');
    expect(line(blueToMove, alone)).toBe('Blue (Club Player) is thinking…');
    expect(line(inCheck, alone)).toBe('Your move — you are in check!');
    expect(line(start, [H, H, bot(1200)])).toBe('Red to move');
    expect(line(blueToMove, [H, H, bot(1200)])).toBe('Blue to move');
    expect(line(inCheck, [H, H, bot(1200)])).toBe('Red to move — in check!');
    expect(line(start, [H, H, H])).toBe('Red to move');
    expect(line(at('8/8/8/4,0K,3|8/8/8/4,1K,3|8/8/8/4,2K,3 0 - - - 0'), alone)).toBe('Game over — draw: Red & Blue & Yellow share first place');
  });
});

describe('the seat at the bottom', () => {
  const game = newLocalGame(3, UNLIMITED, T0);
  const [red, blue, yellow] = [game.state, play(game, '0e2-0e4').state, play(game, '0e2-0e4 1e2-1e4').state];
  const bottoms = (setup: MultiSeatSetup) => [red, blue, yellow].map((state) => humanToPlay(state, setup));

  it('the human to move, or the next human while a bot plays', () => {
    expect(bottoms([H, H, H])).toEqual([0, 1, 2]);
    expect(bottoms([H, bot(1200), bot(1200)])).toEqual([0, 0, 0]);
    expect(bottoms([bot(1200), bot(1200), H])).toEqual([2, 2, 2]);
    expect(bottoms([H, H, bot(1200)])).toEqual([0, 1, 0]);
    expect(bottoms([bot(1200), H, H])).toEqual([1, 1, 2]);
  });

  it('a human who is out is passed over; when every human is out, the last one to go', () => {
    const redOut = resignLocal(play(game, '0e2-0e4'), 0, T0).state;
    expect(humanToPlay({ ...redOut, turn: 2 }, [H, H, bot(1200)])).toBe(1);
    expect(humanToPlay(redOut, [H, bot(1200), bot(1200)])).toBe(0);
    const both = resignLocal(resignLocal(play(game, '0e2-0e4'), 1, T0), 0, T0).state;
    expect(humanToPlay(both, [H, H, bot(1200)])).toBe(0);
  });
});

describe('Undo with bots', () => {
  const game = newLocalGame(3, THREE_MIN, T0);

  it('goes back to the human\'s last turn, over the bots\' moves, with the clock of that instant', () => {
    const played = play(play(game, '0e2-0e4', T0 + 5000), '1e2-1e4 2e2-2e4', T0 + 9000);
    expect(undoLocal(played, T0 + 20_000, [0])).toEqual({ ...game, clock: { ...game.clock, ms: [175_000, 180_000, 180_000], since: T0 + 20_000 } });
    const later = play(played, '0d2-0d4 1d2-1d4', T0 + 9000);
    const back = undoLocal(later, T0 + 20_000, [0]);
    expect(back.state).toBe(played.state);
    expect(undoLocal(back, T0 + 21_000, [0]).state).toBe(game.state);
  });

  it('with two humans: to the last turn of either', () => {
    const played = play(game, '0e2-0e4 1e2-1e4 2e2-2e4');
    expect(undoLocal(played, T0, [0, 1]).state.turn).toBe(1);
    expect(undoLocal(undoLocal(played, T0, [0, 1]), T0, [0, 1]).state).toBe(game.state);
  });

  it('nothing to undo before a human has moved, or after the game', () => {
    expect(canUndo(game, [0])).toBe(false);
    const botsFirst = play(game, '0e2-0e4');
    expect(canUndo(botsFirst, [1])).toBe(false); // the human is Blue: only the bot has moved
    expect(undoLocal(botsFirst, T0, [1])).toBe(botsFirst);
    expect(canUndo(botsFirst, [0])).toBe(true);
    const over = resignLocal(resignLocal(botsFirst, 1, T0), 2, T0);
    expect(over.state.result).not.toBeNull();
    expect(canUndo(over, [0])).toBe(false);
  });

  it('brings a human back who resigned', () => {
    const out = resignLocal(play(game, '0e2-0e4 1e2-1e4 2e2-2e4'), 0, T0);
    expect(out.state.out).toHaveLength(1);
    expect(undoLocal(out, T0, [0]).state).toMatchObject({ out: [], turn: 0 });
  });

  it('with everybody human it is one move', () => {
    const played = play(game, '0e2-0e4 1e2-1e4');
    expect(undoLocal(played, T0, [0, 1, 2]).state.turn).toBe(1);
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
