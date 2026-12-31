# RFY 网页客户端

页面、连接、组卡器和对战盘的文件分工见[开发地图](../docs/ARCHITECTURE.md)。样式沿用[已验收 UI 基准](../AGENTS.md)。改动交互后按[回归清单](../docs/REGRESSION.md)检查点击、拖拽与移动端。

使用 Node.js 24，在仓库根目录执行 `npm ci` 后，在本目录运行 `npm start`，访问 http://localhost:5173/ 。体验模式运行 `npm run demo`，访问 http://localhost:5290/ 。运行 `npm test` 检查卡图索引和文件名大小写。

启动脚本自动执行 Vite 构建。单独发布时先在根目录执行 `npm run build`，同一站点根目录提供 dist 下的 index.html、app.js、card-images.js 以及 public 下的 CSS、PNG、SVG 和 cards/，避免复制卡池到每次本地构建中。配置调整后重新构建。public/config.ts 的 apiFor 配置公开 API 地址，默认常规端口为 5180，体验端口为 5291。登录和保存卡组需要相应 API 在线。

## 页面与对局

`src/Arena.tsx` 管理页面和房号链接。`src/Rooms.tsx` 处理大厅、配座、房内命令、重连与历史。`public/practice.ts` 仅管理对战盘 DOM 和临时选择。`public/drag.ts` 将拖放映射到合法动作，`public/motion.ts` 按服务端帧播放。修改协议时对照[服务端说明](../server/README.md)和[共享类型](../packages/contracts/index.ts)。

public/arena.ts 按卡号读取 public/card-images.ts 中的路径，图片放在 public/cards 下。更新卡图时同步更新索引，目录名使用 URL 编码。缺图时显示占位。packages/deck-rules 负责构筑提示。
