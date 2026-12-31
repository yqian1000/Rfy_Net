# RFY API 服务

使用 Node.js 24，在仓库根目录执行 `npm ci` 并保留 packages 工作区后，在本目录运行 `npm start`，默认监听 localhost:5180。可复制 .env.example 为 .env，设置 APP_ORIGIN、WEB_ORIGIN 和第三方登录配置。默认允许 http://localhost:5173 访问。

本地体验运行 `npm run demo`，端口 5291，允许 http://localhost:5290 访问。用 GET /api/auth/me 检查服务。运行 `npm test` 验证 DeckLog 导入和卡池快照。

src/main.js 启动 API，src/decks.ts 加载 data 下的卡池和 rules 下的规则，packages/deck-rules 校验卡组。src/store.ts 维护 storage 下的 SQLite 数据库，常规模式使用 rfy.sqlite，体验模式使用 demo.sqlite。部署时单独保管 .env 和 storage，禁止静态发布。

## 无效果练习对局

[当前规则与简化](../docs/MVP.md) · [状态、事件帧和可见性](../docs/ARCHITECTURE.md) · [测试与回归](../docs/REGRESSION.md)

登录后从首页进入 AI 对战。选择完整的个人卡组，双方独立洗牌。每个账号保存最近一局，开新局会替换旧进度，练习不修改战绩。支付费用优先横置非伙伴，拦截步骤自动通过。

src/game.js 负责确定性规则计算。createGame 接收两套已校验并展开的卡组和随机种子，choices 列出当前行动，act 校验座位、版本和行动下标并推进，view 生成单方快照。无界面验证可运行 node --test test/game.test.js。

src/practice.js 提供登录后的 GET /api/practice 读取快照，POST 到同一路径提交以下任一请求。每次操作返回电脑行动后的快照，客户端应使用最新版本和 actions 下标。

- 开局传 `{"start":true,"deck":5}`，请传当前账号的个人卡组 ID。
- 行动传 `{"id":"对局 ID","version":3,"index":0}`。手牌角色登场和 Entry 移到后排可附加 `payment` 数组，填写己方能量区中竖置卡的实例 key，数量必须等于行动的 cost 且不能重复。省略时自动优先使用非伙伴。
- 伙伴攻击（`pa`）通过 `payment` 指定 3 张不同的竖置伙伴，普通能量不能代替。网页在恰好有 3 张竖置伙伴时直接支付，超过 3 张时由玩家选择。机器人省略选牌时自动使用 3 张竖置伙伴。
- 认输传 `{"id":"对局 ID","version":3,"concede":true}`。

没有存档时 GET 返回 JSON `null`。有存档时返回单方快照及空 frames。POST 成功后先按序播放 frames，再以最终快照为准。若操作因过期被拒绝，重新 GET 并从最新 actions 选择，避免复用旧下标。响应中数字 0 是有效的行动下标和实例 key。
