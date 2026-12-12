import type { ChatCoopState, GlobalSettings, PlannerApiMode } from './types';

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
  enabled: true,
  plannerApiMode: 'tavern',
  connectionProfileId: '',
  customApi: {
    apiUrl: '',
    apiKey: '',
    model: '',
  },
  replyPreset: 'in_use',
  defaultRounds: 3,
  historyWindow: 20,
  loreBudgetChars: 6000,
  defaultDirection: '',
  playerStyle: '',
  worldbooks: [],
  showFloatingBall: true,
  ballBottom: 24,
  ballRight: 20,
};

export const DEFAULT_CHAT_STATE: ChatCoopState = {
  direction: '',
  playerStyle: '',
  worldbooks: [],
  useCustomWorldbooks: false,
};

const VALID_MODES: ReadonlySet<string> = new Set<PlannerApiMode>(['tavern', 'profile', 'custom']);

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function uniqueStrings(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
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
    },
    replyPreset: typeof src.replyPreset === 'string' && src.replyPreset.trim()
      ? src.replyPreset.trim()
      : 'in_use',
    defaultRounds: clampInt(src.defaultRounds, 1, 50, DEFAULT_GLOBAL_SETTINGS.defaultRounds),
    historyWindow: clampInt(src.historyWindow, 4, 60, DEFAULT_GLOBAL_SETTINGS.historyWindow),
    loreBudgetChars: clampInt(src.loreBudgetChars, 500, 24000, DEFAULT_GLOBAL_SETTINGS.loreBudgetChars),
    defaultDirection: typeof src.defaultDirection === 'string' ? src.defaultDirection : '',
    playerStyle: typeof src.playerStyle === 'string' ? src.playerStyle : '',
    worldbooks: uniqueStrings(src.worldbooks),
    showFloatingBall: typeof src.showFloatingBall === 'boolean'
      ? src.showFloatingBall
      : DEFAULT_GLOBAL_SETTINGS.showFloatingBall,
    ballBottom: clampInt(src.ballBottom, 12, 600, DEFAULT_GLOBAL_SETTINGS.ballBottom),
    ballRight: clampInt(src.ballRight, 12, 600, DEFAULT_GLOBAL_SETTINGS.ballRight),
  };
}

export function normalizeChatState(raw: Partial<ChatCoopState> | null | undefined): ChatCoopState {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    direction: typeof src.direction === 'string' ? src.direction : '',
    playerStyle: typeof src.playerStyle === 'string' ? src.playerStyle : '',
    worldbooks: uniqueStrings(src.worldbooks),
    useCustomWorldbooks: Boolean(src.useCustomWorldbooks),
  };
}

export interface EffectiveCoopConfig {
  direction: string;
  playerStyle: string;
  worldbooks: string[];
}

export function resolveEffectiveConfig(
  globalSettings: GlobalSettings,
  chatState: ChatCoopState,
): EffectiveCoopConfig {
  return {
    direction: chatState.direction.trim() || globalSettings.defaultDirection.trim(),
    playerStyle: chatState.playerStyle.trim() || globalSettings.playerStyle.trim(),
    worldbooks: chatState.useCustomWorldbooks ? chatState.worldbooks : globalSettings.worldbooks,
  };
}
