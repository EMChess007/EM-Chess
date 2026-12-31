import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SEAT_GAME_CHIPS, placesLine, readByScrolling } from '../../../scripts/android/lib/chipRow.mjs';

/**
 * COMMAND #93b. android-e2e, slice `online`, 360 x 640 dp at font scale 1.3: "the chip "3 Player Chess" is not on the Quick Match screen" - it was drawn, on a row of its own below the window, and
 * the scenario had read one screenful. The phone here is that one (720 x 1280 px) with the page as the web build lays it out at that size in the wide font (dp x 2). Literals on purpose.
 */
const chip = (label: string, x1: number, y1: number, x2: number, y2: number) => ({ label, x1, y1, x2, y2 });
/** The page of commit 92ef8fd: 3 Player Chess is the last chip. */
const RED_PAGE = [
  chip('4 Player Chess', 32, 1080, 230, 1208),
  chip('4 Player Giveaway', 246, 1080, 470, 1208),
  chip('Chaturaji', 32, 1224, 246, 1352),
  chip('Crazy Bughouse', 262, 1224, 490, 1352),
  chip('3 Player Chess', 32, 1368, 230, 1496),
  chip('Daily 1 day', 32, 2900, 260, 3000),
];

function fakePhone(page: ReturnType<typeof chip>[]) {
  const state = { scroll: 0, swipes: 0 };
  const dev = {
    display: { w: 720, h: 1280 },
    async dump() {
      // like uiautomator: only what is on the screen, with its bounds cut at the window's edge
      return page
        .map((c) => ({ ...c, y1: Math.max(0, c.y1 - state.scroll), y2: Math.min(1280, c.y2 - state.scroll) }))
        .filter((c) => c.y2 > c.y1)
        .map((c) => ({ text: '', desc: c.label, id: '', cls: 'android.view.ViewGroup', bounds: { x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2, w: c.x2 - c.x1, h: c.y2 - c.y1, cx: (c.x1 + c.x2) / 2, cy: (c.y1 + c.y2) / 2 } }));
    },
    scrollDown() {
      state.swipes++;
      state.scroll += 640;
    },
  };
  return { dev, state };
}
const now = { sleep: async () => {} };
/** What was looked for on that page. */
const WANTED = ['3 Player Chess', '4 Player Chess', '4 Player Giveaway', 'Chaturaji', 'Crazy Bughouse', 'Daily 1 day'];

describe('the chips of Quick Match are looked for by scrolling', () => {
  it('the red run: the first screenful has the other four chips and not 3 Player Chess; one swipe finds it, and the page goes on to Daily', async () => {
    const { dev, state } = fakePhone(RED_PAGE);
    expect((await dev.dump()).map((n) => n.desc)).toEqual(['4 Player Chess', '4 Player Giveaway', 'Chaturaji', 'Crazy Bughouse']); // what the old check saw
    const { found, missing, trees } = await readByScrolling(dev, WANTED, now);
    expect(missing).toEqual([]);
    expect(found.get('3 Player Chess')).toMatchObject({ swipes: 1, bounds: { x1: 32, y1: 728, x2: 230, y2: 856 } });
    expect([state.swipes, trees.length]).toEqual([3, 4]);
    expect(placesLine(['Crazy Bughouse', '3 Player Chess'], found, dev.display)).toBe('window 720x1280: "Crazy Bughouse" x 262-490 y 1224-1280 (swipes: 0), "3 Player Chess" x 32-230 y 728-856 (swipes: 1)');
  });

  it('a chip that is not in the app is still missed: after the bounded swipes, by its name, and the others are found', async () => {
    const { dev, state } = fakePhone(RED_PAGE.filter((c) => c.label !== '3 Player Chess'));
    const { found, missing } = await readByScrolling(dev, WANTED, now);
    expect(missing).toEqual(['3 Player Chess']);
    expect(state.swipes).toBe(10);
    expect(found.size).toBe(5);
    expect(placesLine(['3 Player Chess'], found, dev.display)).toBe('window 720x1280: "3 Player Chess" NOT FOUND');
  });

  it('everything on the first screenful: no swipe', async () => {
    const { dev, state } = fakePhone([chip('Chaturaji', 0, 100, 200, 200)]);
    expect((await readByScrolling(dev, ['Chaturaji'], now)).missing).toEqual([]);
    expect(state.swipes).toBe(0);
  });

  it('e2e.mjs uses it, fails on what is missing, judges every screenful, and prints where each chip was', () => {
    const e2e = readFileSync(join(__dirname, '../../../scripts/android/e2e.mjs'), 'utf8');
    const start = e2e.indexOf("await scenario(dev, 'online: Quick Match chips and controls'");
    const body = e2e.slice(start, e2e.indexOf("record('online: Quick Match chips and controls', issues)", start));
    expect(SEAT_GAME_CHIPS).toEqual(['3 Player Chess', '5 Player Chess', '6 Player Chess', '4 Player Chess', '4 Player Giveaway', 'Chaturaji', 'Crazy Bughouse']);
    expect(body).toContain("const wanted = [...SEAT_GAME_CHIPS, 'Daily 1 day'];");
    expect(body).toContain('await readByScrolling(dev, wanted, { sleep })');
    expect(body).toContain('EVIDENCE online: Quick Match chips and controls: ${placesLine(wanted, found, dev.display)}');
    expect(body).toContain('const issues = [...missing.map(');
    expect(body).toContain('trees.flatMap(');
  });
});
