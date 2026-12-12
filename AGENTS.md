# YamadaCoop

SillyTavern 原生第三方扩展：面向角色卡提示词演绎测试、多分支事件链自动化跑测与 AI 自动代玩。

## 目录结构

- `src/core/`：纯 TypeScript 核心层（配置规范化、上下文正则提取、选项直选解析、世界书筛选与元信息、MVU 变量表达式、Prompt 规划、多轮运行状态机），零宿主依赖，可独立单测。
- `src/host/sillytavern.ts`：SillyTavern `1.19.0` 原生扩展适配层（基于 `SillyTavern.getContext()` 与原生事件、世界书、预设、Connection Profile、自更新接口）。
- `src/ui/`：原生主题集成 UI（悬浮球 + 悬浮运行面板 + 居中大窗口编辑器 + 酒馆原生扩展抽屉配置），继承 `--SmartTheme*` 变量。
- `dist/`：`npm run build` 生成产物（**需随代码提交**，因为 SillyTavern 通过 Git URL 直接加载 `manifest.json` 指向的 `dist/index.js` 与 `dist/style.css`）。
- `test/`：基于 `node:test` 的核心层单元测试。
- `preview/index.html`：本地模拟宿主预览页。
- `.agents/notes/`：持久化架构与踩坑备忘（参见 `.agents/notes/architecture.md`）。
- `.agents/skills/`：项目级 Agent Skills 目录。

## 常用命令

```bash
npm run lint       # Biome 代码与样式检查
npm run format     # Biome 自动格式化与安全修复
npm run typecheck  # TypeScript 类型检查
npm run build      # esbuild 打包 dist/
npm test           # 运行单元测试
npm run verify     # lint + typecheck + build + test（提交前必跑）
```

## 开发约定

- `dist/` 为构建产物，不要手改；改完源码后运行 `npm run verify` 一并更新并验证。
- 公开 MIT 仓库：禁止写入真实 API Key、个人隐私信息或具体私人角色卡/剧情名称，示例与测试用例一律使用通用占位数据。
- 本机调试环境与临时路径写在 `AGENTS.local.md`（已加入 `.gitignore`），不要提交到远端。
- 如需了解 SillyTavern 1.19.0 宿主接口与 CSS 隔离细节，先读 `.agents/notes/architecture.md`。
