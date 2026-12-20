import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOWED, NOTICES_BEGIN, NOTICES_END, lockProblems, noticeEntries, noticesTable, spdxAllowed } from '../../../scripts/check-licenses.mjs';
import { THIRD_PARTY_ASSETS } from '../../data/thirdPartyAssets';

/**
 * THE LICENSE GUARD (command #71, CHECKLIST.md K13): the SPDX parser of scripts/check-licenses.mjs, the app's allow-list (permissive + GPL-3.0-compatible: the app is
 * GPL-3.0-or-later because it bundles Stockfish), the real lock, and that THIRD_PARTY_NOTICES.md, src/data/npmLicenses.json (the in-app screen) and
 * src/data/thirdPartyAssets.ts say the same thing. Literals on purpose.
 */
const root = join(__dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const lock = JSON.parse(read('package-lock.json'));

describe('the SPDX parser', () => {
  it('passes allowed licences, OR with one allowed side, WITH exceptions', () => {
    for (const ok of ['MIT', '(MIT OR CC0-1.0)', '(BSD-3-Clause OR GPL-2.0)', 'Apache-2.0 WITH LLVM-exception', 'GPL-3.0-or-later', 'MPL-2.0', '(MIT AND ISC)']) expect(spdxAllowed(ok), ok).toBe(true);
  });
  it('refuses what is not GPL-3.0-compatible, and AND with one refused side', () => {
    for (const bad of ['AGPL-3.0', 'SSPL-1.0', 'CC-BY-NC-SA-4.0', 'FSL-1.1-MIT', 'UNLICENSED', 'GPL-2.0-only', 'GPL', '(MIT AND SSPL-1.0)', 'BUSL-1.1']) expect(spdxAllowed(bad), bad).toBe(false);
  });
  it('a broken expression is an error, never a pass', () => {
    expect(() => spdxAllowed('(MIT OR')).toThrow();
    expect(() => spdxAllowed('MIT OR')).toThrow();
    expect(() => spdxAllowed('MIT ISC')).toThrow();
  });
  it('the allow-list is the one of command #71 (permissive + GPL-3.0-compatible)', () => {
    expect(ALLOWED).toEqual([
      'MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'CC0-1.0', 'Unlicense', 'Python-2.0', 'BlueOak-1.0.0',
      'GPL-3.0', 'GPL-3.0-only', 'GPL-3.0-or-later', 'GPL-2.0-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later', 'LGPL-2.1-or-later', 'MPL-2.0', 'CC-BY-4.0', 'Zlib',
    ]);
  });
});

describe('the lock', () => {
  it('every package has an allowed licence (or is a reviewed, not-shipped build tool)', () => {
    expect(lockProblems(lock)).toEqual([]);
  });
  it('a new package outside the list, or with no licence, is reported; a FSL package that is not @sentry/cli is reported', () => {
    const fake = {
      packages: {
        '': { name: 'x' },
        'node_modules/evil': { version: '1.0.0', license: 'SSPL-1.0' },
        'node_modules/bare': { version: '1.0.0' },
        'node_modules/other-fsl': { version: '1.0.0', license: 'FSL-1.1-MIT' },
        'node_modules/@sentry/cli-linux-x64': { version: '3.8.0', license: 'FSL-1.1-MIT' },
      },
    };
    const problems = lockProblems(fake);
    expect(problems).toHaveLength(3);
    expect(problems.join('\n')).not.toContain('@sentry/cli');
  });
  it('package.json says GPL-3.0-or-later; LICENSE names the owner; COPYING is the GPL v3 text', () => {
    expect(JSON.parse(read('package.json')).license).toBe('GPL-3.0-or-later');
    expect(read('LICENSE')).toContain('Copyright (c) 2026 Emmanouil Kyriakis');
    expect(read('LICENSE')).toContain('SPDX-License-Identifier: GPL-3.0-or-later');
    expect(read('LICENSE')).not.toContain('650 Industries');
    expect(read('COPYING')).toContain('GNU GENERAL PUBLIC LICENSE\n                       Version 3, 29 June 2007');
  });
  it('the test job of ci.yml runs the guard', () => {
    expect(read('.github/workflows/ci.yml')).toContain('run: npm run check:licenses');
    expect(JSON.parse(read('package.json')).scripts['check:licenses']).toBe('node scripts/check-licenses.mjs');
  });
});

describe('THIRD_PARTY_NOTICES.md, the in-app list and the lock agree (else: npm run notices)', () => {
  const notices = read('THIRD_PARTY_NOTICES.md');
  it('the npm table is exactly the lock', () => {
    const a = notices.indexOf(NOTICES_BEGIN);
    const b = notices.indexOf(NOTICES_END);
    expect(a).toBeGreaterThan(0);
    expect(notices.slice(a + NOTICES_BEGIN.length, b).trim()).toBe(noticesTable(lock));
  });
  it('src/data/npmLicenses.json is exactly the production packages of the lock', () => {
    const shipped = noticeEntries(lock)
      .filter((p: { use: string }) => p.use === 'production')
      .map(({ name, version, license, note }: { name: string; version: string; license: string; note: string }) => (note ? { name, version, license, note } : { name, version, license }));
    expect(JSON.parse(read('src/data/npmLicenses.json'))).toEqual(shipped);
  });
  it('every engine / art / font / data item of the app is in the notices file, by name of its source and licence', () => {
    expect(THIRD_PARTY_ASSETS.length).toBe(11);
    for (const a of THIRD_PARTY_ASSETS) {
      if (a.source.startsWith('http')) expect(notices, a.name).toContain(a.source.split(' ')[0]);
      expect(notices, a.name).toContain(a.license.replace(/ \(.*\)$/, '').replace(" (the app's own)", ''));
    }
    expect(notices).toContain('UNPROVEN');
  });
});
