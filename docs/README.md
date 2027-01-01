# RFY Net 知识库

第一次接手项目，先读[前后端开发指南](ARCHITECTURE.md)，再按问题查下面的资料。运行命令默认在仓库根目录执行。

## 按任务查资料

| 要做的事 | 先看 | 验证或补充 |
| --- | --- | --- |
| 拆分卡片能力、判断对象和结算依赖 | [卡文拆分规范与实例](features/effects/effect-parsing.md) | [效果文本解析 Skill](../.agents/skills/rfy-effect-parser/SKILL.md) |
| 查 DJ 卡效自动化 | [DJ 逐卡清单与已确认逻辑](features/effects/dj-review.md) | 按实体、印刷号及 QA 核查 |
| 查 TH 卡文与裁定 | [TH 符号修正与已确认逻辑](features/effects/th-review.md) | [逐卡原文与处理](features/effects/th-sources.md) · 已接入，含 ReCombo 判定示例 |
| 制作卡效脚本或接入整个系列 | [卡牌效果自动化流程](features/effects/automation-workflow.md) | [脚本制作 Skill](../.agents/skills/rfy-effect-automation/SKILL.md) · [Cursor 与 Codex 调用](features/effects/effect-parsing.md#调用项目技能) |
| 查全卡池效果或安排引擎开发 | [引擎 TODO](features/effects/engine-todo.md) · [模板与操作统计](features/effects/effect-summary.md) | [逐卡明细](features/effects/effect-map.jsonl) · `npm run effects:audit` |
| 准备邀请测试、部署和回滚 | [Alpha 0.1 上线清单](LAUNCH-TODO.md) | [回归清单](REGRESSION.md) |
| 启动和发布 | [项目说明](../README.md) | [客户端资源](../client/README.md) · [服务端配置](../server/README.md) |
| 打开开发者后台 | [服务端后台](../server/README.md) | 只启动服务端，访问 API 地址的 `/admin/` |
| 改登录、页面或组卡器 | [前后端开发指南](ARCHITECTURE.md) | [构筑规则](../server/rules/deck-construction.md) · [两端一致性](../tools/deck-parity.test.ts) |
| 改建房、邀请、断线、历史 | [房间协议](../server/README.md) | [消息类型](../packages/contracts/index.ts) · [双人流程](../tools/room-flow.ts) |
| 改开局、战斗、对战盘 | [基础玩法验收](MVP.md) | [对局开发 Skill](skills/rfy-practice/SKILL.md) · [回归清单](REGRESSION.md) |
| 查 VA 卡效 | [接入范围](features/effects/va-plan.md) · [实现](features/effects/implementation.md) · [验收](features/effects/testing.md) · [逐卡索引](features/effects/va-index.md) | [规则摘要](../server/rules/rules-core.md) · [卡号 QA](../server/rules/card-qa-index.md) · [裁定原文](../server/rules/card-qa.md) |
| 评估另一系列 | [卡效设计](features/effects/design.md) · [模板候选](features/effects/template-index.md) | [实体映射与待复核文本](features/effects/template-candidates.json) |
| 查开发规范 | [项目约定](../AGENTS.md) | [UI 参考](Rebirth-UI.html) · [回归清单](REGRESSION.md) |

## 怎样判断资料是否仍适用

- **现行实现**以对应源码、共享类型和回归用例为准。当前入口统一在房间里，网页保留 `practice.ts` 文件名。服务端对局编排在 `match.ts`。
- **验收记录**描述指定范围。基础玩法文档记录无专项卡效的行为，VA 专项另查逐卡资料。自动化覆盖入口不代表每条裁定已验收。
- **规划与历史**见[迁移方案](MIGRATION.md)和[早期路线图](../PLAN.md)。M0–M4 与开发者后台的实施记录在迁移方案顶部。[M5 模板扩展](features/effects/va-index.md)已迁移 4 组闪光，DJ 已另行接入，AG 样例仅用于测试。开发者后台已接入；生产发布和排位仍属后续。[旧项目检查](PROJECT-REVIEW.md)与 [V1 设计存档](archive/effects/design-v1-2026-12-30.md)只供追溯。

## 怎样维护知识库

1. 改目录、命令或配置，更新开发指南和对应 README。改消息或数据结构，同步协议、两端类型、历史数据兼容说明和测试。
2. 改玩法，写清已验证的条件与例外。涉及裁定时保留印刷卡号、QA 编号和可复现局面。更新实际受影响的专项文档与回归清单。
3. `node tools/effect-inventory.ts` 会重写候选索引和 JSON。只在更新统计时运行并审查差异。卡池快照使用另一套校验，见[项目说明](../README.md)。
4. 改文档后检查相对链接、命令、UI 文案和状态标签。仓库采用中文主题文档，可运行 `py -3 .agents/skills/game-docs/scripts/check_docs.py docs --gdd ARCHITECTURE.md` 检查链接。缺少英文功能索引的 NOTE 不影响结果。
