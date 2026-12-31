import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findOne, parseHierarchy } from '../../../scripts/android/lib/hierarchy.mjs';
import { insetTop, reachTarget, tapTrouble, verticalScroller } from '../../../scripts/android/lib/tapTarget.mjs';

/**
 * Command #97c: a node is never tapped while less than 24 px of it shows or while the finger would land in the system bar at the bottom; it is scrolled into view inside its own scroll view first. The
 * trees are written as uiautomator writes them (a node's bounds are its VISIBLE part), with the numbers of the failed run (PR #84, small-screens-2: 720x1280 px, 360x640 dp).
 */
type Node = ReturnType<typeof parseHierarchy>[number];
const SMALL = { w: 720, h: 1280, dpW: 360, dpH: 640 };
const LARGE = { w: 1080, h: 2400, dpW: 411, dpH: 914 };
const el = (cls: string, [x1, y1, x2, y2]: number[], text = '', inner = '', scrollable = false) =>
  `<node text="${text}" class="android.${cls}" package="com.emchess.app" enabled="true" scrollable="${scrollable}" bounds="[${x1},${y1}][${x2},${y2}]">${inner}</node>`;

/** The 3-player game's screen: header, a scroll view from y 272 to the window's end, whose content is scrolled by `offset`; Resign's label stands at 1279..1321 of it, as at font scale 1.3. */
function gameScreen(offset: number, { top = 272, bottom = 1280, height = 42, at = 1279 } = {}) {
  const y1 = Math.max(top, at - offset);
  const y2 = Math.min(bottom, at + height - offset);
  const resign = y2 > y1 ? el('widget.TextView', [160, y1, 265, y2], 'Resign') : '';
  return parseHierarchy(el('widget.FrameLayout', [0, 0, 720, 1280], '', el('widget.TextView', [40, 100, 300, 160], 'Menu') + el('widget.ScrollView', [0, top, 720, bottom], '', resign, true)));
}
const resignOf = (nodes: Node[]) => findOne(nodes, { text: 'Resign' });

/** A phone that shows `screen(offset)`; a swipe moves the content by the finger's way within 0..`max`, unless `takes` says that something else (a board) took the touch. */
function phone({ screen = gameScreen, offset = 0, max = 100, takes = (_x: number): boolean => false, display = SMALL } = {}) {
  const swipes: number[][] = [];
  const log: string[] = [];
  const reach = () => {
    const nodes = screen(offset);
    return reachTarget({
      nodes,
      node: resignOf(nodes),
      name: 'Resign',
      display: () => display,
      locate: resignOf,
      tree: async () => screen(offset),
      swipe: (x1, y1, x2, y2) => {
        swipes.push([x1, y1, x2, y2].map(Math.round));
        if (!takes(x1)) offset = Math.min(max, Math.max(0, offset + y1 - y2));
      },
      sleep: async () => undefined,
      log: (line) => void log.push(line),
    });
  };
  return { swipes, log, reach };
}

describe('what may be tapped where it stands', () => {
  it('the system bar begins 24 dp above the end of the window, upright and turned', () => {
    expect([insetTop(SMALL), insetTop(LARGE), insetTop({ h: 720, dpH: 360 })]).toEqual([1232, 2337, 672]);
  });

  it('one pixel row of Resign inside the window (the failed run) is a sliver; 23 px too, 24 px not', () => {
    const sliver = gameScreen(0);
    expect(resignOf(sliver).bounds).toMatchObject({ w: 105, h: 1, cx: 213, cy: 1280 });
    expect(tapTrouble(sliver, resignOf(sliver), SMALL)).toMatchObject({ why: 'sliver', scroller: { scrollable: true } });
    const shown = (height: number) => gameScreen(0, { at: 1000, height });
    expect(tapTrouble(shown(23), resignOf(shown(23)), SMALL)?.why).toBe('sliver');
    expect(tapTrouble(shown(24), resignOf(shown(24)), SMALL)).toBeNull();
  });

  it('a whole label under the system bar is scrolled when it can be; its last place above the bar is fine', () => {
    const at = (y: number) => gameScreen(0, { at: y });
    expect(tapTrouble(at(1211), resignOf(at(1211)), SMALL)?.why).toBe('inset'); // its middle is y 1232, the bar's first row
    expect(tapTrouble(at(1210), resignOf(at(1210)), SMALL)).toBeNull();
  });

  it('the app\'s own tab bar and the bar under a side panel are in no scroll view: tapped where they stand', () => {
    const tab = parseHierarchy(el('widget.FrameLayout', [0, 0, 1080, 2400], '', el('widget.ScrollView', [0, 100, 1080, 2200], '', '', true) + el('widget.TextView', [891, 2318, 963, 2358], 'More')));
    expect(tapTrouble(tab, findOne(tab, { text: 'More' }), LARGE)).toBeNull();
    const side = parseHierarchy(el('widget.FrameLayout', [0, 0, 1280, 720], '', el('widget.TextView', [805, 634, 909, 676], 'Resign')));
    expect(tapTrouble(side, resignOf(side), { h: 720, dpH: 360 })).toBeNull();
  });

  it('the scroll view is the nearest one that scrolls up and down: a sideways row of chips is not it', () => {
    const chips = parseHierarchy(el('widget.ScrollView', [0, 0, 720, 1280], '', el('widget.HorizontalScrollView', [0, 1270, 720, 1280], '', el('widget.TextView', [10, 1270, 90, 1280], 'Resign'), true), true));
    expect(verticalScroller(chips, resignOf(chips))?.index).toBe(0);
  });
});

describe('scrolled into view first, then handed to the tap', () => {
  it('the failed run: one swipe inside the scroll view, along its margin, and the whole label is above the bar', async () => {
    const { reach, swipes, log } = phone();
    expect((await reach()).bounds).toMatchObject({ h: 42, cy: 1200 });
    expect(swipes).toHaveLength(1);
    const [x, from, sameX, to] = swipes[0];
    expect([x, sameX]).toEqual([43, 43]);
    expect(from).toBeLessThan(1232);
    expect(to).toBeGreaterThan(272);
    expect(from).toBeGreaterThan(to);
    expect(log).toEqual(['  Resign is 105x1 at 213,1280 (less than 24 px of it shows): scrolled into view first']);
  });

  it('nothing is swiped for a control that stands well', async () => {
    const { reach, swipes } = phone({ offset: 80 });
    expect((await reach()).bounds.h).toBe(42);
    expect(swipes).toEqual([]);
  });

  it('cut off by the top edge of its scroll view: the content goes down', async () => {
    const { reach, swipes } = phone({ screen: (offset) => gameScreen(offset, { at: 700 }), offset: 465, max: 600 });
    expect((await reach()).bounds.h).toBe(42);
    expect(swipes).toHaveLength(1);
    expect(swipes[0][3]).toBeGreaterThan(swipes[0][1]);
  });

  it('a margin that does not scroll: the next swipe runs through the middle', async () => {
    const { reach, swipes } = phone({ takes: (x) => x < 100 });
    expect((await reach()).bounds.h).toBe(42);
    expect(swipes.map(([x]) => x)).toEqual([43, 360]);
  });

  it('never a blind touch: at the end of the list, in no scroll view, or gone, it is an error that says where it stood', async () => {
    const stuck = phone({ max: 0 });
    await expect(stuck.reach()).rejects.toThrow('Resign is still 105x1 at 213,1280 (less than 24 px of it shows) after 2 swipes in its scroll view (y 272-1280): not tapped');
    expect(stuck.swipes).toHaveLength(2);
    const low = phone({ max: 0, screen: (offset) => gameScreen(offset, { at: 1230 }) });
    await expect(low.reach()).rejects.toThrow('(in the system bar at the bottom)');
    const bare = phone({ screen: () => parseHierarchy(el('widget.TextView', [160, 1279, 265, 1280], 'Resign')) });
    await expect(bare.reach()).rejects.toThrow('in no scroll view: not tapped');
    const gone = phone({ screen: (offset) => (offset ? parseHierarchy(el('widget.FrameLayout', [0, 0, 720, 1280])) : gameScreen(0)) });
    await expect(gone.reach()).rejects.toThrow('left the screen');
  });
});

describe('the driver keeps the rule', () => {
  const source = (file: string) => readFileSync(path.join(__dirname, '../../../scripts/android', file), 'utf8');
  it('every step is tapped through it, and the box that is touched is judged again once the screen has settled', () => {
    const device = source('lib/device.mjs');
    const tapStep = device.slice(device.indexOf('async tapStep('), device.indexOf('screenChanged() {'));
    expect(tapStep).toContain('const found = await this.findTappable(step);');
    expect(tapStep).toContain('if (troubled()) throw new Error(');
    expect(tapStep.indexOf('troubled()')).toBeLessThan(tapStep.indexOf('await tapAndVerify('));
    expect(tapStep).not.toContain('this.find(');
  });
  it('and so are the buttons that start a game: the room\'s Start (3 and 6 players, 4 players, Bughouse) and a judged Bughouse game', () => {
    const e2e = source('e2e.mjs');
    expect(e2e.match(/dev\.findTappable\(\{ id: 'four-room-start' \}\)/g)).toHaveLength(3);
    expect(e2e).toContain("dev.findTappable({ id: 'bughouse-room-bots' })");
    expect(e2e).toContain('dev.findTappable(phoneStep(step))');
  });
});
