# Rfy_Net

登录后从「比赛」进入「匹配模式」或「单机测试」。选择「创建房间」可开双人对战，所有对局统一在房间内进行。双方主卡全部属于 VA、DJ 或 TH 时启用专项卡效，当前不计排位战绩。

- 双人房可搜索房名、房间号或玩家名，也可复制邀请链接。勾选仅限邀请后不进入其他玩家的公开列表。打开链接后登录会自动入房。每人使用独立账号，本机体验登录是共用账号，测试双人请用两个不同的邮箱账号和独立浏览器会话。
- 单机测试房仅本人可见。电脑使用同一套构筑，双方独立洗牌。已存在的旧练习快照首次启动时迁入私人房，保留原表备份。
- 双人房单方断线保留座位，对局暂停计时，双方掉线立即关房，已开局且尚未结束时双方均判负。单机测试房允许离开后继续。结束后可在「对局记录」查看个人视角。
- 本机默认地址 localhost 只能在同一台电脑打开。临时跨网络测试见下方说明。常规 HTTPS 部署默认在网页同源转发 API 和 WebSocket。

## 发布打包

在仓库根目录使用 Node.js 24 和 tar，首次安装运行 `npm ci`。日常执行 `npm run pack:release`，首次部署或卡图更新时执行 `npm run pack:release -- --cards`。命令检查类型并构建两端，按时间生成独立目录 `artifacts/releases/`。

- 打包前自动增量生成 WebP。首次切换到 WebP 时使用 `--cards`，将 `cards.tar` 解到网页根目录，生成 `cards/180/`、`cards/360/` 和 `cards/720/`，再解开 `web.tar`。卡图独立保存，切换网页版本时需让新根目录也能访问该目录。换图时先更新卡图再上线索引。[缓存配置](client/README.md)
- 将 `service.tar` 解到独立的非公开目录，在解包根目录运行 `npm ci --omit=dev`，配置 `server/.env` 和持久化的 `server/storage`，设置 `RFY_ADMIN_BUILD=0` 后执行 `npm start -w server`。后台构建产物已随服务端打包。[服务端配置](server/README.md)

## 手机外网测试

Windows 双击 `Start-Server.cmd` 或 `Start-Client.cmd`，按 `3` 即同时启动测试网页、API 和隧道。客户端入口还会打开浏览器。再次选择 `3` 会复用正在运行的链接。保留首次启动的窗口，完整链接也可在 `artifacts/phone/current-url.txt` 查看。结束后链接失效。

安装 Cloudflare 的 cloudflared 并加入 PATH，或用环境变量 `CLOUDFLARED` 指定可执行文件的绝对路径。使用 Node.js 24，在根目录运行 `npm run test:phone`。保持进程运行，在手机浏览器打开终端输出的完整 `/enter/` 链接。该链接授予本次测试访问权，所有参与设备需先在各自浏览器打开一次。手机使用竖屏。

使用临时邮箱账号注册即可测试组卡和房间。该命令使用独立内存数据库，关闭管理后台、第三方登录和邮件发送。进程结束后测试数据清空，重新启动会生成新链接。按 Ctrl+C 结束测试。网关、API、网页分别占用本机回环端口 5490、5491、5492。

| 需要了解 | 入口 |
| --- | --- |
| 准备邀请测试、部署和回滚 | [Alpha 0.1 上线清单](docs/LAUNCH-TODO.md) |
| 首次接手项目 | [知识库导航](docs/README.md) · [前后端开发指南](docs/ARCHITECTURE.md) |
| 玩法、规则简化和验收范围 | [MVP 基线](docs/MVP.md) |
| 代码入口、数据流和扩展点 | [开发地图](docs/ARCHITECTURE.md) · [房间 API](server/README.md) |
| 启动后如何验证 | [自动测试与手动回归](docs/REGRESSION.md) |
| 后续开发 | [迁移与后续里程碑](docs/MIGRATION.md) · [项目约定](AGENTS.md) · [对局开发流程](docs/skills/rfy-practice/SKILL.md) |

## 本地启动

使用 Node.js 24，首次运行或锁文件更新后在仓库根目录执行 `npm ci`。本仓库通过 npm workspaces 共享 TypeScript 模块。执行 `npm run build` 检查类型并生成 React 网页，执行 `npm test` 运行测试和卡池检查。Windows 先双击 `Start-Server.cmd`，再双击 `Start-Client.cmd`，客户端会打开浏览器。两个窗口各自用 Ctrl+C 停止。请在同一行选择启动方式，浏览器统一使用 localhost。

| 模式 | 服务端 | 客户端 | 页面 / API 端口 |
| --- | --- | --- | --- |
| Windows 体验 | Start-Server.cmd | Start-Client.cmd | 5390 / 5391 |
| 命令行体验 | 在 server 执行 `npm run demo` | 在 client 执行 `npm run demo` | 5290 / 5291 |
| 常规 | 在 server 执行 `npm start` | 在 client 执行 `npm start` | 5173 / 5180 |

两个批处理的菜单中，`1` 为本机体验，`2` 为本机常规，`3` 为公网测试。等待 10 秒默认选择 `1`。传入 `demo`、`normal` 或 `phone` 参数可跳过菜单。体验模式使用 server/storage/demo.sqlite，常规模式使用 server/storage/rfy.sqlite。

正式部署使用 `npm run build` 和常规服务端启动命令。公网测试网页单独构建到 `artifacts/phone/dist`，正式网页仍输出到 `client/dist`。

开发者后台独立于玩家客户端，也独立于体验玩家账号。只启动服务端后，打开 API 端口的 `/admin/`。体验命令行是 http://localhost:5291/admin/ ，Windows 体验是 http://localhost:5391/admin/ ，默认账号 `admin`、密码 `rfy-admin`。最高权限账号和密码写在 `server/admin.json`，格式见 `server/admin.json.example`。常规模式是 http://localhost:5180/admin/ 。详见[服务端说明](server/README.md)。

- [客户端](client/README.md) 管理页面、卡图和公开配置。静态发布需合并 client/dist 与 client/public 中的资源，详见客户端说明。
- [服务端](server/README.md) 管理 API、规则、卡池、数据库和密钥。下文服务端命令与路径均以 server 为起点。
- 两端共同引用 packages/deck-rules，构筑规则只维护一份。服务端独立校验保存请求。

### 邮箱注册和登录

选择“立即注册”，输入邮箱和 8 至 128 个字符的密码。注册成功自动登录。退出后可用同一邮箱和密码登录。邮箱统一去除首尾空白并转为小写。当前不发送验证邮件，邮箱仅作登录标识。未配置的第三方登录入口自动隐藏。

前端以 JSON 提交 email 和 password 至 POST `/api/auth/register` 或 POST `/api/auth/login`。成功后通过会话 Cookie 查询玩家资料。重复注册返回 409，凭据不匹配返回 401。数据库使用独立随机盐和 scrypt 摘要保存密码凭据，已有用户表启动时自动迁移。

### Google 和 Discord 授权

首次克隆后若没有 `.env`，复制 `.env.example` 为 `.env`。本机已创建空白配置。分别设置以下 Web 应用凭据，保存后重启服务。每个平台可独立启用。

| 平台 | 配置入口 | 本地回调 | 变量 |
| --- | --- | --- | --- |
| Google | [Google Auth Platform](https://console.cloud.google.com/auth/clients) 创建 Web 应用客户端，在已获授权的重定向 URI 中添加右侧地址 | `http://localhost:5180/api/auth/google/callback` | GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET |
| Discord | [Developer Portal](https://discord.com/developers/applications) 创建应用，在 OAuth2 的 Redirects 添加右侧地址 | `http://localhost:5180/api/auth/discord/callback` | DISCORD_CLIENT_ID、DISCORD_CLIENT_SECRET |

Google 使用 openid profile，Discord 使用 identify。使用应用的 Client Secret，勿填 Bot Token。首次登录按平台和平台用户 ID 自动建号。跨设备使用同一平台账号，两个平台独立建档。

在后端 .env 设置 APP_ORIGIN（API，默认 http://localhost:5180）与 WEB_ORIGIN（登录后返回的网页，默认 http://localhost:5173）。修改配置后重启后端。

正式部署使用同一主域下的 HTTPS 地址，例如 WEB_ORIGIN=https://play.example.com 和 APP_ORIGIN=https://api.example.com，以便 SameSite=Lax 会话 Cookie 正常工作。更新 client/public/config.ts，并将两个平台回调的 http://localhost:5180 替换为 https://api.example.com。API 由反向代理转发到 127.0.0.1:5180，保留公开 Host，设置 PORT 可修改内部端口。手机访问需使用可达的 HTTPS 域名。请从代理日志中排除回调查询参数。

### 登录接口与持久化

- POST `/api/auth/{google|discord}/start` 由 WEB_ORIGIN 页面发起，返回授权跳转地址。回调绑定浏览器和一次性 state，10 分钟有效。后端完成授权后跳回 WEB_ORIGIN，前端请求携带 credentials: include。
- GET `/api/auth/me` 返回可用平台和当前玩家资料。未登录时 user 为 null。后续个人接口须在服务端通过 current 查询会话和 uid。
- DELETE `/api/auth/session` 撤销本机当前会话并清除 Cookie。会话最长 7 天，Cookie 使用 HttpOnly 和 SameSite=Lax，HTTPS 下启用 Secure。
- SQLite 位于 `storage/rfy.sqlite`，启动时建表。users 保存 UID、平台身份、显示名、积分、胜场、总场数、卡组数。sessions 保存会话摘要和过期时间，pending 保存临时授权状态。平台令牌不落库。storage 和 .env 已排除出 Git。

## 独立卡池预览

在仓库根目录另开终端运行以下命令。

```powershell
node server/tools/catalog.ts --serve
```

打开 [卡池清单](http://127.0.0.1:4173/)、[规则配置](http://127.0.0.1:4173/rules) 或 [ag 卡片数据](http://127.0.0.1:4173/cards/ag)。按 Ctrl+C 停止。服务仅监听本机，提供 JSON，尚无游戏界面。

在仓库根目录单次盘点使用 `node server/tools/catalog.ts`。缺少系列、记录结构错误、重复编号或与已保存清单不符时会退出并报告异常。已知数据问题记录在 [catalog.json](server/rules/catalog.json) 的 issues 中，允许继续浏览。

当前仓库已跟踪 44 个系列的数据文件。首次克隆请确认 Git LFS 已拉取卡图，并保留图片文件名大小写。va-liv 的系列标识和目录名为 `valiv`，印刷号以 `Va/` 开头。服务端启动时会转换旧卡组的系列标识和卡号，历史对局的卡图和详情兼容旧卡号。

## 数据约定

每个 `data/<workDirectory>/cards.json` 是一组印刷版本。字段类型检查见 [catalog.ts](server/tools/catalog.ts)。

| 用途 | 约定 |
| --- | --- |
| 持久化卡组 | 保存 cardNumber 和数量。id 只在系列内使用。对局为每张实体副本另分配实例 ID。 |
| 构筑 | 用 name 合并同名数量。entityNumber 聚合同卡异画和特殊限制。保留 originalNumber、titleIds、cardNumberPrefixes 和 isCpSpecial。 |
| 图片 | 从系列目录解析 imageFile。空路径显示占位图。imageUrl 和 sourceUrl 只作来源记录。 |
| 数值 | Character 使用 cost、attack、defense。缺值保留 null 并暂停该卡对战准入。Partner 和 Rebirth 的空数值正常。 |
| 效果 | effect 是日文文本。按 cardNumber 绑定经核对的能力定义。相同 entityNumber 下文本不同的 931 组需比对后才能共享逻辑。 |

当前共 22,516 条印刷记录，12,781 个实体编号，22,400 个 PNG。DJ/PR-0059 没有图片路径。AL/PR-0013、AL/PR-0013S、RS/PR-0007S 缺少三项数值。另有 1 张角色卡效果为空和 6 张伙伴有文本，需核对原卡。3,193 条前缀数组为空，不能仅据此拒绝构筑。原始字段缺少独立的特征列表，涉及特征筛选的效果需要补充数据。

更新数据时先核对差异，再修改 [baseline.json](server/rules/baseline.json) 的 poolVersion，执行 `node server/tools/catalog.ts --snapshot` 并一起审阅清单变更。catalogHash 覆盖规则配置、两张构筑表和各系列 JSON 的解析内容。服务端只检查图片字段格式，客户端独立检查图像文件。

## 规则来源与准入

本地基线来自旧工程 RebirthForYouWeb/client 下的 Documentation/KnowledgeBase 和 Assets/CardData。沿用其 [综合规则摘要](server/rules/rules-core.md) 和 [构筑摘要](server/rules/deck-construction.md)。裁定有疑义时回查 Rebirth_CR_1.23.pdf 与 Reバース構築ルールver.1.21.pdf。m.pdf 仅供入门参考。本次沿用旧工程摘要，未逐条复核 PDF。

44 个目录对应 43 个标题配置。组卡器使用[标题映射](server/rules/title-series-card-map.json)和[项目禁限卡表](server/rules/deck-special-restrictions.json)。BA 禁用与 AL 限一按实体卡号汇总各版本。卡面明确写明不能用于实际对战的版本也显示禁用。正式排位开放前仍需核对赛事规则。

## 卡组构筑

登录后进入首页，打开卡组构筑，选择我的卡组列表或新建卡组。新建时可搜索系列名称与代号，也可输入日本站 DeckLog 公开代码（如 `4RXUN`）或完整分享链接。导入后自动匹配系列并打开草稿，点击保存才写入个人卡组。

登录后的 `POST /api/decks/import` 接收 `{"code":"4RXUN"}`。服务器须能访问 decklog.bushiroad.com，动态页面需要本机安装 Chrome、Edge 或 Chromium，可通过环境变量 `DECKLOG_BROWSER` 指定浏览器可执行文件的绝对路径。在线抓取共用约 8 秒，客户端 10 秒超时。成功读取的卡表缓存 5 分钟。缺少本地卡号、无法匹配系列或未读到 50 张主卡和 3 张伙伴卡时会停止导入并提示。

桌面端悬停预览，点击卡库加一张，点击已选卡减一张。手机端点击卡片后通过详情框的加减按钮编辑。名字、卡片编号、特征和效果文本均支持包含匹配，忽略大小写和全半角差异。卡库默认显示成员卡，切换到 Rebirth 卡或伙伴卡时保留筛选条件，各页签显示匹配数量。重置后回到成员卡。攻防与费用可只填一端。普通卡排除阻挡、取消与闪光。多选能力时取并集，其他条件同时满足。

主卡组含角色和 Rebirth，最多 50 张，同名最多 4 张，Rebirth 最多 8 张。伙伴可跨系列选择，另存最多 3 张。允许保存未满数量的草稿。服务端按当前用户管理卡组，支持 GET、POST /api/decks 和 PUT、DELETE /api/decks/:id，更新和删除须携带 version。数量已齐只代表 50+3，正式比赛准入和特殊限制仍待核对。

## 技术决策

- React 与 TypeScript 管理页面，Vite 构建浏览器资源。对战盘保留直接 DOM 更新，拖动操作同时提供点击入口。
- Node.js 24 提供 HTTP 和 Colyseus WebSocket。服务端执行对局规则，SQLite 维护房间状态、对局记录和校验后的终局。单机与双人共用房间流程。
- 未来 Unity 原生客户端复用后端玩家身份和业务 API。登录需另接系统浏览器授权与一次性凭据兑换，不能依赖浏览器 Cookie 自动传给原生应用。客户端不保存平台密钥。
