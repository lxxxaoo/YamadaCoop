import type {
  ActionMode,
  AiContextSettings,
  AutoOptionSelectMode,
  AutoOptionSettings,
  ChatCoopState,
  ContextFilterSettings,
  ContextRoleFilter,
  GlobalSettings,
  PlannerApiMode,
  PlannerPresetMode,
  PlannerSamplingSettings,
  PromptSkeletonSettings,
  RegexApplyScope,
  RegexExtractMode,
  RegexNoMatchBehavior,
  SavedTestProfile,
  SelectedEntriesMap,
  StopRulesSettings,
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

export const DEFAULT_PROMPT_SKELETON: PromptSkeletonSettings = {
  systemTemplate: DEFAULT_SYSTEM_TEMPLATE,
  turnTemplate: DEFAULT_TURN_TEMPLATE,
};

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
  blockPattern: '<options>([\\s\\S]*?)</options>',
  itemPattern: '^\\s*\\d+[\\.、\\)]\\s*(.+)$',
  selectMode: 'random',
  fixedIndex: 1,
  fallbackToAi: false,
};

export const DEFAULT_STOP_RULES: StopRulesSettings = {
  enableAiStop: true,
  stopRegex: '',
  variableStopExpr: '',
  stallLimitRounds: 0,
};

export const DEFAULT_AI_CONTEXT: AiContextSettings = {
  globalRules: '',
  includePersona: true,
  includeCharCard: true,
  contextFilter: { ...DEFAULT_CONTEXT_FILTER },
  selectedEntries: {},
  includeLoreMeta: true,
  loreBudgetChars: 12000,
  variablePaths: '',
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
  showFloatingBall: true,
  plannerApiMode: 'tavern',
  connectionProfileId: '',
  customApi: {
    apiUrl: '',
    apiKey: '',
    model: '',
  },
  plannerPresetMode: 'minimal',
  plannerPresetName: 'profile_default',
  plannerSampling: { ...DEFAULT_PLANNER_SAMPLING },
  roundDelaySec: 0,
  waitForMvu: true,
  mvuWaitTimeoutSec: 45,
  maxRetries: 2,
  retryDelaySec: 3,
  promptSkeleton: { ...DEFAULT_PROMPT_SKELETON },
  savedProfiles: [],
};

export const DEFAULT_CHAT_STATE: ChatCoopState = {
  activeProfileId: '',
  actionMode: 'ai',
  autoOption: { ...DEFAULT_AUTO_OPTION },
  task: '',
  rounds: 10,
  stopRules: { ...DEFAULT_STOP_RULES },
  aiContext: {
    ...DEFAULT_AI_CONTEXT,
    contextFilter: { ...DEFAULT_CONTEXT_FILTER },
    selectedEntries: {},
  },
};

const VALID_API_MODES = new Set<string>(['tavern', 'profile', 'custom']);
const VALID_PRESET_MODES = new Set<string>(['minimal', 'existing']);
const VALID_ACTION_MODES = new Set<string>(['ai', 'option']);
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
    if (list.length > 0) out[bookName] = list;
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

export function normalizeAutoOption(raw: any): AutoOptionSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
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
    // Legacy v0.8.0 autoOption.enabled always fell back to AI; preserve that when migrating
    fallbackToAi:
      typeof src.fallbackToAi === 'boolean'
        ? src.fallbackToAi
        : src.enabled === true
          ? true
          : DEFAULT_AUTO_OPTION.fallbackToAi,
  };
}

export function normalizeStopRules(raw: any): StopRulesSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    enableAiStop: typeof src.enableAiStop === 'boolean' ? src.enableAiStop : DEFAULT_STOP_RULES.enableAiStop,
    stopRegex: typeof src.stopRegex === 'string' ? src.stopRegex : '',
    variableStopExpr: typeof src.variableStopExpr === 'string' ? src.variableStopExpr : '',
    stallLimitRounds: clampInt(src.stallLimitRounds, 0, 50, DEFAULT_STOP_RULES.stallLimitRounds),
  };
}

export function normalizeAiContext(raw: any): AiContextSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    globalRules: typeof src.globalRules === 'string' ? src.globalRules : '',
    includePersona: typeof src.includePersona === 'boolean' ? src.includePersona : DEFAULT_AI_CONTEXT.includePersona,
    includeCharCard: typeof src.includeCharCard === 'boolean' ? src.includeCharCard : DEFAULT_AI_CONTEXT.includeCharCard,
    contextFilter: normalizeContextFilter(src.contextFilter),
    selectedEntries: normalizeSelectedEntries(src.selectedEntries),
    includeLoreMeta: typeof src.includeLoreMeta === 'boolean' ? src.includeLoreMeta : DEFAULT_AI_CONTEXT.includeLoreMeta,
    loreBudgetChars: clampInt(src.loreBudgetChars, 500, 100000, DEFAULT_AI_CONTEXT.loreBudgetChars),
    variablePaths: typeof src.variablePaths === 'string' ? src.variablePaths : '',
  };
}

export function normalizePromptSkeleton(raw: any): PromptSkeletonSettings {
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
  };
}

export function normalizePlannerSampling(
  raw: Partial<PlannerSamplingSettings> | null | undefined,
  legacyCustom?: any,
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

/**
 * Normalizes both v0.9.0 and legacy v0.6-v0.8 SavedTestProfile objects seamlessly.
 */
export function normalizeSavedProfiles(raw: unknown): SavedTestProfile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SavedTestProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p: any = item;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : '';
    const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '';
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);

    const actionMode: ActionMode = VALID_ACTION_MODES.has(String(p.actionMode))
      ? (p.actionMode as ActionMode)
      : p.autoOption?.enabled === true
        ? 'option'
        : 'ai';

    const stopRules = p.stopRules
      ? normalizeStopRules(p.stopRules)
      : normalizeStopRules({
          enableAiStop: p.enableAiStop,
          stopRegex: p.stopRegex,
          variableStopExpr: p.variableStopExpr,
          stallLimitRounds: p.stallLimitRounds,
        });

    const aiContext = p.aiContext
      ? normalizeAiContext(p.aiContext)
      : normalizeAiContext({
          globalRules: p.promptTemplates?.globalRules,
          includePersona: p.promptTemplates?.includePersona,
          includeCharCard: p.promptTemplates?.includeCharCard,
          contextFilter: p.contextFilter,
          selectedEntries: p.selectedEntries,
          loreBudgetChars: p.loreBudgetChars,
          variablePaths: p.variablePaths,
        });

    out.push({
      id,
      name,
      actionMode,
      autoOption: normalizeAutoOption(p.autoOption),
      task: typeof p.task === 'string' ? p.task : '',
      rounds: clampInt(p.rounds, 1, 500, DEFAULT_CHAT_STATE.rounds),
      stopRules,
      aiContext,
    });
  }
  return out;
}

export function normalizeGlobalSettings(raw: any): GlobalSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  const custom = src.customApi && typeof src.customApi === 'object' ? src.customApi : {};
  const mode = typeof src.plannerApiMode === 'string' && VALID_API_MODES.has(src.plannerApiMode)
    ? (src.plannerApiMode as PlannerApiMode)
    : DEFAULT_GLOBAL_SETTINGS.plannerApiMode;

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_GLOBAL_SETTINGS.enabled,
    showFloatingBall:
      typeof src.showFloatingBall === 'boolean'
        ? src.showFloatingBall
        : DEFAULT_GLOBAL_SETTINGS.showFloatingBall,
    plannerApiMode: mode,
    connectionProfileId: typeof src.connectionProfileId === 'string' ? src.connectionProfileId.trim() : '',
    customApi: {
      apiUrl: typeof custom.apiUrl === 'string' ? custom.apiUrl.trim() : '',
      apiKey: typeof custom.apiKey === 'string' ? custom.apiKey : '',
      model: typeof custom.model === 'string' ? custom.model.trim() : '',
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
    roundDelaySec: clampFloat(src.roundDelaySec, 0, 60, DEFAULT_GLOBAL_SETTINGS.roundDelaySec),
    waitForMvu: typeof src.waitForMvu === 'boolean' ? src.waitForMvu : DEFAULT_GLOBAL_SETTINGS.waitForMvu,
    mvuWaitTimeoutSec: clampInt(src.mvuWaitTimeoutSec, 5, 180, DEFAULT_GLOBAL_SETTINGS.mvuWaitTimeoutSec),
    maxRetries: clampInt(src.maxRetries, 0, 10, DEFAULT_GLOBAL_SETTINGS.maxRetries),
    retryDelaySec: clampInt(src.retryDelaySec, 1, 60, DEFAULT_GLOBAL_SETTINGS.retryDelaySec),
    promptSkeleton: normalizePromptSkeleton(src.promptSkeleton ?? src.promptTemplates),
    savedProfiles: normalizeSavedProfiles(src.savedProfiles),
  };
}

/**
 * Normalizes per-chat state, with smooth one-time fallback from legacy v0.8.0 global settings
 * if this chat has not yet saved v0.9.0 fields.
 */
export function normalizeChatState(raw: any, legacyGlobalRaw?: any): ChatCoopState {
  const src = raw && typeof raw === 'object' ? raw : {};
  const leg = legacyGlobalRaw && typeof legacyGlobalRaw === 'object' ? legacyGlobalRaw : {};

  const actionMode: ActionMode = VALID_ACTION_MODES.has(String(src.actionMode))
    ? (src.actionMode as ActionMode)
    : leg.autoOption?.enabled === true
      ? 'option'
      : 'ai';

  const autoOption = src.autoOption
    ? normalizeAutoOption(src.autoOption)
    : normalizeAutoOption(leg.autoOption);

  const stopRules = src.stopRules
    ? normalizeStopRules(src.stopRules)
    : normalizeStopRules({
        enableAiStop: src.enableAiStop ?? leg.enableAiStop,
        stopRegex: src.stopRegex ?? leg.stopRegex,
        variableStopExpr: src.variableStopExpr ?? leg.variableStopExpr,
        stallLimitRounds: src.stallLimitRounds ?? leg.stallLimitRounds,
      });

  const aiContext = src.aiContext
    ? normalizeAiContext(src.aiContext)
    : normalizeAiContext({
        globalRules: leg.promptTemplates?.globalRules,
        includePersona: leg.promptTemplates?.includePersona,
        includeCharCard: leg.promptTemplates?.includeCharCard,
        contextFilter: leg.contextFilter,
        selectedEntries: src.selectedEntries ?? leg.selectedEntries,
        loreBudgetChars: leg.loreBudgetChars,
        variablePaths: leg.variablePaths,
      });

  return {
    activeProfileId: typeof src.activeProfileId === 'string' ? src.activeProfileId.trim() : '',
    actionMode,
    autoOption,
    task: typeof src.task === 'string' ? src.task : typeof leg.defaultTask === 'string' ? leg.defaultTask : '',
    rounds: clampInt(src.rounds ?? leg.defaultRounds, 1, 500, DEFAULT_CHAT_STATE.rounds),
    stopRules,
    aiContext,
  };
}

export function countSelectedEntries(map: SelectedEntriesMap): number {
  let total = 0;
  for (const ids of Object.values(map)) {
    total += ids.length;
  }
  return total;
}
