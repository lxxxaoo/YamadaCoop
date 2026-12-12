# YamadaCoop

SillyTavern 原生第三方扩展：让 AI 代玩 / 自动陪玩，兼容角色卡自带的 MVU、EJS、世界书、正则与预设管线。

## 安装到 SillyTavern

1. **方式一（Git URL 一键安装，推荐）**：在 SillyTavern「扩展 → 安装扩展」中粘贴仓库地址：
   ```text
   https://github.com/lxxxaoo/YamadaCoop
   ```
2. **方式二（本地直接安装）**：将本目录复制或软链接到 SillyTavern 的 `public/scripts/extensions/third-party/YamadaCoop`，刷新酒馆页面即可生效。

> `dist/index.js` 与 `dist/style.css` 为扩展运行产物；修改源码后请重新运行 `npm run build`。

## 核心能力

- **三种玩家规划 API 模式**：
  - 复用酒馆当前连接（默认，零额外配置）；
  - 复用酒馆 **Connection Manager Profile**（直接下拉选用已有配置，无需重复明文填 API Key）；
  - 自定义 OpenAI 兼容 HTTP 端点。
- **原生角色回复管线**：发送玩家楼层后直接调用酒馆原生 `Generate('normal')`，保留角色卡自带的世界书递归、MVU 变量更新、EJS 与正则；发送期间自动暂存并恢复 `#send_textarea` 里的草稿。
- **按聊天隔离陪玩状态**：每个聊天的游玩方向和可选独立世界书存在 `chat_metadata`，互不串线；切聊天时自动中止运行，防止发错楼层。
- **独立世界书增强**：不修改角色卡绑定，支持常量/关键词/正则/副关键词逻辑与字数预算，且会在生成玩家行动后**带入本轮行动重扫**再触发角色回复。
- **随时刹停**：支持 1–50 楼自动推进或单轮手动发送，运行中可随时中止规划或角色回复。

## 开发与验证

```bash
npm install
npm run verify   # TypeScript 类型检查 + esbuild 构建 + 单元测试
```

本地预览：启动静态服务器打开 `preview/index.html?open=play` 或 `?open=settings`。
