import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  boardFromScreenshot,
  startPositionMarkers,
  crashIssues,
  cornerColour,
  gearIssues,
  insideAppScrollView,
  SCROLL_SWIPE_SHARE,
  judgePieceCell,
  judgeSelection,
  markerFromWords,
  MIN_WIDTH_PER_LETTER,
  orientationFromA1,
  parseGalleryLabel,
  parseTextFit,
  SELECTED_RGB,
  selectedSquares,
  squareRect,
  stableCells,
  textIssues,
} from '../../../scripts/android/lib/checks.mjs';
import { byClass, extractXml, findNodes, findOne, locateBelow, parseBounds, parseHierarchy, rowAfterScroll, scrollUntilVisible, stoodStill, tappableNow, turnedDisplay } from '../../../scripts/android/lib/hierarchy.mjs';
import { crop, decodePng, encodePng, solid } from '../../../scripts/android/lib/png.mjs';
import { Device, PROFILES } from '../../../scripts/android/lib/device.mjs';

/**
 * THE JUDGEMENTS OF THE ANDROID END-TO-END RUN (command #29), on synthetic input: each one must report the old Android-only bug it exists for, and none of them a correct screen. The run
 * itself (scripts/android/e2e.mjs) needs an emulator and only runs in CI (.github/workflows/android-e2e.yml); these are the parts that can be proved without one.
 */
const root = join(__dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const node = (extra: Record<string, unknown>) => ({ index: 0, parent: -1, depth: 0, text: '', desc: '', id: '', cls: 'android.widget.TextView', pkg: 'com.emchess.app', bounds: null, clickable: false, enabled: true, scrollable: false, password: false, ...extra });
const box = (x1: number, y1: number, x2: number, y2: number) => parseBounds(`[${x1},${y1}][${x2},${y2}]`);

describe('png', () => {
  it('encodes and decodes what it was given, and crops', () => {
    const image = solid(5, 4, [10, 20, 30]);
    image.data.set([200, 100, 50, 255], (1 * 5 + 2) * 4);
    const back = decodePng(encodePng(image));
    expect([back.width, back.height]).toEqual([5, 4]);
    expect(Array.from(back.data)).toEqual(Array.from(image.data));
    const piece = crop(back, { x: 2, y: 1, w: 2, h: 2 });
    expect([piece.width, piece.height]).toEqual([2, 2]);
    expect(Array.from(piece.data.subarray(0, 4))).toEqual([200, 100, 50, 255]);
  });

  it('reads the bundled piece assets (palette and RGBA PNGs)', () => {
    for (const theme of ['cburnett', 'merida', 'checkers']) {
      const image = decodePng(readFileSync(join(root, 'assets', 'pieces', theme, 'bk.png')));
      expect(image.width).toBeGreaterThan(8);
      expect(image.data.some((v, i) => i % 4 === 3 && v > 0)).toBe(true);
    }
  });
});

describe('the accessibility tree', () => {
  const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.emchess.app" content-desc="" clickable="false" scrollable="false" bounds="[0,0][720,1280]">
    <node index="0" text="" resource-id="bughouse-start" class="android.view.ViewGroup" package="com.emchess.app" content-desc="Start" clickable="true" bounds="[40,900][680,1000]">
      <node index="0" text="Start &amp; play" resource-id="" class="android.widget.TextView" package="com.emchess.app" content-desc="" clickable="false" bounds="[200,920][520,980]" />
    </node>
    <node index="1" text="Hom" resource-id="com.emchess.app:id/tab" class="android.widget.TextView" package="com.emchess.app" content-desc="" bounds="[10,1200][50,1260]" />
  </node>
</hierarchy>
UI hierchary dumped to: /dev/tty`;

  it('parses nodes, nesting, entities, ids without the package prefix, and finds the XML in shell output', () => {
    const nodes = parseHierarchy(extractXml(xml) as string);
    expect(nodes).toHaveLength(4);
    expect(nodes[2].text).toBe('Start & play');
    expect(nodes[2].parent).toBe(1);
    expect(nodes[1].clickable).toBe(true);
    expect(nodes[3].id).toBe('tab');
    expect(nodes[2].bounds).toMatchObject({ x1: 200, y2: 980, cx: 360, cy: 950 });
    expect(extractXml('ERROR: could not get idle state')).toBeNull();
  });

  it('finds a control by text, label or id; a button and the text inside it are ONE control', () => {
    const nodes = parseHierarchy(extractXml(xml) as string);
    expect(findNodes(nodes, { id: 'bughouse-start' })).toHaveLength(1);
    expect(findNodes(nodes, { label: 'Start' })).toHaveLength(1);
    expect(findOne(nodes, { text: 'Start & play' })?.bounds?.cx).toBe(360);
    const both = parseHierarchy(
      `<hierarchy><node text="Classic" content-desc="Classic" class="x" bounds="[0,0][100,100]"><node text="Classic" class="y" bounds="[10,10][90,60]" /></node></hierarchy>`,
    );
    expect(findNodes(both, { text: 'Classic' })).toHaveLength(1);
    expect(findNodes(both, { text: 'CLASSIC' })).toHaveLength(0);
    expect(findNodes(both, { text: 'CLASSIC', ci: true })).toHaveLength(1);
    expect(byClass(both, 'x')).toHaveLength(1);
  });
});

describe('the floating gear button (command #34)', () => {
  // 720 x 1280 px at scale 2 = 360 x 640 dp: the zone is the last 72 dp (144 px) of the width, from the top down to 24 + 64 dp = 176 px
  const screen = { w: 720, h: 1280, scale: 2 };
  const button = (x1: number, y1: number, x2: number, y2: number, extra: Record<string, unknown> = {}) => node({ cls: 'android.view.ViewGroup', clickable: true, desc: 'Resign', bounds: box(x1, y1, x2, y2), ...extra });

  it('reports a tappable node of the app that reaches into the top right zone, with its name and box', () => {
    const found = gearIssues([button(560, 100, 700, 160)], screen);
    expect(found).toHaveLength(1);
    expect(found[0].text).toBe('Resign');
    expect(found[0].detail).toContain('560..700 x 100..160');
    expect(found[0].detail).toContain('576..720 x 0..176');
  });

  it('is clean for a node left of the zone, below it, one that only touches its edge, a text that is not tappable, a disabled node, another package and a window-sized layer', () => {
    expect(gearIssues([button(300, 100, 570, 160)], screen)).toEqual([]); // ends at 570 < 576
    expect(gearIssues([button(560, 176, 700, 236)], screen)).toEqual([]); // starts at the zone's bottom edge
    expect(gearIssues([button(560, 100, 577, 160)], screen)).toEqual([]); // 1 px inside: under the 2 dp tolerance
    expect(gearIssues([button(560, 100, 700, 160, { clickable: false })], screen)).toEqual([]);
    expect(gearIssues([button(560, 100, 700, 160, { enabled: false })], screen)).toEqual([]);
    expect(gearIssues([button(560, 100, 700, 160, { pkg: 'com.android.systemui' })], screen)).toEqual([]);
    expect(gearIssues([button(0, 0, 720, 1280)], screen)).toEqual([]);
    expect(gearIssues([button(560, 100, 700, 160, { bounds: null })], screen)).toEqual([]);
  });

  it('a WIDE card whose corner only dips into the zone is not reported (the phone run: the Play menu cards, 4 - 16 % covered), a narrow chip with a quarter or more under it is', () => {
    expect(gearIssues([button(106, 221, 700, 276)], screen)).toEqual([]); // starts below the zone (y 221 > 176): no overlap at all
    expect(gearIssues([button(60, 100, 700, 200)], screen)).toEqual([]); // 640 x 100: the zone covers 124 x 76 = 15 %
    expect(gearIssues([button(500, 100, 700, 200)], screen)).toHaveLength(1); // 200 x 100: 124 x 76 = 47 %
    expect(gearIssues([button(300, 100, 700, 200)], screen)).toEqual([]); // 400 x 100: 24 % covered, centre x 500 outside the zone (576..720)
    expect(gearIssues([button(520, 20, 700, 60)], screen)).toHaveLength(1); // a chip: centre 610 in the zone
  });

  it('a SLIVER - the edge of a chip a scroll view clips at its top edge, under 8 dp tall - is not a control (a large-touch run caught a 12 px strip of "Fog of War" mid-scroll); a 9 dp chip still is', () => {
    expect(gearIssues([button(705, 221, 983, 233)], { w: 1080, h: 2400, scale: 2.625 })).toEqual([]); // the 12 px strip of that run (4.6 dp)
    expect(gearIssues([button(520, 20, 700, 35)], screen)).toEqual([]); // 15 px at scale 2 = 7.5 dp
    expect(gearIssues([button(520, 20, 700, 38)], screen)).toHaveLength(1); // 18 px = 9 dp: a real, if tiny, control
  });

  it('the zone is in dp: the same node is clean at scale 1 where the zone is 72 x 88 px', () => {
    expect(gearIssues([button(560, 100, 700, 160)], { w: 360, h: 640, scale: 1 })).toEqual([]); // 100 px is below 88
    expect(gearIssues([button(300, 40, 340, 80)], { w: 360, h: 640, scale: 1 })).toHaveLength(1);
  });

  // Command #71b (PR #56, slices small-gallery / small-screens-2 / online): the run swiped More to its END to reach "Diagnostics"; the "About" section #71 added lifted the "Dark mode"
  // switch to 554..648 x 0..44 px (signed in: 59..113 px). The boxes are the logged ones, the tree is More's shape: window > scroll view > content > rows.
  const moreTree = (switchY1: number, switchY2: number) => [
    node({ index: 0, parent: -1, cls: 'android.widget.FrameLayout', bounds: box(0, 0, 720, 1280) }),
    node({ index: 1, parent: 0, cls: 'android.widget.ScrollView', scrollable: true, bounds: box(0, 0, 720, 1184) }),
    node({ index: 2, parent: 1, cls: 'android.view.ViewGroup', bounds: box(0, 0, 720, 1184) }),
    node({ index: 3, parent: 2, text: 'Dark mode', bounds: box(72, switchY1, 300, switchY2) }),
    node({ index: 4, parent: 2, cls: 'android.widget.Switch', clickable: true, bounds: box(554, switchY1, 648, switchY2) }),
    node({ index: 5, parent: 2, cls: 'android.view.ViewGroup', clickable: true, desc: 'Diagnostics', bounds: box(272, 1002, 449, 1043) }),
  ];

  it('a tree of a screen the RUN has swiped judges its scroll views at rest (the at-rest trees were read before the swipe); the same tree unscrolled is still reported', () => {
    for (const [y1, y2] of [[0, 44], [59, 113]]) {
      const tree = moreTree(y1, y2);
      expect(gearIssues(tree, screen, { scrolledByRun: true })).toEqual([]);
      const unscrolled = gearIssues(tree, screen);
      expect(unscrolled).toHaveLength(1);
      expect(unscrolled[0].detail).toContain(`554..648 x ${y1}..${y2}`);
      expect(gearIssues(tree, screen, { scrolledByRun: false })).toHaveLength(1);
    }
  });

  it('a control OUTSIDE every scroll view (a header, a bar) stands at rest when a list scrolls: it is reported in a swiped tree too; a scroll view of another package does not count', () => {
    const header = node({ index: 6, parent: 0, cls: 'android.view.ViewGroup', clickable: true, desc: 'Resign', bounds: box(560, 100, 700, 160) });
    expect(gearIssues([...moreTree(0, 44), header], screen, { scrolledByRun: true }).map((i) => i.text)).toEqual(['Resign']);
    const foreignScroll = moreTree(0, 44).map((n) => (n.index === 1 ? { ...n, pkg: 'com.android.systemui' } : n));
    expect(gearIssues(foreignScroll, screen, { scrolledByRun: true })).toHaveLength(1);
    expect(insideAppScrollView(moreTree(0, 44), moreTree(0, 44)[4])).toBe(true);
    expect(insideAppScrollView([...moreTree(0, 44), header], header)).toBe(false);
  });

  it('the driver marks a screen as swiped by its own vertical swipe only, and a new screen (a tap that changed it, a launch, Home reached) ends the mark', () => {
    const dev = new Device({ outDir: mkdtempSync(join(tmpdir(), 'gear-')), log: () => {} });
    dev.sh = () => '';
    dev.display = { ...screen, density: 320, dpW: 360, dpH: 640 };
    expect(SCROLL_SWIPE_SHARE).toBe(0.25);
    const tree = moreTree(0, 44);
    dev.noteGear(tree); // arrived on More, nothing swiped: judged whole
    expect(dev.gearFindings?.size).toBe(1);
    dev.gearFindings = undefined;
    dev.press(360, 640); // a press is a swipe of 0 px: not a scroll
    dev.swipe(100, 600, 400, 600); // sideways: not a scroll
    dev.swipe(360, 600, 360, 300); // 300 px of 1280 = 0.23: under the share
    dev.noteGear(tree);
    expect(dev.gearFindings?.size).toBe(1);
    dev.gearFindings = undefined;
    dev.scrollDown(); // the run's own scroll (0.78 -> 0.28 of the height)
    dev.noteGear(tree);
    expect(dev.gearFindings).toBeUndefined();
    expect(dev.gearScrolledDumps).toBe(1);
    expect(dev.gearDumps).toBe(3);
    dev.screenChanged();
    dev.noteGear(tree);
    expect(dev.gearFindings?.size).toBe(1);
    dev.scrollUp();
    expect(dev.scrolledByRun).toBe(true);
    dev.launch();
    expect(dev.scrolledByRun).toBe(false);
  });

  it('a TURNED phone is judged in its landscape window: the corner is at the right end of the long side (PR #81: cells in the middle of the board were reported)', () => {
    const large = { w: 1080, h: 2400, scale: 2.625, density: 420, dpW: 411, dpH: 914 };
    const tree = (rotation: number) => `<?xml version="1.0"?><hierarchy rotation="${rotation}"></hierarchy>`;
    expect(turnedDisplay(large, tree(1))).toMatchObject({ w: 2400, h: 1080, dpW: 914, dpH: 411, scale: 2.625 });
    expect(turnedDisplay(large, tree(3)).w).toBe(2400);
    for (const xml of [tree(0), tree(2), undefined]) expect(turnedDisplay(large, xml)).toBe(large);

    const judge = (xml: string, ...nodes: ReturnType<typeof node>[]) => {
      const dev = new Device({ outDir: mkdtempSync(join(tmpdir(), 'gear-')), log: () => {} });
      dev.display = large;
      dev.noteGear(nodes, xml);
      return [...(dev.gearFindings?.values() ?? [])];
    };
    // the logged boxes of that run
    const cells = [button(1037, 149, 1093, 205, { desc: '3g2, Green pawn' }), button(895, 121, 937, 164, { desc: '2a4' })];
    expect(judge(tree(1), ...cells)).toEqual([]);
    expect(judge(tree(0), ...cells)).toHaveLength(2);
    // and what does stand in the turned window's corner, 2211..2400 x 0..231 px, is reported
    const found = judge(tree(1), button(2250, 100, 2380, 200));
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('gear zone 2211..2400 x 0..231 px');
  });

  it('the driver wiring: a tap that changed the screen and the verified Home end the mark, the final check prints how many trees were judged at rest', () => {
    const deviceSrc = readFileSync(join(__dirname, '../../../scripts/android/lib/device.mjs'), 'utf8');
    expect(deviceSrc).toContain('if (result.changed) this.screenChanged();');
    expect(deviceSrc).toContain('this.noteGear(this.last.nodes, xml);');
    expect(deviceSrc).toContain("gearIssues(nodes, turnedDisplay(this.display, xml), { scrolledByRun: this.scrolledByRun === true })");
    const e2eSrc = readFileSync(join(__dirname, '../../../scripts/android/e2e.mjs'), 'utf8');
    expect(e2eSrc).toMatch(/dev\.screenChanged\(\); \/\/ \(command #71b\) Home, verified/);
    expect(e2eSrc).toContain("of them after the run's own swipe: their scroll views judged at rest");
  });
});

describe('text on the screen', () => {
  const screen = { w: 720, h: 1280, scale: 2 };
  it('reports a label clipped to under half its width (the net; the on-device probe is the sharp instrument) and a text that leaves the window', () => {
    const clipped = [node({ text: 'Home', bounds: box(10, 1200, 45, 1260) })]; // 35 px for 4 letters at 60 px high
    expect(textIssues(clipped, screen).map((i) => i.kind)).toEqual(['narrow']);
    const outside = [node({ text: 'A long line', bounds: box(600, 100, 800, 150) })];
    expect(textIssues(outside, screen).map((i) => i.kind)).toEqual(['outside']);
    // a text the scroll view moved out of sight has no positive box (even a negative height): nothing is on the screen to judge
    expect(textIssues([node({ text: 'Zero', bounds: box(10, 10, 10, 40) }), node({ text: 'Negative', bounds: box(10, 100, 250, -35) })], screen)).toEqual([]);
    // a box taller than one line is a container around the label, not its box (86 x 82 px for "Yellow" at density 2 = 41 dp), unless the scale says it is small
    expect(textIssues([node({ text: 'Yellow', bounds: box(10, 100, 96, 182) })], { ...screen, scale: 2 })).toEqual([]);
    expect(textIssues([node({ text: 'Yellow', bounds: box(10, 100, 50, 150) })], { ...screen, scale: 2 }).map((i) => i.kind)).toEqual(['narrow']);
  });

  it('accepts text that fits, a narrow word that is not clipped, wrapped text and an input', () => {
    expect(textIssues([node({ text: 'Home', bounds: box(10, 1200, 130, 1260) })], screen)).toEqual([]);
    expect(textIssues([node({ text: 'Filter', bounds: box(10, 100, 118, 160) })], screen)).toEqual([]); // 0.30 per letter
    expect(textIssues([node({ text: 'Play against bots', bounds: box(10, 100, 100, 400) })], screen)).toEqual([]); // spaces: it may wrap
    expect(textIssues([node({ text: 'Email', cls: 'android.widget.EditText', bounds: box(10, 100, 20, 160) })], screen)).toEqual([]);
    // command #30: a clock reading is narrow by its colon, not clipped (the online game's "0:00" in a 38 x 48 px box was reported at 0.198) - and a word of the same box is still reported
    expect(textIssues([node({ text: '0:00', bounds: box(10, 100, 48, 148) })], screen)).toEqual([]);
    expect(textIssues([node({ text: '12:34', bounds: box(10, 100, 48, 148) })], screen)).toEqual([]);
    expect(textIssues([node({ text: 'Home', bounds: box(10, 100, 48, 148) })], screen).map((i) => i.kind)).toEqual(['narrow']);
    expect(MIN_WIDTH_PER_LETTER).toBe(0.2);
  });

  it('reads the on-device text-fit probe and fails on a mismatch', () => {
    const ok = ['[TextFit] android 34, pixel ratio 2, font scale 1.3', '[TextFit] app font: 6 of 6 strings fit their box', '[TextFit] system font: 6 of 6 strings fit their box'];
    expect(parseTextFit(ok)).toMatchObject({ mismatches: [], bundledFontMissing: false });
    const bad = [ok[0], '[TextFit] app font: 5 of 6 strings fit their box - MISMATCH: "Home" box 40x20, text 50x20 in 1 line(s)', ok[2]];
    expect(parseTextFit(bad)?.mismatches).toHaveLength(1);
    expect(parseTextFit([ok[0]])).toBeNull();
    expect(parseTextFit([ok[0].replace('2,', '2, bundled font NOT loaded,'), ok[1], ok[2]])?.bundledFontMissing).toBe(true);
  });

  it('reports a crash dialog, a red screen and another app on top', () => {
    expect(crashIssues([node({ text: 'EM-Chess keeps stopping' })])).toHaveLength(1);
    expect(crashIssues([node({ text: 'Unable to load script' })])).toHaveLength(1);
    expect(crashIssues([node({ text: 'System UI', pkg: 'com.android.systemui' })])).toEqual(['another app is on top: com.android.systemui']);
    expect(crashIssues([node({ text: 'Play' })])).toEqual([]);
  });
});

/** A board photograph: 8 x 8 cells of `cell` px in two tones, the cell `selected` ("e2") painted the selected green, seen from `orientation`. */
function boardImage(cell: number, orientation: 'w' | 'b', selected: string | null) {
  const board = { x1: 20, y1: 40, w: cell * 8, h: cell * 8 };
  const image = solid(cell * 8 + 40, cell * 8 + 80, [255, 255, 255]);
  for (const file of 'abcdefgh') {
    for (let rank = 1; rank <= 8; rank++) {
      const square = file + rank;
      const r = squareRect(board, orientation, square);
      const tone = (file.charCodeAt(0) - 97 + rank) % 2 === 0 ? [240, 217, 181] : [181, 136, 99];
      const colour = square === selected ? SELECTED_RGB : tone;
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) image.data.set([...colour, 255], (Math.round(y) * image.width + Math.round(x)) * 4);
    }
  }
  return { board, image };
}

describe('boards and touches', () => {
  it('maps squares to pixels for both orientations', () => {
    const board = { x1: 100, y1: 200, w: 400, h: 400 };
    expect(squareRect(board, 'w', 'a1')).toMatchObject({ x: 100, y: 550, cx: 125, cy: 575 });
    expect(squareRect(board, 'w', 'h8')).toMatchObject({ x: 450, y: 200 });
    expect(squareRect(board, 'b', 'a1')).toMatchObject({ x: 450, y: 200 });
    expect(squareRect(board, 'b', 'e2')).toMatchObject({ x: 250, y: 250 });
    expect(orientationFromA1(board, { cx: 125, cy: 575 })).toBe('w');
    expect(orientationFromA1(board, { cx: 475, cy: 225 })).toBe('b');
  });

  it('accepts the right selected square and reports a tap one rank low (the bug of command #26)', () => {
    for (const orientation of ['w', 'b'] as const) {
      const right = boardImage(40, orientation, 'e2');
      expect(selectedSquares(right.image, right.board, orientation)).toEqual(['e2']);
      expect(judgeSelection(right.image, right.board, orientation, 'e2')).toBeNull();
      const low = boardImage(40, orientation, orientation === 'w' ? 'e1' : 'e3'); // what a tap one rank low selected
      expect(judgeSelection(low.image, low.board, orientation, 'e2')).toMatch(/tapped e2, the board shows (e1|e3) selected/);
      const none = boardImage(40, orientation, null);
      expect(judgeSelection(none.image, none.board, orientation, 'e2')).toMatch(/nothing selected/);
    }
  });

  it('finds the board in a PHOTOGRAPH (the screens whose tree lags the screen) and refuses an image without one', () => {
    const { board, image } = boardImage(40, 'w', null);
    expect(boardFromScreenshot(image)).toMatchObject({ x1: board.x1, y1: board.y1, w: board.w, h: board.h });
    expect(boardFromScreenshot(solid(200, 200, [255, 255, 255]))).toBeNull();
    // a tan button of the same family as the light squares does not move the board
    const withButton = boardImage(40, 'w', null).image;
    for (let y = 365; y < 395; y++) for (let x = 20; x < 200; x++) withButton.data.set([240, 217, 181, 255], (y * withButton.width + x) * 4);
    expect(boardFromScreenshot(withButton)).toMatchObject({ y1: 40, h: 320 });
    const markers = startPositionMarkers() as Record<string, string>;
    expect(Object.keys(markers)).toHaveLength(32);
    expect([markers.e1, markers.d8, markers.a2, markers.h7]).toEqual(['wk', 'bq', 'wp', 'bp']);
  });

  it('reads a corner colour inside the image only', () => {
    const image = solid(10, 10, [1, 2, 3]);
    expect(cornerColour(image, { x: 0, y: 0 })).toEqual([1, 2, 3]);
    expect(cornerColour(image, { x: 50, y: 50 })).toBeNull();
  });
});

/** A 40 x 40 cell of the square colour with a disc of the piece's fill (the same synthetic cell the matrix tests use). */
function pieceCell(square: number[], fill: number[], radius = 14) {
  const image = solid(40, 40, [...square, 255] as [number, number, number, number]);
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) if ((x - 20) ** 2 + (y - 20) ** 2 <= radius ** 2) image.data.set([...fill, 255], (y * 40 + x) * 4);
  return image;
}

describe('stableCells: a position that changed while the photograph was taken is not judged (command #56)', () => {
  const rect = { x: 10, y: 20, w: 40, h: 40 };
  const a8 = { marker: 'br', rect, where: 'board A br on a8 (from the app\'s position)' };
  const a7 = { marker: 'bp', rect: { ...rect, y: 60 }, where: 'board A bp on a7 (from the app\'s position)' };

  it('keeps a cell that is the same in both reports and drops one a bot changed between them', () => {
    // between the two reports a white pawn took a7: the position no longer says "bp on a7"
    const after = [a8, { ...a7, marker: 'wp', where: 'board A wp on a7 (from the app\'s position)' }];
    expect(stableCells([a8, a7], after)).toEqual([a8]);
  });

  it('drops a cell whose rectangle moved (a status line changed above the board) and keeps the rest', () => {
    expect(stableCells([a8], [{ ...a8, rect: { ...rect, y: 31 } }])).toEqual([]);
    expect(stableCells([a8, a7], [a8, a7])).toEqual([a8, a7]);
    expect(stableCells([], [a8])).toEqual([]);
  });

  it('the stale cell WOULD be reported by the colour judge (it is not loosened): a white pawn where "bp" was expected', () => {
    const whitePawn = pieceCell([240, 217, 181], [0xfa, 0xfa, 0xfa]);
    expect(judgePieceCell(whitePawn, { x: 0, y: 0, w: 40, h: 40 }, 'bp')).toMatch(/bp: drawn rgb\(250,250,250\)/);
  });

  it('e2e.mjs reads the position before and after the photograph on a live-bots screen, and never judges the start position there', () => {
    const src = readFileSync(join(__dirname, '../../../scripts/android/e2e.mjs'), 'utf8');
    expect(src).toContain('stableCells(beaconBefore, cellsFromBeacon(dev))');
    expect(src).toContain("if (cells.length === 0 && !liveBots && ['game-2p', 'bughouse-game-single', 'bughouse-game-passplay']");
  });
});

describe('pieces', () => {
  const light = [240, 217, 181];
  const dark = [181, 136, 99];
  const cell = { x: 0, y: 0, w: 40, h: 40 };
  it('accepts a dark black piece and a white one on both squares', () => {
    for (const square of [light, dark]) {
      expect(judgePieceCell(pieceCell(square, [0x1d, 0x1d, 0x1d]), cell, 'bk')).toBeNull();
      expect(judgePieceCell(pieceCell(square, [0xfa, 0xfa, 0xfa]), cell, 'wk')).toBeNull();
    }
  });

  it('reports a black king drawn white (command #27b) and a missing piece, whatever the square', () => {
    for (const square of [light, dark]) {
      expect(judgePieceCell(pieceCell(square, [0xfa, 0xfa, 0xfa]), cell, 'bk')).toMatch(/bk: drawn rgb\(250,250,250\)/);
      expect(judgePieceCell(pieceCell(square, square), cell, 'bq')).toMatch(/no piece found/);
    }
    expect(judgePieceCell(pieceCell(light, [0, 0, 0]), { x: 0, y: 0, w: 4, h: 4 }, 'bk')).toMatch(/too small/);
  });

  it('reads the markers and the gallery labels the app prints', () => {
    expect(markerFromWords('e8, board A, Black King')).toBe('bk');
    expect(markerFromWords('white knight')).toBe('wn');
    expect(markerFromWords('e4, board B')).toBeNull();
    expect(parseGalleryLabel('Merida on the Ocean board: black king on a dark square')).toEqual({ theme: 'Merida', board: 'Ocean', marker: 'bk', square: 'dark' });
    expect(parseGalleryLabel('Merida: black king on a dark square')).toBeNull();
  });
});

describe('a king\'s team badge (command #30)', () => {
  // a 60 x 60 "screenshot" of one Bughouse cell: a light square, a black king (dark disc, grey ring) and the yellow Team 2 badge in the top-right corner
  const withBadge = () => {
    const size = 60;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x - 29.5, y - 31.5);
        const c = d <= 12 ? [0x1d, 0x1d, 0x1d] : d <= 14 ? [0x66, 0x66, 0x66] : [0xf0, 0xd9, 0xb5];
        data.set([c[0], c[1], c[2], 255], (y * size + x) * 4);
      }
    }
    for (let y = 3; y < 14; y++) for (let x = 46; x < 57; x++) data.set([0xf9, 0xa8, 0x25, 255], (y * size + x) * 4);
    return { width: size, height: size, data };
  };

  it('the badge is not part of the piece: with it a black king judged "light", masked it is clean', () => {
    const shot = withBadge();
    const cell = { x: 0, y: 0, w: 60, h: 60 };
    expect(judgePieceCell(shot, cell, 'bk')).toContain('of the piece is light');
    expect(judgePieceCell(shot, cell, 'bk', null, undefined, true)).toBeNull();
    // the mask does not hide a king that really is wrong: a WHITE disc in the same cell is still reported
    const white = withBadge();
    for (let i = 0; i < white.data.length; i += 4) if (white.data[i] === 0x1d) white.data.set([0xfa, 0xfa, 0xfa], i);
    expect(judgePieceCell(white, cell, 'bk', null, undefined, true)).toContain('bk: drawn rgb');
  });
});

describe('profiles, workflow and the test-only switch', () => {
  it('the two phones are the ones the command names', () => {
    expect(PROFILES.small).toMatchObject({ size: '720x1280', density: 320, fontScale: 1.3 }); // 360 x 640 dp
    expect(PROFILES.large).toMatchObject({ size: null, fontScale: 1.0 });
  });

  it('the log-toast switch is loaded only from index.ts inside `if (__DEV__)`, imported by nothing else, and read from one variable', () => {
    const index = code(read('index.ts'));
    // command #46: the gate is (__DEV__ || the one build-time switch), written out in index.ts (e2eBuildSwitch.test.ts pins the switch itself)
    expect(index).toMatch(/if \(__DEV__ \|\| process\.env\.EXPO_PUBLIC_E2E_BUILD === '1'\) \{\s*require\('\.\/src\/dev\/registerE2e'\);\s*\}/);
    expect(read('App.tsx')).not.toContain('registerE2e');
    const registration = code(read('src/dev/registerE2e.ts'));
    expect(registration).toContain("process.env.EXPO_PUBLIC_E2E === '1'");
    expect(registration).toContain('LogBox.ignoreAllLogs()');
  });

  it('the workflow uses no secret, keeps the test switches out of `env:` and runs on the paired branch and master', () => {
    const workflow = read('.github/workflows/android-e2e.yml');
    expect(workflow).not.toMatch(/\$\{\{\s*secrets\./);
    expect(workflow).toMatch(/name: android-e2e/);
    expect(workflow).toMatch(/paired\/bughouse/);
    for (const name of ['AUTH_RATE_LIMIT_TEST_OVERRIDE', 'FOUR_TEST_SETUP_ENDPOINT', 'FOUR_TEST_SEED']) expect(workflow).not.toContain(name);
  });
});

describe('locateBelow (command #62b: a `below` step after the swipe that took the heading off the screen)', () => {
  const label = (text: string, cy: number) => node({ text, bounds: box(100, cy - 40, 900, cy + 40) });
  const step = { text: 'Knightmate', below: 'Local' };
  // the Play menu with "Local" on screen and its last row, Knightmate, under the fold; a Bots-card Knightmate row above the heading
  const before = [label('Play', 200), label('Knightmate', 500), label('Local', 900), label('Classic', 1000), label('Torpedo', 2200), label('4 Player Variations', 2350)];

  it('run 44871547772 (large-touch): "‹ Menu | Play | Knightmate | 4 Player Variations" - the Local row is found though "Local" has left the window', () => {
    // swiped by 1900 px: the heading is above the window, the Local card's Knightmate row is at the top
    const after = [label('Torpedo', 300), label('Knightmate', 400), label('4 Player Variations', 450), label('Chaturaji', 900)];
    expect(findOne(after, { text: 'Local' })).toBeNull();
    expect(locateBelow(after, step, null)).toBeNull(); // the old rule: no heading, no row (the failure)
    expect(locateBelow(after, step, before)?.bounds.cy).toBe(400);
  });
  it('never takes a row ABOVE where the heading now is (the Bots card has a Knightmate row too)', () => {
    // swiped by 300 px: the Bots-card row is still on screen, the heading is too, the Local row is not yet
    const after = [label('Knightmate', 200), label('Local', 600), label('Classic', 700)];
    expect(locateBelow(after, step, before)).toBeNull();
    // heading gone, but only the Bots-card row is on screen: it stands above the heading's computed place, so it is not the answer
    const bots = [label('Play', -500), label('Knightmate', -200), label('Classic', 300), label('Torpedo', 1500)];
    expect(locateBelow(bots, step, before)).toBeNull();
  });
  it('with the heading on screen it is the plain rule; with nothing in common to measure the shift it is null', () => {
    expect(locateBelow(before, { text: 'Classic', below: 'Local' }, null)?.bounds.cy).toBe(1000);
    expect(locateBelow([label('Settings', 100), label('Knightmate', 300)], step, before)).toBeNull();
  });
});

describe('rowAfterScroll (command #45: the Racing Kings row after the swipe, when the heading "Local" is gone)', () => {
  const label = (text: string, cy: number) => node({ text, bounds: box(100, cy - 40, 900, cy + 40) });
  const step = { text: 'Racing Kings', below: 'Local' };
  // the Play menu before the swipe: the Racing Kings row of the Local card is at y 1969 of 2400, the heading "Local" far above it
  const before = [label('Play', 200), label('Bots', 300), label('Racing Kings', 700), label('Local', 800), label('Classic', 900), label('Crazyhouse', 1860), label('Racing Kings', 1969), label('4 Player Variations', 2150)];
  const found = findNodes(before, { text: 'Racing Kings' }).find((n: { bounds: { cy: number } }) => n.bounds.cy === 1969);

  it('finds the Local row again by its shift when "Local" has left the screen (the failure of run 44381325627)', () => {
    // swiped by 1100 px: Play, Bots, the Bots row and Local are above the window; another Racing Kings row (a later card) has come up from below
    const after = [label('Classic', -200), label('Crazyhouse', 760), label('Racing Kings', 869), label('4 Player Variations', 1050), label('Racing Kings', 1250), label('Online', 1400)];
    expect(findOne(after, { text: 'Local' })).toBeNull(); // the old step cannot work here
    expect(rowAfterScroll(before, after, found, step)?.bounds.cy).toBe(869);
  });

  it('is also right when "Local" is still visible, and null when the row or every anchor is gone', () => {
    const near = [label('Bots', 100), label('Racing Kings', 500), label('Local', 600), label('Classic', 700), label('Crazyhouse', 1660), label('Racing Kings', 1769), label('4 Player Variations', 1950)];
    expect(rowAfterScroll(before, near, found, step)?.bounds.cy).toBe(1769);
    expect(rowAfterScroll(before, [label('Crazyhouse', 760), label('4 Player Variations', 1050)], found, step)).toBeNull(); // no Racing Kings left
    expect(rowAfterScroll(before, [label('Settings', 500), label('Racing Kings', 900)], found, step)).toBeNull(); // nothing in common to measure the shift by
  });
});

describe('tappableNow (command #54: the From Position entry, the last card of the Play menu)', () => {
  const label = (text: string, cy: number) => node({ text, bounds: box(100, cy - 40, 900, cy + 40) });
  // literals on purpose: a 2400 px window; at the end of the list the last card's buttons sit low: "From Position" at y 2200 (92 %, y2 2240), which the 90 % limit of the first fix refused
  const end = findNodes([label('Board Editor', 1900), label('From Position', 2200)], { text: 'From Position' })[0];

  it('refuses the entry below 70 % while the list can still move, and takes it once it stood still', () => {
    expect(tappableNow(end, 2400, false)).toBe(false); // the old rule: the runs on 654c650 and eca841e never tapped it
    expect(tappableNow(end, 2400, true)).toBe(true);
  });

  it('still takes a control in the upper 70 % at once, and never one under the navigation bar or an absent one', () => {
    expect(tappableNow(findNodes([label('Load', 1500)], { text: 'Load' })[0], 2400, false)).toBe(true);
    expect(tappableNow(findNodes([label('Import PGN', 2300)], { text: 'Import PGN' })[0], 2400, true)).toBe(false); // y2 2340 > 2328
    expect(tappableNow(undefined, 2400, true)).toBe(false);
  });

  it('stoodStill: the entry that did not move after a swipe is at the end of the list', () => {
    const at = (cy: number) => findNodes([label('From Position', cy)], { text: 'From Position' })[0];
    expect(stoodStill(at(2200), at(2201))).toBe(true);
    expect(stoodStill(at(2200), at(1850))).toBe(false); // it moved by a swipe
    expect(stoodStill(null, at(2200))).toBe(false); // it was not on the screen before
    expect(stoodStill(at(2200), null)).toBe(false);
  });
});

describe('scrollUntilVisible (command #54b: the FEN field and Play from here sit below the first screenful of the Board Editor)', () => {
  // A fake phone, 1080 x 2400, whose page is taller than the window: `targetY` is where the control stands in the PAGE, a swipe moves the page by 840 px (0.35 of the window) up to `maxScroll`,
  // and a node whose bounds are not inside the window is not in the dump (like uiautomator). Literals on purpose.
  const fakePhone = (targetY: number, maxScroll: number, present = true) => {
    const state = { scroll: 0, swipes: 0, dumps: 0, logs: [] as string[] };
    const dev = {
      display: { w: 1080, h: 2400 },
      async dump() {
        state.dumps++;
        const cy = targetY - state.scroll;
        // a row whose text follows the scroll: the screen's fingerprint changes while the list moves and stays while it stands still
        const nodes = [node({ text: 'Board Editor', bounds: box(0, 100, 1080, 200) }), node({ text: `Row at ${state.scroll}`, bounds: box(0, 300, 1080, 400) })];
        if (present && cy >= 0 && cy + 40 <= 2400) nodes.push(node({ id: 'fen-input', cls: 'android.widget.EditText', bounds: box(40, cy - 40, 1040, cy + 40) }));
        return nodes;
      },
      swipe() {
        state.swipes++;
        state.scroll = Math.min(maxScroll, state.scroll + 840);
      },
    };
    const options = { sleep: async () => {}, log: (line: string) => state.logs.push(line) };
    const find = (nodes: ReturnType<typeof node>[]) => findNodes(nodes, { id: 'fen-input' })[0];
    return { dev, state, options, find };
  };

  it('a target below the fold: not on the screen, then seen low, then tappable after 2 swipes; every step logs its bounds', async () => {
    const { dev, state, options, find } = fakePhone(3000, 10_000);
    const hit = await scrollUntilVisible(dev, 'the FEN field', find, options);
    expect(state.swipes).toBe(2); // 3000 -> 2160 (seen, but below 70 % = 1680) -> 1320 (tappable)
    expect(hit.bounds.cy).toBe(1320);
    expect(state.logs).toEqual([
      expect.stringContaining('the FEN field: not on the screen'),
      expect.stringContaining('y 2120-2200 (centre 2160) of 2400'),
      expect.stringContaining('y 1280-1360 (centre 1320) of 2400'),
      expect.stringContaining('the FEN field: reached after 2 swipes'),
    ]);
  });

  it('a target that is already in the upper 70 % is taken without a swipe', async () => {
    const { dev, state, options, find } = fakePhone(1500, 10_000);
    const hit = await scrollUntilVisible(dev, 'the FEN field', find, options);
    expect([state.swipes, hit.bounds.cy]).toEqual([0, 1500]);
  });

  it('the content ends with the target low (it stood still after a swipe): taken there, above the navigation bar', async () => {
    const { dev, state, options, find } = fakePhone(3000, 800); // the page can only move by 800: the target ends at 2200 (92 %)
    const hit = await scrollUntilVisible(dev, 'Play from here', find, options);
    expect(hit.bounds.cy).toBe(2200);
    expect(state.swipes).toBe(2); // the first swipe moves it 3000 -> 2200, the second leaves it at 2200: the end
  });

  it('a target that never appears: a clear error after the bounded swipes, naming the control and the words on screen', async () => {
    const { dev, state, options, find } = fakePhone(3000, 10_000, false);
    await expect(scrollUntilVisible(dev, 'the FEN field (fen-input)', find, { ...options, maxSwipes: 3 })).rejects.toThrow(
      /"the FEN field \(fen-input\)" did not become tappable within 3 swipes \(never on the screen\); on screen: Board Editor/
    );
    expect(state.swipes).toBe(3);
  });

  it('a long list (the Play menu at 360 dp): the target is reached after 12 swipes, past the old limit of 8, and the count is logged', async () => {
    const { dev, state, options, find } = fakePhone(11_000, 100_000); // 11000 - 12 x 840 = 920: tappable on the 13th dump
    const hit = await scrollUntilVisible(dev, 'From Position', find, options);
    expect([state.swipes, hit.bounds.cy]).toEqual([12, 920]);
    expect(state.logs[state.logs.length - 1]).toContain('From Position: reached after 12 swipes');
  });

  it('the list ends without the target: it stops at once with a clear "list stood still" error, long before the safety cap of 20', async () => {
    const { dev, state, options, find } = fakePhone(99_000, 1680, false); // the page moves twice, then stands still
    await expect(scrollUntilVisible(dev, 'From Position', find, options)).rejects.toThrow(
      /"From Position" is not in the list: the list stood still after 3 swipes \(never on the screen\); on screen: Board Editor/
    );
    expect(state.swipes).toBe(3);
  });

  it('a target stuck under the navigation bar is an error, not an endless scroll', async () => {
    const { dev, state, options, find } = fakePhone(2350, 0);
    await expect(scrollUntilVisible(dev, 'Load', find, { ...options, maxSwipes: 4 })).rejects.toThrow(/did not become tappable within 4 swipes \(last seen at y 2310-2390 of 2400\)/);
    expect(state.swipes).toBe(4);
  });
});
