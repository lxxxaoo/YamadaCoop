export type PlannerApiMode = 'tavern' | 'profile' | 'custom';
export type PlannerPresetMode = 'minimal' | 'existing';
export type ContextRoleFilter = 'all' | 'dialog' | 'assistant_only';
export type RegexApplyScope = 'assistant_only' | 'all';
export type RegexExtractMode = 'full_match' | 'group1';
export type RegexNoMatchBehavior = 'fallback_original' | 'skip_message';
export type AutoOptionSelectMode = 'random' | 'fixed' | 'cycle';

export interface AutoOptionSettings {
  /** When enabled, if the latest assistant message contains matching options, pick one directly and skip Planner AI */
  enabled: boolean;
  /** Regex to locate the options block in the assistant message (uses group 1 if present) */
  blockPattern: string;
  /** Regex to extract each option from the located block (gm flags; uses group 1 if present) */
  itemPattern: string;
  /** How to pick an option */
  selectMode: AutoOptionSelectMode;
  /** 1-based option index when selectMode === 'fixed' */
  fixedIndex: number;
}

export interface CustomApiSettings {
  apiUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  temperature: number;
}

export interface PlannerSamplingSettings {
  maxTokens: number;
  temperature: number | null;
  topP: number | null;
  frequencyPenalty: number | null;
  presencePenalty: number | null;
}

export interface ContextFilterSettings {
  /** Number of recent messages visible to planner (1-200) */
  historyWindow: number;
  /** Which message roles to include in planner context */
  roleFilter: ContextRoleFilter;
  /** Optional max chars per message (0 = unlimited) */
  maxCharsPerMessage: number;
  /** Enable regex extraction on each message before feeding to planner */
  regexEnabled: boolean;
  /** Whether regex applies only to assistant replies or all messages */
  regexApplyScope: RegexApplyScope;
  /** Regex pattern to extract matching parts of each message */
  regexPattern: string;
  /** Regex flags (e.g. 'gs', 'gi') */
  regexFlags: string;
  /** Whether to collect full match or capture group 1 */
  regexMode: RegexExtractMode;
  /** What to do when a message has zero regex matches */
  regexNoMatch: RegexNoMatchBehavior;
}

export interface PromptTemplateSettings {
  /** Custom system prompt template with {{placeholders}} */
  systemTemplate: string;
  /** Custom turn instruction template appended as the final user turn */
  turnTemplate: string;
  /** General output/style rules independent of the specific test task (e.g. word count limit, tone) */
  globalRules: string;
  /** Include character card description/personality/scenario in context */
  includeCharCard: boolean;
  /** Include active SillyTavern Persona description (smiley icon) in context */
  includePersona: boolean;
}

/** Map of worldbookName -> selected entry keys (uid string or entry name) */
export type SelectedEntriesMap = Record<string, string[]>;

/** Named reusable test configuration profile */
export interface SavedTestProfile {
  id: string;
  name: string;
  task: string;
  rounds: number;
  stopRegex: string;
  enableAiStop: boolean;
  contextFilter: ContextFilterSettings;
  autoOption: AutoOptionSettings;
  selectedEntries: SelectedEntriesMap;
  variablePaths: string;
  variableStopExpr: string;
  stallLimitRounds: number;
  promptTemplates: PromptTemplateSettings;
  plannerApiMode: PlannerApiMode;
  connectionProfileId: string;
  plannerPresetMode: PlannerPresetMode;
  plannerPresetName: string;
  plannerSampling: PlannerSamplingSettings;
  replyPreset: string;
}

export interface GlobalSettings {
  enabled: boolean;
  plannerApiMode: PlannerApiMode;
  connectionProfileId: string;
  customApi: CustomApiSettings;
  plannerPresetMode: PlannerPresetMode;
  plannerPresetName: string;
  plannerSampling: PlannerSamplingSettings;
  replyPreset: string;
  defaultRounds: number;
  roundDelaySec: number;
  /** Wait for async MVU variable update / extra_analysis after each character reply */
  waitForMvu: boolean;
  /** Max seconds to wait for async MVU completion per round */
  mvuWaitTimeoutSec: number;
  /** Automatic retries per step on transient errors (0-10) */
  maxRetries: number;
  /** Seconds to wait before retrying a failed step (1-60) */
  retryDelaySec: number;
  /** Allow the planner AI to stop the task itself by outputting [YAMADA_STOP: reason] */
  enableAiStop: boolean;
  /** Optional dot-paths of MVU variables to inject via {{variables}} (newline/comma separated) */
  variablePaths: string;
  /** Optional variable stop expression (e.g. stat_data.事件.雾人新女王.阶段 == 终局) */
  variableStopExpr: string;
  /** Auto-pause if watched variablePaths stay unchanged for N consecutive rounds (0 = disabled) */
  stallLimitRounds: number;
  loreBudgetChars: number;
  defaultTask: string;
  stopRegex: string;
  contextFilter: ContextFilterSettings;
  autoOption: AutoOptionSettings;
  promptTemplates: PromptTemplateSettings;
  /** Selected specific worldbook entries visible to the planner */
  selectedEntries: SelectedEntriesMap;
  /** Saved named test profiles for quick switching & re-testing */
  savedProfiles: SavedTestProfile[];
  /** Currently selected profile ID (UI convenience) */
  activeProfileId: string;
  showFloatingBall: boolean;
  ballBottom: number;
  ballRight: number;
}

/** Per-chat persisted co-op / test task state (stored in chat_metadata) */
export interface ChatCoopState {
  task: string;
  rounds: number | null;
  stopRegex: string;
  useCustomEntries: boolean;
  selectedEntries: SelectedEntriesMap;
}

export interface ChatMessageView {
  id: number;
  name: string;
  role: 'user' | 'assistant' | 'system';
  message: string;
  isHidden?: boolean;
}

export interface ConnectionProfileView {
  id: string;
  name: string;
  api?: string;
  model?: string;
}

export type WorldbookBindTag = 'chat' | 'character' | 'character_extra' | 'global';

export interface BoundWorldbookInfo {
  name: string;
  tags: WorldbookBindTag[];
}

export interface WorldbookEntryLike {
  uid?: number | string;
  name?: string;
  comment?: string;
  content?: string;
  enabled?: boolean;
  disable?: boolean;
  constant?: boolean;
  selective?: boolean;
  selectiveLogic?: number | string;
  key?: (string | RegExp)[];
  keys?: (string | RegExp)[];
  keysecondary?: (string | RegExp)[];
  strategy?: {
    type?: 'constant' | 'selective' | 'vectorized' | string;
    keys?: (string | RegExp)[];
    keys_secondary?: {
      logic?: 'and_any' | 'and_all' | 'not_all' | 'not_any' | string;
      keys?: (string | RegExp)[];
    };
  };
}

export interface WorldbookEntrySummary {
  id: string;
  title: string;
  keysPreview: string;
  charCount: number;
  disabled: boolean;
  constant: boolean;
  content: string;
}

export interface WorldbookData {
  name: string;
  entries: WorldbookEntryLike[];
}

export interface CharacterContext {
  chatId: string;
  characterName: string;
  userName: string;
  personaDescription: string;
  description: string;
  personality: string;
  scenario: string;
}

export type RunnerPhase =
  | 'idle'
  | 'planning'
  | 'sending_user'
  | 'waiting_reply'
  | 'waiting_mvu'
  | 'cooldown'
  | 'stopping'
  | 'error';

export type LogLevel = 'info' | 'success' | 'warn' | 'error';

export interface RunnerLogEntry {
  timestamp: number;
  level: LogLevel;
  round: number;
  message: string;
  durationMs?: number;
}

export interface RunnerSnapshot {
  busy: boolean;
  phase: RunnerPhase;
  currentRound: number;
  totalRounds: number;
  statusText: string;
  lastError: string | null;
  lastPlannedAction: string;
  matchedStopRegex: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  avgRoundMs: number | null;
}

export interface PlannerMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface DryRunResult {
  messages: PlannerMessage[];
  totalChars: number;
  estimatedTokens: number;
  keptMessages: number;
  skippedMessages: number;
  selectedEntriesCount: number;
  variablesFoundCount: number;
  regexError: string | null;
}

export interface CoopHostAdapter {
  getCharacterContext(): CharacterContext | null;
  getRecentMessages(limit: number): ChatMessageView[];
  /** Read latest message's MVU / chat variables root (e.g. { stat_data: ... }) */
  getLatestVariables(): Record<string, unknown> | null;
  getWorldbookNames(): string[];
  loadWorldbook(name: string): Promise<WorldbookEntryLike[] | null>;
  getPresetNames(): string[];
  getCurrentPresetName(): string | null;
  selectPreset(name: string): Promise<boolean> | boolean;
  getConnectionProfiles(): ConnectionProfileView[];

  generatePlan(
    messages: PlannerMessage[],
    settings: GlobalSettings,
    signal: AbortSignal,
  ): Promise<string>;

  sendUserMessageAndWaitReply(
    actionText: string,
    signal: AbortSignal,
    options?: {
      waitForMvu?: boolean;
      mvuWaitTimeoutSec?: number;
      onWaitingMvu?: () => void;
      retryReplyOnly?: boolean;
    },
  ): Promise<void>;

  stopGeneration(): void;
}
