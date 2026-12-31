# 卡效实现与恢复

整理基线 `6b104dc9` · [设计](design.md) · [验收](testing.md) · [VA 逐卡索引](va-index.md)

## 一次发动怎样执行

1. [game.ts](../../../server/src/game.ts) 的 `createGame` 检查双方全部非伙伴卡是否命中 [va-catalog.ts](../../../server/src/va-catalog.ts) 的 `isVA`。新局保留 `va` 标记。印刷卡号用于查表，实体编号用于复用对应效果。
2. `choices` 在主阶段与战斗阶段调用 [va.ts](../../../server/src/va.ts) 的 `extras` 追加合法发动入口。已有等待项时，决策方从当前答案列表选择。`act` 确认版本、行动方、行动和支付。VA 对局的 `open` 与 `bonus` 仍走基础流程。
3. `resolve` 执行具体结算。查某张卡时先找实体编号对应的短编号，再查区域、时机和 `run` 分支。持续修正另看 `refresh` 与 `continuousKeys`。同一张卡在不同区域可以有不同能力。
4. [match.ts](../../../server/src/match.ts) 负责推进和按座位投影。检查 `view`、`snapshot`、`relativeTarget` 以及 [board.ts](../../../client/public/board.ts) 的帧类型。网页的 [practice.ts](../../../client/public/practice.ts) 提交选择，[motion.ts](../../../client/public/motion.ts) 表现已发生的变化。

## 为什么刷新后还能继续选择

`pending.base` 保存这一轮结算开始前的局面，`a` 保留起始行动，`keys` 保留支付实例，`answers` 保留先前答案下标。`ask` 需要新答案时暂停，保存提示、候选及决策方。下一次提交时从起点重新推进，跳过已经表现过的步骤。

改动候选排序、随机调用或触发顺序时，必须对比恢复前后的动作和局面。重算依赖顺序，单看最终手牌数量可能漏掉对象错误。对局层另有按命令重放的终局校验，见[归档实现](../../../server/src/archive.ts)。

## 专项与通用方案的边界

当前 VA 通过显式 TypeScript 分支执行。新卡先核对触发、区域、费用、对象、决策方、可选性、持续时间和离场处理。[统计工具](../../../tools/effect-inventory.ts) 生成的[模板候选](template-index.md)只说明规范化文本达到跨标题重复门槛。通用时机表和其他系列接入仍需独立实现与裁定验证。
