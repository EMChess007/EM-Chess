import { describe, expect, it } from 'vitest';
import { minButtonWidth, rulerText, shortenWords, widestWordOf, wordScale } from '../wordFit';

/** The rules that keep a word whole (command #91). The drawn result is judged by the device matrix's `split` rule; the numbers below are the user's phone: 87.7 dp of room in a mode button. */
describe('no word breaks inside itself', () => {
  it('the ruler has one word per line, each twice, so its width is twice the widest word\'s and it never reads like a label', () => {
    expect(rulerText('King of the Hill')).toBe('KingKing\nofof\nthethe\nHillHill');
    expect(rulerText('Three-Check')).toBe('Three-CheckThree-Check'); // one word: a phone does not break it at the hyphen
    expect(rulerText(' Spell\nChess ')).toBe('SpellSpell\nChessChess');
    expect(widestWordOf(180)).toBe(91);
    expect(widestWordOf(0)).toBe(0);
  });

  it('a word that fits keeps its size; one a little too wide gets the size that fits; never under the floor', () => {
    expect(wordScale(80, 87.7)).toBe(1);
    expect(wordScale(87.7, 87.7)).toBe(1);
    expect(wordScale(100, 90)).toBe(0.9);
    expect(wordScale(200, 90)).toBe(0.8);
    expect(wordScale(200, 100, 0.6)).toBe(0.6);
    expect(wordScale(200, 150, 0.6)).toBe(0.75);
  });

  it('a player\'s name: a word longer than the limit ends with "…", the rest stays; an emoji is not cut in two', () => {
    expect(shortenWords('magnificent_queen_47 (you)', 11)).toBe('magnificen… (you)');
    expect(shortenWords('Bot (Amateur)', 11)).toBe('Bot (Amateur)');
    expect(shortenWords('exactly_11c', 11)).toBe('exactly_11c');
    expect(shortenWords('🦊🦊🦊🦊', 3)).toBe('🦊🦊…');
    // where the limit is tight the "…" takes the room of two letters; a word that fits is not touched
    expect([shortenWords('grandmaster_wannabe', 10, 2), shortenWords('(Amateur)', 9, 2)]).toEqual(['grandmas…', '(Amateur)']);
  });

  it('changes nothing before both widths are measured', () => {
    expect(wordScale(0, 90)).toBe(1);
    expect(wordScale(100, 0)).toBe(1);
    expect(minButtonWidth(0, 12)).toBe(0);
  });

  it('a button is never narrower than its widest word at the smallest size, plus its padding', () => {
    expect(minButtonWidth(100, 12)).toBe(92);
    expect(minButtonWidth(101, 12)).toBe(93); // 80.8 + 12, rounded up
    expect(wordScale(100, minButtonWidth(100, 12) - 12)).toBe(0.8);
  });
});
