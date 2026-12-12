# YamadaCoop

SillyTavern 原生第三方扩展（AI 代玩 / 自动陪玩助手）。

## 目录结构

- `src/core/`：纯 TypeScript 核心层（配置规范化、独立世界书筛选、玩家行动规划 Prompt、多轮运行状态机），零宿主依赖，可独立单测，也为后续可能扩展其他宿主预留 `CoopHostAdapter` 接口。
- `src/host/sillytavern.ts`：SillyTavern `1.19.0` 原生扩展适配层（基于 `SillyTavern.getContext()` 与原生事件/生成/世界书/预设/Connection Profile）。
- `src/ui/`：原生主题集成 UI（悬浮球 + 响应式抽屉面板 + 扩展设置入口），直接继承 `--SmartTheme*` 变量。
- `manifest.json`：SillyTavern 扩展清单，指向 `dist/index.js` 与 `dist/style.css`。
- `preview/index.html`：本地模拟 SillyTavern 宿主预览页，用于无头浏览器视觉检查。

## 约定

- `dist/` 为 `npm run build` 生成产物，不要手改。
- 修改后运行 `npm run verify`（`typecheck` + `build` + `test`）。
- 禁止把真实 API Key 写入源码、测试、聊天记录或日志；优先引导用户复用酒馆 Connection Profile。
