import type {
  AutoOptionSelectMode,
  AutoOptionSettings,
  ChatCoopState,
  ContextFilterSettings,
  ContextRoleFilter,
  GlobalSettings,
  PlannerApiMode,
  PlannerPresetMode,
  PlannerSamplingSettings,
  PromptTemplateSettings,
  RegexApplyScope,
  RegexExtractMode,
  RegexNoMatchBehavior,
  SavedTestProfile,
  SelectedEntriesMap,
} from './types';

export const DEFAULT_SYSTEM_TEMPLATE = `你是自动化测试与代玩助手，现在只扮演玩家「{{user}}」，不要代替「{{char}}」或任何 NPC 行动、说话或决定结果。
请严格遵循本次任务目标，结合当前剧情与可见资料，输出自然、具体的下一步玩家行动，推动剧情向前发展。
输出要求：只输出将要直接发送给角色的一段玩家行动正文；不要写解释、不要加“玩家：”或角色名前缀、不要输出思考过程。
{{#if rules}}
【玩家扮演指南与输出约束】
{{rules}}
{{/if}}
{{#if ai_stop_rule}}
{{ai_stop_rule}}
{{/if}}

{{#if persona}}
【玩家角色设定（{{user}}）】
{{persona}}
{{/if}}
{{#if task}}
【本次任务】
{{task}}
{{/if}}
{{#if char_card}}
【角色卡信息】
{{char_card}}
{{/if}}
{{#if worldbook}}
【可见世界书条目】
{{worldbook}}
{{/if}}
{{#if variables}}
【当前关键变量】
{{variables}}
{{/if}}`;

export const DEFAULT_TURN_TEMPLATE = `当前进度：第 {{round}}/{{total_rounds}} 轮。请直接输出「{{user}}」接下来的下一步行动正文。`;

export const DEFAULT_CONTEXT_FILTER: ContextFilterSettings = {
  historyWindow: 20,
  roleFilter: 'all',
  maxCharsPerMessage: 0,
  regexEnabled: false,
  regexApplyScope: 'assistant_only',
  regexPattern: '',
  regexFlags: 'gs',
  regexMode: 'group1',
  regexNoMatch: 'fallback_original',
};

export const DEFAULT_AUTO_OPTION: AutoOptionSettings = {
  enabled: false,
  blockPattern: '<options>([\\s\\S]*?)</options>',
  itemPattern: '^\\s*\\d+[\\.、\\)]\\s*(.+)$',
  selectMode: 'random',
  fixedIndex: 1,
};

export const DEFAULT_PROMPT_TEMPLATES: PromptTemplateSettings = {
  systemTemplate: DEFAULT_SYSTEM_TEMPLATE,
  turnTemplate: DEFAULT_TURN_TEMPLATE,
  globalRules: '',
  includeCharCard: true,
  includePersona: true,
};

export const DEFAULT_PLANNER_SAMPLING: PlannerSamplingSettings = {
  maxTokens: 2048,
  temperature: 0.7,
  topP: null,
  frequencyPenalty: null,
  presencePenalty: null,
};

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
  enabled: true,
  plannerApiMode: 'tavern',
  connectionProfileId: '',
  customApi: {
    apiUrl: '',
    apiKey: '',
    model: '',
    maxTokens: 2048,
    temperature: 0.7,
  },
  plannerPresetMode: 'minimal',
  plannerPresetName: 'profile_default',
  plannerSampling: { ...DEFAULT_PLANNER_SAMPLING },
  replyPreset: 'in_use',
  defaultRounds: 10,
  roundDelaySec: 0,
  waitForMvu: true,
  mvuWaitTimeoutSec: 45,
  maxRetries: 2,
  retryDelaySec: 3,
  enableAiStop: true,
  variablePaths: '',
  variableStopExpr: '',
  stallLimitRounds: 0,
  loreBudgetChars: 12000,
  defaultTask: '',
  stopRegex: '',
  contextFilter: { ...DEFAULT_CONTEXT_FILTER },
  autoOption: { ...DEFAULT_AUTO_OPTION },
  promptTemplates: { ...DEFAULT_PROMPT_TEMPLATES },
  selectedEntries: {},
  savedProfiles: [],
  activeProfileId: '',
  showFloatingBall: true,
  ballBottom: 24,
  ballRight: 20,
};

export const DEFAULT_CHAT_STATE: ChatCoopState = {
  task: '',
  rounds: null,
  stopRegex: '',
  useCustomEntries: true,
  selectedEntries: {},
};

const VALID_MODES = new Set<string>(['tavern', 'profile', 'custom']);
const VALID_PRESET_MODES = new Set<string>(['minimal', 'existing']);
const VALID_ROLES = new Set<string>(['all', 'dialog', 'assistant_only']);
const VALID_REGEX_SCOPES = new Set<string>(['assistant_only', 'all']);
const VALID_REGEX_MODES = new Set<string>(['full_match', 'group1']);
const VALID_NO_MATCH = new Set<string>(['fallback_original', 'skip_message']);
const VALID_AUTO_OPT_MODES = new Set<string>(['random', 'fixed', 'cycle']);

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

function clampOptionalFloat(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

export function normalizePlannerSampling(
  raw: Partial<PlannerSamplingSettings> | null | undefined,
  legacyCustom?: Partial<GlobalSettings['customApi']>,
): PlannerSamplingSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    maxTokens: clampInt(
      src.maxTokens ?? legacyCustom?.maxTokens,
      64,
      32768,
      DEFAULT_PLANNER_SAMPLING.maxTokens,
    ),
    temperature:
      src.temperature !== undefined
        ? clampOptionalFloat(src.temperature, 0, 2)
        : legacyCustom?.temperature !== undefined
          ? clampOptionalFloat(legacyCustom.temperature, 0, 2)
          : DEFAULT_PLANNER_SAMPLING.temperature,
    topP: clampOptionalFloat(src.topP, 0, 1),
    frequencyPenalty: clampOptionalFloat(src.frequencyPenalty, -2, 2),
    presencePenalty: clampOptionalFloat(src.presencePenalty, -2, 2),
  };
}

export function normalizeSelectedEntries(raw: unknown): SelectedEntriesMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: SelectedEntriesMap = {};
  for (const [book, ids] of Object.entries(raw as Record<string, unknown>)) {
    const bookName = book.trim();
    if (!bookName || !Array.isArray(ids)) continue;
    const seen = new Set<string>();
    const list: string[] = [];
    for (const id of ids) {
      const s = String(id ?? '').trim();
      if (s && !seen.has(s)) {
        seen.add(s);
        list.push(s);
      }
    }
    if (list.length > 0) {
      out[bookName] = list;
    }
  }
  return out;
}

export function normalizeContextFilter(raw: Partial<ContextFilterSettings> | null | undefined): ContextFilterSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  const flagsRaw = typeof src.regexFlags === 'string' ? src.regexFlags : DEFAULT_CONTEXT_FILTER.regexFlags;
  const cleanFlags = [...new Set(flagsRaw.replace(/[^gimsu]/g, '').split(''))].join('');

  return {
    historyWindow: clampInt(src.historyWindow, 1, 200, DEFAULT_CONTEXT_FILTER.historyWindow),
    roleFilter: VALID_ROLES.has(String(src.roleFilter))
      ? (src.roleFilter as ContextRoleFilter)
      : DEFAULT_CONTEXT_FILTER.roleFilter,
    maxCharsPerMessage: clampInt(src.maxCharsPerMessage, 0, 50000, DEFAULT_CONTEXT_FILTER.maxCharsPerMessage),
    regexEnabled: Boolean(src.regexEnabled),
    regexApplyScope: VALID_REGEX_SCOPES.has(String(src.regexApplyScope))
      ? (src.regexApplyScope as RegexApplyScope)
      : DEFAULT_CONTEXT_FILTER.regexApplyScope,
    regexPattern: typeof src.regexPattern === 'string' ? src.regexPattern : '',
    regexFlags: cleanFlags || 'gs',
    regexMode: VALID_REGEX_MODES.has(String(src.regexMode))
      ? (src.regexMode as RegexExtractMode)
      : DEFAULT_CONTEXT_FILTER.regexMode,
    regexNoMatch: VALID_NO_MATCH.has(String(src.regexNoMatch))
      ? (src.regexNoMatch as RegexNoMatchBehavior)
      : DEFAULT_CONTEXT_FILTER.regexNoMatch,
  };
}

export function normalizeAutoOption(raw: Partial<AutoOptionSettings> | null | undefined): AutoOptionSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: Boolean(src.enabled),
    blockPattern:
      typeof src.blockPattern === 'string' && src.blockPattern.trim()
        ? src.blockPattern
        : DEFAULT_AUTO_OPTION.blockPattern,
    itemPattern:
      typeof src.itemPattern === 'string' && src.itemPattern.trim()
        ? src.itemPattern
        : DEFAULT_AUTO_OPTION.itemPattern,
    selectMode: VALID_AUTO_OPT_MODES.has(String(src.selectMode))
      ? (src.selectMode as AutoOptionSelectMode)
      : DEFAULT_AUTO_OPTION.selectMode,
    fixedIndex: clampInt(src.fixedIndex, 1, 50, DEFAULT_AUTO_OPTION.fixedIndex),
  };
}

export function normalizePromptTemplates(raw: Partial<PromptTemplateSettings> | null | undefined): PromptTemplateSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    systemTemplate:
      typeof src.systemTemplate === 'string' && src.systemTemplate.trim()
        ? src.systemTemplate
        : DEFAULT_SYSTEM_TEMPLATE,
    turnTemplate:
      typeof src.turnTemplate === 'string' && src.turnTemplate.trim()
        ? src.turnTemplate
        : DEFAULT_TURN_TEMPLATE,
    globalRules: typeof src.globalRules === 'string' ? src.globalRules : '',
    includeCharCard:
      typeof src.includeCharCard === 'boolean'
        ? src.includeCharCard
        : DEFAULT_PROMPT_TEMPLATES.includeCharCard,
    includePersona:
      typeof src.includePersona === 'boolean'
        ? src.includePersona
        : DEFAULT_PROMPT_TEMPLATES.includePersona,
  };
}

export function normalizeSavedProfiles(raw: unknown): SavedTestProfile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SavedTestProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<SavedTestProfile>;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : '';
    const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '';
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      task: typeof p.task === 'string' ? p.task : '',
      rounds: clampInt(p.rounds, 1, 500, DEFAULT_GLOBAL_SETTINGS.defaultRounds),
      stopRegex: typeof p.stopRegex === 'string' ? p.stopRegex : '',
      enableAiStop: typeof p.enableAiStop === 'boolean' ? p.enableAiStop : true,
      contextFilter: normalizeContextFilter(p.contextFilter),
      autoOption: normalizeAutoOption(p.autoOption),
      selectedEntries: normalizeSelectedEntries(p.selectedEntries),
      variablePaths: typeof p.variablePaths === 'string' ? p.variablePaths : '',
      variableStopExpr: typeof p.variableStopExpr === 'string' ? p.variableStopExpr : '',
      stallLimitRounds: clampInt(p.stallLimitRounds, 0, 50, 0),
      promptTemplates: normalizePromptTemplates(p.promptTemplates),
      plannerApiMode:
        typeof p.plannerApiMode === 'string' && VALID_MODES.has(p.plannerApiMode)
          ? (p.plannerApiMode as PlannerApiMode)
          : DEFAULT_GLOBAL_SETTINGS.plannerApiMode,
      connectionProfileId: typeof p.connectionProfileId === 'string' ? p.connectionProfileId.trim() : '',
      plannerPresetMode:
        typeof p.plannerPresetMode === 'string' && VALID_PRESET_MODES.has(p.plannerPresetMode)
          ? (p.plannerPresetMode as PlannerPresetMode)
          : DEFAULT_GLOBAL_SETTINGS.plannerPresetMode,
      plannerPresetName:
        typeof p.plannerPresetName === 'string' && p.plannerPresetName.trim()
          ? p.plannerPresetName.trim()
          : DEFAULT_GLOBAL_SETTINGS.plannerPresetName,
      plannerSampling: normalizePlannerSampling(p.plannerSampling),
      replyPreset: typeof p.replyPreset === 'string' && p.replyPreset.trim() ? p.replyPreset.trim() : 'in_use',
    });
  }
  return out;
}

export function normalizeGlobalSettings(raw: Partial<GlobalSettings> | null | undefined): GlobalSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  const custom: Partial<GlobalSettings['customApi']> =
    src.customApi && typeof src.customApi === 'object' ? src.customApi : {};
  const mode = typeof src.plannerApiMode === 'string' && VALID_MODES.has(src.plannerApiMode)
    ? (src.plannerApiMode as PlannerApiMode)
    : DEFAULT_GLOBAL_SETTINGS.plannerApiMode;

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_GLOBAL_SETTINGS.enabled,
    plannerApiMode: mode,
    connectionProfileId: typeof src.connectionProfileId === 'string' ? src.connectionProfileId.trim() : '',
    customApi: {
      apiUrl: typeof custom.apiUrl === 'string' ? custom.apiUrl.trim() : '',
      apiKey: typeof custom.apiKey === 'string' ? custom.apiKey : '',
      model: typeof custom.model === 'string' ? custom.model.trim() : '',
      maxTokens: clampInt(custom.maxTokens, 64, 32768, DEFAULT_GLOBAL_SETTINGS.customApi.maxTokens),
      temperature: clampFloat(custom.temperature, 0, 2, DEFAULT_GLOBAL_SETTINGS.customApi.temperature),
    },
    plannerPresetMode:
      typeof src.plannerPresetMode === 'string' && VALID_PRESET_MODES.has(src.plannerPresetMode)
        ? (src.plannerPresetMode as PlannerPresetMode)
        : DEFAULT_GLOBAL_SETTINGS.plannerPresetMode,
    plannerPresetName:
      typeof src.plannerPresetName === 'string' && src.plannerPresetName.trim()
        ? src.plannerPresetName.trim()
        : DEFAULT_GLOBAL_SETTINGS.plannerPresetName,
    plannerSampling: normalizePlannerSampling(src.plannerSampling, custom),
    replyPreset: typeof src.replyPreset === 'string' && src.replyPreset.trim()
      ? src.replyPreset.trim()
      : 'in_use',
    defaultRounds: clampInt(src.defaultRounds, 1, 500, DEFAULT_GLOBAL_SETTINGS.defaultRounds),
    roundDelaySec: clampFloat(src.roundDelaySec, 0, 60, DEFAULT_GLOBAL_SETTINGS.roundDelaySec),
    waitForMvu: typeof src.waitForMvu === 'boolean' ? src.waitForMvu : DEFAULT_GLOBAL_SETTINGS.waitForMvu,
    mvuWaitTimeoutSec: clampInt(src.mvuWaitTimeoutSec, 5, 180, DEFAULT_GLOBAL_SETTINGS.mvuWaitTimeoutSec),
    maxRetries: clampInt(src.maxRetries, 0, 10, DEFAULT_GLOBAL_SETTINGS.maxRetries),
    retryDelaySec: clampInt(src.retryDelaySec, 1, 60, DEFAULT_GLOBAL_SETTINGS.retryDelaySec),
    enableAiStop: typeof src.enableAiStop === 'boolean' ? src.enableAiStop : DEFAULT_GLOBAL_SETTINGS.enableAiStop,
    variablePaths: typeof src.variablePaths === 'string' ? src.variablePaths : '',
    variableStopExpr: typeof src.variableStopExpr === 'string' ? src.variableStopExpr : '',
    stallLimitRounds: clampInt(src.stallLimitRounds, 0, 50, DEFAULT_GLOBAL_SETTINGS.stallLimitRounds),
    loreBudgetChars: clampInt(src.loreBudgetChars, 500, 100000, DEFAULT_GLOBAL_SETTINGS.loreBudgetChars),
    defaultTask: typeof src.defaultTask === 'string' ? src.defaultTask : '',
    stopRegex: typeof src.stopRegex === 'string' ? src.stopRegex : '',
    contextFilter: normalizeContextFilter(src.contextFilter),
    autoOption: normalizeAutoOption(src.autoOption),
    promptTemplates: normalizePromptTemplates(src.promptTemplates),
    selectedEntries: normalizeSelectedEntries(src.selectedEntries),
    savedProfiles: normalizeSavedProfiles(src.savedProfiles),
    activeProfileId: typeof src.activeProfileId === 'string' ? src.activeProfileId.trim() : '',
    showFloatingBall: typeof src.showFloatingBall === 'boolean'
      ? src.showFloatingBall
      : DEFAULT_GLOBAL_SETTINGS.showFloatingBall,
    ballBottom: clampInt(src.ballBottom, 12, 600, DEFAULT_GLOBAL_SETTINGS.ballBottom),
    ballRight: clampInt(src.ballRight, 12, 600, DEFAULT_GLOBAL_SETTINGS.ballRight),
  };
}

export function normalizeChatState(raw: Partial<ChatCoopState> | null | undefined): ChatCoopState {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rounds =
    src.rounds !== null && src.rounds !== undefined && Number.isFinite(Number(src.rounds))
      ? clampInt(src.rounds, 1, 500, DEFAULT_GLOBAL_SETTINGS.defaultRounds)
      : null;

  return {
    task: typeof src.task === 'string' ? src.task : '',
    rounds,
    stopRegex: typeof src.stopRegex === 'string' ? src.stopRegex : '',
    useCustomEntries: typeof src.useCustomEntries === 'boolean' ? src.useCustomEntries : true,
    selectedEntries: normalizeSelectedEntries(src.selectedEntries),
  };
}

export interface EffectiveRunConfig {
  task: string;
  rounds: number;
  stopRegex: string;
  selectedEntries: SelectedEntriesMap;
}

export function resolveEffectiveRunConfig(
  globalSettings: GlobalSettings,
  chatState: ChatCoopState,
): EffectiveRunConfig {
  return {
    task: chatState.task.trim() || globalSettings.defaultTask.trim(),
    rounds: chatState.rounds ?? globalSettings.defaultRounds,
    stopRegex: chatState.stopRegex.trim() || globalSettings.stopRegex.trim(),
    selectedEntries: chatState.useCustomEntries
      ? chatState.selectedEntries
      : globalSettings.selectedEntries,
  };
}

export function countSelectedEntries(map: SelectedEntriesMap): number {
  let total = 0;
  for (const ids of Object.values(map)) {
    total += ids.length;
  }
  return total;
}
