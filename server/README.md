# RFY API 服务

使用 Node.js 24，在本目录运行 `npm start`，默认监听 localhost:5180。可复制 .env.example 为 .env，设置 APP_ORIGIN、WEB_ORIGIN 和第三方登录配置。默认允许 http://localhost:5173 访问。

本地体验运行 `npm run demo`，端口 5291，允许 http://localhost:5290 访问。用 GET /api/auth/me 检查服务。运行 `npm test` 验证 DeckLog 导入和卡池快照。

src/main.js 启动 API，src/decks.js 加载 data 下的卡池和 rules 下的规则，src/deck-rules.js 校验卡组。src/store.js 维护 storage 下的 SQLite 数据库，常规模式使用 rfy.sqlite，体验模式使用 demo.sqlite。部署时单独保管 .env 和 storage，禁止静态发布。
