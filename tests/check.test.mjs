import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(repoRoot, 'template');
const checkScript = join(repoRoot, 'lib', 'check.mjs');
const leaf = 'modules/a';

// 模板不带示例模块，每个用例先建两个最小模块和连好它们。
// 模块写 README（四段，接口分两条）和 VALIDATION.md。
const README = '# 模块\n\n## 1 职责\n\n处理一段文字，交给下一个模块。\n\n' +
  '## 2 输入\n\n接收 text：待处理的文字。\n\n```interfaces\n[{ "name": "text", "description": "待处理的文字" }]\n```\n\n' +
  '## 3 输出\n\n交付 text：处理后的文字。\n\n```interfaces\n[{ "name": "text", "description": "处理后的文字" }]\n```\n\n' +
  '## 4 处理流程\n\n1. 读取输入，处理一次，交出结果。\n\n' +
  '## 5 没完成时\n\n缺材料就停下来问，说清卡在哪。\n';
const VALIDATION = '# 检查标准\n\n- 输出非空。\n';
// 根目录的 README 按五段写，接口放在「输入」「输出」里，和模块一样。
const ROOT_README = '# 项目\n\n## 1 职责\n\n把输入经两个模块处理后交回。\n\n' +
  '## 2 输入\n\n接收 text：待处理的文字。\n\n```interfaces\n[{ "name": "text", "description": "待处理的文字" }]\n```\n\n' +
  '## 3 输出\n\n交付 result：处理结果。\n\n```interfaces\n[{ "name": "result", "description": "处理结果" }]\n```\n\n' +
  '## 4 处理流程\n\n先生成，后处理。\n\n## 5 没完成时\n\n缺材料就停下来问。\n';
const FILES = { 'README.md': README, 'VALIDATION.md': VALIDATION };
const addModule = (p, id, name, extra = {}) => {
  const dir = join(p, 'modules', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'module.json'), JSON.stringify({ id, name, template: { id: 'project-framework', version: '3.0.0' }, status: 'ready', implementation:'README.md', ...extra }, null, 2) + '\n');
  for (const [file, text] of Object.entries(FILES)) writeFileSync(join(dir, file), text);
};
const seed = (p) => {
  addModule(p, 'a', '甲');
  addModule(p, 'b', '乙');
  // 根目录的 README 换成用例自己的五段和接口。
  writeFileSync(join(p, 'README.md'), ROOT_README);
  writeFileSync(join(p, 'connections.json'), JSON.stringify({
    connections: [
      { from: { module: '$self', port: 'text' }, to: { module: 'a', port: 'text' }, info: '原始文字' },
      { from: { module: 'a', port: 'text' }, to: { module: 'b', port: 'text' }, info: '中间结果' },
      { from: { module: 'b', port: 'text' }, to: { module: '$self', port: 'result' }, info: '最终结果' },
    ],
  }, null, 2) + '\n');
};

// 每个用例在独立临时目录里跑，不碰模板本体。
function fixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'framework-check-'));
  const project = join(dir, 'project');
  try {
    cpSync(source, project, { recursive: true, filter: path => !['workspace', 'runs', 'outputs', 'node_modules', 'tests', '.git', '.canvas-drafts'].includes(basename(path)) });
    seed(project);
    fn(project);
  } finally {
    assert.equal(dirname(dir), tmpdir());
    assert.ok(dir.split(/[\\/]/).at(-1).startsWith('framework-check-'));
    rmSync(dir, { recursive: true, force: true });
  }
}
const run = (p, args = []) => {
  const result = spawnSync(process.execPath, [checkScript, p, ...args], { encoding: 'utf8', timeout: 20000 });
  assert.ifError(result.error);
  return { code: result.status, text: result.stdout + result.stderr };
};
const edit = (p, file, change) => {
  const path = join(p, file);
  const data = JSON.parse(readFileSync(path, 'utf8'));
  change(data);
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
};

test('带验收脚本的独立程序模块可用精简文档，共享引用沿用原模块接口', () => fixture(p => {
  const dir = join(p, leaf);
  edit(p, 'modules/a/module.json', meta => {
    meta.processor = 'program';
    meta.implementation = 'run.mjs';
    meta.verify = 'verify.mjs';
  });
  writeFileSync(join(dir, 'run.mjs'), 'export const run = ({text}) => ({text});');
  writeFileSync(join(dir, 'verify.mjs'), 'console.log("checked");');
  writeFileSync(join(dir, 'README.md'), README.replace(/## 4 处理流程[\s\S]*?## 5 没完成时/, '## 4 没完成时'));
  unlinkSync(join(dir, 'VALIDATION.md'));
  edit(p, 'connections.json', data => {
    data.references = [{ id:'shared_a', target:'a' }];
    data.connections[0].to.module = 'shared_a';
    data.connections[1].from.module = 'shared_a';
  });
  const result = run(p, ['--verify', '--tree']);
  assert.equal(result.code, 0, result.text);
  assert.match(result.text, /shared_a（引用 modules\/a）/);
  assert.match(result.text, /脚本通过 1 项/);
  edit(p, 'modules/a/module.json', meta => { delete meta.verify; });
  const missing = run(p);
  assert.equal(missing.code, 1, missing.text);
  assert.match(missing.text, /VALIDATION.md/);
  assert.match(missing.text, /处理流程/);
}));
const bad = (p, pattern, args = []) => {
  const result = run(p, args);
  assert.notEqual(result.code, 0, result.text);
  assert.match(result.text, pattern);
};

test('两个模块各验收一次', () => fixture(p => {
  for (const id of ['a', 'b']) {
    edit(p, 'modules/' + id + '/module.json', d => d.verify = 'verify.mjs');
    writeFileSync(join(p, 'modules', id, 'verify.mjs'), 'process.exit(0);');
  }
  const r = run(p, ['--verify']);
  assert.equal(r.code, 0, r.text);
  assert.equal((r.text.match(/✓ 验收通过/g) || []).length, 2);
}));

test('配套文件缺失', () => fixture(p => {
  unlinkSync(join(p, leaf, 'README.md'));
  bad(p, /缺少配套文件.*README\.md/);
}));

test('缺检查标准文件', () => fixture(p => {
  unlinkSync(join(p, leaf, 'VALIDATION.md'));
  bad(p, /缺少配套文件.*VALIDATION\.md/);
}));

test('README 缺一段', () => fixture(p => {
  const path = join(p, leaf, 'README.md');
  writeFileSync(path, readFileSync(path, 'utf8').split('## 3 输出')[0] + '## 4 处理流程\n\n一次。\n');
  bad(p, /README 缺标题「输出」/);
}));

test('输入里写了两块接口', () => fixture(p => {
  const path = join(p, leaf, 'README.md');
  writeFileSync(path, readFileSync(path, 'utf8').replace('## 3 输出', '```interfaces\n[{ "name": "x", "description": "多写一块" }]\n```\n\n## 3 输出'));
  bad(p, /接口定义只能有一块/);
}));

test('把输出接口写到「输入」里就接不上', () => fixture(p => {
  // 去掉「输出」里那块接口，a 就没有对外交出的 text，a → b 的连接接不上。
  const path = join(p, leaf, 'README.md');
  writeFileSync(path, readFileSync(path, 'utf8').replace(/```interfaces\n\[\{ "name": "text", "description": "处理后的文字" \}\]\n```\n/, ''));
  bad(p, /未定义的接口/);
}));

test('配套文件留有待填写占位', () => fixture(p => {
  writeFileSync(join(p, leaf, 'VALIDATION.md'), '# 检查标准\n\n<待填写>\n');
  bad(p, /没写完/);
}));

test('标识重复', () => fixture(p => {
  edit(p, leaf + '/module.json', d => d.id = 'b');
  bad(p, /标识重复/);
}));

test('连接指向未定义接口', () => fixture(p => {
  edit(p, 'connections.json', d => d.connections[0].to.port = 'nope');
  bad(p, /未定义的接口/);
}));

test('连接端点不是本层成员', () => fixture(p => {
  edit(p, 'connections.json', d => d.connections[0].to.module = 'ghost');
  bad(p, /连接端点须是本层成员/);
}));

test('漏掉最终输出连接', () => fixture(p => {
  edit(p, 'connections.json', d => d.connections.pop());
  bad(p, /交付没有接回本层/);
}));

test('反馈回路缺停止条件，补上后通过', () => fixture(p => {
  edit(p, 'connections.json', d => {
    delete d.stop;
    d.connections.push({ from: { module: 'b', port: 'text' }, to: { module: 'a', port: 'text' }, info: '退回重做', kind: 'return' });
  });
  bad(p, /没写停止条件/);
  edit(p, 'connections.json', d => d.stop = '连续不通过 3 次就停');
  assert.equal(run(p).code, 0);
}));

test('连接 kind 非法', () => fixture(p => {
  edit(p, 'connections.json', d => d.connections[0].kind = 'main');
  bad(p, /kind 只能取 support 或 return/);
}));

test('verify 路径越界', () => fixture(p => {
  edit(p, leaf + '/module.json', d => d.verify = '../escape.mjs');
  bad(p, /verify 须填本模块内的相对路径/);
}));

test('verify 指向不存在的文件', () => fixture(p => {
  edit(p, leaf + '/module.json', d => d.verify = 'missing.mjs');
  bad(p, /verify 指向的文件不存在/);
}));

test('未知模板版本', () => fixture(p => {
  edit(p, 'module.json', d => d.template.version = '99.0.0');
  bad(p, /模板版本不受支持/);
}));

test('坏 JSON 给出说明', () => fixture(p => {
  writeFileSync(join(p, 'module.json'), '{');
  bad(p, /JSON 无效/);
}));

test('没有 verify 的模块跳过验收，不报错', () => fixture(p => {
  const r = run(p, ['--verify']);
  assert.equal(r.code, 0, r.text);
  assert.equal((r.text.match(/✓ 验收通过/g) || []).length, 0);
}));

test('验收脚本失败会让检查失败', () => fixture(p => {
  edit(p, leaf + '/module.json', d => d.verify = 'verify.mjs');
  writeFileSync(join(p, leaf, 'verify.mjs'), 'process.exit(1);');
  bad(p, /验收失败/, ['--verify']);
}));

test('上游验收失败时跳过接收该组合输入的成员', () => fixture(p => {
  edit(p, 'modules/a/module.json', data => { data.verify = 'verify.mjs'; });
  writeFileSync(join(p, 'modules/a/verify.mjs'), 'console.error("上游失败"); process.exit(1);');
  const combo = join(p, 'modules/b');
  edit(p, 'modules/b/module.json', data => { delete data.implementation; });
  addModule(combo, 'child', '接收上游材料', { verify: 'verify.mjs' });
  writeFileSync(join(combo, 'modules/child/verify.mjs'), 'process.exit(0);');
  writeFileSync(join(combo, 'connections.json'), JSON.stringify({ connections: [
    { from: { module: '$self', port: 'text' }, to: { module: 'child', port: 'text' }, info: '上游材料' },
    { from: { module: 'child', port: 'text' }, to: { module: '$self', port: 'text' }, info: '处理结果' },
  ] }));
  const result = run(p, ['--verify']);
  assert.equal(result.code, 1, result.text);
  assert.match(result.text, /验收失败：modules\/a/);
  assert.match(result.text, /跳过验收：modules\/b\/modules\/child/);
  assert.doesNotMatch(result.text, /✓ 验收通过：modules\/b\/modules\/child/);

  writeFileSync(join(p, 'modules/a/verify.mjs'), 'process.exit(0);');
  const passed = run(p, ['--verify']);
  assert.equal(passed.code, 0, passed.text);
  assert.match(passed.text, /✓ 验收通过：modules\/b\/modules\/child/);
}));

test('失败沿嵌套组合的输入和内部连线传递，另一输入的验收继续', () => fixture(p => {
  edit(p, 'modules/a/module.json', data => { data.verify = 'verify.mjs'; });
  writeFileSync(join(p, 'modules/a/verify.mjs'), 'process.exit(1);');
  const outer = join(p, 'modules/b');
  edit(p, 'modules/b/module.json', data => { delete data.implementation; });
  writeFileSync(join(outer, 'README.md'), README.replace('"description": "待处理的文字" }', '"description": "待处理的文字" }, { "name": "other", "description": "独立材料" }'));
  const link = (from, to, fromPort = 'text', toPort = 'text') => ({
    from: { module: from, port: fromPort }, to: { module: to, port: toPort }, info: '传递材料',
  });
  edit(p, 'connections.json', data => { data.connections.push(link('$self', 'b', 'text', 'other')); });
  addModule(outer, 'nested', '内层组合');
  edit(p, 'modules/b/modules/nested/module.json', data => { delete data.implementation; });
  addModule(outer, 'independent', '处理独立材料', { verify: 'verify.mjs' });
  writeFileSync(join(outer, 'modules/independent/verify.mjs'), 'process.exit(0);');
  writeFileSync(join(outer, 'connections.json'), JSON.stringify({ connections: [
    link('$self', 'nested'), link('nested', '$self'), link('$self', 'independent', 'other'),
  ] }));
  const nested = join(outer, 'modules/nested');
  for (const id of ['first', 'second']) {
    addModule(nested, id, id, { verify: 'verify.mjs' });
    writeFileSync(join(nested, 'modules', id, 'verify.mjs'), 'process.exit(0);');
  }
  writeFileSync(join(nested, 'connections.json'), JSON.stringify({ connections: [
    link('$self', 'first'), link('first', 'second'), link('second', '$self'),
  ] }));
  const result = run(p, ['--verify']);
  assert.equal(result.code, 1, result.text);
  for (const id of ['first', 'second']) {
    assert.ok(result.text.includes('跳过验收：modules/b/modules/nested/modules/' + id), result.text);
    assert.ok(!result.text.includes('✓ 验收通过：modules/b/modules/nested/modules/' + id), result.text);
  }
  assert.match(result.text, /✓ 验收通过：modules\/b\/modules\/independent/);
}));

test('待配置模块被跳过，依赖它的成员和组合也跳过', () => fixture(p => {
  edit(p, leaf + '/module.json', d => d.status = 'pending');
  const r = run(p, ['--verify']);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /跳过验收：modules\/a（待配置/);
  assert.match(r.text, /跳过验收：\.（待配置/);
  assert.equal((r.text.match(/✓ 验收通过/g) || []).length, 0);
}));

test('项目声明的验收被待配置成员阻断时不能报告成功', () => fixture(p => {
  edit(p, 'module.json', d => d.verify = 'modules/a/verify.mjs');
  writeFileSync(join(p, 'modules/a/verify.mjs'), 'throw Error("不应执行");');
  edit(p, leaf + '/module.json', d => d.status = 'pending');
  bad(p, /验收未完成：\.（已声明的验收脚本被跳过）/, ['--verify']);
}));

test('项目每个输出都必须有内部来源', () => fixture(p => {
  const path = join(p, 'README.md');
  writeFileSync(path, readFileSync(path, 'utf8').replace('"name": "result",', '"name": "extra", "description": "额外交付" }, { "name": "result",'));
  bad(p, /输出没有来源：\.\.extra/);
}));

test('文档坏链接', () => fixture(p => {
  writeFileSync(join(p, 'AGENTS.md'), readFileSync(join(p, 'AGENTS.md'), 'utf8') + '\n[坏链接](missing.md)\n');
  bad(p, /文档链接缺失/);
}));

test('根目录出现未登记文件', () => fixture(p => {
  writeFileSync(join(p, 'secrets.txt'), 'token');
  bad(p, /未登记的文件或目录：secrets\.txt/);
}));

test('目录联接不能把外部目录当成员', () => fixture(p => {
  const outside = join(dirname(p), 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(p, 'modules/outside'), 'junction');
  bad(p, /路径越界|JSON 无效/);
}));

test('成员不能通过目录联接包含祖先', () => fixture(p => {
  symlinkSync(p, join(p, 'modules/ancestor'), 'junction');
  bad(p, /重复包含/);
}));

test('implementation 不能越过模块目录', () => fixture(p => {
  symlinkSync(join(p, 'modules/b'), join(p, leaf, 'outside'), 'junction');
  edit(p, leaf + '/module.json', d => d.implementation = 'outside/run.mjs');
  bad(p, /implementation 指向的文件不存在或越界/);
}));

test('根项目登记页面与资料目录后可通过，仍拒绝未登记文件',()=>fixture(p=>{
  writeFileSync(join(p,'index.html'),'<!doctype html><title>项目</title>');
  mkdirSync(join(p,'assets'));
  writeFileSync(join(p,'assets/info.txt'),'项目资料');
  bad(p,/未登记的文件或目录：index\.html/);
  edit(p,'module.json',m=>m.rootFiles=['index.html','assets']);
  assert.equal(run(p).code,0);
  writeFileSync(join(p,'unexpected.txt'),'临时文件');
  bad(p,/未登记的文件或目录：unexpected\.txt/);
}));

for(const value of [null,'index.html',[' index.html '],['../outside'],['assets/file'],['*'],['.env'],['index.html','index.html'],['missing.html']]) {
  test('根文件登记拒绝无效或缺失项 '+JSON.stringify(value),()=>fixture(p=>{
    writeFileSync(join(p,'index.html'),'页面');
    edit(p,'module.json',m=>m.rootFiles=value);
    bad(p,/rootFiles/);
  }));
}

test('根文件登记拒绝目录联接越界',()=>fixture(p=>{
  const outside=join(dirname(p),'outside');mkdirSync(outside);
  symlinkSync(outside,join(p,'assets'),'junction');
  edit(p,'module.json',m=>m.rootFiles=['assets']);
  bad(p,/rootFiles.*越界/);
}));

test('未接入父流程的组合可独立保留并通过检查',()=>fixture(p=>{
  const dir=join(p,'modules/standalone');mkdirSync(join(dir,'modules'),{recursive:true});
  writeFileSync(join(dir,'module.json'),JSON.stringify({id:'standalone',name:'独立组合',status:'ready',template:{id:'project-framework',version:'3.0.0'}}));
  writeFileSync(join(dir,'README.md'),ROOT_README);
  writeFileSync(join(dir,'VALIDATION.md'),VALIDATION);
  writeFileSync(join(dir,'connections.json'),JSON.stringify({connections:[{from:{module:'$self',port:'text'},to:{module:'$self',port:'result'},info:'直接交付'}]}));
  assert.equal(run(p).code,0);
}));


test('根组合可直接交付输入，断开输出来源仍拒绝',()=>fixture(p=>{
  edit(p,'connections.json',d=>d.connections=[{from:{module:'$self',port:'text'},to:{module:'$self',port:'result'},info:'直接交付材料'}]);
  const direct=run(p);
  assert.equal(direct.code,0,direct.text);
  edit(p,'connections.json',d=>d.connections=[]);
  bad(p,/输出没有来源/);
}));


test('根目录登记目录也不能隐藏未纳入层级的模块', () => fixture(p => {
  mkdirSync(join(p, 'extras', 'hidden'), { recursive: true });
  writeFileSync(join(p, 'extras', 'hidden', 'module.json'), '{}');
  edit(p, 'module.json', d => d.rootFiles = ['extras']);
  bad(p, /模块未纳入正式 modules/);
}));

test('运行数据中的模块副本不参与正式层级检查', () => fixture(p => {
  mkdirSync(join(p, 'workspace', 'sample'), { recursive: true });
  writeFileSync(join(p, 'workspace', 'sample', 'module.json'), '{}');
  const r = run(p);
  assert.equal(r.code, 0, r.text);
}));

test('固定章节不能重复或留空', () => fixture(p => {
  writeFileSync(join(p, leaf, 'README.md'), README + '\n## 6 职责\n\n重复。\n');
  bad(p, /固定标题重复/);
  writeFileSync(join(p, leaf, 'README.md'), README.replace('处理一段文字，交给下一个模块。', ''));
  bad(p, /章节为空/);
}));

test('接口不能写在处理流程中', () => fixture(p => {
  writeFileSync(join(p, leaf, 'README.md'), README.replace('1. 读取输入', '```interfaces\n[]\n```\n\n1. 读取输入'));
  bad(p, /接口定义只能写在/);
}));

test('AGENTS.md 缺失不能通过，且不要求业务项目复制引擎脚本', () => fixture(p => {
  const ok = run(p);
  assert.equal(ok.code, 0, ok.text);
  unlinkSync(join(p, 'AGENTS.md'));
  bad(p, /框架文件缺失.*AGENTS\.md/);
}));

test('文档一级标题缺失、重复或标题跳级不能通过', () => fixture(p => {
  writeFileSync(join(p, 'AGENTS.md'), '## 没有一级标题\n\n内容。\n');
  bad(p, /有且仅有一个一级标题/);
  writeFileSync(join(p, 'AGENTS.md'), '# 标题一\n\n# 标题二\n\n内容。\n');
  bad(p, /有且仅有一个一级标题/);
  writeFileSync(join(p, 'AGENTS.md'), '# 标题一\n\n### 跳级标题\n\n内容。\n');
  bad(p, /标题跳级/);
  writeFileSync(join(p, 'AGENTS.md'), '# 标题一\n\n```md\n# 示例标题\n### 示例跳级\n```\n\n## 1 核心\n\n## 2 命令\n\n## 3 底线\n\n## 4 流程引导\n\n内容。\n');
  const r = run(p);
  assert.equal(r.code, 0, r.text);
}));


test('制表符固定标题重复也会被发现', () => fixture(p => {
  writeFileSync(join(p, leaf, 'README.md'), README + '\n##\t6 职责\n\n重复。\n');
  bad(p, /固定标题重复/);
}));

test('代码示例中的标题不会填充空章节或造成重复', () => fixture(p => {
  writeFileSync(join(p, leaf, 'README.md'), README + '\n~~~md\n## 职责\n示例\n~~~\n');
  const r = run(p);
  assert.equal(r.code, 0, r.text);
  writeFileSync(join(p, leaf, 'README.md'), README.replace('处理一段文字，交给下一个模块。', '<!-- 注释 -->'));
  bad(p, /章节为空/);
}));

test('隐藏目录里的模块登记也不能漏查', () => fixture(p => {
  mkdirSync(join(p, '.custom', 'hidden'), { recursive: true });
  writeFileSync(join(p, '.custom', 'hidden', 'module.json'), '{}');
  bad(p, /模块未纳入正式 modules/);
}));

for (const secret of ['credentials.json', 'secrets.json', 'server.key', 'cert.pem', 'id_rsa', 'id_ed25519']) {
  test('根文件登记拒绝密钥或凭据文件 ' + secret, () => fixture(p => {
    writeFileSync(join(p, secret), 'secret');
    edit(p, 'module.json', m => m.rootFiles = [secret]);
    bad(p, /rootFiles 不得登记密钥或凭据文件/);
  }));
}

test('模块内其他 Markdown 文件也检查标题层级', () => fixture(p => {
  mkdirSync(join(p, leaf, 'implementation'), { recursive: true });
  writeFileSync(join(p, leaf, 'implementation/prompt.md'), '# 提示词\n\n### 跳级标题\n\n内容。\n');
  bad(p, /标题跳级.*prompt\.md/);
  writeFileSync(join(p, leaf, 'implementation/prompt.md'), '# 提示词\n\n## 1 正常二级\n\n内容。\n');
  const r = run(p);
  assert.equal(r.code, 0, r.text);
}));

test('文档本地链接锚点不存在时拒绝，存在时通过', () => fixture(p => {
  writeFileSync(join(p, leaf, 'README.md'), README + '\n参考 [规则](../../AGENTS.md#不存在的章节)。\n');
  bad(p, /文档链接锚点不存在/);
  writeFileSync(join(p, leaf, 'README.md'), README + '\n参考 [规则](../../AGENTS.md#4-流程引导)。\n');
  const r = run(p);
  assert.equal(r.code, 0, r.text);
}));

test('验收脚本超时明确提示超时（即使已有标准输出），且支持 verifyTimeoutMs 校验', () => fixture(p => {
  edit(p, leaf + '/module.json', d => { d.verify = 'verify.mjs'; d.verifyTimeoutMs = 0; });
  writeFileSync(join(p, leaf, 'verify.mjs'), 'process.exit(0);');
  bad(p, /verifyTimeoutMs 须为正整数毫秒/);

  edit(p, leaf + '/module.json', d => { d.verify = 'verify.mjs'; d.verifyTimeoutMs = 150; });
  writeFileSync(join(p, leaf, 'verify.mjs'), 'console.log("已跑完部分测试"); setTimeout(() => {}, 5000);');
  const r = run(p, ['--verify']);
  assert.notEqual(r.code, 0, r.text);
  assert.match(r.text, /验收脚本超时（超过 150ms）/);
  assert.match(r.text, /已跑完部分测试/);
}));

test('checkIgnore 可跳过运行产出目录的文档与链接检查，构建目录默认跳过', () => fixture(p => {
  mkdirSync(join(p, 'dist'), { recursive: true });
  writeFileSync(join(p, 'dist/generated.md'), '### 构建产出的无一级标题文档\n');
  mkdirSync(join(p, 'outputs/nested'), { recursive: true });
  writeFileSync(join(p, 'outputs/nested/raw.md'), '### 无一级标题且有 [断链](missing.md)\n');
  edit(p, 'module.json', m => { m.rootFiles = ['outputs']; });
  bad(p, /一级标题.*outputs\/nested\/raw\.md/);

  edit(p, 'module.json', m => { m.checkIgnore = ['outputs']; });
  const ok = run(p);
  assert.equal(ok.code, 0, ok.text);

  edit(p, 'module.json', m => { m.checkIgnore = ['../outside']; });
  bad(p, /checkIgnore 项须为项目内的相对路径/);
}));

test('全项目 Markdown 章节统一要求分层连续编号，缺编号、错级、跳号或归属错位均拒绝', () => fixture(p => {
  mkdirSync(join(p, leaf, 'implementation'), { recursive: true });
  const doc = join(p, leaf, 'implementation/guide.md');

  // 正常分层连续编号
  writeFileSync(doc, '# 操作规范\n\n## 1 总则\n\n### 1.1 目标\n\n### 1.2 范围\n\n#### 1.2.1 适用对象\n\n## 2 执行\n\n### 2.1 步骤\n\n内容。\n');
  assert.equal(run(p).code, 0);

  // 无二级章节的短文档直接通过（不强迫硬凑子标题）
  writeFileSync(doc, '# 简短说明\n\n- 只有要点，没有二级标题。\n');
  assert.equal(run(p).code, 0);

  // 缺少编号报错
  writeFileSync(doc, '# 操作规范\n\n## 总则\n\n内容。\n');
  bad(p, /章节标题须使用分层编号/);

  // 跳号报错
  writeFileSync(doc, '# 操作规范\n\n## 1 总则\n\n## 3 执行\n\n内容。\n');
  bad(p, /章节编号不连续或归属不一致.*期望 2/);

  // 归属错位报错
  writeFileSync(doc, '# 操作规范\n\n## 1 总则\n\n### 2.1 错位\n\n内容。\n');
  bad(p, /章节编号不连续或归属不一致.*期望 1\.1/);

  // 编号层级与标题级别不一致报错
  writeFileSync(doc, '# 操作规范\n\n## 1.1 错级\n\n内容。\n');
  bad(p, /章节编号层级与标题级别不一致/);
}));

test('文档每节直属正文显示宽度超过 200 报错，拆分子标题或剔除代码块/表格后通过', () => fixture(p => {
  mkdirSync(join(p, leaf, 'implementation'), { recursive: true });
  const doc = join(p, leaf, 'implementation/long.md');
  const body202 = '测'.repeat(101);

  // 单节超限（101 个汉字 = 202 宽度）拒绝
  writeFileSync(doc, `# 长文档\n\n## 1 正文\n\n${body202}\n`);
  bad(p, /章节直属正文显示宽度超出 200.*宽度为 202/);

  // 拆分为两个子节后各自 ≤ 200 宽度通过
  writeFileSync(doc, `# 长文档\n\n## 1 正文\n\n### 1.1 前半\n\n${'测'.repeat(60)}\n\n### 1.2 后半\n\n${'测'.repeat(41)}\n`);
  assert.equal(run(p).code, 0);

  // 代码块、表格、图片、链接 URL 不计入显示宽度；中文与全角算 2，英文/数字/半角标点算 1
  const bigCode = '```js\n' + 'const x = 1;\n'.repeat(200) + '```\n';
  const bigTable = '| 列一 | 列二 |\n| --- | --- |\n' + '| 表格内容不计宽度 | 表格内容不计宽度 |\n'.repeat(50);
  // 80*2 + 4*2(，。！？) + 2*2(链接) + 20(alpha-betafoo_bar123) = 192 <= 200
  writeFileSync(doc, `# 混合文档\n\n## 1 说明\n\n${'测'.repeat(80)}，。！？[链接](https://example.com/${'a'.repeat(200)}) ![图](https://example.com/img.png) alpha-beta foo_bar 123\n\n${bigCode}\n${bigTable}`);
  const mixed = run(p);
  assert.equal(mixed.code, 0, mixed.text);
}));
