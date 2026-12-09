import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { syncProject } from '../lib/sync.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(repoRoot, 'bin', 'pf.mjs');

function runCli(args, cwd = repoRoot) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 20000 });
  assert.ifError(result.error);
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('pf sync --dry-run 只预览不改盘，执行后仅更新框架受管文件并保留业务文件与本地配置', () => {
  const base = mkdtempSync(join(tmpdir(), 'pf-sync-'));
  const project = join(base, 'old-app');
  try {
    assert.equal(runCli(['init', project]).code, 0);

    // 模拟旧项目：修改业务文件、本地反馈配置、带受管标记的旧版 AGENTS.md（含项目专属规则），并删掉一个内置模块。
    const customReadme = '# 我的业务项目\n\n## 1 职责\n\n业务说明。\n\n## 2 输入\n\n```interfaces\n[]\n```\n\n## 3 输出\n\n```interfaces\n[]\n```\n\n## 4 处理流程\n\n业务流程。\n\n## 5 没完成时\n\n停下说明。\n';
    writeFileSync(join(project, 'README.md'), customReadme);
    mkdirSync(join(project, 'modules/biz'), { recursive: true });
    writeFileSync(join(project, 'modules/biz/note.txt'), '业务内容不可覆盖');
    const customCfg = JSON.stringify({ submission_mode: '自动提交', automatic_feedback: true }, null, 2) + '\n';
    writeFileSync(join(project, 'modules/framework_feedback/implementation/config.json'), customCfg);
    const projectRules = '\n\n## 6 项目专属规则\n\n部署前必须通知负责人。\n';
    const oldAgents = '<!-- project-framework:start -->\n# 旧规则\n\n旧内容。\n<!-- project-framework:end -->' + projectRules;
    writeFileSync(join(project, 'AGENTS.md'), oldAgents);
    rmSync(join(project, 'modules/project_check'), { recursive: true, force: true });

    // 1. 预览模式不落盘
    const dry = runCli(['sync', '--dry-run'], project);
    assert.equal(dry.code, 0, dry.stderr);
    assert.match(dry.stdout, /将更新：AGENTS\.md/);
    assert.match(dry.stdout, /将新增：modules\/project_check\/README\.md/);
    assert.match(dry.stdout, /已保留本地配置：modules\/framework_feedback\/implementation\/config\.json/);
    assert.equal(readFileSync(join(project, 'AGENTS.md'), 'utf8'), oldAgents);
    assert.equal(existsSync(join(project, 'modules/project_check')), false);

    // 2. 正式同步：只更新受管区块，完整保留项目专属规则
    const applied = runCli(['sync'], project);
    assert.equal(applied.code, 0, applied.stderr);
    assert.match(applied.stdout, /同步完成/);
    const syncedAgents = readFileSync(join(project, 'AGENTS.md'), 'utf8');
    assert.match(syncedAgents, /## 1 核心结构/);
    assert.match(syncedAgents, /## 6 项目专属规则\n\n部署前必须通知负责人。/);
    assert.equal(existsSync(join(project, 'modules/project_check/implementation/prompt.md')), true);

    // 3. 业务文件与本地反馈配置完整保留
    assert.equal(readFileSync(join(project, 'README.md'), 'utf8'), customReadme);
    assert.equal(readFileSync(join(project, 'modules/biz/note.txt'), 'utf8'), '业务内容不可覆盖');
    assert.equal(readFileSync(join(project, 'modules/framework_feedback/implementation/config.json'), 'utf8'), customCfg);

    // 4. 再次同步显示无需更新
    const second = runCli(['sync'], project);
    assert.equal(second.code, 0, second.stderr);
    assert.match(second.stdout, /已是最新，无需更新/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('syncProject 拒绝非 project-framework 目录或含越界符号链接的目标', () => {
  const base = mkdtempSync(join(tmpdir(), 'pf-sync-err-'));
  const nonProject = join(base, 'plain');
  const project = join(base, 'app');
  const outside = join(base, 'outside');
  try {
    mkdirSync(nonProject, { recursive: true });
    assert.throws(() => syncProject(nonProject), /缺少 module\.json/);
    writeFileSync(join(nonProject, 'module.json'), JSON.stringify({ id: 'x', template: { id: 'other' } }));
    assert.throws(() => syncProject(nonProject), /不是 project-framework 模板项目/);

    assert.equal(runCli(['init', project]).code, 0);
    mkdirSync(outside, { recursive: true });
    rmSync(join(project, 'modules/project_check'), { recursive: true, force: true });
    symlinkSync(outside, join(project, 'modules/project_check'), 'junction');
    assert.throws(() => syncProject(project, { dryRun: true }), /符号链接/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('无受管区块标记的自定义 AGENTS.md 不会被 pf sync 覆盖', () => {
  const base = mkdtempSync(join(tmpdir(), 'pf-sync-protect-'));
  const project = join(base, 'legacy-app');
  try {
    assert.equal(runCli(['init', project]).code, 0);
    const legacyAgents = '# 项目规则\n\n## 业务边界\n\n不可被覆盖的项目规则。\n';
    writeFileSync(join(project, 'AGENTS.md'), legacyAgents);

    const res = runCli(['sync'], project);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /已跳过.*AGENTS\.md/);
    assert.match(res.stdout, /project-framework:start/);
    assert.equal(readFileSync(join(project, 'AGENTS.md'), 'utf8'), legacyAgents);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('pf check 检测到模板文件落后时仅给出提示不报错，同步后提示消失', () => {
  const base = mkdtempSync(join(tmpdir(), 'pf-check-sync-hint-'));
  const project = join(base, 'app');
  try {
    assert.equal(runCli(['init', project]).code, 0);
    writeFileSync(join(project, 'AGENTS.md'), '<!-- project-framework:start -->\n# 旧规则\n\n## 1 核心结构\n\n旧。\n\n## 2 常用命令\n\n旧。\n\n## 3 开发底线\n\n旧。\n\n## 4 流程引导\n\n旧内容。\n\n## 5 运行与存档\n\n旧。\n<!-- project-framework:end -->\n\n## 6 项目约定\n\n保留。\n');

    const before = runCli(['check'], project);
    assert.equal(before.code, 0, before.stderr);
    assert.match(before.stdout, /提示：有 1 个框架模板文件可更新（AGENTS\.md）/);

    assert.equal(runCli(['sync'], project).code, 0);

    const after = runCli(['check'], project);
    assert.equal(after.code, 0, after.stderr);
    assert.doesNotMatch(after.stdout, /框架模板文件可更新/);
    assert.match(readFileSync(join(project, 'AGENTS.md'), 'utf8'), /## 6 项目约定\n\n保留。/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
