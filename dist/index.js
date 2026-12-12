// src/core/planner.ts
function buildPlannerMessages(input) {
  const { character, recentMessages, direction, playerStyle, loreText } = input;
  const userName = character.userName || "\u73A9\u5BB6";
  const charName = character.characterName || "\u89D2\u8272";
  const systemParts = [
    `\u4F60\u662F\u4EE3\u73A9\u52A9\u624B\uFF0C\u73B0\u5728\u53EA\u626E\u6F14\u73A9\u5BB6\u300C${userName}\u300D\uFF0C\u4E0D\u8981\u4EE3\u66FF\u300C${charName}\u300D\u6216\u4EFB\u4F55 NPC \u884C\u52A8\u3001\u8BF4\u8BDD\u6216\u51B3\u5B9A\u7ED3\u679C\u3002`,
    "\u8BF7\u6839\u636E\u5F53\u524D\u5267\u60C5\u8FDB\u5C55\uFF0C\u81EA\u7136\u3001\u5177\u4F53\u5730\u51B3\u5B9A\u73A9\u5BB6\u4E0B\u4E00\u6B65\u7684\u8A00\u884C\u4E0E\u52A8\u4F5C\uFF0C\u63A8\u52A8\u5267\u60C5\u5411\u524D\u53D1\u5C55\u3002",
    "\u8F93\u51FA\u8981\u6C42\uFF1A\u53EA\u8F93\u51FA\u5C06\u8981\u76F4\u63A5\u53D1\u9001\u7ED9\u89D2\u8272\u7684\u4E00\u6BB5\u73A9\u5BB6\u884C\u52A8\u6B63\u6587\uFF1B\u4E0D\u8981\u5199\u89E3\u91CA\u3001\u4E0D\u8981\u52A0\u5F15\u53F7\u5305\u88F9\u6574\u6BB5\u3001\u4E0D\u8981\u52A0\u201C\u73A9\u5BB6\uFF1A\u201D\u6216\u89D2\u8272\u540D\u524D\u7F00\u3001\u4E0D\u8981\u8F93\u51FA\u601D\u8003\u8FC7\u7A0B\u3002"
  ];
  if (direction.trim()) {
    systemParts.push(`\u672C\u6B21\u966A\u73A9\u65B9\u5411\uFF1A
${direction.trim()}`);
  }
  if (playerStyle.trim()) {
    systemParts.push(`\u73A9\u5BB6\u4EBA\u8BBE\u4E0E\u884C\u6587\u98CE\u683C\uFF1A
${playerStyle.trim()}`);
  }
  const contextParts = [];
  if (character.description.trim()) {
    contextParts.push(`\u3010\u89D2\u8272\u8BBE\u5B9A\uFF1A${charName}\u3011
${character.description.trim()}`);
  }
  if (character.personality.trim()) {
    contextParts.push(`\u3010\u89D2\u8272\u6027\u683C\u3011
${character.personality.trim()}`);
  }
  if (character.scenario.trim()) {
    contextParts.push(`\u3010\u5F53\u524D\u573A\u666F\u3011
${character.scenario.trim()}`);
  }
  if (loreText.trim()) {
    contextParts.push(`\u3010\u72EC\u7ACB\u4E16\u754C\u4E66\u53C2\u8003\u3011
${loreText.trim()}`);
  }
  const messages = [
    { role: "system", content: systemParts.join("\n\n") }
  ];
  if (contextParts.length > 0) {
    messages.push({ role: "system", content: contextParts.join("\n\n") });
  }
  for (const msg of recentMessages) {
    if (msg.isHidden) continue;
    const text = msg.message.trim();
    if (!text) continue;
    if (msg.role === "user") {
      messages.push({ role: "user", content: text });
    } else if (msg.role === "assistant") {
      messages.push({ role: "assistant", content: text });
    } else {
      messages.push({ role: "system", content: text });
    }
  }
  messages.push({
    role: "user",
    content: `\u8BF7\u76F4\u63A5\u8F93\u51FA\u300C${userName}\u300D\u63A5\u4E0B\u6765\u7684\u4E0B\u4E00\u6B65\u884C\u52A8\u6B63\u6587\u3002`
  });
  return messages;
}
function buildReplyInjection(direction, loreText) {
  const parts = [];
  if (direction.trim()) {
    parts.push(`[YamadaCoop \u966A\u73A9\u65B9\u5411]
${direction.trim()}`);
  }
  if (loreText.trim()) {
    parts.push(`[YamadaCoop \u72EC\u7ACB\u4E16\u754C\u4E66]
${loreText.trim()}`);
  }
  return parts.join("\n\n");
}
function sanitizePlannedAction(raw, userName = "") {
  let text = String(raw ?? "").trim();
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (text.startsWith("```") && text.endsWith("```")) {
    text = text.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "").trim();
  }
  const escapedUser = userName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const prefixPattern = escapedUser ? new RegExp(`^(?:\u73A9\u5BB6|User|Player|${escapedUser})\\s*[:\uFF1A]\\s*`, "i") : /^(?:玩家|User|Player)\s*[:：]\s*/i;
  text = text.replace(prefixPattern, "").trim();
  return text;
}

// src/core/settings.ts
var DEFAULT_GLOBAL_SETTINGS = {
  enabled: true,
  plannerApiMode: "tavern",
  connectionProfileId: "",
  customApi: {
    apiUrl: "",
    apiKey: "",
    model: ""
  },
  replyPreset: "in_use",
  defaultRounds: 3,
  historyWindow: 20,
  loreBudgetChars: 6e3,
  defaultDirection: "",
  playerStyle: "",
  worldbooks: [],
  showFloatingBall: true,
  ballBottom: 24,
  ballRight: 20
};
var DEFAULT_CHAT_STATE = {
  direction: "",
  playerStyle: "",
  worldbooks: [],
  useCustomWorldbooks: false
};
var VALID_MODES = /* @__PURE__ */ new Set(["tavern", "profile", "custom"]);
function clampInt(value, min, max, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}
function uniqueStrings(list) {
  if (!Array.isArray(list)) return [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}
function normalizeGlobalSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const custom = src.customApi && typeof src.customApi === "object" ? src.customApi : {};
  const mode = typeof src.plannerApiMode === "string" && VALID_MODES.has(src.plannerApiMode) ? src.plannerApiMode : DEFAULT_GLOBAL_SETTINGS.plannerApiMode;
  return {
    enabled: typeof src.enabled === "boolean" ? src.enabled : DEFAULT_GLOBAL_SETTINGS.enabled,
    plannerApiMode: mode,
    connectionProfileId: typeof src.connectionProfileId === "string" ? src.connectionProfileId.trim() : "",
    customApi: {
      apiUrl: typeof custom.apiUrl === "string" ? custom.apiUrl.trim() : "",
      apiKey: typeof custom.apiKey === "string" ? custom.apiKey : "",
      model: typeof custom.model === "string" ? custom.model.trim() : ""
    },
    replyPreset: typeof src.replyPreset === "string" && src.replyPreset.trim() ? src.replyPreset.trim() : "in_use",
    defaultRounds: clampInt(src.defaultRounds, 1, 50, DEFAULT_GLOBAL_SETTINGS.defaultRounds),
    historyWindow: clampInt(src.historyWindow, 4, 60, DEFAULT_GLOBAL_SETTINGS.historyWindow),
    loreBudgetChars: clampInt(src.loreBudgetChars, 500, 24e3, DEFAULT_GLOBAL_SETTINGS.loreBudgetChars),
    defaultDirection: typeof src.defaultDirection === "string" ? src.defaultDirection : "",
    playerStyle: typeof src.playerStyle === "string" ? src.playerStyle : "",
    worldbooks: uniqueStrings(src.worldbooks),
    showFloatingBall: typeof src.showFloatingBall === "boolean" ? src.showFloatingBall : DEFAULT_GLOBAL_SETTINGS.showFloatingBall,
    ballBottom: clampInt(src.ballBottom, 12, 600, DEFAULT_GLOBAL_SETTINGS.ballBottom),
    ballRight: clampInt(src.ballRight, 12, 600, DEFAULT_GLOBAL_SETTINGS.ballRight)
  };
}
function normalizeChatState(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    direction: typeof src.direction === "string" ? src.direction : "",
    playerStyle: typeof src.playerStyle === "string" ? src.playerStyle : "",
    worldbooks: uniqueStrings(src.worldbooks),
    useCustomWorldbooks: Boolean(src.useCustomWorldbooks)
  };
}
function resolveEffectiveConfig(globalSettings, chatState) {
  return {
    direction: chatState.direction.trim() || globalSettings.defaultDirection.trim(),
    playerStyle: chatState.playerStyle.trim() || globalSettings.playerStyle.trim(),
    worldbooks: chatState.useCustomWorldbooks ? chatState.worldbooks : globalSettings.worldbooks
  };
}

// src/core/worldbook.ts
function parsePattern(key) {
  if (key instanceof RegExp) {
    return new RegExp(key.source, key.flags.replace(/g/g, ""));
  }
  const trimmed = key.trim();
  if (trimmed.length >= 3 && trimmed.startsWith("/")) {
    const lastSlash = trimmed.lastIndexOf("/");
    if (lastSlash > 0) {
      const source = trimmed.slice(1, lastSlash);
      const flags = trimmed.slice(lastSlash + 1).replace(/g/g, "");
      if (/^[imsuxdv]*$/.test(flags)) {
        try {
          return new RegExp(source, flags);
        } catch {
        }
      }
    }
  }
  return trimmed;
}
function keyMatches(scanText, scanLower, rawKey) {
  const pattern = parsePattern(rawKey);
  if (pattern instanceof RegExp) {
    return pattern.test(scanText);
  }
  if (!pattern) return false;
  return scanLower.includes(pattern.toLocaleLowerCase());
}
function resolveSecondaryLogic(entry) {
  const raw = entry.strategy?.keys_secondary?.logic ?? entry.selectiveLogic;
  if (raw === "and_all" || raw === 3) return "and_all";
  if (raw === "not_all" || raw === 1) return "not_all";
  if (raw === "not_any" || raw === 2) return "not_any";
  return "and_any";
}
function isEntryActive(entry, scanText) {
  if (!entry || typeof entry !== "object") return false;
  if (entry.enabled === false || entry.disable === true) return false;
  const content = typeof entry.content === "string" ? entry.content.trim() : "";
  if (!content) return false;
  if (entry.constant === true || entry.strategy?.type === "constant") {
    return true;
  }
  const primaryKeys = entry.strategy?.keys ?? entry.key ?? entry.keys ?? [];
  if (!Array.isArray(primaryKeys) || primaryKeys.length === 0) {
    return false;
  }
  const scanLower = scanText.toLocaleLowerCase();
  const primaryHit = primaryKeys.some((k) => keyMatches(scanText, scanLower, k));
  if (!primaryHit) return false;
  const secondaryKeys = entry.strategy?.keys_secondary?.keys ?? entry.keysecondary ?? [];
  if (!Array.isArray(secondaryKeys) || secondaryKeys.length === 0) {
    return true;
  }
  if (entry.selective === false && !entry.strategy?.keys_secondary?.keys?.length) {
    return true;
  }
  const matches = secondaryKeys.map((k) => keyMatches(scanText, scanLower, k));
  const logic = resolveSecondaryLogic(entry);
  if (logic === "and_all") return matches.every(Boolean);
  if (logic === "not_all") return matches.some((m) => !m);
  if (logic === "not_any") return matches.every((m) => !m);
  return matches.some(Boolean);
}
function normalizeWorldbookEntries(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") {
    const entries = raw.entries;
    if (Array.isArray(entries)) return entries;
    if (entries && typeof entries === "object") {
      return Object.values(entries);
    }
  }
  return [];
}
function buildWorldbookLore(books, scanText, budgetChars = 6e3) {
  const chunks = [];
  let used = 0;
  let matchedCount = 0;
  let truncated = false;
  for (const book of books) {
    const entries = normalizeWorldbookEntries(book.entries);
    for (const entry of entries) {
      if (!isEntryActive(entry, scanText)) continue;
      const title = (entry.comment || entry.name || book.name || "\u4E16\u754C\u4E66").trim();
      const body = (entry.content ?? "").trim();
      const block = `\u3010${title}\u3011
${body}`;
      const separator = chunks.length > 0 ? 2 : 0;
      if (budgetChars > 0 && used + separator + block.length > budgetChars) {
        const remaining = budgetChars - used - separator;
        if (remaining > 60) {
          chunks.push(`${block.slice(0, remaining - 1)}\u2026`);
          matchedCount++;
        }
        truncated = true;
        return { text: chunks.join("\n\n"), matchedCount, truncated };
      }
      chunks.push(block);
      used += separator + block.length;
      matchedCount++;
    }
  }
  return { text: chunks.join("\n\n"), matchedCount, truncated };
}

// src/core/runner.ts
var CoopRunner = class {
  constructor(host) {
    this.host = host;
  }
  snapshot = {
    busy: false,
    phase: "idle",
    currentRound: 0,
    totalRounds: 0,
    statusText: "\u5C31\u7EEA",
    lastError: null,
    lastPlannedAction: ""
  };
  listeners = /* @__PURE__ */ new Set();
  abortController = null;
  stopRequested = false;
  getSnapshot() {
    return { ...this.snapshot };
  }
  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }
  emit(patch) {
    this.snapshot = { ...this.snapshot, ...patch };
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
  stop() {
    if (!this.snapshot.busy) return;
    this.stopRequested = true;
    this.emit({ phase: "stopping", statusText: "\u6B63\u5728\u505C\u6B62\u2026" });
    this.abortController?.abort();
    try {
      this.host.stopGeneration();
    } catch {
    }
  }
  async loadSelectedWorldbooks(names) {
    if (names.length === 0) return [];
    const results = await Promise.all(
      names.map(async (name) => {
        try {
          const entries = await this.host.loadWorldbook(name);
          return entries ? { name, entries } : null;
        } catch {
          return null;
        }
      })
    );
    return results.filter((item) => item !== null);
  }
  async withReplyPreset(presetName, fn) {
    if (!presetName || presetName === "in_use") {
      return fn();
    }
    const previous = this.host.getCurrentPresetName();
    if (previous === presetName) {
      return fn();
    }
    const switched = await this.host.selectPreset(presetName);
    if (!switched) {
      throw new Error(`\u65E0\u6CD5\u5207\u6362\u5230\u9884\u8BBE\u300C${presetName}\u300D`);
    }
    try {
      return await fn();
    } finally {
      if (previous) {
        await this.host.selectPreset(previous);
      }
    }
  }
  async run(request) {
    if (this.snapshot.busy) {
      return { completedRounds: 0, stopped: false };
    }
    const startChar = this.host.getCharacterContext();
    if (!startChar) {
      const msg = "\u5F53\u524D\u6CA1\u6709\u6253\u5F00\u7684\u89D2\u8272\u6216\u7FA4\u804A\uFF0C\u65E0\u6CD5\u5F00\u59CB\u966A\u73A9\u3002";
      this.emit({ phase: "error", lastError: msg, statusText: msg });
      throw new Error(msg);
    }
    const manualText = (request.manualAction ?? "").trim();
    const totalRounds = manualText ? 1 : Math.max(1, Math.min(50, Math.round(Number(request.rounds) || 1)));
    const effective = resolveEffectiveConfig(request.globalSettings, request.chatState);
    this.stopRequested = false;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    let completedRounds = 0;
    this.emit({
      busy: true,
      phase: "planning",
      currentRound: 0,
      totalRounds,
      lastError: null,
      statusText: `\u51C6\u5907\u5F00\u59CB\uFF08\u5171 ${totalRounds} \u697C\uFF09\u2026`
    });
    try {
      const books = await this.loadSelectedWorldbooks(effective.worldbooks);
      for (let i = 0; i < totalRounds; i++) {
        if (this.stopRequested || signal.aborted) break;
        const currentChar = this.host.getCharacterContext();
        if (!currentChar || currentChar.chatId !== startChar.chatId) {
          throw new Error("\u68C0\u6D4B\u5230\u5F53\u524D\u804A\u5929\u5DF2\u5207\u6362\uFF0C\u5DF2\u81EA\u52A8\u4E2D\u6B62\u966A\u73A9\u3002");
        }
        const roundNum = i + 1;
        const recent = this.host.getRecentMessages(request.globalSettings.historyWindow);
        const baseScanText = recent.map((m) => m.message).join("\n");
        let action = "";
        if (i === 0 && manualText) {
          action = manualText;
          this.emit({
            phase: "sending_user",
            currentRound: roundNum,
            lastPlannedAction: action,
            statusText: `\u7B2C ${roundNum}/${totalRounds} \u697C\uFF1A\u53D1\u9001\u624B\u52A8\u884C\u52A8\u2026`
          });
        } else {
          this.emit({
            phase: "planning",
            currentRound: roundNum,
            statusText: `\u7B2C ${roundNum}/${totalRounds} \u697C\uFF1A\u89C4\u5212\u73A9\u5BB6\u884C\u52A8\u2026`
          });
          const planLore = buildWorldbookLore(books, baseScanText, request.globalSettings.loreBudgetChars);
          const plannerMessages = buildPlannerMessages({
            character: currentChar,
            recentMessages: recent,
            direction: effective.direction,
            playerStyle: effective.playerStyle,
            loreText: planLore.text
          });
          const rawPlan = await this.host.generatePlan(plannerMessages, request.globalSettings, signal);
          if (this.stopRequested || signal.aborted) break;
          action = sanitizePlannedAction(rawPlan, currentChar.userName);
          if (!action) {
            throw new Error("AI \u672A\u751F\u6210\u6709\u6548\u7684\u73A9\u5BB6\u884C\u52A8\uFF0C\u8BF7\u68C0\u67E5\u6A21\u578B\u914D\u7F6E\u6216\u91CD\u8BD5\u3002");
          }
          this.emit({
            phase: "sending_user",
            currentRound: roundNum,
            lastPlannedAction: action,
            statusText: `\u7B2C ${roundNum}/${totalRounds} \u697C\uFF1A\u53D1\u9001\u73A9\u5BB6\u884C\u52A8\u2026`
          });
        }
        if (this.stopRequested || signal.aborted) break;
        const replyLore = buildWorldbookLore(
          books,
          `${baseScanText}
${action}`,
          request.globalSettings.loreBudgetChars
        );
        const replyInjection = buildReplyInjection(effective.direction, replyLore.text);
        this.emit({
          phase: "waiting_reply",
          currentRound: roundNum,
          statusText: `\u7B2C ${roundNum}/${totalRounds} \u697C\uFF1A\u7B49\u5F85\u89D2\u8272\u56DE\u590D\u2026`
        });
        try {
          if (replyInjection) {
            this.host.setTemporaryPrompt(replyInjection);
          } else {
            this.host.clearTemporaryPrompt();
          }
          await this.withReplyPreset(
            request.globalSettings.replyPreset,
            () => this.host.sendUserMessageAndWaitReply(action, signal)
          );
        } finally {
          this.host.clearTemporaryPrompt();
        }
        completedRounds = roundNum;
      }
      const stopped = this.stopRequested || signal.aborted;
      this.emit({
        busy: false,
        phase: "idle",
        statusText: stopped ? `\u5DF2\u505C\u6B62\uFF08\u5DF2\u5B8C\u6210 ${completedRounds}/${totalRounds} \u697C\uFF09` : `\u5DF2\u5B8C\u6210 ${completedRounds} \u697C`
      });
      return { completedRounds, stopped };
    } catch (err) {
      const stopped = this.stopRequested || signal.aborted;
      if (stopped) {
        this.emit({
          busy: false,
          phase: "idle",
          statusText: `\u5DF2\u505C\u6B62\uFF08\u5DF2\u5B8C\u6210 ${completedRounds}/${totalRounds} \u697C\uFF09`
        });
        return { completedRounds, stopped: true };
      }
      const message = err instanceof Error ? err.message : String(err);
      this.emit({
        busy: false,
        phase: "error",
        lastError: message,
        statusText: `\u51FA\u9519\uFF1A${message}`
      });
      throw err;
    } finally {
      this.abortController = null;
      this.stopRequested = false;
    }
  }
};

// src/host/sillytavern.ts
var EXTENSION_KEY = "yamada_coop";
var PROMPT_INJECT_KEY = "yamada_coop_inject";
var EXTENSION_PROMPT_TYPE_IN_CHAT = 1;
var EXTENSION_PROMPT_ROLE_SYSTEM = 0;
function getSTContext() {
  const st = globalThis.SillyTavern;
  if (st && typeof st.getContext === "function") {
    return st.getContext();
  }
  return null;
}
var cachedSendMessageAsUser;
async function resolveSendMessageAsUser() {
  if (cachedSendMessageAsUser !== void 0) {
    return cachedSendMessageAsUser;
  }
  const customHook = globalThis.__YAMADA_COOP_SEND_USER__;
  if (typeof customHook === "function") {
    cachedSendMessageAsUser = customHook;
    return cachedSendMessageAsUser;
  }
  try {
    const scriptUrl = new URL("/script.js", window.location.origin).href;
    const mod = await import(
      /* @vite-ignore */
      scriptUrl
    );
    cachedSendMessageAsUser = typeof mod?.sendMessageAsUser === "function" ? mod.sendMessageAsUser : null;
  } catch {
    cachedSendMessageAsUser = null;
  }
  return cachedSendMessageAsUser ?? null;
}
function normalizeCustomChatCompletionsUrl(apiUrl) {
  const trimmed = apiUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}
var SillyTavernHostAdapter = class {
  ctx() {
    const c = getSTContext();
    if (!c) {
      throw new Error("\u672A\u68C0\u6D4B\u5230 SillyTavern \u8FD0\u884C\u4E0A\u4E0B\u6587");
    }
    return c;
  }
  readGlobalSettings() {
    const c = getSTContext();
    const raw = c?.extensionSettings?.[EXTENSION_KEY];
    return normalizeGlobalSettings(raw ?? DEFAULT_GLOBAL_SETTINGS);
  }
  writeGlobalSettings(next) {
    const normalized = normalizeGlobalSettings(next);
    const c = getSTContext();
    if (c?.extensionSettings) {
      c.extensionSettings[EXTENSION_KEY] = normalized;
      c.saveSettingsDebounced?.();
    }
    return normalized;
  }
  readChatState() {
    const c = getSTContext();
    const raw = c?.chatMetadata?.[EXTENSION_KEY];
    return normalizeChatState(raw ?? DEFAULT_CHAT_STATE);
  }
  writeChatState(next) {
    const normalized = normalizeChatState(next);
    const c = getSTContext();
    if (c?.chatMetadata) {
      c.chatMetadata[EXTENSION_KEY] = normalized;
      if (typeof c.saveMetadataDebounced === "function") {
        c.saveMetadataDebounced();
      } else {
        void c.saveMetadata?.();
      }
    }
    return normalized;
  }
  onHostEvent(eventKey, handler) {
    const c = getSTContext();
    const eventName = c?.eventTypes?.[eventKey] ?? eventKey;
    if (!c?.eventSource || !eventName) return () => {
    };
    c.eventSource.on(eventName, handler);
    return () => {
      c.eventSource?.off?.(eventName, handler);
      c.eventSource?.removeListener?.(eventName, handler);
    };
  }
  getCharacterContext() {
    const c = getSTContext();
    if (!c) return null;
    const chid = c.characterId;
    const hasChar = chid !== void 0 && chid !== null && chid !== "";
    const hasGroup = Boolean(c.groupId);
    if (!hasChar && !hasGroup) return null;
    const charObj = hasChar && Array.isArray(c.characters) ? c.characters[Number(chid)] : null;
    const chatId = (typeof c.getCurrentChatId === "function" ? c.getCurrentChatId() : c.chatId) || `${c.groupId ?? chid ?? "unknown"}`;
    return {
      chatId: String(chatId),
      characterName: String(c.name2 || charObj?.name || (hasGroup ? "\u7FA4\u804A" : "\u5F53\u524D\u89D2\u8272")),
      userName: String(c.name1 || "\u73A9\u5BB6"),
      description: String(charObj?.description ?? charObj?.data?.description ?? ""),
      personality: String(charObj?.personality ?? charObj?.data?.personality ?? ""),
      scenario: String(charObj?.scenario ?? charObj?.data?.scenario ?? "")
    };
  }
  getRecentMessages(limit) {
    const c = getSTContext();
    const chat = Array.isArray(c?.chat) ? c.chat : [];
    const safeLimit = Math.max(1, Math.min(100, limit));
    const start = Math.max(0, chat.length - safeLimit);
    const slice = chat.slice(start);
    return slice.map((m, idx) => {
      let role = "assistant";
      if (m?.is_system) role = "system";
      else if (m?.is_user) role = "user";
      return {
        id: start + idx,
        name: String(m?.name || (role === "user" ? c?.name1 || "\u73A9\u5BB6" : c?.name2 || "\u89D2\u8272")),
        role,
        message: String(m?.mes ?? m?.message ?? ""),
        isHidden: Boolean(m?.is_system && m?.extra?.isSmallSys)
      };
    });
  }
  getWorldbookNames() {
    const c = getSTContext();
    if (typeof c?.getWorldInfoNames === "function") {
      return c.getWorldInfoNames().filter(Boolean);
    }
    return [];
  }
  async loadWorldbook(name) {
    const c = getSTContext();
    if (typeof c?.loadWorldInfo !== "function") return null;
    const data = await c.loadWorldInfo(name);
    if (!data) return null;
    return normalizeWorldbookEntries(data);
  }
  getPresetNames() {
    const c = getSTContext();
    const pm = c?.getPresetManager?.("openai");
    const names = pm?.getAllPresets?.() ?? [];
    return [...new Set(names.filter((n) => typeof n === "string" && n.trim() && n !== "in_use"))];
  }
  getCurrentPresetName() {
    const c = getSTContext();
    const pm = c?.getPresetManager?.("openai");
    const name = pm?.getSelectedPresetName?.();
    return name ? String(name) : null;
  }
  async selectPreset(name) {
    const c = getSTContext();
    const pm = c?.getPresetManager?.("openai");
    if (!pm?.findPreset || !pm?.selectPreset) return false;
    const value = pm.findPreset(name);
    if (value === void 0 || value === null || value === "") return false;
    await pm.selectPreset(value);
    return true;
  }
  getConnectionProfiles() {
    const c = getSTContext();
    try {
      const profiles = c?.ConnectionManagerRequestService?.getSupportedProfiles?.() ?? c?.extensionSettings?.connectionManager?.profiles ?? [];
      if (!Array.isArray(profiles)) return [];
      return profiles.filter((p) => p && typeof p.id === "string" && p.id).map((p) => ({
        id: String(p.id),
        name: String(p.name || p.id),
        api: typeof p.api === "string" ? p.api : void 0,
        model: typeof p.model === "string" ? p.model : void 0
      }));
    } catch {
      return [];
    }
  }
  async generatePlan(messages, settings, signal) {
    if (signal.aborted) {
      throw new Error("\u5DF2\u53D6\u6D88\u751F\u6210");
    }
    const c = this.ctx();
    if (settings.plannerApiMode === "profile") {
      const profileId = settings.connectionProfileId;
      if (!profileId) {
        throw new Error("\u5DF2\u9009\u62E9\u300CConnection Profile\u300D\u6A21\u5F0F\uFF0C\u4F46\u5C1A\u672A\u9009\u62E9\u4EFB\u4F55 Profile\u3002");
      }
      const svc = c.ConnectionManagerRequestService;
      if (!svc?.sendRequest) {
        throw new Error("\u5F53\u524D\u9152\u9986\u672A\u542F\u7528 Connection Manager\uFF0C\u65E0\u6CD5\u4F7F\u7528 Profile \u6A21\u5F0F\u3002");
      }
      const res = await svc.sendRequest(profileId, messages, 1024, {
        stream: false,
        signal,
        extractData: true,
        includePreset: true,
        includeInstruct: true
      });
      return typeof res === "string" ? res : String(res?.content ?? "");
    }
    if (settings.plannerApiMode === "custom") {
      const url = normalizeCustomChatCompletionsUrl(settings.customApi.apiUrl);
      if (!url) throw new Error("\u8BF7\u5148\u586B\u5199\u72EC\u7ACB API \u5730\u5740\u3002");
      if (!settings.customApi.model) throw new Error("\u8BF7\u5148\u586B\u5199\u72EC\u7ACB API \u6A21\u578B\u540D\u79F0\u3002");
      const headers = { "Content-Type": "application/json" };
      if (settings.customApi.apiKey) {
        headers.Authorization = `Bearer ${settings.customApi.apiKey}`;
      }
      const resp = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: settings.customApi.model,
          messages,
          stream: false
        }),
        signal
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => "");
        throw new Error(`\u72EC\u7ACB API \u8BF7\u6C42\u5931\u8D25 (${resp.status})${body ? `\uFF1A${body.slice(0, 120)}` : ""}`);
      }
      const json = await resp.json();
      const content = json?.choices?.[0]?.message?.content ?? json?.content ?? "";
      return String(content);
    }
    if (typeof c.generateRaw !== "function") {
      throw new Error("\u5F53\u524D\u9152\u9986\u4E0A\u4E0B\u6587\u4E0D\u652F\u6301 generateRaw\u3002");
    }
    const systemPrompt = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const transcript = messages.filter((m) => m.role !== "system").map((m) => m.role === "user" ? `[\u73A9\u5BB6]
${m.content}` : `[\u89D2\u8272]
${m.content}`).join("\n\n");
    const result = await c.generateRaw({
      systemPrompt,
      prompt: transcript,
      trimNames: true
    });
    return typeof result === "string" ? result : String(result ?? "");
  }
  setTemporaryPrompt(content) {
    const c = getSTContext();
    c?.setExtensionPrompt?.(
      PROMPT_INJECT_KEY,
      content,
      EXTENSION_PROMPT_TYPE_IN_CHAT,
      0,
      false,
      EXTENSION_PROMPT_ROLE_SYSTEM
    );
  }
  clearTemporaryPrompt() {
    const c = getSTContext();
    c?.setExtensionPrompt?.(
      PROMPT_INJECT_KEY,
      "",
      EXTENSION_PROMPT_TYPE_IN_CHAT,
      0,
      false,
      EXTENSION_PROMPT_ROLE_SYSTEM
    );
  }
  async sendUserMessageAndWaitReply(actionText, signal) {
    if (signal.aborted) return;
    const c = this.ctx();
    const textarea = document.getElementById("send_textarea");
    const savedDraft = textarea ? textarea.value : null;
    if (textarea && savedDraft) {
      textarea.value = "";
    }
    const onAbort = () => {
      try {
        c.stopGeneration?.();
      } catch {
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const sendFn = await resolveSendMessageAsUser();
      if (sendFn) {
        await sendFn(actionText, "");
      } else if (typeof c.executeSlashCommandsWithOptions === "function") {
        await c.executeSlashCommandsWithOptions(`/send ${actionText}`, { handleParserErrors: false });
      } else {
        throw new Error("\u65E0\u6CD5\u53D1\u9001\u7528\u6237\u6D88\u606F\uFF1A\u672A\u627E\u5230 sendMessageAsUser \u6216 slash command \u63A5\u53E3\u3002");
      }
      if (signal.aborted) return;
      if (typeof c.generate === "function") {
        await c.generate("normal");
      } else if (typeof c.executeSlashCommandsWithOptions === "function") {
        await c.executeSlashCommandsWithOptions("/trigger await=true");
      } else {
        throw new Error("\u65E0\u6CD5\u89E6\u53D1\u89D2\u8272\u56DE\u590D\uFF1A\u672A\u627E\u5230 generate \u63A5\u53E3\u3002");
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (textarea && savedDraft !== null && textarea.value === "") {
        textarea.value = savedDraft;
      }
    }
  }
  stopGeneration() {
    const c = getSTContext();
    c?.stopGeneration?.();
  }
};
function notifyToast(message, kind = "info") {
  const toastr = globalThis.toastr;
  if (toastr && typeof toastr[kind] === "function") {
    toastr[kind](message, "YamadaCoop");
  } else if (kind === "error") {
    console.error(`[YamadaCoop] ${message}`);
  } else {
    console.info(`[YamadaCoop] ${message}`);
  }
}

// src/ui/panel.ts
var ROOT_ID = "yc-root";
var ST_SETTINGS_ID = "yc-st-extension-settings";
function el(tag, attrs, text) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
  }
  if (text !== void 0) {
    node.textContent = text;
  }
  return node;
}
var YamadaCoopUI = class {
  constructor(host, runner) {
    this.host = host;
    this.runner = runner;
    this.globalSettings = this.host.readGlobalSettings();
    this.chatState = this.host.readChatState();
  }
  root = null;
  launcher = null;
  panel = null;
  isOpen = false;
  activeTab = "play";
  bookSearch = "";
  worldbookNames = [];
  presetNames = [];
  globalSettings;
  chatState;
  unsubscribers = [];
  // Key DOM refs
  subtitleEl;
  badgeEl;
  tabPlayBtn;
  tabSettingsBtn;
  panePlay;
  paneSettings;
  historyEl;
  manualInput;
  roundsInput;
  runBtn;
  stopBtn;
  statusBar;
  // Settings refs
  apiModeSelect;
  profileWrap;
  profileSelect;
  customApiWrap;
  apiUrlInput;
  apiKeyInput;
  apiModelInput;
  presetSelect;
  chatDirectionInput;
  defaultDirectionInput;
  playerStyleInput;
  useChatBooksCheck;
  bookSearchInput;
  bookListEl;
  bookCountHint;
  historyWindowInput;
  loreBudgetInput;
  showBallCheck;
  mount() {
    this.unmount();
    const root = el("div", { id: ROOT_ID });
    const launcher = el("button", {
      id: "yc-launcher",
      type: "button",
      "aria-label": "\u6253\u5F00 YamadaCoop \u966A\u73A9\u9762\u677F",
      "data-busy": "false"
    });
    launcher.append(el("span", { class: "yc-dot" }), el("span", void 0, "YamadaCoop"));
    const panel = el("section", {
      id: "yc-panel",
      class: "yc-hidden",
      role: "dialog",
      "aria-label": "YamadaCoop \u966A\u73A9\u9762\u677F"
    });
    panel.append(this.buildHeader(), this.buildTabs(), this.buildBody());
    root.append(launcher, panel);
    document.body.append(root);
    this.root = root;
    this.launcher = launcher;
    this.panel = panel;
    launcher.addEventListener("click", () => this.toggle());
    const onKeyDown = (ev) => {
      if (ev.key === "Escape" && this.isOpen) {
        this.close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    this.unsubscribers.push(() => window.removeEventListener("keydown", onKeyDown));
    this.unsubscribers.push(this.runner.subscribe((snap) => this.applyRunnerSnapshot(snap)));
    this.unsubscribers.push(
      this.host.onHostEvent("CHAT_CHANGED", () => {
        if (this.runner.getSnapshot().busy) {
          this.runner.stop();
        }
        this.chatState = this.host.readChatState();
        this.syncSettingsToForm();
        this.refreshChatView();
      })
    );
    this.unsubscribers.push(
      this.host.onHostEvent("MESSAGE_RECEIVED", () => {
        if (this.isOpen) this.refreshChatView();
      })
    );
    this.unsubscribers.push(
      this.host.onHostEvent("MESSAGE_SENT", () => {
        if (this.isOpen) this.refreshChatView();
      })
    );
    this.mountSTExtensionsEntry();
    this.applyLauncherVisibility();
    this.syncSettingsToForm();
    this.refreshHostCatalogs();
    this.refreshChatView();
  }
  unmount() {
    for (const off of this.unsubscribers) {
      try {
        off();
      } catch {
      }
    }
    this.unsubscribers = [];
    document.getElementById(ROOT_ID)?.remove();
    document.getElementById(ST_SETTINGS_ID)?.remove();
    this.root = null;
    this.launcher = null;
    this.panel = null;
  }
  open(tab) {
    if (tab) this.switchTab(tab);
    this.isOpen = true;
    this.panel?.classList.remove("yc-hidden");
    this.chatState = this.host.readChatState();
    this.globalSettings = this.host.readGlobalSettings();
    this.refreshHostCatalogs();
    this.syncSettingsToForm();
    this.refreshChatView();
  }
  close() {
    this.isOpen = false;
    this.panel?.classList.add("yc-hidden");
  }
  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }
  switchTab(tab) {
    this.activeTab = tab;
    this.tabPlayBtn.classList.toggle("yc-active", tab === "play");
    this.tabSettingsBtn.classList.toggle("yc-active", tab === "settings");
    this.panePlay.classList.toggle("yc-hidden", tab !== "play");
    this.paneSettings.classList.toggle("yc-hidden", tab !== "settings");
    if (tab === "settings") {
      this.refreshHostCatalogs();
      this.syncSettingsToForm();
    } else {
      this.refreshChatView();
    }
  }
  buildHeader() {
    const header = el("header", { class: "yc-header" });
    const brand = el("div", { class: "yc-brand" });
    const titleRow = el("div", { class: "yc-title-row" });
    const title = el("span", { class: "yc-title" }, "YamadaCoop");
    this.badgeEl = el("span", { class: "yc-badge", "data-state": "idle" }, "\u5C31\u7EEA");
    titleRow.append(title, this.badgeEl);
    this.subtitleEl = el("div", { class: "yc-subtitle" }, "\u672A\u9009\u62E9\u89D2\u8272");
    brand.append(titleRow, this.subtitleEl);
    const closeBtn = el("button", {
      class: "yc-icon-btn",
      type: "button",
      title: "\u5173\u95ED\u9762\u677F (Esc)",
      "aria-label": "\u5173\u95ED\u9762\u677F"
    }, "\xD7");
    closeBtn.addEventListener("click", () => this.close());
    header.append(brand, closeBtn);
    return header;
  }
  buildTabs() {
    const nav = el("nav", { class: "yc-tabs" });
    this.tabPlayBtn = el("button", { class: "yc-tab yc-active", type: "button" }, "\u966A\u73A9");
    this.tabSettingsBtn = el("button", { class: "yc-tab", type: "button" }, "\u8BBE\u7F6E");
    this.tabPlayBtn.addEventListener("click", () => this.switchTab("play"));
    this.tabSettingsBtn.addEventListener("click", () => this.switchTab("settings"));
    nav.append(this.tabPlayBtn, this.tabSettingsBtn);
    return nav;
  }
  buildBody() {
    const body = el("div", { class: "yc-body" });
    this.panePlay = this.buildPlayPane();
    this.paneSettings = this.buildSettingsPane();
    body.append(this.panePlay, this.paneSettings);
    return body;
  }
  buildPlayPane() {
    const pane = el("div", { class: "yc-pane yc-pane-play" });
    const ctxBox = el("div", { class: "yc-context-box" });
    const boxHead = el("div", { class: "yc-box-head" });
    boxHead.append(el("span", void 0, "\u6700\u8FD1\u6B63\u6587"));
    const refreshBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5237\u65B0");
    refreshBtn.addEventListener("click", () => this.refreshChatView());
    boxHead.append(refreshBtn);
    this.historyEl = el("div", { class: "yc-history" });
    ctxBox.append(boxHead, this.historyEl);
    const controls = el("div", { class: "yc-play-controls" });
    this.manualInput = el("textarea", {
      class: "yc-textarea",
      placeholder: "\u624B\u52A8\u8F93\u5165\u4E00\u8F6E\u73A9\u5BB6\u884C\u52A8\uFF08\u7559\u7A7A\u5219\u7531 AI \u81EA\u52A8\u89C4\u5212\uFF1BCtrl+Enter \u5FEB\u6377\u53D1\u9001\uFF09"
    });
    this.manualInput.addEventListener("input", () => this.updateRunButtonLabel());
    this.manualInput.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        void this.handleRun();
      }
    });
    const actionRow = el("div", { class: "yc-action-row" });
    const roundsWrap = el("label", { class: "yc-rounds-wrap" });
    this.roundsInput = el("input", {
      class: "yc-input yc-rounds-input",
      type: "number",
      min: "1",
      max: "50",
      value: String(this.globalSettings.defaultRounds)
    });
    this.roundsInput.addEventListener("change", () => {
      const val = Math.max(1, Math.min(50, Math.round(Number(this.roundsInput.value) || 1)));
      this.roundsInput.value = String(val);
      this.globalSettings = this.host.writeGlobalSettings({
        ...this.globalSettings,
        defaultRounds: val
      });
    });
    roundsWrap.append("\u81EA\u52A8\u6E38\u73A9", this.roundsInput, "\u697C");
    const btnGroup = el("div", { class: "yc-btn-group" });
    this.stopBtn = el("button", { class: "yc-btn yc-btn-danger yc-hidden", type: "button" }, "\u505C\u6B62");
    this.stopBtn.addEventListener("click", () => this.runner.stop());
    this.runBtn = el("button", { class: "yc-btn yc-btn-primary", type: "button" }, "\u5F00\u59CB\u81EA\u52A8");
    this.runBtn.addEventListener("click", () => void this.handleRun());
    btnGroup.append(this.stopBtn, this.runBtn);
    actionRow.append(roundsWrap, btnGroup);
    this.statusBar = el("div", { class: "yc-status-bar", "data-error": "false" }, "\u5C31\u7EEA \xB7 \u7559\u7A7A\u8F93\u5165\u6846\u5373\u53EF\u8BA9 AI \u81EA\u52A8\u63A8\u8FDB\u3002");
    controls.append(this.manualInput, actionRow, this.statusBar);
    pane.append(ctxBox, controls);
    return pane;
  }
  buildSettingsPane() {
    const pane = el("div", { class: "yc-pane yc-hidden" });
    const secApi = el("section", { class: "yc-section" });
    const apiHead = el("div", { class: "yc-section-head" });
    apiHead.append(el("h3", { class: "yc-section-title" }, "\u6A21\u578B\u4E0E\u9884\u8BBE"));
    const refreshApiBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5237\u65B0\u5217\u8868");
    refreshApiBtn.addEventListener("click", () => {
      this.refreshHostCatalogs();
      this.syncSettingsToForm();
    });
    apiHead.append(refreshApiBtn);
    secApi.append(apiHead);
    const modeField = el("label", { class: "yc-field" });
    modeField.append(el("span", { class: "yc-label" }, "\u73A9\u5BB6\u89C4\u5212 API \u6765\u6E90"));
    this.apiModeSelect = el("select", { class: "yc-select" });
    this.apiModeSelect.append(
      el("option", { value: "tavern" }, "\u590D\u7528\u9152\u9986\u5F53\u524D\u8FDE\u63A5\uFF08\u63A8\u8350\uFF09"),
      el("option", { value: "profile" }, "\u9152\u9986 Connection Profile\uFF08\u514D\u91CD\u590D\u586B Key\uFF09"),
      el("option", { value: "custom" }, "\u81EA\u5B9A\u4E49 OpenAI \u517C\u5BB9 API")
    );
    this.apiModeSelect.addEventListener("change", () => this.saveGlobalFromForm());
    modeField.append(this.apiModeSelect);
    secApi.append(modeField);
    this.profileWrap = el("label", { class: "yc-field yc-hidden" });
    this.profileWrap.append(el("span", { class: "yc-label" }, "\u9009\u62E9 Connection Profile"));
    this.profileSelect = el("select", { class: "yc-select" });
    this.profileSelect.addEventListener("change", () => this.saveGlobalFromForm());
    this.profileWrap.append(this.profileSelect);
    secApi.append(this.profileWrap);
    this.customApiWrap = el("div", { class: "yc-field yc-hidden" });
    this.apiUrlInput = el("input", {
      class: "yc-input",
      type: "url",
      placeholder: "https://api.openai.com/v1"
    });
    this.apiKeyInput = el("input", {
      class: "yc-input",
      type: "password",
      placeholder: "sk-...\uFF08\u4EC5\u4FDD\u5B58\u5728\u672C\u5730\u9152\u9986\u6269\u5C55\u8BBE\u7F6E\uFF09",
      autocomplete: "off"
    });
    this.apiModelInput = el("input", {
      class: "yc-input",
      type: "text",
      placeholder: "\u4F8B\u5982\uFF1Agpt-4o-mini / deepseek-chat"
    });
    for (const input of [this.apiUrlInput, this.apiKeyInput, this.apiModelInput]) {
      input.addEventListener("change", () => this.saveGlobalFromForm());
    }
    const urlField = el("label", { class: "yc-field" });
    urlField.append(el("span", { class: "yc-label" }, "API \u5730\u5740\uFF08OpenAI \u517C\u5BB9\uFF09"), this.apiUrlInput);
    const keyField = el("label", { class: "yc-field" });
    keyField.append(el("span", { class: "yc-label" }, "API Key"), this.apiKeyInput);
    const modelField = el("label", { class: "yc-field" });
    modelField.append(el("span", { class: "yc-label" }, "\u6A21\u578B\u540D\u79F0"), this.apiModelInput);
    this.customApiWrap.append(urlField, keyField, modelField);
    secApi.append(this.customApiWrap);
    const presetField = el("label", { class: "yc-field" });
    presetField.append(el("span", { class: "yc-label" }, "\u89D2\u8272\u56DE\u590D\u9884\u8BBE\uFF08\u4EC5\u56DE\u590D\u9636\u6BB5\u4E34\u65F6\u5207\u6362\uFF09"));
    this.presetSelect = el("select", { class: "yc-select" });
    this.presetSelect.addEventListener("change", () => this.saveGlobalFromForm());
    presetField.append(this.presetSelect);
    secApi.append(presetField);
    const secDir = el("section", { class: "yc-section" });
    secDir.append(el("h3", { class: "yc-section-title" }, "\u6E38\u73A9\u65B9\u5411\u4E0E\u73A9\u5BB6\u98CE\u683C"));
    const chatDirField = el("label", { class: "yc-field" });
    chatDirField.append(el("span", { class: "yc-label" }, "\u672C\u804A\u5929\u6E38\u73A9\u65B9\u5411\uFF08\u6309\u804A\u5929\u4FDD\u5B58\uFF0C\u4F18\u5148\u4E8E\u5168\u5C40\uFF09"));
    this.chatDirectionInput = el("textarea", {
      class: "yc-textarea",
      placeholder: "\u4F8B\u5982\uFF1A\u5148\u53BB\u9152\u9986\u6253\u542C\u822A\u8DEF\uFF0C\u6162\u8282\u594F\u63A2\u7D22\uFF0C\u4E3B\u52A8\u5236\u9020\u5C0F\u652F\u7EBF"
    });
    this.chatDirectionInput.addEventListener("change", () => this.saveChatFromForm());
    chatDirField.append(this.chatDirectionInput);
    const defDirField = el("label", { class: "yc-field" });
    defDirField.append(el("span", { class: "yc-label" }, "\u5168\u5C40\u9ED8\u8BA4\u6E38\u73A9\u65B9\u5411\uFF08\u672C\u804A\u5929\u7559\u7A7A\u65F6\u751F\u6548\uFF09"));
    this.defaultDirectionInput = el("textarea", {
      class: "yc-textarea",
      placeholder: "\u4F8B\u5982\uFF1A\u91CD\u89C6\u89D2\u8272\u4E92\u52A8\u3001\u4FDD\u6301\u81EA\u7136\u63A8\u8FDB"
    });
    this.defaultDirectionInput.addEventListener("change", () => this.saveGlobalFromForm());
    defDirField.append(this.defaultDirectionInput);
    const styleField = el("label", { class: "yc-field" });
    styleField.append(el("span", { class: "yc-label" }, "\u73A9\u5BB6\u4EBA\u8BBE / \u884C\u6587\u98CE\u683C\uFF08\u53EF\u9009\uFF09"));
    this.playerStyleInput = el("textarea", {
      class: "yc-textarea",
      placeholder: "\u4F8B\u5982\uFF1A\u7B2C\u4E00\u4EBA\u79F0\u7B80\u6D01\u63CF\u5199\uFF0C\u51B7\u9759\u8C28\u614E\uFF0C\u5584\u7528\u89C2\u5BDF\u548C\u63D0\u95EE"
    });
    this.playerStyleInput.addEventListener("change", () => this.saveGlobalFromForm());
    styleField.append(this.playerStyleInput);
    secDir.append(chatDirField, defDirField, styleField);
    const secBooks = el("section", { class: "yc-section" });
    const bookHead = el("div", { class: "yc-section-head" });
    bookHead.append(el("h3", { class: "yc-section-title" }, "\u72EC\u7ACB\u4E16\u754C\u4E66\uFF08\u4E0D\u6539\u89D2\u8272\u5361\u7ED1\u5B9A\uFF09"));
    const refreshBooksBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5237\u65B0");
    refreshBooksBtn.addEventListener("click", () => {
      this.refreshHostCatalogs();
      this.renderBookList();
    });
    bookHead.append(refreshBooksBtn);
    secBooks.append(bookHead);
    const chatBooksLabel = el("label", { class: "yc-check" });
    this.useChatBooksCheck = el("input", { type: "checkbox" });
    this.useChatBooksCheck.addEventListener("change", () => {
      this.saveChatFromForm();
      this.renderBookList();
    });
    chatBooksLabel.append(this.useChatBooksCheck, "\u4EC5\u5BF9\u5F53\u524D\u804A\u5929\u5355\u72EC\u6307\u5B9A\u4E16\u754C\u4E66");
    secBooks.append(chatBooksLabel);
    this.bookSearchInput = el("input", {
      class: "yc-input",
      type: "search",
      placeholder: "\u641C\u7D22\u4E16\u754C\u4E66\u2026"
    });
    this.bookSearchInput.addEventListener("input", () => {
      this.bookSearch = this.bookSearchInput.value.trim().toLowerCase();
      this.renderBookList();
    });
    secBooks.append(this.bookSearchInput);
    this.bookListEl = el("div", { class: "yc-book-list" });
    this.bookCountHint = el("p", { class: "yc-hint" }, "\u5DF2\u9009 0 \u672C");
    secBooks.append(this.bookListEl, this.bookCountHint);
    const secAdv = el("section", { class: "yc-section" });
    secAdv.append(el("h3", { class: "yc-section-title" }, "\u4E0A\u4E0B\u6587\u4E0E\u754C\u9762"));
    const grid = el("div", { class: "yc-grid-2" });
    const winField = el("label", { class: "yc-field" });
    winField.append(el("span", { class: "yc-label" }, "\u53C2\u8003\u6700\u8FD1\u697C\u6570"));
    this.historyWindowInput = el("input", { class: "yc-input", type: "number", min: "4", max: "60" });
    this.historyWindowInput.addEventListener("change", () => this.saveGlobalFromForm());
    winField.append(this.historyWindowInput);
    const budgetField = el("label", { class: "yc-field" });
    budgetField.append(el("span", { class: "yc-label" }, "\u4E16\u754C\u4E66\u5B57\u6570\u4E0A\u9650"));
    this.loreBudgetInput = el("input", { class: "yc-input", type: "number", min: "500", max: "24000", step: "500" });
    this.loreBudgetInput.addEventListener("change", () => this.saveGlobalFromForm());
    budgetField.append(this.loreBudgetInput);
    grid.append(winField, budgetField);
    secAdv.append(grid);
    const showBallLabel = el("label", { class: "yc-check" });
    this.showBallCheck = el("input", { type: "checkbox" });
    this.showBallCheck.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.applyLauncherVisibility();
    });
    showBallLabel.append(this.showBallCheck, "\u663E\u793A\u53F3\u4E0B\u89D2\u60AC\u6D6E\u6309\u94AE\uFF08\u4E5F\u53EF\u5728\u6269\u5C55\u83DC\u5355\u6253\u5F00\uFF09");
    secAdv.append(showBallLabel);
    pane.append(secApi, secDir, secBooks, secAdv);
    return pane;
  }
  mountSTExtensionsEntry() {
    const container = document.getElementById("extensions_settings2") ?? document.getElementById("extensions_settings");
    if (!container) return;
    document.getElementById(ST_SETTINGS_ID)?.remove();
    const wrapper = el("div", { id: ST_SETTINGS_ID, class: "inline-drawer" });
    const header = el("div", { class: "inline-drawer-toggle inline-drawer-header" });
    header.append(
      el("b", void 0, "YamadaCoop \xB7 AI \u966A\u73A9"),
      el("div", { class: "inline-drawer-icon fa-solid fa-circle-chevron-down down" })
    );
    const content = el("div", { class: "inline-drawer-content yc-st-settings" });
    const row = el("div", { class: "yc-st-settings-row" });
    const openBtn = el("button", { class: "menu_button", type: "button" }, "\u6253\u5F00\u966A\u73A9\u9762\u677F");
    openBtn.addEventListener("click", () => this.open("play"));
    const settingsBtn = el("button", { class: "menu_button", type: "button" }, "\u966A\u73A9\u8BBE\u7F6E");
    settingsBtn.addEventListener("click", () => this.open("settings"));
    row.append(openBtn, settingsBtn);
    content.append(row);
    wrapper.append(header, content);
    container.append(wrapper);
  }
  applyLauncherVisibility() {
    if (!this.launcher) return;
    this.launcher.classList.toggle("yc-hidden", !this.globalSettings.showFloatingBall);
    this.launcher.style.bottom = `${this.globalSettings.ballBottom}px`;
    this.launcher.style.right = `${this.globalSettings.ballRight}px`;
  }
  refreshHostCatalogs() {
    this.worldbookNames = this.host.getWorldbookNames();
    this.presetNames = this.host.getPresetNames();
    const profiles = this.host.getConnectionProfiles();
    this.profileSelect.innerHTML = "";
    if (profiles.length === 0) {
      this.profileSelect.append(el("option", { value: "" }, "\u672A\u68C0\u6D4B\u5230\u53EF\u7528 Connection Profile"));
    } else {
      this.profileSelect.append(el("option", { value: "" }, "\u8BF7\u9009\u62E9 Connection Profile\u2026"));
      for (const p of profiles) {
        const label = p.model ? `${p.name} (${p.model})` : p.name;
        this.profileSelect.append(el("option", { value: p.id }, label));
      }
    }
    this.presetSelect.innerHTML = "";
    this.presetSelect.append(el("option", { value: "in_use" }, "\u590D\u7528\u5F53\u524D\u9884\u8BBE"));
    for (const name of this.presetNames) {
      this.presetSelect.append(el("option", { value: name }, name));
    }
  }
  syncSettingsToForm() {
    const g = this.globalSettings;
    const c = this.chatState;
    this.roundsInput.value = String(g.defaultRounds);
    this.apiModeSelect.value = g.plannerApiMode;
    this.profileSelect.value = g.connectionProfileId;
    this.apiUrlInput.value = g.customApi.apiUrl;
    this.apiKeyInput.value = g.customApi.apiKey;
    this.apiModelInput.value = g.customApi.model;
    this.presetSelect.value = this.presetNames.includes(g.replyPreset) ? g.replyPreset : "in_use";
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
  toggleApiModeSections(mode) {
    this.profileWrap.classList.toggle("yc-hidden", mode !== "profile");
    this.customApiWrap.classList.toggle("yc-hidden", mode !== "custom");
  }
  saveGlobalFromForm() {
    const mode = this.apiModeSelect.value;
    this.globalSettings = this.host.writeGlobalSettings({
      ...this.globalSettings,
      plannerApiMode: mode,
      connectionProfileId: this.profileSelect.value,
      customApi: {
        apiUrl: this.apiUrlInput.value.trim(),
        apiKey: this.apiKeyInput.value,
        model: this.apiModelInput.value.trim()
      },
      replyPreset: this.presetSelect.value || "in_use",
      defaultDirection: this.defaultDirectionInput.value,
      playerStyle: this.playerStyleInput.value,
      historyWindow: Number(this.historyWindowInput.value) || this.globalSettings.historyWindow,
      loreBudgetChars: Number(this.loreBudgetInput.value) || this.globalSettings.loreBudgetChars,
      showFloatingBall: this.showBallCheck.checked
    });
    this.toggleApiModeSections(this.globalSettings.plannerApiMode);
  }
  saveChatFromForm() {
    this.chatState = this.host.writeChatState({
      ...this.chatState,
      direction: this.chatDirectionInput.value,
      useCustomWorldbooks: this.useChatBooksCheck.checked
    });
  }
  renderBookList() {
    const useChat = this.chatState.useCustomWorldbooks;
    const selected = new Set(useChat ? this.chatState.worldbooks : this.globalSettings.worldbooks);
    const filtered = this.worldbookNames.filter(
      (name) => !this.bookSearch || name.toLowerCase().includes(this.bookSearch)
    );
    this.bookListEl.innerHTML = "";
    if (filtered.length === 0) {
      this.bookListEl.append(
        el("div", { class: "yc-empty" }, this.worldbookNames.length ? "\u6CA1\u6709\u5339\u914D\u7684\u4E16\u754C\u4E66" : "\u5F53\u524D\u9152\u9986\u6CA1\u6709\u4E16\u754C\u4E66")
      );
    } else {
      for (const name of filtered) {
        const label = el("label", { class: "yc-book-item yc-check" });
        const cb = el("input", { type: "checkbox" });
        cb.checked = selected.has(name);
        cb.addEventListener("change", () => {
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
        label.append(cb, el("span", { title: name }, name));
        this.bookListEl.append(label);
      }
    }
    const effective = resolveEffectiveConfig(this.globalSettings, this.chatState);
    const scopeText = useChat ? "\u672C\u804A\u5929\u72EC\u7ACB\u914D\u7F6E" : "\u5168\u5C40\u9ED8\u8BA4\u914D\u7F6E";
    this.bookCountHint.textContent = `\u5DF2\u9009 ${effective.worldbooks.length} \u672C\uFF08${scopeText}\uFF09\uFF1B\u4E0D\u4F1A\u6539\u52A8\u89D2\u8272\u5361\u7ED1\u5B9A\u3002`;
  }
  refreshChatView() {
    const charCtx = this.host.getCharacterContext();
    this.subtitleEl.textContent = charCtx ? `${charCtx.characterName} \xB7 \u73A9\u5BB6\uFF1A${charCtx.userName}` : "\u672A\u6253\u5F00\u89D2\u8272\u6216\u7FA4\u804A";
    const messages = this.host.getRecentMessages(this.globalSettings.historyWindow);
    this.renderMessages(messages);
  }
  renderMessages(messages) {
    this.historyEl.innerHTML = "";
    const visible = messages.filter((m) => !m.isHidden && m.message.trim());
    if (visible.length === 0) {
      this.historyEl.append(el("div", { class: "yc-empty" }, "\u6682\u65E0\u804A\u5929\u8BB0\u5F55"));
      return;
    }
    for (const msg of visible) {
      const card = el("article", { class: "yc-msg", "data-role": msg.role });
      card.append(
        el("div", { class: "yc-msg-name" }, msg.name),
        el("div", { class: "yc-msg-text" }, msg.message)
      );
      this.historyEl.append(card);
    }
    this.historyEl.scrollTop = this.historyEl.scrollHeight;
  }
  updateRunButtonLabel() {
    if (this.runner.getSnapshot().busy) {
      this.runBtn.textContent = "\u8FD0\u884C\u4E2D\u2026";
      return;
    }
    this.runBtn.textContent = this.manualInput.value.trim() ? "\u53D1\u9001\u4E00\u8F6E" : "\u5F00\u59CB\u81EA\u52A8";
  }
  applyRunnerSnapshot(snap) {
    if (this.launcher) {
      this.launcher.setAttribute("data-busy", String(snap.busy));
    }
    this.runBtn.disabled = snap.busy;
    this.roundsInput.disabled = snap.busy;
    this.stopBtn.classList.toggle("yc-hidden", !snap.busy);
    this.stopBtn.disabled = snap.phase === "stopping";
    this.updateRunButtonLabel();
    if (snap.busy) {
      this.badgeEl.setAttribute("data-state", "busy");
      this.badgeEl.textContent = snap.totalRounds > 0 ? `\u7B2C ${Math.max(1, snap.currentRound)}/${snap.totalRounds} \u697C` : "\u8FD0\u884C\u4E2D";
    } else if (snap.phase === "error") {
      this.badgeEl.setAttribute("data-state", "error");
      this.badgeEl.textContent = "\u51FA\u9519";
    } else {
      this.badgeEl.setAttribute("data-state", "idle");
      this.badgeEl.textContent = "\u5C31\u7EEA";
    }
    this.statusBar.setAttribute("data-error", String(snap.phase === "error"));
    this.statusBar.textContent = snap.statusText || "\u5C31\u7EEA";
    this.statusBar.title = snap.statusText || "";
    if (snap.phase === "waiting_reply" || snap.phase === "idle") {
      this.refreshChatView();
    }
  }
  async handleRun() {
    if (this.runner.getSnapshot().busy) return;
    const manualText = this.manualInput.value.trim();
    const rounds = Math.max(1, Math.min(50, Math.round(Number(this.roundsInput.value) || 1)));
    if (manualText) {
      this.manualInput.value = "";
      this.updateRunButtonLabel();
    }
    try {
      await this.runner.run({
        manualAction: manualText,
        rounds,
        globalSettings: this.globalSettings,
        chatState: this.chatState
      });
      this.refreshChatView();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyToast(msg, "error");
    }
  }
};

// src/index.ts
function bootstrap() {
  window.__YAMADA_COOP__?.ui.unmount();
  const host = new SillyTavernHostAdapter();
  const runner = new CoopRunner(host);
  const ui = new YamadaCoopUI(host, runner);
  ui.mount();
  window.__YAMADA_COOP__ = {
    ui,
    runner,
    host,
    open: (tab) => ui.open(tab),
    close: () => ui.close()
  };
}
function init() {
  const ctx = getSTContext();
  if (ctx?.eventSource && ctx.eventTypes?.APP_READY && document.readyState === "loading") {
    let booted = false;
    const runOnce = () => {
      if (booted) return;
      booted = true;
      bootstrap();
    };
    ctx.eventSource.on(ctx.eventTypes.APP_READY, runOnce);
    window.addEventListener("DOMContentLoaded", runOnce, { once: true });
    return;
  }
  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", bootstrap, { once: true });
  } else {
    bootstrap();
  }
}
init();
