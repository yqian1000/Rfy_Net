# RFY API 服务

使用 Node.js 24，在仓库根目录执行 `npm ci` 并保留 packages 工作区后，在本目录运行 `npm start`，默认监听 localhost:5180。可复制 .env.example 为 .env，设置 APP_ORIGIN、WEB_ORIGIN 和第三方登录配置。默认允许 http://localhost:5173 访问。

本地体验运行 `npm run demo`，端口 5291，允许 http://localhost:5290 访问。用 GET /api/auth/me 检查服务。运行 `npm test` 验证 DeckLog 导入和卡池快照。

src/main.ts 启动 API，src/decks.ts 加载 data 下的卡池和 rules 下的规则，packages/deck-rules 校验卡组。src/store.ts 维护 storage 下的 SQLite 数据库，常规模式使用 rfy.sqlite，体验模式使用 demo.sqlite。部署时单独保管 .env 和 storage，禁止静态发布。

## 房间协议

- 登录后 GET /api/rooms?q=关键词 返回公开活动房及自己的房间。POST /api/rooms 传入 name、mode（duel 或 cpu）和 private。POST /api/rooms/join 传入 code，得到当前账号的临时座位凭证，SDK 的 consumeSeatReservation 使用与 HTTP API 相同的源。服务端仅开放经会话认证的配座入口。
- WebSocket 的 command 消息携带 requestId、op。准备使用 ready、deck、version 固定卡组，cancel 取消，leave 退出等待房或关闭房间，sync 重取快照。act 在 action 内提交 id、version、index、可选 payment 或 concede。玩家身份与座位由服务端确定。服务端发送 state、failure 或 left。
- rooms 保存最新局面，room_events 保存房间日志，matches 保留初始状态和版本，match_commands 保存有序命令、动作及效果，archives 保存校验后的终局。GET /api/matches 列出本人最近 50 局，GET /api/matches/{id} 重建本人视角时间线。旧快照从迁入时开始记录。
- 同一账号同一房间只保留最近一条控制连接。单进程 SQLite 模式，重启由账号和房间号重新配座。生产代理需转发 API 及同源 WebSocket 路径。旧 /api/practice 已下线。
