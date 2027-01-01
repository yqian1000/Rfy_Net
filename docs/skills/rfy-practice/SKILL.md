---
name: rfy-practice
description: 维护 RFY Net 的 Colyseus 房间、单机测试、双人对战、卡效、对战盘、重连与终局归档。纯登录、独立组卡器和卡图维护按原路由处理。
---

# 房间与对局开发

从仓库根目录工作。按 [AGENTS.md](../../../AGENTS.md) 先读 router，再根据任务查[开发指南](../../ARCHITECTURE.md)、[房间协议](../../../server/README.md)和[回归清单](../../REGRESSION.md)。保留本 Skill 路径，方便已有入口继续引用。

## 先确定可复现局面

记录模式、真实座位、视角、行动方、阶段、版本、动作和预期。固定规则测试的种子与起始局面。涉及卡效时先用印刷卡号查 [QA 索引](../../../server/rules/card-qa-index.md)、[裁定](../../../server/rules/card-qa.md)和[规则摘要](../../../server/rules/rules-core.md)。区分[基础玩法](../../MVP.md)、[已接入 VA](../../features/effects/va-plan.md)、[已接入 DJ](../../features/effects/dj-review.md)和待复核候选。

## 按变更选择入口

解析卡文、拆分能力或复核对象限制与结算依赖时，使用[工作区效果文本拆分技能](../../../.agents/skills/rfy-effect-parser/SKILL.md)。已读取的入口无需重复加载。

制作或修改自动化效果脚本、模板、实卡绑定时，使用[工作区卡效自动化技能](../../../.agents/skills/rfy-effect-automation/SKILL.md)。方案中未确定的流程先问用户。若要在效果处理引擎上增加新的处理内容，先向用户确认增加内容、修改内容以及效果来源卡片。完成后逐项汇总结算流程供用户检查。

| 变更 | 从哪里改 | 至少核对什么 |
| --- | --- | --- |
| 大厅、邀请、配座 | `client/src/Rooms.tsx`、`server/src/rooms.ts`、`packages/contracts/index.ts` | 两个独立会话，公开与邀请房，满座、本人重入、断线与过期凭证 |
| 准备与准入 | `server/src/decks.ts` 的 `practiceDeck`、共享 `deck-rules` | 草稿能保存，准备要求完整有效且版本一致。锁定卡组不随编辑漂移 |
| 开局、支付、伤害、胜负 | `server/src/game.ts` 和 `server/test/game.test.ts` | `choices` 与 `act` 一致。拒绝越权、过期版本、重复或非法支付，原局面不变 |
| DJ 效果 | `server/src/dj-bindings.ts`、`dj-catalog.ts`、`dj-effects.ts`、`server/test/dj.test.ts` | 核对印刷号、团体本领与联动，保留 D1～D3，验证等待和对战 |
| VA 效果 | `server/src/va-catalog.ts`、`va.ts`、`server/test/va.test.ts` | 触发与未触发、可选与必做、支付、目标、取消、响应、机器人。每个等待点做 JSON 往返 |
| 推进、可见性、归档 | `server/src/match.ts`、`archive.ts`、`rooms.ts` | 真实座位与相对视角、请求去重、终局重放、旧档兼容和历史访问权限 |
| 对战盘与动效 | `client/public/board.ts`、`practice.ts`、`drag.ts`、`motion.ts` | 点击拖拽选择同一动作，播放中锁定提交，卸载清理，桌面、手机双方向和减少动态效果 |

## 实现约束

- 玩家联调走大厅创建 `cpu` 或 `duel` 房。规则单测可直接构造局面。旧 `/api/practice` 已下线，不增加独立练习入口。
- 服务端从会话确定座位。消息使用 `requestId`，行动使用对局 ID、版本和当前合法列表下标。只重发相同载荷。新增字段同时检查 `snapshot`、帧、候选、详情、日志与历史中是否泄露手牌或盖牌。
- 选择状态要能序列化，恢复后不能重复扣费、触发或代替人类决策。对局不依赖浏览器计时器。改结算顺序时验证 `pending` 的旧答案、固定种子与归档重放。
- 前端保留稳定实例键和红蓝场地。沿用 [UI 约定](../../../AGENTS.md)。新源码用 TS 或 TSX，浏览器用构建产物。

## 验证和交付

先跑受影响的定向用例。规则或协议改动运行 `npm run build` 和 `npm test`。房间联调用 `npm run test:room`，含组卡和单机网页用 `npm run test:ui`，VA 专项用 `node tools/va-accept.ts`。范围和例外见[回归清单](../../REGRESSION.md)。

同步受影响的文档，报告实际验证、未覆盖项和兼容性风险。复现资料使用测试账号与匿名局面。未受委托不提交、不推送、不重写卡池快照。
