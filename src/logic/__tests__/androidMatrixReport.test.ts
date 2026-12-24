import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defectLines, distinctDefects } from '../../../scripts/browser/android-matrix-report.mjs';
import { SETTLE, settledChecksSource } from '../../../scripts/browser/android-matrix-settle.mjs';

/**
 * THE MATRIX'S LOG IS ENOUGH TO REPEAT A FAILURE (command #87b). PR #73 failed one of 22 combinations and the log said neither which one nor what the clock really read ("Nd Nh"). The three
 * defects below are that run's; the numbers and texts are literals.
 */
const COMBO = '320x568|x2|dejavu|z1.3|dark|three-button';
const overlap = (text: string) => ({ kind: 'overlap', el: 'div "16"', detail: `text overlaps the text of div#clock-A-white[Board A white clock] "${text}"` });
const row = (combo: string, issues: unknown[], extra = {}) => ({ screen: 'bughouse-full-pockets-single', combo, viewport: '320x568', issues, ...extra });

describe('distinctDefects', () => {
  it('names the combination, its window and the text as it was read', () => {
    const defects = distinctDefects([row('360x740|x1|app|z1|light|gesture-cutout', []), row(COMBO, [overlap('13d 23h')])]);
    expect(defects).toEqual([
      {
        key: 'bughouse-full-pockets-single | overlap | div "N" | text overlaps the text of div#clock-A-white[Board A white clock] "Nd Nh"',
        count: 1,
        sample: 'div "16" | text overlaps the text of div#clock-A-white[Board A white clock] "13d 23h"',
        combos: ['320x568|x2|dejavu|z1.3|dark|three-button (window 320x568)'],
      },
    ]);
  });

  it('the same defect with other numbers is one line that keeps every combination, the most frequent defect first', () => {
    const defects = distinctDefects([row('a', [{ kind: 'target', el: 'x', detail: '30x30 dp' }]), row('b', [overlap('14d 0h')]), row('c', [overlap('13d 23h'), overlap('14d 0h')])]);
    expect(defects.map((d: { count: number; combos: string[] }) => [d.count, d.combos])).toEqual([
      [3, ['b (window 320x568)', 'c (window 320x568)']],
      [1, ['a (window 320x568)']],
    ]);
  });

  it('a screen that was not reached has no combination and is not a defect line; a page error has no window', () => {
    expect(distinctDefects([{ screen: 'home', scale: 1, theme: 'light', unreachable: 'timeout' }])).toEqual([]);
    expect(distinctDefects([{ screen: '(page)', combo: '1|light', issues: [{ kind: 'pageerror', el: '-', detail: 'boom' }] }])[0].combos).toEqual(['1|light']);
  });
});

describe('defectLines', () => {
  it('writes the masked key, the text as read and where', () => {
    expect(defectLines(distinctDefects([row(COMBO, [overlap('13d 23h')])]), 60)).toEqual([
      '    1x  bughouse-full-pockets-single | overlap | div "N" | text overlaps the text of div#clock-A-white[Board A white clock] "Nd Nh"',
      '        as read: div "16" | text overlaps the text of div#clock-A-white[Board A white clock] "13d 23h"',
      '        at: 320x568|x2|dejavu|z1.3|dark|three-button (window 320x568)',
    ]);
  });

  it('six combinations are written, the rest are counted; only the first `top` defects are written', () => {
    const many = ['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => row(`combo-${n}`, [overlap('13d 23h')]));
    const lines = defectLines(distinctDefects(many), 1);
    expect(lines.filter((l: string) => l.startsWith('        at: '))).toHaveLength(6);
    expect(lines[lines.length - 1]).toBe('        +2 more in results.json');
    expect(defectLines(distinctDefects(many), 0)).toEqual([]);
  });
});

describe('when the matrix measures', () => {
  it('waits 120 ms, looks every 80 ms, gives up after 2 s (literals)', () => {
    expect(SETTLE).toEqual({ firstMs: 120, sampleMs: 80, capMs: 2000 });
  });

  it('the wait and the checks are ONE evaluation, and the runner has no other way to run its checks', () => {
    const source = settledChecksSource('function pageChecks() { return []; }', { pockets: false });
    expect(source.indexOf('await')).toBeGreaterThan(-1);
    expect(source.indexOf('await')).toBeLessThan(source.indexOf('const issues = check('));
    expect(source.match(/await/g)).toHaveLength(1); // nothing may run between the last look and the checks
    const runner = readFileSync(path.join(process.cwd(), 'scripts', 'browser', 'android-matrix.mjs'), 'utf8');
    expect(runner).toContain('return page.evaluate(settledChecksSource(PAGE_CHECKS_SOURCE, checkOptions(screen, insets)));');
  });

  it('a screen with pockets is also judged with every clock one digit wider; another screen is not', () => {
    expect(settledChecksSource('f', { pockets: true })).toContain('when a clock gets one digit wider: ');
    expect(settledChecksSource('f', { pockets: false })).not.toContain('when a clock gets one digit wider: ');
  });
});
