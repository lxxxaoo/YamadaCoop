import { filterContextMessages } from '../core/context';
import { extractAutoOptions } from '../core/options';
import type { CoopRunner } from '../core/runner';
import {
  countSelectedEntries,
  DEFAULT_PROMPT_SKELETON,
  normalizeChatState,
  normalizeGlobalSettings,
  normalizeSavedProfiles,
} from '../core/settings';
import { DEFAULT_SUITE_EXAMPLE_YAML, parseSuiteText, type SuiteSnapshot } from '../core/suite';
import type { SuiteRunner } from '../core/suite-runner';
import type {
  ActionMode,
  AutoOptionSelectMode,
  BoundWorldbookInfo,
  ChatCoopState,
  ContextRoleFilter,
  DryRunResult,
  GlobalSettings,
  PlannerApiMode,
  PlannerPresetMode,
  RegexApplyScope,
  RegexExtractMode,
  RegexNoMatchBehavior,
  RunnerLogEntry,
  RunnerSnapshot,
  SavedTestProfile,
  WorldbookBindTag,
  WorldbookEntrySummary,
} from '../core/types';
import { formatSelectedVariables } from '../core/variables';
import { summarizeWorldbookEntries } from '../core/worldbook';
import { formatDetailedError, type SillyTavernHostAdapter } from '../host/sillytavern';

export type RunnerTab = 'run' | 'action' | 'suite' | 'logs';
export type ConfigTab = 'engine' | 'skeleton';

const EXTENSION_DRAWER_ID = 'yc-st-extension-settings';
const SUITE_DRAFT_STORAGE_KEY = 'yamada_coop_suite_draft_v1';

const BIND_TAG_LABELS: Record<WorldbookBindTag, string> = {
  chat: '聊天',
  character: '角色',
  character_extra: '角色附加',
  global: '全局',
};

const SELECT_MODE_LABELS: Record<AutoOptionSelectMode, string> = {
  random: '随机选择',
  fixed: '固定序号',
  cycle: '依次轮换',
};

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function estimateTokensRough(text: string): number {
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else nonAscii++;
  }
  return Math.ceil(ascii / 4 + nonAscii / 1.5);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function makeProfileId(): string {
  return `yc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface LargeEditorOptions {
  title: string;
  description?: string;
  value: string;
  placeholder?: string;
  monospace?: boolean;
  chips?: string[];
  onSave: (nextValue: string) => void;
}

export class YamadaCoopUI {
  private root: HTMLDivElement | null = null;
  private configContainer: HTMLDivElement | null = null;
  private isOpen = false;
  private globalSettings: GlobalSettings;
  private chatState: ChatCoopState;
  private unsubRunner: (() => void) | null = null;
  private unsubSuite: (() => void) | null = null;
  private unsubLogs: (() => void) | null = null;
  private unsubEvents: (() => void)[] = [];
  private timerInterval: number | null = null;
  private latestSnapshot: RunnerSnapshot | null = null;

  private currentWorldbook = '';
  private currentWorldbookEntries: WorldbookEntrySummary[] = [];
  private boundWorldbooks: BoundWorldbookInfo[] = [];
  private worldbookSearch = '';
  private previewDebounceTimer: number | null = null;
  private activeEditorSave: ((nextValue: string) => void) | null = null;

  // Runner floating panel elements
  private launcherBtn!: HTMLButtonElement;
  private panelEl!: HTMLDivElement;
  private modeBadgeEl!: HTMLSpanElement;
  private badgeEl!: HTMLSpanElement;
  private timerEl!: HTMLSpanElement;
  private subtitleEl!: HTMLDivElement;
  private statusBarEl!: HTMLDivElement;

  // Run tab elements
  private profileSelect!: HTMLSelectElement;
  private saveProfileBtn!: HTMLButtonElement;
  private deleteProfileBtn!: HTMLButtonElement;
  private segAiBtn!: HTMLButtonElement;
  private segOptionBtn!: HTMLButtonElement;

  private runAiBlock!: HTMLDivElement;
  private taskInput!: HTMLTextAreaElement;
  private runOptionBlock!: HTMLDivElement;
  private optionSummaryMetaEl!: HTMLDivElement;
  private runFallbackCheck!: HTMLInputElement;
  private runFallbackTaskWrap!: HTMLDivElement;
  private fallbackTaskInput!: HTMLTextAreaElement;

  private roundsInput!: HTMLInputElement;
  private stopGuardSummaryEl!: HTMLSpanElement;
  private enableAiStopRow!: HTMLLabelElement;
  private enableAiStopCheck!: HTMLInputElement;
  private stopRegexInput!: HTMLInputElement;
  private varStopExprInput!: HTMLInputElement;
  private stallLimitInput!: HTMLInputElement;
  private pureOptionVarPathWrap!: HTMLDivElement;
  private pureOptionVarPathInput!: HTMLInputElement;

  private manualInput!: HTMLInputElement;
  private manualSendBtn!: HTMLButtonElement;
  private dryRunBtn!: HTMLButtonElement;
  private startBtn!: HTMLButtonElement;
  private stopBtn!: HTMLButtonElement;

  // Action config tab elements
  private actionOptionSection!: HTMLDivElement;
  private optBlockPatternInput!: HTMLInputElement;
  private optItemPatternInput!: HTMLInputElement;
  private optSelectModeSelect!: HTMLSelectElement;
  private optFixedIndexWrap!: HTMLDivElement;
  private optFixedIndexInput!: HTMLInputElement;
  private actionFallbackCheck!: HTMLInputElement;
  private optPreviewBadgeEl!: HTMLSpanElement;
  private optPreviewListEl!: HTMLDivElement;

  private actionAiWrapper!: HTMLDivElement;
  private actionAiCollapse!: HTMLDetailsElement;
  private actionAiDirectHost!: HTMLDivElement;
  private actionAiCollapseBody!: HTMLDivElement;
  private actionAiContent!: HTMLDivElement;

  private globalRulesInput!: HTMLTextAreaElement;
  private includePersonaCheck!: HTMLInputElement;
  private includeCharCardCheck!: HTMLInputElement;

  private historyWindowInput!: HTMLInputElement;
  private maxCharsInput!: HTMLInputElement;
  private roleFilterSelect!: HTMLSelectElement;
  private regexEnabledCheck!: HTMLInputElement;
  private regexDetailWrap!: HTMLDivElement;
  private regexScopeSelect!: HTMLSelectElement;
  private regexModeSelect!: HTMLSelectElement;
  private regexPatternInput!: HTMLInputElement;
  private regexFlagsInput!: HTMLInputElement;
  private regexNoMatchSelect!: HTMLSelectElement;
  private regexPreviewBadgeEl!: HTMLSpanElement;
  private regexPreviewListEl!: HTMLDivElement;

  private wbSelect!: HTMLSelectElement;
  private wbSearchInput!: HTMLInputElement;
  private wbListEl!: HTMLDivElement;
  private wbSummaryEl!: HTMLSpanElement;
  private includeLoreMetaCheck!: HTMLInputElement;
  private loreBudgetInput!: HTMLInputElement;

  private varPathsInput!: HTMLTextAreaElement;
  private varPreviewHintEl!: HTMLDivElement;

  // Logs tab elements
  private logCountBadgeEl!: HTMLSpanElement;
  private logListEl!: HTMLDivElement;

  // Suite tab elements
  private suiteFileInput!: HTMLInputElement;
  private suiteScriptInput!: HTMLTextAreaElement;
  private suiteValidationEl!: HTMLDivElement;
  private suiteInterceptAlertsCheck!: HTMLInputElement;
  private suiteStartBtn!: HTMLButtonElement;
  private suiteStopBtn!: HTMLButtonElement;
  private suiteStatusEl!: HTMLDivElement;
  private suiteResultsEl!: HTMLDivElement;

  // Dry-run overlay elements
  private dryRunOverlayEl!: HTMLDivElement;
  private dryRunStatsEl!: HTMLDivElement;
  private dryRunListEl!: HTMLDivElement;

  // Large modal editor elements
  private editorModalEl!: HTMLDivElement;
  private editorTitleEl!: HTMLDivElement;
  private editorDescEl!: HTMLDivElement;
  private editorToolbarEl!: HTMLDivElement;
  private editorTextareaEl!: HTMLTextAreaElement;
  private editorStatsEl!: HTMLDivElement;

  // Native ST Extensions Drawer config elements
  private stEnabledCheck: HTMLInputElement | null = null;
  private stShowBallCheck: HTMLInputElement | null = null;
  private stUpdateBtn: HTMLButtonElement | null = null;
  private stUpdateHint: HTMLDivElement | null = null;

  private apiModeSelect: HTMLSelectElement | null = null;
  private profileSectionEl: HTMLDivElement | null = null;
  private connProfileSelect: HTMLSelectElement | null = null;
  private customApiSectionEl: HTMLDivElement | null = null;
  private customUrlInput: HTMLInputElement | null = null;
  private customKeyInput: HTMLInputElement | null = null;
  private customModelInput: HTMLInputElement | null = null;

  private plannerPresetWrapEl: HTMLDivElement | null = null;
  private plannerPresetModeRowEl: HTMLDivElement | null = null;
  private plannerPresetModeSelect: HTMLSelectElement | null = null;
  private plannerPresetExistingWrap: HTMLDivElement | null = null;
  private plannerPresetNameSelect: HTMLSelectElement | null = null;
  private plannerSamplingWrap: HTMLDivElement | null = null;
  private samplingMaxTokensInput: HTMLInputElement | null = null;
  private samplingTempInput: HTMLInputElement | null = null;
  private samplingTopPInput: HTMLInputElement | null = null;
  private samplingFreqPenInput: HTMLInputElement | null = null;
  private samplingPresPenInput: HTMLInputElement | null = null;
  private testConnBtn: HTMLButtonElement | null = null;
  private testConnHint: HTMLDivElement | null = null;

  private roundDelayInput: HTMLInputElement | null = null;
  private maxRetriesInput: HTMLInputElement | null = null;
  private retryDelayInput: HTMLInputElement | null = null;
  private waitMvuCheck: HTMLInputElement | null = null;
  private mvuTimeoutInput: HTMLInputElement | null = null;
  private profilesCountHint: HTMLSpanElement | null = null;
  private importFileInput: HTMLInputElement | null = null;

  private sysTemplateInput: HTMLTextAreaElement | null = null;
  private turnTemplateInput: HTMLTextAreaElement | null = null;

  constructor(
    private readonly host: SillyTavernHostAdapter,
    private readonly runner: CoopRunner,
    private readonly suiteRunner: SuiteRunner,
  ) {
    this.globalSettings = this.host.readGlobalSettings();
    this.chatState = this.host.readChatState();
  }

  mount(): void {
    if (this.root) return;

    this.mountFloatingRoot();
    this.mountSTExtensionConfig();
    this.bindHostEvents();

    this.unsubRunner = this.runner.subscribe(snap => this.renderRunnerSnapshot(snap));
    this.unsubSuite = this.suiteRunner.subscribe(snap => this.renderSuiteSnapshot(snap));
    this.unsubLogs = this.runner.subscribeLogs(logs => this.renderLogs(logs));

    this.syncAllUiFromState();
    this.loadSavedSuiteDraft();
    void this.refreshWorldbookDropdown(true);
    this.updateVisibilityFromEnabled();
  }

  unmount(): void {
    this.stopTimerLoop();
    if (this.previewDebounceTimer !== null) {
      window.clearTimeout(this.previewDebounceTimer);
      this.previewDebounceTimer = null;
    }
    this.unsubRunner?.();
    this.unsubRunner = null;
    this.unsubSuite?.();
    this.unsubSuite = null;
    this.unsubLogs?.();
    this.unsubLogs = null;
    for (const off of this.unsubEvents) off();
    this.unsubEvents = [];
    this.root?.remove();
    this.root = null;
    this.configContainer?.remove();
    this.configContainer = null;
  }

  open(tab?: RunnerTab): void {
    if (tab) this.switchRunnerTab(tab);
    this.isOpen = true;
    this.panelEl?.classList.remove('yc-hidden');
    this.refreshContextHeader();
    this.refreshOptionAndRegexPreviews();
  }

  close(): void {
    this.isOpen = false;
    this.panelEl?.classList.add('yc-hidden');
  }

  openConfig(tab?: ConfigTab): void {
    if (tab) this.switchConfigTab(tab);
    const extToggle =
      document.querySelector<HTMLElement>('#extensions-settings-button .drawer-toggle') ??
      document.getElementById('extensions-settings-button');
    const extDrawer = document.getElementById('extensions_settings') as HTMLElement | null;
    if (extToggle && extDrawer && !extDrawer.classList.contains('openDrawer')) {
      extToggle.click();
    }
    const toggle = this.configContainer?.querySelector<HTMLElement>('.inline-drawer-toggle');
    const content = this.configContainer?.querySelector<HTMLElement>('.inline-drawer-content');
    if (toggle && content && window.getComputedStyle(content).display === 'none') {
      toggle.click();
    }
    this.configContainer?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  openLargeEditor(opts: LargeEditorOptions): void {
    this.activeEditorSave = opts.onSave;
    this.editorTitleEl.textContent = opts.title;
    this.editorDescEl.textContent = opts.description ?? '';
    this.editorDescEl.classList.toggle('yc-hidden', !opts.description);
    this.editorTextareaEl.value = opts.value;
    this.editorTextareaEl.placeholder = opts.placeholder ?? '';
    this.editorTextareaEl.classList.toggle('yc-mono', Boolean(opts.monospace));

    const chips = opts.chips ?? [];
    if (chips.length > 0) {
      this.editorToolbarEl.classList.remove('yc-hidden');
      this.editorToolbarEl.innerHTML =
        `<span class="yc-modal-toolbar-label">插入变量：</span>` +
        chips
          .map(c => `<button type="button" class="yc-chip" data-insert="${escapeHtml(c)}">${escapeHtml(c)}</button>`)
          .join('');
    } else {
      this.editorToolbarEl.classList.add('yc-hidden');
      this.editorToolbarEl.innerHTML = '';
    }

    this.updateEditorStats();
    this.editorModalEl.classList.remove('yc-hidden');
    window.setTimeout(() => {
      this.editorTextareaEl.focus();
      this.editorTextareaEl.scrollTop = 0;
      this.editorTextareaEl.setSelectionRange(0, 0);
    }, 0);
  }

  closeLargeEditor(commit: boolean): void {
    if (commit && this.activeEditorSave) {
      this.activeEditorSave(this.editorTextareaEl.value);
    }
    this.activeEditorSave = null;
    this.editorModalEl.classList.add('yc-hidden');
  }

  private updateEditorStats(): void {
    const val = this.editorTextareaEl.value;
    const lines = val ? val.split('\n').length : 0;
    this.editorStatsEl.textContent = `${val.length} 字符 · ${lines} 行 · ~${estimateTokensRough(val)} tokens`;
  }

  private insertAtEditorCursor(snippet: string): void {
    const el = this.editorTextareaEl;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, start) + snippet + el.value.slice(end);
    const nextPos = start + snippet.length;
    el.focus();
    el.setSelectionRange(nextPos, nextPos);
    this.updateEditorStats();
  }

  // ==================== Mount Floating Panel & Modal ====================

  private mountFloatingRoot(): void {
    const root = document.createElement('div');
    root.id = 'yc-root';
    root.innerHTML = `
      <button id="yc-launcher" type="button" title="打开 YamadaCoop 自动代玩面板" data-busy="false">
        <span class="yc-dot"></span>
        <span>YamadaCoop</span>
      </button>

      <div id="yc-panel" class="yc-hidden" role="dialog" aria-label="YamadaCoop">
        <div class="yc-header">
          <div class="yc-brand">
            <div class="yc-title-row">
              <span class="yc-title">YamadaCoop</span>
              <span id="yc-mode-badge" class="yc-mode-badge" data-mode="ai">AI</span>
              <span id="yc-status-badge" class="yc-badge" data-state="idle">就绪</span>
              <span id="yc-timer" class="yc-timer yc-hidden">00:00</span>
            </div>
            <div id="yc-subtitle" class="yc-subtitle">未打开角色聊天</div>
          </div>
          <div class="yc-row-gap">
            <button id="yc-open-global-btn" class="yc-btn yc-btn-sm" type="button" title="前往酒馆扩展栏配置全局 API 与骨架模板">⚙ 全局</button>
            <button id="yc-close-btn" class="yc-icon-btn" type="button" title="收起面板">×</button>
          </div>
        </div>

        <div class="yc-tabs" style="padding: 0 14px;">
          <button class="yc-tab yc-active" type="button" data-yc-rtab="run">运行</button>
          <button class="yc-tab" type="button" data-yc-rtab="action">行动配置</button>
          <button class="yc-tab" type="button" data-yc-rtab="suite">剧本</button>
          <button class="yc-tab" type="button" data-yc-rtab="logs">日志</button>
        </div>

        <div class="yc-body">
          <!-- Tab 1: 运行 -->
          <div class="yc-runner-pane yc-runner-pane-run" data-yc-rpane="run">
            <div class="yc-run-scroll">
              <!-- 测试方案栏 -->
              <div class="yc-row-gap">
                <select id="yc-profile-select" class="yc-select" style="flex:1; height:28px; font-size:12px;" title="切换本聊天的测试方案（不影响全局 API）">
                  <option value="">（当前聊天自定义配置）</option>
                </select>
                <button id="yc-profile-save-btn" class="yc-btn yc-btn-sm" type="button" title="保存当前聊天的全部测试配置为方案">保存</button>
                <button id="yc-profile-del-btn" class="yc-btn yc-btn-sm yc-btn-danger" type="button" title="删除选中的测试方案" disabled>删</button>
              </div>

              <!-- 顶级行动方式切换 -->
              <div class="yc-segmented" role="tablist" aria-label="行动方式">
                <button id="yc-seg-ai" class="yc-seg-btn yc-active" type="button" data-action-mode="ai">AI 生成</button>
                <button id="yc-seg-option" class="yc-seg-btn" type="button" data-action-mode="option">选项直选</button>
              </div>

              <!-- AI 模式主区 -->
              <div id="yc-run-ai-block" class="yc-field">
                <label class="yc-label" for="yc-task-input">
                  <span>本次任务目标</span>
                  <span class="yc-label-actions">
                    <button type="button" class="yc-expand-btn" data-expand="task">⤢ 放大编辑</button>
                  </span>
                </label>
                <textarea id="yc-task-input" class="yc-textarea" rows="4" placeholder="例如：测试主线分支，始终选择善意且推动调查的行动，直到事件达成结局…"></textarea>
              </div>

              <!-- 选项直选模式主区 -->
              <div id="yc-run-option-block" class="yc-field yc-hidden" style="gap: 8px;">
                <div class="yc-option-card">
                  <div class="yc-option-card-head">
                    <span class="yc-option-card-title">正则选项直选（跳过 AI 规划）</span>
                    <button id="yc-jump-option-cfg" class="yc-btn yc-btn-sm" type="button">配置规则 →</button>
                  </div>
                  <div id="yc-option-summary-meta" class="yc-option-card-meta">策略：随机选择 · 正在检测最新回复…</div>
                </div>
                <label class="yc-check">
                  <input id="yc-run-fallback-check" type="checkbox" />
                  <span>未命中选项时回退至 AI 生成（不勾选则直接暂停）</span>
                </label>
                <div id="yc-run-fallback-task-wrap" class="yc-field yc-hidden">
                  <label class="yc-label" for="yc-fallback-task-input">
                    <span>回退 AI 任务目标</span>
                    <span class="yc-label-actions">
                      <button type="button" class="yc-expand-btn" data-expand="task">⤢ 放大编辑</button>
                    </span>
                  </label>
                  <textarea id="yc-fallback-task-input" class="yc-textarea" rows="3" placeholder="仅当本轮未匹配到任何选项时，由 AI 按此目标生成玩家行动…"></textarea>
                </div>
              </div>

              <!-- 轮数控制 -->
              <div class="yc-action-row">
                <label class="yc-rounds-wrap" for="yc-rounds-input">
                  <span>计划轮数</span>
                  <input id="yc-rounds-input" class="yc-input yc-rounds-input" type="number" min="1" max="500" value="10" />
                </label>
                <div class="yc-chips">
                  <button class="yc-chip" type="button" data-yc-rounds="10">10轮</button>
                  <button class="yc-chip" type="button" data-yc-rounds="30">30轮</button>
                  <button class="yc-chip" type="button" data-yc-rounds="100">100轮</button>
                </div>
              </div>

              <!-- 统一停止守卫 -->
              <details id="yc-stop-guard-details" class="yc-collapse">
                <summary>
                  <span class="yc-collapse-title">停止守卫</span>
                  <span id="yc-stop-guard-summary" class="yc-collapse-summary">AI自停</span>
                </summary>
                <div class="yc-collapse-body">
                  <label id="yc-enable-ai-stop-row" class="yc-check">
                    <input id="yc-enable-ai-stop-check" type="checkbox" checked />
                    <span>允许 AI 主动判定停止（输出 [YAMADA_STOP: 原因]）</span>
                  </label>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-stop-regex-input">回复停止正则（匹配角色回复即停）</label>
                    <input id="yc-stop-regex-input" class="yc-input" type="text" placeholder="例如：结局达成|任务完成|THE END" />
                  </div>
                  <div class="yc-grid-2">
                    <div class="yc-field">
                      <label class="yc-label" for="yc-var-stop-input">MVU 变量停止表达式</label>
                      <input id="yc-var-stop-input" class="yc-input" type="text" placeholder="如：好感度 >= 80" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-stall-limit-input">变量无变化暂停轮数</label>
                      <input id="yc-stall-limit-input" class="yc-input" type="number" min="0" max="50" value="0" title="0 表示关闭" />
                    </div>
                  </div>
                  <div id="yc-pure-opt-varpath-wrap" class="yc-field yc-hidden">
                    <label class="yc-label" for="yc-pure-opt-varpath-input">停滞检测变量路径（逗号或换行分隔）</label>
                    <input id="yc-pure-opt-varpath-input" class="yc-input" type="text" placeholder="例如：当前阶段, 任务进度" />
                  </div>
                </div>
              </details>

              <!-- 手动单轮发送 -->
              <div class="yc-row-gap">
                <input id="yc-manual-input" class="yc-input" type="text" style="flex:1; height:30px;" placeholder="手动单轮行动（Ctrl+Enter 直接发送）…" />
                <button id="yc-manual-send-btn" class="yc-btn" type="button" style="height:30px;">发送</button>
              </div>
            </div>

            <!-- 底部固定操作栏 -->
            <div class="yc-run-footer">
              <div id="yc-status-bar" class="yc-status-bar" data-error="false">就绪</div>
              <div class="yc-action-row">
                <button id="yc-dryrun-btn" class="yc-btn" type="button" title="预览将发送给 AI 的完整 Prompt">预览 Prompt</button>
                <div class="yc-btn-group">
                  <button id="yc-stop-btn" class="yc-btn yc-btn-danger" type="button" disabled>停止</button>
                  <button id="yc-start-btn" class="yc-btn yc-btn-primary" type="button">开始任务</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Tab 2: 行动配置 -->
          <div class="yc-runner-pane yc-hidden" data-yc-rpane="action">
            <!-- 分区 A：选项直选规则与实时预览（仅在 option 模式显示） -->
            <div id="yc-action-option-section" class="yc-section yc-hidden" style="padding-top: 2px;">
              <div class="yc-section-head">
                <h4 class="yc-section-title">选项直选规则与实时预览</h4>
                <span id="yc-opt-preview-badge" class="yc-badge">未检测</span>
              </div>
              <div class="yc-field">
                <label class="yc-label" for="yc-opt-block-input">块定位正则（有捕获组取第 1 组）</label>
                <input id="yc-opt-block-input" class="yc-input" type="text" placeholder="<options>([\\s\\S]*?)</options>" />
              </div>
              <div class="yc-field">
                <label class="yc-label" for="yc-opt-item-input">选项行正则（逐项提取文本）</label>
                <input id="yc-opt-item-input" class="yc-input" type="text" placeholder="^\\s*\\d+[\\.、\\)]\\s*(.+)$" />
              </div>
              <div class="yc-grid-2">
                <div class="yc-field">
                  <label class="yc-label" for="yc-opt-mode-select">选择策略</label>
                  <select id="yc-opt-mode-select" class="yc-select">
                    <option value="random">随机选择</option>
                    <option value="fixed">固定选择第 N 项</option>
                    <option value="cycle">依次轮换（1→2→…）</option>
                  </select>
                </div>
                <div id="yc-opt-fixed-wrap" class="yc-field yc-hidden">
                  <label class="yc-label" for="yc-opt-fixed-input">固定序号（从 1 开始）</label>
                  <input id="yc-opt-fixed-input" class="yc-input" type="number" min="1" max="50" value="1" />
                </div>
              </div>
              <label class="yc-check">
                <input id="yc-action-fallback-check" type="checkbox" />
                <span>未命中选项时回退至 AI 生成</span>
              </label>
              <div class="yc-regex-preview-box">
                <div class="yc-box-head">
                  <span>最新角色回复解析结果</span>
                  <button id="yc-opt-refresh-btn" class="yc-btn yc-btn-sm" type="button">刷新</button>
                </div>
                <div id="yc-opt-preview-list" class="yc-regex-preview-list"></div>
              </div>
            </div>

            <!-- 分区 B：AI 决策上下文与资料（AI 模式直接展开；混合模式折叠；纯直选模式隐藏） -->
            <div id="yc-action-ai-wrapper">
              <div id="yc-action-ai-direct"></div>
              <details id="yc-action-ai-collapse" class="yc-collapse yc-hidden">
                <summary>
                  <span class="yc-collapse-title">回退 AI 决策上下文与资料</span>
                  <span class="yc-collapse-summary">仅未命中选项时使用</span>
                </summary>
                <div id="yc-action-ai-collapse-body" class="yc-collapse-body"></div>
              </details>

              <div id="yc-action-ai-content">
                <!-- B1: 扮演指南与人设 -->
                <div class="yc-section">
                  <div class="yc-section-head">
                    <h4 class="yc-section-title">玩家扮演指南与人设注入</h4>
                    <button id="yc-edit-skeleton-btn" class="yc-btn yc-btn-sm" type="button" title="前往酒馆扩展栏编辑全局 Prompt 骨架">骨架模板 →</button>
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-global-rules-input">
                      <span>玩家扮演指南与输出约束（长期风格、字数限制等）</span>
                      <span class="yc-label-actions">
                        <button type="button" class="yc-expand-btn" data-expand="globalRules">⤢ 放大编辑</button>
                      </span>
                    </label>
                    <textarea id="yc-global-rules-input" class="yc-textarea" rows="3" placeholder="例如：始终以冷静克制的口吻行动；每次回复控制在 80 字以内；不代替 NPC 发言…"></textarea>
                  </div>
                  <label class="yc-check">
                    <input id="yc-include-persona-check" type="checkbox" checked />
                    <span>注入玩家角色设定（酒馆笑脸 Persona）</span>
                  </label>
                  <label class="yc-check">
                    <input id="yc-include-char-check" type="checkbox" checked />
                    <span>注入当前角色卡设定（描述 / 性格 / 场景）</span>
                  </label>
                </div>

                <!-- B2: 历史范围与正文正则提取 -->
                <div class="yc-section">
                  <div class="yc-section-head">
                    <h4 class="yc-section-title">历史范围与正文正则提取</h4>
                    <span id="yc-regex-preview-badge" class="yc-badge">未启用正则</span>
                  </div>
                  <div class="yc-grid-2">
                    <div class="yc-field">
                      <label class="yc-label" for="yc-history-window">历史消息条数</label>
                      <input id="yc-history-window" class="yc-input" type="number" min="1" max="200" value="20" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-max-chars">单条字符上限（0不限）</label>
                      <input id="yc-max-chars" class="yc-input" type="number" min="0" max="50000" value="0" />
                    </div>
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-role-filter">消息角色过滤</label>
                    <select id="yc-role-filter" class="yc-select">
                      <option value="all">全部消息（含系统）</option>
                      <option value="dialog">仅对话（玩家 + 角色）</option>
                      <option value="assistant_only">仅角色回复</option>
                    </select>
                  </div>
                  <label class="yc-check">
                    <input id="yc-regex-enabled" type="checkbox" />
                    <span>启用正则提取正文（剥离状态栏/思维链等干扰内容）</span>
                  </label>
                  <div id="yc-regex-detail-wrap" class="yc-field yc-hidden" style="gap: 8px;">
                    <div class="yc-grid-2">
                      <div class="yc-field">
                        <label class="yc-label" for="yc-regex-scope">作用范围</label>
                        <select id="yc-regex-scope" class="yc-select">
                          <option value="assistant_only">仅角色回复（推荐）</option>
                          <option value="all">全部消息</option>
                        </select>
                      </div>
                      <div class="yc-field">
                        <label class="yc-label" for="yc-regex-mode">提取方式</label>
                        <select id="yc-regex-mode" class="yc-select">
                          <option value="group1">优先第 1 捕获组</option>
                          <option value="full_match">完整匹配文本</option>
                        </select>
                      </div>
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-regex-pattern">提取正则</label>
                      <input id="yc-regex-pattern" class="yc-input" type="text" placeholder="例如：<content>([\\s\\S]*?)</content>" />
                    </div>
                    <div class="yc-grid-2">
                      <div class="yc-field">
                        <label class="yc-label" for="yc-regex-flags">Flags</label>
                        <input id="yc-regex-flags" class="yc-input" type="text" value="gs" />
                      </div>
                      <div class="yc-field">
                        <label class="yc-label" for="yc-regex-nomatch">未命中时</label>
                        <select id="yc-regex-nomatch" class="yc-select">
                          <option value="fallback_original">保留原文</option>
                          <option value="skip_message">跳过该条消息</option>
                        </select>
                      </div>
                    </div>
                    <div class="yc-regex-preview-box">
                      <div class="yc-box-head">
                        <span>最近消息提取预览</span>
                        <button id="yc-regex-refresh-btn" class="yc-btn yc-btn-sm" type="button">刷新</button>
                      </div>
                      <div id="yc-regex-preview-list" class="yc-regex-preview-list"></div>
                    </div>
                  </div>
                </div>

                <!-- B3: 可见世界书条目 -->
                <div class="yc-section">
                  <div class="yc-section-head">
                    <h4 class="yc-section-title">可见世界书条目</h4>
                    <span id="yc-wb-summary" class="yc-badge">已选 0 条</span>
                  </div>
                  <p class="yc-hint">勾选条目仅对当前聊天生效；AI 将直接看到勾选的条目内容。</p>
                  <div class="yc-row-gap">
                    <select id="yc-wb-select" class="yc-select" style="flex:1;">
                      <option value="">（选择世界书）</option>
                    </select>
                    <button id="yc-wb-refresh-btn" class="yc-btn yc-btn-sm" type="button">刷新</button>
                  </div>
                  <div class="yc-row-gap">
                    <input id="yc-wb-search" class="yc-input" type="text" style="flex:1; height:28px;" placeholder="搜索条目名称或关键词…" />
                    <button id="yc-wb-select-all" class="yc-btn yc-btn-sm" type="button">全选</button>
                    <button id="yc-wb-clear-book" class="yc-btn yc-btn-sm" type="button">清本书</button>
                    <button id="yc-wb-clear-all" class="yc-btn yc-btn-sm" type="button">清全部</button>
                  </div>
                  <div id="yc-wb-list" class="yc-entry-list">
                    <div class="yc-empty">请先在上方选择一本世界书</div>
                  </div>
                  <label class="yc-check">
                    <input id="yc-include-lore-meta" type="checkbox" checked />
                    <span>附带条目元信息（触发方式 / 主副激活词 / 概率）</span>
                  </label>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-lore-budget">世界书注入字符上限</label>
                    <input id="yc-lore-budget" class="yc-input" type="number" min="500" max="100000" value="12000" />
                  </div>
                </div>

                <!-- B4: MVU 变量注入 -->
                <div class="yc-section">
                  <div class="yc-section-head">
                    <h4 class="yc-section-title">MVU 变量注入与监测</h4>
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-var-paths">变量路径（每行一条或逗号分隔，支持点路径）</label>
                    <textarea id="yc-var-paths" class="yc-textarea" rows="2" placeholder="例如：\n世界.当前时间\n好感度.角色A"></textarea>
                  </div>
                  <div id="yc-var-preview-hint" class="yc-hint">未配置变量路径</div>
                </div>
              </div>
            </div>
          </div>

          <!-- Tab 3: 剧本（声明式多分支自动跑测） -->
          <div class="yc-runner-pane yc-hidden" data-yc-rpane="suite">
            <div class="yc-row-between">
              <div class="yc-row-gap">
                <button id="yc-suite-import-btn" class="yc-btn yc-btn-sm" type="button">导入 YAML/JSON</button>
                <button id="yc-suite-example-btn" class="yc-btn yc-btn-sm" type="button">加载示例</button>
                <input id="yc-suite-file-input" type="file" accept=".yaml,.yml,.json,application/json,text/yaml" class="yc-hidden" />
              </div>
              <button type="button" class="yc-expand-btn" data-expand="suiteScript">⤢ 放大编辑</button>
            </div>

            <div class="yc-field">
              <textarea id="yc-suite-script-input" class="yc-textarea yc-code-textarea" rows="7" placeholder="粘贴或导入 YAML / JSON 测试剧本（支持 defaults 模板覆盖、send、run、checkpoint、branch 原生分支与 assert）…"></textarea>
              <div id="yc-suite-validation" class="yc-hint">尚未加载剧本</div>
            </div>

            <label class="yc-check">
              <input id="yc-suite-intercept-alerts" type="checkbox" checked />
              <span>挂机时自动拦截 window.alert() 并写入日志（防弹窗阻塞）</span>
            </label>

            <div class="yc-action-row">
              <div id="yc-suite-status" class="yc-hint" style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">就绪</div>
              <div class="yc-btn-group">
                <button id="yc-suite-stop-btn" class="yc-btn yc-btn-danger" type="button" disabled>停止</button>
                <button id="yc-suite-start-btn" class="yc-btn yc-btn-primary" type="button">开始剧本</button>
              </div>
            </div>

            <div id="yc-suite-results" class="yc-suite-results"></div>
          </div>

          <!-- Tab 4: 日志 -->
          <div class="yc-runner-pane yc-hidden" data-yc-rpane="logs" style="overflow: hidden;">
            <div class="yc-row-between">
              <span id="yc-log-count" class="yc-badge">0 条记录</span>
              <div class="yc-row-gap">
                <button id="yc-log-copy-btn" class="yc-btn yc-btn-sm" type="button">复制日志</button>
                <button id="yc-log-clear-btn" class="yc-btn yc-btn-sm" type="button">清空</button>
              </div>
            </div>
            <div id="yc-log-list" class="yc-log-list">
              <div class="yc-empty">暂无运行日志</div>
            </div>
          </div>
        </div>

        <!-- Dry-Run 预览浮层 -->
        <div id="yc-dryrun-overlay" class="yc-dryrun-overlay yc-hidden">
          <div class="yc-header">
            <span class="yc-title">Prompt Dry-Run 预览</span>
            <button id="yc-dryrun-close-btn" class="yc-btn yc-btn-sm" type="button">关闭</button>
          </div>
          <div id="yc-dryrun-stats" class="yc-dryrun-stats"></div>
          <div id="yc-dryrun-list" class="yc-dryrun-list"></div>
        </div>
      </div>

      <!-- 居中大窗口编辑器 Modal -->
      <div id="yc-editor-modal" class="yc-hidden" role="dialog" aria-modal="true" aria-label="大窗口文本编辑器">
        <div class="yc-modal-dialog">
          <div class="yc-modal-head">
            <div class="yc-modal-title-wrap">
              <div id="yc-editor-title" class="yc-modal-title">编辑内容</div>
              <div id="yc-editor-desc" class="yc-modal-desc yc-hidden"></div>
            </div>
            <button id="yc-editor-close-x" class="yc-icon-btn" type="button" title="取消并关闭 (Esc)">×</button>
          </div>
          <div id="yc-editor-toolbar" class="yc-modal-toolbar yc-hidden"></div>
          <div class="yc-modal-body">
            <textarea id="yc-editor-textarea" class="yc-textarea yc-modal-textarea"></textarea>
          </div>
          <div class="yc-modal-footer">
            <span id="yc-editor-stats" class="yc-modal-stats">0 字符 · 0 行 · ~0 tokens</span>
            <div class="yc-btn-group">
              <button id="yc-editor-cancel-btn" class="yc-btn" type="button">取消 (Esc)</button>
              <button id="yc-editor-save-btn" class="yc-btn yc-btn-primary" type="button">保存并关闭 (Ctrl+Enter)</button>
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(root);
    this.root = root;
    this.bindFloatingRefs(root);
    this.bindFloatingListeners(root);
  }

  private bindFloatingRefs(root: HTMLDivElement): void {
    const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
    this.launcherBtn = q('#yc-launcher');
    this.panelEl = q('#yc-panel');
    this.modeBadgeEl = q('#yc-mode-badge');
    this.badgeEl = q('#yc-status-badge');
    this.timerEl = q('#yc-timer');
    this.subtitleEl = q('#yc-subtitle');
    this.statusBarEl = q('#yc-status-bar');

    this.profileSelect = q('#yc-profile-select');
    this.saveProfileBtn = q('#yc-profile-save-btn');
    this.deleteProfileBtn = q('#yc-profile-del-btn');
    this.segAiBtn = q('#yc-seg-ai');
    this.segOptionBtn = q('#yc-seg-option');

    this.runAiBlock = q('#yc-run-ai-block');
    this.taskInput = q('#yc-task-input');
    this.runOptionBlock = q('#yc-run-option-block');
    this.optionSummaryMetaEl = q('#yc-option-summary-meta');
    this.runFallbackCheck = q('#yc-run-fallback-check');
    this.runFallbackTaskWrap = q('#yc-run-fallback-task-wrap');
    this.fallbackTaskInput = q('#yc-fallback-task-input');

    this.roundsInput = q('#yc-rounds-input');
    this.stopGuardSummaryEl = q('#yc-stop-guard-summary');
    this.enableAiStopRow = q('#yc-enable-ai-stop-row');
    this.enableAiStopCheck = q('#yc-enable-ai-stop-check');
    this.stopRegexInput = q('#yc-stop-regex-input');
    this.varStopExprInput = q('#yc-var-stop-input');
    this.stallLimitInput = q('#yc-stall-limit-input');
    this.pureOptionVarPathWrap = q('#yc-pure-opt-varpath-wrap');
    this.pureOptionVarPathInput = q('#yc-pure-opt-varpath-input');

    this.manualInput = q('#yc-manual-input');
    this.manualSendBtn = q('#yc-manual-send-btn');
    this.dryRunBtn = q('#yc-dryrun-btn');
    this.startBtn = q('#yc-start-btn');
    this.stopBtn = q('#yc-stop-btn');

    this.actionOptionSection = q('#yc-action-option-section');
    this.optBlockPatternInput = q('#yc-opt-block-input');
    this.optItemPatternInput = q('#yc-opt-item-input');
    this.optSelectModeSelect = q('#yc-opt-mode-select');
    this.optFixedIndexWrap = q('#yc-opt-fixed-wrap');
    this.optFixedIndexInput = q('#yc-opt-fixed-input');
    this.actionFallbackCheck = q('#yc-action-fallback-check');
    this.optPreviewBadgeEl = q('#yc-opt-preview-badge');
    this.optPreviewListEl = q('#yc-opt-preview-list');

    this.actionAiWrapper = q('#yc-action-ai-wrapper');
    this.actionAiCollapse = q('#yc-action-ai-collapse');
    this.actionAiDirectHost = q('#yc-action-ai-direct');
    this.actionAiCollapseBody = q('#yc-action-ai-collapse-body');
    this.actionAiContent = q('#yc-action-ai-content');

    this.globalRulesInput = q('#yc-global-rules-input');
    this.includePersonaCheck = q('#yc-include-persona-check');
    this.includeCharCardCheck = q('#yc-include-char-check');

    this.historyWindowInput = q('#yc-history-window');
    this.maxCharsInput = q('#yc-max-chars');
    this.roleFilterSelect = q('#yc-role-filter');
    this.regexEnabledCheck = q('#yc-regex-enabled');
    this.regexDetailWrap = q('#yc-regex-detail-wrap');
    this.regexScopeSelect = q('#yc-regex-scope');
    this.regexModeSelect = q('#yc-regex-mode');
    this.regexPatternInput = q('#yc-regex-pattern');
    this.regexFlagsInput = q('#yc-regex-flags');
    this.regexNoMatchSelect = q('#yc-regex-nomatch');
    this.regexPreviewBadgeEl = q('#yc-regex-preview-badge');
    this.regexPreviewListEl = q('#yc-regex-preview-list');

    this.wbSelect = q('#yc-wb-select');
    this.wbSearchInput = q('#yc-wb-search');
    this.wbListEl = q('#yc-wb-list');
    this.wbSummaryEl = q('#yc-wb-summary');
    this.includeLoreMetaCheck = q('#yc-include-lore-meta');
    this.loreBudgetInput = q('#yc-lore-budget');

    this.varPathsInput = q('#yc-var-paths');
    this.varPreviewHintEl = q('#yc-var-preview-hint');

    this.logCountBadgeEl = q('#yc-log-count');
    this.logListEl = q('#yc-log-list');

    this.suiteFileInput = q('#yc-suite-file-input');
    this.suiteScriptInput = q('#yc-suite-script-input');
    this.suiteValidationEl = q('#yc-suite-validation');
    this.suiteInterceptAlertsCheck = q('#yc-suite-intercept-alerts');
    this.suiteStartBtn = q('#yc-suite-start-btn');
    this.suiteStopBtn = q('#yc-suite-stop-btn');
    this.suiteStatusEl = q('#yc-suite-status');
    this.suiteResultsEl = q('#yc-suite-results');

    this.dryRunOverlayEl = q('#yc-dryrun-overlay');
    this.dryRunStatsEl = q('#yc-dryrun-stats');
    this.dryRunListEl = q('#yc-dryrun-list');

    this.editorModalEl = q('#yc-editor-modal');
    this.editorTitleEl = q('#yc-editor-title');
    this.editorDescEl = q('#yc-editor-desc');
    this.editorToolbarEl = q('#yc-editor-toolbar');
    this.editorTextareaEl = q('#yc-editor-textarea');
    this.editorStatsEl = q('#yc-editor-stats');
  }

  private bindFloatingListeners(root: HTMLDivElement): void {
    this.launcherBtn.addEventListener('click', () => {
      if (this.isOpen) this.close();
      else this.open();
    });
    root.querySelector('#yc-close-btn')!.addEventListener('click', () => this.close());
    root.querySelector('#yc-open-global-btn')!.addEventListener('click', () => this.openConfig('engine'));

    // Runner tabs
    root.querySelectorAll<HTMLButtonElement>('[data-yc-rtab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.ycRtab as RunnerTab;
        this.switchRunnerTab(tab);
      });
    });

    // Saved test profiles
    this.profileSelect.addEventListener('change', () => {
      const id = this.profileSelect.value;
      if (!id) {
        this.updateChatState({ activeProfileId: '' });
        this.deleteProfileBtn.disabled = true;
        return;
      }
      const prof = this.globalSettings.savedProfiles.find(p => p.id === id);
      if (prof) {
        this.applySavedProfile(prof);
      }
    });
    this.saveProfileBtn.addEventListener('click', () => this.handleSaveProfile());
    this.deleteProfileBtn.addEventListener('click', () => this.handleDeleteProfile());

    // Action Mode segmented control
    const setActionMode = (mode: ActionMode) => {
      if (this.chatState.actionMode === mode) return;
      this.updateChatState({ actionMode: mode });
      this.syncActionModeLayout();
      this.refreshOptionAndRegexPreviews();
    };
    this.segAiBtn.addEventListener('click', () => setActionMode('ai'));
    this.segOptionBtn.addEventListener('click', () => setActionMode('option'));

    root.querySelector('#yc-jump-option-cfg')!.addEventListener('click', () => {
      this.switchRunnerTab('action');
    });

    // Task inputs (both AI block and Fallback block stay 2-way synced)
    const onTaskEdit = (val: string) => {
      this.taskInput.value = val;
      this.fallbackTaskInput.value = val;
      this.updateChatState({ task: val });
    };
    this.taskInput.addEventListener('input', () => onTaskEdit(this.taskInput.value));
    this.fallbackTaskInput.addEventListener('input', () => onTaskEdit(this.fallbackTaskInput.value));

    // FallbackToAi checkboxes (2-way synced between Run tab and Action tab)
    const onFallbackChange = (checked: boolean) => {
      this.runFallbackCheck.checked = checked;
      this.actionFallbackCheck.checked = checked;
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, fallbackToAi: checked },
      });
      this.syncActionModeLayout();
      this.renderStopGuardSummary();
    };
    this.runFallbackCheck.addEventListener('change', () => onFallbackChange(this.runFallbackCheck.checked));
    this.actionFallbackCheck.addEventListener('change', () => onFallbackChange(this.actionFallbackCheck.checked));

    // Rounds
    this.roundsInput.addEventListener('change', () => {
      this.updateChatState({ rounds: Number(this.roundsInput.value) || 1 });
      this.roundsInput.value = String(this.chatState.rounds);
    });
    root.querySelectorAll<HTMLButtonElement>('[data-yc-rounds]').forEach(chip => {
      chip.addEventListener('click', () => {
        const n = Number(chip.dataset.ycRounds) || 10;
        this.updateChatState({ rounds: n });
        this.roundsInput.value = String(this.chatState.rounds);
      });
    });

    // Stop Guard
    this.enableAiStopCheck.addEventListener('change', () => {
      this.updateChatState({
        stopRules: { ...this.chatState.stopRules, enableAiStop: this.enableAiStopCheck.checked },
      });
      this.renderStopGuardSummary();
    });
    this.stopRegexInput.addEventListener('input', () => {
      this.updateChatState({
        stopRules: { ...this.chatState.stopRules, stopRegex: this.stopRegexInput.value },
      });
      this.renderStopGuardSummary();
    });
    this.varStopExprInput.addEventListener('input', () => {
      this.updateChatState({
        stopRules: { ...this.chatState.stopRules, variableStopExpr: this.varStopExprInput.value },
      });
      this.renderStopGuardSummary();
    });
    this.stallLimitInput.addEventListener('change', () => {
      this.updateChatState({
        stopRules: { ...this.chatState.stopRules, stallLimitRounds: Number(this.stallLimitInput.value) || 0 },
      });
      this.stallLimitInput.value = String(this.chatState.stopRules.stallLimitRounds);
      this.syncPureOptionVarPathVisibility();
      this.renderStopGuardSummary();
    });
    this.pureOptionVarPathInput.addEventListener('input', () => {
      const val = this.pureOptionVarPathInput.value;
      this.varPathsInput.value = val;
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, variablePaths: val },
      });
      this.renderVariablePreviewHint();
    });

    // Manual single-turn send
    const sendManual = () => {
      const text = this.manualInput.value.trim();
      if (!text || this.runner.getSnapshot().busy) return;
      this.manualInput.value = '';
      void this.startRun(text);
    };
    this.manualSendBtn.addEventListener('click', sendManual);
    this.manualInput.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        sendManual();
      }
    });

    // Bottom Run actions
    this.startBtn.addEventListener('click', () => void this.startRun());
    this.stopBtn.addEventListener('click', () => this.runner.stop());
    this.dryRunBtn.addEventListener('click', () => void this.handlePreviewClick());

    // Action Tab - Partition A: Auto Option
    this.optBlockPatternInput.addEventListener('input', () => {
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, blockPattern: this.optBlockPatternInput.value },
      });
      this.schedulePreviewRefresh();
    });
    this.optItemPatternInput.addEventListener('input', () => {
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, itemPattern: this.optItemPatternInput.value },
      });
      this.schedulePreviewRefresh();
    });
    this.optSelectModeSelect.addEventListener('change', () => {
      const mode = this.optSelectModeSelect.value as AutoOptionSelectMode;
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, selectMode: mode },
      });
      this.optFixedIndexWrap.classList.toggle('yc-hidden', mode !== 'fixed');
      this.renderOptionLivePreview();
    });
    this.optFixedIndexInput.addEventListener('change', () => {
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, fixedIndex: Number(this.optFixedIndexInput.value) || 1 },
      });
      this.optFixedIndexInput.value = String(this.chatState.autoOption.fixedIndex);
      this.renderOptionLivePreview();
    });
    root.querySelector('#yc-opt-refresh-btn')!.addEventListener('click', () => this.renderOptionLivePreview());

    // Action Tab - Partition B1: Rules & Persona
    root.querySelector('#yc-edit-skeleton-btn')!.addEventListener('click', () => this.openConfig('skeleton'));
    this.globalRulesInput.addEventListener('input', () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, globalRules: this.globalRulesInput.value },
      });
    });
    this.includePersonaCheck.addEventListener('change', () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, includePersona: this.includePersonaCheck.checked },
      });
    });
    this.includeCharCardCheck.addEventListener('change', () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, includeCharCard: this.includeCharCardCheck.checked },
      });
    });

    // Action Tab - Partition B2: Context & Regex
    const updateFilter = (patch: Partial<ChatCoopState['aiContext']['contextFilter']>) => {
      this.updateChatState({
        aiContext: {
          ...this.chatState.aiContext,
          contextFilter: { ...this.chatState.aiContext.contextFilter, ...patch },
        },
      });
      this.schedulePreviewRefresh();
    };
    this.historyWindowInput.addEventListener('change', () => {
      updateFilter({ historyWindow: Number(this.historyWindowInput.value) || 20 });
      this.historyWindowInput.value = String(this.chatState.aiContext.contextFilter.historyWindow);
    });
    this.maxCharsInput.addEventListener('change', () => {
      updateFilter({ maxCharsPerMessage: Number(this.maxCharsInput.value) || 0 });
      this.maxCharsInput.value = String(this.chatState.aiContext.contextFilter.maxCharsPerMessage);
    });
    this.roleFilterSelect.addEventListener('change', () => {
      updateFilter({ roleFilter: this.roleFilterSelect.value as ContextRoleFilter });
    });
    this.regexEnabledCheck.addEventListener('change', () => {
      const enabled = this.regexEnabledCheck.checked;
      this.regexDetailWrap.classList.toggle('yc-hidden', !enabled);
      updateFilter({ regexEnabled: enabled });
    });
    this.regexScopeSelect.addEventListener('change', () => {
      updateFilter({ regexApplyScope: this.regexScopeSelect.value as RegexApplyScope });
    });
    this.regexModeSelect.addEventListener('change', () => {
      updateFilter({ regexMode: this.regexModeSelect.value as RegexExtractMode });
    });
    this.regexPatternInput.addEventListener('input', () => {
      updateFilter({ regexPattern: this.regexPatternInput.value });
    });
    this.regexFlagsInput.addEventListener('input', () => {
      updateFilter({ regexFlags: this.regexFlagsInput.value });
    });
    this.regexNoMatchSelect.addEventListener('change', () => {
      updateFilter({ regexNoMatch: this.regexNoMatchSelect.value as RegexNoMatchBehavior });
    });
    root.querySelector('#yc-regex-refresh-btn')!.addEventListener('click', () => this.renderRegexLivePreview());

    // Action Tab - Partition B3: Worldbook
    this.wbSelect.addEventListener('change', () => void this.loadSelectedWorldbook(this.wbSelect.value));
    root.querySelector('#yc-wb-refresh-btn')!.addEventListener('click', () => void this.refreshWorldbookDropdown(true));
    this.wbSearchInput.addEventListener('input', () => {
      this.worldbookSearch = this.wbSearchInput.value.trim().toLowerCase();
      this.renderWorldbookEntries();
    });
    root.querySelector('#yc-wb-select-all')!.addEventListener('click', () => this.selectAllFilteredEntries());
    root.querySelector('#yc-wb-clear-book')!.addEventListener('click', () => this.clearCurrentBookEntries());
    root.querySelector('#yc-wb-clear-all')!.addEventListener('click', () => {
      this.updateChatState({ aiContext: { ...this.chatState.aiContext, selectedEntries: {} } });
      this.renderWorldbookEntries();
      this.renderWorldbookSummary();
    });
    this.includeLoreMetaCheck.addEventListener('change', () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, includeLoreMeta: this.includeLoreMetaCheck.checked },
      });
    });
    this.loreBudgetInput.addEventListener('change', () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, loreBudgetChars: Number(this.loreBudgetInput.value) || 12000 },
      });
      this.loreBudgetInput.value = String(this.chatState.aiContext.loreBudgetChars);
    });

    // Action Tab - Partition B4: Variables
    this.varPathsInput.addEventListener('input', () => {
      const val = this.varPathsInput.value;
      this.pureOptionVarPathInput.value = val;
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, variablePaths: val },
      });
      this.renderVariablePreviewHint();
    });

    // Suite Tab
    root.querySelector('#yc-suite-import-btn')!.addEventListener('click', () => this.suiteFileInput.click());
    this.suiteFileInput.addEventListener('change', () => void this.handleImportSuiteFile());
    root.querySelector('#yc-suite-example-btn')!.addEventListener('click', () => {
      this.setSuiteScriptText(DEFAULT_SUITE_EXAMPLE_YAML);
    });
    this.suiteScriptInput.addEventListener('input', () => {
      this.saveAndValidateSuiteDraft(this.suiteScriptInput.value);
    });
    this.suiteStartBtn.addEventListener('click', () => void this.handleStartSuite());
    this.suiteStopBtn.addEventListener('click', () => this.suiteRunner.stop());
    this.suiteResultsEl.addEventListener('click', e => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-open-branch]');
      const targetChat = btn?.dataset.openBranch;
      if (targetChat) {
        void this.host.openChatByName(targetChat);
      }
    });

    // Logs Tab
    root.querySelector('#yc-log-clear-btn')!.addEventListener('click', () => this.runner.clearLogs());
    root.querySelector('#yc-log-copy-btn')!.addEventListener('click', () => {
      const lines = this.runner
        .getLogs()
        .map(l => `[${formatClock(l.timestamp)}] [R${l.round}] [${l.level.toUpperCase()}] ${l.message}`);
      void navigator.clipboard?.writeText(lines.join('\n'));
    });

    // Dry-run close
    root.querySelector('#yc-dryrun-close-btn')!.addEventListener('click', () => {
      this.dryRunOverlayEl.classList.add('yc-hidden');
    });

    // Expand-to-modal triggers in floating panel
    root.querySelectorAll<HTMLButtonElement>('[data-expand]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.expand;
        if (key === 'task') {
          this.openLargeEditor({
            title: '本次任务目标',
            description: '指导 AI 在本次测试中采取的策略、分支选择倾向或阶段目标。',
            value: this.chatState.task,
            placeholder: this.taskInput.placeholder,
            onSave: next => {
              this.taskInput.value = next;
              this.fallbackTaskInput.value = next;
              this.updateChatState({ task: next });
            },
          });
        } else if (key === 'globalRules') {
          this.openLargeEditor({
            title: '玩家扮演指南与输出约束',
            description: '长期适用的扮演风格、字数限制、格式要求或行为边界。',
            value: this.chatState.aiContext.globalRules,
            placeholder: this.globalRulesInput.placeholder,
            onSave: next => {
              this.globalRulesInput.value = next;
              this.updateChatState({
                aiContext: { ...this.chatState.aiContext, globalRules: next },
              });
            },
          });
        } else if (key === 'suiteScript') {
          this.openLargeEditor({
            title: '声明式测试剧本（YAML / JSON）',
            description:
              '支持 defaults（含 promptSkeleton 覆盖）、send、run、checkpoint、branch（原生分支）与 assert。',
            value: this.suiteScriptInput.value,
            placeholder: this.suiteScriptInput.placeholder,
            monospace: true,
            onSave: next => {
              this.setSuiteScriptText(next);
            },
          });
        }
      });
    });

    // Large Modal Editor listeners
    this.editorTextareaEl.addEventListener('input', () => this.updateEditorStats());
    this.editorTextareaEl.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        this.closeLargeEditor(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.closeLargeEditor(false);
      }
    });
    this.editorToolbarEl.addEventListener('click', e => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-insert]');
      if (btn?.dataset.insert) {
        this.insertAtEditorCursor(btn.dataset.insert);
      }
    });
    root.querySelector('#yc-editor-save-btn')!.addEventListener('click', () => this.closeLargeEditor(true));
    root.querySelector('#yc-editor-cancel-btn')!.addEventListener('click', () => this.closeLargeEditor(false));
    root.querySelector('#yc-editor-close-x')!.addEventListener('click', () => this.closeLargeEditor(false));
    this.editorModalEl.addEventListener('click', e => {
      if (e.target === this.editorModalEl) {
        this.closeLargeEditor(false);
      }
    });
  }

  // ==================== Mount Native ST Extensions Drawer ====================

  private mountSTExtensionConfig(): void {
    const parent = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!parent) return;

    document.getElementById(EXTENSION_DRAWER_ID)?.remove();

    const wrapper = document.createElement('div');
    wrapper.id = EXTENSION_DRAWER_ID;
    wrapper.className = 'extension_container';
    wrapper.innerHTML = `
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>YamadaCoop · AI 自动代玩</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <div class="yc-st-config">
            <div class="yc-st-topbar">
              <div class="yc-row-gap" style="flex-wrap:wrap; gap:10px;">
                <label class="yc-check">
                  <input id="yc-st-enabled" type="checkbox" checked />
                  <span>启用 YamadaCoop</span>
                </label>
                <label class="yc-check">
                  <input id="yc-st-show-ball" type="checkbox" checked />
                  <span>显示悬浮球</span>
                </label>
              </div>
              <div class="yc-row-gap">
                <button id="yc-st-update-btn" class="yc-btn yc-btn-sm" type="button" title="拉取 GitHub 最新版本">更新</button>
                <button id="yc-st-open-panel-btn" class="yc-btn yc-btn-sm yc-btn-primary" type="button">打开面板</button>
              </div>
            </div>
            <div id="yc-st-update-hint" class="yc-hint yc-hidden"></div>

            <div class="yc-tabs">
              <button class="yc-tab yc-active" type="button" data-yc-ctab="engine">引擎与运行</button>
              <button class="yc-tab" type="button" data-yc-ctab="skeleton">Prompt 骨架</button>
            </div>

            <!-- Config Tab 1: 引擎与运行 -->
            <div class="yc-config-pane" data-yc-cpane="engine">
              <div class="yc-section">
                <div class="yc-section-head">
                  <h4 class="yc-section-title">玩家回复 API（Planner）</h4>
                </div>
                <p class="yc-hint">仅用于生成「玩家行动」；角色回复始终使用酒馆当前连接与预设（被测对象不被修改）。</p>
                <div class="yc-field">
                  <label class="yc-label" for="yc-api-mode">API 来源</label>
                  <select id="yc-api-mode" class="yc-select">
                    <option value="tavern">复用酒馆当前连接（generateRaw）</option>
                    <option value="profile">酒馆 Connection Profile</option>
                    <option value="custom">独立 OpenAI 兼容 API</option>
                  </select>
                </div>

                <div id="yc-profile-section" class="yc-field yc-hidden">
                  <label class="yc-label" for="yc-conn-profile">Connection Profile</label>
                  <div class="yc-row-gap">
                    <select id="yc-conn-profile" class="yc-select" style="flex:1;"></select>
                    <button id="yc-refresh-profiles" class="yc-btn yc-btn-sm" type="button">刷新</button>
                  </div>
                </div>

                <div id="yc-custom-api-section" class="yc-field yc-hidden" style="gap: 8px;">
                  <div class="yc-field">
                    <label class="yc-label" for="yc-custom-url">API Base URL</label>
                    <input id="yc-custom-url" class="yc-input" type="text" placeholder="https://api.openai.com/v1" />
                  </div>
                  <div class="yc-grid-2">
                    <div class="yc-field">
                      <label class="yc-label" for="yc-custom-key">API Key</label>
                      <input id="yc-custom-key" class="yc-input" type="password" placeholder="sk-..." />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-custom-model">模型名称</label>
                      <input id="yc-custom-model" class="yc-input" type="text" placeholder="gpt-4o-mini / deepseek-chat" />
                    </div>
                  </div>
                </div>

                <div id="yc-planner-preset-wrap" class="yc-field yc-hidden" style="gap: 8px;">
                  <div id="yc-planner-preset-mode-row" class="yc-field">
                    <label class="yc-label" for="yc-planner-preset-mode">玩家回复预设模式</label>
                    <select id="yc-planner-preset-mode" class="yc-select">
                      <option value="minimal">极简空白预设（推荐，不带角色破限词）</option>
                      <option value="existing">复用酒馆已有预设</option>
                    </select>
                  </div>
                  <div id="yc-planner-preset-existing" class="yc-field yc-hidden">
                    <label class="yc-label" for="yc-planner-preset-name">选择酒馆预设</label>
                    <select id="yc-planner-preset-name" class="yc-select"></select>
                  </div>
                  <div id="yc-planner-sampling-wrap" class="yc-grid-2">
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-maxtokens">Max Tokens</label>
                      <input id="yc-samp-maxtokens" class="yc-input" type="number" min="64" max="32768" value="2048" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-temp">Temperature</label>
                      <input id="yc-samp-temp" class="yc-input" type="number" step="0.05" min="0" max="2" placeholder="默认" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-topp">Top P（留空不传）</label>
                      <input id="yc-samp-topp" class="yc-input" type="number" step="0.05" min="0" max="1" placeholder="留空" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-freq">Frequency Penalty</label>
                      <input id="yc-samp-freq" class="yc-input" type="number" step="0.05" min="-2" max="2" placeholder="留空" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-pres">Presence Penalty</label>
                      <input id="yc-samp-pres" class="yc-input" type="number" step="0.05" min="-2" max="2" placeholder="留空" />
                    </div>
                  </div>
                </div>

                <div class="yc-row-gap">
                  <button id="yc-test-conn-btn" class="yc-btn yc-btn-sm" type="button">测试连接</button>
                  <span id="yc-test-conn-hint" class="yc-hint"></span>
                </div>
              </div>

              <div class="yc-section">
                <div class="yc-section-head">
                  <h4 class="yc-section-title">执行与容错策略</h4>
                </div>
                <div class="yc-grid-2">
                  <div class="yc-field">
                    <label class="yc-label" for="yc-round-delay">每轮间隔（秒）</label>
                    <input id="yc-round-delay" class="yc-input" type="number" step="0.5" min="0" max="60" value="0" />
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-mvu-timeout">MVU 等待超时（秒）</label>
                    <input id="yc-mvu-timeout" class="yc-input" type="number" min="5" max="180" value="45" />
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-max-retries">失败自动重试次数（0-10）</label>
                    <input id="yc-max-retries" class="yc-input" type="number" min="0" max="10" value="2" />
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-retry-delay">重试间隔（秒）</label>
                    <input id="yc-retry-delay" class="yc-input" type="number" min="1" max="60" value="3" />
                  </div>
                </div>
                <label class="yc-check">
                  <input id="yc-wait-mvu" type="checkbox" checked />
                  <span>等待异步 MVU 变量更新完成后再开始下一轮</span>
                </label>
              </div>

              <div class="yc-section">
                <div class="yc-section-head">
                  <h4 class="yc-section-title">测试方案导入 / 导出</h4>
                  <span id="yc-profiles-count" class="yc-badge">0 个方案</span>
                </div>
                <div class="yc-row-gap">
                  <button id="yc-export-profiles-btn" class="yc-btn yc-btn-sm" type="button">导出 JSON</button>
                  <button id="yc-import-profiles-btn" class="yc-btn yc-btn-sm" type="button">导入 JSON</button>
                  <input id="yc-import-file-input" type="file" accept=".json,application/json" class="yc-hidden" />
                </div>
              </div>
            </div>

            <!-- Config Tab 2: Prompt 骨架 -->
            <div class="yc-config-pane yc-hidden" data-yc-cpane="skeleton">
              <div class="yc-section">
                <div class="yc-section-head">
                  <h4 class="yc-section-title">全局 Prompt 骨架模板</h4>
                  <button id="yc-reset-skeleton-btn" class="yc-btn yc-btn-sm" type="button">恢复默认</button>
                </div>
                <p class="yc-hint">所有聊天共享的 Prompt 结构；单个聊天的「扮演指南」和「任务目标」请在悬浮面板中编辑。</p>
                <div class="yc-field">
                  <label class="yc-label" for="yc-sys-template">
                    <span>System Prompt 骨架</span>
                    <span class="yc-label-actions">
                      <button type="button" class="yc-expand-btn" data-st-expand="systemTemplate">⤢ 放大编辑</button>
                    </span>
                  </label>
                  <textarea id="yc-sys-template" class="yc-textarea yc-code-textarea" rows="8"></textarea>
                </div>
                <div class="yc-field">
                  <label class="yc-label" for="yc-turn-template">
                    <span>每轮用户指令骨架</span>
                    <span class="yc-label-actions">
                      <button type="button" class="yc-expand-btn" data-st-expand="turnTemplate">⤢ 放大编辑</button>
                    </span>
                  </label>
                  <textarea id="yc-turn-template" class="yc-textarea yc-code-textarea" rows="3"></textarea>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    parent.appendChild(wrapper);
    this.configContainer = wrapper;
    this.bindConfigRefs(wrapper);
    this.bindConfigListeners(wrapper);
  }

  private bindConfigRefs(w: HTMLDivElement): void {
    const q = <T extends HTMLElement>(sel: string) => w.querySelector<T>(sel);
    this.stEnabledCheck = q('#yc-st-enabled');
    this.stShowBallCheck = q('#yc-st-show-ball');
    this.stUpdateBtn = q('#yc-st-update-btn');
    this.stUpdateHint = q('#yc-st-update-hint');

    this.apiModeSelect = q('#yc-api-mode');
    this.profileSectionEl = q('#yc-profile-section');
    this.connProfileSelect = q('#yc-conn-profile');
    this.customApiSectionEl = q('#yc-custom-api-section');
    this.customUrlInput = q('#yc-custom-url');
    this.customKeyInput = q('#yc-custom-key');
    this.customModelInput = q('#yc-custom-model');

    this.plannerPresetWrapEl = q('#yc-planner-preset-wrap');
    this.plannerPresetModeRowEl = q('#yc-planner-preset-mode-row');
    this.plannerPresetModeSelect = q('#yc-planner-preset-mode');
    this.plannerPresetExistingWrap = q('#yc-planner-preset-existing');
    this.plannerPresetNameSelect = q('#yc-planner-preset-name');
    this.plannerSamplingWrap = q('#yc-planner-sampling-wrap');
    this.samplingMaxTokensInput = q('#yc-samp-maxtokens');
    this.samplingTempInput = q('#yc-samp-temp');
    this.samplingTopPInput = q('#yc-samp-topp');
    this.samplingFreqPenInput = q('#yc-samp-freq');
    this.samplingPresPenInput = q('#yc-samp-pres');
    this.testConnBtn = q('#yc-test-conn-btn');
    this.testConnHint = q('#yc-test-conn-hint');

    this.roundDelayInput = q('#yc-round-delay');
    this.maxRetriesInput = q('#yc-max-retries');
    this.retryDelayInput = q('#yc-retry-delay');
    this.waitMvuCheck = q('#yc-wait-mvu');
    this.mvuTimeoutInput = q('#yc-mvu-timeout');
    this.profilesCountHint = q('#yc-profiles-count');
    this.importFileInput = q('#yc-import-file-input');

    this.sysTemplateInput = q('#yc-sys-template');
    this.turnTemplateInput = q('#yc-turn-template');
  }

  private bindConfigListeners(w: HTMLDivElement): void {
    this.stEnabledCheck?.addEventListener('change', () => {
      this.updateGlobalSettings({ enabled: Boolean(this.stEnabledCheck?.checked) });
      this.updateVisibilityFromEnabled();
    });
    this.stShowBallCheck?.addEventListener('change', () => {
      this.updateGlobalSettings({ showFloatingBall: Boolean(this.stShowBallCheck?.checked) });
      this.updateVisibilityFromEnabled();
    });
    w.querySelector('#yc-st-open-panel-btn')?.addEventListener('click', () => this.open('run'));
    this.stUpdateBtn?.addEventListener('click', () => void this.handleSelfUpdate());

    w.querySelectorAll<HTMLButtonElement>('[data-yc-ctab]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.switchConfigTab(btn.dataset.ycCtab as ConfigTab);
      });
    });

    this.apiModeSelect?.addEventListener('change', () => {
      const mode = this.apiModeSelect!.value as PlannerApiMode;
      this.updateGlobalSettings({ plannerApiMode: mode });
      this.toggleApiModeSections();
    });
    w.querySelector('#yc-refresh-profiles')?.addEventListener('click', () => this.populateConnectionProfiles());
    this.connProfileSelect?.addEventListener('change', () => {
      this.updateGlobalSettings({ connectionProfileId: this.connProfileSelect!.value });
    });

    const updateCustom = () => {
      this.updateGlobalSettings({
        customApi: {
          apiUrl: this.customUrlInput?.value.trim() ?? '',
          apiKey: this.customKeyInput?.value ?? '',
          model: this.customModelInput?.value.trim() ?? '',
        },
      });
    };
    this.customUrlInput?.addEventListener('change', updateCustom);
    this.customKeyInput?.addEventListener('change', updateCustom);
    this.customModelInput?.addEventListener('change', updateCustom);

    this.plannerPresetModeSelect?.addEventListener('change', () => {
      this.updateGlobalSettings({
        plannerPresetMode: this.plannerPresetModeSelect!.value as PlannerPresetMode,
      });
      this.toggleApiModeSections();
    });
    this.plannerPresetNameSelect?.addEventListener('change', () => {
      this.updateGlobalSettings({ plannerPresetName: this.plannerPresetNameSelect!.value });
    });

    const parseOptNum = (el: HTMLInputElement | null): number | null => {
      const raw = el?.value.trim() ?? '';
      if (!raw) return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    };
    const updateSampling = () => {
      this.updateGlobalSettings({
        plannerSampling: {
          maxTokens: Number(this.samplingMaxTokensInput?.value) || 2048,
          temperature: parseOptNum(this.samplingTempInput),
          topP: parseOptNum(this.samplingTopPInput),
          frequencyPenalty: parseOptNum(this.samplingFreqPenInput),
          presencePenalty: parseOptNum(this.samplingPresPenInput),
        },
      });
    };
    this.samplingMaxTokensInput?.addEventListener('change', updateSampling);
    this.samplingTempInput?.addEventListener('change', updateSampling);
    this.samplingTopPInput?.addEventListener('change', updateSampling);
    this.samplingFreqPenInput?.addEventListener('change', updateSampling);
    this.samplingPresPenInput?.addEventListener('change', updateSampling);

    this.testConnBtn?.addEventListener('click', () => void this.handleTestConnection());

    this.roundDelayInput?.addEventListener('change', () => {
      this.updateGlobalSettings({ roundDelaySec: Number(this.roundDelayInput!.value) || 0 });
      this.roundDelayInput!.value = String(this.globalSettings.roundDelaySec);
    });
    this.maxRetriesInput?.addEventListener('change', () => {
      this.updateGlobalSettings({ maxRetries: Number(this.maxRetriesInput!.value) || 0 });
      this.maxRetriesInput!.value = String(this.globalSettings.maxRetries);
    });
    this.retryDelayInput?.addEventListener('change', () => {
      this.updateGlobalSettings({ retryDelaySec: Number(this.retryDelayInput!.value) || 3 });
      this.retryDelayInput!.value = String(this.globalSettings.retryDelaySec);
    });
    this.waitMvuCheck?.addEventListener('change', () => {
      this.updateGlobalSettings({ waitForMvu: Boolean(this.waitMvuCheck?.checked) });
    });
    this.mvuTimeoutInput?.addEventListener('change', () => {
      this.updateGlobalSettings({ mvuWaitTimeoutSec: Number(this.mvuTimeoutInput!.value) || 45 });
      this.mvuTimeoutInput!.value = String(this.globalSettings.mvuWaitTimeoutSec);
    });

    w.querySelector('#yc-export-profiles-btn')?.addEventListener('click', () => this.handleExportProfiles());
    w.querySelector('#yc-import-profiles-btn')?.addEventListener('click', () => this.importFileInput?.click());
    this.importFileInput?.addEventListener('change', () => void this.handleImportProfiles());

    // Prompt skeleton
    this.sysTemplateInput?.addEventListener('input', () => {
      this.updateGlobalSettings({
        promptSkeleton: { ...this.globalSettings.promptSkeleton, systemTemplate: this.sysTemplateInput!.value },
      });
    });
    this.turnTemplateInput?.addEventListener('input', () => {
      this.updateGlobalSettings({
        promptSkeleton: { ...this.globalSettings.promptSkeleton, turnTemplate: this.turnTemplateInput!.value },
      });
    });
    w.querySelector('#yc-reset-skeleton-btn')?.addEventListener('click', () => {
      this.updateGlobalSettings({ promptSkeleton: { ...DEFAULT_PROMPT_SKELETON } });
      if (this.sysTemplateInput) this.sysTemplateInput.value = this.globalSettings.promptSkeleton.systemTemplate;
      if (this.turnTemplateInput) this.turnTemplateInput.value = this.globalSettings.promptSkeleton.turnTemplate;
    });

    w.querySelectorAll<HTMLButtonElement>('[data-st-expand]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.stExpand;
        if (key === 'systemTemplate') {
          this.openLargeEditor({
            title: 'System Prompt 骨架',
            description: '支持 {{#if 变量}}...{{/if}} 条件块与 {{变量}} 替换。',
            value: this.globalSettings.promptSkeleton.systemTemplate,
            monospace: true,
            chips: [
              '{{user}}',
              '{{char}}',
              '{{rules}}',
              '{{ai_stop_rule}}',
              '{{persona}}',
              '{{task}}',
              '{{char_card}}',
              '{{worldbook}}',
              '{{variables}}',
            ],
            onSave: next => {
              this.updateGlobalSettings({
                promptSkeleton: { ...this.globalSettings.promptSkeleton, systemTemplate: next },
              });
              if (this.sysTemplateInput) {
                this.sysTemplateInput.value = this.globalSettings.promptSkeleton.systemTemplate;
              }
            },
          });
        } else if (key === 'turnTemplate') {
          this.openLargeEditor({
            title: '每轮用户指令骨架',
            description: '附在对话历史末尾、触发 AI 生成玩家行动的最终指令。',
            value: this.globalSettings.promptSkeleton.turnTemplate,
            monospace: true,
            chips: ['{{user}}', '{{char}}', '{{round}}', '{{total_rounds}}'],
            onSave: next => {
              this.updateGlobalSettings({
                promptSkeleton: { ...this.globalSettings.promptSkeleton, turnTemplate: next },
              });
              if (this.turnTemplateInput) {
                this.turnTemplateInput.value = this.globalSettings.promptSkeleton.turnTemplate;
              }
            },
          });
        }
      });
    });
  }

  // ==================== State Sync & Dynamic Layout ====================

  private updateGlobalSettings(patch: Partial<GlobalSettings>): void {
    this.globalSettings = this.host.writeGlobalSettings(normalizeGlobalSettings({ ...this.globalSettings, ...patch }));
  }

  private updateChatState(patch: Partial<ChatCoopState>): void {
    this.chatState = this.host.writeChatState(normalizeChatState({ ...this.chatState, ...patch }));
  }

  private syncAllUiFromState(): void {
    this.syncConfigDrawerFromState();
    this.syncFloatingFromState();
  }

  private syncConfigDrawerFromState(): void {
    const g = this.globalSettings;
    if (this.stEnabledCheck) this.stEnabledCheck.checked = g.enabled;
    if (this.stShowBallCheck) this.stShowBallCheck.checked = g.showFloatingBall;
    if (this.apiModeSelect) this.apiModeSelect.value = g.plannerApiMode;
    this.populateConnectionProfiles();
    this.populatePresets();
    if (this.customUrlInput) this.customUrlInput.value = g.customApi.apiUrl;
    if (this.customKeyInput) this.customKeyInput.value = g.customApi.apiKey;
    if (this.customModelInput) this.customModelInput.value = g.customApi.model;
    if (this.plannerPresetModeSelect) this.plannerPresetModeSelect.value = g.plannerPresetMode;
    if (this.plannerPresetNameSelect) this.plannerPresetNameSelect.value = g.plannerPresetName;
    if (this.samplingMaxTokensInput) this.samplingMaxTokensInput.value = String(g.plannerSampling.maxTokens);
    if (this.samplingTempInput) this.samplingTempInput.value = g.plannerSampling.temperature ?? ('' as any);
    if (this.samplingTopPInput) this.samplingTopPInput.value = g.plannerSampling.topP ?? ('' as any);
    if (this.samplingFreqPenInput) this.samplingFreqPenInput.value = g.plannerSampling.frequencyPenalty ?? ('' as any);
    if (this.samplingPresPenInput) this.samplingPresPenInput.value = g.plannerSampling.presencePenalty ?? ('' as any);

    if (this.roundDelayInput) this.roundDelayInput.value = String(g.roundDelaySec);
    if (this.maxRetriesInput) this.maxRetriesInput.value = String(g.maxRetries);
    if (this.retryDelayInput) this.retryDelayInput.value = String(g.retryDelaySec);
    if (this.waitMvuCheck) this.waitMvuCheck.checked = g.waitForMvu;
    if (this.mvuTimeoutInput) this.mvuTimeoutInput.value = String(g.mvuWaitTimeoutSec);
    if (this.profilesCountHint) this.profilesCountHint.textContent = `${g.savedProfiles.length} 个方案`;

    if (this.sysTemplateInput) this.sysTemplateInput.value = g.promptSkeleton.systemTemplate;
    if (this.turnTemplateInput) this.turnTemplateInput.value = g.promptSkeleton.turnTemplate;

    this.toggleApiModeSections();
  }

  private syncFloatingFromState(): void {
    const c = this.chatState;
    this.renderSavedProfileDropdown();

    this.taskInput.value = c.task;
    this.fallbackTaskInput.value = c.task;
    this.roundsInput.value = String(c.rounds);

    this.runFallbackCheck.checked = c.autoOption.fallbackToAi;
    this.actionFallbackCheck.checked = c.autoOption.fallbackToAi;

    this.enableAiStopCheck.checked = c.stopRules.enableAiStop;
    this.stopRegexInput.value = c.stopRules.stopRegex;
    this.varStopExprInput.value = c.stopRules.variableStopExpr;
    this.stallLimitInput.value = String(c.stopRules.stallLimitRounds);

    this.optBlockPatternInput.value = c.autoOption.blockPattern;
    this.optItemPatternInput.value = c.autoOption.itemPattern;
    this.optSelectModeSelect.value = c.autoOption.selectMode;
    this.optFixedIndexInput.value = String(c.autoOption.fixedIndex);
    this.optFixedIndexWrap.classList.toggle('yc-hidden', c.autoOption.selectMode !== 'fixed');

    this.globalRulesInput.value = c.aiContext.globalRules;
    this.includePersonaCheck.checked = c.aiContext.includePersona;
    this.includeCharCardCheck.checked = c.aiContext.includeCharCard;

    const cf = c.aiContext.contextFilter;
    this.historyWindowInput.value = String(cf.historyWindow);
    this.maxCharsInput.value = String(cf.maxCharsPerMessage);
    this.roleFilterSelect.value = cf.roleFilter;
    this.regexEnabledCheck.checked = cf.regexEnabled;
    this.regexDetailWrap.classList.toggle('yc-hidden', !cf.regexEnabled);
    this.regexScopeSelect.value = cf.regexApplyScope;
    this.regexModeSelect.value = cf.regexMode;
    this.regexPatternInput.value = cf.regexPattern;
    this.regexFlagsInput.value = cf.regexFlags;
    this.regexNoMatchSelect.value = cf.regexNoMatch;

    this.includeLoreMetaCheck.checked = c.aiContext.includeLoreMeta;
    this.loreBudgetInput.value = String(c.aiContext.loreBudgetChars);
    this.varPathsInput.value = c.aiContext.variablePaths;
    this.pureOptionVarPathInput.value = c.aiContext.variablePaths;

    this.syncActionModeLayout();
    this.renderStopGuardSummary();
    this.renderWorldbookEntries();
    this.renderWorldbookSummary();
    this.renderVariablePreviewHint();
    this.refreshContextHeader();
    this.refreshOptionAndRegexPreviews();
  }

  private syncActionModeLayout(): void {
    const mode = this.chatState.actionMode;
    const fallback = this.chatState.autoOption.fallbackToAi;
    const isPureOption = mode === 'option' && !fallback;

    // Header mode pill
    if (mode === 'ai') {
      this.modeBadgeEl.dataset.mode = 'ai';
      this.modeBadgeEl.textContent = 'AI';
    } else if (fallback) {
      this.modeBadgeEl.dataset.mode = 'hybrid';
      this.modeBadgeEl.textContent = '直选→AI';
    } else {
      this.modeBadgeEl.dataset.mode = 'option';
      this.modeBadgeEl.textContent = '直选';
    }

    // Segmented buttons
    this.segAiBtn.classList.toggle('yc-active', mode === 'ai');
    this.segOptionBtn.classList.toggle('yc-active', mode === 'option');

    // Run tab main block
    this.runAiBlock.classList.toggle('yc-hidden', mode !== 'ai');
    this.runOptionBlock.classList.toggle('yc-hidden', mode !== 'option');
    this.runFallbackTaskWrap.classList.toggle('yc-hidden', !(mode === 'option' && fallback));

    // Stop guard AI-stop toggle & pure-option variable path shortcut
    this.enableAiStopRow.classList.toggle('yc-hidden', isPureOption);
    this.syncPureOptionVarPathVisibility();
    this.renderStopGuardSummary();

    // Bottom Preview button label
    this.dryRunBtn.textContent = isPureOption ? '查看选项解析' : '预览 Prompt';

    // Action tab dynamic clipping
    this.actionOptionSection.classList.toggle('yc-hidden', mode !== 'option');

    if (mode === 'ai') {
      this.actionAiWrapper.classList.remove('yc-hidden');
      this.actionAiCollapse.classList.add('yc-hidden');
      if (this.actionAiContent.parentElement !== this.actionAiDirectHost) {
        this.actionAiDirectHost.appendChild(this.actionAiContent);
      }
    } else if (fallback) {
      this.actionAiWrapper.classList.remove('yc-hidden');
      this.actionAiCollapse.classList.remove('yc-hidden');
      if (this.actionAiContent.parentElement !== this.actionAiCollapseBody) {
        this.actionAiCollapseBody.appendChild(this.actionAiContent);
      }
    } else {
      this.actionAiWrapper.classList.add('yc-hidden');
    }
  }

  private syncPureOptionVarPathVisibility(): void {
    const isPureOption = this.chatState.actionMode === 'option' && !this.chatState.autoOption.fallbackToAi;
    const show = isPureOption && this.chatState.stopRules.stallLimitRounds > 0;
    this.pureOptionVarPathWrap.classList.toggle('yc-hidden', !show);
  }

  private renderStopGuardSummary(): void {
    const sr = this.chatState.stopRules;
    const isPureOption = this.chatState.actionMode === 'option' && !this.chatState.autoOption.fallbackToAi;
    const parts: string[] = [];
    if (!isPureOption && sr.enableAiStop) parts.push('AI自停');
    if (sr.stopRegex.trim()) parts.push('正则');
    if (sr.variableStopExpr.trim()) parts.push('变量');
    if (sr.stallLimitRounds > 0) parts.push(`停滞${sr.stallLimitRounds}轮`);
    this.stopGuardSummaryEl.textContent = parts.length > 0 ? parts.join(' · ') : '未启用';
  }

  /**
   * Fixes the v0.8.0 bug:
   * - tavern: hide planner preset/sampling wrapper completely (generateRaw uses ST active preset)
   * - profile: show preset mode selector (minimal vs existing) + conditional preset/sampling
   * - custom: hide preset mode selector & ST preset picker, ALWAYS show minimal sampling params
   */
  private toggleApiModeSections(): void {
    const mode = this.globalSettings.plannerApiMode;
    const presetMode = this.globalSettings.plannerPresetMode;

    this.profileSectionEl?.classList.toggle('yc-hidden', mode !== 'profile');
    this.customApiSectionEl?.classList.toggle('yc-hidden', mode !== 'custom');

    if (mode === 'tavern') {
      this.plannerPresetWrapEl?.classList.add('yc-hidden');
    } else if (mode === 'profile') {
      this.plannerPresetWrapEl?.classList.remove('yc-hidden');
      this.plannerPresetModeRowEl?.classList.remove('yc-hidden');
      this.plannerPresetExistingWrap?.classList.toggle('yc-hidden', presetMode !== 'existing');
      this.plannerSamplingWrap?.classList.toggle('yc-hidden', presetMode === 'existing');
    } else {
      // custom HTTP endpoint
      this.plannerPresetWrapEl?.classList.remove('yc-hidden');
      this.plannerPresetModeRowEl?.classList.add('yc-hidden');
      this.plannerPresetExistingWrap?.classList.add('yc-hidden');
      this.plannerSamplingWrap?.classList.remove('yc-hidden');
    }
  }

  private updateVisibilityFromEnabled(): void {
    const showBall = this.globalSettings.enabled && this.globalSettings.showFloatingBall;
    this.launcherBtn?.classList.toggle('yc-hidden', !showBall);
    if (!this.globalSettings.enabled && this.isOpen) {
      this.close();
    }
  }

  private switchRunnerTab(tab: RunnerTab): void {
    this.root?.querySelectorAll<HTMLButtonElement>('[data-yc-rtab]').forEach(btn => {
      btn.classList.toggle('yc-active', btn.dataset.ycRtab === tab);
    });
    this.root?.querySelectorAll<HTMLElement>('[data-yc-rpane]').forEach(pane => {
      pane.classList.toggle('yc-hidden', pane.dataset.ycRpane !== tab);
    });
    if (tab === 'action') {
      this.refreshOptionAndRegexPreviews();
      this.renderVariablePreviewHint();
    }
  }

  private switchConfigTab(tab: ConfigTab): void {
    this.configContainer?.querySelectorAll<HTMLButtonElement>('[data-yc-ctab]').forEach(btn => {
      btn.classList.toggle('yc-active', btn.dataset.ycCtab === tab);
    });
    this.configContainer?.querySelectorAll<HTMLElement>('[data-yc-cpane]').forEach(pane => {
      pane.classList.toggle('yc-hidden', pane.dataset.ycCpane !== tab);
    });
  }

  // ==================== Profiles (1:1 with ChatCoopState) ====================

  private renderSavedProfileDropdown(): void {
    const list = this.globalSettings.savedProfiles;
    const currentId = this.chatState.activeProfileId;
    this.profileSelect.innerHTML =
      `<option value="">（当前聊天自定义配置）</option>` +
      list.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
    const matched = list.some(p => p.id === currentId);
    this.profileSelect.value = matched ? currentId : '';
    this.deleteProfileBtn.disabled = !matched;
    if (this.profilesCountHint) {
      this.profilesCountHint.textContent = `${list.length} 个方案`;
    }
  }

  private applySavedProfile(prof: SavedTestProfile): void {
    this.chatState = this.host.writeChatState(
      normalizeChatState({
        activeProfileId: prof.id,
        actionMode: prof.actionMode,
        autoOption: prof.autoOption,
        task: prof.task,
        rounds: prof.rounds,
        stopRules: prof.stopRules,
        aiContext: prof.aiContext,
      }),
    );
    this.syncFloatingFromState();
  }

  private handleSaveProfile(): void {
    const current = this.globalSettings.savedProfiles.find(p => p.id === this.chatState.activeProfileId);
    const defaultName = current?.name ?? `方案 ${this.globalSettings.savedProfiles.length + 1}`;
    const name = window.prompt('保存测试方案名称（同名将覆盖）：', defaultName)?.trim();
    if (!name) return;

    const existing = this.globalSettings.savedProfiles.find(p => p.name === name);
    const id = existing?.id ?? makeProfileId();
    const saved: SavedTestProfile = {
      id,
      name,
      actionMode: this.chatState.actionMode,
      autoOption: { ...this.chatState.autoOption },
      task: this.chatState.task,
      rounds: this.chatState.rounds,
      stopRules: { ...this.chatState.stopRules },
      aiContext: {
        ...this.chatState.aiContext,
        contextFilter: { ...this.chatState.aiContext.contextFilter },
        selectedEntries: JSON.parse(JSON.stringify(this.chatState.aiContext.selectedEntries)),
      },
    };

    const nextList = existing
      ? this.globalSettings.savedProfiles.map(p => (p.id === id ? saved : p))
      : [...this.globalSettings.savedProfiles, saved];

    this.updateGlobalSettings({ savedProfiles: nextList });
    this.updateChatState({ activeProfileId: id });
    this.renderSavedProfileDropdown();
  }

  private handleDeleteProfile(): void {
    const id = this.profileSelect.value;
    if (!id) return;
    const prof = this.globalSettings.savedProfiles.find(p => p.id === id);
    if (!prof) return;
    if (!window.confirm(`确定删除测试方案「${prof.name}」吗？`)) return;

    const nextList = this.globalSettings.savedProfiles.filter(p => p.id !== id);
    this.updateGlobalSettings({ savedProfiles: nextList });
    if (this.chatState.activeProfileId === id) {
      this.updateChatState({ activeProfileId: '' });
    }
    this.renderSavedProfileDropdown();
  }

  private handleExportProfiles(): void {
    const payload = {
      version: '0.9.0',
      exportedAt: new Date().toISOString(),
      profiles: this.globalSettings.savedProfiles,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yamadacoop-profiles-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private async handleImportProfiles(): Promise<void> {
    const file = this.importFileInput?.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.profiles) ? parsed.profiles : [];
      const imported = normalizeSavedProfiles(rawList);
      if (imported.length === 0) {
        window.alert('未在 JSON 文件中找到有效的测试方案。');
        return;
      }
      const byName = new Map(this.globalSettings.savedProfiles.map(p => [p.name, p]));
      for (const p of imported) {
        byName.set(p.name, p);
      }
      this.updateGlobalSettings({ savedProfiles: [...byName.values()] });
      this.renderSavedProfileDropdown();
      window.alert(`已成功导入 ${imported.length} 个测试方案。`);
    } catch (err) {
      window.alert(`导入失败：${formatDetailedError(err)}`);
    } finally {
      if (this.importFileInput) this.importFileInput.value = '';
    }
  }

  // ==================== Worldbook Picker ====================

  private async refreshWorldbookDropdown(autoSelectBound: boolean): Promise<void> {
    const allNames = this.host.getWorldbookNames();
    this.boundWorldbooks = await this.host.getBoundWorldbooks();
    const boundMap = new Map(this.boundWorldbooks.map(b => [b.name, b.tags]));

    const boundOptions: string[] = [];
    const otherOptions: string[] = [];
    for (const name of allNames) {
      const tags = boundMap.get(name);
      if (tags && tags.length > 0) {
        const tagText = tags.map(t => `[${BIND_TAG_LABELS[t]}]`).join('');
        boundOptions.push(`<option value="${escapeHtml(name)}">${escapeHtml(`${tagText} ${name}`)}</option>`);
      } else {
        otherOptions.push(`<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`);
      }
    }

    let html = `<option value="">（选择世界书）</option>`;
    if (boundOptions.length > 0) {
      html += `<optgroup label="当前绑定世界书">${boundOptions.join('')}</optgroup>`;
    }
    if (otherOptions.length > 0) {
      html += `<optgroup label="全部世界书">${otherOptions.join('')}</optgroup>`;
    }
    this.wbSelect.innerHTML = html;

    let target = this.currentWorldbook;
    if ((!target || !allNames.includes(target)) && autoSelectBound) {
      const firstSelectedBook = Object.keys(this.chatState.aiContext.selectedEntries)[0];
      target =
        (firstSelectedBook && allNames.includes(firstSelectedBook) ? firstSelectedBook : '') ||
        this.boundWorldbooks[0]?.name ||
        '';
    }
    this.wbSelect.value = target;
    if (target) {
      await this.loadSelectedWorldbook(target);
    } else {
      this.currentWorldbook = '';
      this.currentWorldbookEntries = [];
      this.renderWorldbookEntries();
    }
  }

  private async loadSelectedWorldbook(name: string): Promise<void> {
    this.currentWorldbook = name;
    if (!name) {
      this.currentWorldbookEntries = [];
      this.renderWorldbookEntries();
      return;
    }
    this.wbListEl.innerHTML = `<div class="yc-empty">正在加载「${escapeHtml(name)}」…</div>`;
    try {
      const raw = await this.host.loadWorldbook(name);
      this.currentWorldbookEntries = raw ? summarizeWorldbookEntries(raw) : [];
    } catch {
      this.currentWorldbookEntries = [];
    }
    this.renderWorldbookEntries();
  }

  private renderWorldbookEntries(): void {
    if (!this.currentWorldbook) {
      this.wbListEl.innerHTML = `<div class="yc-empty">请先在上方选择一本世界书</div>`;
      return;
    }
    const q = this.worldbookSearch;
    const filtered = q
      ? this.currentWorldbookEntries.filter(
          e => e.title.toLowerCase().includes(q) || e.keysPreview.toLowerCase().includes(q),
        )
      : this.currentWorldbookEntries;

    if (filtered.length === 0) {
      this.wbListEl.innerHTML = `<div class="yc-empty">没有匹配的世界书条目</div>`;
      return;
    }

    const selectedIds = new Set(this.chatState.aiContext.selectedEntries[this.currentWorldbook] ?? []);
    this.wbListEl.innerHTML = filtered
      .map(
        e => `
      <label class="yc-entry-item">
        <input type="checkbox" data-wb-entry="${escapeHtml(e.id)}" ${selectedIds.has(e.id) ? 'checked' : ''} />
        <div class="yc-entry-meta">
          <div class="yc-entry-title-row">
            <span class="yc-entry-title">${escapeHtml(e.title)}${e.disabled ? '（已禁用）' : ''}</span>
            <span class="yc-entry-size">${e.charCount} 字</span>
          </div>
          ${e.keysPreview ? `<div class="yc-entry-keys">${escapeHtml(e.keysPreview)}</div>` : ''}
        </div>
      </label>
    `,
      )
      .join('');

    this.wbListEl.querySelectorAll<HTMLInputElement>('[data-wb-entry]').forEach(cb => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.wbEntry!;
        const map = { ...this.chatState.aiContext.selectedEntries };
        const set = new Set(map[this.currentWorldbook] ?? []);
        if (cb.checked) set.add(id);
        else set.delete(id);
        if (set.size > 0) map[this.currentWorldbook] = [...set];
        else delete map[this.currentWorldbook];
        this.updateChatState({ aiContext: { ...this.chatState.aiContext, selectedEntries: map } });
        this.renderWorldbookSummary();
      });
    });
  }

  private selectAllFilteredEntries(): void {
    if (!this.currentWorldbook) return;
    const q = this.worldbookSearch;
    const filtered = q
      ? this.currentWorldbookEntries.filter(
          e => e.title.toLowerCase().includes(q) || e.keysPreview.toLowerCase().includes(q),
        )
      : this.currentWorldbookEntries;
    const map = { ...this.chatState.aiContext.selectedEntries };
    const set = new Set(map[this.currentWorldbook] ?? []);
    for (const e of filtered) set.add(e.id);
    if (set.size > 0) map[this.currentWorldbook] = [...set];
    this.updateChatState({ aiContext: { ...this.chatState.aiContext, selectedEntries: map } });
    this.renderWorldbookEntries();
    this.renderWorldbookSummary();
  }

  private clearCurrentBookEntries(): void {
    if (!this.currentWorldbook) return;
    const map = { ...this.chatState.aiContext.selectedEntries };
    delete map[this.currentWorldbook];
    this.updateChatState({ aiContext: { ...this.chatState.aiContext, selectedEntries: map } });
    this.renderWorldbookEntries();
    this.renderWorldbookSummary();
  }

  private renderWorldbookSummary(): void {
    const map = this.chatState.aiContext.selectedEntries;
    const total = countSelectedEntries(map);
    const books = Object.keys(map).length;
    this.wbSummaryEl.textContent = books > 0 ? `已选 ${total} 条 / ${books} 本` : '已选 0 条';
  }

  // ==================== Live Previews ====================

  private schedulePreviewRefresh(): void {
    if (this.previewDebounceTimer !== null) {
      window.clearTimeout(this.previewDebounceTimer);
    }
    this.previewDebounceTimer = window.setTimeout(() => {
      this.previewDebounceTimer = null;
      this.refreshOptionAndRegexPreviews();
    }, 250);
  }

  private refreshOptionAndRegexPreviews(): void {
    this.renderOptionLivePreview();
    this.renderRegexLivePreview();
  }

  private renderOptionLivePreview(): void {
    const opt = this.chatState.autoOption;
    const recent = this.host.getRecentMessages(8);
    const lastAssistant = [...recent].reverse().find(m => m.role === 'assistant');
    const strategyDesc =
      opt.selectMode === 'fixed' ? `固定第 ${opt.fixedIndex} 项` : SELECT_MODE_LABELS[opt.selectMode];

    if (!lastAssistant) {
      this.optPreviewBadgeEl.textContent = '无角色回复';
      this.optPreviewListEl.innerHTML = `<div class="yc-empty">当前聊天暂无角色回复</div>`;
      this.optionSummaryMetaEl.textContent = `策略：${strategyDesc} · 当前聊天暂无角色回复`;
      return;
    }

    const parsed = extractAutoOptions(lastAssistant.message, opt);
    if (parsed.error) {
      this.optPreviewBadgeEl.textContent = '正则错误';
      this.optPreviewBadgeEl.dataset.state = 'error';
      this.optPreviewListEl.innerHTML = `<div class="yc-hint yc-hint-error">${escapeHtml(parsed.error)}</div>`;
      this.optionSummaryMetaEl.textContent = `策略：${strategyDesc} · 正则语法错误`;
      return;
    }

    this.optPreviewBadgeEl.dataset.state = parsed.options.length > 0 ? 'busy' : 'idle';
    this.optPreviewBadgeEl.textContent = `命中 ${parsed.options.length} 项`;
    this.optionSummaryMetaEl.textContent =
      parsed.options.length > 0
        ? `策略：${strategyDesc} · 最新回复命中 ${parsed.options.length} 个选项`
        : `策略：${strategyDesc} · 最新回复未命中选项`;

    if (parsed.options.length === 0) {
      this.optPreviewListEl.innerHTML = `<div class="yc-empty">未从最新角色回复提取到选项，请调整块正则或选项行正则</div>`;
      return;
    }

    this.optPreviewListEl.innerHTML = parsed.options
      .map(
        (text, idx) => `
      <div class="yc-msg">
        <div class="yc-msg-name">选项 #${idx + 1}</div>
        <div class="yc-msg-text">${escapeHtml(text)}</div>
      </div>
    `,
      )
      .join('');
  }

  private renderRegexLivePreview(): void {
    const cf = this.chatState.aiContext.contextFilter;
    if (!cf.regexEnabled) {
      this.regexPreviewBadgeEl.textContent = '未启用正则';
      this.regexPreviewBadgeEl.dataset.state = 'idle';
      return;
    }
    const raw = this.host.getRecentMessages(Math.min(cf.historyWindow, 6));
    const filtered = filterContextMessages(raw, cf);
    if (filtered.regexError) {
      this.regexPreviewBadgeEl.textContent = '正则错误';
      this.regexPreviewBadgeEl.dataset.state = 'error';
      this.regexPreviewListEl.innerHTML = `<div class="yc-hint yc-hint-error">${escapeHtml(filtered.regexError)}</div>`;
      return;
    }
    this.regexPreviewBadgeEl.dataset.state = 'idle';
    this.regexPreviewBadgeEl.textContent = `保留 ${filtered.keptCount} / 跳过 ${filtered.skippedCount}`;
    const tail = filtered.messages.slice(-4);
    if (tail.length === 0) {
      this.regexPreviewListEl.innerHTML = `<div class="yc-empty">无匹配消息</div>`;
      return;
    }
    this.regexPreviewListEl.innerHTML = tail
      .map(
        m => `
      <div class="yc-msg" data-role="${m.role}">
        <div class="yc-msg-name">${escapeHtml(m.name)}</div>
        <div class="yc-msg-text">${escapeHtml(m.message.slice(0, 260))}${m.message.length > 260 ? '…' : ''}</div>
      </div>
    `,
      )
      .join('');
  }

  private renderVariablePreviewHint(): void {
    const paths = this.chatState.aiContext.variablePaths.trim();
    if (!paths) {
      this.varPreviewHintEl.textContent = '未配置变量路径';
      return;
    }
    const vars = this.host.getLatestVariables();
    const res = formatSelectedVariables(vars, paths);
    this.varPreviewHintEl.textContent =
      res.foundCount > 0 ? `当前聊天已命中 ${res.foundCount} 项变量` : '当前聊天暂未匹配到上述变量路径';
  }

  private refreshContextHeader(): void {
    const charCtx = this.host.getCharacterContext();
    if (!charCtx) {
      this.subtitleEl.textContent = '未打开角色聊天';
      return;
    }
    const personaFlag = charCtx.personaDescription ? ' · Persona✓' : '';
    this.subtitleEl.textContent = `${charCtx.characterName}（扮演 ${charCtx.userName}${personaFlag}）`;
  }

  // ==================== Actions & Runner ====================

  private async startRun(manualAction?: string): Promise<void> {
    try {
      await this.runner.run({
        manualAction,
        rounds: this.chatState.rounds,
        globalSettings: this.globalSettings,
        chatState: this.chatState,
        getLatestConfig: () => ({
          globalSettings: this.globalSettings,
          chatState: this.chatState,
        }),
      });
    } catch {
      // Runner already emits error state and logs
    }
  }

  private async handlePreviewClick(): Promise<void> {
    const isPureOption = this.chatState.actionMode === 'option' && !this.chatState.autoOption.fallbackToAi;
    if (isPureOption) {
      this.switchRunnerTab('action');
      this.renderOptionLivePreview();
      return;
    }
    const res: DryRunResult = await this.runner.buildDryRun({
      rounds: this.chatState.rounds,
      globalSettings: this.globalSettings,
      chatState: this.chatState,
    });
    this.dryRunStatsEl.innerHTML = [
      `<span>总字符：<b>${res.totalChars}</b></span>`,
      `<span>估算：<b>~${res.estimatedTokens} tokens</b></span>`,
      `<span>消息：<b>${res.keptMessages}</b> 保留 / ${res.skippedMessages} 跳过</span>`,
      `<span>世界书：<b>${res.selectedEntriesCount}</b> 条</span>`,
      `<span>变量：<b>${res.variablesFoundCount}</b> 项</span>`,
      res.regexError ? `<span class="yc-hint-error">正则错误：${escapeHtml(res.regexError)}</span>` : '',
    ].join('');

    this.dryRunListEl.innerHTML = res.messages
      .map(
        (m, idx) => `
      <div class="yc-dryrun-msg" data-role="${m.role}">
        <div class="yc-dryrun-msg-head">
          <span>#${idx + 1} · ${m.role.toUpperCase()}</span>
          <span>${m.content.length} 字符</span>
        </div>
        <pre>${escapeHtml(m.content)}</pre>
      </div>
    `,
      )
      .join('');
    this.dryRunOverlayEl.classList.remove('yc-hidden');
  }

  private renderRunnerSnapshot(snap: RunnerSnapshot): void {
    this.latestSnapshot = snap;
    this.launcherBtn.dataset.busy = snap.busy ? 'true' : 'false';
    this.startBtn.disabled = snap.busy;
    this.manualSendBtn.disabled = snap.busy;
    this.stopBtn.disabled = !snap.busy;

    if (snap.busy) {
      this.badgeEl.dataset.state = 'busy';
      this.badgeEl.textContent = `${snap.currentRound}/${snap.totalRounds}`;
      this.startTimerLoop();
    } else if (snap.phase === 'error') {
      this.badgeEl.dataset.state = 'error';
      this.badgeEl.textContent = '出错';
      this.stopTimerLoop();
    } else {
      this.badgeEl.dataset.state = 'idle';
      this.badgeEl.textContent = '就绪';
      this.stopTimerLoop();
    }

    this.updateTimerDisplay();
    this.statusBarEl.dataset.error = snap.phase === 'error' ? 'true' : 'false';
    this.statusBarEl.textContent = snap.statusText || '就绪';
    this.statusBarEl.title = snap.statusText || '';
  }

  private startTimerLoop(): void {
    if (this.timerInterval !== null) return;
    this.timerInterval = window.setInterval(() => this.updateTimerDisplay(), 1000);
  }

  private stopTimerLoop(): void {
    if (this.timerInterval !== null) {
      window.clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  private updateTimerDisplay(): void {
    const snap = this.latestSnapshot;
    if (!snap?.startedAt) {
      this.timerEl.classList.add('yc-hidden');
      return;
    }
    const end = snap.busy ? Date.now() : (snap.finishedAt ?? Date.now());
    this.timerEl.classList.remove('yc-hidden');
    const avg = snap.avgRoundMs ? ` · ~${(snap.avgRoundMs / 1000).toFixed(1)}s/轮` : '';
    this.timerEl.textContent = `${formatDuration(end - snap.startedAt)}${avg}`;
  }

  private renderLogs(logs: RunnerLogEntry[]): void {
    this.logCountBadgeEl.textContent = `${logs.length} 条记录`;
    if (logs.length === 0) {
      this.logListEl.innerHTML = `<div class="yc-empty">暂无运行日志</div>`;
      return;
    }
    this.logListEl.innerHTML = logs
      .map(l => {
        const dur = l.durationMs !== undefined ? `${(l.durationMs / 1000).toFixed(1)}s` : '';
        return `
        <div class="yc-log-item" data-level="${l.level}">
          <div class="yc-log-meta">
            <span>${formatClock(l.timestamp)} · 第 ${l.round} 轮</span>
            <span>${dur}</span>
          </div>
          <div>${escapeHtml(l.message)}</div>
        </div>
      `;
      })
      .join('');
    this.logListEl.scrollTop = this.logListEl.scrollHeight;
  }

  // ==================== Global Config Helpers ====================

  private populateConnectionProfiles(): void {
    if (!this.connProfileSelect) return;
    const list = this.host.getConnectionProfiles();
    this.connProfileSelect.innerHTML =
      `<option value="">（请选择 Connection Profile）</option>` +
      list
        .map(p => {
          const extra = [p.api, p.model].filter(Boolean).join(' / ');
          return `<option value="${escapeHtml(p.id)}">${escapeHtml(extra ? `${p.name} (${extra})` : p.name)}</option>`;
        })
        .join('');
    this.connProfileSelect.value = this.globalSettings.connectionProfileId;
  }

  private populatePresets(): void {
    if (!this.plannerPresetNameSelect) return;
    const names = this.host.getPresetNames();
    this.plannerPresetNameSelect.innerHTML =
      `<option value="profile_default">（使用 Profile 绑定的默认预设）</option>` +
      names.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
    this.plannerPresetNameSelect.value = this.globalSettings.plannerPresetName;
  }

  private async handleTestConnection(): Promise<void> {
    if (!this.testConnBtn || !this.testConnHint) return;
    this.testConnBtn.disabled = true;
    this.testConnHint.className = 'yc-hint';
    this.testConnHint.textContent = '正在测试连接…';
    try {
      const reply = await this.host.testPlannerConnection(this.globalSettings);
      this.testConnHint.textContent = `连接成功：${reply}`;
    } catch (err) {
      this.testConnHint.className = 'yc-hint yc-hint-error';
      this.testConnHint.textContent = `失败：${formatDetailedError(err)}`;
    } finally {
      this.testConnBtn.disabled = false;
    }
  }

  private async handleSelfUpdate(): Promise<void> {
    if (!this.stUpdateBtn || !this.stUpdateHint) return;
    this.stUpdateBtn.disabled = true;
    this.stUpdateHint.classList.remove('yc-hidden', 'yc-hint-error');
    this.stUpdateHint.textContent = '正在检查并拉取更新…';
    try {
      const res = await this.host.updateSelfExtension();
      if (res.isUpToDate) {
        this.stUpdateHint.textContent = `已是最新版本 (${res.shortCommitHash ?? ''})`;
      } else {
        this.stUpdateHint.textContent = `更新成功 (${res.shortCommitHash ?? ''})，请刷新页面生效。`;
      }
    } catch (err) {
      this.stUpdateHint.classList.add('yc-hint-error');
      this.stUpdateHint.textContent = `更新失败：${formatDetailedError(err)}`;
    } finally {
      this.stUpdateBtn.disabled = false;
    }
  }

  // ==================== Suite Helpers ====================

  private loadSavedSuiteDraft(): void {
    try {
      const saved = window.localStorage?.getItem(SUITE_DRAFT_STORAGE_KEY) ?? '';
      if (saved) {
        this.suiteScriptInput.value = saved;
        this.validateSuiteText(saved);
      }
    } catch {
      // ignore storage restrictions
    }
  }

  private setSuiteScriptText(text: string): void {
    this.suiteScriptInput.value = text;
    this.saveAndValidateSuiteDraft(text);
  }

  private saveAndValidateSuiteDraft(text: string): void {
    try {
      window.localStorage?.setItem(SUITE_DRAFT_STORAGE_KEY, text);
    } catch {
      // ignore
    }
    this.validateSuiteText(text);
  }

  private validateSuiteText(text: string): void {
    if (!text.trim()) {
      this.suiteValidationEl.className = 'yc-hint';
      this.suiteValidationEl.textContent = '尚未加载剧本';
      return;
    }
    const res = parseSuiteText(text);
    if (res.error || !res.summary) {
      this.suiteValidationEl.className = 'yc-hint yc-hint-error';
      this.suiteValidationEl.textContent = res.error ?? '解析失败';
      return;
    }
    const s = res.summary;
    const extras = s.hasSkeletonOverride ? ' · 含模板覆盖' : '';
    this.suiteValidationEl.className = 'yc-hint';
    this.suiteValidationEl.textContent = `✓ 「${s.name}」：${s.totalSteps} 步 · ${s.checkpointCount} 检查点 · ${s.branchCount} 条分支${extras}`;
  }

  private async handleImportSuiteFile(): Promise<void> {
    const file = this.suiteFileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      this.setSuiteScriptText(text);
    } catch (err) {
      this.suiteValidationEl.className = 'yc-hint yc-hint-error';
      this.suiteValidationEl.textContent = `读取文件失败：${formatDetailedError(err)}`;
    } finally {
      this.suiteFileInput.value = '';
    }
  }

  private async handleStartSuite(): Promise<void> {
    const parsed = parseSuiteText(this.suiteScriptInput.value);
    if (parsed.error || !parsed.spec) {
      this.suiteValidationEl.className = 'yc-hint yc-hint-error';
      this.suiteValidationEl.textContent = parsed.error ?? '请先导入或填写有效的剧本';
      return;
    }
    try {
      await this.suiteRunner.run({
        spec: parsed.spec,
        globalSettings: this.globalSettings,
        chatState: this.chatState,
        interceptAlerts: this.suiteInterceptAlertsCheck.checked,
      });
    } catch {
      // SuiteRunner already updates snapshot and logs
    }
  }

  private renderSuiteSnapshot(snap: SuiteSnapshot): void {
    this.suiteStartBtn.disabled = snap.busy;
    this.suiteStopBtn.disabled = !snap.busy;
    this.suiteStatusEl.textContent = snap.statusText || '就绪';

    if (snap.results.length === 0) {
      this.suiteResultsEl.innerHTML = '';
      return;
    }

    const statusBadge = (st: SuiteSnapshot['results'][number]['status']) => {
      if (st === 'pass') return `<span class="yc-badge" data-state="busy">PASS</span>`;
      if (st === 'fail') return `<span class="yc-badge" data-state="error">FAIL</span>`;
      if (st === 'error') return `<span class="yc-badge" data-state="error">出错</span>`;
      if (st === 'running') return `<span class="yc-badge" data-state="busy">运行中</span>`;
      if (st === 'stopped') return `<span class="yc-badge">已停止</span>`;
      return `<span class="yc-badge">等待</span>`;
    };

    this.suiteResultsEl.innerHTML = snap.results
      .map(r => {
        const dur = r.durationMs > 0 ? `${(r.durationMs / 1000).toFixed(1)}s` : '';
        const jumpBtn = r.branchChatName
          ? `<button type="button" class="yc-btn yc-btn-sm" data-open-branch="${escapeHtml(r.branchChatName)}">打开聊天</button>`
          : '';
        const assertionsHtml = r.assertions
          .map(
            a =>
              `<div class="yc-suite-assert" data-passed="${a.passed ? 'true' : 'false'}">${a.passed ? '✓' : '✗'} ${escapeHtml(a.name)}：${escapeHtml(a.detail)}</div>`,
          )
          .join('');
        const errHtml = r.error ? `<div class="yc-hint yc-hint-error">${escapeHtml(r.error)}</div>` : '';
        return `
        <div class="yc-suite-card">
          <div class="yc-suite-card-head">
            <span class="yc-suite-card-title">${escapeHtml(r.name)}</span>
            ${statusBadge(r.status)}
          </div>
          <div class="yc-suite-card-meta">
            <span>执行 ${r.roundsExecuted} 轮${dur ? ` · ${dur}` : ''}</span>
            ${jumpBtn}
          </div>
          ${assertionsHtml}
          ${errHtml}
        </div>
      `;
      })
      .join('');
  }

  private bindHostEvents(): void {
    const onChatChanged = () => {
      this.chatState = this.host.readChatState();
      this.currentWorldbook = '';
      this.syncFloatingFromState();
      void this.refreshWorldbookDropdown(true);
    };
    const onMessageUpdate = () => {
      if (this.isOpen) {
        this.schedulePreviewRefresh();
        this.renderVariablePreviewHint();
      }
    };
    this.unsubEvents.push(
      this.host.onHostEvent('CHAT_CHANGED', onChatChanged),
      this.host.onHostEvent('MESSAGE_RECEIVED', onMessageUpdate),
      this.host.onHostEvent('MESSAGE_SENT', onMessageUpdate),
      this.host.onHostEvent('MESSAGE_EDITED', onMessageUpdate),
      this.host.onHostEvent('MESSAGE_DELETED', onMessageUpdate),
    );
  }
}
