For any game-development task, load the `router` skill first and follow the skill it points to.

## 项目开发入口

在 router 路由后，先从[知识库](docs/README.md)定位任务。涉及房间、邀请、开局、回合、战斗、卡效、视角、对战盘、旧档或归档时，按路径读取 [rfy-practice](docs/skills/rfy-practice/SKILL.md)。纯登录和独立组卡器任务按原路由处理。

- 按[前后端开发指南](docs/ARCHITECTURE.md)找代码。源码使用严格 TypeScript，React 组件使用 TSX。Node.js 24 直接执行 TS。新增脚本纳入 tsconfig 和对应命令，不手改 client/dist。
- 前后端消息和卡组规则分别见 [contracts](packages/contracts/index.ts) 和 [deck-rules](packages/deck-rules/index.ts)。用户对局统一从房间进入，单机测试使用 cpu 房。服务端决定合法行动与可见信息。
- 验收范围见[基础玩法](docs/MVP.md)和 [VA 专项](docs/features/effects/va-plan.md)。模板候选、历史记录和[后续方案](docs/MIGRATION.md)不能当作已上线功能。
- 按[回归清单](docs/REGRESSION.md)选择验证并报告结果。变更入口、协议、玩法或命令时同步对应文档，维护知识库链接。保留原始裁定、已验收 UI 和历史记录。

## UI 设计基准（2026-12-30 已验收）

后续新增或调整界面，默认沿用当前网页客户端的视觉与交互方案。优先复用 `client/public/theme.css` 的变量、组件和响应式布局。官网分析 `docs/Rebirth-UI.html` 作为参考，细节有差异时以已验收的客户端为准。

- 一级入口沿用对战大厅和卡组构筑的布局。导航栏下方整体居中，宽屏左图右菜单，窄屏上图下菜单。切换时标题和首个红色主按钮保持同一高度，其余按钮向下排列。
- 二级页面如新建卡组、我的卡组列表和 房间创建和准备页从顶部开始排列。组卡器与对战盘保留各自的全屏工作区布局。
- 采用蓝白底色、浅色纹理、圆角面板和胶囊按钮。主操作用玫红实底白字，次操作用白底蓝框。沿用现有 Logo、两侧装饰和右下角露出约四分之一的圆环。
- 入口三卡无额外白框，按中、左、右成组展示，切换时避开上一组并从中心向两侧展开。保留完整分组，通过 `arena.ts` 的 `activeShowcaseRows` 控制启用范围。
- 菜单标题与按钮整体从右向左滑入并淡显（320ms）。首页和对战盘圆环均匀速旋转（150 秒一圈）。保留减少动态效果的适配。
- 我方及缺图占位使用 `back-sky-reference.png`，对方卡背使用 `back-rose.png`。沿用卡背左右加宽留白、红蓝场地区分和现有卡位比例。装饰层不拦截点击或拖拽。
