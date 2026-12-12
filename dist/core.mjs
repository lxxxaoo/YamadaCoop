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
export {
  CoopRunner,
  DEFAULT_CHAT_STATE,
  DEFAULT_GLOBAL_SETTINGS,
  buildPlannerMessages,
  buildReplyInjection,
  buildWorldbookLore,
  isEntryActive,
  normalizeChatState,
  normalizeGlobalSettings,
  normalizeWorldbookEntries,
  resolveEffectiveConfig,
  sanitizePlannedAction
};
