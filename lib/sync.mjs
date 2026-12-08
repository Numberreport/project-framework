// 将最新框架模板中的受管文件（AGENTS.md 与内置辅助模块）同步到已有项目。
// 只更新框架受管文件，不触碰业务项目根目录说明、登记表、连线、业务模块及已有反馈配置。
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultTemplateDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'template');
const MANAGED_FILES = ['AGENTS.md'];
const MANAGED_DIRS = [
  'modules/project_check',
  'modules/workflow_guidance',
  'modules/framework_feedback',
];
const PRESERVE_IF_EXISTS = new Set([
  'modules/framework_feedback/implementation/config.json',
]);

const inside = (base, target) => {
  const r = relative(base, target);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

function assertSafeTarget(root, relPath) {
  let current = root;
  for (const part of relPath.split('/')) {
    current = join(current, part);
    if (existsSync(current)) {
      if (lstatSync(current).isSymbolicLink()) throw Error('目标路径包含符号链接，拒绝同步：' + relPath);
      if (!inside(root, realpathSync(current))) throw Error('目标路径越界，拒绝同步：' + relPath);
    }
  }
  return current;
}

function listFiles(dir, baseDir, out = []) {
  for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, item.name);
    if (item.isDirectory()) listFiles(full, baseDir, out);
    else if (item.isFile()) out.push(relative(baseDir, full).replaceAll('\\', '/'));
  }
  return out;
}

export function syncProject(targetDir, { templateDir = defaultTemplateDir, dryRun = false } = {}) {
  const target = resolve(targetDir);
  if (!existsSync(target) || !lstatSync(target).isDirectory()) {
    throw Error('目标目录不存在：' + target);
  }
  const root = realpathSync(target);
  const metaPath = join(root, 'module.json');
  if (!existsSync(metaPath)) {
    throw Error('目标目录不是 project-framework 项目（缺少 module.json）：' + target);
  }
  let meta;
  try { meta = JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, '')); } catch {
    throw Error('目标项目的 module.json 不是有效 JSON：' + target);
  }
  if (meta?.template?.id !== 'project-framework') {
    throw Error('目标项目不是 project-framework 模板项目，拒绝同步：' + target);
  }

  const tplRoot = realpathSync(templateDir);
  const relPaths = [...MANAGED_FILES];
  for (const dir of MANAGED_DIRS) {
    const srcDir = join(tplRoot, dir);
    if (existsSync(srcDir)) listFiles(srcDir, tplRoot, relPaths);
  }

  const added = [];
  const updated = [];
  const unchanged = [];
  const preserved = [];

  for (const relPath of relPaths) {
    const srcPath = join(tplRoot, relPath);
    const dstPath = assertSafeTarget(root, relPath);
    const srcBuf = readFileSync(srcPath);

    if (existsSync(dstPath)) {
      if (PRESERVE_IF_EXISTS.has(relPath)) {
        preserved.push(relPath);
        continue;
      }
      const dstBuf = readFileSync(dstPath);
      if (srcBuf.equals(dstBuf)) {
        unchanged.push(relPath);
        continue;
      }
      updated.push(relPath);
      if (!dryRun) writeFileSync(dstPath, srcBuf);
    } else {
      added.push(relPath);
      if (!dryRun) {
        mkdirSync(dirname(dstPath), { recursive: true });
        writeFileSync(dstPath, srcBuf);
      }
    }
  }

  return { ok: true, dryRun, target: root, added, updated, unchanged, preserved };
}
