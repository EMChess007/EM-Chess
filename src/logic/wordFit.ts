/**
 * No word breaks inside itself (command #91). The user's phone drew "Tournamen / ts", "Three-Che / ck" and "Crazyhous / e" on the Play menu: a word a few dp wider than its button is cut in two by
 * the text engine. The rules, PURE; `components/FitText.tsx` measures the words with the font the device really uses and applies them.
 *
 *   1. a label may wrap between words, so its WIDEST WORD decides;
 *   2. a word that is a little too wide is drawn smaller, down to MIN_WORD_SCALE;
 *   3. a button asks its row for the width its widest word needs at that floor, so a row that cannot give it wraps.
 */

/** The smallest a label's text gets, as a fraction of its own size: 12 dp for the 15 dp of a mode button. */
export const MIN_WORD_SCALE = 0.8;

/** Text is placed on whole pixels: a word gets this much more than it measures (dp). */
const SLACK = 1;

/**
 * What the hidden ruler draws, one word per line: its width is the width of the widest word. Every word stands there TWICE, without a space, so that the ruler never reads like the label itself (a
 * test, the device matrix or a screen driver looks for "Classic", not for "ClassicClassic"). A hyphenated word is one word: Android does not break "Three-Check" at its hyphen.
 */
export const rulerText = (label: string): string =>
  label
    .split(/\s+/)
    .filter((word) => word !== '')
    .map((word) => word + word)
    .join('\n');

/** The widest word, from the width of the ruler (dp). */
export const widestWordOf = (rulerWidth: number): number => (rulerWidth > 0 ? rulerWidth / 2 + SLACK : 0);

/** What to multiply the font size by, so that the widest word fits the room there is. 1 while either is not measured yet. */
export function wordScale(widestWord: number, room: number, floor: number = MIN_WORD_SCALE): number {
  if (widestWord <= 0 || room <= 0 || widestWord <= room) return 1;
  return Math.max(floor, room / widestWord);
}

/** The narrowest a button may get: its words at the smallest size, plus its padding. */
export const minButtonWidth = (widestWord: number, padding: number, floor: number = MIN_WORD_SCALE): number => (widestWord > 0 ? Math.ceil(widestWord * floor + padding) : 0);
