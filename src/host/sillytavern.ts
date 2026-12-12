import {
  DEFAULT_CHAT_STATE,
  DEFAULT_GLOBAL_SETTINGS,
  normalizeChatState,
  normalizeGlobalSettings,
} from '../core/settings';
import type {
  BoundWorldbookInfo,
  CharacterContext,
  ChatCoopState,
  ChatMessageView,
  ConnectionProfileView,
  CoopHostAdapter,
  GlobalSettings,
  PlannerMessage,
  WorldbookBindTag,
  WorldbookEntryLike,
} from '../core/types';
import { normalizeWorldbookEntries } from '../core/worldbook';

export const EXTENSION_KEY = 'yamada_coop';

interface STContext {
  chat?: any[];
  characters?: any[];
  characterId?: string | number;
  groupId?: string | null;
  name1?: string;
  name2?: string;
  chatId?: string;
  getCurrentChatId?: () => string | null | undefined;
  chatMetadata?: Record<string, any>;
  saveMetadata?: () => Promise<void>;
  saveMetadataDebounced?: () => void;
  extensionSettings?: Record<string, any>;
  saveSettingsDebounced?: () => void;
  eventSource?: {
    on: (event: string, cb: (...args: any[]) => void) => void;
    off?: (event: string, cb: (...args: any[]) => void) => void;
    removeListener?: (event: string, cb: (...args: any[]) => void) => void;
  };
  eventTypes?: Record<string, string>;
  generate?: (type?: string, options?: Record<string, any>, dryRun?: boolean) => Promise<any>;
  generateRaw?: (options: Record<string, any>) => Promise<string>;
  stopGeneration?: () => boolean;
  setExtensionPrompt?: (
    key: string,
    value: string,
    position: number,
    depth: number,
    scan?: boolean,
    role?: number,
  ) => void;
  executeSlashCommandsWithOptions?: (command: string, options?: Record<string, any>) => Promise<any>;
  getWorldInfoNames?: () => string[];
  loadWorldInfo?: (name: string) => Promise<any>;
  getPresetManager?: (apiId?: string) => {
    getAllPresets?: () => string[];
    getSelectedPresetName?: () => string;
    findPreset?: (name: string) => any;
    selectPreset?: (value: any) => Promise<void> | void;
  } | null;
  getRequestHeaders?: () => Record<string, string>;
  chatCompletionSettings?: Record<string, any>;
  powerUserSettings?: { persona_description?: string };
  substituteParams?: (content: string) => string;
  getChatCompletionModel?: (settings?: any) => string;
  ConnectionManagerRequestService?: {
    getSupportedProfiles?: () => any[];
    getProfile?: (profileId: string) => any;
    sendRequest?: (
      profileId: string,
      prompt: any,
      maxTokens: number,
      custom?: Record<string, any>,
      overridePayload?: Record<string, any>,
    ) => Promise<{ content?: string } | string>;
  };
}

export function getSTContext(): STContext | null {
  const st = (globalThis as any).SillyTavern;
  if (st && typeof st.getContext === 'function') {
    return st.getContext() as STContext;
  }
  return null;
}

type SendMessageAsUserFn = (
  messageText: string,
  messageBias?: string,
  insertAt?: number | null,
  compact?: boolean,
) => Promise<void>;

let cachedSendMessageAsUser: SendMessageAsUserFn | null | undefined;

async function resolveSendMessageAsUser(): Promise<SendMessageAsUserFn | null> {
  if (cachedSendMessageAsUser !== undefined) {
    return cachedSendMessageAsUser;
  }
  // Allow test/preview environments to inject a hook directly
  const customHook = (globalThis as any).__YAMADA_COOP_SEND_USER__;
  if (typeof customHook === 'function') {
    cachedSendMessageAsUser = customHook as SendMessageAsUserFn;
    return cachedSendMessageAsUser;
  }
  try {
    const scriptUrl = new URL('/script.js', window.location.origin).href;
    const mod = await import(/* @vite-ignore */ scriptUrl);
    cachedSendMessageAsUser = typeof mod?.sendMessageAsUser === 'function' ? mod.sendMessageAsUser : null;
  } catch {
    cachedSendMessageAsUser = null;
  }
  return cachedSendMessageAsUser ?? null;
}

function normalizeCustomChatCompletionsUrl(apiUrl: string): string {
  const trimmed = apiUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function formatDetailedError(err: unknown): string {
  const parts: string[] = [];
  let cur: any = err;
  let depth = 0;
  while (cur && depth < 5) {
    const msg =
      typeof cur === 'string'
        ? cur
        : typeof cur?.message === 'string'
          ? cur.message
          : typeof cur?.error?.message === 'string'
            ? cur.error.message
            : '';
    if (msg && !parts.includes(msg)) {
      parts.push(msg);
    }
    cur = cur?.cause;
    depth++;
  }
  return parts.join(' → ') || String(err);
}

let cachedWorldInfoMod: any | null | undefined;
async function resolveWorldInfoModule(): Promise<any | null> {
  if (cachedWorldInfoMod !== undefined) return cachedWorldInfoMod;
  try {
    const url = new URL('/scripts/world-info.js', window.location.origin).href;
    cachedWorldInfoMod = await import(/* @vite-ignore */ url);
  } catch {
    cachedWorldInfoMod = null;
  }
  return cachedWorldInfoMod;
}

export class SillyTavernHostAdapter implements CoopHostAdapter {
  private ctx(): STContext {
    const c = getSTContext();
    if (!c) {
      throw new Error('未检测到 SillyTavern 运行上下文');
    }
    return c;
  }

  readGlobalSettings(): GlobalSettings {
    const c = getSTContext();
    const raw = c?.extensionSettings?.[EXTENSION_KEY];
    return normalizeGlobalSettings(raw ?? DEFAULT_GLOBAL_SETTINGS);
  }

  writeGlobalSettings(next: GlobalSettings): GlobalSettings {
    const normalized = normalizeGlobalSettings(next);
    const c = getSTContext();
    if (c?.extensionSettings) {
      c.extensionSettings[EXTENSION_KEY] = normalized;
      c.saveSettingsDebounced?.();
    }
    return normalized;
  }

  readChatState(): ChatCoopState {
    const c = getSTContext();
    const raw = c?.chatMetadata?.[EXTENSION_KEY];
    const legacyGlobal = c?.extensionSettings?.[EXTENSION_KEY];
    return normalizeChatState(raw ?? DEFAULT_CHAT_STATE, legacyGlobal);
  }

  writeChatState(next: ChatCoopState): ChatCoopState {
    const normalized = normalizeChatState(next);
    const c = getSTContext();
    if (c?.chatMetadata) {
      c.chatMetadata[EXTENSION_KEY] = normalized;
      if (typeof c.saveMetadataDebounced === 'function') {
        c.saveMetadataDebounced();
      } else {
        void c.saveMetadata?.();
      }
    }
    return normalized;
  }

  onHostEvent(eventKey: string, handler: (...args: any[]) => void): () => void {
    const c = getSTContext();
    const eventName = c?.eventTypes?.[eventKey] ?? eventKey;
    if (!c?.eventSource || !eventName) return () => {};
    c.eventSource.on(eventName, handler);
    return () => {
      c.eventSource?.off?.(eventName, handler);
      c.eventSource?.removeListener?.(eventName, handler);
    };
  }

  getCharacterContext(): CharacterContext | null {
    const c = getSTContext();
    if (!c) return null;
    const chid = c.characterId;
    const hasChar = chid !== undefined && chid !== null && chid !== '';
    const hasGroup = Boolean(c.groupId);
    if (!hasChar && !hasGroup) return null;

    const charObj = hasChar && Array.isArray(c.characters) ? c.characters[Number(chid)] : null;
    const chatId =
      (typeof c.getCurrentChatId === 'function' ? c.getCurrentChatId() : c.chatId) ||
      `${c.groupId ?? chid ?? 'unknown'}`;

    const rawPersona = String(c.powerUserSettings?.persona_description ?? '').trim();
    const personaDescription =
      rawPersona && typeof c.substituteParams === 'function' ? c.substituteParams(rawPersona) : rawPersona;

    return {
      chatId: String(chatId),
      characterName: String(c.name2 || charObj?.name || (hasGroup ? '群聊' : '当前角色')),
      userName: String(c.name1 || '玩家'),
      personaDescription,
      description: String(charObj?.description ?? charObj?.data?.description ?? ''),
      personality: String(charObj?.personality ?? charObj?.data?.personality ?? ''),
      scenario: String(charObj?.scenario ?? charObj?.data?.scenario ?? ''),
    };
  }

  getRecentMessages(limit: number): ChatMessageView[] {
    const c = getSTContext();
    const chat = Array.isArray(c?.chat) ? c.chat : [];
    const safeLimit = Math.max(1, Math.min(200, limit));
    const start = Math.max(0, chat.length - safeLimit);
    const slice = chat.slice(start);

    return slice.map((m: any, idx: number) => {
      let role: 'user' | 'assistant' | 'system' = 'assistant';
      if (m?.is_system) role = 'system';
      else if (m?.is_user) role = 'user';
      return {
        id: start + idx,
        name: String(m?.name || (role === 'user' ? c?.name1 || '玩家' : c?.name2 || '角色')),
        role,
        message: String(m?.mes ?? m?.message ?? ''),
        isHidden: Boolean(m?.is_system && m?.extra?.isSmallSys),
      };
    });
  }

  getLatestVariables(): Record<string, unknown> | null {
    const c = getSTContext();
    const chat = Array.isArray(c?.chat) ? c.chat : [];
    for (let i = chat.length - 1; i >= 0; i--) {
      const msg = chat[i];
      if (!msg) continue;
      const swipeId = typeof msg.swipe_id === 'number' ? msg.swipe_id : 0;
      const vars = Array.isArray(msg.variables) ? msg.variables[swipeId] : msg.variables;
      if (vars && typeof vars === 'object') {
        return vars as Record<string, unknown>;
      }
    }
    const metaVars = c?.chatMetadata?.variables;
    if (metaVars && typeof metaVars === 'object') {
      return metaVars as Record<string, unknown>;
    }
    return null;
  }

  getWorldbookNames(): string[] {
    const c = getSTContext();
    if (typeof c?.getWorldInfoNames === 'function') {
      return c.getWorldInfoNames().filter(Boolean);
    }
    return [];
  }

  async getBoundWorldbooks(): Promise<BoundWorldbookInfo[]> {
    const c = getSTContext();
    if (!c) return [];

    const map = new Map<string, Set<WorldbookBindTag>>();
    const add = (name: unknown, tag: WorldbookBindTag) => {
      if (typeof name !== 'string') return;
      const trimmed = name.trim();
      if (!trimmed) return;
      if (!map.has(trimmed)) map.set(trimmed, new Set());
      map.get(trimmed)!.add(tag);
    };

    // 1. Chat-bound worldbook (chatMetadata.world_info)
    add(c.chatMetadata?.world_info, 'chat');

    // 2. Character primary worldbook
    const chid = c.characterId;
    const hasChar = chid !== undefined && chid !== null && chid !== '';
    const charObj = hasChar && Array.isArray(c.characters) ? c.characters[Number(chid)] : null;
    add(charObj?.data?.extensions?.world ?? charObj?.world, 'character');

    // 3. Character extra books & Global selected worldbooks via world-info.js
    const wiMod = await resolveWorldInfoModule();
    if (wiMod) {
      const charAvatar = typeof charObj?.avatar === 'string' ? charObj.avatar.replace(/\.[^/.]+$/, '') : '';
      const charLore = wiMod.world_info?.charLore;
      if (charAvatar && Array.isArray(charLore)) {
        const entry = charLore.find((item: any) => item?.name === charAvatar);
        if (Array.isArray(entry?.extraBooks)) {
          for (const b of entry.extraBooks) add(b, 'character_extra');
        }
      }
      const globalSelected = wiMod.selected_world_info ?? wiMod.world_info?.globalSelect;
      if (Array.isArray(globalSelected)) {
        for (const b of globalSelected) add(b, 'global');
      }
    }

    const available = new Set(this.getWorldbookNames());
    const out: BoundWorldbookInfo[] = [];
    for (const [name, tags] of map.entries()) {
      if (available.size === 0 || available.has(name)) {
        out.push({ name, tags: [...tags] });
      }
    }
    return out;
  }

  async loadWorldbook(name: string): Promise<WorldbookEntryLike[] | null> {
    const c = getSTContext();
    if (typeof c?.loadWorldInfo !== 'function') return null;
    const data = await c.loadWorldInfo(name);
    if (!data) return null;
    return normalizeWorldbookEntries(data);
  }

  getPresetNames(): string[] {
    const c = getSTContext();
    const pm = c?.getPresetManager?.('openai');
    const names = pm?.getAllPresets?.() ?? [];
    return [...new Set(names.filter(n => typeof n === 'string' && n.trim() && n !== 'in_use'))];
  }

  getCurrentPresetName(): string | null {
    const c = getSTContext();
    const pm = c?.getPresetManager?.('openai');
    const name = pm?.getSelectedPresetName?.();
    return name ? String(name) : null;
  }

  async selectPreset(name: string): Promise<boolean> {
    const c = getSTContext();
    const pm = c?.getPresetManager?.('openai');
    if (!pm?.findPreset || !pm?.selectPreset) return false;
    const value = pm.findPreset(name);
    if (value === undefined || value === null || value === '') return false;
    await pm.selectPreset(value);
    return true;
  }

  getConnectionProfiles(): ConnectionProfileView[] {
    const c = getSTContext();
    try {
      const profiles =
        c?.ConnectionManagerRequestService?.getSupportedProfiles?.() ??
        c?.extensionSettings?.connectionManager?.profiles ??
        [];
      if (!Array.isArray(profiles)) return [];
      return profiles
        .filter((p: any) => p && typeof p.id === 'string' && p.id)
        .map((p: any) => ({
          id: String(p.id),
          name: String(p.name || p.id),
          api: typeof p.api === 'string' ? p.api : undefined,
          model: typeof p.model === 'string' ? p.model : undefined,
        }));
    } catch {
      return [];
    }
  }

  async generatePlan(messages: PlannerMessage[], settings: GlobalSettings, signal: AbortSignal): Promise<string> {
    if (signal.aborted) {
      throw new Error('已取消生成');
    }

    const c = this.ctx();

    // Mode 1: SillyTavern Connection Manager Profile
    if (settings.plannerApiMode === 'profile') {
      const profileId = settings.connectionProfileId;
      if (!profileId) {
        throw new Error('已选择「Connection Profile」模式，但尚未选择任何 Profile。');
      }
      const svc = c.ConnectionManagerRequestService;
      if (!svc?.sendRequest) {
        throw new Error('当前酒馆未启用 Connection Manager，无法使用 Profile 模式。');
      }
      try {
        const prof = svc.getProfile?.(profileId);
        const isTextCompletion = prof?.mode === 'tc';
        const sampling = settings.plannerSampling;
        const useExistingPreset = settings.plannerPresetMode === 'existing';

        const overridePayload: Record<string, any> = {};
        if (!isTextCompletion && !prof?.model) {
          const fallbackModel = this.resolveFallbackModelForProfile(c, prof);
          if (fallbackModel) {
            overridePayload.model = fallbackModel;
          } else {
            throw new Error(
              '该 Connection Profile 未配置模型，请在酒馆 Connection Manager 中为该 Profile 选择一个模型。',
            );
          }
        }

        if (!useExistingPreset) {
          if (sampling.temperature !== null) overridePayload.temperature = sampling.temperature;
          if (sampling.topP !== null) overridePayload.top_p = sampling.topP;
          if (sampling.frequencyPenalty !== null) overridePayload.frequency_penalty = sampling.frequencyPenalty;
          if (sampling.presencePenalty !== null) overridePayload.presence_penalty = sampling.presencePenalty;
        }

        const runSend = () =>
          svc.sendRequest!(
            profileId,
            messages,
            Math.max(256, sampling.maxTokens || 2048),
            {
              stream: false,
              signal,
              extractData: true,
              includePreset: useExistingPreset,
              includeInstruct: isTextCompletion,
            },
            overridePayload,
          );

        let res: { content?: string } | string;
        if (useExistingPreset && settings.plannerPresetName && settings.plannerPresetName !== 'profile_default') {
          const prevPreset = this.getCurrentPresetName();
          const switched =
            prevPreset !== settings.plannerPresetName ? await this.selectPreset(settings.plannerPresetName) : false;
          try {
            res = await runSend();
          } finally {
            if (switched && prevPreset) {
              await this.selectPreset(prevPreset);
            }
          }
        } else {
          res = await runSend();
        }

        return typeof res === 'string' ? res : String(res?.content ?? '');
      } catch (err) {
        console.error('[YamadaCoop] Connection Profile request failed:', err, (err as any)?.cause);
        throw new Error(formatDetailedError(err));
      }
    }

    // Mode 2: Independent OpenAI-compatible HTTP endpoint
    if (settings.plannerApiMode === 'custom') {
      const url = normalizeCustomChatCompletionsUrl(settings.customApi.apiUrl);
      if (!url) throw new Error('请先填写独立 API 地址。');
      if (!settings.customApi.model) throw new Error('请先填写独立 API 模型名称。');

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (settings.customApi.apiKey) {
        headers.Authorization = `Bearer ${settings.customApi.apiKey}`;
      }
      const sampling = settings.plannerSampling;
      const bodyPayload: Record<string, any> = {
        model: settings.customApi.model,
        messages,
        max_tokens: sampling.maxTokens || 2048,
        stream: false,
      };
      if (sampling.temperature !== null) bodyPayload.temperature = sampling.temperature;
      if (sampling.topP !== null) bodyPayload.top_p = sampling.topP;
      if (sampling.frequencyPenalty !== null) bodyPayload.frequency_penalty = sampling.frequencyPenalty;
      if (sampling.presencePenalty !== null) bodyPayload.presence_penalty = sampling.presencePenalty;

      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        signal,
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`独立 API 请求失败 (${resp.status})${body ? `：${body.slice(0, 120)}` : ''}`);
      }
      const json: any = await resp.json();
      const content = json?.choices?.[0]?.message?.content ?? json?.content ?? '';
      return String(content);
    }

    // Mode 3: Default — SillyTavern current connection via generateRaw
    if (typeof c.generateRaw !== 'function') {
      throw new Error('当前酒馆上下文不支持 generateRaw。');
    }
    const systemPrompt = messages
      .filter(m => m.role === 'system')
      .map(m => m.content)
      .join('\n\n');
    const transcript = messages
      .filter(m => m.role !== 'system')
      .map(m => (m.role === 'user' ? `[玩家]\n${m.content}` : `[角色]\n${m.content}`))
      .join('\n\n');

    const result = await c.generateRaw({
      systemPrompt,
      prompt: transcript,
      trimNames: true,
    });
    return typeof result === 'string' ? result : String(result ?? '');
  }

  async sendUserMessageAndWaitReply(
    actionText: string,
    signal: AbortSignal,
    options?: {
      waitForMvu?: boolean;
      mvuWaitTimeoutSec?: number;
      onWaitingMvu?: () => void;
      retryReplyOnly?: boolean;
    },
  ): Promise<void> {
    if (signal.aborted) return;
    const c = this.ctx();

    // Arm async MVU event listeners BEFORE generating so we never miss a fast update
    const waitForMvu = Boolean(options?.waitForMvu);
    const mvuTimeoutMs = Math.max(5, options?.mvuWaitTimeoutSec ?? 45) * 1000;
    let mvuStarted = false;
    let mvuEnded = false;
    let mvuZodEnded = false;
    let resolveMvuEnded: (() => void) | null = null;

    const onMvuStart = () => {
      mvuStarted = true;
      mvuEnded = false;
      mvuZodEnded = false;
    };
    const onMvuEnd = () => {
      mvuEnded = true;
      resolveMvuEnded?.();
    };
    const onMvuZodEnd = () => {
      mvuEnded = true;
      mvuZodEnded = true;
      resolveMvuEnded?.();
    };

    const offStart = waitForMvu ? this.onHostEvent('mag_variable_update_started', onMvuStart) : () => {};
    const offEnd = waitForMvu ? this.onHostEvent('mag_variable_update_ended', onMvuEnd) : () => {};
    const offZodEnd = waitForMvu ? this.onHostEvent('mag_variable_update_ended_for_zod', onMvuZodEnd) : () => {};

    // Preserve any unrelated draft text in #send_textarea while calling Generate('normal')
    const textarea = document.getElementById('send_textarea') as HTMLTextAreaElement | null;
    const savedDraft = textarea ? textarea.value : null;
    if (textarea && savedDraft) {
      textarea.value = '';
    }

    const onAbort = () => {
      try {
        c.stopGeneration?.();
      } catch {
        // ignore
      }
      resolveMvuEnded?.();
    };
    signal.addEventListener('abort', onAbort, { once: true });

    try {
      // On character-reply retry, skip re-sending the user message so we never duplicate player floors
      if (!options?.retryReplyOnly) {
        const sendFn = await resolveSendMessageAsUser();
        if (sendFn) {
          await sendFn(actionText, '');
        } else if (typeof c.executeSlashCommandsWithOptions === 'function') {
          await c.executeSlashCommandsWithOptions(`/send ${actionText}`, { handleParserErrors: false });
        } else {
          throw new Error('无法发送用户消息：未找到 sendMessageAsUser 或 slash command 接口。');
        }
      }

      if (signal.aborted) return;

      const chatBeforeReply = Array.isArray(c.chat) ? c.chat.length : 0;

      if (typeof c.generate === 'function') {
        await c.generate('normal');
      } else if (typeof c.executeSlashCommandsWithOptions === 'function') {
        await c.executeSlashCommandsWithOptions('/trigger await=true');
      } else {
        throw new Error('无法触发角色回复：未找到 generate 接口。');
      }

      if (signal.aborted) return;

      // Verify that SillyTavern actually produced a new non-empty assistant reply
      const chatAfterReply = Array.isArray(c.chat) ? c.chat : [];
      const lastMsg = chatAfterReply.at(-1);
      const gotNewAssistantReply =
        chatAfterReply.length > chatBeforeReply &&
        lastMsg &&
        !lastMsg.is_user &&
        String(lastMsg.mes ?? lastMsg.message ?? '').trim().length > 0;
      if (!gotNewAssistantReply) {
        throw new Error('角色未生成有效回复（可能被 API 报错、限流或扩展拦截），已停止后续轮次。');
      }

      if (waitForMvu && !signal.aborted) {
        await this.waitForAsyncMvu(
          () => ({ started: mvuStarted, ended: mvuEnded, zodEnded: mvuZodEnded }),
          cb => {
            resolveMvuEnded = cb;
          },
          mvuTimeoutMs,
          signal,
          options?.onWaitingMvu,
        );
      }
    } finally {
      offStart();
      offEnd();
      offZodEnd();
      signal.removeEventListener('abort', onAbort);
      if (textarea && savedDraft !== null && textarea.value === '') {
        textarea.value = savedDraft;
      }
    }
  }

  private async waitForAsyncMvu(
    getState: () => { started: boolean; ended: boolean; zodEnded: boolean },
    setResolver: (cb: (() => void) | null) => void,
    timeoutMs: number,
    signal: AbortSignal,
    onWaiting?: () => void,
  ): Promise<void> {
    const mvuGlobal = (globalThis as any).Mvu;
    const isExtraRunning = () => Boolean(mvuGlobal?.isDuringExtraAnalysis?.());
    const hasMvu = Boolean(mvuGlobal);

    if (!hasMvu && !getState().started) return;

    const sleep = (ms: number) =>
      new Promise<void>(resolve => {
        if (signal.aborted) return resolve();
        const t = setTimeout(resolve, ms);
        const onA = () => {
          clearTimeout(t);
          resolve();
        };
        signal.addEventListener('abort', onA, { once: true });
      });

    await sleep(350);
    if (signal.aborted) return;

    let sawExtra = isExtraRunning();
    if (!getState().started && !sawExtra) {
      await sleep(900);
      if (signal.aborted) return;
      sawExtra = isExtraRunning();
      if (!getState().started && !sawExtra) return;
    }

    onWaiting?.();
    const deadline = Date.now() + timeoutMs;
    let extraFinishedAt: number | null = null;

    while (!signal.aborted && Date.now() < deadline) {
      const runningExtra = isExtraRunning();
      if (runningExtra) {
        sawExtra = true;
        extraFinishedAt = null;
      } else if (sawExtra && extraFinishedAt === null) {
        extraFinishedAt = Date.now();
      }

      const st = getState();
      if (st.zodEnded && !runningExtra) {
        await sleep(150);
        if (!isExtraRunning()) return;
      } else if (st.ended && !runningExtra) {
        // Give zod post-handler a short window to finish committing variables
        await sleep(400);
        if (!isExtraRunning()) return;
      } else if (
        sawExtra &&
        !runningExtra &&
        !st.started &&
        extraFinishedAt !== null &&
        Date.now() - extraFinishedAt > 1500
      ) {
        // Extra analysis finished (or failed) without emitting VARIABLE_UPDATE_STARTED — don't stall until 45s timeout!
        return;
      }

      await new Promise<void>(resolve => {
        const remaining = Math.max(100, Math.min(400, deadline - Date.now()));
        const timer = setTimeout(() => {
          setResolver(null);
          resolve();
        }, remaining);
        setResolver(() => {
          clearTimeout(timer);
          setResolver(null);
          resolve();
        });
      });
    }
  }

  private resolveFallbackModelForProfile(c: STContext, prof: any): string {
    const oai = c.chatCompletionSettings;
    const api = String(prof?.api || '').toLowerCase();
    const keyMap: Record<string, string> = {
      openai: 'openai_model',
      claude: 'claude_model',
      makersuite: 'google_model',
      google: 'google_model',
      vertexai: 'vertexai_model',
      openrouter: 'openrouter_model',
      deepseek: 'deepseek_model',
      custom: 'custom_model',
      mistralai: 'mistralai_model',
      groq: 'groq_model',
      xai: 'xai_model',
      siliconflow: 'siliconflow_model',
      moonshot: 'moonshot_model',
      cohere: 'cohere_model',
      perplexity: 'perplexity_model',
      fireworks: 'fireworks_model',
      zai: 'zai_model',
      minimax: 'minimax_model',
    };
    const mappedKey = keyMap[api];
    if (oai && mappedKey && typeof oai[mappedKey] === 'string' && oai[mappedKey].trim()) {
      return oai[mappedKey].trim();
    }
    if (oai && api && typeof oai[`${api}_model`] === 'string' && oai[`${api}_model`].trim()) {
      return oai[`${api}_model`].trim();
    }
    if (typeof c.getChatCompletionModel === 'function') {
      const m = c.getChatCompletionModel();
      if (typeof m === 'string' && m.trim()) return m.trim();
    }
    return '';
  }

  stopGeneration(): void {
    const c = getSTContext();
    c?.stopGeneration?.();
  }

  async testPlannerConnection(settings: GlobalSettings): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const reply = await this.generatePlan(
        [
          { role: 'system', content: 'You are a connection test. Reply briefly with OK.' },
          { role: 'user', content: 'ping' },
        ],
        settings,
        controller.signal,
      );
      return reply.trim().slice(0, 80) || '(空回复)';
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Calls SillyTavern's native /api/extensions/update endpoint to git-pull YamadaCoop.
   * Detects the installed folder name from import.meta.url and supports both user-local and global installs.
   */
  async updateSelfExtension(): Promise<{ isUpToDate: boolean; shortCommitHash?: string }> {
    const c = this.ctx();
    const headers =
      typeof c.getRequestHeaders === 'function' ? c.getRequestHeaders() : { 'Content-Type': 'application/json' };

    let extensionName = 'YamadaCoop';
    try {
      const urlPath = decodeURIComponent(new URL(import.meta.url).pathname);
      const m = urlPath.match(/\/scripts\/extensions\/third-party\/([^/]+)\//);
      if (m?.[1]) extensionName = m[1];
    } catch {
      // Fallback to default folder name
    }

    const attempt = async (isGlobal: boolean) => {
      const resp = await fetch('/api/extensions/update', {
        method: 'POST',
        headers,
        body: JSON.stringify({ extensionName, global: isGlobal }),
      });
      return resp;
    };

    // Try user-local install first; if not found (404), retry as global install
    let resp = await attempt(false);
    if (resp.status === 404) {
      resp = await attempt(true);
    }

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(text || `更新失败 (HTTP ${resp.status})`);
    }

    const data: any = await resp.json();
    return {
      isUpToDate: Boolean(data?.isUpToDate),
      shortCommitHash: typeof data?.shortCommitHash === 'string' ? data.shortCommitHash : undefined,
    };
  }

  getCurrentChatInfo(): { chatId: string; messageCount: number; lastMessageId: number } | null {
    const c = getSTContext();
    if (!c) return null;
    const rawId = (typeof c.getCurrentChatId === 'function' ? c.getCurrentChatId() : c.chatId) || '';
    const chatId = String(rawId)
      .replace(/\.jsonl$/i, '')
      .trim();
    if (!chatId) return null;
    const chat = Array.isArray(c.chat) ? c.chat : [];
    return {
      chatId,
      messageCount: chat.length,
      lastMessageId: chat.length - 1,
    };
  }

  async createBranchFromMessage(mesId: number): Promise<string> {
    const url = new URL('/scripts/bookmarks.js', window.location.origin).href;
    const mod = await import(/* @vite-ignore */ url);
    if (typeof mod?.createBranch !== 'function') {
      throw new Error('当前酒馆未暴露 createBranch 接口。');
    }
    const branchName = await mod.createBranch(mesId);
    if (!branchName || typeof branchName !== 'string') {
      throw new Error(`无法在楼层 #${mesId} 创建原生分支聊天。`);
    }
    return branchName;
  }

  async openChatByName(chatName: string): Promise<void> {
    const c = this.ctx();
    const cleanName = chatName.replace(/\.jsonl$/i, '').trim();
    if (!cleanName) throw new Error('目标聊天名称为空。');

    if (c.groupId) {
      const groupUrl = new URL('/scripts/group-chats.js', window.location.origin).href;
      const groupMod = await import(/* @vite-ignore */ groupUrl);
      if (typeof groupMod?.openGroupChat !== 'function') {
        throw new Error('当前酒馆未暴露 openGroupChat 接口。');
      }
      await groupMod.openGroupChat(c.groupId, cleanName);
    } else {
      const scriptUrl = new URL('/script.js', window.location.origin).href;
      const scriptMod = await import(/* @vite-ignore */ scriptUrl);
      if (typeof scriptMod?.openCharacterChat !== 'function') {
        throw new Error('当前酒馆未暴露 openCharacterChat 接口。');
      }
      await scriptMod.openCharacterChat(cleanName);
    }

    await new Promise(resolve => setTimeout(resolve, 350));
  }

  async rewindToMessage(mesId: number): Promise<void> {
    const c = this.ctx();
    const chat = Array.isArray(c.chat) ? c.chat : [];
    if (mesId >= chat.length - 1) return;
    if (typeof c.executeSlashCommandsWithOptions !== 'function') {
      throw new Error('当前酒馆不支持 slash command，无法原地回退楼层。');
    }
    await c.executeSlashCommandsWithOptions(`/cut ${mesId + 1}-${chat.length - 1}`, {
      handleParserErrors: false,
    });
    await new Promise(resolve => setTimeout(resolve, 300));
  }

  installAlertInterceptor(onAlert: (message: string) => void): () => void {
    if (typeof window === 'undefined' || typeof window.alert !== 'function') {
      return () => {};
    }
    const originalAlert = window.alert;
    window.alert = (msg?: unknown) => {
      onAlert(String(msg ?? ''));
    };
    return () => {
      window.alert = originalAlert;
    };
  }
}

export function notifyToast(message: string, kind: 'info' | 'success' | 'error' = 'info'): void {
  const toastr = (globalThis as any).toastr;
  if (toastr && typeof toastr[kind] === 'function') {
    toastr[kind](message, 'YamadaCoop');
  } else if (kind === 'error') {
    console.error(`[YamadaCoop] ${message}`);
  } else {
    console.info(`[YamadaCoop] ${message}`);
  }
}
