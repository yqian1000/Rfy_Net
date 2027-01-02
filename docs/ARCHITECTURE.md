# RFY Net 前后端开发指南

以 `6b104dc9` 为整理基线 · [知识库](README.md) · [房间协议](../server/README.md) · [回归清单](REGRESSION.md)

## 01　先跑通一局

RFY Net 是网页卡牌对战项目。玩家登录后可以构筑卡组、创建房间、邀请对手或和电脑测试。网页展示可执行的操作，服务端决定每一步是否合法、怎样结算、双方各能看到什么。

### 从空环境到第一局

1. 安装 Node.js 24，在仓库根目录执行 `npm ci`。前后端共用 npm 工作区和根锁文件。
2. 打开两个终端，先运行 `npm run demo -w server`，再运行 `npm run demo -w client`。浏览器访问 http://localhost:5290/ 。
3. 登录后进入「卡组构筑」，选择 VA、DJ 或 TH，保存完整卡组。封面取费用最高的卡，同费取构筑中靠前的卡。可导入 DeckLog 公开代码 `1HVV7Q` 作为 VA 示例。在线导入依赖外站和本机浏览器，手动组卡也可开局。
4. 进入「比赛」→「单机测试」直接进入电脑房，或选择「匹配模式」等待另一位在线玩家，切换页面取消匹配。选卡组，点击「开始测试」。电脑使用同一构筑，双方独立洗牌。
5. 准备完成后双方各选一张费用不超过 2 的角色盖放为初始参赛卡，后攻确认伙伴充能。刷新或关闭网页仅断开连接，可由原链接或「比赛 → 对局接入」重连双人房。认输后从「对局记录」查看已结束对局。

| 启动方式 | 网页 / API 端口 | 数据 |
| --- | --- | --- |
| 在根目录用两个终端执行上述 demo 命令 | 5290 / 5291 | demo.sqlite |
| 双击 Start-Server.cmd 和 Start-Client.cmd，均选择 1 | 5390 / 5391 | demo.sqlite |
| 任一批处理选择 3，或运行 `npm run test:phone` | HTTPS 网关转发至 5492 / 5491 | 临时内存数据库 |
| `npm start -w server` 与 `npm start -w client` | 5173 / 5180 | rfy.sqlite |

两种体验方式共用数据库。双人测试用不同邮箱账号和独立浏览器会话。本机体验登录共用同一账号。跨设备邀请还需要双方都能访问的网站、API 和 WebSocket。

开发者后台不依赖玩家客户端，也不使用体验玩家账号。只启动服务端后，打开 API 同源地址下的 `/admin/`：体验命令行是 http://localhost:5291/admin/ ，Windows 体验是 http://localhost:5391/admin/ ，常规模式是 http://localhost:5180/admin/ 。最高权限管理者的账号和密码写在 `server/admin.json`。未放置该文件时，体验模式默认账号是 `admin` / `rfy-admin`。最高权限管理者可创建子级管理者；子级管理者不能删除用户或清空数据。`RFY_ADMIN=off` 时关闭后台页面和接口。

### 先理解目录

| 目录 | 职责 | 先看这里 |
| --- | --- | --- |
| client | React 页面、请求、对战盘、动效 | [main.tsx](../client/src/main.tsx) → [Arena.tsx](../client/src/Arena.tsx) |
| admin | 独立的开发者后台页面，由服务端提供 | [main.tsx](../admin/src/main.tsx) |
| server | HTTP、身份、房间、规则、持久化、后台接口 | [main.ts](../server/src/main.ts) → [admin.ts](../server/src/admin.ts) |
| packages | 两端共享的消息、卡组数据和构筑校验 | [contracts](../packages/contracts/index.ts) · [deck-rules](../packages/deck-rules/index.ts) |
| tools | 跨端回归、浏览器验收、卡效统计 | [房间脚本](../tools/room-flow.ts) · [浏览器测试](../tools/ui-smoke.ts) |

## 02　前端怎样组织页面

首页「个人资料」或右上角头像可修改昵称与预设头像。登录后通过 PUT /api/profile 提交 username 和 avatar。服务端 [profile.ts](../server/src/profile.ts) 规范化昵称并检查中英日词表。已有房间保留入座时的名字。比赛页「创建房间」内可勾选「私密房间」，「对局接入」支持 12 位房间号及邀请链接。

React 管理登录、导航、编辑和房间连接。进入对局后，React 提供挂载节点，现有对战盘在节点内更新 DOM。游戏状态来自服务端，选中、预览、菜单和播放进度留在浏览器。

### 按页面找代码

| 用户看到的内容 | 入口 | 修改时一起检查 |
| --- | --- | --- |
| 登录、退出、身份恢复 | [Auth.tsx](../client/src/Auth.tsx) | [api.ts](../client/public/api.ts) 携带会话，[config.ts](../client/public/config.ts) 选择 API 地址 |
| 首页、卡组列表、导航 | [Arena.tsx](../client/src/Arena.tsx) | [arena.ts](../client/public/arena.ts) 的展示卡组、编辑离开保护、提示 |
| 筛选、增减和保存卡片 | [Editor.tsx](../client/src/Editor.tsx) | [visuals.tsx](../client/src/visuals.tsx) 和共享构筑规则 |
| 大厅、创建、入房、记录 | [Rooms.tsx](../client/src/Rooms.tsx) | Lobby、Create、Table、Board、History 负责各自的页面或连接 |
| 卡面、支付、目标选择 | [practice.ts](../client/public/practice.ts) | [board.ts](../client/public/board.ts) 描述视图，[drag.ts](../client/public/drag.ts) 绑定拖动 |
| 补位、攻击、数值变化 | [motion.ts](../client/public/motion.ts) | [arena.css](../client/public/arena.css) 控制场地，[theme.css](../client/public/theme.css) 提供公共样式 |

### 从一次点击追到画面更新

1. `Table` 负责连接和收发。`Board` 把初始局面、发送函数和后续推送交给 `practice`。卸载时清理订阅和事件，避免一键触发两次。
2. `practice` 根据当前 `actions` 生成入口。点击与拖拽选中同一合法动作。需要支付时，玩家选择具体卡片的 `key`，确认前允许取消。
3. 收到快照后，按顺序播放 `frames`。播放期间锁定提交，新推送排队处理。播放结束以最终快照为准，断线重连无需重播动画。
4. 例如攻击帧已包含伤害，画面保留旧值直到命中。若 DEF 提前变化或重复扣减，先对比快照与 `motion.ts` 的播放顺序。

新房间从已确定先后的快照开始，旧局保留 `openingOrder`。开局排查可沿后攻选择 → `charge` → `openingDraw` → `openingReveal` → `turn` → `draw` → `step` 检查。后攻选择时双方起始角色仍隐藏。击倒后看 `retire`，补位可能连续出现 `reveal` 与 `set`。

### 构建和发布

[开发服务器](../client/web/dev.ts) 启动时运行 [Vite 构建](../client/vite.config.ts)。发布 `client/dist` 中的 HTML、主包和独立卡图索引，并按[客户端说明](../client/README.md)提供静态资源。新增资源要同时检查开发服务器的路径白名单。修改 API 地址后重新构建。

## 03　后端怎样处理业务

Node.js 24 直接运行 TypeScript。内置 HTTP 服务和 Colyseus WebSocket 共用 API 端口。SQLite 持久化账号、卡组、房间和记录。当前采用单进程部署，在线连接保存在进程内。

### 一套卡组经过两次检查

| 环节 | 服务端职责 | 常见问题 |
| --- | --- | --- |
| 登录 | [main.ts](../server/src/main.ts) 分发请求，[email.ts](../server/src/email.ts)、[oauth.ts](../server/src/oauth.ts) 和 [store.ts](../server/src/store.ts) 处理身份与会话 | 双人测试是否误用同一账号 |
| 选卡与导入 | [decks.ts](../server/src/decks.ts) 组织卡池，[pool.ts](../server/src/pool.ts) 判断归属，[decklog.ts](../server/src/decklog.ts) 解析导入 | 检查标题映射、跨系列伙伴和实际印刷编号 |
| 保存 | 前后端复用 `inspectDeck`。允许未满数量的合法草稿，服务端检查归属及版本 | `canSave` 为真时仍可能有未满数量的提示 |
| 准备 | `practiceDeck` 按账号、卡组 ID 和版本重新读取，要求 `errors` 为空。房间预检起始角色及数值，锁定准备时的卡片 | 旧版本需重选，缺起始角色也无法开始 |

基础构筑要求为主卡 50 张、伙伴 3 张，Rebirth 最多 8 张，主卡同名最多 4 张。特殊禁限按实体编号汇总异画。规则变更先看[构筑摘要](../server/rules/deck-construction.md)和[两端一致性测试](../tools/deck-parity.test.ts)。

### 从房间到终局

| 模块 | 接收什么 | 负责什么 |
| --- | --- | --- |
| [rooms.ts](../server/src/rooms.ts) | 会话、房号、房间命令 | 配座、准备、断线、事务、按连接推送 |
| [match.ts](../server/src/match.ts) | 完整局面、真实座位、命令 | 推进玩家和电脑操作，转换双方视角，构造快照 |
| [game.ts](../server/src/game.ts) | 行动方、版本、动作及费用 | `choices` 列合法行动，`act` 校验并推进，`bot` 选行动，`view` 过滤信息 |
| [va.ts](../server/src/va.ts) | 启用 VA、DJ 或 TH 的对局、动作与支付 | 发动、响应、持续修正、暂停与恢复选择 |
| [archive.ts](../server/src/archive.ts) | 初始局面、有序步骤、最终状态 | 记录命令、重放校验、归档，失败时回滚事务 |

## 04　双人对战如何同步

假设甲建房并将链接发给乙。两人都在自己的网页下方看到自己。服务端保留真实座位，在发送数据时才转换视角。

### 一局双人房的消息顺序

1. 甲通过 `POST /api/rooms` 创建 `duel` 房间，复制 `/?room=房号`。乙可以打开链接登录，也可以在大厅搜索房名、房号或玩家名。
2. 两端分别向 `POST /api/rooms/join` 提交房号，使用 SDK 消费临时座位凭证，建立 WebSocket 连接，再发送 `sync` 拉取状态。
3. 双方发送 `ready` 并提交各自卡组 ID 和版本。两人在线且都准备好后进入 `playing`。单机房只需要房主准备。
4. 玩家提交 `act`。房间确认身份与座位，对局层推进规则并记录。提交者通过 `requestId` 对应响应，对手收到自己的视角。
5. 终局进入 `finished`，不再出现在活动大厅。双方可以从「对局记录」分别读取本人视角的时间线。

### 如何区分编号和版本

| 字段 | 何时有效 | 不要混用 |
| --- | --- | --- |
| `code` / `action.id` | 前者标识房间，后者标识对局 | 邀请链接只携带房号 |
| `requestId` | 同一对局、座位下一次行动请求 | 原请求重试保持编号与内容一致 |
| `action.index` / `payment` | 当前合法列表下标 / 支付实例键数组 | 同名卡片有不同 `key`，重连后重新取行动列表 |
| `ready.version` | 保存后的卡组版本 | 更新卡组后重新选择 |
| `action.version` | 当前对局快照版本 | 一次请求可能包含电脑的多次行动，不能手工加一 |

构筑保存印刷卡号 `cardNumber` 和数量。进入对局后每张实例都有独立的 `key`。角色放置的 `slot` 为 −1 时表示前排，0、1、2 对应三个后排位置。

### 断线与可见性

- 邀请房从其他玩家的公开列表隐藏。知道房号的已登录玩家可在有空位时加入。单机房只允许本人进入，所有玩家的房间列表均隐藏单机房。
- 双人房单方断线保留座位，对局暂停计时，双方掉线立即关房，已开局且尚未结束时双方均判负。等待房掉线清除准备。仅一人入座的等待房和单机对局仍有 90 秒断线时限，单机等待房保留。等待时主动离开只移除本人，最后一人离开关闭房间。对局中主动离开立即判负并关闭房间。正常结算后双方可同意再战，服务器复用准备时锁定的卡组，在原房创建独立对局。
- 客户端看到的 `players[0]` 是自己。对方手牌和双方牌库仅显示数量，盖放的非伙伴能量对手只见横置状态。检查隐藏信息时还要看 `frames`、`details`、候选项和事件文本。

## 05　卡效、存档与排查

补卡、扩展模板或接入新系列时，按[卡牌效果自动化流程](features/effects/automation-workflow.md)记录裁定、实现与验收范围。

### VA 与 DJ 卡效何时执行

全库分析运行 `npm run effects:audit`，仅重建[分类统计](features/effects/effect-summary.md)和逐卡 JSONL。分类口径、待裁定项与开发顺序见[引擎 TODO](features/effects/engine-todo.md)。

[开局规则](../server/src/game.ts) 检查双方全部非伙伴卡是否通过 [supportsEffects](../server/src/va-catalog.ts)。VA 和 [DJ](features/effects/dj-review.md) 可互相对战，伙伴可以跨系列。有未接入的主卡则走基础规则。旧档沿用已保存的状态。

[效果引擎](../server/src/effect-engine.ts) 负责执行与恢复，[模板库](../server/src/effect-templates.ts) 提供显式绑定，[VA 效果表](../server/src/va-effects.ts) 和 [DJ 效果表](../server/src/dj-effects.ts) 负责注册，[对局适配层](../server/src/va.ts) 提供规则事件和操作。

以 B037 为例，发动后支付四能量，等待选择手牌。此时断网重连，应恢复到同一选择。服务端保留本次命令起点、费用和已选答案，恢复时确定性重算并跳过已发送的帧。只有当前决策者能提交答案。

[重复效果索引](features/effects/template-index.md) 按实体去重，筛选至少 10 张、跨至少 2 个标题的相同规范化文本。它提供复核候选。实际可执行范围看 [DJ 专项](features/effects/dj-review.md)、[VA 专项](features/effects/va-plan.md) 和[测试](../server/test/va.test.ts)。

### 遇到异常先查哪份数据

| 现象 | 数据来源 | 排查方法 |
| --- | --- | --- |
| 重连后局面不对 | `rooms`、`room_events` | 核对房号、阶段、最后保存的状态和断线事件 |
| 同一操作似乎执行两次 | `match_commands` | 比较座位、请求号、命令载荷和步骤。电脑响应可能属于同一条命令 |
| 对局记录缺失 | `matches`、`archives` | 确认已结束、本人是参赛者、终局重放校验通过。列表只返回本人最近 50 局 |
| 时间线与动画不同 | `matches.initial` 和有序步骤 | 历史接口按步骤重建本人视角。实时 `events` 只保留最近 40 条，`frames` 服务当前播放 |

旧 `practice` 表按账号迁入私人电脑房并保留原表。`imported_practice` 防止重复迁入。旧局只能从迁入时的快照开始回顾。开发者后台见[服务端说明](../server/README.md)和[迁移方案第 7 节](MIGRATION.md)。排位、生产发布和全系列自动卡效仍属[后续计划](MIGRATION.md)。

### 提交前如何验证

先运行 `npm run build` 和 `npm test`。房间联调使用 `npm run test:room`，完整网页流程使用 `npm run test:ui`。VA 浏览器专项使用 `node tools/va-accept.ts`。后台权限与脱敏导出使用 `node --test server/test/admin.test.ts`。环境、数据隔离和手动场景见[回归清单](REGRESSION.md)。

## M5 卡效范围

GET /api/decks 在本人每副卡组上返回 unsupportedEffects（不支持的主卡印刷号数组）。准备页可展开查看，不向对方广播。列表和开局共用 va-catalog.ts 的 supportsEffects，伙伴不参与判断。任一方含未覆盖主卡时整局采用基础模式，旧档保留原 va 标志。[模板映射](features/effects/va-index.md)。

## TH 对战选择与恢复

TH 复用房间 action。数字宣言的输入框将 1～9 映射到已有答案下标 0～8。仅复制循环的待机行动携带可选上限 `loopMax`，客户端经 `RoomAction.loopCount` 提交安全整数。声明至少一次，对方可输入零至声明值。服务端校验后记录为当前命令答案，按原顺序恢复。旧命令无此字段。详见 [TH 裁定](features/effects/th-review.md)。

### 对战盘待机效果

新房间在 startMatch 启用 standbyQueue。服务端按行动方优先列出每次触发，单条也等待确认。同一实例重复入队或触发不同能力均保留独立行动下标。行动方的 answer.standby 提供卡图编号、卡名、该条效果文本和来源位置，成员区从左到右为 1、2、3 号。可跳过时 skip 指向对应的另一条合法行动。缩小列表仅改变本地显示。发动后继续原有的模式、支付和目标选择。无标记的旧局沿用原答案顺序。

### 响应与目标确认

阻挡和取消沿用待机列表。响应候选的 native 表示手牌自身可响应，grantedBy 标记赋予代用资格的效果。代用条目展开后仍提交服务端给出的原始行动下标。候选卡选择仅暂存在客户端，确认后提交。缩小列表不提交，休息室、能量区和退场区只读查看。

新局在同一玩家的待机选择后保存可撤回的决策点，服务端以 back 行动返回队列并递增版本。对手响应、抽牌或查看隐藏牌后不撤回已结算内容，仅可返回当前效果的选择入口。旧档没有决策点时继续原有结算。
