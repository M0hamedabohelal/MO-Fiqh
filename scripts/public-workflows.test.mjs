import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findForbiddenWorkflows } from './check-public-workflows.mjs';

const REPOSITORY = 'M0hamedabohelal/MO-Fiqh';
const deployWorkflow = readFileSync('.github/workflows/deploy.yml', 'utf8');

/** شرط مهمة النشر كما هو مكتوب في الملف، لا نسخة منه داخل الاختبار. */
function readDeployCondition() {
  const match = /\n {4}if: >-\n((?: {6}.*\n)+)/.exec(deployWorkflow);
  if (!match) throw new Error('deploy job condition not found');
  return match[1].replace(/\s+/g, ' ').trim();
}

/** مفسّر صغير لتعبيرات GitHub المستخدمة في الشرط: && و|| و== وأقواس ونصوص ومسارات. */
function evaluate(expression, context) {
  const tokens = expression.match(/&&|\|\||==|[()]|'[^']*'|[A-Za-z_][\w.]*/g);
  if (tokens.join('') !== expression.replace(/\s+/g, '')) throw new Error('unsupported syntax in the deploy condition');
  let position = 0;
  const take = (expected) => {
    if (tokens[position] !== expected) return false;
    position += 1;
    return true;
  };
  const primary = () => {
    if (take('(')) {
      const value = or();
      if (!take(')')) throw new Error('unbalanced parentheses');
      return value;
    }
    const token = tokens[position];
    position += 1;
    if (token.startsWith("'")) return token.slice(1, -1);
    return token.split('.').reduce((value, key) => value?.[key], context) ?? null;
  };
  const equality = () => {
    const left = primary();
    if (!take('==')) return left;
    const right = primary();
    // مقارنة النصوص في GitHub لا تفرّق بين حالة الأحرف.
    return typeof left === 'string' && typeof right === 'string' ? left.toLowerCase() === right.toLowerCase() : left === right;
  };
  const and = () => {
    let value = equality();
    while (take('&&')) { const right = equality(); value = value && right; }
    return value;
  };
  const or = () => {
    let value = and();
    while (take('||')) { const right = and(); value = value || right; }
    return value;
  };
  const result = or();
  if (position !== tokens.length) throw new Error('trailing tokens in the deploy condition');
  return Boolean(result);
}

const workflowRun = (overrides = {}) => ({
  github: {
    repository: REPOSITORY,
    event_name: 'workflow_run',
    ref: 'refs/heads/main',
    event: {
      workflow_run: {
        conclusion: 'success',
        event: 'push',
        head_branch: 'main',
        head_repository: { full_name: REPOSITORY },
        ...overrides,
      },
    },
  },
});
const manualRun = (ref, repository = REPOSITORY) => ({ github: { repository, event_name: 'workflow_dispatch', ref, event: {} } });

describe('deploy workflow condition (I9)', () => {
  const condition = readDeployCondition();

  it.each([
    ['push to main after a successful CI run', workflowRun(), true],
    ['manual run from main', manualRun('refs/heads/main'), true],
    ['fork pull request whose branch is named main', workflowRun({ event: 'pull_request', head_repository: { full_name: 'attacker/MO-Fiqh' } }), false],
    ['push-type run whose head is another repository', workflowRun({ head_repository: { full_name: 'attacker/MO-Fiqh' } }), false],
    ['same-repository pull request', workflowRun({ event: 'pull_request' }), false],
    ['failed CI on main', workflowRun({ conclusion: 'failure' }), false],
    ['push to another branch', workflowRun({ head_branch: 'feature' }), false],
    ['deleted head repository', workflowRun({ head_repository: null }), false],
    ['manual run from another branch', manualRun('refs/heads/feature'), false],
    ['manual run from a tag named main', manualRun('refs/tags/main'), false],
    ['manual run inside a fork', manualRun('refs/heads/main', 'attacker/MO-Fiqh'), false],
  ])('%s → %s', (_name, context, expected) => {
    expect(evaluate(condition, context)).toBe(expected);
  });

  it('documents the hole: the previous condition accepted the fork pull request', () => {
    const previous = "github.repository_owner == 'M0hamedabohelal' && (github.event_name == 'workflow_dispatch' || (github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main'))";
    const fork = workflowRun({ event: 'pull_request', head_repository: { full_name: 'attacker/MO-Fiqh' } });
    fork.github.repository_owner = 'M0hamedabohelal';
    expect(evaluate(previous, fork)).toBe(true);
  });

  it('limits GITHUB_TOKEN to reading the code', () => {
    expect(deployWorkflow).toMatch(/\npermissions:\n {2}contents: read\n\n/);
    expect(deployWorkflow.match(/permissions:/g)).toHaveLength(1);
  });

  it('keeps every quality gate before the deploy step', () => {
    const deployAt = deployWorkflow.indexOf('name: Deploy to Firebase Hosting');
    for (const gate of ['npm audit --audit-level=high', 'npm run typecheck', 'npm run lint', 'npm run deadcode', 'npm test',
      'npm run test:rules:emulator', 'npm run check:content -- --strict', 'npm run audit:data', 'npm run build',
      'npm run check:seo', 'npm run check:budget', 'npm run check:csp', 'npm run test:e2e']) {
      const at = deployWorkflow.indexOf(`run: ${gate}`);
      expect(at, gate).toBeGreaterThan(0);
      expect(at, gate).toBeLessThan(deployAt);
    }
  });
});

describe('public repository guard (C1)', () => {
  let directory;
  afterEach(() => { if (directory) rmSync(directory, { recursive: true, force: true }); });

  it('finds no mention of the database key in this repository', () => {
    expect(findForbiddenWorkflows('.')).toEqual([]);
  });

  it('fails on a mention in any file, folder or letter case', () => {
    directory = mkdtempSync(join(tmpdir(), 'workflow-guard-'));
    mkdirSync(join(directory, '.github', 'workflows'), { recursive: true });
    mkdirSync(join(directory, '.github', 'actions', 'x'), { recursive: true });
    writeFileSync(join(directory, '.github', 'workflows', 'safe.yml'), 'run: npm test');
    writeFileSync(join(directory, '.github', 'workflows', 'bad.yml'), 'env: ${{ secrets.FIREBASE_SERVICE_ACCOUNT }}');
    writeFileSync(join(directory, '.github', 'actions', 'x', 'action.yml'), 'env: ${{ secrets.firebase_service_account }}');
    expect(findForbiddenWorkflows(directory)).toEqual(['.github/actions/x/action.yml', '.github/workflows/bad.yml']);
  });

  it('runs in CI', () => {
    expect(readFileSync('.github/workflows/ci.yml', 'utf8')).toContain('run: npm run check:workflows');
  });
});

describe('private repository workflow template', () => {
  const template = readFileSync('docs/private-backup/backup.yml', 'utf8');
  const active = template.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');

  it('starts manual-only, with the schedule commented out', () => {
    expect(active).toMatch(/\non:\n {2}workflow_dispatch:\n/);
    expect(active).not.toMatch(/schedule:|cron:/);
  });

  it('pins the public scripts and every action to a full commit', () => {
    expect(active).toContain('PINNED_COMMIT: REPLACE_WITH_REVIEWED_COMMIT_SHA');
    expect(active).toContain('ref: ${{ env.PINNED_COMMIT }}');
    const uses = [...active.matchAll(/uses: (\S+)/g)].map(([, action]) => action);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/^actions\/[a-z-]+@[0-9a-f]{40}$/);
  });

  it('uploads only the file that passed the age check', () => {
    expect(active.match(/uses: actions\/upload-artifact/g)).toHaveLength(1);
    expect(active).toContain('path: ${{ steps.verify.outputs.file }}');
    expect(active.indexOf('backup:verify')).toBeLessThan(active.indexOf('actions/upload-artifact'));
  });

  it('pings only after success, and never hands the ping URL to project code', () => {
    const [backupJob, reportJob] = active.split('\n  report:\n');
    expect(backupJob).not.toContain('secrets.HEALTHCHECKS_PING_URL }}');
    expect(reportJob).toContain('needs: backup');
    expect(reportJob).not.toContain('FIREBASE_SERVICE_ACCOUNT');
    const ping = reportJob.slice(reportJob.indexOf('- name: Tell the external monitor'), reportJob.indexOf('- name: Close'));
    expect(ping).toContain("if: ${{ needs.backup.result == 'success' }}");
    expect(ping).not.toMatch(/--data|-d |--form|--header/);
  });

  it('contains no key or URL values', () => {
    expect(template).not.toMatch(/AGE-SECRET-KEY|age1[a-z0-9]{10}|hc-ping\.com|private_key|@.*gserviceaccount/);
  });
});
