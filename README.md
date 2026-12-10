# project-framework

人与 AI 协作的轻量项目框架与命令行工具：把复杂的事情简单化，把简单的事情流程化。核心是**引擎与业务分离**：检查、调度、恢复、画布独立运行，业务项目只保留模块、连接与精简规则。

## 1 安装与使用

### 1.1 安装

需要 Node.js 18+，零外部依赖。

```bash
# 在本仓库根目录链接全局命令 pf
npm link
```

也可以不安装，直接运行 `node <本仓库路径>/bin/pf.mjs <命令>`。

### 1.2 常用命令

```bash
pf init my-project        # 用精简骨架初始化新项目
cd my-project && git init
pf sync --dry-run         # 预览待同步的框架规则与内置模块（去掉 --dry-run 执行同步）
pf check                  # 检查结构、连接、本地链接与文档标题层级
pf check --verify         # 结构检查 + 运行各模块 verify 验收脚本
pf check --tree           # 打印模块清单
pf plan                   # 查看正式执行计划
pf run input.json         # 按正式连接运行原生程序项目
pf canvas                 # 打开本地画布（查看结构或在草稿中试改）
```

## 2 仓库结构

| 目录或文件 | 用途 |
| --- | --- |
| `bin/pf.mjs` | 统一命令行入口 |
| `lib/` | 独立框架引擎（`structure.mjs`、`check.mjs`、`run.mjs`、`workflow.mjs`、`canvas/`） |
| `template/` | 新项目骨架（规则、空骨架及项目自检、流程引导、框架反馈三个内置模块） |
| `examples/` | 参考示例（如 AI 本体示例 `examples/ai_example/`） |
| `tests/` | 框架自动化测试，运行 `npm test` |
| `scripts/` | 发版验收脚本，运行 `npm run release:check` |
| `RELEASE.md` | [发版验收标准](RELEASE.md)与改动分流规则 |

## 3 程序接入执行与流程引导

### 3.1 调度示例

在代码或智能体宿主中，可直接引入本包进行统一调度（原生 `.mjs` 程序模块自动在独立 Worker 中运行；AI 模块通过 `executeAI` 接入，框架不内置模型账号）：

```javascript
import { executionPlan, runProject } from 'project-framework';

const plan = executionPlan(projectDir);
const result = await runProject(projectDir, inputs, {
  expectedVersion: plan.version,
  taskDirectory: `${projectDir}/workspace/task-01`, // 启用暂停恢复或确认时必填
  executeAI: async ({ prompt, values, outputs, directory }) => {
    return yourAgent({ prompt, values, outputs, directory });
  },
});
```

### 3.2 确认与恢复

在组合 `module.json` 配 `"guidance"`（`mode` 为 `none`/`key`/`all` 及 `checkpoints`）。到达确认点返 `{ status: 'waiting', pending }`；获决定后带 `resume: true` 与 `decision`（`approve`/`revise`、`token`、可选 `inputs`）恢复。

### 3.3 条件、回路与版本保护

连线含 `when` 时传入 `evaluateWhen`；存在反馈回路时在 `connections.json` 写 `stop` 并传入 `shouldStop`。每次接力前后自动校验正式文件版本，中途变化立即停止。画布用法见[画布说明](lib/canvas/README.md)。

### 3.4 组合引用共享模块

在组合的 `connections.json` 登记引用，连线用引用的 `id`。各引用使用各自连线提供的输入。引用可指向项目内任意独立模块。

```json
{
  "references": [{ "id": "save_report", "target": "shared_storage" }],
  "connections": [
    {
      "from": { "module": "$self", "port": "report" },
      "to": { "module": "save_report", "port": "data" },
      "info": "传入待保存的报告"
    },
    {
      "from": { "module": "save_report", "port": "path" },
      "to": { "module": "$self", "port": "result" },
      "info": "交付已保存的报告路径"
    }
  ]
}
```

#### 3.4.1 标识与执行

引用、实体模块和独立输入输出节点共用唯一标识。执行上下文的 `id` 和 `directory` 指向原模块，`referenceId` 标记本次从哪个引用进入。
