/**
 * THE CHIPS OF QUICK MATCH, READ BY SCROLLING (command #93b). The scenario "online: Quick Match chips and controls" waited for one chip ("Crazy Bughouse", the last one of command #35) and read ONE
 * screenful. Command #93 added a chip after it: at 360 x 640 dp and font scale 1.3 it began a new row, whole below the window, and uiautomator lists only what is on the screen - "the chip
 * "3 Player Chess" is not on the Quick Match screen" about a chip that was there. A chip row wraps where the font lets it, so no chip may be expected on the first screenful.
 *
 * Pure: the phone's verbs come in as `dev` (`dump()`, `scrollDown()`), so `androidChipRow.test.ts` runs it on a fake phone.
 */
import { findNodes } from './hierarchy.mjs';

/** The chips of the games that are not 2-player variants, in the app's order (src/components/VariantSelector.tsx, `includeFourSeat`; `multiSeatOnline.dom.test.tsx` compares the two). */
export const SEAT_GAME_CHIPS = ['3 Player Chess', '5 Player Chess', '6 Player Chess', '4 Player Chess', '4 Player Giveaway', 'Chaturaji', 'Crazy Bughouse'];

/**
 * Reads the page from where it stands, a swipe at a time, until every label of `labels` has been on the screen or `maxSwipes` is reached: a label that is really absent is reported only after
 * the page was scrolled. Returns { found: Map<label, { bounds, swipes }>, missing: [label], trees }: `bounds` where the control was first seen, `swipes` how far down that was, `trees` every
 * tree that was read (the text checks judge them all).
 */
export async function readByScrolling(dev, labels, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), maxSwipes = 10, settleMs = 700 } = {}) {
  const found = new Map();
  const trees = [];
  for (let swipes = 0; ; swipes++) {
    const nodes = await dev.dump();
    trees.push(nodes);
    for (const label of labels) {
      const node = found.has(label) ? undefined : findNodes(nodes, { label })[0];
      if (node) found.set(label, { bounds: node.bounds, swipes });
    }
    const missing = labels.filter((label) => !found.has(label));
    if (missing.length === 0 || swipes >= maxSwipes) return { found, missing, trees };
    dev.scrollDown();
    await sleep(settleMs);
  }
}

/** One line for the log: where every control was, in the pixels of the window, and after how many swipes. */
export function placesLine(labels, found, display) {
  const place = (label) => {
    const seen = found.get(label);
    if (!seen) return `"${label}" NOT FOUND`;
    const { x1, y1, x2, y2 } = seen.bounds;
    return `"${label}" x ${x1}-${x2} y ${y1}-${y2} (swipes: ${seen.swipes})`;
  };
  return `window ${display.w}x${display.h}: ${labels.map(place).join(', ')}`;
}
