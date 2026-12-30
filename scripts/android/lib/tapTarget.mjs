/**
 * WHAT MAY BE TAPPED (command #97c). PR #84, small-screens-2, 3 Player online: the game's screen is longer than a 360x640 dp window at font scale 1.3, and Resign, at the end of its scroll view, stood
 * so that ONE pixel row of it was inside the window. uiautomator reports the visible part of a node, so the driver found `Resign 105x1 at 213,1280`, did not scroll, and touched y 1280 of a window whose
 * last row is 1279: nothing happened, four times. (The run before it passed because the same screen stood 20 px lower: Resign was not in the tree at all, so `Device.find` scrolled to it.)
 *
 * THE RULE: a node is never tapped while its visible box is lower than MIN_VISIBLE_PX, nor while the tap point lies in the system's bottom inset (the navigation bar, SYSTEM_INSET_DP). It is first
 * brought into view by swiping inside the scroll view it is in - not "the middle of the screen", which on a game screen is the board - and looked up again. A control that is in no vertical scroll view
 * (the app's tab bar, a bar under a side panel) cannot be moved: it is tapped where it stands when enough of it shows. What cannot be brought into view is an error that says so, never a blind touch.
 *
 * Pure: the phone's verbs are passed in, so `androidTapTarget.test.ts` drives it with fake trees.
 */
import { stoodStill } from './hierarchy.mjs';

/** The lowest visible box that is tapped, in pixels: the lowest whole label the CI runs tap is 34 px high, the slivers they missed were 1 and 3 px. */
export const MIN_VISIBLE_PX = 24;
/** The gesture navigation bar of the emulators (and of a phone), in dp. */
export const SYSTEM_INSET_DP = 24;

/** The first pixel row of the system's bottom inset. `display` is { h, dpH }, as turned when the tree was read (`turnedDisplay`). */
export const insetTop = (display) => display.h - Math.round((SYSTEM_INSET_DP * display.h) / display.dpH);

/** The nearest ancestor that scrolls vertically, or null. `node` must be a node of `nodes`. */
export function verticalScroller(nodes, node) {
  for (let n = nodes[node.parent]; n; n = nodes[n.parent]) if (n.bounds && !n.cls.includes('Horizontal') && (n.scrollable || n.cls.endsWith('ScrollView'))) return n;
  return null;
}

/** Why `node` may not be tapped where it stands, or null: { why: 'sliver' | 'inset', scroller }. */
export function tapTrouble(nodes, node, display) {
  const scroller = verticalScroller(nodes, node);
  if (node.bounds.h < MIN_VISIBLE_PX) return { why: 'sliver', scroller };
  if (scroller && node.bounds.cy >= insetTop(display)) return { why: 'inset', scroller };
  return null;
}

const say = (node, trouble) =>
  `${node.bounds.w}x${node.bounds.h} at ${node.bounds.cx},${node.bounds.cy} ${trouble.why === 'sliver' ? `(less than ${MIN_VISIBLE_PX} px of it shows)` : '(in the system bar at the bottom)'}`;

/**
 * The node once it may be tapped: `node` itself when nothing is wrong with it, else what `locate(nodes, before)` finds after swipes inside its scroll view. The swipes run along the scroll view's left
 * margin, which no board covers; when the node stood still, the next one runs through its middle, and a node that both leave where it is stands at the end of the list.
 * @param {{ nodes: any[], node: any, name: string, display: () => { h: number, dpH: number }, locate: (nodes: any[], before: any[]) => any, tree: () => Promise<any[]>,
 *   swipe: (x1: number, y1: number, x2: number, y2: number, ms: number) => void, sleep: (ms: number) => Promise<unknown>, log?: (line: string) => void, maxSwipes?: number }} phone
 */
export async function reachTarget({ nodes, node, name, display, locate, tree, swipe, sleep, log = () => {}, maxSwipes = 10 }) {
  let still = 0;
  for (let swipes = 0; ; swipes++) {
    const trouble = tapTrouble(nodes, node, display());
    if (!trouble) return node;
    const { scroller } = trouble;
    if (!scroller) throw new Error(`${name} is ${say(node, trouble)} and in no scroll view: not tapped`);
    if (still === 2 || swipes === maxSwipes) throw new Error(`${name} is still ${say(node, trouble)} after ${swipes} swipes in its scroll view (y ${scroller.bounds.y1}-${scroller.bounds.y2}): not tapped`);
    log(`  ${name} is ${say(node, trouble)}: scrolled into view first`);
    const top = scroller.bounds.y1;
    const span = Math.min(scroller.bounds.y2, insetTop(display())) - top;
    const x = scroller.bounds.x1 + scroller.bounds.w * (still === 0 ? 0.06 : 0.5);
    // cut off by the scroll view's top edge: the content goes down; otherwise it is at the bottom and the content goes up. Less than half of the span, so what was just above stays on screen.
    const down = trouble.why === 'sliver' && node.bounds.cy < top + span / 2;
    const [from, to] = down ? [0.35, 0.75] : [0.75, 0.35];
    swipe(x, top + span * from, x, top + span * to, 700);
    await sleep(450);
    const after = await tree();
    const found = locate(after, nodes);
    if (!found) throw new Error(`${name} left the screen while it was scrolled into view: not tapped`);
    still = stoodStill(node, found) && node.bounds.h === found.bounds.h ? still + 1 : 0;
    nodes = after;
    node = found;
  }
}
