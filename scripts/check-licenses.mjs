/**
 * THE LICENSE GUARD (command #71, CHECKLIST.md K13). Reads package-lock.json (npm writes every installed package's `license` field into it) and fails when a
 * package's licence is outside the allow-list below. No install and no network: the lock is the list of what `npm ci` installs, so this runs in the `test` job
 * (`npm run check:licenses`) and in vitest (src/logic/__tests__/licenseCheck.test.ts) alike. No new dependency: the SPDX expression is parsed here (OR / AND / WITH / brackets).
 *
 * Why: the app bundles Stockfish (GPL-3.0), so the app is GPL-3.0-or-later (LICENSE) and what it ships must be GPL-3.0-compatible; a licence that is not (a
 * "non-commercial" Creative Commons one, the SSPL, a proprietary one, a package with no licence at all) must never arrive unnoticed in a lockfile update.
 * Two hand-made lists, each entry with its reason, read from the package's own files - never assumed:
 *   REVIEWED_WITHOUT_FIELD  a lock entry with no usable `license` field (npm leaves it out when package.json uses the old `licenses` array).
 *   BUILD_TOOLS_NOT_SHIPPED a package outside the allow-list that is a build-time tool only (never in the app bundle) and whose licence allows that use.
 *
 * Usage: `node scripts/check-licenses.mjs` (exit 1 on a problem), `--list` prints every licence with its count,
 * `--notices` (`npm run notices`) rewrites the npm table of THIRD_PARTY_NOTICES.md and src/data/npmLicenses.json (the in-app "Open-source licenses" screen reads it).
 * The backend has its own copy (backend/scripts/check-licenses.mjs) with a permissive-only allow-list (the backend is not GPL).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Permissive licences, plus (the app only) GPL-3.0 itself and licences that GPL-3.0 code may include (one-way compatible). */
export const ALLOWED = [
  'MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'CC0-1.0', 'Unlicense', 'Python-2.0', 'BlueOak-1.0.0',
  // GPL-3.0-compatible (app only)
  'GPL-3.0', 'GPL-3.0-only', 'GPL-3.0-or-later', 'GPL-2.0-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later', 'LGPL-2.1-or-later', 'MPL-2.0', 'CC-BY-4.0', 'Zlib',
];

/** Lock entries without a usable `license` field. Key = the lock path. */
export const REVIEWED_WITHOUT_FIELD = {
  // package.json has only the old `licenses` array; its LICENSE file is the MIT text, "Copyright (c) 2010 passive.ly LLC" (socket.io-client's transport).
  'node_modules/xmlhttprequest-ssl': { license: 'MIT', reason: 'LICENSE file = MIT text (Copyright (c) 2010 passive.ly LLC); package.json uses the old `licenses` array' },
  // package.json says only "GPL"; the package's Copying.txt is the GNU GPL version 3 (29 June 2007). The engine is bundled (src/engine/generated/stockfish11Assets.ts).
  'node_modules/stockfish11': { license: 'GPL-3.0', reason: 'package.json says "GPL"; Copying.txt is the GNU GPL v3 text' },
};

/**
 * Build-time tools outside the allow-list. Key = package name, or a prefix ending in `*`.
 * @sentry/cli is the Functional Source License 1.1 with an MIT future licence (FSL-1.1-MIT): source-available, NOT an open-source licence and not GPL-compatible -
 * acceptable ONLY because it is never shipped: @sentry/react-native runs it at build time to upload source maps, and FSL allows any use that is not a competing product.
 */
export const BUILD_TOOLS_NOT_SHIPPED = {
  '@sentry/cli': { license: 'FSL-1.1-MIT', reason: 'build-time source-map upload tool of @sentry/react-native; not in the app bundle; FSL permits non-competing use' },
  '@sentry/cli-*': { license: 'FSL-1.1-MIT', reason: 'the platform binaries of @sentry/cli (same reason)' },
};

function buildTool(name, license) {
  for (const [key, v] of Object.entries(BUILD_TOOLS_NOT_SHIPPED)) {
    const match = key.endsWith('*') ? name.startsWith(key.slice(0, -1)) : name === key;
    if (match && v.license === license) return v;
  }
  return undefined;
}

/** Evaluates an SPDX expression against the allow-list: `A OR B` passes when either passes, `A AND B` when both do, `X WITH exception` as X. */
export function spdxAllowed(expression, allowed = ALLOWED) {
  const tokens = String(expression).replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').trim().split(/\s+/).filter(Boolean);
  let i = 0;
  const peek = () => tokens[i];
  function primary() {
    const t = tokens[i++];
    if (t === undefined || t === ')' || t === 'AND' || t === 'OR') throw new Error(`incomplete licence expression "${expression}"`);
    if (t === '(') {
      const v = orExpr();
      if (tokens[i++] !== ')') throw new Error(`unbalanced brackets in "${expression}"`);
      return v;
    }
    if (peek() === 'WITH') i += 2; // an exception only ever adds permissions (e.g. LLVM-exception)
    return allowed.includes(t);
  }
  function andExpr() {
    let v = primary();
    while (peek() === 'AND') {
      i++;
      v = primary() && v;
    }
    return v;
  }
  function orExpr() {
    let v = andExpr();
    while (peek() === 'OR') {
      i++;
      v = andExpr() || v;
    }
    return v;
  }
  const v = orExpr();
  if (i !== tokens.length) throw new Error(`unexpected "${tokens[i]}" in licence expression "${expression}"`);
  return v;
}

/** Every installed package of the lock: { path, name, version, license, dev, note }. */
export function lockPackages(lock, reviewed = REVIEWED_WITHOUT_FIELD) {
  const out = [];
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (path === '' || entry.link) continue; // the project itself, and workspace links
    const name = path.replace(/^.*node_modules\//, '');
    const own = typeof entry.license === 'string' ? entry.license : undefined;
    const fixed = reviewed[path];
    const license = fixed ? fixed.license : own;
    const tool = license ? buildTool(name, license) : undefined;
    out.push({ path, name, version: entry.version, license, dev: entry.dev === true, note: fixed ? 'reviewed' : tool ? 'build tool, not shipped' : '' });
  }
  return out;
}

export function lockProblems(lock, allowed = ALLOWED, reviewed = REVIEWED_WITHOUT_FIELD) {
  const problems = [];
  for (const p of lockPackages(lock, reviewed)) {
    if (!p.license) {
      problems.push(`${p.name}@${p.version}: no licence in the lock (read the package's own files and add it to REVIEWED_WITHOUT_FIELD with the reason)`);
      continue;
    }
    if (p.note === 'build tool, not shipped') continue;
    try {
      if (!spdxAllowed(p.license, allowed)) problems.push(`${p.name}@${p.version}: licence "${p.license}" is not on the allow-list`);
    } catch (e) {
      problems.push(`${p.name}@${p.version}: ${e.message}`);
    }
  }
  return problems;
}

/** One entry per name@version, sorted by name (the in-app screen and the notices table). */
export function noticeEntries(lock) {
  const seen = new Set();
  return lockPackages(lock)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.path < b.path ? -1 : 1))
    .filter((p) => {
      const key = `${p.name}@${p.version}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((p) => ({ name: p.name, version: p.version, license: p.license ?? 'NONE', use: p.dev ? 'development' : 'production', note: p.note }));
}

export function noticesTable(lock) {
  const lines = ['| Package | Version | Licence | Used | Source |', '| --- | --- | --- | --- | --- |'];
  for (const p of noticeEntries(lock)) lines.push(`| ${p.name} | ${p.version} | ${p.license}${p.note ? ` (${p.note})` : ''} | ${p.use} | https://www.npmjs.com/package/${p.name} |`);
  return lines.join('\n');
}

export const NOTICES_BEGIN = '<!-- BEGIN GENERATED npm list (npm run notices) -->';
export const NOTICES_END = '<!-- END GENERATED npm list -->';

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  if (process.argv.includes('--notices')) {
    const file = join(root, 'THIRD_PARTY_NOTICES.md');
    const text = readFileSync(file, 'utf8');
    const a = text.indexOf(NOTICES_BEGIN);
    const b = text.indexOf(NOTICES_END);
    if (a < 0 || b < a) throw new Error('THIRD_PARTY_NOTICES.md has no generated-section markers');
    writeFileSync(file, `${text.slice(0, a + NOTICES_BEGIN.length)}\n${noticesTable(lock)}\n${text.slice(b)}`);
    const shipped = noticeEntries(lock).filter((p) => p.use === 'production').map(({ name, version, license, note }) => (note ? { name, version, license, note } : { name, version, license }));
    writeFileSync(join(root, 'src', 'data', 'npmLicenses.json'), `${JSON.stringify(shipped, null, 1)}\n`);
    console.log('THIRD_PARTY_NOTICES.md and src/data/npmLicenses.json written');
  }
  if (process.argv.includes('--list')) {
    const counts = {};
    for (const p of lockPackages(lock)) counts[p.license ?? 'NONE'] = (counts[p.license ?? 'NONE'] ?? 0) + 1;
    for (const [l, n] of Object.entries(counts).sort((x, y) => y[1] - x[1])) console.log(`${String(n).padStart(5)}  ${l}`);
  }
  const problems = lockProblems(lock);
  if (problems.length > 0) {
    console.error(`check-licenses: ${problems.length} package(s) outside the allow-list (CHECKLIST.md K13):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`check-licenses: every one of ${lockPackages(lock).length} packages in package-lock.json has an allowed licence (or is a reviewed build tool)`);
}
