# RFY 网页客户端

入口、组卡器和对战盘的文件分工见[开发地图](../docs/ARCHITECTURE.md)。样式沿用[已验收 UI 基准](../AGENTS.md)。改动交互后按[回归清单](../docs/REGRESSION.md)检查点击、拖拽与移动端。

使用 Node.js 24，在本目录运行 `npm start`，访问 http://localhost:5173/ 。体验模式运行 `npm run demo`，访问 http://localhost:5290/ 。运行 `npm test` 检查卡图索引和文件名大小写。

静态站点直接发布 public 目录。public/config.js 的 apiFor 配置公开 API 地址，默认常规端口为 5180，体验端口为 5291。登录和保存卡组需要相应 API 在线。

public/arena.js 按卡号读取 public/card-images.js 中的路径，图片放在 public/cards 下。更新卡图时同步更新索引，目录名使用 URL 编码。缺图时显示占位。public/deck-rules.js 负责构筑提示。
