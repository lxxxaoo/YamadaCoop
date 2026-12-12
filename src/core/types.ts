export type PlannerApiMode = 'tavern' | 'profile' | 'custom';

export interface CustomApiSettings {
  apiUrl: string;
  apiKey: string;
  model: string;
}

export interface GlobalSettings {
  enabled: boolean;
  /** How the player-action planner calls the LLM */
  plannerApiMode: PlannerApiMode;
  /** SillyTavern Connection Manager profile ID (when plannerApiMode === 'profile') */
  connectionProfileId: string;
  /** Independent OpenAI-compatible endpoint (when plannerApiMode === 'custom') */
  customApi: CustomApiSettings;
  /** Optional preset name to switch to during character reply ('in_use' = keep current) */
  replyPreset: string;
  /** Default rounds for auto-play (1-50) */
  defaultRounds: number;
  /** Number of recent chat messages fed to planner & worldbook scan */
  historyWindow: number;
  /** Max characters of extra worldbook lore injected */
  loreBudgetChars: number;
  /** Default play direction when chat has no chat-specific direction */
  defaultDirection: string;
  /** Optional player persona / style instructions for the planner */
  playerStyle: string;
  /** Default independent worldbooks */
  worldbooks: string[];
  /** Show floating launcher button */
  showFloatingBall: boolean;
  /** Floating launcher bottom offset (px) */
  ballBottom: number;
  /** Floating launcher right offset (px) */
  ballRight: number;
}

/** Per-chat persisted co-op session state (stored in chat_metadata) */
export interface ChatCoopState {
  direction: string;
  playerStyle: string;
  worldbooks: string[];
  useCustomWorldbooks: boolean;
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
}

export interface PlannerMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Host adapter contract implemented by SillyTavern (or future hosts like Tavern Helper).
 */
export interface CoopHostAdapter {
  getCharacterContext(): CharacterContext | null;
  getRecentMessages(limit: number): ChatMessageView[];
  getWorldbookNames(): string[];
  loadWorldbook(name: string): Promise<WorldbookEntryLike[] | null>;
  getPresetNames(): string[];
  getCurrentPresetName(): string | null;
  selectPreset(name: string): Promise<boolean> | boolean;
  getConnectionProfiles(): ConnectionProfileView[];

  /** Call LLM to plan the next player action */
  generatePlan(
    messages: PlannerMessage[],
    settings: GlobalSettings,
    signal: AbortSignal,
  ): Promise<string>;

  /** Inject temporary prompt for the upcoming character reply (cleared after reply) */
  setTemporaryPrompt(content: string): void;
  clearTemporaryPrompt(): void;

  /** Send player action as user message & trigger SillyTavern's native character reply */
  sendUserMessageAndWaitReply(
    actionText: string,
    signal: AbortSignal,
  ): Promise<void>;

  /** Abort any in-flight host generation */
  stopGeneration(): void;
}
