# YamadaCoop 架构与 SillyTavern 1.19.0 适配备忘

记录在开发与实机调试中验证过的关键约束，避免后续改动踩回旧坑。

## 1. 三层配置隔离

- **`GlobalSettings`**（`extensionSettings.yamada_coop`）：仅存放跨聊天共享的底层设施——总开关、悬浮球显示、玩家回复 API（`tavern` / `profile` / `custom`）、采样参数、重试与异步 MVU 超时、全局 Prompt 骨架、命名测试方案库。
- **`ChatCoopState`**（`chatMetadata.yamada_coop`）：按聊天隔离的业务配置——顶级行动方式（`ai` | `option`）、选项直选规则、本次任务目标、轮数、停止守卫、AI 上下文（扮演指南、Persona/角色卡注入、历史过滤与正则、世界书条目勾选、元信息开关、MVU 变量路径）。
- **`SavedTestProfile`**：与 `ChatCoopConfig` 1:1 对齐，不绑定本地 API / Connection Profile ID，导入导出 JSON 后可在不同环境直接复用。

## 2. SillyTavern 1.19.0 宿主接口要点

- **绝不修改角色回复预设**：角色回复是被测对象（SUT），`plannerPresetMode` 仅用于玩家回复生成器（Planner）。
- **Connection Profile 模型兜底**：`ConnectionManagerRequestService.sendRequest` 在 `includePreset: false` 且 `profile.model` 为空时会省略 `model` 字段导致 DeepSeek 等接口报 `missing field 'model'`；必须通过 `resolveFallbackModelForProfile()` 从 `chatCompletionSettings` 补全。
- **错误链展开**：`ConnectionManagerRequestService` 会把真实错误包在 `Error('API request failed', { cause })` 中，统一使用 `formatDetailedError()` 递归展开 `cause`。
- **一键自更新路径**：`/api/extensions/update` 接收的是裸目录名（`YamadaCoop`），**不能**带 `third-party/` 前缀。
- **异步 MVU 等待**：每轮在触发角色回复前预先监听 `mag_variable_update_started` / `mag_variable_update_ended` / `mag_variable_update_ended_for_zod`，并轮询 `Mvu.isDuringExtraAnalysis()`；注意额外解析未发射 start 事件时需有 1.5s 宽限退出，防止卡死到 45s 超时。
- **角色回复重试**：重试角色回复时必须传 `retryReplyOnly: true`，跳过再次发送用户消息，避免聊天中出现重复玩家楼层。

## 3. UI 与样式隔离要点

- SillyTavern 全局 CSS 会强改 `input[type="checkbox"]`（白底 + `::before` 伪元素）并隐藏 `<select>` 箭头；所有 `#yc-root` 与 `#yc-st-extension-settings .yc-st-config` 控件必须显式重置 `appearance` 与伪元素。
- 酒馆扩展抽屉的 `.inline-drawer-content` 不可直接写 `display: flex`（会破坏 jQuery `.slideToggle()`），必须包一层 `.yc-st-config`。
- 打开酒馆原生扩展抽屉需点击 `#extensions-settings-button .drawer-toggle`，而非外层容器。
- 大窗口编辑器 `#yc-editor-modal` 挂载在 `#yc-root` 内（`z-index: 3100`），层级高于悬浮面板（`3050`）与扩展抽屉。
