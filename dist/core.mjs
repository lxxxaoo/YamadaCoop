// src/core/settings.ts
var DEFAULT_SYSTEM_TEMPLATE = `\u4F60\u662F\u81EA\u52A8\u5316\u6D4B\u8BD5\u4E0E\u4EE3\u73A9\u52A9\u624B\uFF0C\u73B0\u5728\u53EA\u626E\u6F14\u73A9\u5BB6\u300C{{user}}\u300D\uFF0C\u4E0D\u8981\u4EE3\u66FF\u300C{{char}}\u300D\u6216\u4EFB\u4F55 NPC \u884C\u52A8\u3001\u8BF4\u8BDD\u6216\u51B3\u5B9A\u7ED3\u679C\u3002
\u8BF7\u4E25\u683C\u9075\u5FAA\u672C\u6B21\u4EFB\u52A1\u76EE\u6807\uFF0C\u7ED3\u5408\u5F53\u524D\u5267\u60C5\u4E0E\u53EF\u89C1\u8D44\u6599\uFF0C\u8F93\u51FA\u81EA\u7136\u3001\u5177\u4F53\u7684\u4E0B\u4E00\u6B65\u73A9\u5BB6\u884C\u52A8\uFF0C\u63A8\u52A8\u5267\u60C5\u5411\u524D\u53D1\u5C55\u3002
\u8F93\u51FA\u8981\u6C42\uFF1A\u53EA\u8F93\u51FA\u5C06\u8981\u76F4\u63A5\u53D1\u9001\u7ED9\u89D2\u8272\u7684\u4E00\u6BB5\u73A9\u5BB6\u884C\u52A8\u6B63\u6587\uFF1B\u4E0D\u8981\u5199\u89E3\u91CA\u3001\u4E0D\u8981\u52A0\u201C\u73A9\u5BB6\uFF1A\u201D\u6216\u89D2\u8272\u540D\u524D\u7F00\u3001\u4E0D\u8981\u8F93\u51FA\u601D\u8003\u8FC7\u7A0B\u3002

{{#if task}}
\u3010\u672C\u6B21\u4EFB\u52A1\u3011
{{task}}
{{/if}}
{{#if char_card}}
\u3010\u89D2\u8272\u5361\u4FE1\u606F\u3011
{{char_card}}
{{/if}}
{{#if worldbook}}
\u3010\u53EF\u89C1\u4E16\u754C\u4E66\u6761\u76EE\u3011
{{worldbook}}
{{/if}}`;
var DEFAULT_TURN_TEMPLATE = `\u5F53\u524D\u8FDB\u5EA6\uFF1A\u7B2C {{round}}/{{total_rounds}} \u8F6E\u3002\u8BF7\u76F4\u63A5\u8F93\u51FA\u300C{{user}}\u300D\u63A5\u4E0B\u6765\u7684\u4E0B\u4E00\u6B65\u884C\u52A8\u6B63\u6587\u3002`;
var DEFAULT_CONTEXT_FILTER = {
  historyWindow: 20,
  roleFilter: "all",
  maxCharsPerMessage: 0,
  regexEnabled: false,
  regexPattern: "",
  regexFlags: "gs",
  regexMode: "group1",
  regexNoMatch: "fallback_original"
};
var DEFAULT_PROMPT_TEMPLATES = {
  systemTemplate: DEFAULT_SYSTEM_TEMPLATE,
  turnTemplate: DEFAULT_TURN_TEMPLATE,
  includeCharCard: true
};
var DEFAULT_GLOBAL_SETTINGS = {
  enabled: true,
  plannerApiMode: "tavern",
  connectionProfileId: "",
  customApi: {
    apiUrl: "",
    apiKey: "",
    model: "",
    maxTokens: 1024,
    temperature: 0.7
  },
  replyPreset: "in_use",
  defaultRounds: 10,
  roundDelaySec: 0,
  loreBudgetChars: 12e3,
  defaultTask: "",
  stopRegex: "",
  contextFilter: { ...DEFAULT_CONTEXT_FILTER },
  promptTemplates: { ...DEFAULT_PROMPT_TEMPLATES },
  selectedEntries: {},
  showFloatingBall: true,
  ballBottom: 24,
  ballRight: 20
};
var DEFAULT_CHAT_STATE = {
  task: "",
  rounds: null,
  stopRegex: "",
  useCustomEntries: false,
  selectedEntries: {}
};
var VALID_MODES = /* @__PURE__ */ new Set(["tavern", "profile", "custom"]);
var VALID_ROLES = /* @__PURE__ */ new Set(["all", "dialog", "assistant_only"]);
var VALID_REGEX_MODES = /* @__PURE__ */ new Set(["full_match", "group1"]);
var VALID_NO_MATCH = /* @__PURE__ */ new Set(["fallback_original", "skip_message"]);
function clampInt(value, min, max, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}
function clampFloat(value, min, max, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}
function normalizeSelectedEntries(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [book, ids] of Object.entries(raw)) {
    const bookName = book.trim();
    if (!bookName || !Array.isArray(ids)) continue;
    const seen = /* @__PURE__ */ new Set();
    const list = [];
    for (const id of ids) {
      const s = String(id ?? "").trim();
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
function normalizeContextFilter(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const flagsRaw = typeof src.regexFlags === "string" ? src.regexFlags : DEFAULT_CONTEXT_FILTER.regexFlags;
  const cleanFlags = [...new Set(flagsRaw.replace(/[^gimsu]/g, "").split(""))].join("");
  return {
    historyWindow: clampInt(src.historyWindow, 1, 200, DEFAULT_CONTEXT_FILTER.historyWindow),
    roleFilter: VALID_ROLES.has(String(src.roleFilter)) ? src.roleFilter : DEFAULT_CONTEXT_FILTER.roleFilter,
    maxCharsPerMessage: clampInt(src.maxCharsPerMessage, 0, 5e4, DEFAULT_CONTEXT_FILTER.maxCharsPerMessage),
    regexEnabled: Boolean(src.regexEnabled),
    regexPattern: typeof src.regexPattern === "string" ? src.regexPattern : "",
    regexFlags: cleanFlags || "gs",
    regexMode: VALID_REGEX_MODES.has(String(src.regexMode)) ? src.regexMode : DEFAULT_CONTEXT_FILTER.regexMode,
    regexNoMatch: VALID_NO_MATCH.has(String(src.regexNoMatch)) ? src.regexNoMatch : DEFAULT_CONTEXT_FILTER.regexNoMatch
  };
}
function normalizePromptTemplates(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    systemTemplate: typeof src.systemTemplate === "string" && src.systemTemplate.trim() ? src.systemTemplate : DEFAULT_SYSTEM_TEMPLATE,
    turnTemplate: typeof src.turnTemplate === "string" && src.turnTemplate.trim() ? src.turnTemplate : DEFAULT_TURN_TEMPLATE,
    includeCharCard: typeof src.includeCharCard === "boolean" ? src.includeCharCard : DEFAULT_PROMPT_TEMPLATES.includeCharCard
  };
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
      model: typeof custom.model === "string" ? custom.model.trim() : "",
      maxTokens: clampInt(custom.maxTokens, 64, 16384, DEFAULT_GLOBAL_SETTINGS.customApi.maxTokens),
      temperature: clampFloat(custom.temperature, 0, 2, DEFAULT_GLOBAL_SETTINGS.customApi.temperature)
    },
    replyPreset: typeof src.replyPreset === "string" && src.replyPreset.trim() ? src.replyPreset.trim() : "in_use",
    defaultRounds: clampInt(src.defaultRounds, 1, 500, DEFAULT_GLOBAL_SETTINGS.defaultRounds),
    roundDelaySec: clampFloat(src.roundDelaySec, 0, 60, DEFAULT_GLOBAL_SETTINGS.roundDelaySec),
    loreBudgetChars: clampInt(src.loreBudgetChars, 500, 1e5, DEFAULT_GLOBAL_SETTINGS.loreBudgetChars),
    defaultTask: typeof src.defaultTask === "string" ? src.defaultTask : "",
    stopRegex: typeof src.stopRegex === "string" ? src.stopRegex : "",
    contextFilter: normalizeContextFilter(src.contextFilter),
    promptTemplates: normalizePromptTemplates(src.promptTemplates),
    selectedEntries: normalizeSelectedEntries(src.selectedEntries),
    showFloatingBall: typeof src.showFloatingBall === "boolean" ? src.showFloatingBall : DEFAULT_GLOBAL_SETTINGS.showFloatingBall,
    ballBottom: clampInt(src.ballBottom, 12, 600, DEFAULT_GLOBAL_SETTINGS.ballBottom),
    ballRight: clampInt(src.ballRight, 12, 600, DEFAULT_GLOBAL_SETTINGS.ballRight)
  };
}
function normalizeChatState(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rounds = src.rounds !== null && src.rounds !== void 0 && Number.isFinite(Number(src.rounds)) ? clampInt(src.rounds, 1, 500, DEFAULT_GLOBAL_SETTINGS.defaultRounds) : null;
  return {
    task: typeof src.task === "string" ? src.task : "",
    rounds,
    stopRegex: typeof src.stopRegex === "string" ? src.stopRegex : "",
    useCustomEntries: Boolean(src.useCustomEntries),
    selectedEntries: normalizeSelectedEntries(src.selectedEntries)
  };
}
function resolveEffectiveRunConfig(globalSettings, chatState) {
  return {
    task: chatState.task.trim() || globalSettings.defaultTask.trim(),
    rounds: chatState.rounds ?? globalSettings.defaultRounds,
    stopRegex: chatState.stopRegex.trim() || globalSettings.stopRegex.trim(),
    selectedEntries: chatState.useCustomEntries ? chatState.selectedEntries : globalSettings.selectedEntries
  };
}
function countSelectedEntries(map) {
  let total = 0;
  for (const ids of Object.values(map)) {
    total += ids.length;
  }
  return total;
}

// src/core/context.ts
function compileContextRegex(pattern, flags) {
  const trimmed = pattern.trim();
  if (!trimmed) return { regex: null, error: null };
  const cleanFlags = [...new Set(flags.replace(/[^gimsu]/g, "").split(""))].join("");
  try {
    return { regex: new RegExp(trimmed, cleanFlags), error: null };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : "\u65E0\u6548\u7684\u6B63\u5219\u8868\u8FBE\u5F0F"
    };
  }
}
function extractTextWithRegex(text, regex, mode) {
  const matches = [];
  if (regex.global) {
    const re = new RegExp(regex.source, regex.flags);
    let m;
    while ((m = re.exec(text)) !== null) {
      const picked = mode === "group1" && m[1] !== void 0 ? m[1] : m[0];
      if (picked) matches.push(picked);
      if (m[0].length === 0) {
        re.lastIndex++;
      }
    }
  } else {
    const m = regex.exec(text);
    if (m) {
      const picked = mode === "group1" && m[1] !== void 0 ? m[1] : m[0];
      if (picked) matches.push(picked);
    }
  }
  if (matches.length === 0) return null;
  return matches.join("\n").trim() || null;
}
function filterContextMessages(rawMessages, filter) {
  const compiled = filter.regexEnabled ? compileContextRegex(filter.regexPattern, filter.regexFlags) : { regex: null, error: null };
  const out = [];
  let totalChars = 0;
  let skippedCount = 0;
  for (const msg of rawMessages) {
    if (msg.isHidden) {
      skippedCount++;
      continue;
    }
    if (filter.roleFilter === "dialog" && msg.role === "system") {
      skippedCount++;
      continue;
    }
    if (filter.roleFilter === "assistant_only" && msg.role !== "assistant") {
      skippedCount++;
      continue;
    }
    let text = String(msg.message ?? "").trim();
    if (!text) {
      skippedCount++;
      continue;
    }
    if (filter.regexEnabled && compiled.regex) {
      const extracted = extractTextWithRegex(text, compiled.regex, filter.regexMode);
      if (extracted !== null) {
        text = extracted;
      } else if (filter.regexNoMatch === "skip_message") {
        skippedCount++;
        continue;
      }
    }
    if (filter.maxCharsPerMessage > 0 && text.length > filter.maxCharsPerMessage) {
      text = `${text.slice(0, filter.maxCharsPerMessage - 1)}\u2026`;
    }
    totalChars += text.length;
    out.push({ ...msg, message: text });
  }
  return {
    messages: out,
    regexError: compiled.error,
    totalChars,
    keptCount: out.length,
    skippedCount
  };
}

// src/core/worldbook.ts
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
function getEntryId(entry, index) {
  if (entry.uid !== void 0 && entry.uid !== null && String(entry.uid).trim() !== "") {
    return String(entry.uid);
  }
  const label = (entry.comment || entry.name || "").trim();
  return label ? `name:${label}` : `idx:${index}`;
}
function getEntryTitle(entry, index) {
  const title = (entry.comment || entry.name || "").trim();
  if (title) return title;
  const keys = entry.strategy?.keys ?? entry.key ?? entry.keys ?? [];
  if (Array.isArray(keys) && keys.length > 0) {
    return `[\u5173\u952E\u8BCD] ${keys.slice(0, 2).map(String).join(", ")}`;
  }
  return `\u672A\u547D\u540D\u6761\u76EE #${index + 1}`;
}
function summarizeWorldbookEntries(raw) {
  const entries = normalizeWorldbookEntries(raw);
  return entries.map((entry, idx) => {
    const keys = entry.strategy?.keys ?? entry.key ?? entry.keys ?? [];
    const keysPreview = Array.isArray(keys) ? keys.slice(0, 4).map(String).join(", ") : "";
    const content = typeof entry.content === "string" ? entry.content : "";
    return {
      id: getEntryId(entry, idx),
      title: getEntryTitle(entry, idx),
      keysPreview,
      charCount: content.length,
      disabled: entry.enabled === false || entry.disable === true,
      constant: entry.constant === true || entry.strategy?.type === "constant",
      content
    };
  });
}
function buildSelectedEntriesLore(books, selectedEntries, budgetChars = 12e3) {
  const chunks = [];
  let used = 0;
  let selectedCount = 0;
  let truncated = false;
  for (const book of books) {
    const wantedIds = selectedEntries[book.name];
    if (!wantedIds || wantedIds.length === 0) continue;
    const wantedSet = new Set(wantedIds);
    const entries = normalizeWorldbookEntries(book.entries);
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const id = getEntryId(entry, i);
      if (!wantedSet.has(id)) continue;
      const body = typeof entry.content === "string" ? entry.content.trim() : "";
      if (!body) continue;
      const title = getEntryTitle(entry, i);
      const block = `\u3010${book.name} / ${title}\u3011
${body}`;
      const sep = chunks.length > 0 ? 2 : 0;
      if (budgetChars > 0 && used + sep + block.length > budgetChars) {
        const remaining = budgetChars - used - sep;
        if (remaining > 80) {
          chunks.push(`${block.slice(0, remaining - 1)}\u2026`);
          used += sep + remaining;
          selectedCount++;
        }
        truncated = true;
        return { text: chunks.join("\n\n"), selectedCount, totalChars: used, truncated };
      }
      chunks.push(block);
      used += sep + block.length;
      selectedCount++;
    }
  }
  return {
    text: chunks.join("\n\n"),
    selectedCount,
    totalChars: used,
    truncated
  };
}

// src/core/planner.ts
function renderPromptTemplate(template, vars) {
  let out = template.replace(
    /\{\{#if\s+([a-zA-Z0-9_]+)\s*\}\}([\s\S]*?)\{\{\/if\}\}/g,
    (_, key, inner) => vars[key]?.trim() ? inner : ""
  );
  out = out.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => vars[key] ?? "");
  return out.replace(/\n{3,}/g, "\n\n").trim();
}
function buildCharacterCardSummary(character) {
  const parts = [];
  if (character.description.trim()) {
    parts.push(`\u89D2\u8272\u8BBE\u5B9A\uFF08${character.characterName || "\u89D2\u8272"}\uFF09\uFF1A
${character.description.trim()}`);
  }
  if (character.personality.trim()) {
    parts.push(`\u89D2\u8272\u6027\u683C\uFF1A
${character.personality.trim()}`);
  }
  if (character.scenario.trim()) {
    parts.push(`\u5F53\u524D\u573A\u666F\uFF1A
${character.scenario.trim()}`);
  }
  return parts.join("\n\n");
}
function buildPlannerMessages(input) {
  const { character, filteredMessages, task, loreText, round, totalRounds, templates } = input;
  const userName = character.userName || "\u73A9\u5BB6";
  const charName = character.characterName || "\u89D2\u8272";
  const charCard = templates.includeCharCard ? buildCharacterCardSummary(character) : "";
  const vars = {
    user: userName,
    char: charName,
    task: task.trim(),
    worldbook: loreText.trim(),
    char_card: charCard,
    char_description: character.description.trim(),
    char_personality: character.personality.trim(),
    scenario: character.scenario.trim(),
    round: String(round),
    total_rounds: String(totalRounds)
  };
  const systemText = renderPromptTemplate(templates.systemTemplate, vars);
  const turnText = renderPromptTemplate(templates.turnTemplate, vars);
  const messages = [];
  if (systemText) {
    messages.push({ role: "system", content: systemText });
  }
  for (const msg of filteredMessages) {
    const text = msg.message.trim();
    if (!text) continue;
    messages.push({ role: msg.role, content: text });
  }
  if (turnText) {
    messages.push({ role: "user", content: turnText });
  }
  return messages;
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
function abortableSleep(ms, signal) {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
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
    lastPlannedAction: "",
    matchedStopRegex: false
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
  async loadBooksForSelection(selectedEntries) {
    const names = Object.keys(selectedEntries).filter((k) => selectedEntries[k]?.length > 0);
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
      return { completedRounds: 0, stopped: false, matchedStopRegex: false };
    }
    const startChar = this.host.getCharacterContext();
    if (!startChar) {
      const msg = "\u5F53\u524D\u6CA1\u6709\u6253\u5F00\u7684\u89D2\u8272\u6216\u7FA4\u804A\uFF0C\u65E0\u6CD5\u5F00\u59CB\u4EFB\u52A1\u3002";
      this.emit({ phase: "error", lastError: msg, statusText: msg });
      throw new Error(msg);
    }
    const effective = resolveEffectiveRunConfig(request.globalSettings, request.chatState);
    const manualText = (request.manualAction ?? "").trim();
    const rawRounds = request.rounds ?? effective.rounds;
    const totalRounds = manualText ? 1 : Math.max(1, Math.min(500, Math.round(Number(rawRounds) || 1)));
    if (request.globalSettings.contextFilter.regexEnabled && request.globalSettings.contextFilter.regexPattern.trim()) {
      const check = compileContextRegex(
        request.globalSettings.contextFilter.regexPattern,
        request.globalSettings.contextFilter.regexFlags
      );
      if (check.error) {
        const msg = `\u4E0A\u4E0B\u6587\u63D0\u53D6\u6B63\u5219\u8BED\u6CD5\u9519\u8BEF\uFF1A${check.error}`;
        this.emit({ phase: "error", lastError: msg, statusText: msg });
        throw new Error(msg);
      }
    }
    let stopRe = null;
    if (effective.stopRegex) {
      const check = compileContextRegex(effective.stopRegex, "i");
      if (check.error) {
        const msg = `\u505C\u6B62\u6761\u4EF6\u6B63\u5219\u8BED\u6CD5\u9519\u8BEF\uFF1A${check.error}`;
        this.emit({ phase: "error", lastError: msg, statusText: msg });
        throw new Error(msg);
      }
      stopRe = check.regex;
    }
    this.stopRequested = false;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    let completedRounds = 0;
    let matchedStopRegex = false;
    this.emit({
      busy: true,
      phase: "planning",
      currentRound: 0,
      totalRounds,
      lastError: null,
      matchedStopRegex: false,
      statusText: `\u51C6\u5907\u5F00\u59CB\uFF08\u5171 ${totalRounds} \u8F6E\uFF09\u2026`
    });
    try {
      const books = await this.loadBooksForSelection(effective.selectedEntries);
      const selectedLore = buildSelectedEntriesLore(
        books,
        effective.selectedEntries,
        request.globalSettings.loreBudgetChars
      );
      for (let i = 0; i < totalRounds; i++) {
        if (this.stopRequested || signal.aborted) break;
        const currentChar = this.host.getCharacterContext();
        if (!currentChar || currentChar.chatId !== startChar.chatId) {
          throw new Error("\u68C0\u6D4B\u5230\u5F53\u524D\u804A\u5929\u5DF2\u5207\u6362\uFF0C\u5DF2\u81EA\u52A8\u4E2D\u6B62\u4EFB\u52A1\u3002");
        }
        const roundNum = i + 1;
        const rawRecent = this.host.getRecentMessages(request.globalSettings.contextFilter.historyWindow);
        const filtered = filterContextMessages(rawRecent, request.globalSettings.contextFilter);
        let action = "";
        if (i === 0 && manualText) {
          action = manualText;
          this.emit({
            phase: "sending_user",
            currentRound: roundNum,
            lastPlannedAction: action,
            statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u53D1\u9001\u624B\u52A8\u884C\u52A8\u2026`
          });
        } else {
          this.emit({
            phase: "planning",
            currentRound: roundNum,
            statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1AAI \u89C4\u5212\u73A9\u5BB6\u884C\u52A8\u2026`
          });
          const plannerMessages = buildPlannerMessages({
            character: currentChar,
            filteredMessages: filtered.messages,
            task: effective.task,
            loreText: selectedLore.text,
            round: roundNum,
            totalRounds,
            templates: request.globalSettings.promptTemplates
          });
          const rawPlan = await this.host.generatePlan(plannerMessages, request.globalSettings, signal);
          if (this.stopRequested || signal.aborted) break;
          action = sanitizePlannedAction(rawPlan, currentChar.userName);
          if (!action) {
            throw new Error("AI \u672A\u751F\u6210\u6709\u6548\u7684\u73A9\u5BB6\u884C\u52A8\uFF0C\u8BF7\u68C0\u67E5 API \u6216 Prompt \u914D\u7F6E\u3002");
          }
          this.emit({
            phase: "sending_user",
            currentRound: roundNum,
            lastPlannedAction: action,
            statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u53D1\u9001\u73A9\u5BB6\u884C\u52A8\u2026`
          });
        }
        if (this.stopRequested || signal.aborted) break;
        this.emit({
          phase: "waiting_reply",
          currentRound: roundNum,
          statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u7B49\u5F85\u89D2\u8272\u56DE\u590D\u2026`
        });
        await this.withReplyPreset(
          request.globalSettings.replyPreset,
          () => this.host.sendUserMessageAndWaitReply(action, signal)
        );
        completedRounds = roundNum;
        if (stopRe && !this.stopRequested && !signal.aborted) {
          const latest = this.host.getRecentMessages(4);
          const lastAssistant = [...latest].reverse().find((m) => m.role === "assistant");
          if (lastAssistant && stopRe.test(lastAssistant.message)) {
            matchedStopRegex = true;
            break;
          }
        }
        if (i + 1 < totalRounds && request.globalSettings.roundDelaySec > 0 && !this.stopRequested && !signal.aborted) {
          this.emit({
            phase: "cooldown",
            currentRound: roundNum,
            statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\u5B8C\u6210\uFF0C\u7B49\u5F85 ${request.globalSettings.roundDelaySec}s\u2026`
          });
          await abortableSleep(request.globalSettings.roundDelaySec * 1e3, signal);
        }
      }
      const stopped = this.stopRequested || signal.aborted;
      const doneStatus = matchedStopRegex ? `\u5DF2\u547D\u4E2D\u505C\u6B62\u6761\u4EF6\uFF08\u5B8C\u6210 ${completedRounds}/${totalRounds} \u8F6E\uFF09` : stopped ? `\u5DF2\u624B\u52A8\u505C\u6B62\uFF08\u5B8C\u6210 ${completedRounds}/${totalRounds} \u8F6E\uFF09` : `\u4EFB\u52A1\u5B8C\u6210\uFF08\u5171 ${completedRounds} \u8F6E\uFF09`;
      this.emit({
        busy: false,
        phase: "idle",
        matchedStopRegex,
        statusText: doneStatus
      });
      return { completedRounds, stopped, matchedStopRegex };
    } catch (err) {
      const stopped = this.stopRequested || signal.aborted;
      if (stopped) {
        this.emit({
          busy: false,
          phase: "idle",
          statusText: `\u5DF2\u624B\u52A8\u505C\u6B62\uFF08\u5B8C\u6210 ${completedRounds}/${totalRounds} \u8F6E\uFF09`
        });
        return { completedRounds, stopped: true, matchedStopRegex: false };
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
  DEFAULT_CONTEXT_FILTER,
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_PROMPT_TEMPLATES,
  DEFAULT_SYSTEM_TEMPLATE,
  DEFAULT_TURN_TEMPLATE,
  buildCharacterCardSummary,
  buildPlannerMessages,
  buildSelectedEntriesLore,
  compileContextRegex,
  countSelectedEntries,
  extractTextWithRegex,
  filterContextMessages,
  getEntryId,
  getEntryTitle,
  normalizeChatState,
  normalizeContextFilter,
  normalizeGlobalSettings,
  normalizePromptTemplates,
  normalizeSelectedEntries,
  normalizeWorldbookEntries,
  renderPromptTemplate,
  resolveEffectiveRunConfig,
  sanitizePlannedAction,
  summarizeWorldbookEntries
};
