export type PlannerApiMode = 'tavern' | 'profile' | 'custom';
export type ContextRoleFilter = 'all' | 'dialog' | 'assistant_only';
export type RegexExtractMode = 'full_match' | 'group1';
export type RegexNoMatchBehavior = 'fallback_original' | 'skip_message';

export interface CustomApiSettings {
  apiUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  temperature: number;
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
  /** Include character card description/personality/scenario in context */
  includeCharCard: boolean;
}

/** Map of worldbookName -> selected entry keys (uid string or entry name) */
export type SelectedEntriesMap = Record<string, string[]>;

export interface GlobalSettings {
  enabled: boolean;
  plannerApiMode: PlannerApiMode;
  connectionProfileId: string;
  customApi: CustomApiSettings;
  replyPreset: string;
  defaultRounds: number;
  roundDelaySec: number;
  loreBudgetChars: number;
  defaultTask: string;
  stopRegex: string;
  contextFilter: ContextFilterSettings;
  promptTemplates: PromptTemplateSettings;
  /** Selected specific worldbook entries visible to the planner */
  selectedEntries: SelectedEntriesMap;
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
  description: string;
  personality: string;
  scenario: string;
}

export type RunnerPhase =
  | 'idle'
  | 'planning'
  | 'sending_user'
  | 'waiting_reply'
  | 'cooldown'
  | 'stopping'
  | 'error';

export interface RunnerSnapshot {
  busy: boolean;
  phase: RunnerPhase;
  currentRound: number;
  totalRounds: number;
  statusText: string;
  lastError: string | null;
  lastPlannedAction: string;
  matchedStopRegex: boolean;
}

export interface PlannerMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CoopHostAdapter {
  getCharacterContext(): CharacterContext | null;
  getRecentMessages(limit: number): ChatMessageView[];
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

  setTemporaryPrompt(content: string): void;
  clearTemporaryPrompt(): void;

  sendUserMessageAndWaitReply(
    actionText: string,
    signal: AbortSignal,
  ): Promise<void>;

  stopGeneration(): void;
}
