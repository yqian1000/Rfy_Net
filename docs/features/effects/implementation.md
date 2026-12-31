# 卡效实现与恢复

迁移前整理基线 `6b104dc9` · [设计](design.md) · [验收](testing.md) · [VA 逐卡索引](va-index.md)

## 一次发动怎样执行

1. [game.ts](../../../server/src/game.ts) 的 `createGame` 检查双方全部非伙伴卡是否命中 [va-catalog.ts](../../../server/src/va-catalog.ts) 的 `isVA`。新局保留 `va` 标记。印刷卡号用于查表，实体编号用于复用对应效果。
2. `choices` 在主阶段与战斗阶段调用 [va.ts](../../../server/src/va.ts) 的 `extras` 追加合法发动入口。已有等待项时，决策方从当前答案列表选择。`act` 确认版本、行动方、行动和支付。VA 对局的 `open` 与 `bonus` 仍走基础流程。
3. [效果引擎](../../../server/src/effect-engine.ts) 用 beginCommand 建立可重算的命令，nextTrigger 按行动方优先挑选能力，resolveAbility 处理次数、确认、发动帧和取消，再由 EffectRegistry 按键执行步骤。[VA 效果表](../../../server/src/va-effects.ts) 定义能力、触发区域、阻挡、取消和持续条件。[选择器](../../../server/src/effect-selectors.ts) 负责实体匹配及读取原文。
4. [match.ts](../../../server/src/match.ts) 负责推进和按座位投影。检查 `view`、`snapshot`、`relativeTarget` 以及 [board.ts](../../../client/public/board.ts) 的帧类型。网页的 [practice.ts](../../../client/public/practice.ts) 提交选择，[motion.ts](../../../client/public/motion.ts) 表现已发生的变化。

## 为什么刷新后还能继续选择

`pending.base` 保存这一轮结算开始前的局面，`a` 保留起始行动，`keys` 保留支付实例，`answers` 保留先前答案下标。`ask` 需要新答案时暂停，保存提示、候选及决策方。下一次提交时从起点重新推进，跳过已经表现过的步骤。

改动候选排序、随机调用或触发顺序时，必须对比恢复前后的动作和局面。重算依赖顺序，单看最终手牌数量可能漏掉对象错误。对局层另有按命令重放的终局校验，见[归档实现](../../../server/src/archive.ts)。

## 专项与通用方案的边界

VA 当前使用显式注册。新卡先核对触发、区域、费用、对象、决策方、可选性、持续时间和离场处理。[统计工具](../../../tools/effect-inventory.ts) 生成的[模板候选](template-index.md)只说明规范化文本达到跨标题重复门槛。通用时机表和其他系列接入仍需独立实现与裁定验证。

## 引擎接入边界

只在原有 VA 准入条件下运行。109 个结算键包括 52 个闪光（s 前缀）、25 个起动（a 前缀）和 32 个自动能力。B002 的第二个自动能力用 2b，B057 在休息室用 a57w。伙伴和成长标记无需额外结算键。能力键按结算入口计数，不等于实体数。跨系列模板统计不参与运行时查找。

- 简单效果组合 effects 和 when。B003 先按名称种类加攻防，再检查移除条件。B048 弃成员成功才抽牌，并按抽牌后的休息室计算修正。B002 首攻支援后用 stand 重置自身。特殊效果如 B094 的魂闪光在同一注册表用自定义步骤，保留原始能力来源。
- VA 适配层负责从移动、阶段和战斗产生事件，并提供区域移动、登场、保护、响应与胜负检查。引擎提供选择、支付、公开、抽取目标、修正与顺序执行。持续效果由 collectAuras 统一给出来源及修正，供 refresh 和 continuousKeys 使用。零数值持续规则的实际限制仍在对应规则点生效。
- 注册重复键或执行未知键会报错。等待点仅保存可序列化的原始命令和答案，不保存函数。保留旧 prompts 和 fieldPrompts 行为。修改步骤顺序前检查旧答案是否仍对应同一候选，尤其是复制闪光、可选费用和多次选取。
- 回归执行 node --test server/test/effect-engine.test.ts server/test/va.test.ts。迁移时对照原版 80 局固定种子，逐步比较合法动作和状态序列摘要相同。该检查用于行为对照，逐卡官方裁定仍见专项验收。
