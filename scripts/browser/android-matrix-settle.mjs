/**
 * WHEN the Android device matrix measures (command #87b). Both functions run INSIDE the page (serialised with `.toString()`, like android-matrix-checks.mjs), so they use nothing from outside.
 *
 * The race of PR #73 (bughouse-full-pockets-single, 320x568|x2|dejavu|z1.3|dark|three-button). The wait compared only the BOTTOM edges of the first 400 elements, and the checks ran in a second
 * round trip after it. A chip that is too wide for its row for a moment moves sideways, so the wait could not see it; and a clock that changed its text ("14d 0h" -> "13d 23h", one second after
 * the game opened) between the wait and the checks was measured before the row had been measured again. Now the wait looks at all four edges of every element, and the checks run in the same
 * task as the last look: nothing can change between "the layout stands still" and the measurement.
 */

/**
 * Resolves true once the layout has stood still: the same four edges of every element (vector shapes apart: they move with the box that holds them) in two looks `sampleMs` apart, after two
 * animation frames and `firstMs`. Resolves false when it still moved after `capMs`; the caller judges the screen all the same and says so.
 */
export function layoutSettled({ firstMs, sampleMs, capMs }) {
  return new Promise((resolve) => {
    const signature = () => {
      const edges = [];
      for (const el of document.querySelectorAll('body *')) {
        if (el instanceof SVGElement && el.ownerSVGElement) continue;
        const r = el.getBoundingClientRect();
        edges.push(Math.round(r.left * 2), Math.round(r.top * 2), Math.round(r.right * 2), Math.round(r.bottom * 2));
      }
      return edges.join(',');
    };
    const started = performance.now();
    let last = null;
    const look = () => {
      const now = signature();
      if (now === last) return resolve(true);
      if (performance.now() - started > capMs) return resolve(false);
      last = now;
      setTimeout(look, sampleMs);
    };
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(look, firstMs)));
  });
}

/**
 * The strip at the INSTANT a clock's text grows, before any layout handler has run: on the phone and in the browser the pocket row is measured again only after that frame, so what is drawn until
 * then is what the layout engine makes of the old chip widths. Every clock is given one more digit, the pocket rules are applied, and the text is put back, all in one task (no frame is drawn, no
 * observer runs, React's text node is as it was). A chip may give up width; it may never leave its row or cover the clock. `check` is `pageChecks`.
 */
export function clockGrowthIssues(check, opts) {
  const texts = [];
  for (const clock of document.querySelectorAll('[data-testid^="clock-"]')) {
    const walker = document.createTreeWalker(clock, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode();
    if (node && /\d/.test(node.nodeValue)) texts.push({ node, value: node.nodeValue });
  }
  if (texts.length === 0) return [];
  try {
    for (const { node, value } of texts) node.nodeValue = '0' + value;
    return check(opts)
      .filter((i) => i.kind === 'pocket')
      .map((i) => ({ ...i, detail: 'when a clock gets one digit wider: ' + i.detail }));
  } finally {
    for (const { node, value } of texts) node.nodeValue = value;
  }
}

export const LAYOUT_SETTLED_SOURCE = layoutSettled.toString();
export const CLOCK_GROWTH_SOURCE = clockGrowthIssues.toString();

/** Two frames and 120 ms, then looks 80 ms apart, at most 2 s (the numbers the matrix always used). */
export const SETTLE = { firstMs: 120, sampleMs: 80, capMs: 2000 };

/** The expression the runner evaluates: wait until the layout stands still, then judge in the SAME task. Gives { settled, issues }. */
export function settledChecksSource(checksSource, opts, settle = SETTLE) {
  const args = JSON.stringify(opts);
  const growth = opts.pockets ? `issues.push(...(${CLOCK_GROWTH_SOURCE})(check, ${args}));` : '';
  return `(async () => { const settled = await (${LAYOUT_SETTLED_SOURCE})(${JSON.stringify(settle)}); const check = ${checksSource}; const issues = check(${args}); ${growth} return { settled, issues }; })()`;
}
