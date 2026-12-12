import { CoopRunner } from '../core/runner';
import { resolveEffectiveConfig } from '../core/settings';
import type {
  ChatCoopState,
  ChatMessageView,
  GlobalSettings,
  PlannerApiMode,
  RunnerSnapshot,
} from '../core/types';
import { notifyToast, SillyTavernHostAdapter } from '../host/sillytavern';

const ROOT_ID = 'yc-root';
const ST_SETTINGS_ID = 'yc-st-extension-settings';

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
  private activeTab: 'play' | 'settings' = 'play';
  private bookSearch = '';
  private worldbookNames: string[] = [];
  private presetNames: string[] = [];
  private globalSettings: GlobalSettings;
  private chatState: ChatCoopState;
  private unsubscribers: Array<() => void> = [];

  // Key DOM refs
  private subtitleEl!: HTMLElement;
  private badgeEl!: HTMLElement;
  private tabPlayBtn!: HTMLButtonElement;
  private tabSettingsBtn!: HTMLButtonElement;
  private panePlay!: HTMLElement;
  private paneSettings!: HTMLElement;
  private historyEl!: HTMLElement;
  private manualInput!: HTMLTextAreaElement;
  private roundsInput!: HTMLInputElement;
  private runBtn!: HTMLButtonElement;
  private stopBtn!: HTMLButtonElement;
  private statusBar!: HTMLElement;

  // Settings refs
  private apiModeSelect!: HTMLSelectElement;
  private profileWrap!: HTMLElement;
  private profileSelect!: HTMLSelectElement;
  private customApiWrap!: HTMLElement;
  private apiUrlInput!: HTMLInputElement;
  private apiKeyInput!: HTMLInputElement;
  private apiModelInput!: HTMLInputElement;
  private presetSelect!: HTMLSelectElement;
  private chatDirectionInput!: HTMLTextAreaElement;
  private defaultDirectionInput!: HTMLTextAreaElement;
  private playerStyleInput!: HTMLTextAreaElement;
  private useChatBooksCheck!: HTMLInputElement;
  private bookSearchInput!: HTMLInputElement;
  private bookListEl!: HTMLElement;
  private bookCountHint!: HTMLElement;
  private historyWindowInput!: HTMLInputElement;
  private loreBudgetInput!: HTMLInputElement;
  private showBallCheck!: HTMLInputElement;

  constructor(
    private readonly host: SillyTavernHostAdapter,
    private readonly runner: CoopRunner,
  ) {
    this.globalSettings = this.host.readGlobalSettings();
    this.chatState = this.host.readChatState();
  }

  mount(): void {
    this.unmount();

    const root = el('div', { id: ROOT_ID });
    const launcher = el('button', {
      id: 'yc-launcher',
      type: 'button',
      'aria-label': '打开 YamadaCoop 陪玩面板',
      'data-busy': 'false',
    });
    launcher.append(el('span', { class: 'yc-dot' }), el('span', undefined, 'YamadaCoop'));

    const panel = el('section', {
      id: 'yc-panel',
      class: 'yc-hidden',
      role: 'dialog',
      'aria-label': 'YamadaCoop 陪玩面板',
    });

    panel.append(this.buildHeader(), this.buildTabs(), this.buildBody());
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

    this.unsubscribers.push(this.runner.subscribe(snap => this.applyRunnerSnapshot(snap)));

    // Sync on SillyTavern chat / message events
    this.unsubscribers.push(
      this.host.onHostEvent('CHAT_CHANGED', () => {
        if (this.runner.getSnapshot().busy) {
          this.runner.stop();
        }
        this.chatState = this.host.readChatState();
        this.syncSettingsToForm();
        this.refreshChatView();
      }),
    );
    this.unsubscribers.push(
      this.host.onHostEvent('MESSAGE_RECEIVED', () => {
        if (this.isOpen) this.refreshChatView();
      }),
    );
    this.unsubscribers.push(
      this.host.onHostEvent('MESSAGE_SENT', () => {
        if (this.isOpen) this.refreshChatView();
      }),
    );

    this.mountSTExtensionsEntry();
    this.applyLauncherVisibility();
    this.syncSettingsToForm();
    this.refreshHostCatalogs();
    this.refreshChatView();
  }

  unmount(): void {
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

  open(tab?: 'play' | 'settings'): void {
    if (tab) this.switchTab(tab);
    this.isOpen = true;
    this.panel?.classList.remove('yc-hidden');
    this.chatState = this.host.readChatState();
    this.globalSettings = this.host.readGlobalSettings();
    this.refreshHostCatalogs();
    this.syncSettingsToForm();
    this.refreshChatView();
  }

  close(): void {
    this.isOpen = false;
    this.panel?.classList.add('yc-hidden');
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  private switchTab(tab: 'play' | 'settings'): void {
    this.activeTab = tab;
    this.tabPlayBtn.classList.toggle('yc-active', tab === 'play');
    this.tabSettingsBtn.classList.toggle('yc-active', tab === 'settings');
    this.panePlay.classList.toggle('yc-hidden', tab !== 'play');
    this.paneSettings.classList.toggle('yc-hidden', tab !== 'settings');
    if (tab === 'settings') {
      this.refreshHostCatalogs();
      this.syncSettingsToForm();
    } else {
      this.refreshChatView();
    }
  }

  private buildHeader(): HTMLElement {
    const header = el('header', { class: 'yc-header' });
    const brand = el('div', { class: 'yc-brand' });
    const titleRow = el('div', { class: 'yc-title-row' });
    const title = el('span', { class: 'yc-title' }, 'YamadaCoop');
    this.badgeEl = el('span', { class: 'yc-badge', 'data-state': 'idle' }, '就绪');
    titleRow.append(title, this.badgeEl);

    this.subtitleEl = el('div', { class: 'yc-subtitle' }, '未选择角色');
    brand.append(titleRow, this.subtitleEl);

    const closeBtn = el('button', {
      class: 'yc-icon-btn',
      type: 'button',
      title: '关闭面板 (Esc)',
      'aria-label': '关闭面板',
    }, '×');
    closeBtn.addEventListener('click', () => this.close());

    header.append(brand, closeBtn);
    return header;
  }

  private buildTabs(): HTMLElement {
    const nav = el('nav', { class: 'yc-tabs' });
    this.tabPlayBtn = el('button', { class: 'yc-tab yc-active', type: 'button' }, '陪玩');
    this.tabSettingsBtn = el('button', { class: 'yc-tab', type: 'button' }, '设置');

    this.tabPlayBtn.addEventListener('click', () => this.switchTab('play'));
    this.tabSettingsBtn.addEventListener('click', () => this.switchTab('settings'));

    nav.append(this.tabPlayBtn, this.tabSettingsBtn);
    return nav;
  }

  private buildBody(): HTMLElement {
    const body = el('div', { class: 'yc-body' });
    this.panePlay = this.buildPlayPane();
    this.paneSettings = this.buildSettingsPane();
    body.append(this.panePlay, this.paneSettings);
    return body;
  }

  private buildPlayPane(): HTMLElement {
    const pane = el('div', { class: 'yc-pane yc-pane-play' });

    // Recent chat preview box
    const ctxBox = el('div', { class: 'yc-context-box' });
    const boxHead = el('div', { class: 'yc-box-head' });
    boxHead.append(el('span', undefined, '最近正文'));
    const refreshBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '刷新');
    refreshBtn.addEventListener('click', () => this.refreshChatView());
    boxHead.append(refreshBtn);

    this.historyEl = el('div', { class: 'yc-history' });
    ctxBox.append(boxHead, this.historyEl);

    // Controls footer
    const controls = el('div', { class: 'yc-play-controls' });

    this.manualInput = el('textarea', {
      class: 'yc-textarea',
      placeholder: '手动输入一轮玩家行动（留空则由 AI 自动规划；Ctrl+Enter 快捷发送）',
    });
    this.manualInput.addEventListener('input', () => this.updateRunButtonLabel());
    this.manualInput.addEventListener('keydown', ev => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        void this.handleRun();
      }
    });

    const actionRow = el('div', { class: 'yc-action-row' });
    const roundsWrap = el('label', { class: 'yc-rounds-wrap' });
    this.roundsInput = el('input', {
      class: 'yc-input yc-rounds-input',
      type: 'number',
      min: '1',
      max: '50',
      value: String(this.globalSettings.defaultRounds),
    });
    this.roundsInput.addEventListener('change', () => {
      const val = Math.max(1, Math.min(50, Math.round(Number(this.roundsInput.value) || 1)));
      this.roundsInput.value = String(val);
      this.globalSettings = this.host.writeGlobalSettings({
        ...this.globalSettings,
        defaultRounds: val,
      });
    });
    roundsWrap.append('自动游玩', this.roundsInput, '楼');

    const btnGroup = el('div', { class: 'yc-btn-group' });
    this.stopBtn = el('button', { class: 'yc-btn yc-btn-danger yc-hidden', type: 'button' }, '停止');
    this.stopBtn.addEventListener('click', () => this.runner.stop());

    this.runBtn = el('button', { class: 'yc-btn yc-btn-primary', type: 'button' }, '开始自动');
    this.runBtn.addEventListener('click', () => void this.handleRun());

    btnGroup.append(this.stopBtn, this.runBtn);
    actionRow.append(roundsWrap, btnGroup);

    this.statusBar = el('div', { class: 'yc-status-bar', 'data-error': 'false' }, '就绪 · 留空输入框即可让 AI 自动推进。');

    controls.append(this.manualInput, actionRow, this.statusBar);
    pane.append(ctxBox, controls);
    return pane;
  }

  private buildSettingsPane(): HTMLElement {
    const pane = el('div', { class: 'yc-pane yc-hidden' });

    // Section 1: Planner API & Reply Preset
    const secApi = el('section', { class: 'yc-section' });
    const apiHead = el('div', { class: 'yc-section-head' });
    apiHead.append(el('h3', { class: 'yc-section-title' }, '模型与预设'));
    const refreshApiBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '刷新列表');
    refreshApiBtn.addEventListener('click', () => {
      this.refreshHostCatalogs();
      this.syncSettingsToForm();
    });
    apiHead.append(refreshApiBtn);
    secApi.append(apiHead);

    const modeField = el('label', { class: 'yc-field' });
    modeField.append(el('span', { class: 'yc-label' }, '玩家规划 API 来源'));
    this.apiModeSelect = el('select', { class: 'yc-select' });
    this.apiModeSelect.append(
      el('option', { value: 'tavern' }, '复用酒馆当前连接（推荐）'),
      el('option', { value: 'profile' }, '酒馆 Connection Profile（免重复填 Key）'),
      el('option', { value: 'custom' }, '自定义 OpenAI 兼容 API'),
    );
    this.apiModeSelect.addEventListener('change', () => this.saveGlobalFromForm());
    modeField.append(this.apiModeSelect);
    secApi.append(modeField);

    // Connection Profile selector
    this.profileWrap = el('label', { class: 'yc-field yc-hidden' });
    this.profileWrap.append(el('span', { class: 'yc-label' }, '选择 Connection Profile'));
    this.profileSelect = el('select', { class: 'yc-select' });
    this.profileSelect.addEventListener('change', () => this.saveGlobalFromForm());
    this.profileWrap.append(this.profileSelect);
    secApi.append(this.profileWrap);

    // Custom API fields
    this.customApiWrap = el('div', { class: 'yc-field yc-hidden' });
    this.apiUrlInput = el('input', {
      class: 'yc-input',
      type: 'url',
      placeholder: 'https://api.openai.com/v1',
    });
    this.apiKeyInput = el('input', {
      class: 'yc-input',
      type: 'password',
      placeholder: 'sk-...（仅保存在本地酒馆扩展设置）',
      autocomplete: 'off',
    });
    this.apiModelInput = el('input', {
      class: 'yc-input',
      type: 'text',
      placeholder: '例如：gpt-4o-mini / deepseek-chat',
    });
    for (const input of [this.apiUrlInput, this.apiKeyInput, this.apiModelInput]) {
      input.addEventListener('change', () => this.saveGlobalFromForm());
    }
    const urlField = el('label', { class: 'yc-field' });
    urlField.append(el('span', { class: 'yc-label' }, 'API 地址（OpenAI 兼容）'), this.apiUrlInput);
    const keyField = el('label', { class: 'yc-field' });
    keyField.append(el('span', { class: 'yc-label' }, 'API Key'), this.apiKeyInput);
    const modelField = el('label', { class: 'yc-field' });
    modelField.append(el('span', { class: 'yc-label' }, '模型名称'), this.apiModelInput);
    this.customApiWrap.append(urlField, keyField, modelField);
    secApi.append(this.customApiWrap);

    // Reply preset
    const presetField = el('label', { class: 'yc-field' });
    presetField.append(el('span', { class: 'yc-label' }, '角色回复预设（仅回复阶段临时切换）'));
    this.presetSelect = el('select', { class: 'yc-select' });
    this.presetSelect.addEventListener('change', () => this.saveGlobalFromForm());
    presetField.append(this.presetSelect);
    secApi.append(presetField);

    // Section 2: Direction & Player Style
    const secDir = el('section', { class: 'yc-section' });
    secDir.append(el('h3', { class: 'yc-section-title' }, '游玩方向与玩家风格'));

    const chatDirField = el('label', { class: 'yc-field' });
    chatDirField.append(el('span', { class: 'yc-label' }, '本聊天游玩方向（按聊天保存，优先于全局）'));
    this.chatDirectionInput = el('textarea', {
      class: 'yc-textarea',
      placeholder: '例如：先去酒馆打听航路，慢节奏探索，主动制造小支线',
    });
    this.chatDirectionInput.addEventListener('change', () => this.saveChatFromForm());
    chatDirField.append(this.chatDirectionInput);

    const defDirField = el('label', { class: 'yc-field' });
    defDirField.append(el('span', { class: 'yc-label' }, '全局默认游玩方向（本聊天留空时生效）'));
    this.defaultDirectionInput = el('textarea', {
      class: 'yc-textarea',
      placeholder: '例如：重视角色互动、保持自然推进',
    });
    this.defaultDirectionInput.addEventListener('change', () => this.saveGlobalFromForm());
    defDirField.append(this.defaultDirectionInput);

    const styleField = el('label', { class: 'yc-field' });
    styleField.append(el('span', { class: 'yc-label' }, '玩家人设 / 行文风格（可选）'));
    this.playerStyleInput = el('textarea', {
      class: 'yc-textarea',
      placeholder: '例如：第一人称简洁描写，冷静谨慎，善用观察和提问',
    });
    this.playerStyleInput.addEventListener('change', () => this.saveGlobalFromForm());
    styleField.append(this.playerStyleInput);

    secDir.append(chatDirField, defDirField, styleField);

    // Section 3: Independent Worldbooks
    const secBooks = el('section', { class: 'yc-section' });
    const bookHead = el('div', { class: 'yc-section-head' });
    bookHead.append(el('h3', { class: 'yc-section-title' }, '独立世界书（不改角色卡绑定）'));
    const refreshBooksBtn = el('button', { class: 'yc-btn yc-btn-sm', type: 'button' }, '刷新');
    refreshBooksBtn.addEventListener('click', () => {
      this.refreshHostCatalogs();
      this.renderBookList();
    });
    bookHead.append(refreshBooksBtn);
    secBooks.append(bookHead);

    const chatBooksLabel = el('label', { class: 'yc-check' });
    this.useChatBooksCheck = el('input', { type: 'checkbox' });
    this.useChatBooksCheck.addEventListener('change', () => {
      this.saveChatFromForm();
      this.renderBookList();
    });
    chatBooksLabel.append(this.useChatBooksCheck, '仅对当前聊天单独指定世界书');
    secBooks.append(chatBooksLabel);

    this.bookSearchInput = el('input', {
      class: 'yc-input',
      type: 'search',
      placeholder: '搜索世界书…',
    });
    this.bookSearchInput.addEventListener('input', () => {
      this.bookSearch = this.bookSearchInput.value.trim().toLowerCase();
      this.renderBookList();
    });
    secBooks.append(this.bookSearchInput);

    this.bookListEl = el('div', { class: 'yc-book-list' });
    this.bookCountHint = el('p', { class: 'yc-hint' }, '已选 0 本');
    secBooks.append(this.bookListEl, this.bookCountHint);

    // Section 4: Advanced
    const secAdv = el('section', { class: 'yc-section' });
    secAdv.append(el('h3', { class: 'yc-section-title' }, '上下文与界面'));

    const grid = el('div', { class: 'yc-grid-2' });
    const winField = el('label', { class: 'yc-field' });
    winField.append(el('span', { class: 'yc-label' }, '参考最近楼数'));
    this.historyWindowInput = el('input', { class: 'yc-input', type: 'number', min: '4', max: '60' });
    this.historyWindowInput.addEventListener('change', () => this.saveGlobalFromForm());
    winField.append(this.historyWindowInput);

    const budgetField = el('label', { class: 'yc-field' });
    budgetField.append(el('span', { class: 'yc-label' }, '世界书字数上限'));
    this.loreBudgetInput = el('input', { class: 'yc-input', type: 'number', min: '500', max: '24000', step: '500' });
    this.loreBudgetInput.addEventListener('change', () => this.saveGlobalFromForm());
    budgetField.append(this.loreBudgetInput);

    grid.append(winField, budgetField);
    secAdv.append(grid);

    const showBallLabel = el('label', { class: 'yc-check' });
    this.showBallCheck = el('input', { type: 'checkbox' });
    this.showBallCheck.addEventListener('change', () => {
      this.saveGlobalFromForm();
      this.applyLauncherVisibility();
    });
    showBallLabel.append(this.showBallCheck, '显示右下角悬浮按钮（也可在扩展菜单打开）');
    secAdv.append(showBallLabel);

    pane.append(secApi, secDir, secBooks, secAdv);
    return pane;
  }

  private mountSTExtensionsEntry(): void {
    const container = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!container) return;

    document.getElementById(ST_SETTINGS_ID)?.remove();
    const wrapper = el('div', { id: ST_SETTINGS_ID, class: 'inline-drawer' });
    const header = el('div', { class: 'inline-drawer-toggle inline-drawer-header' });
    header.append(
      el('b', undefined, 'YamadaCoop · AI 陪玩'),
      el('div', { class: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' }),
    );
    const content = el('div', { class: 'inline-drawer-content yc-st-settings' });
    const row = el('div', { class: 'yc-st-settings-row' });
    const openBtn = el('button', { class: 'menu_button', type: 'button' }, '打开陪玩面板');
    openBtn.addEventListener('click', () => this.open('play'));
    const settingsBtn = el('button', { class: 'menu_button', type: 'button' }, '陪玩设置');
    settingsBtn.addEventListener('click', () => this.open('settings'));
    row.append(openBtn, settingsBtn);
    content.append(row);
    wrapper.append(header, content);
    container.append(wrapper);
  }

  private applyLauncherVisibility(): void {
    if (!this.launcher) return;
    this.launcher.classList.toggle('yc-hidden', !this.globalSettings.showFloatingBall);
    this.launcher.style.bottom = `${this.globalSettings.ballBottom}px`;
    this.launcher.style.right = `${this.globalSettings.ballRight}px`;
  }

  private refreshHostCatalogs(): void {
    this.worldbookNames = this.host.getWorldbookNames();
    this.presetNames = this.host.getPresetNames();
    const profiles = this.host.getConnectionProfiles();

    // Rebuild profile select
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

    // Rebuild preset select (deduplicated)
    this.presetSelect.innerHTML = '';
    this.presetSelect.append(el('option', { value: 'in_use' }, '复用当前预设'));
    for (const name of this.presetNames) {
      this.presetSelect.append(el('option', { value: name }, name));
    }
  }

  private syncSettingsToForm(): void {
    const g = this.globalSettings;
    const c = this.chatState;

    this.roundsInput.value = String(g.defaultRounds);
    this.apiModeSelect.value = g.plannerApiMode;
    this.profileSelect.value = g.connectionProfileId;
    this.apiUrlInput.value = g.customApi.apiUrl;
    this.apiKeyInput.value = g.customApi.apiKey;
    this.apiModelInput.value = g.customApi.model;
    this.presetSelect.value = this.presetNames.includes(g.replyPreset) ? g.replyPreset : 'in_use';

    this.chatDirectionInput.value = c.direction;
    this.defaultDirectionInput.value = g.defaultDirection;
    this.playerStyleInput.value = g.playerStyle;
    this.useChatBooksCheck.checked = c.useCustomWorldbooks;
    this.historyWindowInput.value = String(g.historyWindow);
    this.loreBudgetInput.value = String(g.loreBudgetChars);
    this.showBallCheck.checked = g.showFloatingBall;

    this.toggleApiModeSections(g.plannerApiMode);
    this.renderBookList();
  }

  private toggleApiModeSections(mode: PlannerApiMode): void {
    this.profileWrap.classList.toggle('yc-hidden', mode !== 'profile');
    this.customApiWrap.classList.toggle('yc-hidden', mode !== 'custom');
  }

  private saveGlobalFromForm(): void {
    const mode = this.apiModeSelect.value as PlannerApiMode;
    this.globalSettings = this.host.writeGlobalSettings({
      ...this.globalSettings,
      plannerApiMode: mode,
      connectionProfileId: this.profileSelect.value,
      customApi: {
        apiUrl: this.apiUrlInput.value.trim(),
        apiKey: this.apiKeyInput.value,
        model: this.apiModelInput.value.trim(),
      },
      replyPreset: this.presetSelect.value || 'in_use',
      defaultDirection: this.defaultDirectionInput.value,
      playerStyle: this.playerStyleInput.value,
      historyWindow: Number(this.historyWindowInput.value) || this.globalSettings.historyWindow,
      loreBudgetChars: Number(this.loreBudgetInput.value) || this.globalSettings.loreBudgetChars,
      showFloatingBall: this.showBallCheck.checked,
    });
    this.toggleApiModeSections(this.globalSettings.plannerApiMode);
  }

  private saveChatFromForm(): void {
    this.chatState = this.host.writeChatState({
      ...this.chatState,
      direction: this.chatDirectionInput.value,
      useCustomWorldbooks: this.useChatBooksCheck.checked,
    });
  }

  private renderBookList(): void {
    const useChat = this.chatState.useCustomWorldbooks;
    const selected = new Set(useChat ? this.chatState.worldbooks : this.globalSettings.worldbooks);
    const filtered = this.worldbookNames.filter(name =>
      !this.bookSearch || name.toLowerCase().includes(this.bookSearch),
    );

    this.bookListEl.innerHTML = '';
    if (filtered.length === 0) {
      this.bookListEl.append(
        el('div', { class: 'yc-empty' }, this.worldbookNames.length ? '没有匹配的世界书' : '当前酒馆没有世界书'),
      );
    } else {
      for (const name of filtered) {
        const label = el('label', { class: 'yc-book-item yc-check' });
        const cb = el('input', { type: 'checkbox' });
        cb.checked = selected.has(name);
        cb.addEventListener('change', () => {
          const next = new Set(selected);
          if (cb.checked) next.add(name);
          else next.delete(name);
          const list = [...next];
          if (useChat) {
            this.chatState = this.host.writeChatState({ ...this.chatState, worldbooks: list });
          } else {
            this.globalSettings = this.host.writeGlobalSettings({ ...this.globalSettings, worldbooks: list });
          }
          this.renderBookList();
        });
        label.append(cb, el('span', { title: name }, name));
        this.bookListEl.append(label);
      }
    }

    const effective = resolveEffectiveConfig(this.globalSettings, this.chatState);
    const scopeText = useChat ? '本聊天独立配置' : '全局默认配置';
    this.bookCountHint.textContent = `已选 ${effective.worldbooks.length} 本（${scopeText}）；不会改动角色卡绑定。`;
  }

  private refreshChatView(): void {
    const charCtx = this.host.getCharacterContext();
    this.subtitleEl.textContent = charCtx
      ? `${charCtx.characterName} · 玩家：${charCtx.userName}`
      : '未打开角色或群聊';

    const messages = this.host.getRecentMessages(this.globalSettings.historyWindow);
    this.renderMessages(messages);
  }

  private renderMessages(messages: ChatMessageView[]): void {
    this.historyEl.innerHTML = '';
    const visible = messages.filter(m => !m.isHidden && m.message.trim());
    if (visible.length === 0) {
      this.historyEl.append(el('div', { class: 'yc-empty' }, '暂无聊天记录'));
      return;
    }

    for (const msg of visible) {
      const card = el('article', { class: 'yc-msg', 'data-role': msg.role });
      card.append(
        el('div', { class: 'yc-msg-name' }, msg.name),
        el('div', { class: 'yc-msg-text' }, msg.message),
      );
      this.historyEl.append(card);
    }

    // Auto-scroll to newest message
    this.historyEl.scrollTop = this.historyEl.scrollHeight;
  }

  private updateRunButtonLabel(): void {
    if (this.runner.getSnapshot().busy) {
      this.runBtn.textContent = '运行中…';
      return;
    }
    this.runBtn.textContent = this.manualInput.value.trim() ? '发送一轮' : '开始自动';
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
        ? `第 ${Math.max(1, snap.currentRound)}/${snap.totalRounds} 楼`
        : '运行中';
    } else if (snap.phase === 'error') {
      this.badgeEl.setAttribute('data-state', 'error');
      this.badgeEl.textContent = '出错';
    } else {
      this.badgeEl.setAttribute('data-state', 'idle');
      this.badgeEl.textContent = '就绪';
    }

    this.statusBar.setAttribute('data-error', String(snap.phase === 'error'));
    this.statusBar.textContent = snap.statusText || '就绪';
    this.statusBar.title = snap.statusText || '';

    if (snap.phase === 'waiting_reply' || snap.phase === 'idle') {
      this.refreshChatView();
    }
  }

  private async handleRun(): Promise<void> {
    if (this.runner.getSnapshot().busy) return;

    const manualText = this.manualInput.value.trim();
    const rounds = Math.max(1, Math.min(50, Math.round(Number(this.roundsInput.value) || 1)));

    // Clear manual input immediately after dispatch starts so user won't double-send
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
      });
      this.refreshChatView();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyToast(msg, 'error');
    }
  }
}
