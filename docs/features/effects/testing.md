# 卡效专项验收

整理基线 `6b104dc9` · [设计](design.md) · [实现](implementation.md) · [全项目回归](../../REGRESSION.md)

## 先选验证层

| 要回答的问题 | 根目录命令 | 证据 |
| --- | --- | --- |
| 卡效是否正确执行 | `node --test server/test/va.test.ts` | [规则用例](../../../server/test/va.test.ts)覆盖起动与闪光入口、持续修正、七退回复、阻挡、反取消、选择恢复和固定种子模拟 |
| 对手能看见什么，归档能否重现 | `node --test server/test/match.test.ts` | [双座位用例](../../../server/test/match.test.ts)检查对方手牌数量、过期行动、重放结果和终局视角 |
| 浏览器选择和动画是否正确 | `node tools/va-browser.ts` | [场景准备](../../../tools/va-browser.ts)与[浏览器操作](../../../tools/va-steps.ts)覆盖桌面、手机竖屏和横屏 |
| 专项组合验收 | `node tools/va-accept.ts` | [执行脚本](../../../tools/va-accept.ts)运行服务端和客户端测试、卡池检查及专项浏览器测试。跨端 HTTP 与构筑一致性另跑 `npm test` |

浏览器专项通过 Playwright 启动 Chrome（可用 CHROME_CHANNEL 指定通道），可通过 `VA_BROWSER` 指定可执行文件。脚本使用临时浏览器配置、占位卡图和隔离局面，部分动画使用预制帧。登录、真实卡图和房间邀请另用 `npm run test:ui` 验证。

`node tools/va-accept.ts --plan` 只预览专项提交选择范围。`--commit` 会实际暂存并提交预设完整文件和部分共享文件差异。普通验收不用该选项。

## 已有证据和待验项

- [x] 当前决策者只能看到合法手牌响应。*(`server/test/va.test.ts` › response prompts expose only legal hand cards to the decision maker)*
- [x] 第七张退场后的回复能先于败北检查。*(`server/test/va.test.ts` › seventh retire can recover before defeat)*
- [x] 双人投影、过期行动拒绝与终局重放通过。*(`server/test/match.test.ts` › two-seat VA projection, stale action isolation and verified archive)*
- [ ] 多卡同时离场与替代顺序的全部组合仍需逐案核验。

## 用 B037 复现一次中断

1. 从能发动 B037 的己方主阶段开始。打开参赛区菜单，选择发动后取消支付，核对局面和费用。
2. 再次发动并支付四能量。出现手牌选择后刷新，确认只出现合法候选，另一方看不到手牌身份。
3. 选择并确认，核对只交换一次。比较不中断与中断两条路径的实例键、区域、横置状态、下一行动方和公开帧。

另外用 B035 检查场上目标列表收起、改选和确认，用 B027、B088 检查阻挡与取消的视觉反馈。真实设备、减少动态效果及多卡组合仍需手动核验。入口遍历通过不能证明每条裁定正确，逐卡状态见 [VA 接入范围](va-plan.md)。
