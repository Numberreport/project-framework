# AI 本体示例

供复制的目录结构，非可运行模块；写法见[开发底线](../../template/AGENTS.md#3-开发底线)与[核心结构](../../template/AGENTS.md#1-核心结构)。将 `implementation/` 复制到模块目录，登记 `implementation/prompt.md` 并替换方括号内容：

| 文件 | 用途 |
| --- | --- |
| [主提示词](implementation/prompt.md) | 判断该用哪种处理方式 |
| [情况一](implementation/情况一/处理方式.md)、[情况二](implementation/情况二/处理方式.md) | 各自处理方式与资料用法 |
| [公共资料](implementation/公共资料/资料.md) | 多情况共用资料 |

## 1 职责

[填写模块负责的工作。]

## 2 输入

[填写所需输入和接口。]

## 3 输出

[填写交付结果和接口。]

## 4 处理流程

从[主提示词](implementation/prompt.md)开始，按条件读取对应情况的处理方式。

## 5 没完成时

[填写何时停止、如何说明问题及需要用户补充什么。]
