# 开发地图

2026-12-30 · [玩法基线](MVP.md) · [验证](REGRESSION.md) · [启动与数据](../README.md)

## 按问题定位

| 问题 | 首先检查 | 联动范围 |
| --- | --- | --- |
| 登录、身份、数据保存 | [HTTP 入口](../server/src/main.ts)、[SQLite](../server/src/store.ts) | [网页请求](../client/public/api.js)、[登录](../client/src/Auth.tsx) |
| 导入、卡组或卡片字段 | [卡组服务](../server/src/decks.ts)、[DeckLog](../server/src/decklog.ts)、[特征](../server/src/attributes.ts) | 构筑校验由[共享包](../packages/deck-rules/index.ts)提供。保存与准入由服务端复核。 |
| 首页、组卡器和样式 | [页面](../client/src/Arena.tsx)、[组卡器](../client/src/Editor.tsx)、[入口素材](../client/public/arena.js)、[theme.css](../client/public/theme.css) | 新增静态资源检查 [dev.js](../client/web/dev.js) 路由和内容类型。 |
| 动作不合法、伤害或胜负异常 | [game.ts](../server/src/game.ts) | 从 choices、act 和测试局面入手，检查 bot、view 及结算顺序。 |
| 刷新丢进度、机器人卡住 | [房间](../server/src/rooms.ts)、[对局](../server/src/match.ts) | 请求版本、行动方、机器人循环、存档与隐藏信息。 |
| 菜单、拖动、高亮、动画 | [网页 practice.js](../client/public/practice.js)、[drag.js](../client/public/drag.js) | [motion.js](../client/public/motion.js) 播放事件帧，[arena.css](../client/public/arena.css) 控制场地。 |

## 一次行动如何推进

1. 用户点击或拖拽。网页从最新快照的 actions 找行动下标，提交对局 id、version、index 和可选 payment。请求示例见[房间接口](../server/README.md)。
2. 服务端根据登录身份与座位从 rooms 表取回完整状态。act 校验版本、行动方及当前合法列表，先确认费用，再横置与结算。随机数由状态内的 seed 推进，测试可固定种子。认输走独立的 concede。
3. emit 通过 view 复制单方中间帧。电脑行动期间连续调用 bot 和 act，直至交还玩家或结束。因此一次请求可能跨越多个版本和回合。最后保存完整状态并返回玩家快照和 frames。
4. 网页按序播放帧，播放时锁定提交，结束后使用最终快照。刷新直接读取已保存的结果。events 是最近 40 条文字记录，frames 只随本次请求返回，均不足以重建整局。

## 容易混淆的标识和时机

- 构筑持久化使用 cardNumber 和数量。对局实例用 key，同卡多份不能合并支付。slot 的 -1 表示前排，0 至 2 表示后排。行动下标仅在当前快照有效。
- openingOrder 公布先后攻。bonus 时双方 Entry 均隐藏。charge 后依次为 openingDraw、openingReveal、turn、draw、step。旧存档若在 bonus 前已发手牌不可重复发牌，见 [game.test.js](../server/test/game.test.js)。
- attack 或 pa 帧已经包含伤害，网页保留碰撞前数值直至命中。击倒后有 retire，随后可能反复出现 reveal 和 set。调整事件顺序时同步检查动效对相邻帧的判断。
- 对方手牌与双方牌库仅传数量。非伙伴能量对拥有者带 covered，对旁观该牌的对手仅传 rest。卡片详情包括可见身份、候选与公开发动帧。新增字段要同时审查快照、中间帧、日志和详情。

## 下一步的设计约束

房间使用 Colyseus。match.ts 按连接分别转换座位、动画和结果，玩家永远从己方视角操作。archive.ts 对终局按命令重放进行校验。当前 version 是行动版本，不能当作存档结构版本。

纯 VA 主卡新局已经接入 [VA 专项](../server/src/va.js)。继续接入其他卡效时，建议先写一张卡的触发条件、费用、目标、选择方、可否跳过、结算顺序和失败处理。等待选择时把可恢复的数据保存在对局状态中，让合法行动与机器人使用同一入口。不要把回调函数、DOM 或计时器存入状态。以上为设计建议，尚未实现。
