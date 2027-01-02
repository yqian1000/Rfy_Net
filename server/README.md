# RFY API 服务

使用 Node.js 24，在仓库根目录执行 `npm ci` 并保留 packages 工作区后，在本目录运行 `npm start`，默认监听 localhost:5180。可复制 .env.example 为 .env，设置 APP_ORIGIN、WEB_ORIGIN 和第三方登录配置。默认允许 http://localhost:5173 访问。

本地体验运行 `npm run demo`，端口 5291，允许 http://localhost:5290 访问。用 GET /api/auth/me 检查服务。运行 `npm test` 验证 DeckLog 导入和卡池快照。

开发者后台与玩家客户端分开，登录账号也与体验玩家、邮箱账号无关。启动本服务后打开同源 `/admin/`。体验模式打开 http://localhost:5291/admin/ 或 Windows 体验的 http://localhost:5391/admin/。把 `server/admin.json.example` 复制为 `server/admin.json`，填写最高权限管理者的账号和密码；未放置该文件时，体验模式仍可用默认账号 `admin`、密码 `rfy-admin`。常规模式打开 http://localhost:5180/admin/，同样读取 `server/admin.json`。修改配置后重启服务。`server/admin.json` 含密码，不要提交到 Git。服务端启动时若后台页面缺失或源码更新，会重新构建 `admin/dist`。`RFY_ADMIN=off` 关闭页面和 `/api/admin`。

最高权限管理者可在「管理者」页创建、改密、停用和删除子级管理者。子级管理者可以查看资料、封禁、解封、下线、关闭等待房和处理对局，但不能删除用户，也不能清理账号数据或执行各页的一键清空。写操作提交对象和版本，不必填写理由。房间关闭与异常终止进入 `room_commands` 队列，不直接改对战状态。完整私有回放写入 `admin_audit`。首页显示运行日志和报错，并可导入服务器日志查看。玩家页可导出玩家日志，对局页可导入对局日志。后台页面为首页、玩家、房间、对局，最高权限管理者另有管理者页。详情使用可视化面板，仍可打开 JSON；玩家账号 JSON 可改昵称和状态后应用。各页的一键操作放在对应页面。条目操作放在该行。封禁可设 1 小时、1 天、7 天、30 天或永久，到期后自动解封；封禁和下线会撤销该玩家的登录会话。清理账号数据会删除该玩家的卡组、对局记录、所在房间和登录会话。删除用户会去掉该账号本身。玩家正在房间或对局中时，封禁、解封、清理和删除会先弹出提示。后台账号保存在 `admin_accounts`，清空玩家账号不会删除后台登录。

src/main.ts 启动 API，src/decks.ts 加载 data 下的卡池和 rules 下的规则，packages/deck-rules 校验卡组。src/store.ts 维护 storage 下的 SQLite 数据库，常规模式使用 rfy.sqlite，体验模式使用 demo.sqlite。部署时单独保管 .env 和 storage，禁止静态发布。

## 房间协议

[开发指南](../docs/ARCHITECTURE.md) · [共享类型](../packages/contracts/index.ts) · [服务实现](src/rooms.ts) · [网页接入](../client/src/Rooms.tsx)

### HTTP 负责发现、配座和历史

所有房间与历史接口检查会话。没有有效会话时返回 401。以下示例的编号均为占位值。

| 方法与路径 | 输入 | 结果 |
| --- | --- | --- |
| GET `/api/rooms?q=关键词` | 按房名、房号、玩家名匹配 | 公开双人房和本人所在的私密双人房，按最近更新排序 |
| POST `/api/rooms` | `{"name":"周末对战","mode":"duel","private":true}` | 返回房间摘要。去除两端空格后房名长 1–32。`cpu` 强制私有 |
| POST `/api/rooms/join` | `{"code":"A1B2C3D4E5F6"}` | 返回临时凭证，使用 `new Client(apiOrigin).consumeSeatReservation(ticket)` 建立连接 |
| GET `/api/matches` | 当前用户 | 本人最近 50 局归档摘要 |
| GET `/api/matches/{id}` | 对局 ID | 从初始快照开始的本人视角时间线。缺失、未归档或无权查看返回 404 |

邀请链接为 `/?room=房号`。邀请房从其他账号的公开列表隐藏，持房号且登录的玩家可在等待阶段有空位时加入。单机房只允许本人。创建房间后，房主也走配座流程。

### WebSocket 负责房内命令

消息名为 `command`，载荷带 `op` 和 `requestId`。请求号由 1–64 个英文字母、数字或连字符组成。身份与座位由服务端确定。

| op | 附加字段 | 生效条件 |
| --- | --- | --- |
| sync | 无 | 入房或重连后获取当前视角 |
| ready | deck、version | 等待中，指定已保存的卡组 ID 和卡组版本。单机立即开局，双人需两人均在线并准备 |
| cancel | 无 | 等待中撤销准备 |
| act | action | 指定对局 ID、对局版本和动作下标，可附支付键。认输使用 concede |
| leave | 对局中携带 matchId | 进行中主动离开判负，关闭房间。等待阶段移除本人，最后一人退出才关闭房间 |
| rematch / decline | matchId | 申请或同意再战 / 拒绝或撤回。仅正常结算且双方在线时可开新局，同房号、新对局 ID、沿用原卡组快照 |

旧构筑字段 `starter` 已忽略。每局准备后在 opening 阶段各自选择初始参赛卡。新建仅限 `/api/series` 中 automated 为真的系列。邮箱注册可传 username，网页要求填写，沿用资料昵称校验。

对局动作的 cost 表示支付数量，payment 使用己方可用能量的实例键。出现 batch 时，selection 为按点选顺序排列的候选下标数组，index 等于首项。exact 为真时必须选满，允许跳过时单独选择跳过动作。切换页面、刷新或关闭页面时客户端发送 leave。异常断网仍按重连超时处理。

示例为一条带手选支付的行动。实际下标和卡片实例键取自最新快照。

```json
{"op":"act","requestId":"move-17","action":{"id":"example-match","version":17,"index":2,"payment":[31,46]}}
```

- `state` 包含 table、seat、game。等待阶段 game 为 null。提交者的响应带 requestId，其他玩家分别收到自身视角。`failure` 带请求号和错误说明，`left` 表示主动退出成功。
- `act` 按对局、座位、请求号去重。相同载荷重发不会重复结算，同号不同载荷会被拒绝。过期行动需重新同步并按最新合法列表操作。
- 同账号同房只保留最新控制连接。WebSocket 每 5 秒探测，允许 3 次未响应。等待房掉线清除准备。对局中断线暂停普通操作，90 秒内可重连。单方超时判负，双方均超时不计胜负，结算后关房。单机等待房保留。
- 单进程重启后活动房座位先标为离线，等待房清除准备。用原账号和房号重新配座。代理需转发 HTTP 和同源 WebSocket Upgrade。

### 持久化边界

`rooms` 保存最新房间状态，`room_events` 记录房号、用户、事件种类和时间。`matches` 保存初始局面和版本信息，`match_commands` 保存命令与有序步骤。正常终局经 [archive.ts](src/archive.ts) 重放比对后写入 `archives`。旧 `/api/practice` 已下线，旧表迁入的对局仅从迁入局面开始记录。
### 玩家资料与封禁

登录后 PUT /api/profile 提交 username、avatar。昵称执行 NFKC 规范化和中英日词表检查。管理员 freeze 提交 duration（秒，0 表示永久）和玩家可见的 reason。封禁撤销所有会话，原会话查询 /api/auth/me 或正确凭据登录被拒绝时返回 ban.until（Unix 秒）及 ban.reason。网页每 3 秒检查会话。解封后需重新登录。

匹配模式使用 `POST /api/rooms/match`，同账号只保留一个等待请求。断开取消，25 秒无对手返回 null 后客户端续等。两个不同账号配对后返回同一私有房间的各自视图，再经原加入接口连接。

登录客户端每 15 秒向 `POST /api/rooms/presence` 发送心跳。匹配时每 5 秒发送并携带 `count: true`，返回最近 45 秒内有心跳的有效账号数，包含自己，同一账号重复登录只计一次。
