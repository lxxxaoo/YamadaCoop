export type PlannerApiMode = 'tavern' | 'profile' | 'custom';
export type PlannerPresetMode = 'minimal' | 'existing';
export type ActionMode = 'ai' | 'option';
export type ContextRoleFilter = 'all' | 'dialog' | 'assistant_only';
export type RegexApplyScope = 'assistant_only' | 'all';
export type RegexExtractMode = 'full_match' | 'group1';
export type RegexNoMatchBehavior = 'fallback_original' | 'skip_message';
export type AutoOptionSelectMode = 'random' | 'fixed' | 'cycle';

export interface CustomApiSettings {
  apiUrl: string;
  apiKey: string;
  model: string;
}

export interface PlannerSamplingSettings {
  maxTokens: number;
  temperature: number | null;
  topP: number | null;
  frequencyPenalty: number | null;
  presencePenalty: number | null;
}

export interface PromptSkeletonSettings {
  systemTemplate: string;
  turnTemplate: string;
}

export interface ContextFilterSettings {
  historyWindow: number;
  roleFilter: ContextRoleFilter;
  maxCharsPerMessage: number;
  regexEnabled: boolean;
  regexApplyScope: RegexApplyScope;
  regexPattern: string;
  regexFlags: string;
  regexMode: RegexExtractMode;
  regexNoMatch: RegexNoMatchBehavior;
}

export interface AutoOptionSettings {
  blockPattern: string;
  itemPattern: string;
  selectMode: AutoOptionSelectMode;
  fixedIndex: number;
  /** When false (pure direct option mode), missing options pauses with error instead of calling AI */
  fallbackToAi: boolean;
}

export interface StopRulesSettings {
  enableAiStop: boolean;
  stopRegex: string;
  variableStopExpr: string;
  stallLimitRounds: number;
}

export type SelectedEntriesMap = Record<string, string[]>;

export interface AiContextSettings {
  globalRules: string;
  includePersona: boolean;
  includeCharCard: boolean;
  contextFilter: ContextFilterSettings;
  selectedEntries: SelectedEntriesMap;
  includeLoreMeta: boolean;
  loreBudgetChars: number;
  variablePaths: string;
}

/** Per-chat business config (1:1 aligned with SavedTestProfile) */
export interface ChatCoopConfig {
  actionMode: ActionMode;
  autoOption: AutoOptionSettings;
  task: string;
  rounds: number;
  stopRules: StopRulesSettings;
  aiContext: AiContextSettings;
}

/** Per-chat persisted state stored in chatMetadata.yamada_coop */
export interface ChatCoopState extends ChatCoopConfig {
  activeProfileId: string;
}

/** Named reusable test profile stored in GlobalSettings.savedProfiles */
export interface SavedTestProfile extends ChatCoopConfig {
  id: string;
  name: string;
}

/** Global infrastructure settings stored in extensionSettings.yamada_coop */
export interface GlobalSettings {
  enabled: boolean;
  showFloatingBall: boolean;
  plannerApiMode: PlannerApiMode;
  connectionProfileId: string;
  customApi: CustomApiSettings;
  plannerPresetMode: PlannerPresetMode;
  plannerPresetName: string;
  plannerSampling: PlannerSamplingSettings;
  roundDelaySec: number;
  waitForMvu: boolean;
  mvuWaitTimeoutSec: number;
  maxRetries: number;
  retryDelaySec: number;
  promptSkeleton: PromptSkeletonSettings;
  savedProfiles: SavedTestProfile[];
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
  vectorized?: boolean;
  selective?: boolean;
  selectiveLogic?: number | string;
  probability?: number;
  useProbability?: boolean;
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
  'idle' | 'planning' | 'sending_user' | 'waiting_reply' | 'waiting_mvu' | 'cooldown' | 'stopping' | 'error';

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
  getLatestVariables(): Record<string, unknown> | null;
  getWorldbookNames(): string[];
  loadWorldbook(name: string): Promise<WorldbookEntryLike[] | null>;
  getPresetNames(): string[];
  getCurrentPresetName(): string | null;
  selectPreset(name: string): Promise<boolean> | boolean;
  getConnectionProfiles(): ConnectionProfileView[];

  generatePlan(messages: PlannerMessage[], settings: GlobalSettings, signal: AbortSignal): Promise<string>;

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

  /** Optional host hooks used by SuiteRunner for checkpointing & native branching */
  getCurrentChatInfo?(): { chatId: string; messageCount: number; lastMessageId: number } | null;
  createBranchFromMessage?(mesId: number): Promise<string>;
  openChatByName?(chatName: string): Promise<void>;
  rewindToMessage?(mesId: number): Promise<void>;
  installAlertInterceptor?(onAlert: (message: string) => void): () => void;
}
