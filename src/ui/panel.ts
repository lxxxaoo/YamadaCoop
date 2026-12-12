import { filterContextMessages } from '../core/context';
import { extractAutoOptions } from '../core/options';
import { CoopRunner } from '../core/runner';
import {
  countSelectedEntries,
  DEFAULT_SYSTEM_TEMPLATE,
  DEFAULT_TURN_TEMPLATE,
  normalizeSavedProfiles,
  resolveEffectiveRunConfig,
} from '../core/settings';
import type {
  AutoOptionSelectMode,
  BoundWorldbookInfo,
  ChatCoopState,
  ChatMessageView,
  ContextRoleFilter,
  GlobalSettings,
  PlannerApiMode,
  PlannerPresetMode,
  RegexExtractMode,
  RegexNoMatchBehavior,
  RunnerLogEntry,
  RunnerSnapshot,
  SavedTestProfile,
  WorldbookBindTag,
  WorldbookEntrySummary,
} from '../core/types';
import { summarizeWorldbookEntries } from '../core/worldbook';
import { notifyToast, SillyTavernHostAdapter } from '../host/sillytavern';

export type ConfigTab = 'api' | 'prompt';
export type RunnerTab = 'task' | 'context' | 'logs';

const ROOT_ID = 'yc-root';
const ST_SETTINGS_ID = 'yc-st-extension-settings';

const BIND_TAG_LABELS: Record<WorldbookBindTag, string> = {
  chat: '聊天',
  character: '角色',
  character_extra: '角色附加',
  global: '全局',
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

export class YamadaCoopUI {
  private root: HTMLElement | null = null;
  private launcher: HTMLButtonElement | null = null;
  private panel: HTMLElement | null = null;
  private isOpen = false;
  private activeConfigTab: ConfigTab = 'api';
  private activeRunnerTab: RunnerTab = 'task';
  private regexPreviewRaw = false;
  private regexDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private timerInterval: ReturnType<typeof setInterval> | null = null;
  private cachedLogs: RunnerLogEntry[] = [];

  private worldbookNames: string[] = [];
  private boundWorldbooks: BoundWorldbookInfo[] = [];
  private activeBookName = '';
  private entryCache = new Map<string, WorldbookEntrySummary[]>();
  private entrySearch = '';
  private presetNames: string[] = [];
  private globalSettings: GlobalSettings;
  private chatState: ChatCoopState;
  private unsubscribers: Array<() => void> = [];

  // Floating Runner header & tabs
  private subtitleEl!: HTMLElement;
  private badgeEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private runnerTabTaskBtn!: HTMLButtonElement;
  private runnerTabContextBtn!: HTMLButtonElement;
  private runnerTabLogsBtn!: HTMLButtonElement;
  private runnerPaneTask!: HTMLElement;
  private runnerPaneContext!: HTMLElement;
  private runnerPaneLogs!: HTMLElement;
  private logListEl!: HTMLElement;
  private logSummaryEl!: HTMLElement;

  // Task tab refs
  private savedProfileSelect!: HTMLSelectElement;
  private historyEl!: HTMLElement;
  private taskInput!: HTMLTextAreaElement;
  private enableAiStopCheck!: HTMLInputElement;
  private stopRegexInput!: HTMLInputElement;
  private manualInput!: HTMLTextAreaElement;
  private roundsInput!: HTMLInputElement;
  private runBtn!: HTMLButtonElement;
  private dryRunBtn!: HTMLButtonElement;
  private stopBtn!: HTMLButtonElement;
  private statusBar!: HTMLElement;
  private dryRunOverlay!: HTMLElement;
  private dryRunStatsEl!: HTMLElement;
  private dryRunListEl!: HTMLElement;
  private lastDryRunText = '';

  // Context tab refs (inside floating panel — high-frequency controls!)
  private globalRulesInput!: HTMLTextAreaElement;
  private includePersonaCheck!: HTMLInputElement;
  private historyWindowInput!: HTMLInputElement;
  private roleFilterSelect!: HTMLSelectElement;
  private maxCharsInput!: HTMLInputElement;
  private regexEnabledCheck!: HTMLInputElement;
  private regexAssistantOnlyCheck!: HTMLInputElement;
  private regexFieldsWrap!: HTMLElement;
  private regexPatternInput!: HTMLInputElement;
  private regexFlagsInput!: HTMLInputElement;
  private regexModeSelect!: HTMLSelectElement;
  private regexNoMatchSelect!: HTMLSelectElement;
  private regexStatusHint!: HTMLElement;
  private regexPreviewToggleBtn!: HTMLButtonElement;
  private regexPreviewListEl!: HTMLElement;

  // Auto-Option Direct Picker refs
  private autoOptEnabledCheck!: HTMLInputElement;
  private autoOptFieldsWrap!: HTMLElement;
  private autoOptBlockInput!: HTMLInputElement;
  private autoOptItemInput!: HTMLInputElement;
  private autoOptModeSelect!: HTMLSelectElement;
  private autoOptFixedWrap!: HTMLElement;
  private autoOptFixedInput!: HTMLInputElement;
  private autoOptPreviewStatus!: HTMLElement;
  private autoOptPreviewList!: HTMLElement;

  private useChatEntriesCheck!: HTMLInputElement;
  private bookSelect!: HTMLSelectElement;
  private entrySearchInput!: HTMLInputElement;
  private entryListEl!: HTMLElement;
  private entryCountHint!: HTMLElement;
  private loreBudgetInput!: HTMLInputElement;
  private variablePathsInput!: HTMLTextAreaElement;
  private variableStopInput!: HTMLInputElement;
  private stallLimitInput!: HTMLInputElement;

  // Native ST Extensions Config refs (global toggle + API + Prompt)
  private enabledMasterCheck!: HTMLInputElement;
  private cfgTabApiBtn!: HTMLButtonElement;
  private cfgTabPromptBtn!: HTMLButtonElement;
  private cfgPaneApi!: HTMLElement;
  private cfgPanePrompt!: HTMLElement;

  private apiModeSelect!: HTMLSelectElement;
  private profileWrap!: HTMLElement;
  private profileSelect!: HTMLSelectElement;
  private customApiWrap!: HTMLElement;
  private plannerPresetModeSelect!: HTMLSelectElement;
  private plannerMinimalWrap!: HTMLElement;
  private plannerExistingWrap!: HTMLElement;
  private plannerPresetSelect!: HTMLSelectElement;
  private apiUrlInput!: HTMLInputElement;
  private apiKeyInput!: HTMLInputElement;
  private apiModelInput!: HTMLInputElement;
  private apiMaxTokensInput!: HTMLInputElement;
  private apiTempInput!: HTMLInputElement;
  private apiTopPInput!: HTMLInputElement;
  private apiFreqPenInput!: HTMLInputElement;
  private apiPresPenInput!: HTMLInputElement;
  private testApiBtn!: HTMLButtonElement;
  private testApiResult!: HTMLElement;
  private roundDelayInput!: HTMLInputElement;
  private waitForMvuCheck!: HTMLInputElement;
  private mvuTimeoutInput!: HTMLInputElement;
  private maxRetriesInput!: HTMLInputElement;
  private retryDelayInput!: HTMLInputElement;
  private showBallCheck!: HTMLInputElement;

  private includeCharCardCheck!: HTMLInputElement;
  private systemPromptInput!: HTMLTextAreaElement;
  private turnPromptInput!: HTMLTextAreaElement;
  private defaultTaskInput!: HTMLTextAreaElement;

  constructor(
    private readonly host: SillyTavernHostAdapter,
    private readonly runner: CoopRunner,
  ) {
    this.globalSettings = this.host.readGlobalSettings();
    this.chatState = this.host.readChatState();
  }

  mount(): void {
    this.unmount();

    // 1. Floating Task & Context Panel
    const root = el('div', { id: ROOT_ID });
    const launcher = el('button', {
      id: 'yc-launcher',
      type: 'button',
      'aria-label': '打开 YamadaCoop 面板',
      'data-busy': 'false',
    });
    launcher.append(el('span', { class: 'yc-dot' }), el('span', undefined, 'YamadaCoop'));

    const panel = el('section', {
      id: 'yc-panel',
      class: 'yc-hidden',
      role: 'dialog',
      'aria-label': 'YamadaCoop 自动化任务与上下文面板',
    });

    panel.append(
      this.buildRunnerHeader(),
      this.buildRunnerTabs(),
      this.buildRunnerBody(),
      this.buildDryRunOverlay(),
    );
    root.append(launcher, panel);
    document.body.append(root);

    this.root = root;
    this.launcher = launcher;
    this.panel = panel;

    launcher.addEventListener('click', () => this.toggle());

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && this.isOpen) {
        this.close();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    this.unsubscribers.push(() => window.removeEventListener('keydown', onKeyDown));

    // 2. Native ST Extensions Config Panel (master toggle + global API/Runtime + Prompt)
    this.mountSTExtensionsConfig();

    this.unsubscribers.push(this.runner.subscribe(snap => this.applyRunnerSnapshot(snap)));
    this.unsubscribers.push(this.runner.subscribeLogs(logs => {
      this.cachedLogs = logs;
      this.renderLogs();
    }));

    this.unsubscribers.push(
      this.host.onHostEvent('CHAT_CHANGED', () => {
        if (this.runner.getSnapshot().busy) {
          this.runner.stop();
        }
        this.chatState = this.host.readChatState();
        this.activeBookName = '';
        void this.refreshWorldbookCatalogAndSelection();
        this.syncSettingsToForm();
        this.refreshChatView();
        this.updateRegexPreview();
      }),
    );
    this.unsubscribers.push(
      this.host.onHostEvent('MESSAGE_RECEIVED', () => {
        if (!this.isOpen) return;
        if (this.activeRunnerTab === 'task') this.refreshChatView();
        else if (this.activeRunnerTab === 'context') {
          this.updateRegexPreview();
          this.updateAutoOptionPreview();
        }
      }),
    );
    this.unsubscribers.push(
      this.host.onHostEvent('MESSAGE_SENT', () => {
        if (!this.isOpen) return;
        if (this.activeRunnerTab === 'task') this.refreshChatView();
        else this.updateRegexPreview();
      }),
    );

    this.applyEnabledState();
    this.refreshApiCatalogs();
    this.syncSettingsToForm();
    this.refreshChatView();
    this.updateRegexPreview();
    void this.refreshWorldbookCatalogAndSelection();
  }

  unmount(): void {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    for (const off of this.unsubscribers) {
      try {
        off();
      } catch {
        // ignore
      }
    }
    this.unsubscribers = [];
    document.getElementById(ROOT_ID)?.remove();
    document.getElementById(ST_SETTINGS_ID)?.remove();
    this.root = null;
    this.launcher = null;
    this.panel = null;
  }

  open(tab?: RunnerTab): void {
    if (!this.globalSettings.enabled) {
      notifyToast('YamadaCoop 当前已关闭，请先在扩展面板中开启总开关。', 'info');
      this.openConfig('api');
      return;
    }
    if (tab) this.switchRunnerTab(tab);
    this.isOpen = true;
    this.panel?.classList.remove('yc-hidden');
    this.chatState = this.host.readChatState();
    this.globalSettings = this.host.readGlobalSettings();
    this.syncSettingsToForm();
    this.refreshChatView();
    this.updateRegexPreview();
    if (this.activeRunnerTab === 'context') {
      void this.refreshWorldbookCatalogAndSelection();
    }
  }

  close(): void {
    this.isOpen = false;
    this.panel?.classList.add('yc-hidden');
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  switchRunnerTab(tab: RunnerTab): void {
    this.activeRunnerTab = tab;
    this.runnerTabTaskBtn?.classList.toggle('yc-active', tab === 'task');
    this.runnerTabContextBtn?.classList.toggle('yc-active', tab === 'context');
    this.runnerTabLogsBtn?.classList.toggle('yc-active', tab === 'logs');
    this.runnerPaneTask?.classList.toggle('yc-hidden', tab !== 'task');
    this.runnerPaneContext?.classList.toggle('yc-hidden', tab !== 'context');
    this.runnerPaneLogs?.classList.toggle('yc-hidden', tab !== 'logs');

    if (tab === 'context') {
      this.updateRegexPreview();
      this.updateAutoOptionPreview();
      void this.refreshWorldbookCatalogAndSelection();
    } else if (tab === 'logs') {
      this.renderLogs();
    } else {
      this.refreshChatView();
    }
  }

  openConfig(tab: ConfigTab = 'api'): void {
    this.switchConfigTab(tab);
    this.refreshApiCatalogs();
    this.syncSettingsToForm();

    const extDrawer = document.getElementById('rm_extensions_block');
    const isExtOpen = extDrawer?.classList.contains('openDrawer');
    if (!isExtOpen) {
      document.querySelector<HTMLElement>('#extensions-settings-button .drawer-toggle')?.click();
    }

    setTimeout(() => {
      const root = document.getElementById(ST_SETTINGS_ID);
      if (!root) return;
      const content = root.querySelector<HTMLElement>('.inline-drawer-content');
      const isExpanded = content && getComputedStyle(content).display !== 'none';
      if (!isExpanded) {
        root.querySelector<HTMLElement>('.inline-drawer-toggle')?.click();
      }
      root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 150);
  }

  switchConfigTab(tab: ConfigTab): void {
    this.activeConfigTab = tab;
    this.cfgTabApiBtn?.classList.toggle('yc-active', tab === 'api');
    this.cfgTabPromptBtn?.classList.toggle('yc-active', tab === 'prompt');
    this.cfgPaneApi?.classList.toggle('yc-hidden', tab !== 'api');
    this.cfgPanePrompt?.classList.toggle('yc-hidden', tab !== 'prompt');
    if (tab === 'api') {
      this.refreshApiCatalogs();
      this.syncSettingsToForm();
    }
  }

  // ==================== Native SillyTavern Extensions Config (Master Toggle + API + Prompt) ====================
  private mountSTExtensionsConfig(): void {
    const container =
      document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!container) return;

    document.getElementById(ST_SETTINGS_ID)?.remove();

    const wrapper = el('div', { id: ST_SETTINGS_ID, class: 'inline-drawer' });
    const header = el('div', { class: 'inline-drawer-toggle inline-drawer-header' });
    header.append(
      el('b', undefined, 'YamadaCoop v0.8.0 · AI 自动化测试 / 陪玩'),
      el('div', { class: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' }),
    );

    const drawerContent = el('div', { class: 'inline-drawer-content' });
    const cfg = el('div', { class: 'yc-st-config' });

    // Top bar: Master Enabled switch + quick open buttons
    const topbar = el('div', { class: 'yc-st-topbar' });
    const masterToggle = el('label', { class: 'yc-check' });
    this.enabledMasterCheck = el('input', { type: 'checkbox' });
    this.enabledMasterCheck.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.applyEnabledState();
    });
    masterToggle.append(this.enabledMasterCheck, el('strong', undefined, '启用 YamadaCoop'));

    const topBtns = el('div', { class: 'yc-row-gap' });
    const updateBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button', title: '从 GitHub 拉取最新版本' }, '更新');
    updateBtn.addEventListener('click', () => void this.handleSelfUpdate(updateBtn));
    const refreshApiBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '刷新列表');
    refreshApiBtn.addEventListener('click', () => {
      this.refreshApiCatalogs();
      this.syncSettingsToForm();
    });
    const openRunnerBtn = el('button', { class: 'yc-btn yc-btn-primary yc-btn-sm', type: 'button' }, '打开任务/上下文面板');
    openRunnerBtn.addEventListener('click', () => this.open('task'));
    topBtns.append(updateBtn, refreshApiBtn, openRunnerBtn);
    topbar.append(masterToggle, topBtns);

    // Global Config sub-tabs (only low-frequency global settings here)
    const nav = el('div', { class: 'yc-tabs' });
    this.cfgTabApiBtn = el('button', { class: 'yc-tab yc-active', type: 'button' }, 'API 与运行');
    this.cfgTabPromptBtn = el('button', { class: 'yc-tab', type: 'button' }, 'Prompt 模板');
    this.cfgTabApiBtn.addEventListener('click', () => this.switchConfigTab('api'));
    this.cfgTabPromptBtn.addEventListener('click', () => this.switchConfigTab('prompt'));
    nav.append(this.cfgTabApiBtn, this.cfgTabPromptBtn);

    this.cfgPaneApi = this.buildConfigApiPane();
    this.cfgPanePrompt = this.buildConfigPromptPane();

    cfg.append(
      topbar,
      el('p', { class: 'yc-hint' }, '提示：易变的任务目标、正则提取预览与世界书条目勾选已放在右下角悬浮面板中，方便随时微调。'),
      nav,
      this.cfgPaneApi,
      this.cfgPanePrompt,
    );
    drawerContent.append(cfg);
    wrapper.append(header, drawerContent);
    container.append(wrapper);
  }

  private buildConfigApiPane(): HTMLElement {
    const pane = el('div', { class: 'yc-config-pane' });

    const secApi = el('section', { class: 'yc-section' });
    secApi.append(el('h3', { class: 'yc-section-title' }, 'API 切换与连接设置'));

    const modeField = el('label', { class: 'yc-field' });
    modeField.append(el('span', { class: 'yc-label' }, '代玩 / 测试 AI 连接方式'));
    this.apiModeSelect = el('select', { class: 'yc-select' });
    this.apiModeSelect.append(
      el('option', { value: 'tavern' }, '复用酒馆当前连接'),
      el('option', { value: 'profile' }, '酒馆 Connection Profile（一键切换，免重填 Key）'),
      el('option', { value: 'custom' }, '自定义 OpenAI 兼容 API'),
    );
    this.apiModeSelect.addEventListener('change', () => this.saveGlobalFromForm());
    modeField.append(this.apiModeSelect);
    secApi.append(modeField);

    this.profileWrap = el('label', { class: 'yc-field yc-hidden' });
    this.profileWrap.append(el('span', { class: 'yc-label' }, '选择 Connection Profile'));
    this.profileSelect = el('select', { class: 'yc-select' });
    this.profileSelect.addEventListener('change', () => this.saveGlobalFromForm());
    this.profileWrap.append(this.profileSelect);
    secApi.append(this.profileWrap);

    this.customApiWrap = el('div', { class: 'yc-field yc-hidden', style: 'gap:8px;' });
    this.apiUrlInput = el('input', { class: 'yc-input', type: 'url', placeholder: 'https://api.openai.com/v1' });
    this.apiKeyInput = el('input', { class: 'yc-input', type: 'password', placeholder: 'sk-...', autocomplete: 'off' });
    this.apiModelInput = el('input', { class: 'yc-input', type: 'text', placeholder: 'gpt-4o-mini / deepseek-chat' });

    for (const inp of [this.apiUrlInput, this.apiKeyInput, this.apiModelInput]) {
      inp.addEventListener('change', () => this.saveGlobalFromForm());
    }

    const urlField = el('label', { class: 'yc-field' });
    urlField.append(el('span', { class: 'yc-label' }, 'API 地址（OpenAI 兼容，需支持 CORS）'), this.apiUrlInput);
    const keyField = el('label', { class: 'yc-field' });
    keyField.append(el('span', { class: 'yc-label' }, 'API Key'), this.apiKeyInput);
    const modelField = el('label', { class: 'yc-field' });
    modelField.append(el('span', { class: 'yc-label' }, '模型名称'), this.apiModelInput);
    this.customApiWrap.append(urlField, keyField, modelField);
    secApi.append(this.customApiWrap);

    // Planner preset mode: Minimal blank editable preset vs Reuse existing ST preset
    const pPresetModeField = el('label', { class: 'yc-field' });
    pPresetModeField.append(el('span', { class: 'yc-label' }, '玩家回复生成预设（仅作用于代玩 AI，不动酒馆角色预设）'));
    this.plannerPresetModeSelect = el('select', { class: 'yc-select' });
    this.plannerPresetModeSelect.append(
      el('option', { value: 'minimal' }, '空白极简预设（可编辑采样参数，留空走默认）'),
      el('option', { value: 'existing' }, '复用酒馆已有预设'),
    );
    this.plannerPresetModeSelect.addEventListener('change', () => this.saveGlobalFromForm());
    pPresetModeField.append(this.plannerPresetModeSelect);
    secApi.append(pPresetModeField);

    // Minimal editable sampling params (leave blank to omit / use API default)
    this.plannerMinimalWrap = el('div', { class: 'yc-field', style: 'gap:6px;' });
    this.apiMaxTokensInput = el('input', { class: 'yc-input', type: 'number', min: '64', max: '32768', step: '128' });
    this.apiTempInput = el('input', { class: 'yc-input', type: 'number', min: '0', max: '2', step: '0.1', placeholder: '留空不传' });
    this.apiTopPInput = el('input', { class: 'yc-input', type: 'number', min: '0', max: '1', step: '0.05', placeholder: '留空不传' });
    this.apiFreqPenInput = el('input', { class: 'yc-input', type: 'number', min: '-2', max: '2', step: '0.1', placeholder: '留空不传' });
    this.apiPresPenInput = el('input', { class: 'yc-input', type: 'number', min: '-2', max: '2', step: '0.1', placeholder: '留空不传' });
    for (const inp of [
      this.apiMaxTokensInput,
      this.apiTempInput,
      this.apiTopPInput,
      this.apiFreqPenInput,
      this.apiPresPenInput,
    ]) {
      inp.addEventListener('change', () => this.saveGlobalFromForm());
    }
    const row1 = el('div', { class: 'yc-grid-2' });
    const fTok = el('label', { class: 'yc-field' });
    fTok.append(el('span', { class: 'yc-label' }, 'Max Tokens'), this.apiMaxTokensInput);
    const fTemp = el('label', { class: 'yc-field' });
    fTemp.append(el('span', { class: 'yc-label' }, 'Temperature'), this.apiTempInput);
    row1.append(fTok, fTemp);

    const row2 = el('div', { class: 'yc-grid-2' });
    const fTopP = el('label', { class: 'yc-field' });
    fTopP.append(el('span', { class: 'yc-label' }, 'Top P'), this.apiTopPInput);
    const fFreq = el('label', { class: 'yc-field' });
    fFreq.append(el('span', { class: 'yc-label' }, 'Frequency Penalty'), this.apiFreqPenInput);
    row2.append(fTopP, fFreq);

    const fPres = el('label', { class: 'yc-field' });
    fPres.append(el('span', { class: 'yc-label' }, 'Presence Penalty（可选，留空均使用接口默认）'), this.apiPresPenInput);
    this.plannerMinimalWrap.append(row1, row2, fPres);
    secApi.append(this.plannerMinimalWrap);

    // Existing ST preset selector (when plannerPresetMode === 'existing')
    this.plannerExistingWrap = el('label', { class: 'yc-field yc-hidden' });
    this.plannerExistingWrap.append(el('span', { class: 'yc-label' }, '选择已有预设'));
    this.plannerPresetSelect = el('select', { class: 'yc-select' });
    this.plannerPresetSelect.addEventListener('change', () => this.saveGlobalFromForm());
    this.plannerExistingWrap.append(this.plannerPresetSelect);
    secApi.append(this.plannerExistingWrap);

    const testRow = el('div', { class: 'yc-field', style: 'gap:4px;' });
    const testBtnRow = el('div', { class: 'yc-row-gap' });
    this.testApiBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '测试当前连接');
    this.testApiBtn.addEventListener('click', () => void this.handleTestApi());
    testBtnRow.append(this.testApiBtn);
    this.testApiResult = el('div', { class: 'yc-hint', style: 'white-space:normal;word-break:break-word;' }, '');
    testRow.append(testBtnRow, this.testApiResult);
    secApi.append(testRow);

    // Runtime & MVU
    const secRun = el('section', { class: 'yc-section' });
    secRun.append(el('h3', { class: 'yc-section-title' }, '运行策略与异步 MVU'));

    const delayField = el('label', { class: 'yc-field' });
    delayField.append(el('span', { class: 'yc-label' }, '轮间延迟（秒）'));
    this.roundDelayInput = el('input', { class: 'yc-input', type: 'number', min: '0', max: '60', step: '0.5' });
    this.roundDelayInput.addEventListener('change', () => this.saveGlobalFromForm());
    delayField.append(this.roundDelayInput);
    secRun.append(delayField);

    const mvuToggle = el('label', { class: 'yc-check' });
    this.waitForMvuCheck = el('input', { type: 'checkbox' });
    this.waitForMvuCheck.addEventListener('change', () => this.saveGlobalFromForm());
    mvuToggle.append(this.waitForMvuCheck, '等待异步 MVU 变量更新（含额外模型解析）完成后再开下一轮');
    secRun.append(mvuToggle);

    const mvuGrid = el('div', { class: 'yc-grid-2' });
    const mvuTimeoutField = el('label', { class: 'yc-field' });
    mvuTimeoutField.append(el('span', { class: 'yc-label' }, 'MVU 等待上限（秒）'));
    this.mvuTimeoutInput = el('input', { class: 'yc-input', type: 'number', min: '5', max: '180' });
    this.mvuTimeoutInput.addEventListener('change', () => this.saveGlobalFromForm());
    mvuTimeoutField.append(this.mvuTimeoutInput);

    const retryField = el('label', { class: 'yc-field' });
    retryField.append(el('span', { class: 'yc-label' }, '失败自动重试次数 (0-10)'));
    this.maxRetriesInput = el('input', { class: 'yc-input', type: 'number', min: '0', max: '10' });
    this.maxRetriesInput.addEventListener('change', () => this.saveGlobalFromForm());
    retryField.append(this.maxRetriesInput);
    mvuGrid.append(mvuTimeoutField, retryField);
    secRun.append(mvuGrid);

    const retryDelayField = el('label', { class: 'yc-field' });
    retryDelayField.append(el('span', { class: 'yc-label' }, '失败重试等待间隔（秒，作用于玩家与角色生成）'));
    this.retryDelayInput = el('input', { class: 'yc-input', type: 'number', min: '1', max: '60' });
    this.retryDelayInput.addEventListener('change', () => this.saveGlobalFromForm());
    retryDelayField.append(this.retryDelayInput);
    secRun.append(retryDelayField);

    const showBallLabel = el('label', { class: 'yc-check' });
    this.showBallCheck = el('input', { type: 'checkbox' });
    this.showBallCheck.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.applyEnabledState();
    });
    showBallLabel.append(this.showBallCheck, '显示右下角悬浮按钮');
    secRun.append(showBallLabel);

    // Saved profiles import / export
    const ioRow = el('div', { class: 'yc-row-gap', style: 'margin-top:4px;' });
    const exportBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '导出全部方案 JSON');
    exportBtn.addEventListener('click', () => this.handleExportProfiles());
    const importBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '导入方案 JSON');
    importBtn.addEventListener('click', () => this.handleImportProfiles());
    ioRow.append(exportBtn, importBtn);
    secRun.append(ioRow);

    pane.append(secApi, secRun);
    return pane;
  }

  private buildConfigPromptPane(): HTMLElement {
    const pane = el('div', { class: 'yc-config-pane yc-hidden' });

    const secPrompt = el('section', { class: 'yc-section' });
    const promptHead = el('div', { class: 'yc-section-head' });
    promptHead.append(el('h3', { class: 'yc-section-title' }, 'Prompt 模板配置'));
    const resetPromptBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '恢复默认');
    resetPromptBtn.addEventListener('click', () => {
      this.systemPromptInput.value = DEFAULT_SYSTEM_TEMPLATE;
      this.turnPromptInput.value = DEFAULT_TURN_TEMPLATE;
      this.saveGlobalFromForm();
      notifyToast('已恢复默认 Prompt 模板', 'info');
    });
    promptHead.append(resetPromptBtn);
    secPrompt.append(promptHead);

    const cardToggle = el('label', { class: 'yc-check' });
    this.includeCharCardCheck = el('input', { type: 'checkbox' });
    this.includeCharCardCheck.addEventListener('change', () => this.saveGlobalFromForm());
    cardToggle.append(this.includeCharCardCheck, '在 {{char_card}} 中注入角色卡描述与场景');
    secPrompt.append(cardToggle);

    const sysField = el('label', { class: 'yc-field' });
    sysField.append(el('span', { class: 'yc-label' }, 'System Prompt 模板'));
    this.systemPromptInput = el('textarea', { class: 'yc-textarea yc-code-textarea' });
    this.systemPromptInput.addEventListener('change', () => this.saveGlobalFromForm());
    sysField.append(this.systemPromptInput);

    const turnField = el('label', { class: 'yc-field' });
    turnField.append(el('span', { class: 'yc-label' }, '每轮末条指令模板'));
    this.turnPromptInput = el('textarea', { class: 'yc-textarea yc-code-textarea', style: 'min-height: 54px;' });
    this.turnPromptInput.addEventListener('change', () => this.saveGlobalFromForm());
    turnField.append(this.turnPromptInput);

    secPrompt.append(
      sysField,
      turnField,
      el(
        'p',
        { class: 'yc-hint' },
        '可用变量：{{user}} {{char}} {{persona}} {{rules}} {{task}} {{worldbook}} {{variables}} {{ai_stop_rule}} {{char_card}} {{char_description}} {{char_personality}} {{scenario}} {{round}} {{total_rounds}}，支持 {{#if 变量}}...{{/if}}。',
      ),
    );

    const secDef = el('section', { class: 'yc-section' });
    secDef.append(el('h3', { class: 'yc-section-title' }, '全局默认任务'));
    const defTaskField = el('label', { class: 'yc-field' });
    defTaskField.append(el('span', { class: 'yc-label' }, '本聊天未填任务时生效'));
    this.defaultTaskInput = el('textarea', {
      class: 'yc-textarea',
      placeholder: '例如：保持合理人设自然推进剧情，遇到选项优先探索新分支',
    });
    this.defaultTaskInput.addEventListener('change', () => this.saveGlobalFromForm());
    defTaskField.append(this.defaultTaskInput);
    secDef.append(defTaskField);

    pane.append(secPrompt, secDef);
    return pane;
  }

  // ==================== Floating Panel (High-Frequency: Task + Context/Regex/Worldbooks) ====================
  private buildRunnerHeader(): HTMLElement {
    const header = el('header', { class: 'yc-header' });
    const brand = el('div', { class: 'yc-brand' });
    const titleRow = el('div', { class: 'yc-title-row' });
    const title = el('span', { class: 'yc-title' }, 'YamadaCoop');
    this.badgeEl = el('span', { class: 'yc-badge', 'data-state': 'idle' }, '就绪');
    this.timerEl = el('span', { class: 'yc-timer yc-hidden', title: '本次运行计时' }, '00:00');
    titleRow.append(title, this.badgeEl, this.timerEl);

    this.subtitleEl = el('div', { class: 'yc-subtitle' }, '未选择角色');
    brand.append(titleRow, this.subtitleEl);

    const headerActions = el('div', { class: 'yc-row-gap' });
    const configBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button', title: '在酒馆扩展面板中配置 API 与 Prompt' }, '⚙ 全局设置');
    configBtn.addEventListener('click', () => this.openConfig('api'));
    const closeBtn = el(
      'button',
      { class: 'yc-icon-btn', type: 'button', title: '关闭面板 (Esc)', 'aria-label': '关闭面板' },
      '×',
    );
    closeBtn.addEventListener('click', () => this.close());
    headerActions.append(configBtn, closeBtn);

    header.append(brand, headerActions);
    return header;
  }

  private buildRunnerTabs(): HTMLElement {
    const nav = el('nav', { class: 'yc-tabs', style: 'padding: 0 14px;' });
    this.runnerTabTaskBtn = el('button', { class: 'yc-tab yc-active', type: 'button' }, '任务');
    this.runnerTabContextBtn = el('button', { class: 'yc-tab', type: 'button' }, '上下文 / 世界书');
    this.runnerTabLogsBtn = el('button', { class: 'yc-tab', type: 'button' }, '日志');

    this.runnerTabTaskBtn.addEventListener('click', () => this.switchRunnerTab('task'));
    this.runnerTabContextBtn.addEventListener('click', () => this.switchRunnerTab('context'));
    this.runnerTabLogsBtn.addEventListener('click', () => this.switchRunnerTab('logs'));
    nav.append(this.runnerTabTaskBtn, this.runnerTabContextBtn, this.runnerTabLogsBtn);
    return nav;
  }

  private buildRunnerBody(): HTMLElement {
    const body = el('div', { class: 'yc-body' });
    this.runnerPaneTask = this.buildRunnerTaskPane();
    this.runnerPaneContext = this.buildRunnerContextPane();
    this.runnerPaneLogs = this.buildRunnerLogsPane();
    body.append(this.runnerPaneTask, this.runnerPaneContext, this.runnerPaneLogs);
    return body;
  }

  private buildRunnerLogsPane(): HTMLElement {
    const pane = el('div', { class: 'yc-runner-pane yc-runner-pane-task yc-hidden' });
    const head = el('div', { class: 'yc-row-between', style: 'flex-shrink:0;' });
    this.logSummaryEl = el('span', { class: 'yc-hint' }, '暂无运行日志');
    const btns = el('div', { class: 'yc-row-gap' });
    const copyBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '复制日志');
    copyBtn.addEventListener('click', () => {
      const text = this.cachedLogs
        .map(item => {
          const ts = new Date(item.timestamp).toTimeString().slice(0, 8);
          const dur = item.durationMs !== undefined ? ` (${(item.durationMs / 1000).toFixed(1)}s)` : '';
          return `[${ts}][R${item.round}][${item.level.toUpperCase()}] ${item.message}${dur}`;
        })
        .join('\n');
      if (!text) return;
      void navigator.clipboard?.writeText(text).then(
        () => notifyToast('已复制运行日志', 'success'),
        () => notifyToast('复制失败', 'error'),
      );
    });
    const clearBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '清空');
    clearBtn.addEventListener('click', () => this.runner.clearLogs());
    btns.append(copyBtn, clearBtn);
    head.append(this.logSummaryEl, btns);

    this.logListEl = el('div', { class: 'yc-log-list' });
    pane.append(head, this.logListEl);
    return pane;
  }

  private buildRunnerTaskPane(): HTMLElement {
    const pane = el('div', { class: 'yc-runner-pane yc-runner-pane-task' });

    // Saved Test Profiles bar (save / switch / delete)
    const profileBar = el('div', { class: 'yc-row-gap', style: 'flex-shrink:0;' });
    this.savedProfileSelect = el('select', { class: 'yc-select', style: 'flex:1;min-width:0;height:28px;font-size:12px;' });
    this.savedProfileSelect.addEventListener('change', () => {
      const id = this.savedProfileSelect.value;
      if (id) this.applySavedProfile(id);
    });
    const saveProfBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button', title: '将当前任务、正则、世界书、Prompt 与 API 保存为命名方案' }, '保存方案');
    saveProfBtn.addEventListener('click', () => this.handleSaveProfile());
    const delProfBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button', title: '删除当前选中的方案' }, '删');
    delProfBtn.addEventListener('click', () => this.handleDeleteProfile());
    profileBar.append(this.savedProfileSelect, saveProfBtn, delProfBtn);

    const ctxBox = el('div', { class: 'yc-context-box' });
    const boxHead = el('div', { class: 'yc-box-head' });
    boxHead.append(el('span', undefined, '最近对话速览'));
    const refreshBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '刷新');
    refreshBtn.addEventListener('click', () => this.refreshChatView());
    boxHead.append(refreshBtn);

    this.historyEl = el('div', { class: 'yc-history' });
    ctxBox.append(boxHead, this.historyEl);

    const controls = el('div', { class: 'yc-play-controls' });

    const taskField = el('label', { class: 'yc-field' });
    taskField.append(el('span', { class: 'yc-label' }, '本次任务目标（按聊天保存，留空用全局默认）'));
    this.taskInput = el('textarea', {
      class: 'yc-textarea',
      style: 'min-height: 54px;',
      placeholder: '例如：保持善良选项，主动前往灰雾谷推进《雾人的新女王》走向「立王」结局',
    });
    this.taskInput.addEventListener('change', () => this.saveChatFromForm());
    taskField.append(this.taskInput);

    const taskMetaRow = el('div', { class: 'yc-row-between' });
    const roundsWrap = el('label', { class: 'yc-rounds-wrap' });
    this.roundsInput = el('input', {
      class: 'yc-input yc-rounds-input',
      type: 'number',
      min: '1',
      max: '500',
      value: String(this.globalSettings.defaultRounds),
    });
    this.roundsInput.addEventListener('change', () => {
      const val = Math.max(1, Math.min(500, Math.round(Number(this.roundsInput.value) || 1)));
      this.roundsInput.value = String(val);
      this.chatState = this.host.writeChatState({ ...this.chatState, rounds: val });
    });
    roundsWrap.append('运行', this.roundsInput, '轮');

    const chips = el('div', { class: 'yc-chips' });
    for (const presetN of [10, 30, 100]) {
      const chip = el('button', { class: 'yc-chip', type: 'button' }, `${presetN}轮`);
      chip.addEventListener('click', () => {
        this.roundsInput.value = String(presetN);
        this.chatState = this.host.writeChatState({ ...this.chatState, rounds: presetN });
      });
      chips.append(chip);
    }
    taskMetaRow.append(roundsWrap, chips);

    const aiStopLabel = el('label', { class: 'yc-check' });
    this.enableAiStopCheck = el('input', { type: 'checkbox' });
    this.enableAiStopCheck.addEventListener('change', () => this.saveGlobalFromForm());
    aiStopLabel.append(this.enableAiStopCheck, '允许 AI 主动判定停止（输出 [YAMADA_STOP: 原因]）');

    const stopField = el('label', { class: 'yc-field' });
    this.stopRegexInput = el('input', {
      class: 'yc-input',
      type: 'text',
      placeholder: '可选硬停止正则（匹配提取后回复，如：往事归档|终局）',
    });
    this.stopRegexInput.addEventListener('change', () => this.saveChatFromForm());
    stopField.append(this.stopRegexInput);

    this.manualInput = el('textarea', {
      class: 'yc-textarea',
      style: 'min-height: 44px;',
      placeholder: '可选：手动输入一轮行动（留空则按上方任务自动跑；Ctrl+Enter 发送）',
    });
    this.manualInput.addEventListener('input', () => this.updateRunButtonLabel());
    this.manualInput.addEventListener('keydown', ev => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        void this.handleRun();
      }
    });

    const actionRow = el('div', { class: 'yc-action-row' });
    this.statusBar = el('div', { class: 'yc-status-bar', style: 'flex:1;min-width:0;', 'data-error': 'false' }, '就绪');

    const btnGroup = el('div', { class: 'yc-btn-group' });
    this.dryRunBtn = el('button', { class: 'yc-btn', type: 'button', title: '仅预览发给测试 AI 的完整 Prompt，不发送请求' }, '预览');
    this.dryRunBtn.addEventListener('click', () => void this.handleDryRun());

    this.stopBtn = el('button', { class: 'yc-btn yc-btn-danger yc-hidden', type: 'button' }, '停止');
    this.stopBtn.addEventListener('click', () => this.runner.stop());

    this.runBtn = el('button', { class: 'yc-btn yc-btn-primary', type: 'button' }, '开始任务');
    this.runBtn.addEventListener('click', () => void this.handleRun());

    btnGroup.append(this.dryRunBtn, this.stopBtn, this.runBtn);
    actionRow.append(this.statusBar, btnGroup);

    controls.append(taskField, taskMetaRow, aiStopLabel, stopField, this.manualInput, actionRow);
    pane.append(profileBar, ctxBox, controls);
    return pane;
  }

  private buildRunnerContextPane(): HTMLElement {
    const pane = el('div', { class: 'yc-runner-pane yc-hidden' });

    // 0. General Output Rules & Persona Source (independent of task goal)
    const secRules = el('section', { class: 'yc-section', style: 'padding-top: 2px;' });
    const rulesHead = el('div', { class: 'yc-section-head' });
    rulesHead.append(el('h3', { class: 'yc-section-title' }, '玩家扮演指南与资料来源'));
    const editPromptBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button', title: '打开完整 System / 每轮 Prompt 模板' }, '完整 Prompt 模板');
    editPromptBtn.addEventListener('click', () => this.openConfig('prompt'));
    rulesHead.append(editPromptBtn);
    secRules.append(rulesHead);

    const rulesField = el('label', { class: 'yc-field' });
    rulesField.append(el('span', { class: 'yc-label' }, '玩家扮演指南与输出约束（性格、视角、字数上限等，不属于任务目标）'));
    this.globalRulesInput = el('textarea', {
      class: 'yc-textarea',
      style: 'min-height: 52px;',
      placeholder: '例如：性格冷静谨慎、善用观察和提问；每次输出控制在 100 字以内，只写具体行动与对话，不要写冗长心理独白',
    });
    this.globalRulesInput.addEventListener('change', () => this.saveGlobalFromForm());
    rulesField.append(this.globalRulesInput);

    const personaToggle = el('label', { class: 'yc-check' });
    this.includePersonaCheck = el('input', { type: 'checkbox' });
    this.includePersonaCheck.addEventListener('change', () => this.saveGlobalFromForm());
    personaToggle.append(this.includePersonaCheck, '注入玩家自己的角色设定（顶部笑脸 Persona）');

    secRules.append(rulesField, personaToggle);

    // 1. Scope
    const secScope = el('section', { class: 'yc-section' });
    secScope.append(el('h3', { class: 'yc-section-title' }, '上下文可见范围'));

    const gridScope = el('div', { class: 'yc-grid-2' });
    const winField = el('label', { class: 'yc-field' });
    winField.append(el('span', { class: 'yc-label' }, '可见最近楼数 (1-200)'));
    this.historyWindowInput = el('input', { class: 'yc-input', type: 'number', min: '1', max: '200' });
    this.historyWindowInput.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    winField.append(this.historyWindowInput);

    const maxField = el('label', { class: 'yc-field' });
    maxField.append(el('span', { class: 'yc-label' }, '单条字数上限 (0不限)'));
    this.maxCharsInput = el('input', { class: 'yc-input', type: 'number', min: '0', max: '50000', step: '200' });
    this.maxCharsInput.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    maxField.append(this.maxCharsInput);
    gridScope.append(winField, maxField);

    const roleField = el('label', { class: 'yc-field' });
    roleField.append(el('span', { class: 'yc-label' }, '包含消息角色'));
    this.roleFilterSelect = el('select', { class: 'yc-select' });
    this.roleFilterSelect.append(
      el('option', { value: 'all' }, '全部消息（用户 + 角色 + 系统）'),
      el('option', { value: 'dialog' }, '仅对话（用户 + 角色）'),
      el('option', { value: 'assistant_only' }, '仅角色回复（assistant）'),
    );
    this.roleFilterSelect.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    roleField.append(this.roleFilterSelect);
    secScope.append(gridScope, roleField);

    // 2. Regex Extraction + Live Message Preview TOGETHER!
    const secRegex = el('section', { class: 'yc-section' });
    secRegex.append(el('h3', { class: 'yc-section-title' }, '正则提取与实时预览'));

    const regexToggle = el('label', { class: 'yc-check' });
    this.regexEnabledCheck = el('input', { type: 'checkbox' });
    this.regexEnabledCheck.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    regexToggle.append(this.regexEnabledCheck, '启用正则提取（剥离状态栏 / 变量块，只保留正文）');
    secRegex.append(regexToggle);

    this.regexFieldsWrap = el('div', { class: 'yc-field yc-hidden', style: 'gap:8px;' });

    const scopeOnlyLabel = el('label', { class: 'yc-check' });
    this.regexAssistantOnlyCheck = el('input', { type: 'checkbox' });
    this.regexAssistantOnlyCheck.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    scopeOnlyLabel.append(this.regexAssistantOnlyCheck, '仅对角色回复 (assistant) 应用正则（避免误删玩家发言）');

    const patField = el('label', { class: 'yc-field' });
    patField.append(el('span', { class: 'yc-label' }, '正则表达式（例如：<content>([\\s\\S]*?)</content>）'));
    this.regexPatternInput = el('input', {
      class: 'yc-input',
      type: 'text',
      placeholder: '<content>([\\s\\S]*?)</content>',
    });
    const onRegexInputDebounced = () => {
      if (this.regexDebounceTimer) clearTimeout(this.regexDebounceTimer);
      this.regexDebounceTimer = setTimeout(() => {
        this.saveGlobalFromForm();
        this.updateRegexPreview();
      }, 250);
    };
    this.regexPatternInput.addEventListener('input', onRegexInputDebounced);
    patField.append(this.regexPatternInput);

    const regexGrid = el('div', { class: 'yc-grid-2' });
    const flagsField = el('label', { class: 'yc-field' });
    flagsField.append(el('span', { class: 'yc-label' }, 'Flags'));
    this.regexFlagsInput = el('input', { class: 'yc-input', type: 'text', placeholder: 'gs' });
    this.regexFlagsInput.addEventListener('input', onRegexInputDebounced);
    flagsField.append(this.regexFlagsInput);

    const modeField = el('label', { class: 'yc-field' });
    modeField.append(el('span', { class: 'yc-label' }, '提取内容'));
    this.regexModeSelect = el('select', { class: 'yc-select' });
    this.regexModeSelect.append(
      el('option', { value: 'group1' }, '优先第 1 捕获组'),
      el('option', { value: 'full_match' }, '整段匹配结果'),
    );
    this.regexModeSelect.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    modeField.append(this.regexModeSelect);
    regexGrid.append(flagsField, modeField);

    const noMatchField = el('label', { class: 'yc-field' });
    noMatchField.append(el('span', { class: 'yc-label' }, '某条消息未命中时'));
    this.regexNoMatchSelect = el('select', { class: 'yc-select' });
    this.regexNoMatchSelect.append(
      el('option', { value: 'fallback_original' }, '保留该条原文'),
      el('option', { value: 'skip_message' }, '跳过该条消息'),
    );
    this.regexNoMatchSelect.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    noMatchField.append(this.regexNoMatchSelect);
    this.regexFieldsWrap.append(scopeOnlyLabel, patField, regexGrid, noMatchField);
    secRegex.append(this.regexFieldsWrap);

    // Live Preview Box right underneath regex config!
    const previewBox = el('div', { class: 'yc-regex-preview-box' });
    const previewHead = el('div', { class: 'yc-box-head' });
    this.regexStatusHint = el('span', { class: 'yc-hint' }, '实时提取预览');
    this.regexPreviewToggleBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '预览：提取后');
    this.regexPreviewToggleBtn.addEventListener('click', () => {
      this.regexPreviewRaw = !this.regexPreviewRaw;
      this.regexPreviewToggleBtn.textContent = this.regexPreviewRaw ? '预览：原文' : '预览：提取后';
      this.updateRegexPreview();
    });
    previewHead.append(this.regexStatusHint, this.regexPreviewToggleBtn);
    this.regexPreviewListEl = el('div', { class: 'yc-regex-preview-list' });
    previewBox.append(previewHead, this.regexPreviewListEl);
    secRegex.append(previewBox);

    // 2.5 Auto-Option Direct Picker (Skip Planner AI when structured options are present!)
    const secAutoOpt = el('section', { class: 'yc-section' });
    secAutoOpt.append(el('h3', { class: 'yc-section-title' }, '选项直选（命中则跳过玩家 AI 直接发送）'));

    const autoOptToggle = el('label', { class: 'yc-check' });
    this.autoOptEnabledCheck = el('input', { type: 'checkbox' });
    this.autoOptEnabledCheck.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.updateAutoOptionPreview();
    });
    autoOptToggle.append(this.autoOptEnabledCheck, '启用选项直选（未命中时自动回退至玩家 AI）');
    secAutoOpt.append(autoOptToggle);

    this.autoOptFieldsWrap = el('div', { class: 'yc-field yc-hidden', style: 'gap:8px;' });
    const onAutoOptDebounced = () => {
      if (this.regexDebounceTimer) clearTimeout(this.regexDebounceTimer);
      this.regexDebounceTimer = setTimeout(() => {
        this.saveGlobalFromForm();
        this.updateAutoOptionPreview();
      }, 250);
    };

    const blkField = el('label', { class: 'yc-field' });
    blkField.append(el('span', { class: 'yc-label' }, '1. 定位选项块正则（如：<options>([\\s\\S]*?)</options>）'));
    this.autoOptBlockInput = el('input', {
      class: 'yc-input',
      type: 'text',
      placeholder: '<options>([\\s\\S]*?)</options>',
    });
    this.autoOptBlockInput.addEventListener('input', onAutoOptDebounced);
    blkField.append(this.autoOptBlockInput);

    const itemField = el('label', { class: 'yc-field' });
    itemField.append(el('span', { class: 'yc-label' }, '2. 定位单条选项正则（如：^\\s*\\d+[\\.、\\)]\\s*(.+)$）'));
    this.autoOptItemInput = el('input', {
      class: 'yc-input',
      type: 'text',
      placeholder: '^\\s*\\d+[\\.、\\)]\\s*(.+)$',
    });
    this.autoOptItemInput.addEventListener('input', onAutoOptDebounced);
    itemField.append(this.autoOptItemInput);

    const optModeGrid = el('div', { class: 'yc-grid-2' });
    const optModeField = el('label', { class: 'yc-field' });
    optModeField.append(el('span', { class: 'yc-label' }, '3. 选择方式'));
    this.autoOptModeSelect = el('select', { class: 'yc-select' });
    this.autoOptModeSelect.append(
      el('option', { value: 'random' }, '随机选择一个选项'),
      el('option', { value: 'fixed' }, '固定选择第 N 个选项'),
      el('option', { value: 'cycle' }, '按轮次顺序轮选 (1→2→3…)'),
    );
    this.autoOptModeSelect.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.autoOptFixedWrap.classList.toggle('yc-hidden', this.autoOptModeSelect.value !== 'fixed');
    });
    optModeField.append(this.autoOptModeSelect);

    this.autoOptFixedWrap = el('label', { class: 'yc-field yc-hidden' });
    this.autoOptFixedWrap.append(el('span', { class: 'yc-label' }, '固定序号 (从 1 开始)'));
    this.autoOptFixedInput = el('input', { class: 'yc-input', type: 'number', min: '1', max: '50' });
    this.autoOptFixedInput.addEventListener('change', () => this.saveGlobalFromForm());
    this.autoOptFixedWrap.append(this.autoOptFixedInput);
    optModeGrid.append(optModeField, this.autoOptFixedWrap);

    const optPrevBox = el('div', { class: 'yc-regex-preview-box' });
    const optPrevHead = el('div', { class: 'yc-box-head' });
    this.autoOptPreviewStatus = el('span', { class: 'yc-hint' }, '实时选项解析预览');
    const optRefreshBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '刷新');
    optRefreshBtn.addEventListener('click', () => this.updateAutoOptionPreview());
    optPrevHead.append(this.autoOptPreviewStatus, optRefreshBtn);
    this.autoOptPreviewList = el('div', { class: 'yc-regex-preview-list' });
    optPrevBox.append(optPrevHead, this.autoOptPreviewList);

    this.autoOptFieldsWrap.append(blkField, itemField, optModeGrid, optPrevBox);
    secAutoOpt.append(this.autoOptFieldsWrap);

    // 3. Specific Worldbook Entries (grouped by bound Chat / Character / Global first!)
    const secEntries = el('section', { class: 'yc-section' });
    const entryHead = el('div', { class: 'yc-section-head' });
    entryHead.append(el('h3', { class: 'yc-section-title' }, '可见世界书条目（优先显示当前绑定）'));
    const refreshBooksBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '刷新');
    refreshBooksBtn.addEventListener('click', () => {
      this.entryCache.clear();
      void this.refreshWorldbookCatalogAndSelection(true);
    });
    entryHead.append(refreshBooksBtn);
    secEntries.append(entryHead);

    const scopeToggle = el('label', { class: 'yc-check' });
    this.useChatEntriesCheck = el('input', { type: 'checkbox' });
    this.useChatEntriesCheck.addEventListener('change', () => {
      this.saveChatFromForm();
      this.renderEntryList();
    });
    scopeToggle.append(this.useChatEntriesCheck, '仅对当前聊天单独勾选世界书条目');
    secEntries.append(scopeToggle);

    const bookRow = el('div', { class: 'yc-row-gap' });
    this.bookSelect = el('select', { class: 'yc-select', style: 'flex:1;min-width:0;' });
    this.bookSelect.addEventListener('change', () => {
      this.activeBookName = this.bookSelect.value;
      void this.ensureActiveBookLoaded();
    });
    const selectAllBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '全选筛选');
    selectAllBtn.addEventListener('click', () => this.batchToggleFilteredEntries(true));
    const clearBookBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '清空本书');
    clearBookBtn.addEventListener('click', () => this.batchToggleFilteredEntries(false));
    const clearAllBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button', title: '清空所有世界书的勾选条目' }, '清空全部');
    clearAllBtn.addEventListener('click', () => {
      this.writeActiveEntriesMap({});
      this.renderEntryList();
    });
    bookRow.append(this.bookSelect, selectAllBtn, clearBookBtn, clearAllBtn);
    secEntries.append(bookRow);

    this.entrySearchInput = el('input', {
      class: 'yc-input',
      type: 'search',
      placeholder: '按条目名或关键词搜索（如：雾人的新女王）…',
    });
    this.entrySearchInput.addEventListener('input', () => {
      this.entrySearch = this.entrySearchInput.value.trim().toLowerCase();
      this.renderEntryList();
    });
    secEntries.append(this.entrySearchInput);

    this.entryListEl = el('div', { class: 'yc-entry-list' });
    this.entryCountHint = el('p', { class: 'yc-hint' }, '已勾选 0 条');

    const budgetField = el('label', { class: 'yc-field' });
    budgetField.append(el('span', { class: 'yc-label' }, '可见世界书总字数上限'));
    this.loreBudgetInput = el('input', { class: 'yc-input', type: 'number', min: '500', max: '100000', step: '1000' });
    this.loreBudgetInput.addEventListener('change', () => this.saveGlobalFromForm());
    budgetField.append(this.loreBudgetInput);
    secEntries.append(this.entryListEl, this.entryCountHint, budgetField);

    // 4. Optional MVU Variable Injection & Guard
    const secVars = el('section', { class: 'yc-section' });
    secVars.append(el('h3', { class: 'yc-section-title' }, '可选：MVU 变量注入与状态守卫'));

    const varPathField = el('label', { class: 'yc-field' });
    varPathField.append(el('span', { class: 'yc-label' }, '额外注入变量路径（注入到 {{variables}}，留空不注入）'));
    this.variablePathsInput = el('textarea', {
      class: 'yc-textarea',
      style: 'min-height: 44px;',
      placeholder: '例如：stat_data.事件.雾人新女王',
    });
    this.variablePathsInput.addEventListener('change', () => this.saveGlobalFromForm());
    varPathField.append(this.variablePathsInput);

    const varGuardGrid = el('div', { class: 'yc-grid-2' });
    const varStopField = el('label', { class: 'yc-field' });
    varStopField.append(el('span', { class: 'yc-label' }, '变量停止条件（可选）'));
    this.variableStopInput = el('input', {
      class: 'yc-input',
      type: 'text',
      placeholder: 'stat_data.事件.雾人新女王.阶段 == 终局',
    });
    this.variableStopInput.addEventListener('change', () => this.saveGlobalFromForm());
    varStopField.append(this.variableStopInput);

    const stallField = el('label', { class: 'yc-field' });
    stallField.append(el('span', { class: 'yc-label' }, '变量无变化暂停轮数 (0关)'));
    this.stallLimitInput = el('input', { class: 'yc-input', type: 'number', min: '0', max: '50' });
    this.stallLimitInput.addEventListener('change', () => this.saveGlobalFromForm());
    stallField.append(this.stallLimitInput);
    varGuardGrid.append(varStopField, stallField);

    secVars.append(varPathField, varGuardGrid);

    pane.append(secRules, secScope, secRegex, secAutoOpt, secEntries, secVars);
    return pane;
  }

  private buildDryRunOverlay(): HTMLElement {
    const overlay = el('div', { class: 'yc-dryrun-overlay yc-hidden' });

    const header = el('header', { class: 'yc-header' });
    const title = el('span', { class: 'yc-title' }, 'Dry-Run Prompt 预览');
    const actions = el('div', { class: 'yc-row-gap' });
    const copyBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '复制全文');
    copyBtn.addEventListener('click', () => {
      if (!this.lastDryRunText) return;
      void navigator.clipboard?.writeText(this.lastDryRunText).then(
        () => notifyToast('已复制 Dry-Run Prompt', 'success'),
        () => notifyToast('复制失败，请手动选中复制', 'error'),
      );
    });
    const closeBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '返回');
    closeBtn.addEventListener('click', () => overlay.classList.add('yc-hidden'));
    actions.append(copyBtn, closeBtn);
    header.append(title, actions);

    this.dryRunStatsEl = el('div', { class: 'yc-dryrun-stats' });
    this.dryRunListEl = el('div', { class: 'yc-dryrun-list' });

    overlay.append(header, this.dryRunStatsEl, this.dryRunListEl);
    this.dryRunOverlay = overlay;
    return overlay;
  }

  // ==================== State Sync & Handlers ====================
  private applyEnabledState(): void {
    const enabled = this.globalSettings.enabled;
    if (!enabled) {
      if (this.runner.getSnapshot().busy) {
        this.runner.stop();
      }
      this.close();
    }
    if (this.launcher) {
      this.launcher.classList.toggle('yc-hidden', !enabled || !this.globalSettings.showFloatingBall);
      this.launcher.style.bottom = `${this.globalSettings.ballBottom}px`;
      this.launcher.style.right = `${this.globalSettings.ballRight}px`;
    }
  }

  private refreshApiCatalogs(): void {
    this.presetNames = this.host.getPresetNames();
    const profiles = this.host.getConnectionProfiles();

    if (this.profileSelect) {
      this.profileSelect.innerHTML = '';
      if (profiles.length === 0) {
        this.profileSelect.append(el('option', { value: '' }, '未检测到可用 Connection Profile'));
      } else {
        this.profileSelect.append(el('option', { value: '' }, '请选择 Connection Profile…'));
        for (const p of profiles) {
          const label = p.model ? `${p.name} (${p.model})` : p.name;
          this.profileSelect.append(el('option', { value: p.id }, label));
        }
      }
    }

    if (this.plannerPresetSelect) {
      this.plannerPresetSelect.innerHTML = '';
      this.plannerPresetSelect.append(el('option', { value: 'profile_default' }, '使用 Profile 绑定预设'));
      for (const name of this.presetNames) {
        this.plannerPresetSelect.append(el('option', { value: name }, name));
      }
    }
  }

  private async refreshWorldbookCatalogAndSelection(forceReload = false): Promise<void> {
    this.worldbookNames = this.host.getWorldbookNames();
    this.boundWorldbooks = await this.host.getBoundWorldbooks();

    if (!this.bookSelect) return;
    this.bookSelect.innerHTML = '';

    if (this.worldbookNames.length === 0 && this.boundWorldbooks.length === 0) {
      this.bookSelect.append(el('option', { value: '' }, '当前酒馆没有世界书'));
      this.activeBookName = '';
      this.renderEntryList();
      return;
    }

    const boundSet = new Set(this.boundWorldbooks.map(b => b.name));

    if (this.boundWorldbooks.length > 0) {
      const boundGroup = el('optgroup', { label: '当前绑定（聊天 / 角色 / 全局）' });
      for (const b of this.boundWorldbooks) {
        const tagText = b.tags.map(t => BIND_TAG_LABELS[t]).join('·');
        boundGroup.append(el('option', { value: b.name }, `[${tagText}] ${b.name}`));
      }
      this.bookSelect.append(boundGroup);
    }

    const others = this.worldbookNames.filter(n => !boundSet.has(n));
    if (others.length > 0) {
      const otherGroup = el('optgroup', { label: this.boundWorldbooks.length > 0 ? '其他全部世界书' : '全部世界书' });
      for (const name of others) {
        otherGroup.append(el('option', { value: name }, name));
      }
      this.bookSelect.append(otherGroup);
    }

    const allValid = new Set([...boundSet, ...others]);
    if (!this.activeBookName || !allValid.has(this.activeBookName)) {
      // Auto-select the first bound worldbook (chat > character > global) if available!
      this.activeBookName = this.boundWorldbooks[0]?.name ?? others[0] ?? '';
    }
    this.bookSelect.value = this.activeBookName;
    await this.ensureActiveBookLoaded(forceReload);
  }

  private syncSettingsToForm(): void {
    const g = this.globalSettings;
    const c = this.chatState;
    const eff = resolveEffectiveRunConfig(g, c);

    // Runner Task fields
    this.taskInput.value = c.task;
    this.roundsInput.value = String(eff.rounds);
    this.enableAiStopCheck.checked = g.enableAiStop;
    this.stopRegexInput.value = c.stopRegex;
    this.renderSavedProfilesSelect();

    // Runner Context fields
    this.globalRulesInput.value = g.promptTemplates.globalRules;
    this.includePersonaCheck.checked = g.promptTemplates.includePersona;
    this.historyWindowInput.value = String(g.contextFilter.historyWindow);
    this.roleFilterSelect.value = g.contextFilter.roleFilter;
    this.maxCharsInput.value = String(g.contextFilter.maxCharsPerMessage);
    this.regexEnabledCheck.checked = g.contextFilter.regexEnabled;
    this.regexAssistantOnlyCheck.checked = g.contextFilter.regexApplyScope === 'assistant_only';
    this.regexPatternInput.value = g.contextFilter.regexPattern;
    this.regexFlagsInput.value = g.contextFilter.regexFlags;
    this.regexModeSelect.value = g.contextFilter.regexMode;
    this.regexNoMatchSelect.value = g.contextFilter.regexNoMatch;
    this.regexFieldsWrap.classList.toggle('yc-hidden', !g.contextFilter.regexEnabled);

    this.autoOptEnabledCheck.checked = g.autoOption.enabled;
    this.autoOptBlockInput.value = g.autoOption.blockPattern;
    this.autoOptItemInput.value = g.autoOption.itemPattern;
    this.autoOptModeSelect.value = g.autoOption.selectMode;
    this.autoOptFixedInput.value = String(g.autoOption.fixedIndex);
    this.autoOptFieldsWrap.classList.toggle('yc-hidden', !g.autoOption.enabled);
    this.autoOptFixedWrap.classList.toggle('yc-hidden', g.autoOption.selectMode !== 'fixed');

    this.useChatEntriesCheck.checked = c.useCustomEntries;
    this.loreBudgetInput.value = String(g.loreBudgetChars);
    this.variablePathsInput.value = g.variablePaths;
    this.variableStopInput.value = g.variableStopExpr;
    this.stallLimitInput.value = String(g.stallLimitRounds);

    // ST Extensions Global Config fields
    if (this.enabledMasterCheck) {
      this.enabledMasterCheck.checked = g.enabled;
    }
    if (this.apiModeSelect) {
      this.apiModeSelect.value = g.plannerApiMode;
      this.profileSelect.value = g.connectionProfileId;
      this.apiUrlInput.value = g.customApi.apiUrl;
      this.apiKeyInput.value = g.customApi.apiKey;
      this.apiModelInput.value = g.customApi.model;
      this.plannerPresetModeSelect.value = g.plannerPresetMode;
      this.plannerPresetSelect.value =
        g.plannerPresetName === 'profile_default' || this.presetNames.includes(g.plannerPresetName)
          ? g.plannerPresetName
          : 'profile_default';
      this.apiMaxTokensInput.value = String(g.plannerSampling.maxTokens);
      this.apiTempInput.value = g.plannerSampling.temperature !== null ? String(g.plannerSampling.temperature) : '';
      this.apiTopPInput.value = g.plannerSampling.topP !== null ? String(g.plannerSampling.topP) : '';
      this.apiFreqPenInput.value = g.plannerSampling.frequencyPenalty !== null ? String(g.plannerSampling.frequencyPenalty) : '';
      this.apiPresPenInput.value = g.plannerSampling.presencePenalty !== null ? String(g.plannerSampling.presencePenalty) : '';
      this.roundDelayInput.value = String(g.roundDelaySec);
      this.waitForMvuCheck.checked = g.waitForMvu;
      this.mvuTimeoutInput.value = String(g.mvuWaitTimeoutSec);
      this.maxRetriesInput.value = String(g.maxRetries);
      this.retryDelayInput.value = String(g.retryDelaySec);
      this.showBallCheck.checked = g.showFloatingBall;
      this.toggleApiModeSections(g.plannerApiMode);

      this.includeCharCardCheck.checked = g.promptTemplates.includeCharCard;
      this.systemPromptInput.value = g.promptTemplates.systemTemplate;
      this.turnPromptInput.value = g.promptTemplates.turnTemplate;
      this.defaultTaskInput.value = g.defaultTask;
    }

    this.renderEntryList();
  }

  private toggleApiModeSections(mode: PlannerApiMode): void {
    this.profileWrap?.classList.toggle('yc-hidden', mode !== 'profile');
    this.customApiWrap?.classList.toggle('yc-hidden', mode !== 'custom');
    const pMode = (this.plannerPresetModeSelect?.value || this.globalSettings.plannerPresetMode) as PlannerPresetMode;
    this.plannerMinimalWrap?.classList.toggle('yc-hidden', mode === 'tavern' || pMode !== 'minimal');
    this.plannerExistingWrap?.classList.toggle('yc-hidden', mode === 'tavern' || pMode !== 'existing');
  }

  private saveGlobalFromForm(): void {
    const next: GlobalSettings = {
      ...this.globalSettings,
      enabled: this.enabledMasterCheck ? this.enabledMasterCheck.checked : this.globalSettings.enabled,
      enableAiStop: this.enableAiStopCheck ? this.enableAiStopCheck.checked : this.globalSettings.enableAiStop,
      loreBudgetChars: Number(this.loreBudgetInput.value) || 12000,
      variablePaths: this.variablePathsInput.value,
      variableStopExpr: this.variableStopInput.value,
      stallLimitRounds: Number(this.stallLimitInput.value) || 0,
      contextFilter: {
        historyWindow: Number(this.historyWindowInput.value) || 20,
        roleFilter: this.roleFilterSelect.value as ContextRoleFilter,
        maxCharsPerMessage: Number(this.maxCharsInput.value) || 0,
        regexEnabled: this.regexEnabledCheck.checked,
        regexApplyScope: this.regexAssistantOnlyCheck.checked ? 'assistant_only' : 'all',
        regexPattern: this.regexPatternInput.value,
        regexFlags: this.regexFlagsInput.value || 'gs',
        regexMode: this.regexModeSelect.value as RegexExtractMode,
        regexNoMatch: this.regexNoMatchSelect.value as RegexNoMatchBehavior,
      },
      autoOption: {
        enabled: this.autoOptEnabledCheck.checked,
        blockPattern: this.autoOptBlockInput.value,
        itemPattern: this.autoOptItemInput.value,
        selectMode: this.autoOptModeSelect.value as AutoOptionSelectMode,
        fixedIndex: Number(this.autoOptFixedInput.value) || 1,
      },
      promptTemplates: {
        ...this.globalSettings.promptTemplates,
        globalRules: this.globalRulesInput.value,
        includePersona: this.includePersonaCheck.checked,
      },
    };

    if (this.apiModeSelect) {
      const parseOpt = (v: string): number | null => (v.trim() === '' ? null : Number(v));
      next.plannerApiMode = this.apiModeSelect.value as PlannerApiMode;
      next.connectionProfileId = this.profileSelect.value;
      next.plannerPresetMode = this.plannerPresetModeSelect.value as PlannerPresetMode;
      next.plannerPresetName = this.plannerPresetSelect.value || 'profile_default';
      next.plannerSampling = {
        maxTokens: Number(this.apiMaxTokensInput.value) || 2048,
        temperature: parseOpt(this.apiTempInput.value),
        topP: parseOpt(this.apiTopPInput.value),
        frequencyPenalty: parseOpt(this.apiFreqPenInput.value),
        presencePenalty: parseOpt(this.apiPresPenInput.value),
      };
      next.customApi = {
        apiUrl: this.apiUrlInput.value.trim(),
        apiKey: this.apiKeyInput.value,
        model: this.apiModelInput.value.trim(),
        maxTokens: next.plannerSampling.maxTokens,
        temperature: next.plannerSampling.temperature ?? 0.7,
      };
      next.replyPreset = 'in_use';
      next.roundDelaySec = Number(this.roundDelayInput.value) || 0;
      next.waitForMvu = this.waitForMvuCheck.checked;
      next.mvuWaitTimeoutSec = Number(this.mvuTimeoutInput.value) || 45;
      next.maxRetries = Number(this.maxRetriesInput.value);
      next.retryDelaySec = Number(this.retryDelayInput.value) || 3;
      next.showFloatingBall = this.showBallCheck.checked;
      next.promptTemplates = {
        ...next.promptTemplates,
        includeCharCard: this.includeCharCardCheck.checked,
        systemTemplate: this.systemPromptInput.value,
        turnTemplate: this.turnPromptInput.value,
      };
      next.defaultTask = this.defaultTaskInput.value;
    }

    this.globalSettings = this.host.writeGlobalSettings(next);
    this.regexFieldsWrap.classList.toggle('yc-hidden', !this.globalSettings.contextFilter.regexEnabled);
    this.autoOptFieldsWrap.classList.toggle('yc-hidden', !this.globalSettings.autoOption.enabled);
    this.autoOptFixedWrap.classList.toggle('yc-hidden', this.globalSettings.autoOption.selectMode !== 'fixed');
    this.toggleApiModeSections(this.globalSettings.plannerApiMode);
  }

  private saveChatFromForm(): void {
    this.chatState = this.host.writeChatState({
      ...this.chatState,
      task: this.taskInput.value,
      stopRegex: this.stopRegexInput.value.trim(),
      useCustomEntries: this.useChatEntriesCheck ? this.useChatEntriesCheck.checked : this.chatState.useCustomEntries,
    });
  }

  private updateRegexPreview(): void {
    if (!this.regexPreviewListEl) return;
    const raw = this.host.getRecentMessages(this.globalSettings.contextFilter.historyWindow);
    const res = filterContextMessages(raw, this.globalSettings.contextFilter);

    if (res.regexError) {
      this.regexStatusHint.className = 'yc-hint yc-hint-error';
      this.regexStatusHint.textContent = `正则语法错误：${res.regexError}`;
      this.regexPreviewListEl.innerHTML = '';
      this.regexPreviewListEl.append(el('div', { class: 'yc-empty' }, '请修正正则表达式后再预览'));
      return;
    }

    this.regexStatusHint.className = 'yc-hint';
    this.regexStatusHint.textContent = `保留 ${res.keptCount} 条 / 跳过 ${res.skippedCount} 条 · ${res.totalChars} 字`;

    const displayList = this.regexPreviewRaw
      ? raw.filter(m => !m.isHidden && m.message.trim())
      : res.messages;

    this.regexPreviewListEl.innerHTML = '';
    if (displayList.length === 0) {
      this.regexPreviewListEl.append(
        el('div', { class: 'yc-empty' }, this.regexPreviewRaw ? '暂无聊天记录' : '当前正则未提取到任何内容'),
      );
      return;
    }

    for (const msg of displayList) {
      const card = el('article', { class: 'yc-msg', 'data-role': msg.role });
      card.append(
        el('div', { class: 'yc-msg-name' }, `${msg.name} (${msg.message.length}字)`),
        el('div', { class: 'yc-msg-text' }, msg.message),
      );
      this.regexPreviewListEl.append(card);
    }
    this.regexPreviewListEl.scrollTop = this.regexPreviewListEl.scrollHeight;
  }

  private updateAutoOptionPreview(): void {
    if (!this.autoOptPreviewList || !this.globalSettings.autoOption.enabled) return;
    const raw = this.host.getRecentMessages(6);
    const lastAssistant = [...raw].reverse().find(m => m.role === 'assistant');

    this.autoOptPreviewList.innerHTML = '';
    if (!lastAssistant) {
      this.autoOptPreviewStatus.className = 'yc-hint';
      this.autoOptPreviewStatus.textContent = '暂无角色回复可供预览';
      this.autoOptPreviewList.append(el('div', { class: 'yc-empty' }, '暂无角色回复'));
      return;
    }

    const res = extractAutoOptions(lastAssistant.message, this.globalSettings.autoOption);
    if (res.error) {
      this.autoOptPreviewStatus.className = 'yc-hint yc-hint-error';
      this.autoOptPreviewStatus.textContent = res.error;
      this.autoOptPreviewList.append(el('div', { class: 'yc-empty' }, '请修正正则表达式'));
      return;
    }

    this.autoOptPreviewStatus.className = 'yc-hint';
    if (!res.matchedBlock) {
      this.autoOptPreviewStatus.textContent = '最新回复未命中定位块（将回退玩家 AI）';
      this.autoOptPreviewList.append(el('div', { class: 'yc-empty' }, '未命中选项块'));
      return;
    }
    if (res.options.length === 0) {
      this.autoOptPreviewStatus.textContent = '已命中选项块，但未提取到任何选项';
      this.autoOptPreviewList.append(el('div', { class: 'yc-empty' }, '未提取到选项，请检查第 2 条正则'));
      return;
    }

    this.autoOptPreviewStatus.textContent = `已解析出 ${res.options.length} 个选项（将跳过玩家 AI）`;
    res.options.forEach((opt, idx) => {
      const card = el('article', { class: 'yc-msg', 'data-role': 'user' });
      card.append(
        el('div', { class: 'yc-msg-name' }, `选项 #${idx + 1}`),
        el('div', { class: 'yc-msg-text' }, opt),
      );
      this.autoOptPreviewList.append(card);
    });
  }

  private async ensureActiveBookLoaded(force = false): Promise<void> {
    if (!this.entryListEl) return;
    const bookName = this.activeBookName;
    if (!bookName) {
      this.renderEntryList();
      return;
    }
    if (!force && this.entryCache.has(bookName)) {
      this.renderEntryList();
      return;
    }
    this.entryListEl.innerHTML = '';
    this.entryListEl.append(el('div', { class: 'yc-empty' }, '正在加载世界书条目…'));
    try {
      const raw = await this.host.loadWorldbook(bookName);
      this.entryCache.set(bookName, summarizeWorldbookEntries(raw ?? []));
    } catch {
      this.entryCache.set(bookName, []);
    }
    this.renderEntryList();
  }

  private getActiveEntriesMap() {
    return this.chatState.useCustomEntries
      ? this.chatState.selectedEntries
      : this.globalSettings.selectedEntries;
  }

  private writeActiveEntriesMap(next: Record<string, string[]>): void {
    if (this.chatState.useCustomEntries) {
      this.chatState = this.host.writeChatState({ ...this.chatState, selectedEntries: next });
    } else {
      this.globalSettings = this.host.writeGlobalSettings({ ...this.globalSettings, selectedEntries: next });
    }
  }

  private getFilteredBookEntries(): WorldbookEntrySummary[] {
    const entries = this.entryCache.get(this.activeBookName) ?? [];
    if (!this.entrySearch) return entries;
    return entries.filter(
      e =>
        e.title.toLowerCase().includes(this.entrySearch) ||
        e.keysPreview.toLowerCase().includes(this.entrySearch),
    );
  }

  private batchToggleFilteredEntries(select: boolean): void {
    if (!this.activeBookName) return;
    const currentMap = { ...this.getActiveEntriesMap() };
    const existing = new Set(currentMap[this.activeBookName] ?? []);
    if (select) {
      for (const item of this.getFilteredBookEntries()) {
        existing.add(item.id);
      }
      currentMap[this.activeBookName] = [...existing];
    } else {
      delete currentMap[this.activeBookName];
    }
    this.writeActiveEntriesMap(currentMap);
    this.renderEntryList();
  }

  private renderEntryList(): void {
    if (!this.entryListEl) return;
    const map = this.getActiveEntriesMap();
    const selectedSet = new Set(map[this.activeBookName] ?? []);
    const entries = this.getFilteredBookEntries();

    this.entryListEl.innerHTML = '';
    if (!this.activeBookName) {
      this.entryListEl.append(el('div', { class: 'yc-empty' }, '未选择世界书'));
    } else if (entries.length === 0) {
      this.entryListEl.append(el('div', { class: 'yc-empty' }, '当前世界书没有匹配条目'));
    } else {
      for (const item of entries) {
        const row = el('label', { class: 'yc-entry-item yc-check' });
        const cb = el('input', { type: 'checkbox' });
        cb.checked = selectedSet.has(item.id);
        cb.addEventListener('change', () => {
          const nextMap = { ...this.getActiveEntriesMap() };
          const nextSet = new Set(nextMap[this.activeBookName] ?? []);
          if (cb.checked) nextSet.add(item.id);
          else nextSet.delete(item.id);
          if (nextSet.size > 0) nextMap[this.activeBookName] = [...nextSet];
          else delete nextMap[this.activeBookName];
          this.writeActiveEntriesMap(nextMap);
          this.renderEntryList();
        });

        const meta = el('div', { class: 'yc-entry-meta' });
        const titleRow = el('div', { class: 'yc-entry-title-row' });
        const badgePrefix = item.disabled ? '[禁] ' : item.constant ? '[常] ' : '';
        titleRow.append(
          el('span', { class: 'yc-entry-title', title: item.title }, `${badgePrefix}${item.title}`),
          el('span', { class: 'yc-entry-size' }, `${item.charCount}字`),
        );
        meta.append(titleRow);
        if (item.keysPreview) {
          meta.append(el('span', { class: 'yc-entry-keys', title: item.keysPreview }, `关键词：${item.keysPreview}`));
        }

        row.append(cb, meta);
        this.entryListEl.append(row);
      }
    }

    const totalSelected = countSelectedEntries(map);
    const scope = this.chatState.useCustomEntries ? '本聊天独立配置' : '全局默认配置';
    const breakdown = Object.entries(map)
      .filter(([, ids]) => ids.length > 0)
      .map(([book, ids]) => `${book}(${ids.length})`)
      .join('、');
    this.entryCountHint.textContent = breakdown
      ? `已勾选 ${totalSelected} 条（${scope}）：${breakdown}`
      : `已勾选 0 条（${scope}）；仅作为测试 AI 可见资料，不改角色卡绑定。`;
  }

  private async handleSelfUpdate(btn: HTMLButtonElement): Promise<void> {
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = '更新中…';
    try {
      const res = await this.host.updateSelfExtension();
      if (res.isUpToDate) {
        notifyToast('YamadaCoop 已是最新版本', 'success');
      } else {
        const hash = res.shortCommitHash ? ` (${res.shortCommitHash})` : '';
        notifyToast(`已更新到最新版${hash}，请刷新页面生效`, 'success');
        if (window.confirm(`YamadaCoop 已更新到最新版${hash}，是否立即刷新页面生效？`)) {
          window.location.reload();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyToast(`更新失败：${msg}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  private async handleTestApi(): Promise<void> {
    this.saveGlobalFromForm();
    this.testApiBtn.disabled = true;
    this.testApiResult.className = 'yc-hint';
    this.testApiResult.textContent = '测试中…';
    this.testApiResult.title = '';
    try {
      const reply = await this.host.testPlannerConnection(this.globalSettings);
      this.testApiResult.textContent = `成功：${reply}`;
      this.testApiResult.title = reply;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.testApiResult.className = 'yc-hint yc-hint-error';
      this.testApiResult.textContent = `失败：${msg}`;
      this.testApiResult.title = msg;
    } finally {
      this.testApiBtn.disabled = false;
    }
  }

  private refreshChatView(): void {
    const charCtx = this.host.getCharacterContext();
    this.subtitleEl.textContent = charCtx
      ? `${charCtx.characterName} · 玩家：${charCtx.userName}`
      : '未打开角色或群聊';

    const raw = this.host.getRecentMessages(this.globalSettings.contextFilter.historyWindow);
    const list = this.globalSettings.contextFilter.regexEnabled
      ? filterContextMessages(raw, this.globalSettings.contextFilter).messages
      : raw.filter(m => !m.isHidden && m.message.trim());
    this.renderMessages(list);
  }

  private renderMessages(messages: ChatMessageView[]): void {
    this.historyEl.innerHTML = '';
    if (messages.length === 0) {
      this.historyEl.append(el('div', { class: 'yc-empty' }, '暂无聊天记录'));
      return;
    }

    for (const msg of messages) {
      const card = el('article', { class: 'yc-msg', 'data-role': msg.role });
      card.append(
        el('div', { class: 'yc-msg-name' }, msg.name),
        el('div', { class: 'yc-msg-text' }, msg.message),
      );
      this.historyEl.append(card);
    }
    this.historyEl.scrollTop = this.historyEl.scrollHeight;
  }

  private updateRunButtonLabel(): void {
    if (this.runner.getSnapshot().busy) {
      this.runBtn.textContent = '运行中…';
      return;
    }
    this.runBtn.textContent = this.manualInput.value.trim() ? '发送一轮' : '开始任务';
  }

  private applyRunnerSnapshot(snap: RunnerSnapshot): void {
    if (this.launcher) {
      this.launcher.setAttribute('data-busy', String(snap.busy));
    }

    this.runBtn.disabled = snap.busy;
    this.roundsInput.disabled = snap.busy;
    this.stopBtn.classList.toggle('yc-hidden', !snap.busy);
    this.stopBtn.disabled = snap.phase === 'stopping';
    this.updateRunButtonLabel();

    if (snap.busy) {
      this.badgeEl.setAttribute('data-state', 'busy');
      this.badgeEl.textContent = snap.totalRounds > 0
        ? `第 ${Math.max(1, snap.currentRound)}/${snap.totalRounds} 轮`
        : '运行中';
    } else if (snap.phase === 'error') {
      this.badgeEl.setAttribute('data-state', 'error');
      this.badgeEl.textContent = '出错';
    } else {
      this.badgeEl.setAttribute('data-state', 'idle');
      this.badgeEl.textContent = snap.matchedStopRegex ? '命中停止' : '就绪';
    }

    this.statusBar.setAttribute('data-error', String(snap.phase === 'error'));
    this.statusBar.textContent = snap.statusText || '就绪';
    this.statusBar.title = snap.statusText || '';

    this.updateTimerDisplay(snap);
    if (snap.busy && !this.timerInterval) {
      this.timerInterval = setInterval(() => this.updateTimerDisplay(this.runner.getSnapshot()), 1000);
    } else if (!snap.busy && this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }

    if (snap.phase === 'waiting_reply' || snap.phase === 'idle') {
      this.refreshChatView();
    }
  }

  private formatElapsed(ms: number): string {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  private updateTimerDisplay(snap: RunnerSnapshot): void {
    if (!this.timerEl) return;
    if (!snap.startedAt) {
      this.timerEl.classList.add('yc-hidden');
      return;
    }
    const end = snap.busy ? Date.now() : (snap.finishedAt ?? Date.now());
    const elapsedStr = this.formatElapsed(end - snap.startedAt);
    const avgStr = snap.avgRoundMs ? ` · 均${(snap.avgRoundMs / 1000).toFixed(1)}s` : '';
    this.timerEl.textContent = `${elapsedStr}${avgStr}`;
    this.timerEl.classList.remove('yc-hidden');
  }

  private renderLogs(): void {
    if (!this.logListEl) return;
    const logs = this.cachedLogs;
    if (this.runnerTabLogsBtn) {
      this.runnerTabLogsBtn.textContent = logs.length > 0 ? `日志 (${logs.length})` : '日志';
    }
    const snap = this.runner.getSnapshot();
    const avgHint = snap.avgRoundMs ? ` · 均 ${(snap.avgRoundMs / 1000).toFixed(1)}s/轮` : '';
    this.logSummaryEl.textContent = `共 ${logs.length} 条记录${avgHint}`;

    this.logListEl.innerHTML = '';
    if (logs.length === 0) {
      this.logListEl.append(el('div', { class: 'yc-empty' }, '暂无运行日志，开始任务后将自动记录每轮耗时与事件'));
      return;
    }
    for (const item of logs) {
      const row = el('div', { class: 'yc-log-item', 'data-level': item.level });
      const ts = new Date(item.timestamp).toTimeString().slice(0, 8);
      const dur = item.durationMs !== undefined ? `${(item.durationMs / 1000).toFixed(1)}s` : '';
      const meta = el('div', { class: 'yc-log-meta' });
      meta.append(
        el('span', undefined, `${ts}${item.round > 0 ? ` · 第 ${item.round} 轮` : ''}`),
        el('span', undefined, dur),
      );
      row.append(meta, el('div', undefined, item.message));
      this.logListEl.append(row);
    }
    this.logListEl.scrollTop = this.logListEl.scrollHeight;
  }

  async handleDryRun(): Promise<void> {
    this.saveChatFromForm();
    const rounds = Math.max(1, Math.min(500, Math.round(Number(this.roundsInput.value) || 1)));
    const result = await this.runner.buildDryRun({
      rounds,
      globalSettings: this.globalSettings,
      chatState: this.chatState,
    });

    this.dryRunStatsEl.innerHTML = '';
    const badges = [
      `共 ${result.messages.length} 条消息`,
      `${result.totalChars} 字`,
      `≈ ${result.estimatedTokens} tokens`,
      `历史保留 ${result.keptMessages} / 跳过 ${result.skippedMessages}`,
      `世界书 ${result.selectedEntriesCount} 条`,
      `变量 ${result.variablesFoundCount} 项`,
    ];
    for (const b of badges) {
      this.dryRunStatsEl.append(el('span', { class: 'yc-badge' }, b));
    }
    if (result.regexError) {
      this.dryRunStatsEl.append(
        el('span', { class: 'yc-badge', 'data-state': 'error' }, `正则错误：${result.regexError}`),
      );
    }

    this.dryRunListEl.innerHTML = '';
    const dumpParts: string[] = [];
    result.messages.forEach((m, idx) => {
      const card = el('div', { class: 'yc-dryrun-msg', 'data-role': m.role });
      const head = el('div', { class: 'yc-dryrun-msg-head' });
      head.append(
        el('span', undefined, `#${idx + 1} ${m.role.toUpperCase()}`),
        el('span', undefined, `${m.content.length} 字`),
      );
      card.append(head, el('pre', undefined, m.content));
      this.dryRunListEl.append(card);
      dumpParts.push(`=== #${idx + 1} [${m.role.toUpperCase()}] ===\n${m.content}`);
    });

    this.lastDryRunText = dumpParts.join('\n\n');
    this.dryRunOverlay.classList.remove('yc-hidden');
  }

  private async handleRun(): Promise<void> {
    if (this.runner.getSnapshot().busy) return;

    this.saveChatFromForm();
    const manualText = this.manualInput.value.trim();
    const rounds = Math.max(1, Math.min(500, Math.round(Number(this.roundsInput.value) || 1)));

    if (manualText) {
      this.manualInput.value = '';
      this.updateRunButtonLabel();
    }

    try {
      await this.runner.run({
        manualAction: manualText,
        rounds,
        globalSettings: this.globalSettings,
        chatState: this.chatState,
        getLatestConfig: () => ({
          globalSettings: this.globalSettings,
          chatState: this.chatState,
        }),
      });
      this.refreshChatView();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyToast(msg, 'error');
    }
  }

  // ==================== Saved Test Profiles ====================
  private renderSavedProfilesSelect(): void {
    if (!this.savedProfileSelect) return;
    this.savedProfileSelect.innerHTML = '';
    this.savedProfileSelect.append(el('option', { value: '' }, '已保存方案（选择即可切换）…'));
    for (const p of this.globalSettings.savedProfiles) {
      this.savedProfileSelect.append(el('option', { value: p.id }, `${p.name} (${p.rounds}轮)`));
    }
    const valid = this.globalSettings.savedProfiles.some(p => p.id === this.globalSettings.activeProfileId);
    this.savedProfileSelect.value = valid ? this.globalSettings.activeProfileId : '';
  }

  private handleSaveProfile(): void {
    this.saveChatFromForm();
    this.saveGlobalFromForm();

    const current = this.globalSettings.savedProfiles.find(
      p => p.id === this.globalSettings.activeProfileId,
    );
    const defaultName = current?.name || `测试方案 ${this.globalSettings.savedProfiles.length + 1}`;
    const inputName = window.prompt('输入方案名称（同名将覆盖已有方案）：', defaultName);
    if (!inputName || !inputName.trim()) return;
    const name = inputName.trim();

    const eff = resolveEffectiveRunConfig(this.globalSettings, this.chatState);
    const existing = this.globalSettings.savedProfiles.find(p => p.name === name);
    const id = existing?.id || `prof_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    const snapshot: SavedTestProfile = {
      id,
      name,
      task: eff.task,
      rounds: Math.max(1, Math.min(500, Math.round(Number(this.roundsInput.value) || eff.rounds))),
      stopRegex: eff.stopRegex,
      enableAiStop: this.globalSettings.enableAiStop,
      contextFilter: { ...this.globalSettings.contextFilter },
      autoOption: { ...this.globalSettings.autoOption },
      selectedEntries: JSON.parse(JSON.stringify(eff.selectedEntries)),
      variablePaths: this.globalSettings.variablePaths,
      variableStopExpr: this.globalSettings.variableStopExpr,
      stallLimitRounds: this.globalSettings.stallLimitRounds,
      promptTemplates: { ...this.globalSettings.promptTemplates },
      plannerApiMode: this.globalSettings.plannerApiMode,
      connectionProfileId: this.globalSettings.connectionProfileId,
      plannerPresetMode: this.globalSettings.plannerPresetMode,
      plannerPresetName: this.globalSettings.plannerPresetName,
      plannerSampling: { ...this.globalSettings.plannerSampling },
      replyPreset: this.globalSettings.replyPreset,
    };

    const nextProfiles = existing
      ? this.globalSettings.savedProfiles.map(p => (p.id === id ? snapshot : p))
      : [...this.globalSettings.savedProfiles, snapshot];

    this.globalSettings = this.host.writeGlobalSettings({
      ...this.globalSettings,
      savedProfiles: nextProfiles,
      activeProfileId: id,
    });
    this.renderSavedProfilesSelect();
    notifyToast(`已保存方案「${name}」`, 'success');
  }

  private applySavedProfile(id: string): void {
    const profile = this.globalSettings.savedProfiles.find(p => p.id === id);
    if (!profile) return;

    this.globalSettings = this.host.writeGlobalSettings({
      ...this.globalSettings,
      activeProfileId: profile.id,
      enableAiStop: profile.enableAiStop,
      contextFilter: { ...profile.contextFilter },
      autoOption: { ...profile.autoOption },
      selectedEntries: JSON.parse(JSON.stringify(profile.selectedEntries)),
      variablePaths: profile.variablePaths,
      variableStopExpr: profile.variableStopExpr,
      stallLimitRounds: profile.stallLimitRounds,
      promptTemplates: { ...profile.promptTemplates },
      plannerApiMode: profile.plannerApiMode,
      connectionProfileId: profile.connectionProfileId,
      plannerPresetMode: profile.plannerPresetMode,
      plannerPresetName: profile.plannerPresetName,
      plannerSampling: { ...profile.plannerSampling },
      replyPreset: profile.replyPreset,
    });

    this.chatState = this.host.writeChatState({
      ...this.chatState,
      task: profile.task,
      rounds: profile.rounds,
      stopRegex: profile.stopRegex,
      useCustomEntries: true,
      selectedEntries: JSON.parse(JSON.stringify(profile.selectedEntries)),
    });

    this.syncSettingsToForm();
    this.refreshChatView();
    this.updateRegexPreview();
    notifyToast(`已切换方案「${profile.name}」`, 'info');
  }

  private handleDeleteProfile(): void {
    const id = this.savedProfileSelect.value;
    if (!id) return;
    const target = this.globalSettings.savedProfiles.find(p => p.id === id);
    if (!target) return;
    if (!window.confirm(`确定删除方案「${target.name}」吗？`)) return;

    this.globalSettings = this.host.writeGlobalSettings({
      ...this.globalSettings,
      savedProfiles: this.globalSettings.savedProfiles.filter(p => p.id !== id),
      activeProfileId: '',
    });
    this.renderSavedProfilesSelect();
    notifyToast(`已删除方案「${target.name}」`, 'info');
  }

  private handleExportProfiles(): void {
    const json = JSON.stringify(
      { format: 'yamada-coop-profiles', version: 1, profiles: this.globalSettings.savedProfiles },
      null,
      2,
    );
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'yamada-coop-profiles.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  private handleImportProfiles(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const incoming = normalizeSavedProfiles(Array.isArray(parsed) ? parsed : parsed?.profiles);
        if (incoming.length === 0) {
          notifyToast('文件中没有有效的测试方案', 'error');
          return;
        }
        const byName = new Map(this.globalSettings.savedProfiles.map(p => [p.name, p]));
        for (const item of incoming) {
          byName.set(item.name, item);
        }
        this.globalSettings = this.host.writeGlobalSettings({
          ...this.globalSettings,
          savedProfiles: [...byName.values()],
        });
        this.renderSavedProfilesSelect();
        notifyToast(`已导入 ${incoming.length} 个测试方案`, 'success');
      } catch (err) {
        notifyToast(`导入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    });
    input.click();
  }
}
