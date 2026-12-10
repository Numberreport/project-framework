import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireClean = process.argv.includes('--clean');

const SECRET_FILE_PATTERNS = [
  /^\.env(\..+)?$/i,
  /^credentials\.json$/i,
  /^secrets\.json$/i,
  /\.(pem|key|p12|pfx)$/i,
  /^id_(rsa|ed25519|ecdsa|dsa)$/i,
];

function fail(message) {
  console.error(`\n[release:check] FAIL: ${message}`);
  process.exit(1);
}

function runCommand(command, args, cwd, label) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (result.error) {
    fail(`${label} 启动失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    fail(`${label} 失败（退出码 ${result.status}）`);
  }
  return result.stdout || '';
}

async function checkPackageEntries() {
  console.log('[1/4] 检查 package.json 入口与导出...');
  const pkgPath = join(repoRoot, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

  const bins = typeof pkg.bin === 'string' ? { [pkg.name]: pkg.bin } : (pkg.bin || {});
  for (const [name, relPath] of Object.entries(bins)) {
    const absPath = resolve(repoRoot, relPath);
    if (!existsSync(absPath)) {
      fail(`bin.${name} 指向的文件不存在：${relPath}`);
    }
  }

  const exportsMap = pkg.exports || {};
  for (const [subpath, target] of Object.entries(exportsMap)) {
    const relPath = typeof target === 'string' ? target : target?.default;
    if (!relPath) fail(`exports["${subpath}"] 缺少目标路径`);
    const absPath = resolve(repoRoot, relPath);
    if (!existsSync(absPath)) {
      fail(`exports["${subpath}"] 指向的文件不存在：${relPath}`);
    }
    await import(pathToFileURL(absPath).href);
  }
  console.log('      通过');
}

function checkRepoHygiene() {
  console.log('[2/4] 检查仓库发布卫生...');
  const gitCheck = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (gitCheck.status !== 0) {
    console.log('      非 Git 仓库，跳过 Git 卫生检查');
    return;
  }

  const trackedWorkspace = runCommand('git', ['ls-files', 'workspace'], repoRoot, 'git ls-files workspace').trim();
  if (trackedWorkspace) {
    fail(`workspace/ 下存在被 Git 跟踪的运行数据：\n${trackedWorkspace}`);
  }

  const trackedFiles = runCommand('git', ['ls-files'], repoRoot, 'git ls-files')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  const secretHits = trackedFiles.filter(file => {
    const name = basename(file);
    return SECRET_FILE_PATTERNS.some(pattern => pattern.test(name));
  });
  if (secretHits.length > 0) {
    fail(`检测到疑似密钥或凭据文件被跟踪：\n${secretHits.join('\n')}`);
  }

  if (requireClean) {
    const status = runCommand('git', ['status', '--porcelain'], repoRoot, 'git status').trim();
    if (status) {
      fail(`要求工作区干净（--clean），但当前有未提交改动：\n${status}`);
    }
  }
  console.log('      通过');
}

function collectTestFiles() {
  const dirs = [join(repoRoot, 'tests'), join(repoRoot, 'tests', 'canvas')];
  const files = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.test.mjs')) {
        files.push(join(dir, entry.name));
      }
    }
  }
  return files.sort();
}

function checkFullTestSuite() {
  console.log('[3/4] 运行全量自动化测试...');
  const testFiles = collectTestFiles();
  if (testFiles.length === 0) fail('未找到任何测试文件');
  const result = spawnSync(process.execPath, ['--test', ...testFiles], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  if (result.error) fail(`运行测试失败：${result.error.message}`);
  if (result.status !== 0) fail(`全量自动化测试失败（退出码 ${result.status}）`);
  console.log('      通过');
}

function checkCliSmoke() {
  console.log('[4/4] 运行真实 CLI 端到端闭环冒烟...');
  const pfBin = join(repoRoot, 'bin', 'pf.mjs');
  const tempRoot = mkdtempSync(join(tmpdir(), 'pf-release-smoke-'));
  const projectDir = join(tempRoot, 'smoke-project');

  try {
    runCommand(process.execPath, [pfBin, 'init', 'smoke-project'], tempRoot, 'pf init');
    runCommand(process.execPath, [pfBin, 'check', '--verify'], projectDir, 'pf check --verify');
    runCommand(process.execPath, [pfBin, 'plan'], projectDir, 'pf plan');
    runCommand(process.execPath, [pfBin, 'sync', '--dry-run'], projectDir, 'pf sync --dry-run');
    runCommand(process.execPath, [pfBin, 'sync'], projectDir, 'pf sync');
    runCommand(process.execPath, [pfBin, 'check', '--verify'], projectDir, 'pf check --verify (after sync)');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
  console.log('      通过');
}

async function main() {
  await checkPackageEntries();
  checkRepoHygiene();
  checkFullTestSuite();
  checkCliSmoke();
  console.log('\n[release:check] 全部 4 项发版验收通过，可冻结当前版本。');
}

main().catch(err => fail(err?.stack || String(err)));
