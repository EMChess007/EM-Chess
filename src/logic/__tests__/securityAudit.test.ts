import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * THE PERMANENT DEPENDENCY GUARD (command #31, CHECKLIST.md section 19): `npm audit` must report ZERO vulnerabilities, any severity, dev included, and a red `security-audit` check
 * is the only way a new advisory shows up without a commit of ours. These tests pin the SHAPE of the guard, so that it cannot be weakened quietly (a `--omit=dev`, an `--audit-level`,
 * a `continue-on-error`, a dropped schedule) and so that the two settings the fix relies on (the overrides and the Sentry install-script decision) stay in place.
 * They do not call the registry (a test never depends on the network or on today's advisories): the audit itself is the CI job.
 * Literals on purpose: a test that reads these from the file it checks could not fail.
 */
const root = join(__dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const workflow = parse(read('.github/workflows/security-audit.yml')) as {
  on: { push?: { branches: string[] }; pull_request?: { branches: string[] }; schedule?: { cron: string }[]; workflow_dispatch?: unknown };
  jobs: Record<string, { 'continue-on-error'?: unknown; 'runs-on': string; steps: { name?: string; run?: string; uses?: string; 'continue-on-error'?: unknown; if?: unknown }[] }>;
};
const pkg = JSON.parse(read('package.json')) as { overrides?: Record<string, string>; allowScripts?: Record<string, boolean>; dependencies: Record<string, string>; devDependencies: Record<string, string> };
const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { version?: string }> };

describe('the security-audit workflow', () => {
  const job = workflow.jobs['security-audit'];
  const runs = job.steps.filter((s) => s.run).map((s) => s.run as string);

  it('is one job called security-audit (the required status check keeps its name)', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['security-audit']);
    expect(job['runs-on']).toBe('ubuntu-latest');
  });

  it('installs with npm ci and then runs a bare "npm audit": every severity, production and development', () => {
    expect(runs).toEqual(['npm ci', 'npm audit']);
  });

  it('cannot be turned into a warning: no continue-on-error, no condition on a step, no flag that narrows the audit', () => {
    expect(job['continue-on-error']).toBeUndefined();
    for (const step of job.steps) {
      expect(step['continue-on-error']).toBeUndefined();
      expect(step.if).toBeUndefined();
    }
    const text = read('.github/workflows/security-audit.yml')
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    for (const forbidden of ['--omit', '--audit-level', '--production', '--only=prod', '|| true', 'continue-on-error', 'audit fix']) expect(text).not.toContain(forbidden);
  });

  it('runs on pushes to master, on pull requests to master (every PR commit), by hand, and WEEKLY (a new advisory needs no commit)', () => {
    expect(workflow.on.push?.branches).toEqual(['master']); // command #71 (K14): a branch is tested by its pull request

    expect(workflow.on.pull_request?.branches).toEqual(['master']);
    expect(workflow.on.workflow_dispatch).toBeDefined();
    expect(workflow.on.schedule).toHaveLength(1);
    const fields = (workflow.on.schedule?.[0].cron ?? '').split(' ');
    expect(fields).toHaveLength(5);
    expect(fields.slice(2, 4)).toEqual(['*', '*']); // every day-of-month and month ...
    expect(fields[4]).toMatch(/^[0-6]$/); // ... on ONE weekday: weekly
  });
});

describe('Dependabot', () => {
  const config = parse(read('.github/dependabot.yml')) as {
    version: number;
    updates: { 'package-ecosystem': string; directory: string; 'open-pull-requests-limit': number; groups: Record<string, { 'applies-to': string; patterns: string[] }> }[];
  };

  it('groups the security updates of npm and of the actions into one pull request each, and has version updates off', () => {
    expect(config.version).toBe(2);
    expect(config.updates.map((u) => u['package-ecosystem']).sort()).toEqual(['github-actions', 'npm']);
    for (const update of config.updates) {
      expect(update.directory).toBe('/');
      expect(update['open-pull-requests-limit']).toBe(0); // version updates off; security updates have their own limit
      const groups = Object.values(update.groups);
      expect(groups).toHaveLength(1);
      expect(groups[0]['applies-to']).toBe('security-updates');
      expect(groups[0].patterns).toEqual(['*']);
    }
  });
});

describe('what the zero depends on', () => {
  it('pins the transitive packages whose fixed versions the parents do not ask for yet (glob, minimatch, css-what), at a fixed major', () => {
    // command #97d: GHSA-w4g8-mp59-hhc3 (glob 9.2.0 - 15.0.13) and GHSA-ph72-6qx5-m2gq (10.4.0 - 15.0.4); no fixed 14.x exists
    expect(pkg.overrides?.glob).toBe('^15.0.14');
    // command #71b: the floors are the first versions the advisories published during the suspension call fixed (minimatch 7.4.0 - 11.0.7, css-what 2.0.0 - 8.0.0)
    // command #95: GHSA-p9q2-3w37-w9wr (minimatch 11.0.0 - 11.0.24) raised the floor again
    expect(pkg.overrides?.minimatch).toBe('^11.0.25');
    expect(pkg.overrides?.['css-what']).toBe('^8.1.0');
    // the lock really holds them, and no vulnerable copy of any of them remains next to them
    let cssWhat = 0;
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (/(^|\/)node_modules\/glob$/.test(path)) expect(entry.version, path).toMatch(/^15\.(0\.(1[4-9]|[2-9]\d|\d{3,})|[1-9]\d*\.\d+)$/);
      if (/(^|\/)node_modules\/minimatch$/.test(path)) expect(entry.version, path).toMatch(/^11\.(0\.(2[5-9]|[3-9]\d|\d{3,})|[1-9]\d*\.\d+)$/);
      if (/(^|\/)node_modules\/css-what$/.test(path)) {
        cssWhat += 1;
        expect(entry.version, path).toMatch(/^8\.([1-9]\d*)\.\d+/);
      }
    }
    expect(cssWhat).toBe(1);
  });

  it('command #95: the lock holds no ua-parser-js with the GHSA-xmcr-vgrj-vxj8 ReDoS (1.0.1 - 1.0.41; fbjs, under react-native-web, asks for ^1.0.35, so no override is needed)', () => {
    const copies = Object.entries(lock.packages).filter(([path]) => /(^|\/)node_modules\/ua-parser-js$/.test(path));
    expect(copies).toHaveLength(1);
    expect(copies[0][1].version).toMatch(/^1\.(0\.(4[2-9]|[5-9]\d|\d{3,})|[1-9]\d*\.\d+)$/);
  });

  it('command #86: css-select (for domutils) and plist are pinned at a fixed major, jsdom is one that asks for the fixed parse5, and the lock holds no vulnerable copy', () => {
    // the advisories: domutils <= 4.0.2 (css-select <= 6.0.0 asks for it), plist < 5.0.1, parse5 7.0.0 - 8.1.0 (jsdom 20.0.0 - 27.0.0 asks for it)
    // css-select is the pin, not domutils: css-select 5 calls functions that domutils 4 no longer exports (isTag), so only the pair 7 + 4 works
    expect(pkg.overrides?.['css-select']).toBe('^7.0.0');
    expect(pkg.overrides?.domutils).toBeUndefined();
    expect(pkg.overrides?.plist).toBe('^5.2.2');
    expect(pkg.devDependencies.jsdom).toBe('^27.4.0');
    const versions = (name: string) => Object.entries(lock.packages).filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`)).map(([, entry]) => entry.version);
    expect(versions('domutils')).toHaveLength(1);
    expect(versions('domutils')[0]).toMatch(/^4\.[1-9]\d*\.\d+$/);
    expect(versions('plist')).toHaveLength(1);
    expect(versions('plist')[0]).toMatch(/^5\.([2-9]|[1-9]\d+)\.\d+$/);
    expect(versions('parse5')).toHaveLength(1);
    expect(versions('parse5')[0]).toMatch(/^8\.(1\.[1-9]\d*|([2-9]|[1-9]\d+)\.\d+)$/);
  });

  it('simple-plist 1.3 (xcode <- @expo/config-plugins, CommonJS) still reads and writes a property list with the overridden plist 5 (an ESM-only major)', () => {
    // resolved the way Expo's prebuild does it: from the installed CommonJS package, with a plain require
    const simplePlist = createRequire(join(root, 'node_modules/xcode/lib/pbxProject.js'))('simple-plist') as { parse(text: string): unknown; stringify(value: unknown): string };
    const info = { CFBundleName: 'EM & Chess <1>', UILaunchCount: 3, Ratio: 0.5, Flag: true, Off: false, List: ['a', 'b'], Nested: { Key: 'value' } };
    const text = simplePlist.stringify(info);
    expect(text).toContain('<key>CFBundleName</key>');
    expect(text).toContain('<string>EM &amp; Chess &lt;1&gt;</string>');
    expect(text).toContain('<integer>3</integer>');
    expect(simplePlist.parse(text)).toEqual(info);
  });

  it('the overridden css-select 7 (react-native-svg 15 asks for 5, in its "react-native-svg/css" entry) selects with css-what 8 and domutils 4, and the app never imports that entry', async () => {
    const { selectAll, is } = await import('css-select');
    const { Document, Element } = await import('domhandler');
    const a = new Element('rect', { class: 'a' });
    const b = new Element('rect', {});
    const svg = new Element('svg', {}, [a, b]);
    const doc = new Document([svg]);
    svg.parent = doc;
    a.parent = svg;
    b.parent = svg;
    a.next = b;
    b.prev = a;
    expect(selectAll('svg > rect.a', doc)).toEqual([a]);
    expect(selectAll('[class=a], svg rect + rect', doc)).toEqual([a, b]);
    expect(is(b, 'rect:not(.a)')).toBe(true);
    // the way react-native-svg/css calls it: the DEFAULT export, loaded with require, over its own { tag, props, children, parent } nodes through its own adapter
    type Node = { tag: string; props: Record<string, string>; children: Node[]; parent: Node | null };
    const node = (tag: string, props: Record<string, string>, children: Node[] = []): Node => {
      const made: Node = { tag, props, children, parent: null };
      for (const child of children) child.parent = made;
      return made;
    };
    const adapter = {
      isTag: (n: Node) => typeof n === 'object',
      getParent: (n: Node) => n.parent,
      getChildren: (n: Node) => n.children,
      getSiblings: (n: Node) => n.parent?.children ?? [],
      getName: (n: Node) => n.tag,
      getText: () => '',
      getAttributeValue: (n: Node, name: string) => n.props[name],
      hasAttrib: (n: Node, name: string) => name in n.props,
      removeSubsets: (nodes: Node[]) => nodes,
    };
    const cssSelect = (createRequire(join(root, 'node_modules/react-native-svg/package.json'))('css-select') as { default(query: string, nodes: Node[], options: unknown): Node[] }).default;
    const style = node('style', {});
    const filled = node('rect', { fill: 'red' });
    const svgAst = [node('svg', {}, [style, node('g', {}, [filled])])];
    expect(cssSelect('style', svgAst, { xmlMode: true, adapter }).map((n) => n === style)).toEqual([true]);
    expect(cssSelect('*[color], *[fill], *[stroke]', svgAst, { xmlMode: true, adapter }).map((n) => n === filled)).toEqual([true]);
    // the css entry (the only code that loads css-select) is not part of the app: no source file imports it
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(join(root, dir), { withFileTypes: true })) {
        const rel = `${dir}/${name.name}`;
        if (name.isDirectory()) walk(rel);
        else if (/\.(ts|tsx|js|mjs)$/.test(name.name)) sources.push(rel);
      }
    };
    walk('src');
    sources.push('App.tsx');
    const importers = sources.filter((file) => /react-native-svg\/css|\bSvgCss|\bSvgCssUri|\bWithLocalSvg|\bLocalSvg\b/.test(read(file)) && !file.endsWith('securityAudit.test.ts'));
    expect(importers).toEqual([]);
  });

  it('has ONE @sentry/cli in the lock, and its install script is denied on purpose (the binary comes from the platform package)', () => {
    expect(pkg.overrides?.['@sentry/cli']).toBe('3.8.0');
    const copies = Object.entries(lock.packages).filter(([path]) => /(^|\/)node_modules\/@sentry\/cli$/.test(path));
    expect(copies.map(([path]) => path)).toEqual(['node_modules/@sentry/cli']);
    expect(copies[0][1].version).toBe('3.8.0');
    expect(pkg.allowScripts).toEqual({ '@sentry/cli': false });
    // the denial is only safe while @sentry/cli ships its binary as optional platform packages (3.x does); a downgrade to 2.x would need the postinstall
    const cli = JSON.parse(read('node_modules/@sentry/cli/package.json')) as { optionalDependencies?: Record<string, string> };
    expect(Object.keys(cli.optionalDependencies ?? {})).toContain('@sentry/cli-win32-x64');
    expect(Object.keys(cli.optionalDependencies ?? {})).toContain('@sentry/cli-linux-x64');
    expect(Object.keys(cli.optionalDependencies ?? {})).toContain('@sentry/cli-darwin');
  });

  it('no manifest or script of the repo runs "audit fix --force" (it would upgrade across majors behind our back)', () => {
    const files = ['package.json', 'scripts/cloud-setup.sh', ...readdirSync(join(root, '.github/workflows')).map((f) => `.github/workflows/${f}`)].filter((f) => existsSync(join(root, f)));
    const noComments = (text: string) => text.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n'); // the workflow's own comment says what it forbids
    for (const file of files) expect(noComments(read(file)), file).not.toMatch(/audit\s+fix\s+--force|audit\s+--force/);
  });

  it('CHECKLIST.md carries the rule: no report says "done" unless security-audit is green', () => {
    const checklist = read('CHECKLIST.md');
    expect(checklist).toContain('security-audit');
    expect(checklist).toMatch(/## 19\. Zero known vulnerabilities/);
  });
});
