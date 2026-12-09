import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headingText, sectionLengths, MAX_SECTION_LENGTH } from '../lib/structure.mjs';

const repoRoot = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const inside = (base, target) => {
  const r = relative(base, target);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};
const slugOf = title => title.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-');

function walkMarkdown(dir, out = []) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (item.name.startsWith('.') || ['node_modules', 'workspace'].includes(item.name)) continue;
    if (item.isSymbolicLink()) continue;
    const full = join(dir, item.name);
    if (item.isDirectory()) walkMarkdown(full, out);
    else if (item.name.endsWith('.md')) out.push(full);
  }
  return out;
}

function anchorsOf(filePath, cache) {
  if (cache.has(filePath)) return cache.get(filePath);
  const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const anchors = new Set();
  for (const m of headingText(raw).matchAll(/^#{1,6}[ \t]+([^\r\n]*?)[ \t]*\r?$/gm)) {
    anchors.add(m[1].trim());
    anchors.add(slugOf(m[1]));
  }
  cache.set(filePath, anchors);
  return anchors;
}

test('仓库全部 Markdown 文档标题层级规范且无失效本地链接或锚点', () => {
  const files = walkMarkdown(repoRoot);
  assert.ok(files.length > 0);
  const cache = new Map();
  const errors = [];

  for (const file of files) {
    const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const rel = relative(repoRoot, file).replaceAll('\\', '/');
    const headings = [...headingText(raw).matchAll(/^(#{1,6})[ \t]+([^\r\n]*?)[ \t]*\r?$/gm)];
    const h1Count = headings.filter(m => m[1].length === 1).length;
    if (h1Count !== 1) errors.push(`一级标题数量异常（${h1Count}）：${rel}`);
    let prev = 0;
    let jumped = false;
    for (const m of headings) {
      const level = m[1].length;
      if (prev > 0 && level > prev + 1) {
        errors.push(`标题跳级（${prev} -> ${level}「${m[2]}」）：${rel}`);
        jumped = true;
        break;
      }
      prev = level;
    }
    if (!jumped) {
      const current = [];
      const lastChild = new Map();
      for (const m of headings.filter(h => h[1].length >= 2)) {
        const depth = m[1].length - 1;
        const title = m[2].trim();
        const numMatch = /^([1-9]\d{0,2}(?:\.[1-9]\d{0,2})*)(?:\.[ \t]+|[ \t]+)\S/.exec(title);
        current.length = depth - 1;
        if (!numMatch) { errors.push(`章节标题缺少分层编号（「${title}」）：${rel}`); break; }
        const parts = numMatch[1].split('.').map(Number);
        if (parts.length !== depth) { errors.push(`章节编号层级与标题级别不一致（「${title}」）：${rel}`); break; }
        const parentParts = current.slice(0, depth - 1);
        const parentKey = parentParts.join('.');
        const expectedLast = (lastChild.get(parentKey) || 0) + 1;
        const expected = [...parentParts, expectedLast].join('.');
        if (parts.join('.') !== expected) { errors.push(`章节编号不连续或归属不一致（期望 ${expected}，实际「${title}」）：${rel}`); break; }
        lastChild.set(parentKey, expectedLast);
        current[depth - 1] = expectedLast;
      }
    }
    for (const sec of sectionLengths(raw)) {
      if (sec.length > MAX_SECTION_LENGTH) {
        errors.push(`章节直属正文显示宽度超出 ${MAX_SECTION_LENGTH}（「${sec.title}」宽度为 ${sec.length}）：${rel}:${sec.line}`);
      }
    }

    const body = raw.replace(/```[^]*?```/g, '');
    for (const m of body.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const ref = m[1].replace(/^<|>$/g, '');
      if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) continue;
      const hashIdx = ref.indexOf('#');
      const link = hashIdx >= 0 ? ref.slice(0, hashIdx) : ref;
      const rawAnchor = hashIdx >= 0 ? ref.slice(hashIdx + 1) : '';
      const target = link ? join(dirname(file), link) : file;
      if (!existsSync(target) || !inside(repoRoot, realpathSync(target))) {
        errors.push(`本地链接缺失或越界：${rel} -> ${ref}`);
        continue;
      }
      if (rawAnchor && target.endsWith('.md') && statSync(target).isFile()) {
        let anchor = rawAnchor;
        try { anchor = decodeURIComponent(rawAnchor); } catch {}
        const anchors = anchorsOf(realpathSync(target), cache);
        if (!anchors.has(anchor) && !anchors.has(slugOf(anchor))) {
          errors.push(`链接锚点不存在：${rel} -> ${ref}`);
        }
      }
    }
  }

  assert.deepEqual(errors, []);
});

test('内置框架反馈模块配置文件格式有效', () => {
  const cfgPath = join(repoRoot, 'template', 'modules', 'framework_feedback', 'implementation', 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  assert.equal(typeof cfg.submission_mode, 'string');
  assert.ok(cfg.submission_mode.trim().length > 0);
  assert.equal(typeof cfg.automatic_feedback, 'boolean');
});
