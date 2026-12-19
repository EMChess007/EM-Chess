import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * CI ECONOMY (command #71, CHECKLIST.md K14). The GitHub account was suspended for three weeks over the volume of Actions runs (eight Android emulators on every push,
 * nightly runs that failed every night, reruns). These pins keep the cheap shape: no schedule except the weekly `security-audit`, every push / pull-request workflow
 * cancels its previous run, a branch is tested by its pull request (not by its pushes too), and the eight emulators run only on a PR that carries the `e2e` label -
 * while the REQUIRED `android-e2e` check can never pass without them (a skipped required job counts as passing on GitHub). Literals on purpose.
 */
const root = join(__dirname, '../../..');
const dir = join(root, '.github', 'workflows');
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
type Workflow = {
  on: Record<string, unknown>;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  env?: Record<string, string>;
  jobs: Record<
    string,
    {
      if?: string;
      needs?: string[] | string;
      'timeout-minutes'?: number | string;
      strategy?: { matrix?: { job?: string[] } };
      steps?: { name?: string; run?: string; env?: Record<string, string> }[];
    }
  >;
};
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
const workflows = Object.fromEntries(files.map((f) => [f, parse(read(f)) as Workflow]));

describe('CI economy (K14)', () => {
  it('knows every workflow (a new one must be added here on purpose)', () => {
    expect(files.sort()).toEqual(['android-e2e.yml', 'android-matrix-nightly.yml', 'ci.yml', 'security-audit.yml']);
  });

  it('has NO schedule except the weekly security-audit', () => {
    for (const [name, wf] of Object.entries(workflows)) {
      if (name === 'security-audit.yml') continue;
      expect(wf.on.schedule, name).toBeUndefined();
      expect(read(name).split('\n').filter((l) => !l.trim().startsWith('#')).join('\n'), name).not.toMatch(/\bcron:/);
    }
    const crons = workflows['security-audit.yml'].on.schedule as { cron: string }[];
    expect(crons).toHaveLength(1);
    expect(crons[0].cron.split(' ')[4]).toMatch(/^[0-6]$/); // weekly
  });

  it('the long suites run only by hand: the full Android device matrix has workflow_dispatch and nothing else', () => {
    expect(Object.keys(workflows['android-matrix-nightly.yml'].on)).toEqual(['workflow_dispatch']);
  });

  it('every workflow that runs on push / pull_request cancels its previous run of the same ref', () => {
    for (const [name, wf] of Object.entries(workflows)) {
      if (!('push' in wf.on) && !('pull_request' in wf.on)) continue;
      expect(wf.concurrency?.['cancel-in-progress'], name).toBe(true);
      expect(wf.concurrency?.group, name).toContain('${{ github.ref }}');
    }
  });

  it('a branch is tested by its pull request: push runs only on master (no push: ["**"] doubling every PR commit)', () => {
    for (const name of ['ci.yml', 'security-audit.yml']) {
      expect((workflows[name].on.push as { branches: string[] }).branches, name).toEqual(['master']);
      expect((workflows[name].on.pull_request as { branches: string[] }).branches, name).toEqual(['master']);
    }
  });

  it('test and device-matrix stay on every pull-request push (they are short)', () => {
    expect(Object.keys(workflows['ci.yml'].jobs)).toEqual(['test', 'device-matrix']);
    expect(workflows['ci.yml'].on.pull_request).toEqual({ branches: ['master'] });
  });
});

describe('android-e2e: once per PR, behind the e2e label, and never green without the emulators (K14)', () => {
  const wf = workflows['android-e2e.yml'];
  const text = read('android-e2e.yml');
  const gate =
    "github.event_name == 'workflow_dispatch' || (github.event_name == 'pull_request' && contains(github.event.pull_request.labels.*.name, 'e2e') && (github.event.action != 'labeled' || github.event.label.name == 'e2e'))";

  it('runs on pull-request events (labeled included) and by hand - never on a push, not even to master', () => {
    expect(wf.on.push).toBeUndefined();
    expect(wf.on.pull_request).toEqual({ branches: ['master', 'paired/bughouse'], types: ['opened', 'synchronize', 'reopened', 'labeled', 'ready_for_review'] });
    expect(wf.on.workflow_dispatch).toBeDefined();
  });

  it('the emulators need the label: the first job is gated, and the APK and the slices need its output', () => {
    expect(wf.jobs.changes.if).toBe(gate);
    expect(wf.env?.E2E_WANTED).toBe('${{ ' + gate + ' }}');
    expect(wf.jobs.apk.if).toBe("needs.changes.outputs.code == 'true'");
    expect(wf.jobs.emulator.if).toBe("needs.changes.outputs.code == 'true'");
  });

  it('the required aggregate job always runs (never skipped) and its verdict reads the label first', () => {
    const job = wf.jobs['android-e2e'];
    expect(job.if).toBe('always()');
    const verdict = job.steps?.find((s) => s.name === 'The verdict');
    expect(verdict?.env?.WANTED).toBe('${{ env.E2E_WANTED }}');
    const lines = (verdict?.run ?? '').split('\n');
    const first = lines.findIndex((l) => l.startsWith('if '));
    expect(lines[first]).toContain('if [ "$WANTED" != "true" ]');
    expect(lines[first]).toContain('add the e2e label when the PR is ready');
    expect(lines[first]).toContain('exit 1');
  });

  it('a slice gets 40 minutes, the `online` slice alone 55 (command #71e: its scenarios measured ~43 minutes); no other job grows', () => {
    expect(wf.jobs.emulator['timeout-minutes']).toBe("${{ matrix.job == 'online' && 55 || 40 }}");
    expect(wf.jobs.emulator.strategy?.matrix?.job).toContain('online');
    const others = Object.entries(wf.jobs).filter(([name]) => name !== 'emulator').map(([name, job]) => [name, job['timeout-minutes'] ?? null]);
    expect(Object.fromEntries(others)).toEqual({ changes: 5, apk: 30, 'android-e2e': 10 });
  });

  it('a run started by ANOTHER label never cancels a real run (its own concurrency group)', () => {
    expect(wf.concurrency?.group).toBe("android-e2e-${{ github.ref }}${{ github.event.action == 'labeled' && github.event.label.name != 'e2e' && format('-other-label-{0}', github.run_id) || '' }}");
    expect(text).not.toMatch(/\$\{\{\s*secrets\./);
  });
});
