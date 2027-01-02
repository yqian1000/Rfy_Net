# RFY 网页客户端

页面、连接、组卡器和对战盘的文件分工见[开发地图](../docs/ARCHITECTURE.md)。样式沿用[已验收 UI 基准](../AGENTS.md)。改动交互后按[回归清单](../docs/REGRESSION.md)检查点击、拖拽与移动端。

使用 Node.js 24，在仓库根目录执行 `npm ci` 后，在本目录运行 `npm start`，访问 http://localhost:5173/ 。体验模式运行 `npm run demo`，访问 http://localhost:5290/ 。运行 `npm test` 检查卡图索引和文件名大小写。

启动脚本自动执行 Vite 构建。发布使用[根目录打包命令](../README.md#发布打包)。配置调整后重新构建。public/config.ts 的 apiFor 配置公开 API 地址，默认常规端口为 5180，体验端口为 5291。登录和保存卡组需要相应 API 在线。

## 分级卡图

根目录执行 `npm run cards:webp` 后重启网页服务。以 `client/public/cards` 的 PNG 为源，使用 sharp 生成三档 WebP 到 `artifacts/webp/cards`，保持原比例，宽度不超过原图。组卡列表及封面用 180px，对战和首页展示用 360px，详情用 720px。每次生成检查源文件版本和各档输出，缺失或变化的图片重新编码。开发环境尚未生成或源文件已变化时，构建索引使用对应 PNG。发布打包自动运行生成命令，卡图包仅收录索引对应的 WebP。静态服务器需以 `image/webp` 返回文件。

## 页面与对局

卡图构建时按每张 PNG 的修改时间和大小生成版本参数。替换图片后保留新的修改时间，重新构建并发布索引及图片。本地服务和手机测试允许浏览器缓存带版本的卡图一年，索引通过 ETag 重新验证。独立静态部署时对带版本的 `/cards/` 路径设置 `Cache-Control: public, max-age=31536000, immutable`，缓存键包含查询参数。`/card-images.js` 设置 `Cache-Control: no-cache` 并启用 ETag。

`src/Arena.tsx` 管理页面和房号链接。`src/Rooms.tsx` 处理大厅、配座、房内命令、重连与历史。`public/practice.ts` 仅管理对战盘 DOM 和临时选择。`public/drag.ts` 将拖放映射到合法动作，`public/motion.ts` 按服务端帧播放。修改协议时对照[服务端说明](../server/README.md)和[共享类型](../packages/contracts/index.ts)。

public/arena.ts 按卡号读取 public/card-images.ts 中的路径，图片放在 public/cards 下。更新卡图时同步更新索引，目录名使用 URL 编码。缺图时显示占位。packages/deck-rules 负责构筑提示。
