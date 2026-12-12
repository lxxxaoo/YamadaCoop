# YamadaCoop

SillyTavern 原生第三方扩展：面向**角色卡提示词演绎测试、多分支事件链自动化跑测与 AI 自动代玩**。

## 安装到 SillyTavern

1. **Git URL 一键安装（推荐）**：在 SillyTavern「扩展 → 安装扩展」中粘贴：
   ```text
   https://github.com/lxxxaoo/YamadaCoop
   ```
2. **本地直接安装**：将本目录复制或软链接到 SillyTavern 的 `public/scripts/extensions/third-party/YamadaCoop`，刷新酒馆页面即可。

## 界面分布

- **酒馆原生「扩展程序 → YamadaCoop」面板**（全局低频配置）：总开关（启用/停用扩展）、**API 与运行**（连接模式、Connection Profile、自定义 API、预设、异步 MVU 等待、重试）以及 **Prompt 模板**。
- **右下角悬浮面板**（高频易变操作）：
  - **任务**：**命名测试方案（保存 / 一键切换 / 删除，扩展抽屉支持 JSON 导入导出）**、最近对话速览、本次任务目标、运行轮数（1–500）、**AI 主动判定停止（`[YAMADA_STOP: 原因]`）** + 可选硬停止正则、手动单轮输入、Dry-Run 完整 Prompt 预览、开始/停止；
  - **上下文 / 正则 / 世界书**：上下文可见范围、**正则提取（默认仅作用于角色回复，防误删玩家发言）与紧邻的实时提取/原文预览**、**优先置顶当前绑定（聊天 / 角色 / 全局）的世界书条目勾选（带跨书已选汇总与清空全部）**、可选 MVU 变量注入与状态守卫。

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
4. **测试任务配置、异步 MVU 兼容与 Dry-Run 预览**
   - 按聊天保存本次任务目标（例如“保持善良选项，推进某事件链走向指定结局”），支持 **1–500 轮** 自动运行（快捷预设 `10` / `30` / `100` 轮）与单轮失败自动重试（0–3 次）。
   - **异步 MVU 兼容**：每轮角色回复后自动监听 `mag_variable_update_started` / `mag_variable_update_ended` 与 `Mvu.isDuringExtraAnalysis()`，等异步变量更新（含额外模型解析）彻底完成后再规划下一轮。
   - **可选 MVU 变量注入与守卫**：支持指定变量路径（如 `stat_data.事件.雾人新女王`）注入 `{{variables}}`，支持按回复正则或变量条件（如 `stat_data.事件.雾人新女王.阶段 == 终局`）自动停止，以及监测变量连续 N 轮无变化自动暂停。
   - **Dry-Run 预览**：一键查看发给测试 AI 的完整 `messages`、字数与估算 Token 数（不发请求、不改聊天），支持一键复制。

## 开发与验证

```bash
npm install
npm run verify   # TypeScript 类型检查 + esbuild 构建 + 单元测试
```

本地预览：启动静态服务器打开 `preview/index.html?open=task`、`?open=context` 或 `?open=api`。
