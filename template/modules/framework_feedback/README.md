# 框架反馈

- [检查标准](VALIDATION.md)、[智能体操作指引](implementation/instructions.md)。

## 1 职责

将框架通用问题整理为可公开 GitHub Issue 反馈给框架仓库；项目自身问题归该项目。对话说“反馈框架问题”或用[反馈表单](https://github.com/Numberreport/project-framework/issues/new?template=framework-feedback.yml)触发，由当前智能体用已登录 GitHub 工具执行，不内置账号或自动上报。

## 2 输入

接收 feedback：一项通用框架问题或建议，至少包含遇到的情况和发生位置。须核对本模块配置与本次指令的授权范围，内容不得含账号、密钥、个人信息、项目路径、业务数据或其他项目隐私。

```interfaces
[{ "name": "feedback", "description": "一项通用框架的问题或建议" }]
```

## 3 输出

交付 result（以下之一）；正文统一五项：遇到的情况、问题位置、修改建议、影响文件、是否临时变通。

| 状态 | 交付内容 |
| --- | --- |
| 已提交 | Issue 链接 |
| 已有反馈 | 对应 Issue 链接与一句说明 |
| 待确认 | 待公开标题与正文（仅在当前对话展示，不存文件），等用户确认 |
| 没做成时 | 原因与当前状态 |

```interfaces
[{ "name": "result", "description": "反馈处理结果：链接、草稿或原因" }]
```

## 4 处理流程

归类判断、去隐私、查重、自查、提交，具体步骤见[智能体操作指引](implementation/instructions.md)。本模块只反馈问题，不修框架、不改规则、不评论、不关闭 Issue。

## 5 没完成时

- 授权不清、隐私去不干净、工具不可用或查重失败：先问或只交草稿和原因，不报成功。
- 提交超时、连接中断或结果不明：记为待确认并核查是否已创建，不盲目重试。
