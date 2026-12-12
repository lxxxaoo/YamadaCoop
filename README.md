# YamadaCoop

SillyTavern 原生第三方扩展：面向**角色卡提示词演绎测试、多分支事件链自动化跑测与 AI 自动代玩**。

## 安装到 SillyTavern

1. **Git URL 一键安装（推荐）**：在 SillyTavern「扩展 → 安装扩展」中粘贴：
   ```text
   https://github.com/lxxxaoo/YamadaCoop
   ```
2. **本地直接安装**：将本目录复制或软链接到 SillyTavern 的 `public/scripts/extensions/third-party/YamadaCoop`，刷新酒馆页面即可。

## 核心能力

1. **API 切换与设置**
   - 一键切换 **酒馆当前连接** / **酒馆 Connection Profile**（免重复填 Key） / **自定义 OpenAI 兼容 API**（支持配置 URL、Key、Model、Max Tokens、Temperature）。
   - 内置「测试当前连接」按钮，并支持角色回复阶段临时切换预设与轮间延迟（防限流）。
2. **上下文可见范围、正则提取与世界书条目级勾选**
   - 可配置可见最近楼数（1–200）、消息角色过滤（全部 / 仅对话 / 仅角色回复）、单条字数上限。
   - **正则上下文提取**：支持配置正则表达式与捕获组，剥离 `<thinking>`、`<UpdateVariable>` 或状态栏，仅把匹配正文喂给测试 AI，并提供实时提取预览。
   - **世界书条目级勾选**：按世界书搜索并勾选特定条目（如《雾人的新女王》事件条目）直接作为测试 AI 可见资料，不改角色卡绑定，支持按聊天单独覆盖。
3. **可配置 Prompt 模板**
   - 自由编辑 `System Prompt 模板` 与 `每轮末条指令模板`，支持 `{{user}}`、`{{char}}`、`{{task}}`、`{{worldbook}}`、`{{char_card}}`、`{{round}}`、`{{total_rounds}}` 及 `{{#if ...}}...{{/if}}` 条件块，并支持一键恢复默认。
4. **测试任务配置与长程自动跑测**
   - 按聊天保存本次任务目标（例如“保持善良选项，推进某事件链走向指定结局”），支持 **1–500 轮** 自动运行（快捷预设 `10` / `30` / `100` 轮）。
   - 支持**停止条件正则**（如 `往事归档|终局`）：角色回复命中即自动收尾；支持随时手动停止与切聊天自动保护。

## 开发与验证

```bash
npm install
npm run verify   # TypeScript 类型检查 + esbuild 构建 + 单元测试
```

本地预览：启动静态服务器打开 `preview/index.html?open=task`、`?open=context` 或 `?open=api`。
