/**
 * The defect list of the Android device matrix (command #87b), as a pure function: no browser, no file. Pinned by src/logic/__tests__/androidMatrixReport.test.ts.
 *
 * Why it names the combinations: PR #73's red run said "22 combos, 1 failed" and "Nd Nh" for a clock. Which of the 22 it was, and the real text ("13d 23h": the digits are replaced so that the
 * same defect at two sizes is ONE line), were only in results.json, inside an artifact that not everybody can download. The log alone must be enough to repeat the failing check.
 */

/** At most this many combinations are written under a defect; the rest are counted ("+3 more in results.json"). */
export const MAX_COMBOS_SHOWN = 6;

/**
 * The distinct defects of a run, the most frequent first: { key, count, sample, combos }. `key` has every number replaced by N, `sample` is the first occurrence word for word, `combos` are the
 * combinations it hit, each with the window it was judged in ("320x568|x2|dejavu|z1.3|dark|three-button (window 320x568)").
 */
export function distinctDefects(results) {
  const byKey = new Map();
  for (const r of results) {
    if (!r.combo) continue;
    const combo = r.viewport ? `${r.combo} (window ${r.viewport})` : r.combo;
    for (const i of r.issues) {
      const sample = `${i.el} | ${i.detail}`;
      const key = `${r.screen} | ${i.kind} | ${sample.replace(/\d+/g, 'N')}`;
      const defect = byKey.get(key) ?? { key, count: 0, sample, combos: [] };
      defect.count++;
      if (!defect.combos.includes(combo)) defect.combos.push(combo);
      byKey.set(key, defect);
    }
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count);
}

/** The lines the run prints for the first `top` defects: the masked key, the text as it was, and the combinations. */
export function defectLines(defects, top) {
  const lines = [];
  for (const d of defects.slice(0, top)) {
    lines.push(`${String(d.count).padStart(5)}x  ${d.key}`);
    lines.push(`        as read: ${d.sample}`);
    for (const combo of d.combos.slice(0, MAX_COMBOS_SHOWN)) lines.push(`        at: ${combo}`);
    if (d.combos.length > MAX_COMBOS_SHOWN) lines.push(`        +${d.combos.length - MAX_COMBOS_SHOWN} more in results.json`);
  }
  return lines;
}
