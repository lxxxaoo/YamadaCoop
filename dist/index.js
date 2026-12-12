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
    for (let m = re.exec(text); m !== null; m = re.exec(text)) {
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
      const shouldApply = filter.regexApplyScope === "all" || msg.role === "assistant";
      if (shouldApply) {
        const extracted = extractTextWithRegex(text, compiled.regex, filter.regexMode);
        if (extracted !== null) {
          text = extracted;
        } else if (filter.regexNoMatch === "skip_message") {
          skippedCount++;
          continue;
        }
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

// src/core/options.ts
function extractAutoOptions(messageText, settings) {
  const blockPat = settings.blockPattern.trim();
  const itemPat = settings.itemPattern.trim();
  if (!blockPat || !itemPat) {
    return { matchedBlock: false, options: [], error: null };
  }
  let blockRe;
  try {
    blockRe = new RegExp(blockPat, "is");
  } catch (err) {
    return {
      matchedBlock: false,
      options: [],
      error: `\u5B9A\u4F4D\u5757\u6B63\u5219\u9519\u8BEF\uFF1A${err instanceof Error ? err.message : String(err)}`
    };
  }
  let itemRe;
  try {
    itemRe = new RegExp(itemPat, "gm");
  } catch (err) {
    return {
      matchedBlock: false,
      options: [],
      error: `\u5B9A\u4F4D\u9009\u9879\u6B63\u5219\u9519\u8BEF\uFF1A${err instanceof Error ? err.message : String(err)}`
    };
  }
  const blockMatch = blockRe.exec(messageText);
  if (!blockMatch) {
    return { matchedBlock: false, options: [], error: null };
  }
  const blockContent = (blockMatch[1] !== void 0 ? blockMatch[1] : blockMatch[0]).trim();
  if (!blockContent) {
    return { matchedBlock: true, options: [], error: null };
  }
  const options = [];
  for (let m = itemRe.exec(blockContent); m !== null; m = itemRe.exec(blockContent)) {
    const picked = (m[1] !== void 0 ? m[1] : m[0]).trim();
    if (picked) {
      options.push(picked);
    }
    if (m[0].length === 0) {
      itemRe.lastIndex++;
    }
  }
  return { matchedBlock: true, options, error: null };
}
function pickAutoOption(options, settings, roundZeroBased, rng = Math.random) {
  if (options.length === 0) return null;
  let index = 0;
  if (settings.selectMode === "fixed") {
    const wanted = Math.max(1, Math.round(settings.fixedIndex || 1)) - 1;
    index = Math.min(options.length - 1, wanted);
  } else if (settings.selectMode === "cycle") {
    index = Math.abs(roundZeroBased) % options.length;
  } else {
    index = Math.min(options.length - 1, Math.floor(rng() * options.length));
  }
  return { index, text: options[index] };
}

// src/core/planner.ts
var AI_STOP_RULE_TEXT = "\u505C\u6B62\u5224\u5B9A\uFF1A\u5F53\u4F60\u786E\u8BA4\u672C\u6B21\u4EFB\u52A1\u76EE\u6807\u5DF2\u8FBE\u6210\u3001\u76EE\u6807\u4E8B\u4EF6\u5206\u652F\u5DF2\u7ED3\u675F\uFF0C\u6216\u5267\u60C5\u5DF2\u660E\u786E\u65E0\u6CD5\u7EE7\u7EED\u63A8\u8FDB\u65F6\uFF0C\u8BF7\u4E0D\u8981\u8F93\u51FA\u73A9\u5BB6\u884C\u52A8\uFF0C\u53EA\u8F93\u51FA [YAMADA_STOP: \u7B80\u77ED\u539F\u56E0] \u5373\u53EF\u81EA\u52A8\u7ED3\u675F\u4EFB\u52A1\u3002";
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
  const {
    character,
    filteredMessages,
    task,
    loreText,
    variablesText = "",
    enableAiStop = true,
    round,
    totalRounds,
    skeleton,
    aiContext
  } = input;
  const userName = character.userName || "\u73A9\u5BB6";
  const charName = character.characterName || "\u89D2\u8272";
  const charCard = aiContext.includeCharCard ? buildCharacterCardSummary(character) : "";
  const persona = aiContext.includePersona ? (character.personaDescription ?? "").trim() : "";
  const rules = (aiContext.globalRules ?? "").trim();
  const vars = {
    user: userName,
    char: charName,
    persona,
    rules,
    task: task.trim(),
    worldbook: loreText.trim(),
    variables: variablesText.trim(),
    ai_stop_rule: enableAiStop ? AI_STOP_RULE_TEXT : "",
    char_card: charCard,
    char_description: character.description.trim(),
    char_personality: character.personality.trim(),
    scenario: character.scenario.trim(),
    round: String(round),
    total_rounds: String(totalRounds)
  };
  let systemText = renderPromptTemplate(skeleton.systemTemplate, vars);
  if (rules && !skeleton.systemTemplate.includes("rules")) {
    systemText = systemText ? `${systemText}

\u3010\u73A9\u5BB6\u626E\u6F14\u6307\u5357\u4E0E\u8F93\u51FA\u7EA6\u675F\u3011
${rules}` : rules;
  }
  if (persona && !skeleton.systemTemplate.includes("persona")) {
    systemText = systemText ? `${systemText}

\u3010\u73A9\u5BB6\u89D2\u8272\u8BBE\u5B9A\uFF08${userName}\uFF09\u3011
${persona}` : persona;
  }
  if (enableAiStop && !skeleton.systemTemplate.includes("ai_stop_rule")) {
    systemText = systemText ? `${systemText}

${AI_STOP_RULE_TEXT}` : AI_STOP_RULE_TEXT;
  }
  const turnText = renderPromptTemplate(skeleton.turnTemplate, vars);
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
function parseAiStopSignal(raw) {
  const cleaned = String(raw ?? "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const match = cleaned.match(/\[\s*YAMADA_STOP(?:\s*[:：]\s*([^\]]*))?\s*\]/i);
  if (!match) {
    return { shouldStop: false, reason: "" };
  }
  return {
    shouldStop: true,
    reason: (match[1] ?? "").trim() || "AI \u5224\u5B9A\u4EFB\u52A1\u5DF2\u5B8C\u6210"
  };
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

// src/core/variables.ts
function readDotPath(root, path) {
  const parts = path.trim().split(".").map((p) => p.trim()).filter(Boolean);
  let cur = root;
  for (const part of parts) {
    if (cur === null || cur === void 0 || typeof cur !== "object") {
      return void 0;
    }
    cur = cur[part];
  }
  return cur;
}
function parseVariablePaths(raw) {
  return raw.split(/[\n,，]+/).map((s) => s.trim()).filter(Boolean);
}
function formatSelectedVariables(varRoot, pathsRaw, budgetChars = 4e3) {
  const paths = parseVariablePaths(pathsRaw);
  if (!varRoot || paths.length === 0) {
    return { text: "", snapshotKey: "", foundCount: 0 };
  }
  const sections = [];
  const snapParts = [];
  let foundCount = 0;
  for (const p of paths) {
    const val = readDotPath(varRoot, p);
    snapParts.push(`${p}=${JSON.stringify(val ?? null)}`);
    if (val === void 0) continue;
    foundCount++;
    const rendered = typeof val === "string" ? val : JSON.stringify(val, null, 2);
    sections.push(`\u3010${p}\u3011
${rendered}`);
  }
  let text = sections.join("\n\n");
  if (budgetChars > 0 && text.length > budgetChars) {
    text = `${text.slice(0, budgetChars - 1)}\u2026`;
  }
  return {
    text,
    snapshotKey: snapParts.join("|"),
    foundCount
  };
}
function evaluateVariableCondition(varRoot, expr) {
  const trimmed = expr.trim();
  if (!trimmed || !varRoot) return false;
  const match = trimmed.match(/^(.+?)\s*(==|!=|>=|<=|>|<|includes)\s*(.+)$/);
  if (!match) return false;
  const [, rawPath, op, rawExpected] = match;
  const actual = readDotPath(varRoot, rawPath.trim());
  if (actual === void 0) return false;
  const cleanExpected = rawExpected.trim().replace(/^["']|["']$/g, "");
  if (op === "includes") {
    if (Array.isArray(actual)) return actual.map(String).includes(cleanExpected);
    return String(actual).includes(cleanExpected);
  }
  if (op === "==" || op === "!=") {
    const eq = String(actual) === cleanExpected;
    return op === "==" ? eq : !eq;
  }
  const aNum = Number(actual);
  const bNum = Number(cleanExpected);
  if (!Number.isFinite(aNum) || !Number.isFinite(bNum)) return false;
  if (op === ">=") return aNum >= bNum;
  if (op === "<=") return aNum <= bNum;
  if (op === ">") return aNum > bNum;
  if (op === "<") return aNum < bNum;
  return false;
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
function formatSelectiveLogic(logic) {
  switch (logic) {
    case 0:
    case "and_any":
      return "\u5339\u914D\u4EFB\u610F";
    case 1:
    case "not_all":
      return "\u4E0D\u5168\u5339\u914D";
    case 2:
    case "not_any":
      return "\u5747\u4E0D\u5339\u914D";
    case 3:
    case "and_all":
      return "\u5168\u90E8\u5339\u914D";
    default:
      return "\u5339\u914D\u4EFB\u610F";
  }
}
function formatEntryMeta(entry) {
  const parts = [];
  const isConstant = entry.constant === true || entry.strategy?.type === "constant";
  const isVectorized = entry.vectorized === true || entry.strategy?.type === "vectorized";
  const isDisabled = entry.enabled === false || entry.disable === true;
  if (isConstant) {
    parts.push("\u89E6\u53D1: \u84DD\u706F\u5E38\u9A7B");
  } else if (isVectorized) {
    parts.push("\u89E6\u53D1: \u5411\u91CF\u5339\u914D");
  } else {
    parts.push("\u89E6\u53D1: \u7EFF\u706F\u5173\u952E\u8BCD");
  }
  const rawPrimary = entry.strategy?.keys ?? entry.key ?? entry.keys ?? [];
  const primaryKeys = Array.isArray(rawPrimary) ? rawPrimary.map((k) => String(k).trim()).filter(Boolean) : [];
  if (primaryKeys.length > 0) {
    parts.push(`\u4E3B\u6FC0\u6D3B\u8BCD: ${primaryKeys.join(", ")}`);
  }
  const rawSecondary = entry.strategy?.keys_secondary?.keys ?? entry.keysecondary ?? [];
  const secondaryKeys = Array.isArray(rawSecondary) ? rawSecondary.map((k) => String(k).trim()).filter(Boolean) : [];
  const useSecondary = entry.selective !== false && secondaryKeys.length > 0;
  if (useSecondary) {
    const logic = entry.strategy?.keys_secondary?.logic ?? entry.selectiveLogic;
    parts.push(`\u526F\u6FC0\u6D3B\u8BCD(${formatSelectiveLogic(logic)}): ${secondaryKeys.join(", ")}`);
  }
  if (entry.useProbability !== false && typeof entry.probability === "number" && entry.probability >= 0 && entry.probability < 100) {
    parts.push(`\u89E6\u53D1\u6982\u7387: ${entry.probability}%`);
  }
  if (isDisabled) {
    parts.push("\u72B6\u6001: \u5DF2\u7981\u7528");
  }
  return `[\u5143\u4FE1\u606F] ${parts.join(" | ")}`;
}
function buildSelectedEntriesLore(books, selectedEntries, budgetChars = 12e3, options) {
  const chunks = [];
  let used = 0;
  let selectedCount = 0;
  let truncated = false;
  const includeMeta = Boolean(options?.includeMeta);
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
      const metaLine = includeMeta ? `${formatEntryMeta(entry)}
` : "";
      const block = `\u3010${book.name} / ${title}\u3011
${metaLine}${body}`;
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
function estimateTokens(text) {
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else nonAscii++;
  }
  return Math.ceil(ascii / 4 + nonAscii / 1.5);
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
    matchedStopRegex: false,
    startedAt: null,
    finishedAt: null,
    avgRoundMs: null
  };
  listeners = /* @__PURE__ */ new Set();
  logListeners = /* @__PURE__ */ new Set();
  logs = [];
  abortController = null;
  stopRequested = false;
  getSnapshot() {
    return { ...this.snapshot };
  }
  getLogs() {
    return [...this.logs];
  }
  clearLogs() {
    this.logs = [];
    for (const cb of this.logListeners) cb([]);
  }
  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }
  subscribeLogs(listener) {
    this.logListeners.add(listener);
    listener(this.getLogs());
    return () => {
      this.logListeners.delete(listener);
    };
  }
  appendExternalLog(level, message, durationMs) {
    this.pushLog(level, this.snapshot.currentRound, message, durationMs);
  }
  pushLog(level, round, message, durationMs) {
    const entry = {
      timestamp: Date.now(),
      level,
      round,
      message,
      durationMs
    };
    this.logs.push(entry);
    if (this.logs.length > 500) {
      this.logs = this.logs.slice(-500);
    }
    const copy = this.getLogs();
    for (const cb of this.logListeners) cb(copy);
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
  async buildDryRun(request) {
    const charCtx = this.host.getCharacterContext() ?? {
      chatId: "preview",
      characterName: "\u5F53\u524D\u89D2\u8272",
      userName: "\u73A9\u5BB6",
      personaDescription: "",
      description: "",
      personality: "",
      scenario: ""
    };
    const { globalSettings, chatState } = request;
    const totalRounds = Math.max(1, Math.min(500, Math.round(Number(request.rounds ?? chatState.rounds) || 1)));
    const rawRecent = this.host.getRecentMessages(chatState.aiContext.contextFilter.historyWindow);
    const filtered = filterContextMessages(rawRecent, chatState.aiContext.contextFilter);
    const books = await this.loadBooksForSelection(chatState.aiContext.selectedEntries);
    const selectedLore = buildSelectedEntriesLore(
      books,
      chatState.aiContext.selectedEntries,
      chatState.aiContext.loreBudgetChars,
      { includeMeta: chatState.aiContext.includeLoreMeta }
    );
    const latestVars = this.host.getLatestVariables();
    const varsFormatted = formatSelectedVariables(latestVars, chatState.aiContext.variablePaths);
    const messages = buildPlannerMessages({
      character: charCtx,
      filteredMessages: filtered.messages,
      task: chatState.task,
      loreText: selectedLore.text,
      variablesText: varsFormatted.text,
      enableAiStop: chatState.stopRules.enableAiStop,
      round: 1,
      totalRounds,
      skeleton: globalSettings.promptSkeleton,
      aiContext: chatState.aiContext
    });
    const fullText = messages.map((m) => m.content).join("\n");
    return {
      messages,
      totalChars: fullText.length,
      estimatedTokens: estimateTokens(fullText),
      keptMessages: filtered.keptCount,
      skippedMessages: filtered.skippedCount,
      selectedEntriesCount: selectedLore.selectedCount,
      variablesFoundCount: varsFormatted.foundCount,
      regexError: filtered.regexError
    };
  }
  async run(request) {
    if (this.snapshot.busy) {
      return { completedRounds: 0, stopped: false, matchedStopRegex: false, stoppedByAi: false };
    }
    const startChar = this.host.getCharacterContext();
    if (!startChar) {
      const msg = "\u5F53\u524D\u6CA1\u6709\u6253\u5F00\u7684\u89D2\u8272\u6216\u7FA4\u804A\uFF0C\u65E0\u6CD5\u5F00\u59CB\u4EFB\u52A1\u3002";
      this.emit({ phase: "error", lastError: msg, statusText: msg });
      throw new Error(msg);
    }
    const manualText = (request.manualAction ?? "").trim();
    const rawRounds = request.rounds ?? request.chatState.rounds;
    const totalRounds = manualText ? 1 : Math.max(1, Math.min(500, Math.round(Number(rawRounds) || 1)));
    const initCtxFilter = request.chatState.aiContext.contextFilter;
    if (initCtxFilter.regexEnabled && initCtxFilter.regexPattern.trim()) {
      const check = compileContextRegex(initCtxFilter.regexPattern, initCtxFilter.regexFlags);
      if (check.error) {
        const msg = `\u4E0A\u4E0B\u6587\u63D0\u53D6\u6B63\u5219\u8BED\u6CD5\u9519\u8BEF\uFF1A${check.error}`;
        this.emit({ phase: "error", lastError: msg, statusText: msg });
        throw new Error(msg);
      }
    }
    if (request.chatState.stopRules.stopRegex.trim()) {
      const check = compileContextRegex(request.chatState.stopRules.stopRegex, "i");
      if (check.error) {
        const msg = `\u505C\u6B62\u6761\u4EF6\u6B63\u5219\u8BED\u6CD5\u9519\u8BEF\uFF1A${check.error}`;
        this.emit({ phase: "error", lastError: msg, statusText: msg });
        throw new Error(msg);
      }
    }
    this.stopRequested = false;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    let completedRounds = 0;
    let matchedStopRegex = false;
    let stoppedByAi = false;
    let stopReason = "";
    let prevVarSnap = formatSelectedVariables(
      this.host.getLatestVariables(),
      request.chatState.aiContext.variablePaths
    ).snapshotKey;
    let unchangedStreak = 0;
    const runStartedAt = Date.now();
    const roundDurations = [];
    const modeLabel = request.chatState.actionMode === "option" ? request.chatState.autoOption.fallbackToAi ? "\u9009\u9879\u76F4\u9009\u2192\u56DE\u9000AI" : "\u7EAF\u9009\u9879\u76F4\u9009" : "AI\u751F\u6210";
    this.emit({
      busy: true,
      phase: "planning",
      currentRound: 0,
      totalRounds,
      lastError: null,
      matchedStopRegex: false,
      startedAt: runStartedAt,
      finishedAt: null,
      avgRoundMs: null,
      statusText: `\u51C6\u5907\u5F00\u59CB\uFF08${modeLabel} \xB7 \u5171 ${totalRounds} \u8F6E\uFF09\u2026`
    });
    this.pushLog(
      "info",
      0,
      `\u5F00\u59CB\u4EFB\u52A1 [${modeLabel}]\uFF1A\u76EE\u6807 ${totalRounds} \u8F6E${request.chatState.task ? ` \xB7 ${request.chatState.task.slice(0, 60)}` : ""}`
    );
    let cachedBooksSig = "";
    let cachedBooks = [];
    try {
      for (let i = 0; i < totalRounds; i++) {
        if (this.stopRequested || signal.aborted) break;
        const currentChar = this.host.getCharacterContext();
        if (!currentChar || currentChar.chatId !== startChar.chatId) {
          throw new Error("\u68C0\u6D4B\u5230\u5F53\u524D\u804A\u5929\u5DF2\u5207\u6362\uFF0C\u5DF2\u81EA\u52A8\u4E2D\u6B62\u4EFB\u52A1\u3002");
        }
        const live = request.getLatestConfig ? request.getLatestConfig() : request;
        const liveGlobal = live.globalSettings;
        const liveChat = live.chatState;
        const liveAi = liveChat.aiContext;
        const liveStop = liveChat.stopRules;
        const stopRe = liveStop.stopRegex.trim() ? compileContextRegex(liveStop.stopRegex, "i").regex : null;
        const roundNum = i + 1;
        const roundStartAt = Date.now();
        const rawRecent = this.host.getRecentMessages(liveAi.contextFilter.historyWindow);
        const filtered = filterContextMessages(rawRecent, liveAi.contextFilter);
        let action = "";
        if (i === 0 && manualText) {
          action = manualText;
          this.pushLog("info", roundNum, `[\u624B\u52A8] ${action.slice(0, 80)}${action.length > 80 ? "\u2026" : ""}`);
          this.emit({
            phase: "sending_user",
            currentRound: roundNum,
            lastPlannedAction: action,
            statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u53D1\u9001\u624B\u52A8\u884C\u52A8\u2026`
          });
        } else {
          let pickedDirectly = false;
          if (liveChat.actionMode === "option") {
            const lastAssistant = [...rawRecent].reverse().find((m) => m.role === "assistant");
            if (lastAssistant) {
              const extracted = extractAutoOptions(lastAssistant.message, liveChat.autoOption);
              if (extracted.error) throw new Error(extracted.error);
              const chosen = pickAutoOption(extracted.options, liveChat.autoOption, i);
              if (chosen) {
                action = chosen.text;
                pickedDirectly = true;
                this.pushLog(
                  "info",
                  roundNum,
                  `[\u76F4\u9009 #${chosen.index + 1}/${extracted.options.length}] ${action.slice(0, 80)}${action.length > 80 ? "\u2026" : ""}`
                );
                this.emit({
                  phase: "sending_user",
                  currentRound: roundNum,
                  lastPlannedAction: action,
                  statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u76F4\u9009\u9009\u9879 #${chosen.index + 1}\u2026`
                });
              }
            }
            if (!pickedDirectly) {
              if (!liveChat.autoOption.fallbackToAi) {
                throw new Error(
                  "\u7EAF\u9009\u9879\u76F4\u9009\u6A21\u5F0F\u4E0B\u672A\u4ECE\u6700\u65B0\u89D2\u8272\u56DE\u590D\u5339\u914D\u5230\u4EFB\u4F55\u9009\u9879\uFF0C\u5DF2\u505C\u6B62\u4EFB\u52A1\uFF08\u53EF\u5728\u8FD0\u884C\u9875\u52FE\u9009\u300C\u672A\u547D\u4E2D\u65F6\u56DE\u9000\u81F3 AI\u300D\uFF09\u3002"
                );
              }
              this.pushLog("info", roundNum, "\u672A\u5339\u914D\u5230\u9009\u9879\uFF0C\u6309\u914D\u7F6E\u56DE\u9000\u81F3 AI \u751F\u6210");
            }
          }
          if (!pickedDirectly) {
            const booksSig = JSON.stringify(liveAi.selectedEntries);
            if (booksSig !== cachedBooksSig) {
              cachedBooks = await this.loadBooksForSelection(liveAi.selectedEntries);
              cachedBooksSig = booksSig;
            }
            const selectedLore = buildSelectedEntriesLore(cachedBooks, liveAi.selectedEntries, liveAi.loreBudgetChars, {
              includeMeta: liveAi.includeLoreMeta
            });
            const varsBefore = formatSelectedVariables(this.host.getLatestVariables(), liveAi.variablePaths);
            const plannerMessages = buildPlannerMessages({
              character: currentChar,
              filteredMessages: filtered.messages,
              task: liveChat.task,
              loreText: selectedLore.text,
              variablesText: varsBefore.text,
              enableAiStop: liveStop.enableAiStop,
              round: roundNum,
              totalRounds,
              skeleton: liveGlobal.promptSkeleton,
              aiContext: liveAi
            });
            const maxAttempts = 1 + Math.max(0, Math.min(10, liveGlobal.maxRetries));
            const retryMs = Math.max(1, liveGlobal.retryDelaySec || 3) * 1e3;
            let rawPlan = "";
            let lastErr = null;
            const planStartAt = Date.now();
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
              if (this.stopRequested || signal.aborted) break;
              this.emit({
                phase: "planning",
                currentRound: roundNum,
                statusText: attempt === 1 ? `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u751F\u6210\u73A9\u5BB6\u56DE\u590D\u2026` : `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u91CD\u8BD5\u751F\u6210\u73A9\u5BB6\u56DE\u590D (${attempt}/${maxAttempts})\u2026`
              });
              try {
                rawPlan = await this.host.generatePlan(plannerMessages, liveGlobal, signal);
                const checkStop = liveStop.enableAiStop && parseAiStopSignal(rawPlan).shouldStop;
                if (!checkStop && !sanitizePlannedAction(rawPlan, currentChar.userName)) {
                  throw new Error("AI \u8FD4\u56DE\u4E86\u7A7A\u7684\u73A9\u5BB6\u884C\u52A8");
                }
                lastErr = null;
                break;
              } catch (err) {
                lastErr = err;
                this.pushLog(
                  "warn",
                  roundNum,
                  `\u73A9\u5BB6\u56DE\u590D\u751F\u6210\u5931\u8D25 (${attempt}/${maxAttempts})\uFF1A${err instanceof Error ? err.message : String(err)}${attempt < maxAttempts ? `\uFF0C${liveGlobal.retryDelaySec}s \u540E\u91CD\u8BD5` : ""}`
                );
                if (this.stopRequested || signal.aborted || attempt >= maxAttempts) break;
                await abortableSleep(retryMs, signal);
              }
            }
            if (this.stopRequested || signal.aborted) break;
            if (lastErr) throw lastErr;
            const planMs = Date.now() - planStartAt;
            if (liveStop.enableAiStop) {
              const aiStop = parseAiStopSignal(rawPlan);
              if (aiStop.shouldStop) {
                stoppedByAi = true;
                matchedStopRegex = true;
                stopReason = `AI \u5224\u5B9A\u505C\u6B62\uFF1A${aiStop.reason}`;
                this.pushLog("success", roundNum, stopReason, planMs);
                break;
              }
            }
            action = sanitizePlannedAction(rawPlan, currentChar.userName);
            if (!action) {
              throw new Error("AI \u672A\u751F\u6210\u6709\u6548\u7684\u73A9\u5BB6\u884C\u52A8\uFF0C\u8BF7\u68C0\u67E5 API \u6216 Prompt \u914D\u7F6E\u3002");
            }
            this.pushLog("info", roundNum, `[AI] ${action.slice(0, 80)}${action.length > 80 ? "\u2026" : ""}`, planMs);
            this.emit({
              phase: "sending_user",
              currentRound: roundNum,
              lastPlannedAction: action,
              statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u53D1\u9001\u73A9\u5BB6\u884C\u52A8\u2026`
            });
          }
        }
        if (this.stopRequested || signal.aborted) break;
        const replyMaxAttempts = 1 + Math.max(0, Math.min(10, liveGlobal.maxRetries));
        const replyRetryMs = Math.max(1, liveGlobal.retryDelaySec || 3) * 1e3;
        const replyStartAt = Date.now();
        let waitedMvuFlag = false;
        let replyErr = null;
        for (let attempt = 1; attempt <= replyMaxAttempts; attempt++) {
          if (this.stopRequested || signal.aborted) break;
          this.emit({
            phase: "waiting_reply",
            currentRound: roundNum,
            statusText: attempt === 1 ? `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u7B49\u5F85\u89D2\u8272\u56DE\u590D\u2026` : `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u91CD\u8BD5\u89D2\u8272\u56DE\u590D (${attempt}/${replyMaxAttempts})\u2026`
          });
          try {
            await this.host.sendUserMessageAndWaitReply(action, signal, {
              waitForMvu: liveGlobal.waitForMvu,
              mvuWaitTimeoutSec: liveGlobal.mvuWaitTimeoutSec,
              retryReplyOnly: attempt > 1,
              onWaitingMvu: () => {
                waitedMvuFlag = true;
                this.emit({
                  phase: "waiting_mvu",
                  currentRound: roundNum,
                  statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u7B49\u5F85\u5F02\u6B65 MVU \u53D8\u91CF\u66F4\u65B0\u2026`
                });
              }
            });
            replyErr = null;
            break;
          } catch (err) {
            replyErr = err;
            this.pushLog(
              "warn",
              roundNum,
              `\u89D2\u8272\u56DE\u590D\u5931\u8D25 (${attempt}/${replyMaxAttempts})\uFF1A${err instanceof Error ? err.message : String(err)}${attempt < replyMaxAttempts ? `\uFF0C${liveGlobal.retryDelaySec}s \u540E\u91CD\u8BD5` : ""}`
            );
            if (this.stopRequested || signal.aborted || attempt >= replyMaxAttempts) break;
            await abortableSleep(replyRetryMs, signal);
          }
        }
        if (this.stopRequested || signal.aborted) break;
        if (replyErr) throw replyErr;
        completedRounds = roundNum;
        const roundMs = Date.now() - roundStartAt;
        const replyMs = Date.now() - replyStartAt;
        roundDurations.push(roundMs);
        const avgRoundMs = Math.round(roundDurations.reduce((a, b) => a + b, 0) / roundDurations.length);
        this.emit({ avgRoundMs });
        this.pushLog(
          "info",
          roundNum,
          `\u7B2C ${roundNum} \u8F6E\u5B8C\u6210\uFF08\u89D2\u8272\u56DE\u590D${waitedMvuFlag ? "+MVU" : ""} ${(replyMs / 1e3).toFixed(1)}s\uFF09`,
          roundMs
        );
        if (!this.stopRequested && !signal.aborted) {
          if (stopRe) {
            const latestRaw = this.host.getRecentMessages(4);
            const latestFiltered = filterContextMessages(latestRaw, {
              ...liveAi.contextFilter,
              roleFilter: "assistant_only"
            });
            const lastAssistant = latestFiltered.messages.at(-1);
            if (lastAssistant && stopRe.test(lastAssistant.message)) {
              matchedStopRegex = true;
              stopReason = "\u547D\u4E2D\u56DE\u590D\u505C\u6B62\u6B63\u5219";
              break;
            }
          }
          const latestVars = this.host.getLatestVariables();
          if (liveStop.variableStopExpr.trim() && evaluateVariableCondition(latestVars, liveStop.variableStopExpr)) {
            matchedStopRegex = true;
            stopReason = "\u547D\u4E2D\u53D8\u91CF\u505C\u6B62\u6761\u4EF6";
            break;
          }
          if (liveStop.stallLimitRounds > 0 && liveAi.variablePaths.trim()) {
            const afterSnap = formatSelectedVariables(latestVars, liveAi.variablePaths).snapshotKey;
            if (afterSnap && afterSnap === prevVarSnap) {
              unchangedStreak++;
              if (unchangedStreak >= liveStop.stallLimitRounds) {
                matchedStopRegex = true;
                stopReason = `\u76D1\u6D4B\u53D8\u91CF\u8FDE\u7EED ${unchangedStreak} \u8F6E\u65E0\u53D8\u5316\uFF0C\u5DF2\u81EA\u52A8\u6682\u505C`;
                break;
              }
            } else {
              unchangedStreak = 0;
              prevVarSnap = afterSnap;
            }
          }
        }
        if (i + 1 < totalRounds && liveGlobal.roundDelaySec > 0 && !this.stopRequested && !signal.aborted) {
          this.emit({
            phase: "cooldown",
            currentRound: roundNum,
            statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\u5B8C\u6210\uFF0C\u7B49\u5F85 ${liveGlobal.roundDelaySec}s\u2026`
          });
          await abortableSleep(liveGlobal.roundDelaySec * 1e3, signal);
        }
      }
      const stopped = this.stopRequested || signal.aborted;
      const totalElapsedMs = Date.now() - runStartedAt;
      const doneStatus = matchedStopRegex ? `${stopReason || "\u5DF2\u547D\u4E2D\u505C\u6B62\u6761\u4EF6"}\uFF08\u5B8C\u6210 ${completedRounds}/${totalRounds} \u8F6E\uFF09` : stopped ? `\u5DF2\u624B\u52A8\u505C\u6B62\uFF08\u5B8C\u6210 ${completedRounds}/${totalRounds} \u8F6E\uFF09` : `\u4EFB\u52A1\u5B8C\u6210\uFF08\u5171 ${completedRounds} \u8F6E\uFF09`;
      this.pushLog(matchedStopRegex || !stopped ? "success" : "warn", completedRounds, doneStatus, totalElapsedMs);
      this.emit({
        busy: false,
        phase: "idle",
        matchedStopRegex,
        finishedAt: Date.now(),
        statusText: doneStatus
      });
      return { completedRounds, stopped, matchedStopRegex, stoppedByAi, stopReason };
    } catch (err) {
      const stopped = this.stopRequested || signal.aborted;
      if (stopped) {
        this.pushLog(
          "warn",
          completedRounds,
          `\u5DF2\u624B\u52A8\u505C\u6B62\uFF08\u5B8C\u6210 ${completedRounds}/${totalRounds} \u8F6E\uFF09`,
          Date.now() - runStartedAt
        );
        this.emit({
          busy: false,
          phase: "idle",
          finishedAt: Date.now(),
          statusText: `\u5DF2\u624B\u52A8\u505C\u6B62\uFF08\u5B8C\u6210 ${completedRounds}/${totalRounds} \u8F6E\uFF09`
        });
        return { completedRounds, stopped: true, matchedStopRegex: false, stoppedByAi: false };
      }
      const message = err instanceof Error ? err.message : String(err);
      this.pushLog("error", completedRounds, `\u51FA\u9519\uFF1A${message}`, Date.now() - runStartedAt);
      this.emit({
        busy: false,
        phase: "error",
        lastError: message,
        finishedAt: Date.now(),
        statusText: `\u51FA\u9519\uFF1A${message}`
      });
      throw err;
    } finally {
      this.abortController = null;
      this.stopRequested = false;
    }
  }
};

// node_modules/js-yaml/dist/js-yaml.mjs
var NOT_RESOLVED = Symbol("NOT_RESOLVED");
function defineScalarTag(tagName, options) {
  return {
    tagName,
    nodeKind: "scalar",
    implicit: options.implicit ?? false,
    matchByTagPrefix: options.matchByTagPrefix ?? false,
    implicitFirstChars: options.implicitFirstChars ?? null,
    resolve: options.resolve,
    checkPattern: options.checkPattern ?? ((source) => options.resolve(source, false, tagName) !== NOT_RESOLVED),
    identify: options.identify,
    represent: options.represent ?? ((data) => String(data)),
    representTagName: options.representTagName ?? (() => tagName)
  };
}
function defineSequenceTag(tagName, options) {
  const carrierIsResult = options.finalize === void 0;
  return {
    tagName,
    nodeKind: "sequence",
    implicit: false,
    matchByTagPrefix: options.matchByTagPrefix ?? false,
    create: options.create,
    addItem: options.addItem,
    finalize: options.finalize ?? ((carrier) => carrier),
    carrierIsResult,
    identify: options.identify,
    represent: options.represent ?? ((data) => data),
    representTagName: options.representTagName ?? (() => tagName)
  };
}
function defineMappingTag(tagName, options) {
  const carrierIsResult = options.finalize === void 0;
  return {
    tagName,
    nodeKind: "mapping",
    implicit: false,
    matchByTagPrefix: options.matchByTagPrefix ?? false,
    create: options.create,
    addPair: options.addPair,
    has: options.has,
    keys: options.keys,
    get: options.get,
    finalize: options.finalize ?? ((carrier) => carrier),
    carrierIsResult,
    identify: options.identify,
    represent: options.represent ?? ((data) => data),
    representTagName: options.representTagName ?? (() => tagName)
  };
}
var strTag = defineScalarTag("tag:yaml.org,2002:str", {
  resolve: (source) => source,
  identify: (data) => typeof data === "string"
});
var NULL_VALUES$1 = [
  "",
  "~",
  "null",
  "Null",
  "NULL"
];
var nullCoreTag = defineScalarTag("tag:yaml.org,2002:null", {
  implicit: true,
  implicitFirstChars: [
    "",
    "~",
    "n",
    "N"
  ],
  resolve: (source) => {
    if (NULL_VALUES$1.indexOf(source) !== -1) return null;
    return NOT_RESOLVED;
  },
  identify: (object) => object === null,
  represent: () => "null"
});
var nullJsonTag = defineScalarTag("tag:yaml.org,2002:null", {
  implicit: true,
  implicitFirstChars: ["n"],
  resolve: (source, isExplicit) => {
    if (source === "null" || isExplicit && source === "") return null;
    return NOT_RESOLVED;
  },
  identify: (object) => object === null,
  represent: () => "null"
});
var NULL_VALUES = [
  "",
  "~",
  "null",
  "Null",
  "NULL"
];
var nullYaml11Tag = defineScalarTag("tag:yaml.org,2002:null", {
  implicit: true,
  implicitFirstChars: [
    "",
    "~",
    "n",
    "N"
  ],
  resolve: (source) => {
    if (NULL_VALUES.indexOf(source) !== -1) return null;
    return NOT_RESOLVED;
  },
  identify: (object) => object === null,
  represent: () => "null"
});
var TRUE_VALUES$2 = [
  "true",
  "True",
  "TRUE"
];
var FALSE_VALUES$2 = [
  "false",
  "False",
  "FALSE"
];
var boolCoreTag = defineScalarTag("tag:yaml.org,2002:bool", {
  implicit: true,
  implicitFirstChars: [
    "t",
    "T",
    "f",
    "F"
  ],
  resolve: (source) => {
    if (TRUE_VALUES$2.indexOf(source) !== -1) return true;
    if (FALSE_VALUES$2.indexOf(source) !== -1) return false;
    return NOT_RESOLVED;
  },
  identify: (object) => Object.prototype.toString.call(object) === "[object Boolean]",
  represent: (object) => object ? "true" : "false"
});
var TRUE_VALUES$1 = ["true"];
var FALSE_VALUES$1 = ["false"];
var boolJsonTag = defineScalarTag("tag:yaml.org,2002:bool", {
  implicit: true,
  implicitFirstChars: ["t", "f"],
  resolve: (source) => {
    if (TRUE_VALUES$1.indexOf(source) !== -1) return true;
    if (FALSE_VALUES$1.indexOf(source) !== -1) return false;
    return NOT_RESOLVED;
  },
  identify: (object) => Object.prototype.toString.call(object) === "[object Boolean]",
  represent: (object) => object ? "true" : "false"
});
var TRUE_VALUES = [
  "true",
  "True",
  "TRUE",
  "y",
  "Y",
  "yes",
  "Yes",
  "YES",
  "on",
  "On",
  "ON"
];
var FALSE_VALUES = [
  "false",
  "False",
  "FALSE",
  "n",
  "N",
  "no",
  "No",
  "NO",
  "off",
  "Off",
  "OFF"
];
var boolYaml11Tag = defineScalarTag("tag:yaml.org,2002:bool", {
  implicit: true,
  implicitFirstChars: [
    "y",
    "Y",
    "n",
    "N",
    "t",
    "T",
    "f",
    "F",
    "o",
    "O"
  ],
  resolve: (source) => {
    if (TRUE_VALUES.indexOf(source) !== -1) return true;
    if (FALSE_VALUES.indexOf(source) !== -1) return false;
    return NOT_RESOLVED;
  },
  identify: (object) => Object.prototype.toString.call(object) === "[object Boolean]",
  represent: (object) => object ? "true" : "false"
});
var YAML_INTEGER_IMPLICIT_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:0o[0-7]+|0x[0-9a-fA-F]+|[-+]?[0-9]+)$");
var YAML_INTEGER_EXPLICIT_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:[-+]?0b[0-1]+|[-+]?0o[0-7]+|[-+]?0x[0-9a-fA-F]+|[-+]?[0-9]+)$");
function parseYamlInteger$2(source) {
  let value = source;
  let sign = 1;
  if (value[0] === "-" || value[0] === "+") {
    if (value[0] === "-") sign = -1;
    value = value.slice(1);
  }
  if (value.startsWith("0b")) return sign * parseInt(value.slice(2), 2);
  if (value.startsWith("0o")) return sign * parseInt(value.slice(2), 8);
  if (value.startsWith("0x")) return sign * parseInt(value.slice(2), 16);
  return sign * parseInt(value, 10);
}
function checkYamlInteger$2(source) {
  return YAML_INTEGER_IMPLICIT_PATTERN$1.test(source);
}
function resolveYamlInteger$2(source, isExplicit) {
  if (isExplicit) {
    if (!YAML_INTEGER_EXPLICIT_PATTERN$1.test(source)) return NOT_RESOLVED;
  } else if (!checkYamlInteger$2(source)) return NOT_RESOLVED;
  const result = parseYamlInteger$2(source);
  return Number.isFinite(result) ? result : NOT_RESOLVED;
}
var intCoreTag = defineScalarTag("tag:yaml.org,2002:int", {
  implicit: true,
  implicitFirstChars: [
    "-",
    "+",
    ..."0123456789"
  ],
  resolve: resolveYamlInteger$2,
  checkPattern: checkYamlInteger$2,
  identify: (object) => Number.isInteger(object) && !Object.is(object, -0) && object.toString(10).indexOf("e") < 0,
  represent: (object) => object.toString(10)
});
var YAML_INTEGER_IMPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^-?(?:0|[1-9][0-9]*)$");
var YAML_INTEGER_EXPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?0b[0-1]+|[-+]?0o[0-7]+|[-+]?0x[0-9a-fA-F]+|[-+]?[0-9]+)$");
function parseYamlInteger$1(source) {
  let value = source;
  let sign = 1;
  if (value[0] === "-" || value[0] === "+") {
    if (value[0] === "-") sign = -1;
    value = value.slice(1);
  }
  if (value.startsWith("0b")) return sign * parseInt(value.slice(2), 2);
  if (value.startsWith("0o")) return sign * parseInt(value.slice(2), 8);
  if (value.startsWith("0x")) return sign * parseInt(value.slice(2), 16);
  return sign * parseInt(value, 10);
}
function checkYamlInteger$1(source) {
  return YAML_INTEGER_IMPLICIT_PATTERN.test(source);
}
function resolveYamlInteger$1(source, isExplicit) {
  if (isExplicit) {
    if (!YAML_INTEGER_EXPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
  } else if (!checkYamlInteger$1(source)) return NOT_RESOLVED;
  const result = parseYamlInteger$1(source);
  return Number.isFinite(result) ? result : NOT_RESOLVED;
}
var intJsonTag = defineScalarTag("tag:yaml.org,2002:int", {
  implicit: true,
  implicitFirstChars: ["-", ..."0123456789"],
  resolve: resolveYamlInteger$1,
  checkPattern: checkYamlInteger$1,
  identify: (object) => Number.isInteger(object) && !Object.is(object, -0) && object.toString(10).indexOf("e") < 0,
  represent: (object) => object.toString(10)
});
var YAML_INTEGER_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?0x[0-9a-fA-F_]+|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+|[-+]?(?:0|[1-9][0-9_]*))$");
function parseYamlInteger(source) {
  let value = source.replace(/_/g, "");
  let sign = 1;
  if (value[0] === "-" || value[0] === "+") {
    if (value[0] === "-") sign = -1;
    value = value.slice(1);
  }
  if (value.startsWith("0b")) return sign * parseInt(value.slice(2), 2);
  if (value.startsWith("0x")) return sign * parseInt(value.slice(2), 16);
  if (value.includes(":")) {
    let result = 0;
    for (const part of value.split(":")) result = result * 60 + Number(part);
    return sign * result;
  }
  if (value !== "0" && value[0] === "0") return sign * parseInt(value, 8);
  return sign * parseInt(value, 10);
}
function checkYamlInteger(source) {
  return YAML_INTEGER_PATTERN.test(source);
}
function resolveYamlInteger(source) {
  if (!checkYamlInteger(source)) return NOT_RESOLVED;
  const result = parseYamlInteger(source);
  return Number.isFinite(result) ? result : NOT_RESOLVED;
}
var intYaml11Tag = defineScalarTag("tag:yaml.org,2002:int", {
  implicit: true,
  implicitFirstChars: [
    "-",
    "+",
    ..."0123456789"
  ],
  resolve: resolveYamlInteger,
  checkPattern: checkYamlInteger,
  identify: (object) => Number.isInteger(object) && !Object.is(object, -0) && object.toString(10).indexOf("e") < 0,
  represent: (object) => object.toString(10)
});
var YAML_FLOAT_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:[-+]?[0-9]+(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|[-+]?\\.[0-9]+(?:[eE][-+]?[0-9]+)?|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
var YAML_FLOAT_SPECIAL_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
function checkYamlFloat$2(source) {
  return YAML_FLOAT_PATTERN$1.test(source);
}
function resolveYamlFloat$2(source) {
  if (!checkYamlFloat$2(source)) return NOT_RESOLVED;
  let value = source.toLowerCase();
  const sign = value[0] === "-" ? -1 : 1;
  if ("+-".includes(value[0])) value = value.slice(1);
  if (value === ".inf") return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  if (value === ".nan") return NaN;
  const result = sign * parseFloat(value);
  if (Number.isFinite(result) || YAML_FLOAT_SPECIAL_PATTERN$1.test(source)) return result;
  return NOT_RESOLVED;
}
function representYamlFloat$2(object) {
  if (isNaN(object)) return ".nan";
  if (object === Number.POSITIVE_INFINITY) return ".inf";
  if (object === Number.NEGATIVE_INFINITY) return "-.inf";
  if (Object.is(object, -0)) return "-0.0";
  const result = object.toString(10);
  return /^[-+]?[0-9]+e/.test(result) ? result.replace("e", ".e") : result;
}
var floatCoreTag = defineScalarTag("tag:yaml.org,2002:float", {
  implicit: true,
  implicitFirstChars: [
    "-",
    "+",
    ".",
    ..."0123456789"
  ],
  resolve: resolveYamlFloat$2,
  checkPattern: checkYamlFloat$2,
  identify: (object) => typeof object === "number" && (!Number.isInteger(object) || Object.is(object, -0) || object.toString(10).indexOf("e") >= 0),
  represent: representYamlFloat$2
});
var YAML_FLOAT_IMPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^-?(?:0|[1-9][0-9]*)(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$");
var YAML_FLOAT_EXPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?[0-9]+(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|[-+]?\\.[0-9]+(?:[eE][-+]?[0-9]+)?|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
function checkYamlFloat$1(source) {
  return YAML_FLOAT_IMPLICIT_PATTERN.test(source);
}
function resolveYamlFloat$1(source, isExplicit) {
  if (isExplicit) {
    if (!YAML_FLOAT_EXPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
    let value = source.toLowerCase();
    const sign = value[0] === "-" ? -1 : 1;
    if ("+-".includes(value[0])) value = value.slice(1);
    if (value === ".inf") return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    if (value === ".nan") return NaN;
    const result2 = sign * parseFloat(value);
    return Number.isFinite(result2) ? result2 : NOT_RESOLVED;
  }
  if (!checkYamlFloat$1(source)) return NOT_RESOLVED;
  const result = Number(source);
  if (Number.isFinite(result)) return result;
  return NOT_RESOLVED;
}
function representYamlFloat$1(object) {
  if (isNaN(object)) return ".nan";
  if (object === Number.POSITIVE_INFINITY) return ".inf";
  if (object === Number.NEGATIVE_INFINITY) return "-.inf";
  if (Object.is(object, -0)) return "-0.0";
  const result = object.toString(10);
  return /^[-+]?[0-9]+e/.test(result) ? result.replace("e", ".e") : result;
}
var floatJsonTag = defineScalarTag("tag:yaml.org,2002:float", {
  implicit: true,
  implicitFirstChars: ["-", ..."0123456789"],
  resolve: resolveYamlFloat$1,
  checkPattern: checkYamlFloat$1,
  identify: (object) => typeof object === "number" && (!Number.isInteger(object) || Object.is(object, -0) || object.toString(10).indexOf("e") >= 0),
  represent: representYamlFloat$1
});
var YAML_FLOAT_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?(?:(?:[0-9][0-9_]*)?\\.[0-9_]*)(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\\.[0-9_]*|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
var YAML_FLOAT_SPECIAL_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
function checkYamlFloat(source) {
  return YAML_FLOAT_PATTERN.test(source);
}
function resolveYamlFloat(source) {
  if (!checkYamlFloat(source)) return NOT_RESOLVED;
  let value = source.toLowerCase().replace(/_/g, "");
  const sign = value[0] === "-" ? -1 : 1;
  if ("+-".includes(value[0])) value = value.slice(1);
  if (value === ".inf") return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  if (value === ".nan") return NaN;
  let result = 0;
  if (value.includes(":")) {
    for (const part of value.split(":")) result = result * 60 + Number(part);
    result *= sign;
  } else result = sign * parseFloat(value);
  if (Number.isFinite(result) || YAML_FLOAT_SPECIAL_PATTERN.test(source)) return result;
  return NOT_RESOLVED;
}
function representYamlFloat(object) {
  if (isNaN(object)) return ".nan";
  if (object === Number.POSITIVE_INFINITY) return ".inf";
  if (object === Number.NEGATIVE_INFINITY) return "-.inf";
  if (Object.is(object, -0)) return "-0.0";
  const result = object.toString(10);
  return /^[-+]?[0-9]+e/.test(result) ? result.replace("e", ".e") : result;
}
var floatYaml11Tag = defineScalarTag("tag:yaml.org,2002:float", {
  implicit: true,
  implicitFirstChars: [
    "-",
    "+",
    ".",
    ..."0123456789"
  ],
  resolve: resolveYamlFloat,
  checkPattern: checkYamlFloat,
  identify: (object) => typeof object === "number" && (!Number.isInteger(object) || Object.is(object, -0) || object.toString(10).indexOf("e") >= 0),
  represent: representYamlFloat
});
var mergeTag = defineScalarTag("tag:yaml.org,2002:merge", {
  implicit: true,
  implicitFirstChars: ["<"],
  resolve: (source, isExplicit) => {
    if (source === "<<" || isExplicit && source === "") return "<<";
    return NOT_RESOLVED;
  },
  identify: () => false
});
var BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
function resolveYamlBinary(source) {
  const input = source.replace(/\s/g, "");
  if (input.length % 4 !== 0 || !BASE64_PATTERN.test(input)) return NOT_RESOLVED;
  const binary = atob(input);
  const result = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) result[index] = binary.charCodeAt(index);
  return result;
}
function representYamlBinary(object) {
  let binary = "";
  for (let index = 0; index < object.length; index++) binary += String.fromCharCode(object[index]);
  return btoa(binary);
}
var binaryTag = defineScalarTag("tag:yaml.org,2002:binary", {
  resolve: resolveYamlBinary,
  identify: (object) => Object.prototype.toString.call(object) === "[object Uint8Array]",
  represent: representYamlBinary
});
var YAML_DATE_REGEXP = /* @__PURE__ */ new RegExp("^([0-9][0-9][0-9][0-9])-([0-9][0-9])-([0-9][0-9])$");
var YAML_TIMESTAMP_REGEXP = /* @__PURE__ */ new RegExp("^([0-9][0-9][0-9][0-9])-([0-9][0-9]?)-([0-9][0-9]?)(?:[Tt]|[ \\t]+)([0-9][0-9]?):([0-9][0-9]):([0-9][0-9])(?:\\.([0-9]*))?(?:[ \\t]*(Z|([-+])([0-9][0-9]?)(?::([0-9][0-9]))?))?$");
function makeUtcDate(year, month, day, hour = 0, minute = 0, second = 0, fraction = 0) {
  const date = new Date(Date.UTC(year, month, day, hour, minute, second, fraction));
  date.setUTCFullYear(year, month, day);
  return date;
}
function checkYamlTimestamp(source) {
  return YAML_DATE_REGEXP.test(source) || YAML_TIMESTAMP_REGEXP.test(source);
}
function resolveYamlTimestamp(source) {
  let match = YAML_DATE_REGEXP.exec(source);
  if (match === null) match = YAML_TIMESTAMP_REGEXP.exec(source);
  if (match === null) return NOT_RESOLVED;
  const year = +match[1];
  const month = +match[2] - 1;
  const day = +match[3];
  if (!match[4]) {
    const date2 = makeUtcDate(year, month, day);
    if (date2.getUTCFullYear() !== year || date2.getUTCMonth() !== month || date2.getUTCDate() !== day) return NOT_RESOLVED;
    return date2;
  }
  const hour = +match[4];
  const minute = +match[5];
  const second = +match[6];
  let fraction = 0;
  if (hour > 23 || minute > 59 || second > 59) return NOT_RESOLVED;
  if (match[7]) {
    let value = match[7].slice(0, 3);
    while (value.length < 3) value += "0";
    fraction = +value;
  }
  const date = makeUtcDate(year, month, day, hour, minute, second, fraction);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return NOT_RESOLVED;
  if (match[9]) {
    const offsetHour = +match[10];
    const offsetMinute = +(match[11] || 0);
    if (offsetHour > 23 || offsetMinute > 59) return NOT_RESOLVED;
    const offset = (offsetHour * 60 + offsetMinute) * 6e4;
    date.setTime(date.getTime() - (match[9] === "-" ? -offset : offset));
  }
  return date;
}
var timestampTag = defineScalarTag("tag:yaml.org,2002:timestamp", {
  implicit: true,
  implicitFirstChars: [..."0123456789"],
  resolve: resolveYamlTimestamp,
  checkPattern: checkYamlTimestamp,
  identify: (object) => object instanceof Date,
  represent: (object) => object.toISOString()
});
var seqTag = defineSequenceTag("tag:yaml.org,2002:seq", {
  create: () => [],
  addItem: (container, item) => {
    container.push(item);
  },
  identify: Array.isArray
});
function isPlainObject(data) {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return false;
  const prototype = Object.getPrototypeOf(data);
  return prototype === null || prototype === Object.prototype;
}
function pick(object, keys) {
  const result = {};
  for (const key of keys) if (object[key] !== void 0) result[key] = object[key];
  return result;
}
var omapTag = defineSequenceTag("tag:yaml.org,2002:omap", {
  create: () => ({
    list: [],
    seen: /* @__PURE__ */ new Set()
  }),
  addItem: (carrier, item) => {
    let key;
    if (item instanceof Map) {
      if (item.size !== 1) return "cannot resolve an ordered map item";
      key = item.keys().next().value;
    } else if (isPlainObject(item)) {
      const itemKeys = Object.keys(item);
      if (itemKeys.length !== 1) return "cannot resolve an ordered map item";
      key = itemKeys[0];
    } else return "cannot resolve an ordered map item";
    if (carrier.seen.has(key)) return "duplicate key in ordered map";
    carrier.seen.add(key);
    carrier.list.push(item);
    return "";
  },
  finalize: (carrier) => carrier.list,
  identify: () => false
});
var pairsTag = defineSequenceTag("tag:yaml.org,2002:pairs", {
  create: () => [],
  addItem: (container, item) => {
    if (item instanceof Map) {
      if (item.size !== 1) return "cannot resolve a pairs item";
      container.push(item.entries().next().value);
      return "";
    }
    if (Object.prototype.toString.call(item) !== "[object Object]") return "cannot resolve a pairs item";
    const object = item;
    const keys = Object.keys(object);
    if (keys.length !== 1) return "cannot resolve a pairs item";
    container.push([keys[0], object[keys[0]]]);
    return "";
  },
  identify: () => false
});
var mapTag = defineMappingTag("tag:yaml.org,2002:map", {
  create: () => ({}),
  identify: isPlainObject,
  represent: (o) => {
    const map = /* @__PURE__ */ new Map();
    for (const key of Object.keys(o)) map.set(key, o[key]);
    return map;
  },
  addPair: (container, key, value) => {
    if (key !== null && typeof key === "object") return "object-based map does not support complex keys";
    const normalizedKey = String(key);
    if (normalizedKey === "__proto__") Object.defineProperty(container, normalizedKey, {
      value,
      enumerable: true,
      configurable: true,
      writable: true
    });
    else container[normalizedKey] = value;
    return "";
  },
  has: (container, key) => {
    if (key !== null && typeof key === "object") return false;
    return Object.prototype.hasOwnProperty.call(container, String(key));
  },
  keys: (container) => Object.keys(container),
  get: (container, key) => {
    const normalizedKey = String(key);
    if (!Object.prototype.hasOwnProperty.call(container, normalizedKey)) return null;
    return container[normalizedKey];
  }
});
var setTag = defineMappingTag("tag:yaml.org,2002:set", {
  create: () => /* @__PURE__ */ new Set(),
  identify: (data) => data instanceof Set,
  represent: (data) => {
    const map = /* @__PURE__ */ new Map();
    for (const key of data) map.set(key, null);
    return map;
  },
  addPair: (container, key, value) => {
    if (value !== null) return "cannot resolve a set item";
    container.add(key);
    return "";
  },
  has: (container, key) => container.has(key),
  keys: (container) => container.keys(),
  get: () => null
});
function createTagDefinitionMap() {
  return {
    scalar: /* @__PURE__ */ Object.create(null),
    sequence: /* @__PURE__ */ Object.create(null),
    mapping: /* @__PURE__ */ Object.create(null)
  };
}
function createTagDefinitionListMap() {
  return {
    scalar: [],
    sequence: [],
    mapping: []
  };
}
function compileTags(tags) {
  const result = [];
  for (const tag of tags) {
    let index = result.length;
    for (let previousIndex = 0; previousIndex < result.length; previousIndex++) {
      const previous = result[previousIndex];
      if (previous.nodeKind === tag.nodeKind && previous.tagName === tag.tagName && previous.matchByTagPrefix === tag.matchByTagPrefix) {
        index = previousIndex;
        break;
      }
    }
    result[index] = tag;
  }
  return result;
}
var Schema = class Schema2 {
  tags;
  /** @internal */
  implicitScalarTags;
  /**
  * Dispatch implicit scalar resolvers by `source.charAt(0)`. Each bucket holds
  * the resolvers that may match that key, in schema order; a key absent from
  * the map uses
  * {@link Schema.implicitScalarAnyFirstChar}
  * (resolvers that declared no first-char constraint, so they apply to any
  * first character).
  */
  implicitScalarByFirstChar;
  implicitScalarAnyFirstChar;
  /**
  * The default scalar tag (`!!str`), resolved once so the composer's fallback
  * for unresolved plain scalars avoids a keyed lookup per scalar.
  *
  * @internal
  */
  defaultScalarTag;
  /**
  * The default container tags (`!!seq` / `!!map`), used by the dumper: when a
  * value is identified by its default tag, the tag is implicit and not
  * printed. Undefined if the schema does not define them (then such values
  * can't be dumped).
  *
  * @internal
  */
  defaultSequenceTag;
  /** @internal */
  defaultMappingTag;
  exact;
  prefix;
  constructor(tags) {
    const compiledTags = compileTags(tags);
    const implicitScalarTags = [];
    const exact = createTagDefinitionMap();
    const prefix = createTagDefinitionListMap();
    for (const tag of compiledTags) {
      if (tag.nodeKind === "scalar" && tag.implicit) {
        if (tag.matchByTagPrefix) throw new Error("Implicit scalar tags cannot match by tag prefix");
        implicitScalarTags.push(tag);
      }
      switch (tag.nodeKind) {
        case "scalar":
          if (tag.matchByTagPrefix) prefix.scalar.push(tag);
          else exact.scalar[tag.tagName] = tag;
          break;
        case "sequence":
          if (tag.matchByTagPrefix) prefix.sequence.push(tag);
          else exact.sequence[tag.tagName] = tag;
          break;
        case "mapping":
          if (tag.matchByTagPrefix) prefix.mapping.push(tag);
          else exact.mapping[tag.tagName] = tag;
      }
    }
    const implicitScalarAnyFirstChar = implicitScalarTags.filter((tag) => tag.implicitFirstChars === null);
    const keys = /* @__PURE__ */ new Set();
    for (const tag of implicitScalarTags) if (tag.implicitFirstChars !== null) for (const key of tag.implicitFirstChars) keys.add(key);
    const implicitScalarByFirstChar = /* @__PURE__ */ new Map();
    for (const key of keys) implicitScalarByFirstChar.set(key, implicitScalarTags.filter((tag) => tag.implicitFirstChars === null || tag.implicitFirstChars.indexOf(key) !== -1));
    const defaultScalarTag = exact.scalar["tag:yaml.org,2002:str"];
    if (!defaultScalarTag) throw new Error("schema does not define the default scalar tag (tag:yaml.org,2002:str)");
    this.tags = compiledTags;
    this.implicitScalarTags = implicitScalarTags;
    this.implicitScalarByFirstChar = implicitScalarByFirstChar;
    this.implicitScalarAnyFirstChar = implicitScalarAnyFirstChar;
    this.defaultScalarTag = defaultScalarTag;
    this.defaultSequenceTag = exact.sequence["tag:yaml.org,2002:seq"];
    this.defaultMappingTag = exact.mapping["tag:yaml.org,2002:map"];
    this.exact = exact;
    this.prefix = prefix;
  }
  /** @internal */
  lookupScalarTag(tagName) {
    const exactTag = this.exact.scalar[tagName];
    if (exactTag) return exactTag;
    for (const tag of this.prefix.scalar) if (tagName.startsWith(tag.tagName)) return tag;
  }
  /** @internal */
  lookupSequenceTag(tagName) {
    const exactTag = this.exact.sequence[tagName];
    if (exactTag) return exactTag;
    for (const tag of this.prefix.sequence) if (tagName.startsWith(tag.tagName)) return tag;
  }
  /** @internal */
  lookupMappingTag(tagName) {
    const exactTag = this.exact.mapping[tagName];
    if (exactTag) return exactTag;
    for (const tag of this.prefix.mapping) if (tagName.startsWith(tag.tagName)) return tag;
  }
  /** @internal */
  resolveImplicitScalarTag(source) {
    const candidates = this.implicitScalarByFirstChar.get(source.charAt(0)) ?? this.implicitScalarAnyFirstChar;
    for (const tag2 of candidates) {
      const value = tag2.resolve(source, false, tag2.tagName);
      if (value !== NOT_RESOLVED) return {
        value,
        tag: tag2
      };
    }
    const tag = this.defaultScalarTag;
    return {
      value: tag.resolve(source, false, tag.tagName),
      tag
    };
  }
  /** @internal */
  checkImplicitScalarTag(source) {
    const candidates = this.implicitScalarByFirstChar.get(source.charAt(0)) ?? this.implicitScalarAnyFirstChar;
    for (const tag of candidates) if (tag.checkPattern(source)) return tag;
    return this.defaultScalarTag;
  }
  /**
  * Creates a new schema with the specified tags added. If a tag already
  * exists, it is replaced by the specified tag.
  *
  * @example
  *
  * ```javascript
  * import { CORE_SCHEMA, mergeTag, realMapTag } from 'js-yaml'
  *
  * const schema = CORE_SCHEMA.withTags(mergeTag, realMapTag)
  * ```
  */
  withTags(...tags) {
    let flatTags = [];
    for (const tag of tags) flatTags = flatTags.concat(tag);
    return new Schema2([...this.tags, ...flatTags]);
  }
};
var FAILSAFE_SCHEMA = new Schema([
  strTag,
  seqTag,
  mapTag
]);
var JSON_SCHEMA = new Schema([
  ...FAILSAFE_SCHEMA.tags,
  nullJsonTag,
  boolJsonTag,
  intJsonTag,
  floatJsonTag
]);
var CORE_SCHEMA = new Schema([
  ...FAILSAFE_SCHEMA.tags,
  nullCoreTag,
  boolCoreTag,
  intCoreTag,
  floatCoreTag
]);
var YAML11_SCHEMA = new Schema([
  ...FAILSAFE_SCHEMA.tags,
  nullYaml11Tag,
  boolYaml11Tag,
  intYaml11Tag,
  floatYaml11Tag,
  timestampTag,
  mergeTag,
  binaryTag,
  omapTag,
  pairsTag,
  setTag
]);
var DUMP_SCHEMA = YAML11_SCHEMA.withTags({
  ...intYaml11Tag,
  checkPattern: (source) => intYaml11Tag.checkPattern(source) || intCoreTag.checkPattern(source)
}, {
  ...floatYaml11Tag,
  checkPattern: (source) => floatYaml11Tag.checkPattern(source) || floatCoreTag.checkPattern(source)
});
var realMapTag = defineMappingTag("tag:yaml.org,2002:map", {
  create: () => /* @__PURE__ */ new Map(),
  addPair: (container, key, value) => {
    container.set(key, value);
    return "";
  },
  has: (container, key) => container.has(key),
  keys: (container) => container.keys(),
  get: (container, key) => container.get(key),
  identify: (data) => data instanceof Map || isPlainObject(data),
  represent: (data) => {
    if (data instanceof Map) return data;
    const map = /* @__PURE__ */ new Map();
    const obj = data;
    for (const key of Object.keys(obj)) map.set(key, obj[key]);
    return map;
  }
});
var MAX_SEQ_KEY_ITEMS = 20;
var MAX_SEQ_KEY_LENGTH = 256;
function normalizeKey(key) {
  if (Array.isArray(key)) {
    let result = "";
    for (let index = 0; index < key.length; index++) {
      if (index === MAX_SEQ_KEY_ITEMS || result.length === MAX_SEQ_KEY_LENGTH) return result + "...";
      let item = key[index];
      if (Array.isArray(item)) return null;
      if (index > 0) result += ",";
      const remaining = MAX_SEQ_KEY_LENGTH - result.length;
      if (item === null || item === void 0) item = "";
      else if (typeof item === "object") {
        const cls = Object.prototype.toString.call(item);
        if (cls === "[object Object]") item = "[object Object]";
        else if (cls === "[object Uint8Array]") item = "[Binary]";
      }
      const part = String(item);
      if (part.length > remaining) return result + part.slice(0, remaining) + "...";
      result += part;
    }
    return result;
  }
  if (typeof key === "object" && key !== null) {
    const cls = Object.prototype.toString.call(key);
    if (cls === "[object Object]") return "[object Object]";
    if (cls === "[object Uint8Array]") return null;
  }
  return String(key);
}
var legacyMapTag = defineMappingTag("tag:yaml.org,2002:map", {
  create: () => ({}),
  identify: isPlainObject,
  represent: (o) => {
    const map = /* @__PURE__ */ new Map();
    for (const key of Object.keys(o)) map.set(key, o[key]);
    return map;
  },
  addPair: (container, key, value) => {
    const normalizedKey = normalizeKey(key);
    if (normalizedKey === null) return Array.isArray(key) ? "nested arrays are not supported inside keys" : "binary keys are not supported";
    if (normalizedKey === "__proto__") Object.defineProperty(container, normalizedKey, {
      value,
      enumerable: true,
      configurable: true,
      writable: true
    });
    else container[normalizedKey] = value;
    return "";
  },
  has: (container, key) => {
    const normalizedKey = normalizeKey(key);
    return normalizedKey !== null && Object.prototype.hasOwnProperty.call(container, normalizedKey);
  },
  keys: (container) => Object.keys(container),
  get: (container, key) => {
    const normalizedKey = String(key);
    if (!Object.prototype.hasOwnProperty.call(container, normalizedKey)) return null;
    return container[normalizedKey];
  }
});
var DEFAULT_SNIPPET_OPTIONS = {
  maxLength: 79,
  indent: 1,
  linesBefore: 3,
  linesAfter: 2
};
function getLine(buffer, lineStart, lineEnd, position, maxLineLength) {
  let head = "";
  let tail = "";
  const maxHalfLength = Math.floor(maxLineLength / 2) - 1;
  if (position - lineStart > maxHalfLength) {
    head = " ... ";
    lineStart = position - maxHalfLength + head.length;
  }
  if (lineEnd - position > maxHalfLength) {
    tail = " ...";
    lineEnd = position + maxHalfLength - tail.length;
  }
  return {
    str: head + buffer.slice(lineStart, lineEnd).replace(/\t/g, "\u2192") + tail,
    pos: position - lineStart + head.length
  };
}
function padStart(string, max) {
  return " ".repeat(Math.max(max - string.length, 0)) + string;
}
function makeSnippet(mark, options) {
  if (!mark.buffer) return null;
  const opts = {
    ...DEFAULT_SNIPPET_OPTIONS,
    ...options
  };
  const re = /\r?\n|\r|\0/g;
  const lineStarts = [0];
  const lineEnds = [];
  let match;
  let foundLineNo = -1;
  while (match = re.exec(mark.buffer)) {
    lineEnds.push(match.index);
    lineStarts.push(match.index + match[0].length);
    if (mark.position <= match.index && foundLineNo < 0) foundLineNo = lineStarts.length - 2;
  }
  if (foundLineNo < 0) foundLineNo = lineStarts.length - 1;
  let result = "";
  const lineNoLength = Math.min(mark.line + opts.linesAfter, lineEnds.length).toString().length;
  const maxLineLength = opts.maxLength - (opts.indent + lineNoLength + 3);
  for (let i = 1; i <= opts.linesBefore; i++) {
    if (foundLineNo - i < 0) break;
    const line2 = getLine(mark.buffer, lineStarts[foundLineNo - i], lineEnds[foundLineNo - i], mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo - i]), maxLineLength);
    result = `${" ".repeat(opts.indent)}${padStart((mark.line - i + 1).toString(), lineNoLength)} | ${line2.str}
${result}`;
  }
  const line = getLine(mark.buffer, lineStarts[foundLineNo], lineEnds[foundLineNo], mark.position, maxLineLength);
  result += `${" ".repeat(opts.indent)}${padStart((mark.line + 1).toString(), lineNoLength)} | ${line.str}
`;
  result += `${"-".repeat(opts.indent + lineNoLength + 3 + line.pos)}^
`;
  for (let i = 1; i <= opts.linesAfter; i++) {
    if (foundLineNo + i >= lineEnds.length) break;
    const line2 = getLine(mark.buffer, lineStarts[foundLineNo + i], lineEnds[foundLineNo + i], mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo + i]), maxLineLength);
    result += `${" ".repeat(opts.indent)}${padStart((mark.line + i + 1).toString(), lineNoLength)} | ${line2.str}
`;
  }
  return result.replace(/\n$/, "");
}
function formatError(exception, compact) {
  let where = "";
  if (!exception.mark) return exception.reason;
  if (exception.mark.name) where += `in "${exception.mark.name}" `;
  where += `(${exception.mark.line + 1}:${exception.mark.column + 1})`;
  if (!compact && exception.mark.snippet) where += `

${exception.mark.snippet}`;
  return `${exception.reason} ${where}`;
}
var YAMLException = class YAMLException2 extends Error {
  reason;
  mark;
  /**
  * Optional `mark` contains source snippet data. Usually, use
  * {@link YAMLException.throwAt} instead of passing it directly.
  */
  constructor(reason, mark) {
    super();
    this.name = "YAMLException";
    this.reason = reason;
    this.mark = mark;
    this.message = formatError(this, false);
    if (Error.captureStackTrace) Error.captureStackTrace(this, this.constructor);
  }
  /**
  * Returns the formatted error, omitting the source snippet in compact mode.
  */
  toString(compact) {
    return `${this.name}: ${formatError(this, compact)}`;
  }
  /**
  * Builds a YAMLException with a source snippet and throws it. `source` is
  * the raw input text; `position` is an offset into it.
  */
  static throwAt(source, position, message, filename = "") {
    let line = 0;
    let lineStart = 0;
    for (let index = 0; index < position; index++) {
      const ch = source.charCodeAt(index);
      if (ch === 10) {
        line++;
        lineStart = index + 1;
      } else if (ch === 13) {
        line++;
        if (source.charCodeAt(index + 1) === 10) index++;
        lineStart = index + 1;
      }
    }
    const mark = {
      name: filename,
      buffer: source,
      position,
      line,
      column: position - lineStart
    };
    mark.snippet = makeSnippet(mark);
    throw new YAMLException2(message, mark);
  }
};
var EVENT_ID = {
  DOCUMENT: 1,
  SEQUENCE: 2,
  MAPPING: 3,
  SCALAR: 4,
  ALIAS: 5,
  POP: 6
};
var SCALAR_STYLE = {
  PLAIN: 1,
  SINGLE_QUOTED: 2,
  DOUBLE_QUOTED: 3,
  LITERAL_BLOCK: 4,
  FOLDED_BLOCK: 5
};
var COLLECTION_STYLE = {
  BLOCK: 1,
  FLOW: 2
};
var CHOMPING_MODE = {
  CLIP: 1,
  STRIP: 2,
  KEEP: 3
};
var NO_RANGE$3 = -1;
function simpleEscapeSequence(c) {
  switch (c) {
    case 48:
      return "\0";
    case 97:
      return "\x07";
    case 98:
      return "\b";
    case 116:
      return "	";
    case 9:
      return "	";
    case 110:
      return "\n";
    case 118:
      return "\v";
    case 102:
      return "\f";
    case 114:
      return "\r";
    case 101:
      return "\x1B";
    case 32:
      return " ";
    case 34:
      return '"';
    case 47:
      return "/";
    case 92:
      return "\\";
    case 78:
      return "\x85";
    case 95:
      return "\xA0";
    case 76:
      return "\u2028";
    case 80:
      return "\u2029";
    default:
      return "";
  }
}
var simpleEscapeCheck = new Array(256);
var simpleEscapeMap = new Array(256);
for (let i = 0; i < 256; i++) {
  simpleEscapeCheck[i] = simpleEscapeSequence(i) ? 1 : 0;
  simpleEscapeMap[i] = simpleEscapeSequence(i);
}
function charFromCodepoint(c) {
  if (c <= 65535) return String.fromCharCode(c);
  return String.fromCharCode((c - 65536 >> 10) + 55296, (c - 65536 & 1023) + 56320);
}
function fromHexCode$1(c) {
  if (c >= 48 && c <= 57) return c - 48;
  return (c | 32) - 97 + 10;
}
function escapedHexLen$1(c) {
  if (c === 120) return 2;
  if (c === 117) return 4;
  return 8;
}
function skipFoldedBreaks(input, position, end) {
  let breaks = 0;
  while (position < end) {
    const ch = input.charCodeAt(position);
    if (ch === 10) {
      breaks++;
      position++;
    } else if (ch === 13) {
      breaks++;
      position++;
      if (input.charCodeAt(position) === 10) position++;
    } else if (ch === 32 || ch === 9) position++;
    else break;
  }
  return {
    position,
    breaks
  };
}
function foldedBreaks(count) {
  if (count === 1) return " ";
  return "\n".repeat(count - 1);
}
function getPlainValue(input, start, end) {
  let result = "";
  let position = start;
  let captureStart = start;
  let captureEnd = start;
  while (position < end) {
    const ch = input.charCodeAt(position);
    if (ch === 10 || ch === 13) {
      result += input.slice(captureStart, captureEnd);
      const fold = skipFoldedBreaks(input, position, end);
      result += foldedBreaks(fold.breaks);
      position = captureStart = captureEnd = fold.position;
    } else {
      position++;
      if (ch !== 32 && ch !== 9) captureEnd = position;
    }
  }
  return result + input.slice(captureStart, captureEnd);
}
function getSingleQuotedValue(input, start, end) {
  let result = "";
  let position = start;
  let captureStart = start;
  let captureEnd = start;
  while (position < end) {
    const ch = input.charCodeAt(position);
    if (ch === 39) {
      result += input.slice(captureStart, position) + "'";
      position += 2;
      captureStart = captureEnd = position;
    } else if (ch === 10 || ch === 13) {
      result += input.slice(captureStart, captureEnd);
      const fold = skipFoldedBreaks(input, position, end);
      result += foldedBreaks(fold.breaks);
      position = captureStart = captureEnd = fold.position;
    } else {
      position++;
      if (ch !== 32 && ch !== 9) captureEnd = position;
    }
  }
  return result + input.slice(captureStart, end);
}
function getDoubleQuotedValue(input, start, end) {
  let result = "";
  let position = start;
  let captureStart = start;
  let captureEnd = start;
  while (position < end) {
    const ch = input.charCodeAt(position);
    if (ch === 92) {
      result += input.slice(captureStart, position);
      position++;
      const escaped = input.charCodeAt(position);
      if (escaped === 10 || escaped === 13) position = skipFoldedBreaks(input, position, end).position;
      else if (escaped < 256 && simpleEscapeCheck[escaped]) {
        result += simpleEscapeMap[escaped];
        position++;
      } else {
        let hexLength = escapedHexLen$1(escaped);
        let hexResult = 0;
        for (; hexLength > 0; hexLength--) {
          position++;
          const digit = fromHexCode$1(input.charCodeAt(position));
          hexResult = (hexResult << 4) + digit;
        }
        result += charFromCodepoint(hexResult);
        position++;
      }
      captureStart = captureEnd = position;
    } else if (ch === 10 || ch === 13) {
      result += input.slice(captureStart, captureEnd);
      const fold = skipFoldedBreaks(input, position, end);
      result += foldedBreaks(fold.breaks);
      position = captureStart = captureEnd = fold.position;
    } else {
      position++;
      if (ch !== 32 && ch !== 9) captureEnd = position;
    }
  }
  return result + input.slice(captureStart, end);
}
function getBlockValue(input, start, end, indent, chomping, folded) {
  const textIndent = indent < 0 ? 0 : indent;
  const region = input.slice(start, end).replace(/\r\n?/g, "\n");
  const lines = region === "" ? [] : (region.endsWith("\n") ? region.slice(0, -1) : region).split("\n");
  let result = "";
  let didReadContent = false;
  let emptyLines = 0;
  let atMoreIndented = false;
  for (const line of lines) {
    let column = 0;
    while (column < textIndent && line.charCodeAt(column) === 32) column++;
    if (indent < 0 || column >= line.length) {
      emptyLines++;
      continue;
    }
    const content = line.slice(textIndent);
    const first = content.charCodeAt(0);
    if (folded) {
      if (first === 32 || first === 9) {
        atMoreIndented = true;
        result += "\n".repeat(didReadContent ? 1 + emptyLines : emptyLines);
      } else if (atMoreIndented) {
        atMoreIndented = false;
        result += "\n".repeat(emptyLines + 1);
      } else if (emptyLines === 0) {
        if (didReadContent) result += " ";
      } else result += "\n".repeat(emptyLines);
    } else result += "\n".repeat(didReadContent ? 1 + emptyLines : emptyLines);
    result += content;
    didReadContent = true;
    emptyLines = 0;
  }
  if (chomping === CHOMPING_MODE.KEEP) result += "\n".repeat(didReadContent ? 1 + emptyLines : emptyLines);
  else if (chomping !== CHOMPING_MODE.STRIP) {
    if (didReadContent) result += "\n";
  }
  return result;
}
function getScalarValue(input, scalar) {
  if (scalar.valueStart === NO_RANGE$3) return "";
  const { valueStart, valueEnd } = scalar;
  if (scalar.fast) return input.slice(valueStart, valueEnd);
  switch (scalar.style) {
    case SCALAR_STYLE.SINGLE_QUOTED:
      return getSingleQuotedValue(input, valueStart, valueEnd);
    case SCALAR_STYLE.DOUBLE_QUOTED:
      return getDoubleQuotedValue(input, valueStart, valueEnd);
    case SCALAR_STYLE.LITERAL_BLOCK:
      return getBlockValue(input, valueStart, valueEnd, scalar.indent, scalar.chomping, false);
    case SCALAR_STYLE.FOLDED_BLOCK:
      return getBlockValue(input, valueStart, valueEnd, scalar.indent, scalar.chomping, true);
    default:
      return getPlainValue(input, valueStart, valueEnd);
  }
}
var DEFAULT_TAG_HANDLERS = Object.assign(/* @__PURE__ */ Object.create(null), {
  "!": "!",
  "!!": "tag:yaml.org,2002:"
});
var TAG_SUFFIX_CHARS = "-#;/?:@&=+$_.~*'()";
var TAG_URI_CHARS = TAG_SUFFIX_CHARS + "!,[]";
function tagPercentDecode(source) {
  let result = "";
  let index = 0;
  while (index < source.length) {
    if (source.charCodeAt(index) !== 37) {
      result += source[index++];
      continue;
    }
    let ch = parseInt(source.slice(index + 1, index + 3), 16);
    index += 3;
    if (ch >= 192) {
      let remaining = ch < 224 ? 1 : ch < 240 ? 2 : 3;
      ch &= (1 << 6 - remaining) - 1;
      while (remaining-- > 0) {
        ch = ch << 6 | parseInt(source.slice(index + 1, index + 3), 16) & 63;
        index += 3;
      }
    }
    if (ch < 65536) result += String.fromCharCode(ch);
    else {
      ch -= 65536;
      result += String.fromCharCode(55296 | ch >> 10, 56320 | ch & 1023);
    }
  }
  return result;
}
function tagNameFull(rawTag, tagHandlers) {
  if (rawTag.startsWith("!<") && rawTag.endsWith(">")) return tagPercentDecode(rawTag.slice(2, -1));
  const handleEnd = rawTag.indexOf("!", 1);
  const handle = handleEnd === -1 ? "!" : rawTag.slice(0, handleEnd + 1);
  return tagPercentDecode(tagHandlers?.[handle] ?? DEFAULT_TAG_HANDLERS[handle] ?? handle) + tagPercentDecode(rawTag.slice(handle.length));
}
var NO_RANGE$2 = -1;
var MERGE_TAG_NAME = "tag:yaml.org,2002:merge";
var DEFAULT_CONSTRUCTOR_OPTIONS = {
  filename: "",
  schema: CORE_SCHEMA,
  json: false,
  maxTotalMergeKeys: 1e4,
  maxAliases: -1
};
function eventPosition$1(event) {
  if ("tagStart" in event && event.tagStart !== NO_RANGE$2) return event.tagStart;
  if ("anchorStart" in event && event.anchorStart !== NO_RANGE$2) return event.anchorStart;
  if ("valueStart" in event && event.valueStart !== NO_RANGE$2) return event.valueStart;
  if ("start" in event) return event.start;
  return 0;
}
function throwError$1(state, message) {
  YAMLException.throwAt(state.source, state.position, message, state.filename);
}
function finalizeCollection(state, position, tag, carrier) {
  try {
    return tag.finalize(carrier);
  } catch (error) {
    if (error instanceof YAMLException) throw error;
    YAMLException.throwAt(state.source, position, error instanceof Error ? error.message : String(error), state.filename);
  }
}
function constructScalar(state, event) {
  const source = getScalarValue(state.source, event);
  const rawTag = event.tagStart === NO_RANGE$2 ? "" : state.source.slice(event.tagStart, event.tagEnd);
  const strTag2 = state.schema.defaultScalarTag;
  if (rawTag !== "") {
    if (rawTag === "!") return {
      value: source,
      tag: strTag2
    };
    const tagName = tagNameFull(rawTag, state.tagHandlers);
    const scalarTag = state.schema.lookupScalarTag(tagName);
    if (scalarTag) {
      const result = scalarTag.resolve(source, true, tagName);
      if (result === NOT_RESOLVED) throwError$1(state, `cannot resolve a node with !<${tagName}> explicit tag`);
      return {
        value: result,
        tag: scalarTag
      };
    }
    const collectionTagDef = state.schema.lookupMappingTag(tagName) ?? state.schema.lookupSequenceTag(tagName);
    if (collectionTagDef) {
      if (source !== "") throwError$1(state, `cannot resolve a node with !<${tagName}> explicit tag`);
      const carrier = collectionTagDef.create(tagName);
      return {
        value: collectionTagDef.carrierIsResult ? carrier : finalizeCollection(state, state.position, collectionTagDef, carrier),
        tag: collectionTagDef
      };
    }
    throwError$1(state, `unknown scalar tag !<${tagName}>`);
  }
  if (event.style === SCALAR_STYLE.PLAIN) return state.schema.resolveImplicitScalarTag(source);
  return {
    value: strTag2.resolve(source, false, strTag2.tagName),
    tag: strTag2
  };
}
function collectionTagName(state, event, defaultTagName) {
  const rawTag = event.tagStart === NO_RANGE$2 ? "" : state.source.slice(event.tagStart, event.tagEnd);
  return rawTag === "" || rawTag === "!" ? defaultTagName : tagNameFull(rawTag, state.tagHandlers);
}
function isMappingTag(tag) {
  return tag.nodeKind === "mapping";
}
function chargeMergeWork(state) {
  state.totalMergeKeys++;
  if (state.maxTotalMergeKeys !== -1 && state.totalMergeKeys > state.maxTotalMergeKeys) throwError$1(state, `merge keys exceeded maxTotalMergeKeys (${state.maxTotalMergeKeys})`);
}
function mergeKeys(state, frame, source, sourceTag) {
  chargeMergeWork(state);
  for (const sourceKey of sourceTag.keys(source)) {
    chargeMergeWork(state);
    if (frame.tag.has(frame.value, sourceKey)) continue;
    const err = frame.tag.addPair(frame.value, sourceKey, sourceTag.get(source, sourceKey));
    if (err) throwError$1(state, err);
    frame.overridable ??= /* @__PURE__ */ new Set();
    frame.overridable.add(sourceKey);
  }
}
function mergeSource(state, frame, source, sourceTag) {
  state.position = frame.keyPosition;
  if (isMappingTag(sourceTag)) mergeKeys(state, frame, source, sourceTag);
  else if (sourceTag.nodeKind === "sequence" && Array.isArray(source)) {
    if (source.length > 100) throwError$1(state, "abnormal merge sequence size");
    for (const element of source) {
      const elementTag = state.nodeTags.get(element);
      if (!elementTag) throwError$1(state, "cannot merge mappings; the provided source object is unacceptable");
      mergeKeys(state, frame, element, elementTag);
    }
  } else throwError$1(state, "cannot merge mappings; the provided source object is unacceptable");
}
function addMappingValue(state, frame, key, value, tag) {
  state.position = frame.keyPosition;
  if (frame.keyIsMerge) {
    mergeSource(state, frame, value, tag);
    return;
  }
  if (!state.json && frame.tag.has(frame.value, key) && !frame.overridable?.has(key)) throwError$1(state, "duplicated mapping key");
  const err = frame.tag.addPair(frame.value, key, value);
  if (err) throwError$1(state, err);
  frame.overridable?.delete(key);
}
function addValue(state, value, tag) {
  const frame = state.frames[state.frames.length - 1];
  if (frame.kind === "document") {
    frame.value = value;
    frame.hasValue = true;
  } else if (frame.kind === "sequence") {
    if (isMappingTag(tag)) state.nodeTags.set(value, tag);
    const err = frame.tag.addItem(frame.value, value, frame.index++);
    if (err) throwError$1(state, err);
  } else if (frame.hasKey) {
    const key = frame.key;
    frame.key = void 0;
    frame.hasKey = false;
    addMappingValue(state, frame, key, value, tag);
  } else {
    frame.key = value;
    frame.keyPosition = state.position;
    frame.hasKey = true;
    frame.keyIsMerge = tag.tagName === MERGE_TAG_NAME;
  }
}
function storeAnchor(state, event, value, tag, isValueFinal) {
  if (event.anchorStart !== NO_RANGE$2) {
    const anchor = {
      value,
      tag,
      isValueFinal
    };
    state.anchors.set(state.source.slice(event.anchorStart, event.anchorEnd), anchor);
    return anchor;
  }
  return null;
}
function constructFromEvents(events, options) {
  const state = {
    ...DEFAULT_CONSTRUCTOR_OPTIONS,
    ...options,
    events,
    documents: [],
    eventIndex: 0,
    position: 0,
    frames: [],
    anchors: /* @__PURE__ */ new Map(),
    nodeTags: /* @__PURE__ */ new Map(),
    tagHandlers: /* @__PURE__ */ Object.create(null),
    totalMergeKeys: 0,
    aliasCount: 0
  };
  while (state.eventIndex < state.events.length) {
    const event = state.events[state.eventIndex++];
    state.position = eventPosition$1(event);
    switch (event.type) {
      case EVENT_ID.DOCUMENT:
        state.anchors = /* @__PURE__ */ new Map();
        state.nodeTags = /* @__PURE__ */ new Map();
        state.aliasCount = 0;
        state.tagHandlers = /* @__PURE__ */ Object.create(null);
        for (const directive of event.directives) if (directive.kind === "tag") state.tagHandlers[directive.handle] = directive.prefix;
        state.frames.push({
          kind: "document",
          position: state.position,
          value: void 0,
          hasValue: false
        });
        break;
      case EVENT_ID.SCALAR: {
        const { value, tag } = constructScalar(state, event);
        storeAnchor(state, event, value, tag, true);
        addValue(state, value, tag);
        break;
      }
      case EVENT_ID.SEQUENCE: {
        const tagName = collectionTagName(state, event, "tag:yaml.org,2002:seq");
        const tag = state.schema.lookupSequenceTag(tagName);
        if (!tag) throwError$1(state, `unknown sequence tag !<${tagName}>`);
        const value = tag.create(tagName);
        const anchor = storeAnchor(state, event, value, tag, tag.carrierIsResult);
        state.frames.push({
          kind: "sequence",
          position: state.position,
          value,
          tag,
          anchor,
          index: 0
        });
        break;
      }
      case EVENT_ID.MAPPING: {
        const tagName = collectionTagName(state, event, "tag:yaml.org,2002:map");
        const tag = state.schema.lookupMappingTag(tagName);
        if (!tag) throwError$1(state, `unknown mapping tag !<${tagName}>`);
        const value = tag.create(tagName);
        const anchor = storeAnchor(state, event, value, tag, tag.carrierIsResult);
        state.frames.push({
          kind: "mapping",
          position: state.position,
          value,
          tag,
          anchor,
          key: void 0,
          keyPosition: state.position,
          hasKey: false,
          keyIsMerge: false,
          overridable: null
        });
        break;
      }
      case EVENT_ID.ALIAS: {
        if (state.maxAliases !== -1 && ++state.aliasCount > state.maxAliases) throwError$1(state, `aliases exceeded maxAliases (${state.maxAliases})`);
        const name = state.source.slice(event.anchorStart, event.anchorEnd);
        const anchor = state.anchors.get(name);
        if (!anchor) throwError$1(state, `unidentified alias "${name}"`);
        if (!anchor.isValueFinal) throwError$1(state, `recursive alias "${name}" is not supported for tag ${anchor.tag.tagName} because it uses finalize()`);
        addValue(state, anchor.value, anchor.tag);
        break;
      }
      case EVENT_ID.POP: {
        const frame = state.frames.pop();
        if (frame.kind === "mapping" && frame.hasKey) {
          state.position = frame.keyPosition;
          throwError$1(state, "incomplete mapping pair in event stream");
        }
        if (frame.kind === "document") state.documents.push(frame.value);
        else {
          const value = frame.tag.carrierIsResult ? frame.value : finalizeCollection(state, frame.position, frame.tag, frame.value);
          if (frame.anchor) {
            frame.anchor.value = value;
            frame.anchor.isValueFinal = true;
          }
          addValue(state, value, frame.tag);
        }
        break;
      }
    }
  }
  return state.documents;
}
var NO_RANGE$1 = -1;
var HAS_OWN = Object.prototype.hasOwnProperty;
var CONTEXT_FLOW_IN = 1;
var CONTEXT_FLOW_OUT = 2;
var CONTEXT_BLOCK_IN = 3;
var CONTEXT_BLOCK_OUT = 4;
var PATTERN_NON_PRINTABLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/;
var PATTERN_FLOW_INDICATORS = /[,\[\]{}]/;
var PATTERN_TAG_HANDLE = /^(?:!|!!|![0-9A-Za-z-]+!)$/;
var NS_URI_CHAR = String.raw`(?:%[0-9A-Fa-f]{2}|[0-9A-Za-z\-#;/?:@&=+$,_.!~*'()\[\]])`;
var NS_TAG_CHAR = String.raw`(?:%[0-9A-Fa-f]{2}|[0-9A-Za-z\-#;/?:@&=+$.~*'()_])`;
var PATTERN_TAG_URI = new RegExp(`^(?:${NS_URI_CHAR})*$`);
var PATTERN_TAG_SUFFIX = new RegExp(`^(?:${NS_TAG_CHAR})+$`);
var PATTERN_TAG_PREFIX = new RegExp(`^(?:!(?:${NS_URI_CHAR})*|${NS_TAG_CHAR}(?:${NS_URI_CHAR})*)$`);
var DEFAULT_PARSER_OPTIONS = {
  filename: "",
  maxDepth: 100
};
function addDocumentEvent(state, explicitStart, explicitEnd) {
  state.events.push({
    type: EVENT_ID.DOCUMENT,
    explicitStart,
    explicitEnd,
    directives: state.directives
  });
}
function addSequenceEvent(state, start, anchorStart, anchorEnd, tagStart, tagEnd, style) {
  state.events.push({
    type: EVENT_ID.SEQUENCE,
    start,
    anchorStart,
    anchorEnd,
    tagStart,
    tagEnd,
    style
  });
}
function addMappingEvent(state, start, anchorStart, anchorEnd, tagStart, tagEnd, style) {
  state.events.push({
    type: EVENT_ID.MAPPING,
    start,
    anchorStart,
    anchorEnd,
    tagStart,
    tagEnd,
    style
  });
}
function insertFlowPairMappingEvent(state, snapshot) {
  state.events.splice(snapshot.eventsLength, 0, {
    type: EVENT_ID.MAPPING,
    start: snapshot.position,
    anchorStart: NO_RANGE$1,
    anchorEnd: NO_RANGE$1,
    tagStart: NO_RANGE$1,
    tagEnd: NO_RANGE$1,
    style: COLLECTION_STYLE.FLOW
  });
}
function addScalarEvent(state, valueStart, valueEnd, anchorStart, anchorEnd, tagStart, tagEnd, style, chomping = CHOMPING_MODE.CLIP, indent = -1, fast = false) {
  state.events.push({
    type: EVENT_ID.SCALAR,
    valueStart,
    valueEnd,
    anchorStart,
    anchorEnd,
    tagStart,
    tagEnd,
    style,
    chomping,
    indent,
    fast
  });
}
function addAliasEvent(state, anchorStart, anchorEnd) {
  state.events.push({
    type: EVENT_ID.ALIAS,
    anchorStart,
    anchorEnd
  });
}
function addPopEvent(state) {
  state.events.push({ type: EVENT_ID.POP });
}
function addEmptyScalarEvent(state) {
  addScalarEvent(state, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, SCALAR_STYLE.PLAIN);
}
function emptyProperties() {
  return {
    anchorStart: NO_RANGE$1,
    anchorEnd: NO_RANGE$1,
    tagStart: NO_RANGE$1,
    tagEnd: NO_RANGE$1
  };
}
function snapshotState(state) {
  return {
    position: state.position,
    line: state.line,
    lineStart: state.lineStart,
    lineIndent: state.lineIndent,
    firstTabInLine: state.firstTabInLine,
    eventsLength: state.events.length
  };
}
function restoreState(state, snapshot) {
  state.position = snapshot.position;
  state.line = snapshot.line;
  state.lineStart = snapshot.lineStart;
  state.lineIndent = snapshot.lineIndent;
  state.firstTabInLine = snapshot.firstTabInLine;
  state.events.length = snapshot.eventsLength;
}
function throwError(state, message) {
  YAMLException.throwAt(state.input.slice(0, state.length), state.position, message, state.filename);
}
function isEol(c) {
  return c === 10 || c === 13;
}
function isWhiteSpace(c) {
  return c === 9 || c === 32;
}
function isWsOrEol(c) {
  return isWhiteSpace(c) || isEol(c);
}
function isWsOrEolOrEnd(c) {
  return c === 0 || isWsOrEol(c);
}
function isFlowIndicator(c) {
  return c === 44 || c === 91 || c === 93 || c === 123 || c === 125;
}
function fromDecimalCode(c) {
  return c >= 48 && c <= 57 ? c - 48 : -1;
}
function fromHexCode(c) {
  if (c >= 48 && c <= 57) return c - 48;
  const lc = c | 32;
  if (lc >= 97 && lc <= 102) return lc - 97 + 10;
  return -1;
}
function escapedHexLen(c) {
  if (c === 120) return 2;
  if (c === 117) return 4;
  if (c === 85) return 8;
  return 0;
}
function isSimpleEscape(c) {
  return c === 48 || c === 97 || c === 98 || c === 116 || c === 9 || c === 110 || c === 118 || c === 102 || c === 114 || c === 101 || c === 32 || c === 34 || c === 47 || c === 92 || c === 78 || c === 95 || c === 76 || c === 80;
}
function consumeLineBreak(state) {
  if (state.input.charCodeAt(state.position) === 10) state.position++;
  else {
    state.position++;
    if (state.input.charCodeAt(state.position) === 10) state.position++;
  }
  state.line++;
  state.lineStart = state.position;
  state.lineIndent = 0;
  state.firstTabInLine = -1;
}
function skipSeparationSpace(state, allowComments) {
  let lineBreaks = 0;
  let ch = state.input.charCodeAt(state.position);
  let hasSeparation = state.position === state.lineStart || isWsOrEol(state.input.charCodeAt(state.position - 1));
  while (ch !== 0) {
    while (isWhiteSpace(ch)) {
      hasSeparation = true;
      if (ch === 9 && state.firstTabInLine === -1) state.firstTabInLine = state.position;
      ch = state.input.charCodeAt(++state.position);
    }
    if (allowComments && hasSeparation && ch === 35) do
      ch = state.input.charCodeAt(++state.position);
    while (!isEol(ch) && ch !== 0);
    if (!isEol(ch)) break;
    consumeLineBreak(state);
    lineBreaks++;
    hasSeparation = true;
    ch = state.input.charCodeAt(state.position);
    while (ch === 32) {
      state.lineIndent++;
      ch = state.input.charCodeAt(++state.position);
    }
  }
  return lineBreaks;
}
function testDocumentSeparator(state, position = state.position) {
  const ch = state.input.charCodeAt(position);
  if ((ch === 45 || ch === 46) && ch === state.input.charCodeAt(position + 1) && ch === state.input.charCodeAt(position + 2)) {
    const following = state.input.charCodeAt(position + 3);
    return following === 0 || isWsOrEol(following);
  }
  return false;
}
function skipByteOrderMark(state) {
  if (state.position === state.lineStart && state.input.charCodeAt(state.position) === 65279) {
    state.position++;
    state.lineStart = state.position;
  }
}
function testDocumentBoundary(state) {
  if (state.position !== state.lineStart) return false;
  if (testDocumentSeparator(state)) return true;
  if (state.input.charCodeAt(state.position) !== 65279) return false;
  const snapshot = snapshotState(state);
  skipByteOrderMark(state);
  skipSeparationSpace(state, true);
  const ch = state.input.charCodeAt(state.position);
  const result = state.position === state.lineStart && (ch === 37 || ch === 45 && testDocumentSeparator(state));
  restoreState(state, snapshot);
  return result;
}
function skipUntilLineEnd(state) {
  let ch = state.input.charCodeAt(state.position);
  while (ch !== 0 && !isEol(ch)) ch = state.input.charCodeAt(++state.position);
}
function checkPrintable(state, start, end) {
  const match = PATTERN_NON_PRINTABLE.exec(state.input.slice(start, end));
  if (match !== null) {
    state.position = start + match.index + match[0].length - 1;
    throwError(state, "the stream contains non-printable characters");
  }
}
function readTagProperty(state, props, inFlow) {
  if (state.input.charCodeAt(state.position) !== 33) return false;
  if (props.tagStart !== NO_RANGE$1) throwError(state, "duplication of a tag property");
  const start = state.position;
  let isVerbatim = false;
  let isNamed = false;
  let tagHandle = "!";
  let ch = state.input.charCodeAt(++state.position);
  if (ch === 60) {
    isVerbatim = true;
    ch = state.input.charCodeAt(++state.position);
  } else if (ch === 33) {
    isNamed = true;
    tagHandle = "!!";
    ch = state.input.charCodeAt(++state.position);
  }
  let suffixStart = state.position;
  let tagName;
  if (isVerbatim) {
    while (ch !== 0 && ch !== 62) ch = state.input.charCodeAt(++state.position);
    if (ch !== 62) throwError(state, "unexpected end of the stream within a verbatim tag");
    tagName = state.input.slice(suffixStart, state.position);
    state.position++;
  } else {
    while (ch !== 0 && !isWsOrEol(ch) && !(inFlow && isFlowIndicator(ch))) {
      if (ch === 33) {
        if (!isNamed) {
          tagHandle = state.input.slice(suffixStart - 1, state.position + 1);
          if (!PATTERN_TAG_HANDLE.test(tagHandle)) throwError(state, "named tag handle cannot contain such characters");
          isNamed = true;
          suffixStart = state.position + 1;
        } else throwError(state, "tag suffix cannot contain exclamation marks");
      }
      ch = state.input.charCodeAt(++state.position);
    }
    tagName = state.input.slice(suffixStart, state.position);
    if (PATTERN_FLOW_INDICATORS.test(tagName)) throwError(state, "tag suffix cannot contain flow indicator characters");
  }
  if (tagName && !(isVerbatim ? PATTERN_TAG_URI.test(tagName) : PATTERN_TAG_SUFFIX.test(tagName))) throwError(state, `tag name cannot contain such characters: ${tagName}`);
  if (!isVerbatim && tagHandle !== "!" && tagHandle !== "!!" && !HAS_OWN.call(state.tagHandlers, tagHandle)) throwError(state, `undeclared tag handle "${tagHandle}"`);
  props.tagStart = start;
  props.tagEnd = state.position;
  return true;
}
function readAnchorProperty(state, props) {
  if (state.input.charCodeAt(state.position) !== 38) return false;
  if (props.anchorStart !== NO_RANGE$1) throwError(state, "duplication of an anchor property");
  state.position++;
  const start = state.position;
  while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position)) && !isFlowIndicator(state.input.charCodeAt(state.position))) state.position++;
  if (state.position === start) throwError(state, "name of an anchor node must contain at least one character");
  props.anchorStart = start;
  props.anchorEnd = state.position;
  return true;
}
function readAlias(state, props) {
  if (state.input.charCodeAt(state.position) !== 42) return false;
  if (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1) throwError(state, "alias node should not have any properties");
  state.position++;
  const start = state.position;
  while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position)) && !isFlowIndicator(state.input.charCodeAt(state.position))) state.position++;
  if (state.position === start) throwError(state, "name of an alias node must contain at least one character");
  addAliasEvent(state, start, state.position);
  return true;
}
function readFlowScalarBreak(state, nodeIndent) {
  skipSeparationSpace(state, false);
  if (state.lineIndent < nodeIndent) throwError(state, "deficient indentation");
}
function readSingleQuotedScalar(state, nodeIndent, props) {
  if (state.input.charCodeAt(state.position) !== 39) return false;
  state.position++;
  const start = state.position;
  let simple = true;
  while (state.input.charCodeAt(state.position) !== 0) {
    const ch = state.input.charCodeAt(state.position);
    if (ch === 39) {
      if (state.input.charCodeAt(state.position + 1) === 39) {
        simple = false;
        state.position += 2;
        continue;
      }
      const end = state.position;
      state.position++;
      addScalarEvent(state, start, end, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.SINGLE_QUOTED, CHOMPING_MODE.CLIP, -1, simple);
      return true;
    }
    if (isEol(ch)) {
      simple = false;
      readFlowScalarBreak(state, nodeIndent);
    } else if (state.position === state.lineStart && testDocumentSeparator(state)) throwError(state, "unexpected end of the document within a single quoted scalar");
    else if (ch !== 9 && ch < 32) throwError(state, "expected valid JSON character");
    else state.position++;
  }
  throwError(state, "unexpected end of the stream within a single quoted scalar");
}
function readDoubleQuotedScalar(state, nodeIndent, props) {
  if (state.input.charCodeAt(state.position) !== 34) return false;
  state.position++;
  const start = state.position;
  let simple = true;
  while (state.input.charCodeAt(state.position) !== 0) {
    const ch = state.input.charCodeAt(state.position);
    if (ch === 34) {
      const end = state.position;
      state.position++;
      addScalarEvent(state, start, end, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.DOUBLE_QUOTED, CHOMPING_MODE.CLIP, -1, simple);
      return true;
    }
    if (ch === 92) {
      simple = false;
      const escaped = state.input.charCodeAt(++state.position);
      if (isEol(escaped)) readFlowScalarBreak(state, nodeIndent);
      else if (isSimpleEscape(escaped)) state.position++;
      else {
        let hexLength = escapedHexLen(escaped);
        if (hexLength === 0) throwError(state, "unknown escape sequence");
        while (hexLength-- > 0) {
          state.position++;
          if (fromHexCode(state.input.charCodeAt(state.position)) < 0) throwError(state, "expected hexadecimal character");
        }
        state.position++;
      }
    } else if (isEol(ch)) {
      simple = false;
      readFlowScalarBreak(state, nodeIndent);
    } else if (state.position === state.lineStart && testDocumentSeparator(state)) throwError(state, "unexpected end of the document within a double quoted scalar");
    else if (ch !== 9 && ch < 32) throwError(state, "expected valid JSON character");
    else state.position++;
  }
  throwError(state, "unexpected end of the stream within a double quoted scalar");
}
function readBlockScalar(state, parentIndent, props) {
  const ch = state.input.charCodeAt(state.position);
  let chomping = CHOMPING_MODE.CLIP;
  let indent = -1;
  let detectedIndent = false;
  if (ch !== 124 && ch !== 62) return false;
  const style = ch === 124 ? SCALAR_STYLE.LITERAL_BLOCK : SCALAR_STYLE.FOLDED_BLOCK;
  state.position++;
  while (state.input.charCodeAt(state.position) !== 0) {
    const current = state.input.charCodeAt(state.position);
    const digit = fromDecimalCode(current);
    if (current === 43 || current === 45) {
      if (chomping !== CHOMPING_MODE.CLIP) throwError(state, "repeat of a chomping mode identifier");
      chomping = current === 43 ? CHOMPING_MODE.KEEP : CHOMPING_MODE.STRIP;
      state.position++;
    } else if (digit >= 0) {
      if (digit === 0) throwError(state, "bad explicit indentation width of a block scalar; it cannot be less than one");
      if (detectedIndent) throwError(state, "repeat of an indentation width identifier");
      indent = parentIndent + digit - 1;
      detectedIndent = true;
      state.position++;
    } else break;
  }
  let hadWhitespace = false;
  while (isWhiteSpace(state.input.charCodeAt(state.position))) {
    hadWhitespace = true;
    state.position++;
  }
  if (hadWhitespace && state.input.charCodeAt(state.position) === 35) skipUntilLineEnd(state);
  if (isEol(state.input.charCodeAt(state.position))) consumeLineBreak(state);
  else if (state.input.charCodeAt(state.position) !== 0) throwError(state, "a line break is expected");
  let contentIndent = detectedIndent ? indent : -1;
  let maxLeadingIndent = 0;
  const valueStart = state.position;
  let valueEnd = state.position;
  while (state.input.charCodeAt(state.position) !== 0) {
    const linePosition = state.position;
    let column = 0;
    while (state.input.charCodeAt(linePosition + column) === 32) column++;
    const first = state.input.charCodeAt(linePosition + column);
    if (first === 0) {
      if (contentIndent >= 0) {
        if (column > contentIndent) valueEnd = linePosition + column;
      } else if (column > 0) valueEnd = linePosition + column;
      break;
    }
    if (testDocumentBoundary(state)) break;
    if (!detectedIndent && contentIndent === -1 && isEol(first)) maxLeadingIndent = Math.max(maxLeadingIndent, column);
    if (!detectedIndent && contentIndent === -1 && !isEol(first)) {
      if (first === 9 && column < parentIndent) {
        state.position = linePosition + column;
        throwError(state, "tab characters must not be used in indentation");
      }
      if (column >= parentIndent && column < maxLeadingIndent) {
        state.position = linePosition + column;
        throwError(state, "bad indentation of a mapping entry");
      }
    }
    if (contentIndent === -1 && first !== 0 && !isEol(first) && column < parentIndent) {
      state.lineIndent = column;
      state.position = linePosition + column;
      break;
    }
    if (!detectedIndent && first !== 0 && !isEol(first) && contentIndent === -1) contentIndent = column;
    const requiredIndent = contentIndent === -1 ? parentIndent + 1 : contentIndent;
    if (first !== 0 && !isEol(first) && column < requiredIndent) {
      state.lineIndent = column;
      state.position = linePosition + column;
      break;
    }
    skipUntilLineEnd(state);
    valueEnd = state.position;
    if (isEol(state.input.charCodeAt(state.position))) {
      consumeLineBreak(state);
      valueEnd = state.position;
    }
  }
  checkPrintable(state, valueStart, valueEnd);
  addScalarEvent(state, valueStart, valueEnd, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, style, chomping, contentIndent);
  return true;
}
function canStartPlainScalar(state, nodeContext) {
  const ch = state.input.charCodeAt(state.position);
  const inFlow = nodeContext === CONTEXT_FLOW_IN;
  if (ch === 0 || isWsOrEol(ch) || ch === 35 || ch === 38 || ch === 42 || ch === 33 || ch === 124 || ch === 62 || ch === 39 || ch === 34 || ch === 37 || ch === 64 || ch === 96 || isFlowIndicator(ch)) return false;
  if (ch === 63 || ch === 45) {
    const following = state.input.charCodeAt(state.position + 1);
    if (isWsOrEolOrEnd(following) || inFlow && isFlowIndicator(following)) return false;
  }
  return true;
}
function readPlainScalar(state, nodeIndent, nodeContext, props) {
  if (!canStartPlainScalar(state, nodeContext)) return false;
  const start = state.position;
  let end = state.position;
  let ch = state.input.charCodeAt(state.position);
  const inFlow = nodeContext === CONTEXT_FLOW_IN;
  let multiline = false;
  while (ch !== 0) {
    if (testDocumentBoundary(state)) break;
    if (ch === 58) {
      const following = state.input.charCodeAt(state.position + 1);
      if (isWsOrEolOrEnd(following) || inFlow && isFlowIndicator(following)) break;
    } else if (ch === 35) {
      if (isWsOrEol(state.input.charCodeAt(state.position - 1))) break;
    } else if (inFlow && isFlowIndicator(ch)) break;
    else if (isEol(ch)) {
      const savedPosition = state.position;
      const savedLine = state.line;
      const savedLineStart = state.lineStart;
      const savedLineIndent = state.lineIndent;
      skipSeparationSpace(state, false);
      if (state.lineIndent >= nodeIndent) {
        multiline = true;
        ch = state.input.charCodeAt(state.position);
        continue;
      }
      state.position = savedPosition;
      state.line = savedLine;
      state.lineStart = savedLineStart;
      state.lineIndent = savedLineIndent;
      break;
    }
    if (!isWhiteSpace(ch)) end = state.position + 1;
    ch = state.input.charCodeAt(++state.position);
  }
  if (end === start) return false;
  checkPrintable(state, start, end);
  addScalarEvent(state, start, end, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.PLAIN, CHOMPING_MODE.CLIP, -1, !multiline);
  return true;
}
function skipFlowSeparationSpace(state, nodeIndent) {
  const startLine = state.line;
  skipSeparationSpace(state, true);
  if (state.line > startLine && state.lineIndent < nodeIndent || state.firstTabInLine !== -1 && state.lineIndent < nodeIndent) throwError(state, "deficient indentation");
}
function readFlowCollection(state, nodeIndent, props) {
  const ch = state.input.charCodeAt(state.position);
  const isMapping = ch === 123;
  const start = state.position;
  let readNext = true;
  if (ch !== 91 && ch !== 123) return false;
  const terminator = isMapping ? 125 : 93;
  if (isMapping) addMappingEvent(state, start, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.FLOW);
  else addSequenceEvent(state, start, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.FLOW);
  state.position++;
  while (state.input.charCodeAt(state.position) !== 0) {
    skipFlowSeparationSpace(state, nodeIndent);
    let ch2 = state.input.charCodeAt(state.position);
    if (ch2 === terminator) {
      state.position++;
      addPopEvent(state);
      return true;
    } else if (!readNext) throwError(state, "missed comma between flow collection entries");
    else if (ch2 === 44) throwError(state, "expected the node content, but found ','");
    let isPair = false;
    let isExplicitPair = false;
    if (ch2 === 63 && isWsOrEol(state.input.charCodeAt(state.position + 1))) {
      isPair = isExplicitPair = true;
      state.position += 1;
      skipFlowSeparationSpace(state, nodeIndent);
    }
    const entryLine = state.line;
    const entryStart = snapshotState(state);
    const keyWasRead = parseNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true);
    skipFlowSeparationSpace(state, nodeIndent);
    ch2 = state.input.charCodeAt(state.position);
    if ((isMapping || isExplicitPair || state.line === entryLine) && ch2 === 58) {
      isPair = true;
      state.position++;
      skipFlowSeparationSpace(state, nodeIndent);
      if (!isMapping) {
        insertFlowPairMappingEvent(state, entryStart);
        if (!keyWasRead) addEmptyScalarEvent(state);
      } else if (!keyWasRead) addEmptyScalarEvent(state);
      if (!parseNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true)) addEmptyScalarEvent(state);
      skipFlowSeparationSpace(state, nodeIndent);
      if (!isMapping) addPopEvent(state);
    } else if (isMapping && isPair) {
      if (!keyWasRead) addEmptyScalarEvent(state);
      addEmptyScalarEvent(state);
    } else if (isMapping) addEmptyScalarEvent(state);
    else if (isPair) {
      insertFlowPairMappingEvent(state, entryStart);
      if (!keyWasRead) addEmptyScalarEvent(state);
      addEmptyScalarEvent(state);
      addPopEvent(state);
    }
    ch2 = state.input.charCodeAt(state.position);
    if (ch2 === 44) {
      readNext = true;
      state.position++;
    } else readNext = false;
  }
  throwError(state, "unexpected end of the stream within a flow collection");
}
function readBlockSequence(state, nodeIndent, props) {
  if (state.firstTabInLine !== -1 || state.input.charCodeAt(state.position) !== 45 || !isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) return false;
  addSequenceEvent(state, state.position, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.BLOCK);
  while (state.input.charCodeAt(state.position) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) {
    if (state.firstTabInLine !== -1) {
      state.position = state.firstTabInLine;
      throwError(state, "tab characters must not be used in indentation");
    }
    const entryLine = state.line;
    state.position++;
    const hadBreak = skipSeparationSpace(state, true) > 0;
    if (state.firstTabInLine !== -1 && state.input.charCodeAt(state.position) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) throwError(state, "bad indentation of a sequence entry");
    if (hadBreak && state.lineIndent <= nodeIndent) addEmptyScalarEvent(state);
    else parseNode(state, nodeIndent, CONTEXT_BLOCK_IN, false, true);
    skipSeparationSpace(state, true);
    if (state.lineIndent < nodeIndent || state.position >= state.length) break;
    if (state.lineIndent > nodeIndent) throwError(state, "bad indentation of a sequence entry");
    if (state.line === entryLine && state.input.charCodeAt(state.position) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) throwError(state, "bad indentation of a sequence entry");
  }
  addPopEvent(state);
  return true;
}
function readBlockMapping(state, nodeIndent, flowIndent, props) {
  let atExplicitKey = false;
  let detected = false;
  let mappingOpened = false;
  let pendingExplicitKey = false;
  if (state.firstTabInLine !== -1) return false;
  let ch = state.input.charCodeAt(state.position);
  while (ch !== 0) {
    if (!atExplicitKey && state.firstTabInLine !== -1) {
      state.position = state.firstTabInLine;
      throwError(state, "tab characters must not be used in indentation");
    }
    const following = state.input.charCodeAt(state.position + 1);
    const entryLine = state.line;
    if ((ch === 63 || ch === 58) && isWsOrEolOrEnd(following)) {
      if (!mappingOpened) {
        addMappingEvent(state, state.position, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.BLOCK);
        mappingOpened = true;
      }
      if (ch === 63) {
        if (atExplicitKey) addEmptyScalarEvent(state);
        detected = true;
        atExplicitKey = true;
      } else if (atExplicitKey) atExplicitKey = false;
      else {
        addEmptyScalarEvent(state);
        detected = true;
        atExplicitKey = false;
      }
      state.position += 1;
      pendingExplicitKey = true;
    } else {
      if (atExplicitKey) {
        addEmptyScalarEvent(state);
        atExplicitKey = false;
      }
      const beforeKey = snapshotState(state);
      if (!parseNode(state, flowIndent, CONTEXT_FLOW_OUT, false, true)) break;
      if (state.line === entryLine) {
        ch = state.input.charCodeAt(state.position);
        while (isWhiteSpace(ch)) ch = state.input.charCodeAt(++state.position);
        if (ch === 58) {
          ch = state.input.charCodeAt(++state.position);
          if (!isWsOrEolOrEnd(ch)) throwError(state, "a whitespace character is expected after the key-value separator within a block mapping");
          if (!mappingOpened) {
            state.events.splice(beforeKey.eventsLength, 0, {
              type: EVENT_ID.MAPPING,
              start: beforeKey.position,
              anchorStart: props.anchorStart,
              anchorEnd: props.anchorEnd,
              tagStart: props.tagStart,
              tagEnd: props.tagEnd,
              style: COLLECTION_STYLE.BLOCK
            });
            mappingOpened = true;
          }
          detected = true;
          atExplicitKey = false;
          pendingExplicitKey = false;
        } else if (detected) throwError(state, "expected ':' after a mapping key");
        else {
          if (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1) {
            restoreState(state, beforeKey);
            return false;
          }
          return true;
        }
      } else if (detected) throwError(state, "can not read a block mapping entry; a multiline key may not be an implicit key");
      else {
        if (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1) {
          restoreState(state, beforeKey);
          return false;
        }
        return true;
      }
    }
    if (parseNode(state, nodeIndent, CONTEXT_BLOCK_OUT, true, pendingExplicitKey)) pendingExplicitKey = false;
    if (!atExplicitKey) {
      if (pendingExplicitKey) {
        addEmptyScalarEvent(state);
        pendingExplicitKey = false;
      }
    }
    skipSeparationSpace(state, true);
    ch = state.input.charCodeAt(state.position);
    if ((state.line === entryLine || state.lineIndent > nodeIndent) && ch !== 0) throwError(state, "bad indentation of a mapping entry");
    else if (state.lineIndent < nodeIndent) break;
  }
  if (!detected) return false;
  if (atExplicitKey) addEmptyScalarEvent(state);
  if (mappingOpened) addPopEvent(state);
  return true;
}
function parseNode(state, parentIndent, nodeContext, allowToSeek, allowCompact, allowPropertyMapping = true) {
  if (state.depth >= state.maxDepth) throwError(state, `nesting exceeded maxDepth (${state.maxDepth})`);
  state.depth++;
  let indentStatus = 1;
  let atNewLine = false;
  let hasContent = false;
  let propertyStart = null;
  const props = emptyProperties();
  let allowBlockScalars = nodeContext === CONTEXT_BLOCK_OUT || nodeContext === CONTEXT_BLOCK_IN;
  let allowBlockCollections = allowBlockScalars;
  const allowBlockStyles = allowBlockScalars;
  if (allowToSeek && skipSeparationSpace(state, true)) {
    atNewLine = true;
    if (state.lineIndent > parentIndent) indentStatus = 1;
    else if (state.lineIndent === parentIndent) indentStatus = 0;
    else indentStatus = -1;
  }
  if (indentStatus === 1) while (true) {
    const ch = state.input.charCodeAt(state.position);
    if (ch !== 33 && ch !== 38) break;
    if (atNewLine && indentStatus !== 1) break;
    if (atNewLine && allowBlockStyles && (props.tagStart !== NO_RANGE$1 || props.anchorStart !== NO_RANGE$1)) {
      const fallbackState = snapshotState(state);
      const flowIndent = parentIndent + 1;
      if (readBlockMapping(state, state.position - state.lineStart, flowIndent, props) && state.events[fallbackState.eventsLength]?.type === EVENT_ID.MAPPING) {
        state.depth--;
        return true;
      }
      restoreState(state, fallbackState);
    }
    if (atNewLine && (ch === 33 && props.tagStart !== NO_RANGE$1 || ch === 38 && props.anchorStart !== NO_RANGE$1)) break;
    const propertyState = snapshotState(state);
    if (!readTagProperty(state, props, nodeContext === CONTEXT_FLOW_IN) && !readAnchorProperty(state, props)) break;
    if (propertyStart === null) propertyStart = propertyState;
    if (skipSeparationSpace(state, true)) {
      atNewLine = true;
      allowBlockCollections = allowBlockStyles;
      if (state.lineIndent > parentIndent) indentStatus = 1;
      else if (state.lineIndent === parentIndent) indentStatus = 0;
      else indentStatus = -1;
    } else allowBlockCollections = false;
  }
  if (allowBlockCollections) allowBlockCollections = atNewLine || allowCompact;
  if (indentStatus === 1 || nodeContext === CONTEXT_BLOCK_OUT) {
    const flowIndent = nodeContext === CONTEXT_FLOW_IN || nodeContext === CONTEXT_FLOW_OUT ? parentIndent : parentIndent + 1;
    const blockIndent = state.position - state.lineStart;
    if (indentStatus === 1) {
      if (allowBlockCollections && (readBlockSequence(state, blockIndent, props) || readBlockMapping(state, blockIndent, flowIndent, props)) || readFlowCollection(state, flowIndent, props)) hasContent = true;
      else {
        const ch = state.input.charCodeAt(state.position);
        if (propertyStart !== null && allowPropertyMapping && allowBlockStyles && !allowBlockCollections && ch !== 124 && ch !== 62) {
          const fallbackState = snapshotState(state);
          const propertyIndent = propertyStart.position - propertyStart.lineStart;
          restoreState(state, propertyStart);
          if (readBlockMapping(state, propertyIndent, flowIndent, emptyProperties()) && state.events[fallbackState.eventsLength]?.type === EVENT_ID.MAPPING) hasContent = true;
          else restoreState(state, fallbackState);
        }
        if (!hasContent && (allowBlockScalars && readBlockScalar(state, flowIndent, props) || readSingleQuotedScalar(state, flowIndent, props) || readDoubleQuotedScalar(state, flowIndent, props) || readAlias(state, props) || readPlainScalar(state, flowIndent, nodeContext, props))) hasContent = true;
      }
    } else if (indentStatus === 0) hasContent = allowBlockCollections && readBlockSequence(state, blockIndent, props);
  }
  allowBlockScalars = allowBlockScalars && !hasContent;
  if (!hasContent && (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1 || allowBlockScalars)) {
    addScalarEvent(state, NO_RANGE$1, NO_RANGE$1, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.PLAIN);
    hasContent = true;
  }
  state.depth--;
  return hasContent || props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1;
}
function readDirective(state) {
  if (state.lineIndent > 0 || state.input.charCodeAt(state.position) !== 37) return false;
  state.position++;
  const nameStart = state.position;
  while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position))) state.position++;
  const name = state.input.slice(nameStart, state.position);
  const args = [];
  if (name.length === 0) throwError(state, "directive name must not be less than one character in length");
  while (state.input.charCodeAt(state.position) !== 0 && !isEol(state.input.charCodeAt(state.position))) {
    while (isWhiteSpace(state.input.charCodeAt(state.position))) state.position++;
    if (state.input.charCodeAt(state.position) === 35 || isEol(state.input.charCodeAt(state.position)) || state.input.charCodeAt(state.position) === 0) break;
    const start = state.position;
    while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position))) state.position++;
    args.push(state.input.slice(start, state.position));
  }
  if (isEol(state.input.charCodeAt(state.position))) consumeLineBreak(state);
  if (name === "YAML") {
    if (state.directives.some((directive) => directive.kind === "yaml")) throwError(state, "duplication of %YAML directive");
    if (args.length !== 1) throwError(state, "YAML directive accepts exactly one argument");
    const match = /^([0-9]+)\.([0-9]+)$/.exec(args[0]);
    if (match === null) throwError(state, "ill-formed argument of the YAML directive");
    if (parseInt(match[1], 10) !== 1) throwError(state, "unacceptable YAML version of the document");
    state.directives.push({
      kind: "yaml",
      version: args[0]
    });
  } else if (name === "TAG") {
    if (args.length !== 2) throwError(state, "TAG directive accepts exactly two arguments");
    const [handle, prefix] = args;
    if (!PATTERN_TAG_HANDLE.test(handle)) throwError(state, "ill-formed tag handle (first argument) of the TAG directive");
    if (HAS_OWN.call(state.tagHandlers, handle)) throwError(state, `there is a previously declared suffix for "${handle}" tag handle`);
    if (!PATTERN_TAG_PREFIX.test(prefix)) throwError(state, "ill-formed tag prefix (second argument) of the TAG directive");
    state.tagHandlers[handle] = prefix;
    state.directives.push({
      kind: "tag",
      handle,
      prefix
    });
  }
  return true;
}
function readDocument(state) {
  state.directives = [];
  state.tagHandlers = /* @__PURE__ */ Object.create(null);
  let hasDirectives = false;
  skipSeparationSpace(state, true);
  while (readDirective(state)) {
    hasDirectives = true;
    skipSeparationSpace(state, true);
  }
  let explicitStart = false;
  let explicitEnd = false;
  let allowCompact = true;
  if (state.lineIndent === 0 && state.input.charCodeAt(state.position) === 45 && state.input.charCodeAt(state.position + 1) === 45 && state.input.charCodeAt(state.position + 2) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 3))) {
    explicitStart = true;
    const markerLine = state.line;
    state.position += 3;
    skipSeparationSpace(state, true);
    allowCompact = state.line > markerLine;
  } else if (hasDirectives) throwError(state, "directives end mark is expected");
  const documentEventIndex = state.events.length;
  if (!explicitStart && state.position === state.lineStart && state.input.charCodeAt(state.position) === 46 && testDocumentSeparator(state)) {
    const markerLine = state.line;
    state.position += 3;
    skipSeparationSpace(state, true);
    if (state.line === markerLine && state.position < state.length) throwError(state, "end of the stream or a document separator is expected");
    return;
  }
  addDocumentEvent(state, explicitStart, false);
  if (!parseNode(state, state.lineIndent - 1, CONTEXT_BLOCK_OUT, false, allowCompact, allowCompact)) addEmptyScalarEvent(state);
  skipSeparationSpace(state, true);
  if (state.position === state.lineStart && testDocumentSeparator(state)) {
    explicitEnd = state.input.charCodeAt(state.position) === 46;
    if (explicitEnd) {
      const markerLine = state.line;
      state.position += 3;
      skipSeparationSpace(state, true);
      if (state.line === markerLine && state.position < state.length) throwError(state, "end of the stream or a document separator is expected");
    }
  }
  const documentEvent = state.events[documentEventIndex];
  if (documentEvent?.type === EVENT_ID.DOCUMENT) documentEvent.explicitEnd = explicitEnd;
  addPopEvent(state);
  if (!explicitEnd && state.position < state.length && !testDocumentBoundary(state)) throwError(state, "end of the stream or a document separator is expected");
}
function parseEvents(input, options) {
  const length = input.length;
  const state = {
    ...DEFAULT_PARSER_OPTIONS,
    ...options,
    input: `${input}\0`,
    length,
    position: 0,
    line: 0,
    lineStart: 0,
    lineIndent: 0,
    firstTabInLine: -1,
    depth: 0,
    directives: [],
    tagHandlers: /* @__PURE__ */ Object.create(null),
    events: []
  };
  const nullpos = input.indexOf("\0");
  if (nullpos !== -1) YAMLException.throwAt(input, nullpos, "null byte is not allowed in input", state.filename);
  while (state.position < state.length) {
    skipByteOrderMark(state);
    skipSeparationSpace(state, true);
    if (state.position >= state.length) break;
    const documentStart = state.position;
    readDocument(state);
    if (state.position === documentStart)
      throwError(state, "can not read a document");
  }
  return state.events;
}
var DEFAULT_LOAD_OPTIONS = {
  ...DEFAULT_PARSER_OPTIONS,
  ...DEFAULT_CONSTRUCTOR_OPTIONS
};
function loadDocuments(input, options = {}) {
  const opts = {
    ...DEFAULT_LOAD_OPTIONS,
    ...options
  };
  const source = String(input);
  const PARSER_OPT_KEYS = Object.keys(DEFAULT_PARSER_OPTIONS);
  const CONSTRUCTOR_OPT_KEYS = Object.keys(DEFAULT_CONSTRUCTOR_OPTIONS);
  return constructFromEvents(parseEvents(source, pick(opts, PARSER_OPT_KEYS)), {
    ...pick(opts, CONSTRUCTOR_OPT_KEYS),
    source
  });
}
function load(input, options) {
  const documents = loadDocuments(input, options);
  if (documents.length === 0) throw new YAMLException("expected a document, but the input is empty");
  if (documents.length === 1) return documents[0];
  throw new YAMLException("expected a single document in the stream, but found more");
}
var INVALID = Symbol("INVALID");
var VISIT_BREAK = Symbol("visit:break");
var VISIT_SKIP = Symbol("visit:skip");
function hasBit(mask, bit) {
  return (mask & 1 << bit) !== 0;
}
var DEFAULT_SCALAR_STYLE_RULES = {
  applyQuoteFlowKeysOption,
  doubleQuoteForInvisibles,
  doubleQuoteWhitespaceOnly,
  applyForceQuotesOption,
  tryLongOrMultilineAsBlock,
  forbidRootBlockScalarWithIndentIndicator,
  quoteInvalidPlain,
  fallbackToDoubleQuoted
};
function _preferredQuotedStyle(layout) {
  if (layout.presenterOptions.quoteStyle === "single" && hasBit(layout.allowedStylesMask, SCALAR_STYLE.SINGLE_QUOTED)) return SCALAR_STYLE.SINGLE_QUOTED;
  return SCALAR_STYLE.DOUBLE_QUOTED;
}
function applyQuoteFlowKeysOption(layout) {
  if (!layout.presenterOptions.quoteFlowKeys) return;
  if (!layout.isKey || !layout.flowOnly || layout.style !== SCALAR_STYLE.PLAIN) return;
  layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
}
function doubleQuoteForInvisibles(layout) {
  if (layout.style === SCALAR_STYLE.PLAIN && /[\t\x7F-\xA0\u2028\u2029\uFEFF\uFFFE\uFFFF]/.test(layout.node.value)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
}
function doubleQuoteWhitespaceOnly(layout) {
  if (layout.style === SCALAR_STYLE.PLAIN && /^\s+$/.test(layout.node.value)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
}
function applyForceQuotesOption(layout) {
  if (!layout.presenterOptions.forceQuotes) return;
  if (layout.isKey || layout.style !== SCALAR_STYLE.PLAIN) return;
  if (layout.node.tag !== layout.presenterOptions.schema.defaultScalarTag.tagName) return;
  layout.style = layout.node.value.includes("\n") ? SCALAR_STYLE.DOUBLE_QUOTED : _preferredQuotedStyle(layout);
}
function tryLongOrMultilineAsBlock(layout) {
  if (layout.style !== SCALAR_STYLE.PLAIN || layout.isKey) return;
  const value = layout.node.value;
  const multiline = value.indexOf("\n") !== -1;
  if (!hasBit(layout.allowedStylesMask, SCALAR_STYLE.LITERAL_BLOCK)) {
    if (multiline) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
    return;
  }
  const w = layout.presenterOptions.lineWidth;
  if (w === -1) {
    if (multiline) layout.style = SCALAR_STYLE.LITERAL_BLOCK;
    return;
  }
  const availableWidth = Math.max(Math.min(w, 40), w - layout.shiftOfContent);
  let position = 0;
  let shouldFold = false;
  while (position <= value.length) {
    let lineEnd = value.length;
    const nextLineBreak = value.indexOf("\n", position);
    if (nextLineBreak !== -1) lineEnd = nextLineBreak;
    const line = value.slice(position, lineEnd);
    if (line.length > availableWidth && line[0] !== " " && / [^ \t]/.test(line)) shouldFold = true;
    if (nextLineBreak === -1) break;
    position = nextLineBreak + 1;
  }
  if (shouldFold) layout.style = SCALAR_STYLE.FOLDED_BLOCK;
  else if (multiline) layout.style = SCALAR_STYLE.LITERAL_BLOCK;
}
function forbidRootBlockScalarWithIndentIndicator(layout) {
  if (layout.parent !== null) return;
  if (layout.style !== SCALAR_STYLE.LITERAL_BLOCK && layout.style !== SCALAR_STYLE.FOLDED_BLOCK) return;
  if (/^\n* /.test(layout.node.value)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
}
function quoteInvalidPlain(layout) {
  if (layout.style === SCALAR_STYLE.PLAIN && !hasBit(layout.allowedStylesMask, SCALAR_STYLE.PLAIN)) layout.style = _preferredQuotedStyle(layout);
}
function fallbackToDoubleQuoted(layout) {
  if (!hasBit(layout.allowedStylesMask, layout.style)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
}
var SRC_C_PRINTABLE = "[\\x09\\x0A\\x0D\\x20-\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFFFD\\u{10000}-\\u{10FFFF}]";
var SRC_B_CHAR = "[\\n\\r]";
var SRC_C_BYTE_ORDER_MARK = "\\uFEFF";
var SRC_S_WHITE = "[ \\t]";
var SRC_NB_CHAR = `(?:(?!(?:${SRC_B_CHAR}|${SRC_C_BYTE_ORDER_MARK}))${SRC_C_PRINTABLE})`;
var SRC_NS_CHAR = `(?:(?!${SRC_S_WHITE})${SRC_NB_CHAR})`;
var SRC_NB_JSON = "[\\x09\\x20-\\uD7FF\\uE000-\\uFFFF\\u{10000}-\\u{10FFFF}]";
var SRC_C_INDICATOR = "[-?:,\\[\\]{}#&*!|>'\"%@`]";
var SRC_C_FLOW_INDICATOR = "[,\\[\\]{}]";
var SRC_NS_PLAIN_SAFE_FLOW_OUT = SRC_NS_CHAR;
var SRC_NS_PLAIN_SAFE_FLOW_IN = `(?:(?!${SRC_C_FLOW_INDICATOR})${SRC_NS_CHAR})`;
var SRC_NS_PLAIN_FIRST_FLOW_OUT = `(?:(?:(?!${SRC_C_INDICATOR})${SRC_NS_CHAR})|[?:-](?=${SRC_NS_PLAIN_SAFE_FLOW_OUT}))`;
var SRC_NS_PLAIN_FIRST_FLOW_IN = `(?:(?:(?!${SRC_C_INDICATOR})${SRC_NS_CHAR})|[?:-](?=${SRC_NS_PLAIN_SAFE_FLOW_IN}))`;
var SRC_NS_PLAIN_CHAR_FLOW_OUT = `(?:(?:(?![:#])${SRC_NS_PLAIN_SAFE_FLOW_OUT})|:(?=${SRC_NS_PLAIN_SAFE_FLOW_OUT}))#*`;
var SRC_NS_PLAIN_CHAR_FLOW_IN = `(?:(?:(?![:#])${SRC_NS_PLAIN_SAFE_FLOW_IN})|:(?=${SRC_NS_PLAIN_SAFE_FLOW_IN}))#*`;
var SRC_NB_NS_PLAIN_IN_LINE_FLOW_OUT = `(?:${SRC_S_WHITE}*${SRC_NS_PLAIN_CHAR_FLOW_OUT})*`;
var SRC_NB_NS_PLAIN_IN_LINE_FLOW_IN = `(?:${SRC_S_WHITE}*${SRC_NS_PLAIN_CHAR_FLOW_IN})*`;
var SRC_NS_PLAIN_ONE_LINE_FLOW_OUT = `${SRC_NS_PLAIN_FIRST_FLOW_OUT}#*${SRC_NB_NS_PLAIN_IN_LINE_FLOW_OUT}`;
var SRC_NS_PLAIN_ONE_LINE_FLOW_IN = `${SRC_NS_PLAIN_FIRST_FLOW_IN}#*${SRC_NB_NS_PLAIN_IN_LINE_FLOW_IN}`;
var SRC_NS_PLAIN_ONE_LINE_BLOCK_KEY = SRC_NS_PLAIN_ONE_LINE_FLOW_OUT;
var SRC_NS_PLAIN_ONE_LINE_FLOW_KEY = SRC_NS_PLAIN_ONE_LINE_FLOW_IN;
var SRC_S_NS_PLAIN_NEXT_LINE_FLOW_OUT = `\\n+${SRC_NS_PLAIN_CHAR_FLOW_OUT}${SRC_NB_NS_PLAIN_IN_LINE_FLOW_OUT}`;
var SRC_S_NS_PLAIN_NEXT_LINE_FLOW_IN = `\\n+${SRC_NS_PLAIN_CHAR_FLOW_IN}${SRC_NB_NS_PLAIN_IN_LINE_FLOW_IN}`;
var SRC_NS_PLAIN_MULTI_LINE_FLOW_OUT = `${SRC_NS_PLAIN_ONE_LINE_FLOW_OUT}(?:${SRC_S_NS_PLAIN_NEXT_LINE_FLOW_OUT})*`;
var SRC_NS_PLAIN_MULTI_LINE_FLOW_IN = `${SRC_NS_PLAIN_ONE_LINE_FLOW_IN}(?:${SRC_S_NS_PLAIN_NEXT_LINE_FLOW_IN})*`;
var NS_PLAIN_FLOW_OUT = new RegExp(`^(?:${SRC_NS_PLAIN_MULTI_LINE_FLOW_OUT})$`, "u");
var NS_PLAIN_FLOW_IN = new RegExp(`^(?:${SRC_NS_PLAIN_MULTI_LINE_FLOW_IN})$`, "u");
var NS_PLAIN_BLOCK_KEY = new RegExp(`^(?:${SRC_NS_PLAIN_ONE_LINE_BLOCK_KEY})$`, "u");
var NS_PLAIN_FLOW_KEY = new RegExp(`^(?:${SRC_NS_PLAIN_ONE_LINE_FLOW_KEY})$`, "u");
var NB_SINGLE_ONE_LINE = new RegExp(`^(?:${SRC_NB_JSON})*$`, "u");
var NB_SINGLE_MULTI_LINE = new RegExp(`^(?:${SRC_NB_JSON}|\\n)*$`, "u");
var BLOCK_SCALAR_CONTENT = new RegExp(`^(?:${SRC_NB_CHAR}|\\n)*$`, "u");
var DEFAULT_PRESENTER_OPTIONS = {
  indent: 2,
  seqNoIndent: false,
  seqInlineFirst: true,
  lineWidth: 80,
  flowBracketPadding: false,
  flowSkipCommaSpace: false,
  flowSkipColonSpace: false,
  quoteFlowKeys: false,
  quoteStyle: "single",
  forceQuotes: false,
  scalarStyleRules: Object.keys(DEFAULT_SCALAR_STYLE_RULES).map((name) => Reflect.get(DEFAULT_SCALAR_STYLE_RULES, name)),
  tagBeforeAnchor: false
};
var DEFAULT_DUMP_OPTIONS = {
  ...DEFAULT_PRESENTER_OPTIONS,
  schema: DUMP_SCHEMA,
  skipInvalid: false,
  noRefs: false,
  flowLevel: -1,
  sortKeys: false,
  transform: () => {
  }
};
var EVENT_DOCUMENT = EVENT_ID.DOCUMENT;
var EVENT_SEQUENCE = EVENT_ID.SEQUENCE;
var EVENT_MAPPING = EVENT_ID.MAPPING;
var EVENT_SCALAR = EVENT_ID.SCALAR;
var EVENT_ALIAS = EVENT_ID.ALIAS;
var EVENT_POP = EVENT_ID.POP;
var SCALAR_STYLE_PLAIN = SCALAR_STYLE.PLAIN;
var SCALAR_STYLE_SINGLE_QUOTED = SCALAR_STYLE.SINGLE_QUOTED;
var SCALAR_STYLE_DOUBLE_QUOTED = SCALAR_STYLE.DOUBLE_QUOTED;
var SCALAR_STYLE_LITERAL_BLOCK = SCALAR_STYLE.LITERAL_BLOCK;
var SCALAR_STYLE_FOLDED_BLOCK = SCALAR_STYLE.FOLDED_BLOCK;
var COLLECTION_STYLE_BLOCK = COLLECTION_STYLE.BLOCK;
var COLLECTION_STYLE_FLOW = COLLECTION_STYLE.FLOW;
var CHOMPING_CLIP = CHOMPING_MODE.CLIP;
var CHOMPING_STRIP = CHOMPING_MODE.STRIP;
var CHOMPING_KEEP = CHOMPING_MODE.KEEP;

// src/core/settings.ts
var DEFAULT_SYSTEM_TEMPLATE = `\u4F60\u662F\u81EA\u52A8\u5316\u6D4B\u8BD5\u4E0E\u4EE3\u73A9\u52A9\u624B\uFF0C\u73B0\u5728\u53EA\u626E\u6F14\u73A9\u5BB6\u300C{{user}}\u300D\uFF0C\u4E0D\u8981\u4EE3\u66FF\u300C{{char}}\u300D\u6216\u4EFB\u4F55 NPC \u884C\u52A8\u3001\u8BF4\u8BDD\u6216\u51B3\u5B9A\u7ED3\u679C\u3002
\u8BF7\u4E25\u683C\u9075\u5FAA\u672C\u6B21\u4EFB\u52A1\u76EE\u6807\uFF0C\u7ED3\u5408\u5F53\u524D\u5267\u60C5\u4E0E\u53EF\u89C1\u8D44\u6599\uFF0C\u8F93\u51FA\u81EA\u7136\u3001\u5177\u4F53\u7684\u4E0B\u4E00\u6B65\u73A9\u5BB6\u884C\u52A8\uFF0C\u63A8\u52A8\u5267\u60C5\u5411\u524D\u53D1\u5C55\u3002
\u8F93\u51FA\u8981\u6C42\uFF1A\u53EA\u8F93\u51FA\u5C06\u8981\u76F4\u63A5\u53D1\u9001\u7ED9\u89D2\u8272\u7684\u4E00\u6BB5\u73A9\u5BB6\u884C\u52A8\u6B63\u6587\uFF1B\u4E0D\u8981\u5199\u89E3\u91CA\u3001\u4E0D\u8981\u52A0\u201C\u73A9\u5BB6\uFF1A\u201D\u6216\u89D2\u8272\u540D\u524D\u7F00\u3001\u4E0D\u8981\u8F93\u51FA\u601D\u8003\u8FC7\u7A0B\u3002
{{#if rules}}
\u3010\u73A9\u5BB6\u626E\u6F14\u6307\u5357\u4E0E\u8F93\u51FA\u7EA6\u675F\u3011
{{rules}}
{{/if}}
{{#if ai_stop_rule}}
{{ai_stop_rule}}
{{/if}}

{{#if persona}}
\u3010\u73A9\u5BB6\u89D2\u8272\u8BBE\u5B9A\uFF08{{user}}\uFF09\u3011
{{persona}}
{{/if}}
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
{{/if}}
{{#if variables}}
\u3010\u5F53\u524D\u5173\u952E\u53D8\u91CF\u3011
{{variables}}
{{/if}}`;
var DEFAULT_TURN_TEMPLATE = `\u5F53\u524D\u8FDB\u5EA6\uFF1A\u7B2C {{round}}/{{total_rounds}} \u8F6E\u3002\u8BF7\u76F4\u63A5\u8F93\u51FA\u300C{{user}}\u300D\u63A5\u4E0B\u6765\u7684\u4E0B\u4E00\u6B65\u884C\u52A8\u6B63\u6587\u3002`;
var DEFAULT_PROMPT_SKELETON = {
  systemTemplate: DEFAULT_SYSTEM_TEMPLATE,
  turnTemplate: DEFAULT_TURN_TEMPLATE
};
var DEFAULT_CONTEXT_FILTER = {
  historyWindow: 20,
  roleFilter: "all",
  maxCharsPerMessage: 0,
  regexEnabled: false,
  regexApplyScope: "assistant_only",
  regexPattern: "",
  regexFlags: "gs",
  regexMode: "group1",
  regexNoMatch: "fallback_original"
};
var DEFAULT_AUTO_OPTION = {
  blockPattern: "<options>([\\s\\S]*?)</options>",
  itemPattern: "^\\s*\\d+[\\.\u3001\\)]\\s*(.+)$",
  selectMode: "random",
  fixedIndex: 1,
  fallbackToAi: false
};
var DEFAULT_STOP_RULES = {
  enableAiStop: true,
  stopRegex: "",
  variableStopExpr: "",
  stallLimitRounds: 0
};
var DEFAULT_AI_CONTEXT = {
  globalRules: "",
  includePersona: true,
  includeCharCard: true,
  contextFilter: { ...DEFAULT_CONTEXT_FILTER },
  selectedEntries: {},
  includeLoreMeta: true,
  loreBudgetChars: 12e3,
  variablePaths: ""
};
var DEFAULT_PLANNER_SAMPLING = {
  maxTokens: 2048,
  temperature: 0.7,
  topP: null,
  frequencyPenalty: null,
  presencePenalty: null
};
var DEFAULT_GLOBAL_SETTINGS = {
  enabled: true,
  showFloatingBall: true,
  plannerApiMode: "tavern",
  connectionProfileId: "",
  customApi: {
    apiUrl: "",
    apiKey: "",
    model: ""
  },
  plannerPresetMode: "minimal",
  plannerPresetName: "profile_default",
  plannerSampling: { ...DEFAULT_PLANNER_SAMPLING },
  roundDelaySec: 0,
  waitForMvu: true,
  mvuWaitTimeoutSec: 45,
  maxRetries: 2,
  retryDelaySec: 3,
  promptSkeleton: { ...DEFAULT_PROMPT_SKELETON },
  savedProfiles: []
};
var DEFAULT_CHAT_STATE = {
  activeProfileId: "",
  actionMode: "ai",
  autoOption: { ...DEFAULT_AUTO_OPTION },
  task: "",
  rounds: 10,
  stopRules: { ...DEFAULT_STOP_RULES },
  aiContext: {
    ...DEFAULT_AI_CONTEXT,
    contextFilter: { ...DEFAULT_CONTEXT_FILTER },
    selectedEntries: {}
  }
};
var VALID_API_MODES = /* @__PURE__ */ new Set(["tavern", "profile", "custom"]);
var VALID_PRESET_MODES = /* @__PURE__ */ new Set(["minimal", "existing"]);
var VALID_ACTION_MODES = /* @__PURE__ */ new Set(["ai", "option"]);
var VALID_ROLES = /* @__PURE__ */ new Set(["all", "dialog", "assistant_only"]);
var VALID_REGEX_SCOPES = /* @__PURE__ */ new Set(["assistant_only", "all"]);
var VALID_REGEX_MODES = /* @__PURE__ */ new Set(["full_match", "group1"]);
var VALID_NO_MATCH = /* @__PURE__ */ new Set(["fallback_original", "skip_message"]);
var VALID_AUTO_OPT_MODES = /* @__PURE__ */ new Set(["random", "fixed", "cycle"]);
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
function clampOptionalFloat(value, min, max) {
  if (value === null || value === void 0 || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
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
    if (list.length > 0) out[bookName] = list;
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
    regexApplyScope: VALID_REGEX_SCOPES.has(String(src.regexApplyScope)) ? src.regexApplyScope : DEFAULT_CONTEXT_FILTER.regexApplyScope,
    regexPattern: typeof src.regexPattern === "string" ? src.regexPattern : "",
    regexFlags: cleanFlags || "gs",
    regexMode: VALID_REGEX_MODES.has(String(src.regexMode)) ? src.regexMode : DEFAULT_CONTEXT_FILTER.regexMode,
    regexNoMatch: VALID_NO_MATCH.has(String(src.regexNoMatch)) ? src.regexNoMatch : DEFAULT_CONTEXT_FILTER.regexNoMatch
  };
}
function normalizeAutoOption(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    blockPattern: typeof src.blockPattern === "string" && src.blockPattern.trim() ? src.blockPattern : DEFAULT_AUTO_OPTION.blockPattern,
    itemPattern: typeof src.itemPattern === "string" && src.itemPattern.trim() ? src.itemPattern : DEFAULT_AUTO_OPTION.itemPattern,
    selectMode: VALID_AUTO_OPT_MODES.has(String(src.selectMode)) ? src.selectMode : DEFAULT_AUTO_OPTION.selectMode,
    fixedIndex: clampInt(src.fixedIndex, 1, 50, DEFAULT_AUTO_OPTION.fixedIndex),
    // Legacy v0.8.0 autoOption.enabled always fell back to AI; preserve that when migrating
    fallbackToAi: typeof src.fallbackToAi === "boolean" ? src.fallbackToAi : src.enabled === true ? true : DEFAULT_AUTO_OPTION.fallbackToAi
  };
}
function normalizeStopRules(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    enableAiStop: typeof src.enableAiStop === "boolean" ? src.enableAiStop : DEFAULT_STOP_RULES.enableAiStop,
    stopRegex: typeof src.stopRegex === "string" ? src.stopRegex : "",
    variableStopExpr: typeof src.variableStopExpr === "string" ? src.variableStopExpr : "",
    stallLimitRounds: clampInt(src.stallLimitRounds, 0, 50, DEFAULT_STOP_RULES.stallLimitRounds)
  };
}
function normalizeAiContext(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    globalRules: typeof src.globalRules === "string" ? src.globalRules : "",
    includePersona: typeof src.includePersona === "boolean" ? src.includePersona : DEFAULT_AI_CONTEXT.includePersona,
    includeCharCard: typeof src.includeCharCard === "boolean" ? src.includeCharCard : DEFAULT_AI_CONTEXT.includeCharCard,
    contextFilter: normalizeContextFilter(src.contextFilter),
    selectedEntries: normalizeSelectedEntries(src.selectedEntries),
    includeLoreMeta: typeof src.includeLoreMeta === "boolean" ? src.includeLoreMeta : DEFAULT_AI_CONTEXT.includeLoreMeta,
    loreBudgetChars: clampInt(src.loreBudgetChars, 500, 1e5, DEFAULT_AI_CONTEXT.loreBudgetChars),
    variablePaths: typeof src.variablePaths === "string" ? src.variablePaths : ""
  };
}
function normalizePromptSkeleton(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    systemTemplate: typeof src.systemTemplate === "string" && src.systemTemplate.trim() ? src.systemTemplate : DEFAULT_SYSTEM_TEMPLATE,
    turnTemplate: typeof src.turnTemplate === "string" && src.turnTemplate.trim() ? src.turnTemplate : DEFAULT_TURN_TEMPLATE
  };
}
function normalizePlannerSampling(raw, legacyCustom) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    maxTokens: clampInt(src.maxTokens ?? legacyCustom?.maxTokens, 64, 32768, DEFAULT_PLANNER_SAMPLING.maxTokens),
    temperature: src.temperature !== void 0 ? clampOptionalFloat(src.temperature, 0, 2) : legacyCustom?.temperature !== void 0 ? clampOptionalFloat(legacyCustom.temperature, 0, 2) : DEFAULT_PLANNER_SAMPLING.temperature,
    topP: clampOptionalFloat(src.topP, 0, 1),
    frequencyPenalty: clampOptionalFloat(src.frequencyPenalty, -2, 2),
    presencePenalty: clampOptionalFloat(src.presencePenalty, -2, 2)
  };
}
function normalizeSavedProfiles(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const p = item;
    const id = typeof p.id === "string" && p.id.trim() ? p.id.trim() : "";
    const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : "";
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const actionMode = VALID_ACTION_MODES.has(String(p.actionMode)) ? p.actionMode : p.autoOption?.enabled === true ? "option" : "ai";
    const stopRules = p.stopRules ? normalizeStopRules(p.stopRules) : normalizeStopRules({
      enableAiStop: p.enableAiStop,
      stopRegex: p.stopRegex,
      variableStopExpr: p.variableStopExpr,
      stallLimitRounds: p.stallLimitRounds
    });
    const aiContext = p.aiContext ? normalizeAiContext(p.aiContext) : normalizeAiContext({
      globalRules: p.promptTemplates?.globalRules,
      includePersona: p.promptTemplates?.includePersona,
      includeCharCard: p.promptTemplates?.includeCharCard,
      contextFilter: p.contextFilter,
      selectedEntries: p.selectedEntries,
      loreBudgetChars: p.loreBudgetChars,
      variablePaths: p.variablePaths
    });
    out.push({
      id,
      name,
      actionMode,
      autoOption: normalizeAutoOption(p.autoOption),
      task: typeof p.task === "string" ? p.task : "",
      rounds: clampInt(p.rounds, 1, 500, DEFAULT_CHAT_STATE.rounds),
      stopRules,
      aiContext
    });
  }
  return out;
}
function normalizeGlobalSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const custom = src.customApi && typeof src.customApi === "object" ? src.customApi : {};
  const mode = typeof src.plannerApiMode === "string" && VALID_API_MODES.has(src.plannerApiMode) ? src.plannerApiMode : DEFAULT_GLOBAL_SETTINGS.plannerApiMode;
  return {
    enabled: typeof src.enabled === "boolean" ? src.enabled : DEFAULT_GLOBAL_SETTINGS.enabled,
    showFloatingBall: typeof src.showFloatingBall === "boolean" ? src.showFloatingBall : DEFAULT_GLOBAL_SETTINGS.showFloatingBall,
    plannerApiMode: mode,
    connectionProfileId: typeof src.connectionProfileId === "string" ? src.connectionProfileId.trim() : "",
    customApi: {
      apiUrl: typeof custom.apiUrl === "string" ? custom.apiUrl.trim() : "",
      apiKey: typeof custom.apiKey === "string" ? custom.apiKey : "",
      model: typeof custom.model === "string" ? custom.model.trim() : ""
    },
    plannerPresetMode: typeof src.plannerPresetMode === "string" && VALID_PRESET_MODES.has(src.plannerPresetMode) ? src.plannerPresetMode : DEFAULT_GLOBAL_SETTINGS.plannerPresetMode,
    plannerPresetName: typeof src.plannerPresetName === "string" && src.plannerPresetName.trim() ? src.plannerPresetName.trim() : DEFAULT_GLOBAL_SETTINGS.plannerPresetName,
    plannerSampling: normalizePlannerSampling(src.plannerSampling, custom),
    roundDelaySec: clampFloat(src.roundDelaySec, 0, 60, DEFAULT_GLOBAL_SETTINGS.roundDelaySec),
    waitForMvu: typeof src.waitForMvu === "boolean" ? src.waitForMvu : DEFAULT_GLOBAL_SETTINGS.waitForMvu,
    mvuWaitTimeoutSec: clampInt(src.mvuWaitTimeoutSec, 5, 180, DEFAULT_GLOBAL_SETTINGS.mvuWaitTimeoutSec),
    maxRetries: clampInt(src.maxRetries, 0, 10, DEFAULT_GLOBAL_SETTINGS.maxRetries),
    retryDelaySec: clampInt(src.retryDelaySec, 1, 60, DEFAULT_GLOBAL_SETTINGS.retryDelaySec),
    promptSkeleton: normalizePromptSkeleton(src.promptSkeleton ?? src.promptTemplates),
    savedProfiles: normalizeSavedProfiles(src.savedProfiles)
  };
}
function normalizeChatState(raw, legacyGlobalRaw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const leg = legacyGlobalRaw && typeof legacyGlobalRaw === "object" ? legacyGlobalRaw : {};
  const actionMode = VALID_ACTION_MODES.has(String(src.actionMode)) ? src.actionMode : leg.autoOption?.enabled === true ? "option" : "ai";
  const autoOption = src.autoOption ? normalizeAutoOption(src.autoOption) : normalizeAutoOption(leg.autoOption);
  const stopRules = src.stopRules ? normalizeStopRules(src.stopRules) : normalizeStopRules({
    enableAiStop: src.enableAiStop ?? leg.enableAiStop,
    stopRegex: src.stopRegex ?? leg.stopRegex,
    variableStopExpr: src.variableStopExpr ?? leg.variableStopExpr,
    stallLimitRounds: src.stallLimitRounds ?? leg.stallLimitRounds
  });
  const aiContext = src.aiContext ? normalizeAiContext(src.aiContext) : normalizeAiContext({
    globalRules: leg.promptTemplates?.globalRules,
    includePersona: leg.promptTemplates?.includePersona,
    includeCharCard: leg.promptTemplates?.includeCharCard,
    contextFilter: leg.contextFilter,
    selectedEntries: src.selectedEntries ?? leg.selectedEntries,
    loreBudgetChars: leg.loreBudgetChars,
    variablePaths: leg.variablePaths
  });
  return {
    activeProfileId: typeof src.activeProfileId === "string" ? src.activeProfileId.trim() : "",
    actionMode,
    autoOption,
    task: typeof src.task === "string" ? src.task : typeof leg.defaultTask === "string" ? leg.defaultTask : "",
    rounds: clampInt(src.rounds ?? leg.defaultRounds, 1, 500, DEFAULT_CHAT_STATE.rounds),
    stopRules,
    aiContext
  };
}
function countSelectedEntries(map) {
  let total = 0;
  for (const ids of Object.values(map)) {
    total += ids.length;
  }
  return total;
}

// src/core/suite.ts
var DEFAULT_SUITE_EXAMPLE_YAML = `name: \u793A\u4F8B\u591A\u5206\u652F\u56DE\u5F52\u5267\u672C
description: \u5148\u8DD1\u516C\u5171\u524D\u7F6E\u9636\u6BB5\u5E76\u6253\u68C0\u67E5\u70B9\uFF0C\u518D\u81EA\u52A8\u5F00\u539F\u751F\u5206\u652F\u8DD1 2 \u6761\u8DEF\u7EBF
defaults:
  interceptAlerts: true
  aiContext:
    globalRules: "\u6BCF\u6B21\u56DE\u590D\u4E0D\u8D85\u8FC7 100 \u5B57\uFF0C\u4FDD\u6301\u51B7\u9759\u8C03\u67E5\u3002"
    includePersona: true
    includeCharCard: true
    includeLoreMeta: true
    contextFilter:
      regexEnabled: true
      regexApplyScope: assistant_only
      regexPattern: "<content>([\\\\s\\\\S]*?)</content>"
      regexFlags: gs
      regexMode: group1
    variablePaths: |
      stat_data.\u4E8B\u4EF6.\u4E3B\u7EBF\u4EFB\u52A1
steps:
  - type: run
    name: \u524D\u7F6E\uFF1A\u8FDB\u5165\u4E3B\u7EBF\u4E8B\u4EF6
    task: "\u5728\u521D\u59CB\u5730\u70B9\u89E6\u53D1\u4E3B\u7EBF\u5165\u53E3\u4E8B\u4EF6"
    rounds: 5
    stopRules:
      variableStopExpr: "stat_data.\u4E8B\u4EF6.\u4E3B\u7EBF\u4EFB\u52A1.\u9636\u6BB5 == \u7B2C\u4E00\u5E55"

  - type: checkpoint
    id: act1_entry

  - type: branch
    from: act1_entry
    mode: new_branch
    branches:
      - name: \u8DEF\u7EBFA_\u548C\u5E73\u7ED3\u5C40
        steps:
          - type: run
            task: "\u59CB\u7EC8\u9009\u62E9\u5584\u610F\u8C03\u89E3\u9009\u9879\uFF0C\u63A8\u8FDB\u81F3\u548C\u5E73\u7ED3\u5C40"
            rounds: 20
            stopRules:
              enableAiStop: true
              variableStopExpr: "stat_data.\u4E8B\u4EF6.\u4E3B\u7EBF\u4EFB\u52A1.\u9636\u6BB5 == \u7EC8\u5C40"
          - type: assert
            name: \u68C0\u67E5\u7EC8\u5C40\u53D8\u91CF
            expr: "stat_data.\u4E8B\u4EF6.\u4E3B\u7EBF\u4EFB\u52A1.\u9636\u6BB5 == \u7EC8\u5C40"

      - name: \u8DEF\u7EBFB_\u5F3A\u653B\u6D4B\u8BD5
        steps:
          - type: send
            name: \u56FA\u5B9A\u89E6\u53D1\u6D4B\u8BD5\u6307\u4EE4
            text: "\u6211\u76F4\u63A5\u63A8\u5F00\u5927\u95E8\u67E5\u770B\u5185\u90E8\u60C5\u51B5\u3002"
            repeat: 2
          - type: assert
            name: \u68C0\u67E5\u56DE\u590D\u5305\u542B\u5173\u952E\u63CF\u5199
            replyRegex: "\u5927\u95E8|\u5927\u5385|\u8D70\u5ECA"
`;
function validateSteps(steps, knownCheckpoints, path) {
  if (!Array.isArray(steps) || steps.length === 0) {
    return `${path} \u5FC5\u987B\u662F\u975E\u7A7A\u6570\u7EC4`;
  }
  for (let i = 0; i < steps.length; i++) {
    const raw = steps[i];
    const p = `${path}[${i}]`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return `${p} \u5FC5\u987B\u662F\u5BF9\u8C61`;
    }
    const st = raw;
    const type = String(st.type ?? "");
    if (type === "send") {
      if (typeof st.text !== "string" || !st.text.trim()) {
        return `${p} (send) \u7F3A\u5C11\u975E\u7A7A text`;
      }
      if (st.repeat !== void 0 && (!Number.isFinite(Number(st.repeat)) || Number(st.repeat) < 1)) {
        return `${p} (send) \u7684 repeat \u5FC5\u987B\u662F >= 1 \u7684\u6570\u5B57`;
      }
    } else if (type === "run") {
      if (st.actionMode !== void 0 && st.actionMode !== "ai" && st.actionMode !== "option") {
        return `${p} (run) \u7684 actionMode \u4EC5\u652F\u6301 "ai" \u6216 "option"`;
      }
    } else if (type === "checkpoint") {
      if (typeof st.id !== "string" || !st.id.trim()) {
        return `${p} (checkpoint) \u7F3A\u5C11\u975E\u7A7A id`;
      }
      knownCheckpoints.add(st.id.trim());
    } else if (type === "branch") {
      if (typeof st.from !== "string" || !st.from.trim()) {
        return `${p} (branch) \u7F3A\u5C11 from \u68C0\u67E5\u70B9 id`;
      }
      if (!knownCheckpoints.has(st.from.trim())) {
        return `${p} (branch) \u5F15\u7528\u7684\u68C0\u67E5\u70B9\u300C${st.from}\u300D\u5C1A\u672A\u5728\u524D\u9762\u5B9A\u4E49`;
      }
      if (st.mode !== void 0 && st.mode !== "new_branch" && st.mode !== "rewind") {
        return `${p} (branch) \u7684 mode \u4EC5\u652F\u6301 "new_branch" \u6216 "rewind"`;
      }
      if (!Array.isArray(st.branches) || st.branches.length === 0) {
        return `${p} (branch) \u5FC5\u987B\u5305\u542B\u81F3\u5C11\u4E00\u6761\u5206\u652F`;
      }
      for (let b = 0; b < st.branches.length; b++) {
        const br = st.branches[b];
        if (!br || typeof br !== "object" || typeof br.name !== "string" || !br.name.trim()) {
          return `${p}.branches[${b}] \u7F3A\u5C11\u5206\u652F\u540D\u79F0 name`;
        }
        const subErr = validateSteps(br.steps, new Set(knownCheckpoints), `${p}.branches[${b}].steps`);
        if (subErr) return subErr;
      }
    } else if (type === "assert") {
      const hasExpr = typeof st.expr === "string" && st.expr.trim().length > 0;
      const hasRe = typeof st.replyRegex === "string" && st.replyRegex.trim().length > 0;
      if (!hasExpr && !hasRe) {
        return `${p} (assert) \u81F3\u5C11\u9700\u8981\u63D0\u4F9B expr \u6216 replyRegex \u4E4B\u4E00`;
      }
    } else {
      return `${p} \u7684 type\u300C${type}\u300D\u4E0D\u53D7\u652F\u6301\uFF08\u4EC5\u652F\u6301 send / run / checkpoint / branch / assert\uFF09`;
    }
  }
  return null;
}
function summarizeSuiteSpec(spec) {
  let totalSteps = 0;
  let checkpointCount = 0;
  let branchCount = 0;
  const walk = (steps) => {
    for (const s of steps) {
      totalSteps++;
      if (s.type === "checkpoint") checkpointCount++;
      if (s.type === "branch") {
        branchCount += s.branches.length;
        for (const b of s.branches) walk(b.steps);
      }
    }
  };
  walk(spec.steps);
  return {
    name: spec.name,
    totalSteps,
    checkpointCount,
    branchCount,
    hasSkeletonOverride: Boolean(
      spec.defaults?.promptSkeleton?.systemTemplate || spec.defaults?.promptSkeleton?.turnTemplate
    )
  };
}
function parseSuiteText(rawText) {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { spec: null, summary: null, error: "\u5267\u672C\u5185\u5BB9\u4E3A\u7A7A" };
  }
  let parsed;
  try {
    parsed = load(trimmed);
  } catch (err2) {
    return {
      spec: null,
      summary: null,
      error: `YAML/JSON \u89E3\u6790\u5931\u8D25\uFF1A${err2 instanceof Error ? err2.message : String(err2)}`
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { spec: null, summary: null, error: "\u5267\u672C\u9876\u5C42\u5FC5\u987B\u662F\u5BF9\u8C61\uFF08\u5305\u542B name \u548C steps\uFF09" };
  }
  const obj = parsed;
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : "\u672A\u547D\u540D\u5267\u672C";
  const err = validateSteps(obj.steps, /* @__PURE__ */ new Set(), "steps");
  if (err) {
    return { spec: null, summary: null, error: err };
  }
  const spec = {
    version: typeof obj.version === "string" ? obj.version : "1.0",
    name,
    description: typeof obj.description === "string" ? obj.description : void 0,
    defaults: obj.defaults && typeof obj.defaults === "object" ? obj.defaults : void 0,
    steps: obj.steps
  };
  return {
    spec,
    summary: summarizeSuiteSpec(spec),
    error: null
  };
}
function mergeSuiteRunConfig(baseGlobal, baseChat, defaults, step) {
  const mergedSkeleton = defaults?.promptSkeleton ? normalizePromptSkeleton({
    ...baseGlobal.promptSkeleton,
    ...defaults.promptSkeleton
  }) : baseGlobal.promptSkeleton;
  const globalSettings = normalizeGlobalSettings({
    ...baseGlobal,
    promptSkeleton: mergedSkeleton
  });
  const mergedAiContext = normalizeAiContext({
    ...baseChat.aiContext,
    ...defaults?.aiContext ?? {},
    ...step?.aiContext ?? {},
    contextFilter: {
      ...baseChat.aiContext.contextFilter,
      ...defaults?.aiContext?.contextFilter ?? {},
      ...step?.aiContext?.contextFilter ?? {}
    },
    selectedEntries: step?.aiContext?.selectedEntries ?? defaults?.aiContext?.selectedEntries ?? baseChat.aiContext.selectedEntries
  });
  const mergedAutoOption = normalizeAutoOption({
    ...baseChat.autoOption,
    ...defaults?.autoOption ?? {},
    ...step?.autoOption ?? {}
  });
  const mergedStopRules = normalizeStopRules({
    ...baseChat.stopRules,
    ...defaults?.stopRules ?? {},
    ...step?.stopRules ?? {}
  });
  const chatState = normalizeChatState({
    ...baseChat,
    actionMode: step?.actionMode ?? defaults?.actionMode ?? baseChat.actionMode,
    task: step?.task ?? baseChat.task,
    rounds: step?.rounds ?? defaults?.rounds ?? baseChat.rounds,
    autoOption: mergedAutoOption,
    stopRules: mergedStopRules,
    aiContext: mergedAiContext
  });
  return { globalSettings, chatState };
}

// src/core/suite-runner.ts
var SuiteRunner = class {
  constructor(host, coopRunner) {
    this.host = host;
    this.coopRunner = coopRunner;
  }
  snapshot = {
    busy: false,
    suiteName: "",
    statusText: "\u5C31\u7EEA",
    currentPath: "",
    startedAt: null,
    finishedAt: null,
    checkpoints: {},
    results: []
  };
  listeners = /* @__PURE__ */ new Set();
  stopRequested = false;
  getSnapshot() {
    return {
      ...this.snapshot,
      checkpoints: { ...this.snapshot.checkpoints },
      results: this.snapshot.results.map((r) => ({ ...r, assertions: [...r.assertions] }))
    };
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
    for (const cb of this.listeners) cb(snap);
  }
  stop() {
    if (!this.snapshot.busy) return;
    this.stopRequested = true;
    this.emit({ statusText: "\u6B63\u5728\u505C\u6B62\u5267\u672C\u2026" });
    this.coopRunner.stop();
  }
  async run(request) {
    if (this.snapshot.busy || this.coopRunner.getSnapshot().busy) {
      throw new Error("\u5F53\u524D\u5DF2\u6709\u8FD0\u884C\u4E2D\u7684\u4EFB\u52A1\u6216\u5267\u672C\uFF0C\u8BF7\u5148\u505C\u6B62\u540E\u518D\u542F\u52A8\u3002");
    }
    const { spec, globalSettings, chatState } = request;
    const interceptAlerts = request.interceptAlerts ?? spec.defaults?.interceptAlerts ?? true;
    const startedAt = Date.now();
    this.stopRequested = false;
    const checkpoints = {};
    const results = [];
    const updateResults = () => {
      this.emit({
        checkpoints: { ...checkpoints },
        results: results.map((r) => ({ ...r, assertions: [...r.assertions] }))
      });
    };
    this.emit({
      busy: true,
      suiteName: spec.name,
      statusText: `\u5F00\u59CB\u6267\u884C\u5267\u672C\uFF1A${spec.name}`,
      currentPath: spec.name,
      startedAt,
      finishedAt: null,
      checkpoints: {},
      results: []
    });
    this.coopRunner.appendExternalLog("info", `[\u5267\u672C] \u5F00\u59CB\u6267\u884C\u300C${spec.name}\u300D`);
    const restoreAlerts = interceptAlerts && this.host.installAlertInterceptor ? this.host.installAlertInterceptor((msg) => {
      this.coopRunner.appendExternalLog("warn", `[\u5267\u672C\u62E6\u622A alert] ${msg}`);
    }) : () => {
    };
    const rootItem = {
      id: "root",
      name: `${spec.name}\uFF08\u4E3B\u5E72\uFF09`,
      status: "running",
      branchChatName: this.host.getCurrentChatInfo?.()?.chatId ?? null,
      roundsExecuted: 0,
      durationMs: 0,
      assertions: [],
      error: null
    };
    results.push(rootItem);
    updateResults();
    const rootStart = Date.now();
    try {
      await this.executeSteps(spec.steps, {
        spec,
        baseGlobal: globalSettings,
        baseChat: chatState,
        checkpoints,
        results,
        activeResult: rootItem,
        updateResults,
        pathPrefix: spec.name
      });
      rootItem.durationMs = Date.now() - rootStart;
      if (this.stopRequested) {
        rootItem.status = "stopped";
      } else if (rootItem.assertions.some((a) => !a.passed)) {
        rootItem.status = "fail";
      } else {
        rootItem.status = "pass";
      }
      updateResults();
      const totalMs = Date.now() - startedAt;
      const failCount = results.filter((r) => r.status === "fail" || r.status === "error").length;
      const doneMsg = this.stopRequested ? "\u5267\u672C\u5DF2\u624B\u52A8\u505C\u6B62" : failCount > 0 ? `\u5267\u672C\u6267\u884C\u5B8C\u6BD5\uFF08${failCount} \u9879\u672A\u901A\u8FC7/\u51FA\u9519\uFF09` : `\u5267\u672C\u5168\u90E8\u901A\u8FC7\uFF08\u5171 ${results.length} \u4E2A\u9636\u6BB5/\u5206\u652F\uFF09`;
      this.coopRunner.appendExternalLog(failCount > 0 ? "warn" : "success", `[\u5267\u672C] ${doneMsg}`, totalMs);
      this.emit({
        busy: false,
        statusText: doneMsg,
        finishedAt: Date.now()
      });
      return this.getSnapshot();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      rootItem.durationMs = Date.now() - rootStart;
      rootItem.status = this.stopRequested ? "stopped" : "error";
      rootItem.error = msg;
      updateResults();
      this.coopRunner.appendExternalLog("error", `[\u5267\u672C] \u6267\u884C\u51FA\u9519\uFF1A${msg}`, Date.now() - startedAt);
      this.emit({
        busy: false,
        statusText: `\u5267\u672C\u51FA\u9519\uFF1A${msg}`,
        finishedAt: Date.now()
      });
      throw err;
    } finally {
      restoreAlerts();
      this.stopRequested = false;
    }
  }
  async executeSteps(steps, ctx) {
    for (let i = 0; i < steps.length; i++) {
      if (this.stopRequested) break;
      const step = steps[i];
      const stepLabel = step.name || `${step.type}#${i + 1}`;
      const curPath = `${ctx.pathPrefix} / ${stepLabel}`;
      this.emit({ currentPath: curPath, statusText: `\u6267\u884C\u4E2D\uFF1A${curPath}` });
      if (step.type === "send") {
        const repeat = Math.max(1, Math.round(Number(step.repeat) || 1));
        const cfg = mergeSuiteRunConfig(ctx.baseGlobal, ctx.baseChat, ctx.spec.defaults);
        for (let r = 0; r < repeat; r++) {
          if (this.stopRequested) break;
          this.coopRunner.appendExternalLog(
            "info",
            `[\u5267\u672C send ${r + 1}/${repeat}] ${step.text.slice(0, 80)}${step.text.length > 80 ? "\u2026" : ""}`
          );
          const res = await this.coopRunner.run({
            manualAction: step.text,
            rounds: 1,
            globalSettings: cfg.globalSettings,
            chatState: cfg.chatState
          });
          ctx.activeResult.roundsExecuted += res.completedRounds;
          ctx.updateResults();
        }
      } else if (step.type === "run") {
        const cfg = mergeSuiteRunConfig(ctx.baseGlobal, ctx.baseChat, ctx.spec.defaults, step);
        this.coopRunner.appendExternalLog("info", `[\u5267\u672C run] ${stepLabel}\uFF08\u6700\u591A ${cfg.chatState.rounds} \u8F6E\uFF09`);
        const res = await this.coopRunner.run({
          rounds: cfg.chatState.rounds,
          globalSettings: cfg.globalSettings,
          chatState: cfg.chatState
        });
        ctx.activeResult.roundsExecuted += res.completedRounds;
        ctx.updateResults();
      } else if (step.type === "checkpoint") {
        const info = this.host.getCurrentChatInfo?.();
        if (!info || info.lastMessageId < 0) {
          throw new Error(`\u65E0\u6CD5\u8BB0\u5F55\u68C0\u67E5\u70B9\u300C${step.id}\u300D\uFF1A\u5F53\u524D\u804A\u5929\u4E3A\u7A7A\u6216\u5BBF\u4E3B\u4E0D\u652F\u6301\u83B7\u53D6\u697C\u5C42\u4FE1\u606F\u3002`);
        }
        ctx.checkpoints[step.id] = {
          id: step.id,
          chatName: info.chatId,
          mesId: info.lastMessageId
        };
        this.coopRunner.appendExternalLog(
          "success",
          `[\u5267\u672C checkpoint] \u5DF2\u8BB0\u5F55\u300C${step.id}\u300D@ ${info.chatId} #${info.lastMessageId}`
        );
        ctx.updateResults();
      } else if (step.type === "assert") {
        const assertion = this.evaluateAssertion(step.name || `\u65AD\u8A00 #${i + 1}`, step.expr, step.replyRegex);
        ctx.activeResult.assertions.push(assertion);
        this.coopRunner.appendExternalLog(
          assertion.passed ? "success" : "error",
          `[\u5267\u672C assert] ${assertion.passed ? "PASS" : "FAIL"} \xB7 ${assertion.name}\uFF1A${assertion.detail}`
        );
        ctx.updateResults();
        if (!assertion.passed && step.haltOnFail) {
          throw new Error(`\u65AD\u8A00\u5931\u8D25\uFF1A${assertion.name}\uFF08${assertion.detail}\uFF09`);
        }
      } else if (step.type === "branch") {
        const cp = ctx.checkpoints[step.from];
        if (!cp) {
          throw new Error(`\u5206\u652F\u6B65\u9AA4\u5F15\u7528\u4E86\u4E0D\u5B58\u5728\u7684\u68C0\u67E5\u70B9\u300C${step.from}\u300D`);
        }
        const mode = step.mode ?? "new_branch";
        for (let b = 0; b < step.branches.length; b++) {
          if (this.stopRequested) break;
          const br = step.branches[b];
          const brResult = {
            id: `branch_${Date.now()}_${b}`,
            name: br.name,
            status: "running",
            branchChatName: null,
            roundsExecuted: 0,
            durationMs: 0,
            assertions: [],
            error: null
          };
          ctx.results.push(brResult);
          ctx.updateResults();
          const brStart = Date.now();
          try {
            const curInfo = this.host.getCurrentChatInfo?.();
            if (curInfo && curInfo.chatId !== cp.chatName) {
              if (!this.host.openChatByName) {
                throw new Error("\u5F53\u524D\u5BBF\u4E3B\u4E0D\u652F\u6301\u5207\u6362\u804A\u5929\uFF0C\u65E0\u6CD5\u56DE\u5230\u68C0\u67E5\u70B9\u3002");
              }
              await this.host.openChatByName(cp.chatName);
            }
            if (mode === "new_branch") {
              if (!this.host.createBranchFromMessage || !this.host.openChatByName) {
                throw new Error("\u5F53\u524D\u5BBF\u4E3B\u4E0D\u652F\u6301\u521B\u5EFA\u539F\u751F\u5206\u652F\u804A\u5929\u3002");
              }
              this.coopRunner.appendExternalLog(
                "info",
                `[\u5267\u672C branch] \u4ECE\u68C0\u67E5\u70B9\u300C${cp.id}\u300D(#${cp.mesId}) \u521B\u5EFA\u5206\u652F\uFF1A${br.name}`
              );
              const branchChatName = await this.host.createBranchFromMessage(cp.mesId);
              brResult.branchChatName = branchChatName;
              await this.host.openChatByName(branchChatName);
              ctx.updateResults();
            } else {
              if (!this.host.rewindToMessage) {
                throw new Error("\u5F53\u524D\u5BBF\u4E3B\u4E0D\u652F\u6301\u539F\u5730\u56DE\u9000\u697C\u5C42\u3002");
              }
              this.coopRunner.appendExternalLog(
                "info",
                `[\u5267\u672C rewind] \u56DE\u9000\u81F3\u68C0\u67E5\u70B9\u300C${cp.id}\u300D(#${cp.mesId})\uFF1A${br.name}`
              );
              await this.host.rewindToMessage(cp.mesId);
              brResult.branchChatName = cp.chatName;
              ctx.updateResults();
            }
            await this.executeSteps(br.steps, {
              ...ctx,
              activeResult: brResult,
              pathPrefix: `${ctx.pathPrefix} / ${br.name}`
            });
            brResult.durationMs = Date.now() - brStart;
            if (this.stopRequested) {
              brResult.status = "stopped";
            } else if (brResult.assertions.some((a) => !a.passed)) {
              brResult.status = "fail";
            } else {
              brResult.status = "pass";
            }
            ctx.updateResults();
          } catch (err) {
            brResult.durationMs = Date.now() - brStart;
            brResult.status = this.stopRequested ? "stopped" : "error";
            brResult.error = err instanceof Error ? err.message : String(err);
            this.coopRunner.appendExternalLog("error", `[\u5267\u672C branch] \u300C${br.name}\u300D\u51FA\u9519\uFF1A${brResult.error}`);
            ctx.updateResults();
          }
        }
        if (!this.stopRequested && mode === "new_branch" && this.host.openChatByName) {
          const curInfo = this.host.getCurrentChatInfo?.();
          if (curInfo && curInfo.chatId !== cp.chatName) {
            await this.host.openChatByName(cp.chatName);
          }
        }
      }
    }
  }
  evaluateAssertion(name, expr, replyRegex) {
    const details = [];
    let passed = true;
    if (expr?.trim()) {
      const vars = this.host.getLatestVariables();
      const ok = evaluateVariableCondition(vars, expr);
      if (!ok) passed = false;
      details.push(`\u53D8\u91CF\u300C${expr.trim()}\u300D\u2192 ${ok ? "\u547D\u4E2D" : "\u672A\u547D\u4E2D"}`);
    }
    if (replyRegex?.trim()) {
      const compiled = compileContextRegex(replyRegex, "i");
      if (compiled.error || !compiled.regex) {
        passed = false;
        details.push(`\u6B63\u5219\u8BED\u6CD5\u9519\u8BEF\uFF1A${compiled.error}`);
      } else {
        const recent = this.host.getRecentMessages(6);
        const lastAssistant = [...recent].reverse().find((m) => m.role === "assistant");
        const ok = Boolean(lastAssistant && compiled.regex.test(lastAssistant.message));
        if (!ok) passed = false;
        details.push(`\u56DE\u590D\u6B63\u5219\u300C${replyRegex.trim()}\u300D\u2192 ${ok ? "\u547D\u4E2D" : "\u672A\u547D\u4E2D"}`);
      }
    }
    return {
      name,
      passed,
      detail: details.join("\uFF1B")
    };
  }
};

// src/host/sillytavern.ts
var EXTENSION_KEY = "yamada_coop";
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
function formatDetailedError(err) {
  const parts = [];
  let cur = err;
  let depth = 0;
  while (cur && depth < 5) {
    const msg = typeof cur === "string" ? cur : typeof cur?.message === "string" ? cur.message : typeof cur?.error?.message === "string" ? cur.error.message : "";
    if (msg && !parts.includes(msg)) {
      parts.push(msg);
    }
    cur = cur?.cause;
    depth++;
  }
  return parts.join(" \u2192 ") || String(err);
}
var cachedWorldInfoMod;
async function resolveWorldInfoModule() {
  if (cachedWorldInfoMod !== void 0) return cachedWorldInfoMod;
  try {
    const url = new URL("/scripts/world-info.js", window.location.origin).href;
    cachedWorldInfoMod = await import(
      /* @vite-ignore */
      url
    );
  } catch {
    cachedWorldInfoMod = null;
  }
  return cachedWorldInfoMod;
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
    const legacyGlobal = c?.extensionSettings?.[EXTENSION_KEY];
    return normalizeChatState(raw ?? DEFAULT_CHAT_STATE, legacyGlobal);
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
    const rawPersona = String(c.powerUserSettings?.persona_description ?? "").trim();
    const personaDescription = rawPersona && typeof c.substituteParams === "function" ? c.substituteParams(rawPersona) : rawPersona;
    return {
      chatId: String(chatId),
      characterName: String(c.name2 || charObj?.name || (hasGroup ? "\u7FA4\u804A" : "\u5F53\u524D\u89D2\u8272")),
      userName: String(c.name1 || "\u73A9\u5BB6"),
      personaDescription,
      description: String(charObj?.description ?? charObj?.data?.description ?? ""),
      personality: String(charObj?.personality ?? charObj?.data?.personality ?? ""),
      scenario: String(charObj?.scenario ?? charObj?.data?.scenario ?? "")
    };
  }
  getRecentMessages(limit) {
    const c = getSTContext();
    const chat = Array.isArray(c?.chat) ? c.chat : [];
    const safeLimit = Math.max(1, Math.min(200, limit));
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
  getLatestVariables() {
    const c = getSTContext();
    const chat = Array.isArray(c?.chat) ? c.chat : [];
    for (let i = chat.length - 1; i >= 0; i--) {
      const msg = chat[i];
      if (!msg) continue;
      const swipeId = typeof msg.swipe_id === "number" ? msg.swipe_id : 0;
      const vars = Array.isArray(msg.variables) ? msg.variables[swipeId] : msg.variables;
      if (vars && typeof vars === "object") {
        return vars;
      }
    }
    const metaVars = c?.chatMetadata?.variables;
    if (metaVars && typeof metaVars === "object") {
      return metaVars;
    }
    return null;
  }
  getWorldbookNames() {
    const c = getSTContext();
    if (typeof c?.getWorldInfoNames === "function") {
      return c.getWorldInfoNames().filter(Boolean);
    }
    return [];
  }
  async getBoundWorldbooks() {
    const c = getSTContext();
    if (!c) return [];
    const map = /* @__PURE__ */ new Map();
    const add = (name, tag) => {
      if (typeof name !== "string") return;
      const trimmed = name.trim();
      if (!trimmed) return;
      if (!map.has(trimmed)) map.set(trimmed, /* @__PURE__ */ new Set());
      map.get(trimmed).add(tag);
    };
    add(c.chatMetadata?.world_info, "chat");
    const chid = c.characterId;
    const hasChar = chid !== void 0 && chid !== null && chid !== "";
    const charObj = hasChar && Array.isArray(c.characters) ? c.characters[Number(chid)] : null;
    add(charObj?.data?.extensions?.world ?? charObj?.world, "character");
    const wiMod = await resolveWorldInfoModule();
    if (wiMod) {
      const charAvatar = typeof charObj?.avatar === "string" ? charObj.avatar.replace(/\.[^/.]+$/, "") : "";
      const charLore = wiMod.world_info?.charLore;
      if (charAvatar && Array.isArray(charLore)) {
        const entry = charLore.find((item) => item?.name === charAvatar);
        if (Array.isArray(entry?.extraBooks)) {
          for (const b of entry.extraBooks) add(b, "character_extra");
        }
      }
      const globalSelected = wiMod.selected_world_info ?? wiMod.world_info?.globalSelect;
      if (Array.isArray(globalSelected)) {
        for (const b of globalSelected) add(b, "global");
      }
    }
    const available = new Set(this.getWorldbookNames());
    const out = [];
    for (const [name, tags] of map.entries()) {
      if (available.size === 0 || available.has(name)) {
        out.push({ name, tags: [...tags] });
      }
    }
    return out;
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
      try {
        const prof = svc.getProfile?.(profileId);
        const isTextCompletion = prof?.mode === "tc";
        const sampling = settings.plannerSampling;
        const useExistingPreset = settings.plannerPresetMode === "existing";
        const overridePayload = {};
        if (!isTextCompletion && !prof?.model) {
          const fallbackModel = this.resolveFallbackModelForProfile(c, prof);
          if (fallbackModel) {
            overridePayload.model = fallbackModel;
          } else {
            throw new Error(
              "\u8BE5 Connection Profile \u672A\u914D\u7F6E\u6A21\u578B\uFF0C\u8BF7\u5728\u9152\u9986 Connection Manager \u4E2D\u4E3A\u8BE5 Profile \u9009\u62E9\u4E00\u4E2A\u6A21\u578B\u3002"
            );
          }
        }
        if (!useExistingPreset) {
          if (sampling.temperature !== null) overridePayload.temperature = sampling.temperature;
          if (sampling.topP !== null) overridePayload.top_p = sampling.topP;
          if (sampling.frequencyPenalty !== null) overridePayload.frequency_penalty = sampling.frequencyPenalty;
          if (sampling.presencePenalty !== null) overridePayload.presence_penalty = sampling.presencePenalty;
        }
        const runSend = () => svc.sendRequest(
          profileId,
          messages,
          Math.max(256, sampling.maxTokens || 2048),
          {
            stream: false,
            signal,
            extractData: true,
            includePreset: useExistingPreset,
            includeInstruct: isTextCompletion
          },
          overridePayload
        );
        let res;
        if (useExistingPreset && settings.plannerPresetName && settings.plannerPresetName !== "profile_default") {
          const prevPreset = this.getCurrentPresetName();
          const switched = prevPreset !== settings.plannerPresetName ? await this.selectPreset(settings.plannerPresetName) : false;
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
        return typeof res === "string" ? res : String(res?.content ?? "");
      } catch (err) {
        console.error("[YamadaCoop] Connection Profile request failed:", err, err?.cause);
        throw new Error(formatDetailedError(err));
      }
    }
    if (settings.plannerApiMode === "custom") {
      const url = normalizeCustomChatCompletionsUrl(settings.customApi.apiUrl);
      if (!url) throw new Error("\u8BF7\u5148\u586B\u5199\u72EC\u7ACB API \u5730\u5740\u3002");
      if (!settings.customApi.model) throw new Error("\u8BF7\u5148\u586B\u5199\u72EC\u7ACB API \u6A21\u578B\u540D\u79F0\u3002");
      const headers = { "Content-Type": "application/json" };
      if (settings.customApi.apiKey) {
        headers.Authorization = `Bearer ${settings.customApi.apiKey}`;
      }
      const sampling = settings.plannerSampling;
      const bodyPayload = {
        model: settings.customApi.model,
        messages,
        max_tokens: sampling.maxTokens || 2048,
        stream: false
      };
      if (sampling.temperature !== null) bodyPayload.temperature = sampling.temperature;
      if (sampling.topP !== null) bodyPayload.top_p = sampling.topP;
      if (sampling.frequencyPenalty !== null) bodyPayload.frequency_penalty = sampling.frequencyPenalty;
      if (sampling.presencePenalty !== null) bodyPayload.presence_penalty = sampling.presencePenalty;
      const resp = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(bodyPayload),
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
  async sendUserMessageAndWaitReply(actionText, signal, options) {
    if (signal.aborted) return;
    const c = this.ctx();
    const waitForMvu = Boolean(options?.waitForMvu);
    const mvuTimeoutMs = Math.max(5, options?.mvuWaitTimeoutSec ?? 45) * 1e3;
    let mvuStarted = false;
    let mvuEnded = false;
    let mvuZodEnded = false;
    let resolveMvuEnded = null;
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
    const offStart = waitForMvu ? this.onHostEvent("mag_variable_update_started", onMvuStart) : () => {
    };
    const offEnd = waitForMvu ? this.onHostEvent("mag_variable_update_ended", onMvuEnd) : () => {
    };
    const offZodEnd = waitForMvu ? this.onHostEvent("mag_variable_update_ended_for_zod", onMvuZodEnd) : () => {
    };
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
      resolveMvuEnded?.();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      if (!options?.retryReplyOnly) {
        const sendFn = await resolveSendMessageAsUser();
        if (sendFn) {
          await sendFn(actionText, "");
        } else if (typeof c.executeSlashCommandsWithOptions === "function") {
          await c.executeSlashCommandsWithOptions(`/send ${actionText}`, { handleParserErrors: false });
        } else {
          throw new Error("\u65E0\u6CD5\u53D1\u9001\u7528\u6237\u6D88\u606F\uFF1A\u672A\u627E\u5230 sendMessageAsUser \u6216 slash command \u63A5\u53E3\u3002");
        }
      }
      if (signal.aborted) return;
      const chatBeforeReply = Array.isArray(c.chat) ? c.chat.length : 0;
      if (typeof c.generate === "function") {
        await c.generate("normal");
      } else if (typeof c.executeSlashCommandsWithOptions === "function") {
        await c.executeSlashCommandsWithOptions("/trigger await=true");
      } else {
        throw new Error("\u65E0\u6CD5\u89E6\u53D1\u89D2\u8272\u56DE\u590D\uFF1A\u672A\u627E\u5230 generate \u63A5\u53E3\u3002");
      }
      if (signal.aborted) return;
      const chatAfterReply = Array.isArray(c.chat) ? c.chat : [];
      const lastMsg = chatAfterReply.at(-1);
      const gotNewAssistantReply = chatAfterReply.length > chatBeforeReply && lastMsg && !lastMsg.is_user && String(lastMsg.mes ?? lastMsg.message ?? "").trim().length > 0;
      if (!gotNewAssistantReply) {
        throw new Error("\u89D2\u8272\u672A\u751F\u6210\u6709\u6548\u56DE\u590D\uFF08\u53EF\u80FD\u88AB API \u62A5\u9519\u3001\u9650\u6D41\u6216\u6269\u5C55\u62E6\u622A\uFF09\uFF0C\u5DF2\u505C\u6B62\u540E\u7EED\u8F6E\u6B21\u3002");
      }
      if (waitForMvu && !signal.aborted) {
        await this.waitForAsyncMvu(
          () => ({ started: mvuStarted, ended: mvuEnded, zodEnded: mvuZodEnded }),
          (cb) => {
            resolveMvuEnded = cb;
          },
          mvuTimeoutMs,
          signal,
          options?.onWaitingMvu
        );
      }
    } finally {
      offStart();
      offEnd();
      offZodEnd();
      signal.removeEventListener("abort", onAbort);
      if (textarea && savedDraft !== null && textarea.value === "") {
        textarea.value = savedDraft;
      }
    }
  }
  async waitForAsyncMvu(getState, setResolver, timeoutMs, signal, onWaiting) {
    const mvuGlobal = globalThis.Mvu;
    const isExtraRunning = () => Boolean(mvuGlobal?.isDuringExtraAnalysis?.());
    const hasMvu = Boolean(mvuGlobal);
    if (!hasMvu && !getState().started) return;
    const sleep = (ms) => new Promise((resolve) => {
      if (signal.aborted) return resolve();
      const t = setTimeout(resolve, ms);
      const onA = () => {
        clearTimeout(t);
        resolve();
      };
      signal.addEventListener("abort", onA, { once: true });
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
    let extraFinishedAt = null;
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
        await sleep(400);
        if (!isExtraRunning()) return;
      } else if (sawExtra && !runningExtra && !st.started && extraFinishedAt !== null && Date.now() - extraFinishedAt > 1500) {
        return;
      }
      await new Promise((resolve) => {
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
  resolveFallbackModelForProfile(c, prof) {
    const oai = c.chatCompletionSettings;
    const api = String(prof?.api || "").toLowerCase();
    const keyMap = {
      openai: "openai_model",
      claude: "claude_model",
      makersuite: "google_model",
      google: "google_model",
      vertexai: "vertexai_model",
      openrouter: "openrouter_model",
      deepseek: "deepseek_model",
      custom: "custom_model",
      mistralai: "mistralai_model",
      groq: "groq_model",
      xai: "xai_model",
      siliconflow: "siliconflow_model",
      moonshot: "moonshot_model",
      cohere: "cohere_model",
      perplexity: "perplexity_model",
      fireworks: "fireworks_model",
      zai: "zai_model",
      minimax: "minimax_model"
    };
    const mappedKey = keyMap[api];
    if (oai && mappedKey && typeof oai[mappedKey] === "string" && oai[mappedKey].trim()) {
      return oai[mappedKey].trim();
    }
    if (oai && api && typeof oai[`${api}_model`] === "string" && oai[`${api}_model`].trim()) {
      return oai[`${api}_model`].trim();
    }
    if (typeof c.getChatCompletionModel === "function") {
      const m = c.getChatCompletionModel();
      if (typeof m === "string" && m.trim()) return m.trim();
    }
    return "";
  }
  stopGeneration() {
    const c = getSTContext();
    c?.stopGeneration?.();
  }
  async testPlannerConnection(settings) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2e4);
    try {
      const reply = await this.generatePlan(
        [
          { role: "system", content: "You are a connection test. Reply briefly with OK." },
          { role: "user", content: "ping" }
        ],
        settings,
        controller.signal
      );
      return reply.trim().slice(0, 80) || "(\u7A7A\u56DE\u590D)";
    } finally {
      clearTimeout(timer);
    }
  }
  /**
   * Calls SillyTavern's native /api/extensions/update endpoint to git-pull YamadaCoop.
   * Detects the installed folder name from import.meta.url and supports both user-local and global installs.
   */
  async updateSelfExtension() {
    const c = this.ctx();
    const headers = typeof c.getRequestHeaders === "function" ? c.getRequestHeaders() : { "Content-Type": "application/json" };
    let extensionName = "YamadaCoop";
    try {
      const urlPath = decodeURIComponent(new URL(import.meta.url).pathname);
      const m = urlPath.match(/\/scripts\/extensions\/third-party\/([^/]+)\//);
      if (m?.[1]) extensionName = m[1];
    } catch {
    }
    const attempt = async (isGlobal) => {
      const resp2 = await fetch("/api/extensions/update", {
        method: "POST",
        headers,
        body: JSON.stringify({ extensionName, global: isGlobal })
      });
      return resp2;
    };
    let resp = await attempt(false);
    if (resp.status === 404) {
      resp = await attempt(true);
    }
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      throw new Error(text || `\u66F4\u65B0\u5931\u8D25 (HTTP ${resp.status})`);
    }
    const data = await resp.json();
    return {
      isUpToDate: Boolean(data?.isUpToDate),
      shortCommitHash: typeof data?.shortCommitHash === "string" ? data.shortCommitHash : void 0
    };
  }
  getCurrentChatInfo() {
    const c = getSTContext();
    if (!c) return null;
    const rawId = (typeof c.getCurrentChatId === "function" ? c.getCurrentChatId() : c.chatId) || "";
    const chatId = String(rawId).replace(/\.jsonl$/i, "").trim();
    if (!chatId) return null;
    const chat = Array.isArray(c.chat) ? c.chat : [];
    return {
      chatId,
      messageCount: chat.length,
      lastMessageId: chat.length - 1
    };
  }
  async createBranchFromMessage(mesId) {
    const url = new URL("/scripts/bookmarks.js", window.location.origin).href;
    const mod = await import(
      /* @vite-ignore */
      url
    );
    if (typeof mod?.createBranch !== "function") {
      throw new Error("\u5F53\u524D\u9152\u9986\u672A\u66B4\u9732 createBranch \u63A5\u53E3\u3002");
    }
    const branchName = await mod.createBranch(mesId);
    if (!branchName || typeof branchName !== "string") {
      throw new Error(`\u65E0\u6CD5\u5728\u697C\u5C42 #${mesId} \u521B\u5EFA\u539F\u751F\u5206\u652F\u804A\u5929\u3002`);
    }
    return branchName;
  }
  async openChatByName(chatName) {
    const c = this.ctx();
    const cleanName = chatName.replace(/\.jsonl$/i, "").trim();
    if (!cleanName) throw new Error("\u76EE\u6807\u804A\u5929\u540D\u79F0\u4E3A\u7A7A\u3002");
    if (c.groupId) {
      const groupUrl = new URL("/scripts/group-chats.js", window.location.origin).href;
      const groupMod = await import(
        /* @vite-ignore */
        groupUrl
      );
      if (typeof groupMod?.openGroupChat !== "function") {
        throw new Error("\u5F53\u524D\u9152\u9986\u672A\u66B4\u9732 openGroupChat \u63A5\u53E3\u3002");
      }
      await groupMod.openGroupChat(c.groupId, cleanName);
    } else {
      const scriptUrl = new URL("/script.js", window.location.origin).href;
      const scriptMod = await import(
        /* @vite-ignore */
        scriptUrl
      );
      if (typeof scriptMod?.openCharacterChat !== "function") {
        throw new Error("\u5F53\u524D\u9152\u9986\u672A\u66B4\u9732 openCharacterChat \u63A5\u53E3\u3002");
      }
      await scriptMod.openCharacterChat(cleanName);
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  async rewindToMessage(mesId) {
    const c = this.ctx();
    const chat = Array.isArray(c.chat) ? c.chat : [];
    if (mesId >= chat.length - 1) return;
    if (typeof c.executeSlashCommandsWithOptions !== "function") {
      throw new Error("\u5F53\u524D\u9152\u9986\u4E0D\u652F\u6301 slash command\uFF0C\u65E0\u6CD5\u539F\u5730\u56DE\u9000\u697C\u5C42\u3002");
    }
    await c.executeSlashCommandsWithOptions(`/cut ${mesId + 1}-${chat.length - 1}`, {
      handleParserErrors: false
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  installAlertInterceptor(onAlert) {
    if (typeof window === "undefined" || typeof window.alert !== "function") {
      return () => {
      };
    }
    const originalAlert = window.alert;
    window.alert = (msg) => {
      onAlert(String(msg ?? ""));
    };
    return () => {
      window.alert = originalAlert;
    };
  }
};

// src/ui/panel.ts
var EXTENSION_DRAWER_ID = "yc-st-extension-settings";
var SUITE_DRAFT_STORAGE_KEY = "yamada_coop_suite_draft_v1";
var BIND_TAG_LABELS = {
  chat: "\u804A\u5929",
  character: "\u89D2\u8272",
  character_extra: "\u89D2\u8272\u9644\u52A0",
  global: "\u5168\u5C40"
};
var SELECT_MODE_LABELS = {
  random: "\u968F\u673A\u9009\u62E9",
  fixed: "\u56FA\u5B9A\u5E8F\u53F7",
  cycle: "\u4F9D\u6B21\u8F6E\u6362"
};
function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1e3));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
function formatClock(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}
function estimateTokensRough(text) {
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else nonAscii++;
  }
  return Math.ceil(ascii / 4 + nonAscii / 1.5);
}
function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function makeProfileId() {
  return `yc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
var YamadaCoopUI = class {
  constructor(host, runner, suiteRunner) {
    this.host = host;
    this.runner = runner;
    this.suiteRunner = suiteRunner;
    this.globalSettings = this.host.readGlobalSettings();
    this.chatState = this.host.readChatState();
  }
  root = null;
  configContainer = null;
  isOpen = false;
  globalSettings;
  chatState;
  unsubRunner = null;
  unsubSuite = null;
  unsubLogs = null;
  unsubEvents = [];
  timerInterval = null;
  latestSnapshot = null;
  currentWorldbook = "";
  currentWorldbookEntries = [];
  boundWorldbooks = [];
  worldbookSearch = "";
  previewDebounceTimer = null;
  activeEditorSave = null;
  // Runner floating panel elements
  launcherBtn;
  panelEl;
  modeBadgeEl;
  badgeEl;
  timerEl;
  subtitleEl;
  statusBarEl;
  // Run tab elements
  profileSelect;
  saveProfileBtn;
  deleteProfileBtn;
  segAiBtn;
  segOptionBtn;
  runAiBlock;
  taskInput;
  runOptionBlock;
  optionSummaryMetaEl;
  runFallbackCheck;
  runFallbackTaskWrap;
  fallbackTaskInput;
  roundsInput;
  stopGuardSummaryEl;
  enableAiStopRow;
  enableAiStopCheck;
  stopRegexInput;
  varStopExprInput;
  stallLimitInput;
  pureOptionVarPathWrap;
  pureOptionVarPathInput;
  manualInput;
  manualSendBtn;
  dryRunBtn;
  startBtn;
  stopBtn;
  // Action config tab elements
  actionOptionSection;
  optBlockPatternInput;
  optItemPatternInput;
  optSelectModeSelect;
  optFixedIndexWrap;
  optFixedIndexInput;
  actionFallbackCheck;
  optPreviewBadgeEl;
  optPreviewListEl;
  actionAiWrapper;
  actionAiCollapse;
  actionAiDirectHost;
  actionAiCollapseBody;
  actionAiContent;
  globalRulesInput;
  includePersonaCheck;
  includeCharCardCheck;
  historyWindowInput;
  maxCharsInput;
  roleFilterSelect;
  regexEnabledCheck;
  regexDetailWrap;
  regexScopeSelect;
  regexModeSelect;
  regexPatternInput;
  regexFlagsInput;
  regexNoMatchSelect;
  regexPreviewBadgeEl;
  regexPreviewListEl;
  wbSelect;
  wbSearchInput;
  wbListEl;
  wbSummaryEl;
  includeLoreMetaCheck;
  loreBudgetInput;
  varPathsInput;
  varPreviewHintEl;
  // Logs tab elements
  logCountBadgeEl;
  logListEl;
  // Suite tab elements
  suiteFileInput;
  suiteScriptInput;
  suiteValidationEl;
  suiteInterceptAlertsCheck;
  suiteStartBtn;
  suiteStopBtn;
  suiteStatusEl;
  suiteResultsEl;
  // Dry-run overlay elements
  dryRunOverlayEl;
  dryRunStatsEl;
  dryRunListEl;
  // Large modal editor elements
  editorModalEl;
  editorTitleEl;
  editorDescEl;
  editorToolbarEl;
  editorTextareaEl;
  editorStatsEl;
  // Native ST Extensions Drawer config elements
  stEnabledCheck = null;
  stShowBallCheck = null;
  stUpdateBtn = null;
  stUpdateHint = null;
  apiModeSelect = null;
  profileSectionEl = null;
  connProfileSelect = null;
  customApiSectionEl = null;
  customUrlInput = null;
  customKeyInput = null;
  customModelInput = null;
  plannerPresetWrapEl = null;
  plannerPresetModeRowEl = null;
  plannerPresetModeSelect = null;
  plannerPresetExistingWrap = null;
  plannerPresetNameSelect = null;
  plannerSamplingWrap = null;
  samplingMaxTokensInput = null;
  samplingTempInput = null;
  samplingTopPInput = null;
  samplingFreqPenInput = null;
  samplingPresPenInput = null;
  testConnBtn = null;
  testConnHint = null;
  roundDelayInput = null;
  maxRetriesInput = null;
  retryDelayInput = null;
  waitMvuCheck = null;
  mvuTimeoutInput = null;
  profilesCountHint = null;
  importFileInput = null;
  sysTemplateInput = null;
  turnTemplateInput = null;
  mount() {
    if (this.root) return;
    this.mountFloatingRoot();
    this.mountSTExtensionConfig();
    this.bindHostEvents();
    this.unsubRunner = this.runner.subscribe((snap) => this.renderRunnerSnapshot(snap));
    this.unsubSuite = this.suiteRunner.subscribe((snap) => this.renderSuiteSnapshot(snap));
    this.unsubLogs = this.runner.subscribeLogs((logs) => this.renderLogs(logs));
    this.syncAllUiFromState();
    this.loadSavedSuiteDraft();
    void this.refreshWorldbookDropdown(true);
    this.updateVisibilityFromEnabled();
  }
  unmount() {
    this.stopTimerLoop();
    if (this.previewDebounceTimer !== null) {
      window.clearTimeout(this.previewDebounceTimer);
      this.previewDebounceTimer = null;
    }
    this.unsubRunner?.();
    this.unsubRunner = null;
    this.unsubSuite?.();
    this.unsubSuite = null;
    this.unsubLogs?.();
    this.unsubLogs = null;
    for (const off of this.unsubEvents) off();
    this.unsubEvents = [];
    this.root?.remove();
    this.root = null;
    this.configContainer?.remove();
    this.configContainer = null;
  }
  open(tab) {
    if (tab) this.switchRunnerTab(tab);
    this.isOpen = true;
    this.panelEl?.classList.remove("yc-hidden");
    this.refreshContextHeader();
    this.refreshOptionAndRegexPreviews();
  }
  close() {
    this.isOpen = false;
    this.panelEl?.classList.add("yc-hidden");
  }
  openConfig(tab) {
    if (tab) this.switchConfigTab(tab);
    const extToggle = document.querySelector("#extensions-settings-button .drawer-toggle") ?? document.getElementById("extensions-settings-button");
    const extDrawer = document.getElementById("extensions_settings");
    if (extToggle && extDrawer && !extDrawer.classList.contains("openDrawer")) {
      extToggle.click();
    }
    const toggle = this.configContainer?.querySelector(".inline-drawer-toggle");
    const content = this.configContainer?.querySelector(".inline-drawer-content");
    if (toggle && content && window.getComputedStyle(content).display === "none") {
      toggle.click();
    }
    this.configContainer?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  openLargeEditor(opts) {
    this.activeEditorSave = opts.onSave;
    this.editorTitleEl.textContent = opts.title;
    this.editorDescEl.textContent = opts.description ?? "";
    this.editorDescEl.classList.toggle("yc-hidden", !opts.description);
    this.editorTextareaEl.value = opts.value;
    this.editorTextareaEl.placeholder = opts.placeholder ?? "";
    this.editorTextareaEl.classList.toggle("yc-mono", Boolean(opts.monospace));
    const chips = opts.chips ?? [];
    if (chips.length > 0) {
      this.editorToolbarEl.classList.remove("yc-hidden");
      this.editorToolbarEl.innerHTML = `<span class="yc-modal-toolbar-label">\u63D2\u5165\u53D8\u91CF\uFF1A</span>` + chips.map((c) => `<button type="button" class="yc-chip" data-insert="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("");
    } else {
      this.editorToolbarEl.classList.add("yc-hidden");
      this.editorToolbarEl.innerHTML = "";
    }
    this.updateEditorStats();
    this.editorModalEl.classList.remove("yc-hidden");
    window.setTimeout(() => {
      this.editorTextareaEl.focus();
      this.editorTextareaEl.scrollTop = 0;
      this.editorTextareaEl.setSelectionRange(0, 0);
    }, 0);
  }
  closeLargeEditor(commit) {
    if (commit && this.activeEditorSave) {
      this.activeEditorSave(this.editorTextareaEl.value);
    }
    this.activeEditorSave = null;
    this.editorModalEl.classList.add("yc-hidden");
  }
  updateEditorStats() {
    const val = this.editorTextareaEl.value;
    const lines = val ? val.split("\n").length : 0;
    this.editorStatsEl.textContent = `${val.length} \u5B57\u7B26 \xB7 ${lines} \u884C \xB7 ~${estimateTokensRough(val)} tokens`;
  }
  insertAtEditorCursor(snippet) {
    const el = this.editorTextareaEl;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, start) + snippet + el.value.slice(end);
    const nextPos = start + snippet.length;
    el.focus();
    el.setSelectionRange(nextPos, nextPos);
    this.updateEditorStats();
  }
  // ==================== Mount Floating Panel & Modal ====================
  mountFloatingRoot() {
    const root = document.createElement("div");
    root.id = "yc-root";
    root.innerHTML = `
      <button id="yc-launcher" type="button" title="\u6253\u5F00 YamadaCoop \u81EA\u52A8\u4EE3\u73A9\u9762\u677F" data-busy="false">
        <span class="yc-dot"></span>
        <span>YamadaCoop</span>
      </button>

      <div id="yc-panel" class="yc-hidden" role="dialog" aria-label="YamadaCoop">
        <div class="yc-header">
          <div class="yc-brand">
            <div class="yc-title-row">
              <span class="yc-title">YamadaCoop</span>
              <span id="yc-mode-badge" class="yc-mode-badge" data-mode="ai">AI</span>
              <span id="yc-status-badge" class="yc-badge" data-state="idle">\u5C31\u7EEA</span>
              <span id="yc-timer" class="yc-timer yc-hidden">00:00</span>
            </div>
            <div id="yc-subtitle" class="yc-subtitle">\u672A\u6253\u5F00\u89D2\u8272\u804A\u5929</div>
          </div>
          <div class="yc-row-gap">
            <button id="yc-open-global-btn" class="yc-btn yc-btn-sm" type="button" title="\u524D\u5F80\u9152\u9986\u6269\u5C55\u680F\u914D\u7F6E\u5168\u5C40 API \u4E0E\u9AA8\u67B6\u6A21\u677F">\u2699 \u5168\u5C40</button>
            <button id="yc-close-btn" class="yc-icon-btn" type="button" title="\u6536\u8D77\u9762\u677F">\xD7</button>
          </div>
        </div>

        <div class="yc-tabs" style="padding: 0 14px;">
          <button class="yc-tab yc-active" type="button" data-yc-rtab="run">\u8FD0\u884C</button>
          <button class="yc-tab" type="button" data-yc-rtab="action">\u884C\u52A8\u914D\u7F6E</button>
          <button class="yc-tab" type="button" data-yc-rtab="suite">\u5267\u672C</button>
          <button class="yc-tab" type="button" data-yc-rtab="logs">\u65E5\u5FD7</button>
        </div>

        <div class="yc-body">
          <!-- Tab 1: \u8FD0\u884C -->
          <div class="yc-runner-pane yc-runner-pane-run" data-yc-rpane="run">
            <div class="yc-run-scroll">
              <!-- \u6D4B\u8BD5\u65B9\u6848\u680F -->
              <div class="yc-row-gap">
                <select id="yc-profile-select" class="yc-select" style="flex:1; height:28px; font-size:12px;" title="\u5207\u6362\u672C\u804A\u5929\u7684\u6D4B\u8BD5\u65B9\u6848\uFF08\u4E0D\u5F71\u54CD\u5168\u5C40 API\uFF09">
                  <option value="">\uFF08\u5F53\u524D\u804A\u5929\u81EA\u5B9A\u4E49\u914D\u7F6E\uFF09</option>
                </select>
                <button id="yc-profile-save-btn" class="yc-btn yc-btn-sm" type="button" title="\u4FDD\u5B58\u5F53\u524D\u804A\u5929\u7684\u5168\u90E8\u6D4B\u8BD5\u914D\u7F6E\u4E3A\u65B9\u6848">\u4FDD\u5B58</button>
                <button id="yc-profile-del-btn" class="yc-btn yc-btn-sm yc-btn-danger" type="button" title="\u5220\u9664\u9009\u4E2D\u7684\u6D4B\u8BD5\u65B9\u6848" disabled>\u5220</button>
              </div>

              <!-- \u9876\u7EA7\u884C\u52A8\u65B9\u5F0F\u5207\u6362 -->
              <div class="yc-segmented" role="tablist" aria-label="\u884C\u52A8\u65B9\u5F0F">
                <button id="yc-seg-ai" class="yc-seg-btn yc-active" type="button" data-action-mode="ai">AI \u751F\u6210</button>
                <button id="yc-seg-option" class="yc-seg-btn" type="button" data-action-mode="option">\u9009\u9879\u76F4\u9009</button>
              </div>

              <!-- AI \u6A21\u5F0F\u4E3B\u533A -->
              <div id="yc-run-ai-block" class="yc-field">
                <label class="yc-label" for="yc-task-input">
                  <span>\u672C\u6B21\u4EFB\u52A1\u76EE\u6807</span>
                  <span class="yc-label-actions">
                    <button type="button" class="yc-expand-btn" data-expand="task">\u2922 \u653E\u5927\u7F16\u8F91</button>
                  </span>
                </label>
                <textarea id="yc-task-input" class="yc-textarea" rows="4" placeholder="\u4F8B\u5982\uFF1A\u6D4B\u8BD5\u4E3B\u7EBF\u5206\u652F\uFF0C\u59CB\u7EC8\u9009\u62E9\u5584\u610F\u4E14\u63A8\u52A8\u8C03\u67E5\u7684\u884C\u52A8\uFF0C\u76F4\u5230\u4E8B\u4EF6\u8FBE\u6210\u7ED3\u5C40\u2026"></textarea>
              </div>

              <!-- \u9009\u9879\u76F4\u9009\u6A21\u5F0F\u4E3B\u533A -->
              <div id="yc-run-option-block" class="yc-field yc-hidden" style="gap: 8px;">
                <div class="yc-option-card">
                  <div class="yc-option-card-head">
                    <span class="yc-option-card-title">\u6B63\u5219\u9009\u9879\u76F4\u9009\uFF08\u8DF3\u8FC7 AI \u89C4\u5212\uFF09</span>
                    <button id="yc-jump-option-cfg" class="yc-btn yc-btn-sm" type="button">\u914D\u7F6E\u89C4\u5219 \u2192</button>
                  </div>
                  <div id="yc-option-summary-meta" class="yc-option-card-meta">\u7B56\u7565\uFF1A\u968F\u673A\u9009\u62E9 \xB7 \u6B63\u5728\u68C0\u6D4B\u6700\u65B0\u56DE\u590D\u2026</div>
                </div>
                <label class="yc-check">
                  <input id="yc-run-fallback-check" type="checkbox" />
                  <span>\u672A\u547D\u4E2D\u9009\u9879\u65F6\u56DE\u9000\u81F3 AI \u751F\u6210\uFF08\u4E0D\u52FE\u9009\u5219\u76F4\u63A5\u6682\u505C\uFF09</span>
                </label>
                <div id="yc-run-fallback-task-wrap" class="yc-field yc-hidden">
                  <label class="yc-label" for="yc-fallback-task-input">
                    <span>\u56DE\u9000 AI \u4EFB\u52A1\u76EE\u6807</span>
                    <span class="yc-label-actions">
                      <button type="button" class="yc-expand-btn" data-expand="task">\u2922 \u653E\u5927\u7F16\u8F91</button>
                    </span>
                  </label>
                  <textarea id="yc-fallback-task-input" class="yc-textarea" rows="3" placeholder="\u4EC5\u5F53\u672C\u8F6E\u672A\u5339\u914D\u5230\u4EFB\u4F55\u9009\u9879\u65F6\uFF0C\u7531 AI \u6309\u6B64\u76EE\u6807\u751F\u6210\u73A9\u5BB6\u884C\u52A8\u2026"></textarea>
                </div>
              </div>

              <!-- \u8F6E\u6570\u63A7\u5236 -->
              <div class="yc-action-row">
                <label class="yc-rounds-wrap" for="yc-rounds-input">
                  <span>\u8BA1\u5212\u8F6E\u6570</span>
                  <input id="yc-rounds-input" class="yc-input yc-rounds-input" type="number" min="1" max="500" value="10" />
                </label>
                <div class="yc-chips">
                  <button class="yc-chip" type="button" data-yc-rounds="10">10\u8F6E</button>
                  <button class="yc-chip" type="button" data-yc-rounds="30">30\u8F6E</button>
                  <button class="yc-chip" type="button" data-yc-rounds="100">100\u8F6E</button>
                </div>
              </div>

              <!-- \u7EDF\u4E00\u505C\u6B62\u5B88\u536B -->
              <details id="yc-stop-guard-details" class="yc-collapse">
                <summary>
                  <span class="yc-collapse-title">\u505C\u6B62\u5B88\u536B</span>
                  <span id="yc-stop-guard-summary" class="yc-collapse-summary">AI\u81EA\u505C</span>
                </summary>
                <div class="yc-collapse-body">
                  <label id="yc-enable-ai-stop-row" class="yc-check">
                    <input id="yc-enable-ai-stop-check" type="checkbox" checked />
                    <span>\u5141\u8BB8 AI \u4E3B\u52A8\u5224\u5B9A\u505C\u6B62\uFF08\u8F93\u51FA [YAMADA_STOP: \u539F\u56E0]\uFF09</span>
                  </label>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-stop-regex-input">\u56DE\u590D\u505C\u6B62\u6B63\u5219\uFF08\u5339\u914D\u89D2\u8272\u56DE\u590D\u5373\u505C\uFF09</label>
                    <input id="yc-stop-regex-input" class="yc-input" type="text" placeholder="\u4F8B\u5982\uFF1A\u7ED3\u5C40\u8FBE\u6210|\u4EFB\u52A1\u5B8C\u6210|THE END" />
                  </div>
                  <div class="yc-grid-2">
                    <div class="yc-field">
                      <label class="yc-label" for="yc-var-stop-input">MVU \u53D8\u91CF\u505C\u6B62\u8868\u8FBE\u5F0F</label>
                      <input id="yc-var-stop-input" class="yc-input" type="text" placeholder="\u5982\uFF1A\u597D\u611F\u5EA6 >= 80" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-stall-limit-input">\u53D8\u91CF\u65E0\u53D8\u5316\u6682\u505C\u8F6E\u6570</label>
                      <input id="yc-stall-limit-input" class="yc-input" type="number" min="0" max="50" value="0" title="0 \u8868\u793A\u5173\u95ED" />
                    </div>
                  </div>
                  <div id="yc-pure-opt-varpath-wrap" class="yc-field yc-hidden">
                    <label class="yc-label" for="yc-pure-opt-varpath-input">\u505C\u6EDE\u68C0\u6D4B\u53D8\u91CF\u8DEF\u5F84\uFF08\u9017\u53F7\u6216\u6362\u884C\u5206\u9694\uFF09</label>
                    <input id="yc-pure-opt-varpath-input" class="yc-input" type="text" placeholder="\u4F8B\u5982\uFF1A\u5F53\u524D\u9636\u6BB5, \u4EFB\u52A1\u8FDB\u5EA6" />
                  </div>
                </div>
              </details>

              <!-- \u624B\u52A8\u5355\u8F6E\u53D1\u9001 -->
              <div class="yc-row-gap">
                <input id="yc-manual-input" class="yc-input" type="text" style="flex:1; height:30px;" placeholder="\u624B\u52A8\u5355\u8F6E\u884C\u52A8\uFF08Ctrl+Enter \u76F4\u63A5\u53D1\u9001\uFF09\u2026" />
                <button id="yc-manual-send-btn" class="yc-btn" type="button" style="height:30px;">\u53D1\u9001</button>
              </div>
            </div>

            <!-- \u5E95\u90E8\u56FA\u5B9A\u64CD\u4F5C\u680F -->
            <div class="yc-run-footer">
              <div id="yc-status-bar" class="yc-status-bar" data-error="false">\u5C31\u7EEA</div>
              <div class="yc-action-row">
                <button id="yc-dryrun-btn" class="yc-btn" type="button" title="\u9884\u89C8\u5C06\u53D1\u9001\u7ED9 AI \u7684\u5B8C\u6574 Prompt">\u9884\u89C8 Prompt</button>
                <div class="yc-btn-group">
                  <button id="yc-stop-btn" class="yc-btn yc-btn-danger" type="button" disabled>\u505C\u6B62</button>
                  <button id="yc-start-btn" class="yc-btn yc-btn-primary" type="button">\u5F00\u59CB\u4EFB\u52A1</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Tab 2: \u884C\u52A8\u914D\u7F6E -->
          <div class="yc-runner-pane yc-hidden" data-yc-rpane="action">
            <!-- \u5206\u533A A\uFF1A\u9009\u9879\u76F4\u9009\u89C4\u5219\u4E0E\u5B9E\u65F6\u9884\u89C8\uFF08\u4EC5\u5728 option \u6A21\u5F0F\u663E\u793A\uFF09 -->
            <div id="yc-action-option-section" class="yc-section yc-hidden" style="padding-top: 2px;">
              <div class="yc-section-head">
                <h4 class="yc-section-title">\u9009\u9879\u76F4\u9009\u89C4\u5219\u4E0E\u5B9E\u65F6\u9884\u89C8</h4>
                <span id="yc-opt-preview-badge" class="yc-badge">\u672A\u68C0\u6D4B</span>
              </div>
              <div class="yc-field">
                <label class="yc-label" for="yc-opt-block-input">\u5757\u5B9A\u4F4D\u6B63\u5219\uFF08\u6709\u6355\u83B7\u7EC4\u53D6\u7B2C 1 \u7EC4\uFF09</label>
                <input id="yc-opt-block-input" class="yc-input" type="text" placeholder="<options>([\\s\\S]*?)</options>" />
              </div>
              <div class="yc-field">
                <label class="yc-label" for="yc-opt-item-input">\u9009\u9879\u884C\u6B63\u5219\uFF08\u9010\u9879\u63D0\u53D6\u6587\u672C\uFF09</label>
                <input id="yc-opt-item-input" class="yc-input" type="text" placeholder="^\\s*\\d+[\\.\u3001\\)]\\s*(.+)$" />
              </div>
              <div class="yc-grid-2">
                <div class="yc-field">
                  <label class="yc-label" for="yc-opt-mode-select">\u9009\u62E9\u7B56\u7565</label>
                  <select id="yc-opt-mode-select" class="yc-select">
                    <option value="random">\u968F\u673A\u9009\u62E9</option>
                    <option value="fixed">\u56FA\u5B9A\u9009\u62E9\u7B2C N \u9879</option>
                    <option value="cycle">\u4F9D\u6B21\u8F6E\u6362\uFF081\u21922\u2192\u2026\uFF09</option>
                  </select>
                </div>
                <div id="yc-opt-fixed-wrap" class="yc-field yc-hidden">
                  <label class="yc-label" for="yc-opt-fixed-input">\u56FA\u5B9A\u5E8F\u53F7\uFF08\u4ECE 1 \u5F00\u59CB\uFF09</label>
                  <input id="yc-opt-fixed-input" class="yc-input" type="number" min="1" max="50" value="1" />
                </div>
              </div>
              <label class="yc-check">
                <input id="yc-action-fallback-check" type="checkbox" />
                <span>\u672A\u547D\u4E2D\u9009\u9879\u65F6\u56DE\u9000\u81F3 AI \u751F\u6210</span>
              </label>
              <div class="yc-regex-preview-box">
                <div class="yc-box-head">
                  <span>\u6700\u65B0\u89D2\u8272\u56DE\u590D\u89E3\u6790\u7ED3\u679C</span>
                  <button id="yc-opt-refresh-btn" class="yc-btn yc-btn-sm" type="button">\u5237\u65B0</button>
                </div>
                <div id="yc-opt-preview-list" class="yc-regex-preview-list"></div>
              </div>
            </div>

            <!-- \u5206\u533A B\uFF1AAI \u51B3\u7B56\u4E0A\u4E0B\u6587\u4E0E\u8D44\u6599\uFF08AI \u6A21\u5F0F\u76F4\u63A5\u5C55\u5F00\uFF1B\u6DF7\u5408\u6A21\u5F0F\u6298\u53E0\uFF1B\u7EAF\u76F4\u9009\u6A21\u5F0F\u9690\u85CF\uFF09 -->
            <div id="yc-action-ai-wrapper">
              <div id="yc-action-ai-direct"></div>
              <details id="yc-action-ai-collapse" class="yc-collapse yc-hidden">
                <summary>
                  <span class="yc-collapse-title">\u56DE\u9000 AI \u51B3\u7B56\u4E0A\u4E0B\u6587\u4E0E\u8D44\u6599</span>
                  <span class="yc-collapse-summary">\u4EC5\u672A\u547D\u4E2D\u9009\u9879\u65F6\u4F7F\u7528</span>
                </summary>
                <div id="yc-action-ai-collapse-body" class="yc-collapse-body"></div>
              </details>

              <div id="yc-action-ai-content">
                <!-- B1: \u626E\u6F14\u6307\u5357\u4E0E\u4EBA\u8BBE -->
                <div class="yc-section">
                  <div class="yc-section-head">
                    <h4 class="yc-section-title">\u73A9\u5BB6\u626E\u6F14\u6307\u5357\u4E0E\u4EBA\u8BBE\u6CE8\u5165</h4>
                    <button id="yc-edit-skeleton-btn" class="yc-btn yc-btn-sm" type="button" title="\u524D\u5F80\u9152\u9986\u6269\u5C55\u680F\u7F16\u8F91\u5168\u5C40 Prompt \u9AA8\u67B6">\u9AA8\u67B6\u6A21\u677F \u2192</button>
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-global-rules-input">
                      <span>\u73A9\u5BB6\u626E\u6F14\u6307\u5357\u4E0E\u8F93\u51FA\u7EA6\u675F\uFF08\u957F\u671F\u98CE\u683C\u3001\u5B57\u6570\u9650\u5236\u7B49\uFF09</span>
                      <span class="yc-label-actions">
                        <button type="button" class="yc-expand-btn" data-expand="globalRules">\u2922 \u653E\u5927\u7F16\u8F91</button>
                      </span>
                    </label>
                    <textarea id="yc-global-rules-input" class="yc-textarea" rows="3" placeholder="\u4F8B\u5982\uFF1A\u59CB\u7EC8\u4EE5\u51B7\u9759\u514B\u5236\u7684\u53E3\u543B\u884C\u52A8\uFF1B\u6BCF\u6B21\u56DE\u590D\u63A7\u5236\u5728 80 \u5B57\u4EE5\u5185\uFF1B\u4E0D\u4EE3\u66FF NPC \u53D1\u8A00\u2026"></textarea>
                  </div>
                  <label class="yc-check">
                    <input id="yc-include-persona-check" type="checkbox" checked />
                    <span>\u6CE8\u5165\u73A9\u5BB6\u89D2\u8272\u8BBE\u5B9A\uFF08\u9152\u9986\u7B11\u8138 Persona\uFF09</span>
                  </label>
                  <label class="yc-check">
                    <input id="yc-include-char-check" type="checkbox" checked />
                    <span>\u6CE8\u5165\u5F53\u524D\u89D2\u8272\u5361\u8BBE\u5B9A\uFF08\u63CF\u8FF0 / \u6027\u683C / \u573A\u666F\uFF09</span>
                  </label>
                </div>

                <!-- B2: \u5386\u53F2\u8303\u56F4\u4E0E\u6B63\u6587\u6B63\u5219\u63D0\u53D6 -->
                <div class="yc-section">
                  <div class="yc-section-head">
                    <h4 class="yc-section-title">\u5386\u53F2\u8303\u56F4\u4E0E\u6B63\u6587\u6B63\u5219\u63D0\u53D6</h4>
                    <span id="yc-regex-preview-badge" class="yc-badge">\u672A\u542F\u7528\u6B63\u5219</span>
                  </div>
                  <div class="yc-grid-2">
                    <div class="yc-field">
                      <label class="yc-label" for="yc-history-window">\u5386\u53F2\u6D88\u606F\u6761\u6570</label>
                      <input id="yc-history-window" class="yc-input" type="number" min="1" max="200" value="20" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-max-chars">\u5355\u6761\u5B57\u7B26\u4E0A\u9650\uFF080\u4E0D\u9650\uFF09</label>
                      <input id="yc-max-chars" class="yc-input" type="number" min="0" max="50000" value="0" />
                    </div>
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-role-filter">\u6D88\u606F\u89D2\u8272\u8FC7\u6EE4</label>
                    <select id="yc-role-filter" class="yc-select">
                      <option value="all">\u5168\u90E8\u6D88\u606F\uFF08\u542B\u7CFB\u7EDF\uFF09</option>
                      <option value="dialog">\u4EC5\u5BF9\u8BDD\uFF08\u73A9\u5BB6 + \u89D2\u8272\uFF09</option>
                      <option value="assistant_only">\u4EC5\u89D2\u8272\u56DE\u590D</option>
                    </select>
                  </div>
                  <label class="yc-check">
                    <input id="yc-regex-enabled" type="checkbox" />
                    <span>\u542F\u7528\u6B63\u5219\u63D0\u53D6\u6B63\u6587\uFF08\u5265\u79BB\u72B6\u6001\u680F/\u601D\u7EF4\u94FE\u7B49\u5E72\u6270\u5185\u5BB9\uFF09</span>
                  </label>
                  <div id="yc-regex-detail-wrap" class="yc-field yc-hidden" style="gap: 8px;">
                    <div class="yc-grid-2">
                      <div class="yc-field">
                        <label class="yc-label" for="yc-regex-scope">\u4F5C\u7528\u8303\u56F4</label>
                        <select id="yc-regex-scope" class="yc-select">
                          <option value="assistant_only">\u4EC5\u89D2\u8272\u56DE\u590D\uFF08\u63A8\u8350\uFF09</option>
                          <option value="all">\u5168\u90E8\u6D88\u606F</option>
                        </select>
                      </div>
                      <div class="yc-field">
                        <label class="yc-label" for="yc-regex-mode">\u63D0\u53D6\u65B9\u5F0F</label>
                        <select id="yc-regex-mode" class="yc-select">
                          <option value="group1">\u4F18\u5148\u7B2C 1 \u6355\u83B7\u7EC4</option>
                          <option value="full_match">\u5B8C\u6574\u5339\u914D\u6587\u672C</option>
                        </select>
                      </div>
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-regex-pattern">\u63D0\u53D6\u6B63\u5219</label>
                      <input id="yc-regex-pattern" class="yc-input" type="text" placeholder="\u4F8B\u5982\uFF1A<content>([\\s\\S]*?)</content>" />
                    </div>
                    <div class="yc-grid-2">
                      <div class="yc-field">
                        <label class="yc-label" for="yc-regex-flags">Flags</label>
                        <input id="yc-regex-flags" class="yc-input" type="text" value="gs" />
                      </div>
                      <div class="yc-field">
                        <label class="yc-label" for="yc-regex-nomatch">\u672A\u547D\u4E2D\u65F6</label>
                        <select id="yc-regex-nomatch" class="yc-select">
                          <option value="fallback_original">\u4FDD\u7559\u539F\u6587</option>
                          <option value="skip_message">\u8DF3\u8FC7\u8BE5\u6761\u6D88\u606F</option>
                        </select>
                      </div>
                    </div>
                    <div class="yc-regex-preview-box">
                      <div class="yc-box-head">
                        <span>\u6700\u8FD1\u6D88\u606F\u63D0\u53D6\u9884\u89C8</span>
                        <button id="yc-regex-refresh-btn" class="yc-btn yc-btn-sm" type="button">\u5237\u65B0</button>
                      </div>
                      <div id="yc-regex-preview-list" class="yc-regex-preview-list"></div>
                    </div>
                  </div>
                </div>

                <!-- B3: \u53EF\u89C1\u4E16\u754C\u4E66\u6761\u76EE -->
                <div class="yc-section">
                  <div class="yc-section-head">
                    <h4 class="yc-section-title">\u53EF\u89C1\u4E16\u754C\u4E66\u6761\u76EE</h4>
                    <span id="yc-wb-summary" class="yc-badge">\u5DF2\u9009 0 \u6761</span>
                  </div>
                  <p class="yc-hint">\u52FE\u9009\u6761\u76EE\u4EC5\u5BF9\u5F53\u524D\u804A\u5929\u751F\u6548\uFF1BAI \u5C06\u76F4\u63A5\u770B\u5230\u52FE\u9009\u7684\u6761\u76EE\u5185\u5BB9\u3002</p>
                  <div class="yc-row-gap">
                    <select id="yc-wb-select" class="yc-select" style="flex:1;">
                      <option value="">\uFF08\u9009\u62E9\u4E16\u754C\u4E66\uFF09</option>
                    </select>
                    <button id="yc-wb-refresh-btn" class="yc-btn yc-btn-sm" type="button">\u5237\u65B0</button>
                  </div>
                  <div class="yc-row-gap">
                    <input id="yc-wb-search" class="yc-input" type="text" style="flex:1; height:28px;" placeholder="\u641C\u7D22\u6761\u76EE\u540D\u79F0\u6216\u5173\u952E\u8BCD\u2026" />
                    <button id="yc-wb-select-all" class="yc-btn yc-btn-sm" type="button">\u5168\u9009</button>
                    <button id="yc-wb-clear-book" class="yc-btn yc-btn-sm" type="button">\u6E05\u672C\u4E66</button>
                    <button id="yc-wb-clear-all" class="yc-btn yc-btn-sm" type="button">\u6E05\u5168\u90E8</button>
                  </div>
                  <div id="yc-wb-list" class="yc-entry-list">
                    <div class="yc-empty">\u8BF7\u5148\u5728\u4E0A\u65B9\u9009\u62E9\u4E00\u672C\u4E16\u754C\u4E66</div>
                  </div>
                  <label class="yc-check">
                    <input id="yc-include-lore-meta" type="checkbox" checked />
                    <span>\u9644\u5E26\u6761\u76EE\u5143\u4FE1\u606F\uFF08\u89E6\u53D1\u65B9\u5F0F / \u4E3B\u526F\u6FC0\u6D3B\u8BCD / \u6982\u7387\uFF09</span>
                  </label>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-lore-budget">\u4E16\u754C\u4E66\u6CE8\u5165\u5B57\u7B26\u4E0A\u9650</label>
                    <input id="yc-lore-budget" class="yc-input" type="number" min="500" max="100000" value="12000" />
                  </div>
                </div>

                <!-- B4: MVU \u53D8\u91CF\u6CE8\u5165 -->
                <div class="yc-section">
                  <div class="yc-section-head">
                    <h4 class="yc-section-title">MVU \u53D8\u91CF\u6CE8\u5165\u4E0E\u76D1\u6D4B</h4>
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-var-paths">\u53D8\u91CF\u8DEF\u5F84\uFF08\u6BCF\u884C\u4E00\u6761\u6216\u9017\u53F7\u5206\u9694\uFF0C\u652F\u6301\u70B9\u8DEF\u5F84\uFF09</label>
                    <textarea id="yc-var-paths" class="yc-textarea" rows="2" placeholder="\u4F8B\u5982\uFF1A
\u4E16\u754C.\u5F53\u524D\u65F6\u95F4
\u597D\u611F\u5EA6.\u89D2\u8272A"></textarea>
                  </div>
                  <div id="yc-var-preview-hint" class="yc-hint">\u672A\u914D\u7F6E\u53D8\u91CF\u8DEF\u5F84</div>
                </div>
              </div>
            </div>
          </div>

          <!-- Tab 3: \u5267\u672C\uFF08\u58F0\u660E\u5F0F\u591A\u5206\u652F\u81EA\u52A8\u8DD1\u6D4B\uFF09 -->
          <div class="yc-runner-pane yc-hidden" data-yc-rpane="suite">
            <div class="yc-row-between">
              <div class="yc-row-gap">
                <button id="yc-suite-import-btn" class="yc-btn yc-btn-sm" type="button">\u5BFC\u5165 YAML/JSON</button>
                <button id="yc-suite-example-btn" class="yc-btn yc-btn-sm" type="button">\u52A0\u8F7D\u793A\u4F8B</button>
                <input id="yc-suite-file-input" type="file" accept=".yaml,.yml,.json,application/json,text/yaml" class="yc-hidden" />
              </div>
              <button type="button" class="yc-expand-btn" data-expand="suiteScript">\u2922 \u653E\u5927\u7F16\u8F91</button>
            </div>

            <div class="yc-field">
              <textarea id="yc-suite-script-input" class="yc-textarea yc-code-textarea" rows="7" placeholder="\u7C98\u8D34\u6216\u5BFC\u5165 YAML / JSON \u6D4B\u8BD5\u5267\u672C\uFF08\u652F\u6301 defaults \u6A21\u677F\u8986\u76D6\u3001send\u3001run\u3001checkpoint\u3001branch \u539F\u751F\u5206\u652F\u4E0E assert\uFF09\u2026"></textarea>
              <div id="yc-suite-validation" class="yc-hint">\u5C1A\u672A\u52A0\u8F7D\u5267\u672C</div>
            </div>

            <label class="yc-check">
              <input id="yc-suite-intercept-alerts" type="checkbox" checked />
              <span>\u6302\u673A\u65F6\u81EA\u52A8\u62E6\u622A window.alert() \u5E76\u5199\u5165\u65E5\u5FD7\uFF08\u9632\u5F39\u7A97\u963B\u585E\uFF09</span>
            </label>

            <div class="yc-action-row">
              <div id="yc-suite-status" class="yc-hint" style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">\u5C31\u7EEA</div>
              <div class="yc-btn-group">
                <button id="yc-suite-stop-btn" class="yc-btn yc-btn-danger" type="button" disabled>\u505C\u6B62</button>
                <button id="yc-suite-start-btn" class="yc-btn yc-btn-primary" type="button">\u5F00\u59CB\u5267\u672C</button>
              </div>
            </div>

            <div id="yc-suite-results" class="yc-suite-results"></div>
          </div>

          <!-- Tab 4: \u65E5\u5FD7 -->
          <div class="yc-runner-pane yc-hidden" data-yc-rpane="logs" style="overflow: hidden;">
            <div class="yc-row-between">
              <span id="yc-log-count" class="yc-badge">0 \u6761\u8BB0\u5F55</span>
              <div class="yc-row-gap">
                <button id="yc-log-copy-btn" class="yc-btn yc-btn-sm" type="button">\u590D\u5236\u65E5\u5FD7</button>
                <button id="yc-log-clear-btn" class="yc-btn yc-btn-sm" type="button">\u6E05\u7A7A</button>
              </div>
            </div>
            <div id="yc-log-list" class="yc-log-list">
              <div class="yc-empty">\u6682\u65E0\u8FD0\u884C\u65E5\u5FD7</div>
            </div>
          </div>
        </div>

        <!-- Dry-Run \u9884\u89C8\u6D6E\u5C42 -->
        <div id="yc-dryrun-overlay" class="yc-dryrun-overlay yc-hidden">
          <div class="yc-header">
            <span class="yc-title">Prompt Dry-Run \u9884\u89C8</span>
            <button id="yc-dryrun-close-btn" class="yc-btn yc-btn-sm" type="button">\u5173\u95ED</button>
          </div>
          <div id="yc-dryrun-stats" class="yc-dryrun-stats"></div>
          <div id="yc-dryrun-list" class="yc-dryrun-list"></div>
        </div>
      </div>

      <!-- \u5C45\u4E2D\u5927\u7A97\u53E3\u7F16\u8F91\u5668 Modal -->
      <div id="yc-editor-modal" class="yc-hidden" role="dialog" aria-modal="true" aria-label="\u5927\u7A97\u53E3\u6587\u672C\u7F16\u8F91\u5668">
        <div class="yc-modal-dialog">
          <div class="yc-modal-head">
            <div class="yc-modal-title-wrap">
              <div id="yc-editor-title" class="yc-modal-title">\u7F16\u8F91\u5185\u5BB9</div>
              <div id="yc-editor-desc" class="yc-modal-desc yc-hidden"></div>
            </div>
            <button id="yc-editor-close-x" class="yc-icon-btn" type="button" title="\u53D6\u6D88\u5E76\u5173\u95ED (Esc)">\xD7</button>
          </div>
          <div id="yc-editor-toolbar" class="yc-modal-toolbar yc-hidden"></div>
          <div class="yc-modal-body">
            <textarea id="yc-editor-textarea" class="yc-textarea yc-modal-textarea"></textarea>
          </div>
          <div class="yc-modal-footer">
            <span id="yc-editor-stats" class="yc-modal-stats">0 \u5B57\u7B26 \xB7 0 \u884C \xB7 ~0 tokens</span>
            <div class="yc-btn-group">
              <button id="yc-editor-cancel-btn" class="yc-btn" type="button">\u53D6\u6D88 (Esc)</button>
              <button id="yc-editor-save-btn" class="yc-btn yc-btn-primary" type="button">\u4FDD\u5B58\u5E76\u5173\u95ED (Ctrl+Enter)</button>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(root);
    this.root = root;
    this.bindFloatingRefs(root);
    this.bindFloatingListeners(root);
  }
  bindFloatingRefs(root) {
    const q = (sel) => root.querySelector(sel);
    this.launcherBtn = q("#yc-launcher");
    this.panelEl = q("#yc-panel");
    this.modeBadgeEl = q("#yc-mode-badge");
    this.badgeEl = q("#yc-status-badge");
    this.timerEl = q("#yc-timer");
    this.subtitleEl = q("#yc-subtitle");
    this.statusBarEl = q("#yc-status-bar");
    this.profileSelect = q("#yc-profile-select");
    this.saveProfileBtn = q("#yc-profile-save-btn");
    this.deleteProfileBtn = q("#yc-profile-del-btn");
    this.segAiBtn = q("#yc-seg-ai");
    this.segOptionBtn = q("#yc-seg-option");
    this.runAiBlock = q("#yc-run-ai-block");
    this.taskInput = q("#yc-task-input");
    this.runOptionBlock = q("#yc-run-option-block");
    this.optionSummaryMetaEl = q("#yc-option-summary-meta");
    this.runFallbackCheck = q("#yc-run-fallback-check");
    this.runFallbackTaskWrap = q("#yc-run-fallback-task-wrap");
    this.fallbackTaskInput = q("#yc-fallback-task-input");
    this.roundsInput = q("#yc-rounds-input");
    this.stopGuardSummaryEl = q("#yc-stop-guard-summary");
    this.enableAiStopRow = q("#yc-enable-ai-stop-row");
    this.enableAiStopCheck = q("#yc-enable-ai-stop-check");
    this.stopRegexInput = q("#yc-stop-regex-input");
    this.varStopExprInput = q("#yc-var-stop-input");
    this.stallLimitInput = q("#yc-stall-limit-input");
    this.pureOptionVarPathWrap = q("#yc-pure-opt-varpath-wrap");
    this.pureOptionVarPathInput = q("#yc-pure-opt-varpath-input");
    this.manualInput = q("#yc-manual-input");
    this.manualSendBtn = q("#yc-manual-send-btn");
    this.dryRunBtn = q("#yc-dryrun-btn");
    this.startBtn = q("#yc-start-btn");
    this.stopBtn = q("#yc-stop-btn");
    this.actionOptionSection = q("#yc-action-option-section");
    this.optBlockPatternInput = q("#yc-opt-block-input");
    this.optItemPatternInput = q("#yc-opt-item-input");
    this.optSelectModeSelect = q("#yc-opt-mode-select");
    this.optFixedIndexWrap = q("#yc-opt-fixed-wrap");
    this.optFixedIndexInput = q("#yc-opt-fixed-input");
    this.actionFallbackCheck = q("#yc-action-fallback-check");
    this.optPreviewBadgeEl = q("#yc-opt-preview-badge");
    this.optPreviewListEl = q("#yc-opt-preview-list");
    this.actionAiWrapper = q("#yc-action-ai-wrapper");
    this.actionAiCollapse = q("#yc-action-ai-collapse");
    this.actionAiDirectHost = q("#yc-action-ai-direct");
    this.actionAiCollapseBody = q("#yc-action-ai-collapse-body");
    this.actionAiContent = q("#yc-action-ai-content");
    this.globalRulesInput = q("#yc-global-rules-input");
    this.includePersonaCheck = q("#yc-include-persona-check");
    this.includeCharCardCheck = q("#yc-include-char-check");
    this.historyWindowInput = q("#yc-history-window");
    this.maxCharsInput = q("#yc-max-chars");
    this.roleFilterSelect = q("#yc-role-filter");
    this.regexEnabledCheck = q("#yc-regex-enabled");
    this.regexDetailWrap = q("#yc-regex-detail-wrap");
    this.regexScopeSelect = q("#yc-regex-scope");
    this.regexModeSelect = q("#yc-regex-mode");
    this.regexPatternInput = q("#yc-regex-pattern");
    this.regexFlagsInput = q("#yc-regex-flags");
    this.regexNoMatchSelect = q("#yc-regex-nomatch");
    this.regexPreviewBadgeEl = q("#yc-regex-preview-badge");
    this.regexPreviewListEl = q("#yc-regex-preview-list");
    this.wbSelect = q("#yc-wb-select");
    this.wbSearchInput = q("#yc-wb-search");
    this.wbListEl = q("#yc-wb-list");
    this.wbSummaryEl = q("#yc-wb-summary");
    this.includeLoreMetaCheck = q("#yc-include-lore-meta");
    this.loreBudgetInput = q("#yc-lore-budget");
    this.varPathsInput = q("#yc-var-paths");
    this.varPreviewHintEl = q("#yc-var-preview-hint");
    this.logCountBadgeEl = q("#yc-log-count");
    this.logListEl = q("#yc-log-list");
    this.suiteFileInput = q("#yc-suite-file-input");
    this.suiteScriptInput = q("#yc-suite-script-input");
    this.suiteValidationEl = q("#yc-suite-validation");
    this.suiteInterceptAlertsCheck = q("#yc-suite-intercept-alerts");
    this.suiteStartBtn = q("#yc-suite-start-btn");
    this.suiteStopBtn = q("#yc-suite-stop-btn");
    this.suiteStatusEl = q("#yc-suite-status");
    this.suiteResultsEl = q("#yc-suite-results");
    this.dryRunOverlayEl = q("#yc-dryrun-overlay");
    this.dryRunStatsEl = q("#yc-dryrun-stats");
    this.dryRunListEl = q("#yc-dryrun-list");
    this.editorModalEl = q("#yc-editor-modal");
    this.editorTitleEl = q("#yc-editor-title");
    this.editorDescEl = q("#yc-editor-desc");
    this.editorToolbarEl = q("#yc-editor-toolbar");
    this.editorTextareaEl = q("#yc-editor-textarea");
    this.editorStatsEl = q("#yc-editor-stats");
  }
  bindFloatingListeners(root) {
    this.launcherBtn.addEventListener("click", () => {
      if (this.isOpen) this.close();
      else this.open();
    });
    root.querySelector("#yc-close-btn").addEventListener("click", () => this.close());
    root.querySelector("#yc-open-global-btn").addEventListener("click", () => this.openConfig("engine"));
    root.querySelectorAll("[data-yc-rtab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.ycRtab;
        this.switchRunnerTab(tab);
      });
    });
    this.profileSelect.addEventListener("change", () => {
      const id = this.profileSelect.value;
      if (!id) {
        this.updateChatState({ activeProfileId: "" });
        this.deleteProfileBtn.disabled = true;
        return;
      }
      const prof = this.globalSettings.savedProfiles.find((p) => p.id === id);
      if (prof) {
        this.applySavedProfile(prof);
      }
    });
    this.saveProfileBtn.addEventListener("click", () => this.handleSaveProfile());
    this.deleteProfileBtn.addEventListener("click", () => this.handleDeleteProfile());
    const setActionMode = (mode) => {
      if (this.chatState.actionMode === mode) return;
      this.updateChatState({ actionMode: mode });
      this.syncActionModeLayout();
      this.refreshOptionAndRegexPreviews();
    };
    this.segAiBtn.addEventListener("click", () => setActionMode("ai"));
    this.segOptionBtn.addEventListener("click", () => setActionMode("option"));
    root.querySelector("#yc-jump-option-cfg").addEventListener("click", () => {
      this.switchRunnerTab("action");
    });
    const onTaskEdit = (val) => {
      this.taskInput.value = val;
      this.fallbackTaskInput.value = val;
      this.updateChatState({ task: val });
    };
    this.taskInput.addEventListener("input", () => onTaskEdit(this.taskInput.value));
    this.fallbackTaskInput.addEventListener("input", () => onTaskEdit(this.fallbackTaskInput.value));
    const onFallbackChange = (checked) => {
      this.runFallbackCheck.checked = checked;
      this.actionFallbackCheck.checked = checked;
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, fallbackToAi: checked }
      });
      this.syncActionModeLayout();
      this.renderStopGuardSummary();
    };
    this.runFallbackCheck.addEventListener("change", () => onFallbackChange(this.runFallbackCheck.checked));
    this.actionFallbackCheck.addEventListener("change", () => onFallbackChange(this.actionFallbackCheck.checked));
    this.roundsInput.addEventListener("change", () => {
      this.updateChatState({ rounds: Number(this.roundsInput.value) || 1 });
      this.roundsInput.value = String(this.chatState.rounds);
    });
    root.querySelectorAll("[data-yc-rounds]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const n = Number(chip.dataset.ycRounds) || 10;
        this.updateChatState({ rounds: n });
        this.roundsInput.value = String(this.chatState.rounds);
      });
    });
    this.enableAiStopCheck.addEventListener("change", () => {
      this.updateChatState({
        stopRules: { ...this.chatState.stopRules, enableAiStop: this.enableAiStopCheck.checked }
      });
      this.renderStopGuardSummary();
    });
    this.stopRegexInput.addEventListener("input", () => {
      this.updateChatState({
        stopRules: { ...this.chatState.stopRules, stopRegex: this.stopRegexInput.value }
      });
      this.renderStopGuardSummary();
    });
    this.varStopExprInput.addEventListener("input", () => {
      this.updateChatState({
        stopRules: { ...this.chatState.stopRules, variableStopExpr: this.varStopExprInput.value }
      });
      this.renderStopGuardSummary();
    });
    this.stallLimitInput.addEventListener("change", () => {
      this.updateChatState({
        stopRules: { ...this.chatState.stopRules, stallLimitRounds: Number(this.stallLimitInput.value) || 0 }
      });
      this.stallLimitInput.value = String(this.chatState.stopRules.stallLimitRounds);
      this.syncPureOptionVarPathVisibility();
      this.renderStopGuardSummary();
    });
    this.pureOptionVarPathInput.addEventListener("input", () => {
      const val = this.pureOptionVarPathInput.value;
      this.varPathsInput.value = val;
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, variablePaths: val }
      });
      this.renderVariablePreviewHint();
    });
    const sendManual = () => {
      const text = this.manualInput.value.trim();
      if (!text || this.runner.getSnapshot().busy) return;
      this.manualInput.value = "";
      void this.startRun(text);
    };
    this.manualSendBtn.addEventListener("click", sendManual);
    this.manualInput.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        sendManual();
      }
    });
    this.startBtn.addEventListener("click", () => void this.startRun());
    this.stopBtn.addEventListener("click", () => this.runner.stop());
    this.dryRunBtn.addEventListener("click", () => void this.handlePreviewClick());
    this.optBlockPatternInput.addEventListener("input", () => {
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, blockPattern: this.optBlockPatternInput.value }
      });
      this.schedulePreviewRefresh();
    });
    this.optItemPatternInput.addEventListener("input", () => {
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, itemPattern: this.optItemPatternInput.value }
      });
      this.schedulePreviewRefresh();
    });
    this.optSelectModeSelect.addEventListener("change", () => {
      const mode = this.optSelectModeSelect.value;
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, selectMode: mode }
      });
      this.optFixedIndexWrap.classList.toggle("yc-hidden", mode !== "fixed");
      this.renderOptionLivePreview();
    });
    this.optFixedIndexInput.addEventListener("change", () => {
      this.updateChatState({
        autoOption: { ...this.chatState.autoOption, fixedIndex: Number(this.optFixedIndexInput.value) || 1 }
      });
      this.optFixedIndexInput.value = String(this.chatState.autoOption.fixedIndex);
      this.renderOptionLivePreview();
    });
    root.querySelector("#yc-opt-refresh-btn").addEventListener("click", () => this.renderOptionLivePreview());
    root.querySelector("#yc-edit-skeleton-btn").addEventListener("click", () => this.openConfig("skeleton"));
    this.globalRulesInput.addEventListener("input", () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, globalRules: this.globalRulesInput.value }
      });
    });
    this.includePersonaCheck.addEventListener("change", () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, includePersona: this.includePersonaCheck.checked }
      });
    });
    this.includeCharCardCheck.addEventListener("change", () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, includeCharCard: this.includeCharCardCheck.checked }
      });
    });
    const updateFilter = (patch) => {
      this.updateChatState({
        aiContext: {
          ...this.chatState.aiContext,
          contextFilter: { ...this.chatState.aiContext.contextFilter, ...patch }
        }
      });
      this.schedulePreviewRefresh();
    };
    this.historyWindowInput.addEventListener("change", () => {
      updateFilter({ historyWindow: Number(this.historyWindowInput.value) || 20 });
      this.historyWindowInput.value = String(this.chatState.aiContext.contextFilter.historyWindow);
    });
    this.maxCharsInput.addEventListener("change", () => {
      updateFilter({ maxCharsPerMessage: Number(this.maxCharsInput.value) || 0 });
      this.maxCharsInput.value = String(this.chatState.aiContext.contextFilter.maxCharsPerMessage);
    });
    this.roleFilterSelect.addEventListener("change", () => {
      updateFilter({ roleFilter: this.roleFilterSelect.value });
    });
    this.regexEnabledCheck.addEventListener("change", () => {
      const enabled = this.regexEnabledCheck.checked;
      this.regexDetailWrap.classList.toggle("yc-hidden", !enabled);
      updateFilter({ regexEnabled: enabled });
    });
    this.regexScopeSelect.addEventListener("change", () => {
      updateFilter({ regexApplyScope: this.regexScopeSelect.value });
    });
    this.regexModeSelect.addEventListener("change", () => {
      updateFilter({ regexMode: this.regexModeSelect.value });
    });
    this.regexPatternInput.addEventListener("input", () => {
      updateFilter({ regexPattern: this.regexPatternInput.value });
    });
    this.regexFlagsInput.addEventListener("input", () => {
      updateFilter({ regexFlags: this.regexFlagsInput.value });
    });
    this.regexNoMatchSelect.addEventListener("change", () => {
      updateFilter({ regexNoMatch: this.regexNoMatchSelect.value });
    });
    root.querySelector("#yc-regex-refresh-btn").addEventListener("click", () => this.renderRegexLivePreview());
    this.wbSelect.addEventListener("change", () => void this.loadSelectedWorldbook(this.wbSelect.value));
    root.querySelector("#yc-wb-refresh-btn").addEventListener("click", () => void this.refreshWorldbookDropdown(true));
    this.wbSearchInput.addEventListener("input", () => {
      this.worldbookSearch = this.wbSearchInput.value.trim().toLowerCase();
      this.renderWorldbookEntries();
    });
    root.querySelector("#yc-wb-select-all").addEventListener("click", () => this.selectAllFilteredEntries());
    root.querySelector("#yc-wb-clear-book").addEventListener("click", () => this.clearCurrentBookEntries());
    root.querySelector("#yc-wb-clear-all").addEventListener("click", () => {
      this.updateChatState({ aiContext: { ...this.chatState.aiContext, selectedEntries: {} } });
      this.renderWorldbookEntries();
      this.renderWorldbookSummary();
    });
    this.includeLoreMetaCheck.addEventListener("change", () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, includeLoreMeta: this.includeLoreMetaCheck.checked }
      });
    });
    this.loreBudgetInput.addEventListener("change", () => {
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, loreBudgetChars: Number(this.loreBudgetInput.value) || 12e3 }
      });
      this.loreBudgetInput.value = String(this.chatState.aiContext.loreBudgetChars);
    });
    this.varPathsInput.addEventListener("input", () => {
      const val = this.varPathsInput.value;
      this.pureOptionVarPathInput.value = val;
      this.updateChatState({
        aiContext: { ...this.chatState.aiContext, variablePaths: val }
      });
      this.renderVariablePreviewHint();
    });
    root.querySelector("#yc-suite-import-btn").addEventListener("click", () => this.suiteFileInput.click());
    this.suiteFileInput.addEventListener("change", () => void this.handleImportSuiteFile());
    root.querySelector("#yc-suite-example-btn").addEventListener("click", () => {
      this.setSuiteScriptText(DEFAULT_SUITE_EXAMPLE_YAML);
    });
    this.suiteScriptInput.addEventListener("input", () => {
      this.saveAndValidateSuiteDraft(this.suiteScriptInput.value);
    });
    this.suiteStartBtn.addEventListener("click", () => void this.handleStartSuite());
    this.suiteStopBtn.addEventListener("click", () => this.suiteRunner.stop());
    this.suiteResultsEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-open-branch]");
      const targetChat = btn?.dataset.openBranch;
      if (targetChat) {
        void this.host.openChatByName(targetChat);
      }
    });
    root.querySelector("#yc-log-clear-btn").addEventListener("click", () => this.runner.clearLogs());
    root.querySelector("#yc-log-copy-btn").addEventListener("click", () => {
      const lines = this.runner.getLogs().map((l) => `[${formatClock(l.timestamp)}] [R${l.round}] [${l.level.toUpperCase()}] ${l.message}`);
      void navigator.clipboard?.writeText(lines.join("\n"));
    });
    root.querySelector("#yc-dryrun-close-btn").addEventListener("click", () => {
      this.dryRunOverlayEl.classList.add("yc-hidden");
    });
    root.querySelectorAll("[data-expand]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.expand;
        if (key === "task") {
          this.openLargeEditor({
            title: "\u672C\u6B21\u4EFB\u52A1\u76EE\u6807",
            description: "\u6307\u5BFC AI \u5728\u672C\u6B21\u6D4B\u8BD5\u4E2D\u91C7\u53D6\u7684\u7B56\u7565\u3001\u5206\u652F\u9009\u62E9\u503E\u5411\u6216\u9636\u6BB5\u76EE\u6807\u3002",
            value: this.chatState.task,
            placeholder: this.taskInput.placeholder,
            onSave: (next) => {
              this.taskInput.value = next;
              this.fallbackTaskInput.value = next;
              this.updateChatState({ task: next });
            }
          });
        } else if (key === "globalRules") {
          this.openLargeEditor({
            title: "\u73A9\u5BB6\u626E\u6F14\u6307\u5357\u4E0E\u8F93\u51FA\u7EA6\u675F",
            description: "\u957F\u671F\u9002\u7528\u7684\u626E\u6F14\u98CE\u683C\u3001\u5B57\u6570\u9650\u5236\u3001\u683C\u5F0F\u8981\u6C42\u6216\u884C\u4E3A\u8FB9\u754C\u3002",
            value: this.chatState.aiContext.globalRules,
            placeholder: this.globalRulesInput.placeholder,
            onSave: (next) => {
              this.globalRulesInput.value = next;
              this.updateChatState({
                aiContext: { ...this.chatState.aiContext, globalRules: next }
              });
            }
          });
        } else if (key === "suiteScript") {
          this.openLargeEditor({
            title: "\u58F0\u660E\u5F0F\u6D4B\u8BD5\u5267\u672C\uFF08YAML / JSON\uFF09",
            description: "\u652F\u6301 defaults\uFF08\u542B promptSkeleton \u8986\u76D6\uFF09\u3001send\u3001run\u3001checkpoint\u3001branch\uFF08\u539F\u751F\u5206\u652F\uFF09\u4E0E assert\u3002",
            value: this.suiteScriptInput.value,
            placeholder: this.suiteScriptInput.placeholder,
            monospace: true,
            onSave: (next) => {
              this.setSuiteScriptText(next);
            }
          });
        }
      });
    });
    this.editorTextareaEl.addEventListener("input", () => this.updateEditorStats());
    this.editorTextareaEl.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        this.closeLargeEditor(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.closeLargeEditor(false);
      }
    });
    this.editorToolbarEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-insert]");
      if (btn?.dataset.insert) {
        this.insertAtEditorCursor(btn.dataset.insert);
      }
    });
    root.querySelector("#yc-editor-save-btn").addEventListener("click", () => this.closeLargeEditor(true));
    root.querySelector("#yc-editor-cancel-btn").addEventListener("click", () => this.closeLargeEditor(false));
    root.querySelector("#yc-editor-close-x").addEventListener("click", () => this.closeLargeEditor(false));
    this.editorModalEl.addEventListener("click", (e) => {
      if (e.target === this.editorModalEl) {
        this.closeLargeEditor(false);
      }
    });
  }
  // ==================== Mount Native ST Extensions Drawer ====================
  mountSTExtensionConfig() {
    const parent = document.getElementById("extensions_settings2") ?? document.getElementById("extensions_settings");
    if (!parent) return;
    document.getElementById(EXTENSION_DRAWER_ID)?.remove();
    const wrapper = document.createElement("div");
    wrapper.id = EXTENSION_DRAWER_ID;
    wrapper.className = "extension_container";
    wrapper.innerHTML = `
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>YamadaCoop \xB7 AI \u81EA\u52A8\u4EE3\u73A9</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <div class="yc-st-config">
            <div class="yc-st-topbar">
              <div class="yc-row-gap" style="flex-wrap:wrap; gap:10px;">
                <label class="yc-check">
                  <input id="yc-st-enabled" type="checkbox" checked />
                  <span>\u542F\u7528 YamadaCoop</span>
                </label>
                <label class="yc-check">
                  <input id="yc-st-show-ball" type="checkbox" checked />
                  <span>\u663E\u793A\u60AC\u6D6E\u7403</span>
                </label>
              </div>
              <div class="yc-row-gap">
                <button id="yc-st-update-btn" class="yc-btn yc-btn-sm" type="button" title="\u62C9\u53D6 GitHub \u6700\u65B0\u7248\u672C">\u66F4\u65B0</button>
                <button id="yc-st-open-panel-btn" class="yc-btn yc-btn-sm yc-btn-primary" type="button">\u6253\u5F00\u9762\u677F</button>
              </div>
            </div>
            <div id="yc-st-update-hint" class="yc-hint yc-hidden"></div>

            <div class="yc-tabs">
              <button class="yc-tab yc-active" type="button" data-yc-ctab="engine">\u5F15\u64CE\u4E0E\u8FD0\u884C</button>
              <button class="yc-tab" type="button" data-yc-ctab="skeleton">Prompt \u9AA8\u67B6</button>
            </div>

            <!-- Config Tab 1: \u5F15\u64CE\u4E0E\u8FD0\u884C -->
            <div class="yc-config-pane" data-yc-cpane="engine">
              <div class="yc-section">
                <div class="yc-section-head">
                  <h4 class="yc-section-title">\u73A9\u5BB6\u56DE\u590D API\uFF08Planner\uFF09</h4>
                </div>
                <p class="yc-hint">\u4EC5\u7528\u4E8E\u751F\u6210\u300C\u73A9\u5BB6\u884C\u52A8\u300D\uFF1B\u89D2\u8272\u56DE\u590D\u59CB\u7EC8\u4F7F\u7528\u9152\u9986\u5F53\u524D\u8FDE\u63A5\u4E0E\u9884\u8BBE\uFF08\u88AB\u6D4B\u5BF9\u8C61\u4E0D\u88AB\u4FEE\u6539\uFF09\u3002</p>
                <div class="yc-field">
                  <label class="yc-label" for="yc-api-mode">API \u6765\u6E90</label>
                  <select id="yc-api-mode" class="yc-select">
                    <option value="tavern">\u590D\u7528\u9152\u9986\u5F53\u524D\u8FDE\u63A5\uFF08generateRaw\uFF09</option>
                    <option value="profile">\u9152\u9986 Connection Profile</option>
                    <option value="custom">\u72EC\u7ACB OpenAI \u517C\u5BB9 API</option>
                  </select>
                </div>

                <div id="yc-profile-section" class="yc-field yc-hidden">
                  <label class="yc-label" for="yc-conn-profile">Connection Profile</label>
                  <div class="yc-row-gap">
                    <select id="yc-conn-profile" class="yc-select" style="flex:1;"></select>
                    <button id="yc-refresh-profiles" class="yc-btn yc-btn-sm" type="button">\u5237\u65B0</button>
                  </div>
                </div>

                <div id="yc-custom-api-section" class="yc-field yc-hidden" style="gap: 8px;">
                  <div class="yc-field">
                    <label class="yc-label" for="yc-custom-url">API Base URL</label>
                    <input id="yc-custom-url" class="yc-input" type="text" placeholder="https://api.openai.com/v1" />
                  </div>
                  <div class="yc-grid-2">
                    <div class="yc-field">
                      <label class="yc-label" for="yc-custom-key">API Key</label>
                      <input id="yc-custom-key" class="yc-input" type="password" placeholder="sk-..." />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-custom-model">\u6A21\u578B\u540D\u79F0</label>
                      <input id="yc-custom-model" class="yc-input" type="text" placeholder="gpt-4o-mini / deepseek-chat" />
                    </div>
                  </div>
                </div>

                <div id="yc-planner-preset-wrap" class="yc-field yc-hidden" style="gap: 8px;">
                  <div id="yc-planner-preset-mode-row" class="yc-field">
                    <label class="yc-label" for="yc-planner-preset-mode">\u73A9\u5BB6\u56DE\u590D\u9884\u8BBE\u6A21\u5F0F</label>
                    <select id="yc-planner-preset-mode" class="yc-select">
                      <option value="minimal">\u6781\u7B80\u7A7A\u767D\u9884\u8BBE\uFF08\u63A8\u8350\uFF0C\u4E0D\u5E26\u89D2\u8272\u7834\u9650\u8BCD\uFF09</option>
                      <option value="existing">\u590D\u7528\u9152\u9986\u5DF2\u6709\u9884\u8BBE</option>
                    </select>
                  </div>
                  <div id="yc-planner-preset-existing" class="yc-field yc-hidden">
                    <label class="yc-label" for="yc-planner-preset-name">\u9009\u62E9\u9152\u9986\u9884\u8BBE</label>
                    <select id="yc-planner-preset-name" class="yc-select"></select>
                  </div>
                  <div id="yc-planner-sampling-wrap" class="yc-grid-2">
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-maxtokens">Max Tokens</label>
                      <input id="yc-samp-maxtokens" class="yc-input" type="number" min="64" max="32768" value="2048" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-temp">Temperature</label>
                      <input id="yc-samp-temp" class="yc-input" type="number" step="0.05" min="0" max="2" placeholder="\u9ED8\u8BA4" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-topp">Top P\uFF08\u7559\u7A7A\u4E0D\u4F20\uFF09</label>
                      <input id="yc-samp-topp" class="yc-input" type="number" step="0.05" min="0" max="1" placeholder="\u7559\u7A7A" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-freq">Frequency Penalty</label>
                      <input id="yc-samp-freq" class="yc-input" type="number" step="0.05" min="-2" max="2" placeholder="\u7559\u7A7A" />
                    </div>
                    <div class="yc-field">
                      <label class="yc-label" for="yc-samp-pres">Presence Penalty</label>
                      <input id="yc-samp-pres" class="yc-input" type="number" step="0.05" min="-2" max="2" placeholder="\u7559\u7A7A" />
                    </div>
                  </div>
                </div>

                <div class="yc-row-gap">
                  <button id="yc-test-conn-btn" class="yc-btn yc-btn-sm" type="button">\u6D4B\u8BD5\u8FDE\u63A5</button>
                  <span id="yc-test-conn-hint" class="yc-hint"></span>
                </div>
              </div>

              <div class="yc-section">
                <div class="yc-section-head">
                  <h4 class="yc-section-title">\u6267\u884C\u4E0E\u5BB9\u9519\u7B56\u7565</h4>
                </div>
                <div class="yc-grid-2">
                  <div class="yc-field">
                    <label class="yc-label" for="yc-round-delay">\u6BCF\u8F6E\u95F4\u9694\uFF08\u79D2\uFF09</label>
                    <input id="yc-round-delay" class="yc-input" type="number" step="0.5" min="0" max="60" value="0" />
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-mvu-timeout">MVU \u7B49\u5F85\u8D85\u65F6\uFF08\u79D2\uFF09</label>
                    <input id="yc-mvu-timeout" class="yc-input" type="number" min="5" max="180" value="45" />
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-max-retries">\u5931\u8D25\u81EA\u52A8\u91CD\u8BD5\u6B21\u6570\uFF080-10\uFF09</label>
                    <input id="yc-max-retries" class="yc-input" type="number" min="0" max="10" value="2" />
                  </div>
                  <div class="yc-field">
                    <label class="yc-label" for="yc-retry-delay">\u91CD\u8BD5\u95F4\u9694\uFF08\u79D2\uFF09</label>
                    <input id="yc-retry-delay" class="yc-input" type="number" min="1" max="60" value="3" />
                  </div>
                </div>
                <label class="yc-check">
                  <input id="yc-wait-mvu" type="checkbox" checked />
                  <span>\u7B49\u5F85\u5F02\u6B65 MVU \u53D8\u91CF\u66F4\u65B0\u5B8C\u6210\u540E\u518D\u5F00\u59CB\u4E0B\u4E00\u8F6E</span>
                </label>
              </div>

              <div class="yc-section">
                <div class="yc-section-head">
                  <h4 class="yc-section-title">\u6D4B\u8BD5\u65B9\u6848\u5BFC\u5165 / \u5BFC\u51FA</h4>
                  <span id="yc-profiles-count" class="yc-badge">0 \u4E2A\u65B9\u6848</span>
                </div>
                <div class="yc-row-gap">
                  <button id="yc-export-profiles-btn" class="yc-btn yc-btn-sm" type="button">\u5BFC\u51FA JSON</button>
                  <button id="yc-import-profiles-btn" class="yc-btn yc-btn-sm" type="button">\u5BFC\u5165 JSON</button>
                  <input id="yc-import-file-input" type="file" accept=".json,application/json" class="yc-hidden" />
                </div>
              </div>
            </div>

            <!-- Config Tab 2: Prompt \u9AA8\u67B6 -->
            <div class="yc-config-pane yc-hidden" data-yc-cpane="skeleton">
              <div class="yc-section">
                <div class="yc-section-head">
                  <h4 class="yc-section-title">\u5168\u5C40 Prompt \u9AA8\u67B6\u6A21\u677F</h4>
                  <button id="yc-reset-skeleton-btn" class="yc-btn yc-btn-sm" type="button">\u6062\u590D\u9ED8\u8BA4</button>
                </div>
                <p class="yc-hint">\u6240\u6709\u804A\u5929\u5171\u4EAB\u7684 Prompt \u7ED3\u6784\uFF1B\u5355\u4E2A\u804A\u5929\u7684\u300C\u626E\u6F14\u6307\u5357\u300D\u548C\u300C\u4EFB\u52A1\u76EE\u6807\u300D\u8BF7\u5728\u60AC\u6D6E\u9762\u677F\u4E2D\u7F16\u8F91\u3002</p>
                <div class="yc-field">
                  <label class="yc-label" for="yc-sys-template">
                    <span>System Prompt \u9AA8\u67B6</span>
                    <span class="yc-label-actions">
                      <button type="button" class="yc-expand-btn" data-st-expand="systemTemplate">\u2922 \u653E\u5927\u7F16\u8F91</button>
                    </span>
                  </label>
                  <textarea id="yc-sys-template" class="yc-textarea yc-code-textarea" rows="8"></textarea>
                </div>
                <div class="yc-field">
                  <label class="yc-label" for="yc-turn-template">
                    <span>\u6BCF\u8F6E\u7528\u6237\u6307\u4EE4\u9AA8\u67B6</span>
                    <span class="yc-label-actions">
                      <button type="button" class="yc-expand-btn" data-st-expand="turnTemplate">\u2922 \u653E\u5927\u7F16\u8F91</button>
                    </span>
                  </label>
                  <textarea id="yc-turn-template" class="yc-textarea yc-code-textarea" rows="3"></textarea>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    parent.appendChild(wrapper);
    this.configContainer = wrapper;
    this.bindConfigRefs(wrapper);
    this.bindConfigListeners(wrapper);
  }
  bindConfigRefs(w) {
    const q = (sel) => w.querySelector(sel);
    this.stEnabledCheck = q("#yc-st-enabled");
    this.stShowBallCheck = q("#yc-st-show-ball");
    this.stUpdateBtn = q("#yc-st-update-btn");
    this.stUpdateHint = q("#yc-st-update-hint");
    this.apiModeSelect = q("#yc-api-mode");
    this.profileSectionEl = q("#yc-profile-section");
    this.connProfileSelect = q("#yc-conn-profile");
    this.customApiSectionEl = q("#yc-custom-api-section");
    this.customUrlInput = q("#yc-custom-url");
    this.customKeyInput = q("#yc-custom-key");
    this.customModelInput = q("#yc-custom-model");
    this.plannerPresetWrapEl = q("#yc-planner-preset-wrap");
    this.plannerPresetModeRowEl = q("#yc-planner-preset-mode-row");
    this.plannerPresetModeSelect = q("#yc-planner-preset-mode");
    this.plannerPresetExistingWrap = q("#yc-planner-preset-existing");
    this.plannerPresetNameSelect = q("#yc-planner-preset-name");
    this.plannerSamplingWrap = q("#yc-planner-sampling-wrap");
    this.samplingMaxTokensInput = q("#yc-samp-maxtokens");
    this.samplingTempInput = q("#yc-samp-temp");
    this.samplingTopPInput = q("#yc-samp-topp");
    this.samplingFreqPenInput = q("#yc-samp-freq");
    this.samplingPresPenInput = q("#yc-samp-pres");
    this.testConnBtn = q("#yc-test-conn-btn");
    this.testConnHint = q("#yc-test-conn-hint");
    this.roundDelayInput = q("#yc-round-delay");
    this.maxRetriesInput = q("#yc-max-retries");
    this.retryDelayInput = q("#yc-retry-delay");
    this.waitMvuCheck = q("#yc-wait-mvu");
    this.mvuTimeoutInput = q("#yc-mvu-timeout");
    this.profilesCountHint = q("#yc-profiles-count");
    this.importFileInput = q("#yc-import-file-input");
    this.sysTemplateInput = q("#yc-sys-template");
    this.turnTemplateInput = q("#yc-turn-template");
  }
  bindConfigListeners(w) {
    this.stEnabledCheck?.addEventListener("change", () => {
      this.updateGlobalSettings({ enabled: Boolean(this.stEnabledCheck?.checked) });
      this.updateVisibilityFromEnabled();
    });
    this.stShowBallCheck?.addEventListener("change", () => {
      this.updateGlobalSettings({ showFloatingBall: Boolean(this.stShowBallCheck?.checked) });
      this.updateVisibilityFromEnabled();
    });
    w.querySelector("#yc-st-open-panel-btn")?.addEventListener("click", () => this.open("run"));
    this.stUpdateBtn?.addEventListener("click", () => void this.handleSelfUpdate());
    w.querySelectorAll("[data-yc-ctab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.switchConfigTab(btn.dataset.ycCtab);
      });
    });
    this.apiModeSelect?.addEventListener("change", () => {
      const mode = this.apiModeSelect.value;
      this.updateGlobalSettings({ plannerApiMode: mode });
      this.toggleApiModeSections();
    });
    w.querySelector("#yc-refresh-profiles")?.addEventListener("click", () => this.populateConnectionProfiles());
    this.connProfileSelect?.addEventListener("change", () => {
      this.updateGlobalSettings({ connectionProfileId: this.connProfileSelect.value });
    });
    const updateCustom = () => {
      this.updateGlobalSettings({
        customApi: {
          apiUrl: this.customUrlInput?.value.trim() ?? "",
          apiKey: this.customKeyInput?.value ?? "",
          model: this.customModelInput?.value.trim() ?? ""
        }
      });
    };
    this.customUrlInput?.addEventListener("change", updateCustom);
    this.customKeyInput?.addEventListener("change", updateCustom);
    this.customModelInput?.addEventListener("change", updateCustom);
    this.plannerPresetModeSelect?.addEventListener("change", () => {
      this.updateGlobalSettings({
        plannerPresetMode: this.plannerPresetModeSelect.value
      });
      this.toggleApiModeSections();
    });
    this.plannerPresetNameSelect?.addEventListener("change", () => {
      this.updateGlobalSettings({ plannerPresetName: this.plannerPresetNameSelect.value });
    });
    const parseOptNum = (el) => {
      const raw = el?.value.trim() ?? "";
      if (!raw) return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    };
    const updateSampling = () => {
      this.updateGlobalSettings({
        plannerSampling: {
          maxTokens: Number(this.samplingMaxTokensInput?.value) || 2048,
          temperature: parseOptNum(this.samplingTempInput),
          topP: parseOptNum(this.samplingTopPInput),
          frequencyPenalty: parseOptNum(this.samplingFreqPenInput),
          presencePenalty: parseOptNum(this.samplingPresPenInput)
        }
      });
    };
    this.samplingMaxTokensInput?.addEventListener("change", updateSampling);
    this.samplingTempInput?.addEventListener("change", updateSampling);
    this.samplingTopPInput?.addEventListener("change", updateSampling);
    this.samplingFreqPenInput?.addEventListener("change", updateSampling);
    this.samplingPresPenInput?.addEventListener("change", updateSampling);
    this.testConnBtn?.addEventListener("click", () => void this.handleTestConnection());
    this.roundDelayInput?.addEventListener("change", () => {
      this.updateGlobalSettings({ roundDelaySec: Number(this.roundDelayInput.value) || 0 });
      this.roundDelayInput.value = String(this.globalSettings.roundDelaySec);
    });
    this.maxRetriesInput?.addEventListener("change", () => {
      this.updateGlobalSettings({ maxRetries: Number(this.maxRetriesInput.value) || 0 });
      this.maxRetriesInput.value = String(this.globalSettings.maxRetries);
    });
    this.retryDelayInput?.addEventListener("change", () => {
      this.updateGlobalSettings({ retryDelaySec: Number(this.retryDelayInput.value) || 3 });
      this.retryDelayInput.value = String(this.globalSettings.retryDelaySec);
    });
    this.waitMvuCheck?.addEventListener("change", () => {
      this.updateGlobalSettings({ waitForMvu: Boolean(this.waitMvuCheck?.checked) });
    });
    this.mvuTimeoutInput?.addEventListener("change", () => {
      this.updateGlobalSettings({ mvuWaitTimeoutSec: Number(this.mvuTimeoutInput.value) || 45 });
      this.mvuTimeoutInput.value = String(this.globalSettings.mvuWaitTimeoutSec);
    });
    w.querySelector("#yc-export-profiles-btn")?.addEventListener("click", () => this.handleExportProfiles());
    w.querySelector("#yc-import-profiles-btn")?.addEventListener("click", () => this.importFileInput?.click());
    this.importFileInput?.addEventListener("change", () => void this.handleImportProfiles());
    this.sysTemplateInput?.addEventListener("input", () => {
      this.updateGlobalSettings({
        promptSkeleton: { ...this.globalSettings.promptSkeleton, systemTemplate: this.sysTemplateInput.value }
      });
    });
    this.turnTemplateInput?.addEventListener("input", () => {
      this.updateGlobalSettings({
        promptSkeleton: { ...this.globalSettings.promptSkeleton, turnTemplate: this.turnTemplateInput.value }
      });
    });
    w.querySelector("#yc-reset-skeleton-btn")?.addEventListener("click", () => {
      this.updateGlobalSettings({ promptSkeleton: { ...DEFAULT_PROMPT_SKELETON } });
      if (this.sysTemplateInput) this.sysTemplateInput.value = this.globalSettings.promptSkeleton.systemTemplate;
      if (this.turnTemplateInput) this.turnTemplateInput.value = this.globalSettings.promptSkeleton.turnTemplate;
    });
    w.querySelectorAll("[data-st-expand]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.stExpand;
        if (key === "systemTemplate") {
          this.openLargeEditor({
            title: "System Prompt \u9AA8\u67B6",
            description: "\u652F\u6301 {{#if \u53D8\u91CF}}...{{/if}} \u6761\u4EF6\u5757\u4E0E {{\u53D8\u91CF}} \u66FF\u6362\u3002",
            value: this.globalSettings.promptSkeleton.systemTemplate,
            monospace: true,
            chips: [
              "{{user}}",
              "{{char}}",
              "{{rules}}",
              "{{ai_stop_rule}}",
              "{{persona}}",
              "{{task}}",
              "{{char_card}}",
              "{{worldbook}}",
              "{{variables}}"
            ],
            onSave: (next) => {
              this.updateGlobalSettings({
                promptSkeleton: { ...this.globalSettings.promptSkeleton, systemTemplate: next }
              });
              if (this.sysTemplateInput) {
                this.sysTemplateInput.value = this.globalSettings.promptSkeleton.systemTemplate;
              }
            }
          });
        } else if (key === "turnTemplate") {
          this.openLargeEditor({
            title: "\u6BCF\u8F6E\u7528\u6237\u6307\u4EE4\u9AA8\u67B6",
            description: "\u9644\u5728\u5BF9\u8BDD\u5386\u53F2\u672B\u5C3E\u3001\u89E6\u53D1 AI \u751F\u6210\u73A9\u5BB6\u884C\u52A8\u7684\u6700\u7EC8\u6307\u4EE4\u3002",
            value: this.globalSettings.promptSkeleton.turnTemplate,
            monospace: true,
            chips: ["{{user}}", "{{char}}", "{{round}}", "{{total_rounds}}"],
            onSave: (next) => {
              this.updateGlobalSettings({
                promptSkeleton: { ...this.globalSettings.promptSkeleton, turnTemplate: next }
              });
              if (this.turnTemplateInput) {
                this.turnTemplateInput.value = this.globalSettings.promptSkeleton.turnTemplate;
              }
            }
          });
        }
      });
    });
  }
  // ==================== State Sync & Dynamic Layout ====================
  updateGlobalSettings(patch) {
    this.globalSettings = this.host.writeGlobalSettings(normalizeGlobalSettings({ ...this.globalSettings, ...patch }));
  }
  updateChatState(patch) {
    this.chatState = this.host.writeChatState(normalizeChatState({ ...this.chatState, ...patch }));
  }
  syncAllUiFromState() {
    this.syncConfigDrawerFromState();
    this.syncFloatingFromState();
  }
  syncConfigDrawerFromState() {
    const g = this.globalSettings;
    if (this.stEnabledCheck) this.stEnabledCheck.checked = g.enabled;
    if (this.stShowBallCheck) this.stShowBallCheck.checked = g.showFloatingBall;
    if (this.apiModeSelect) this.apiModeSelect.value = g.plannerApiMode;
    this.populateConnectionProfiles();
    this.populatePresets();
    if (this.customUrlInput) this.customUrlInput.value = g.customApi.apiUrl;
    if (this.customKeyInput) this.customKeyInput.value = g.customApi.apiKey;
    if (this.customModelInput) this.customModelInput.value = g.customApi.model;
    if (this.plannerPresetModeSelect) this.plannerPresetModeSelect.value = g.plannerPresetMode;
    if (this.plannerPresetNameSelect) this.plannerPresetNameSelect.value = g.plannerPresetName;
    if (this.samplingMaxTokensInput) this.samplingMaxTokensInput.value = String(g.plannerSampling.maxTokens);
    if (this.samplingTempInput) this.samplingTempInput.value = g.plannerSampling.temperature ?? "";
    if (this.samplingTopPInput) this.samplingTopPInput.value = g.plannerSampling.topP ?? "";
    if (this.samplingFreqPenInput) this.samplingFreqPenInput.value = g.plannerSampling.frequencyPenalty ?? "";
    if (this.samplingPresPenInput) this.samplingPresPenInput.value = g.plannerSampling.presencePenalty ?? "";
    if (this.roundDelayInput) this.roundDelayInput.value = String(g.roundDelaySec);
    if (this.maxRetriesInput) this.maxRetriesInput.value = String(g.maxRetries);
    if (this.retryDelayInput) this.retryDelayInput.value = String(g.retryDelaySec);
    if (this.waitMvuCheck) this.waitMvuCheck.checked = g.waitForMvu;
    if (this.mvuTimeoutInput) this.mvuTimeoutInput.value = String(g.mvuWaitTimeoutSec);
    if (this.profilesCountHint) this.profilesCountHint.textContent = `${g.savedProfiles.length} \u4E2A\u65B9\u6848`;
    if (this.sysTemplateInput) this.sysTemplateInput.value = g.promptSkeleton.systemTemplate;
    if (this.turnTemplateInput) this.turnTemplateInput.value = g.promptSkeleton.turnTemplate;
    this.toggleApiModeSections();
  }
  syncFloatingFromState() {
    const c = this.chatState;
    this.renderSavedProfileDropdown();
    this.taskInput.value = c.task;
    this.fallbackTaskInput.value = c.task;
    this.roundsInput.value = String(c.rounds);
    this.runFallbackCheck.checked = c.autoOption.fallbackToAi;
    this.actionFallbackCheck.checked = c.autoOption.fallbackToAi;
    this.enableAiStopCheck.checked = c.stopRules.enableAiStop;
    this.stopRegexInput.value = c.stopRules.stopRegex;
    this.varStopExprInput.value = c.stopRules.variableStopExpr;
    this.stallLimitInput.value = String(c.stopRules.stallLimitRounds);
    this.optBlockPatternInput.value = c.autoOption.blockPattern;
    this.optItemPatternInput.value = c.autoOption.itemPattern;
    this.optSelectModeSelect.value = c.autoOption.selectMode;
    this.optFixedIndexInput.value = String(c.autoOption.fixedIndex);
    this.optFixedIndexWrap.classList.toggle("yc-hidden", c.autoOption.selectMode !== "fixed");
    this.globalRulesInput.value = c.aiContext.globalRules;
    this.includePersonaCheck.checked = c.aiContext.includePersona;
    this.includeCharCardCheck.checked = c.aiContext.includeCharCard;
    const cf = c.aiContext.contextFilter;
    this.historyWindowInput.value = String(cf.historyWindow);
    this.maxCharsInput.value = String(cf.maxCharsPerMessage);
    this.roleFilterSelect.value = cf.roleFilter;
    this.regexEnabledCheck.checked = cf.regexEnabled;
    this.regexDetailWrap.classList.toggle("yc-hidden", !cf.regexEnabled);
    this.regexScopeSelect.value = cf.regexApplyScope;
    this.regexModeSelect.value = cf.regexMode;
    this.regexPatternInput.value = cf.regexPattern;
    this.regexFlagsInput.value = cf.regexFlags;
    this.regexNoMatchSelect.value = cf.regexNoMatch;
    this.includeLoreMetaCheck.checked = c.aiContext.includeLoreMeta;
    this.loreBudgetInput.value = String(c.aiContext.loreBudgetChars);
    this.varPathsInput.value = c.aiContext.variablePaths;
    this.pureOptionVarPathInput.value = c.aiContext.variablePaths;
    this.syncActionModeLayout();
    this.renderStopGuardSummary();
    this.renderWorldbookEntries();
    this.renderWorldbookSummary();
    this.renderVariablePreviewHint();
    this.refreshContextHeader();
    this.refreshOptionAndRegexPreviews();
  }
  syncActionModeLayout() {
    const mode = this.chatState.actionMode;
    const fallback = this.chatState.autoOption.fallbackToAi;
    const isPureOption = mode === "option" && !fallback;
    if (mode === "ai") {
      this.modeBadgeEl.dataset.mode = "ai";
      this.modeBadgeEl.textContent = "AI";
    } else if (fallback) {
      this.modeBadgeEl.dataset.mode = "hybrid";
      this.modeBadgeEl.textContent = "\u76F4\u9009\u2192AI";
    } else {
      this.modeBadgeEl.dataset.mode = "option";
      this.modeBadgeEl.textContent = "\u76F4\u9009";
    }
    this.segAiBtn.classList.toggle("yc-active", mode === "ai");
    this.segOptionBtn.classList.toggle("yc-active", mode === "option");
    this.runAiBlock.classList.toggle("yc-hidden", mode !== "ai");
    this.runOptionBlock.classList.toggle("yc-hidden", mode !== "option");
    this.runFallbackTaskWrap.classList.toggle("yc-hidden", !(mode === "option" && fallback));
    this.enableAiStopRow.classList.toggle("yc-hidden", isPureOption);
    this.syncPureOptionVarPathVisibility();
    this.renderStopGuardSummary();
    this.dryRunBtn.textContent = isPureOption ? "\u67E5\u770B\u9009\u9879\u89E3\u6790" : "\u9884\u89C8 Prompt";
    this.actionOptionSection.classList.toggle("yc-hidden", mode !== "option");
    if (mode === "ai") {
      this.actionAiWrapper.classList.remove("yc-hidden");
      this.actionAiCollapse.classList.add("yc-hidden");
      if (this.actionAiContent.parentElement !== this.actionAiDirectHost) {
        this.actionAiDirectHost.appendChild(this.actionAiContent);
      }
    } else if (fallback) {
      this.actionAiWrapper.classList.remove("yc-hidden");
      this.actionAiCollapse.classList.remove("yc-hidden");
      if (this.actionAiContent.parentElement !== this.actionAiCollapseBody) {
        this.actionAiCollapseBody.appendChild(this.actionAiContent);
      }
    } else {
      this.actionAiWrapper.classList.add("yc-hidden");
    }
  }
  syncPureOptionVarPathVisibility() {
    const isPureOption = this.chatState.actionMode === "option" && !this.chatState.autoOption.fallbackToAi;
    const show = isPureOption && this.chatState.stopRules.stallLimitRounds > 0;
    this.pureOptionVarPathWrap.classList.toggle("yc-hidden", !show);
  }
  renderStopGuardSummary() {
    const sr = this.chatState.stopRules;
    const isPureOption = this.chatState.actionMode === "option" && !this.chatState.autoOption.fallbackToAi;
    const parts = [];
    if (!isPureOption && sr.enableAiStop) parts.push("AI\u81EA\u505C");
    if (sr.stopRegex.trim()) parts.push("\u6B63\u5219");
    if (sr.variableStopExpr.trim()) parts.push("\u53D8\u91CF");
    if (sr.stallLimitRounds > 0) parts.push(`\u505C\u6EDE${sr.stallLimitRounds}\u8F6E`);
    this.stopGuardSummaryEl.textContent = parts.length > 0 ? parts.join(" \xB7 ") : "\u672A\u542F\u7528";
  }
  /**
   * Fixes the v0.8.0 bug:
   * - tavern: hide planner preset/sampling wrapper completely (generateRaw uses ST active preset)
   * - profile: show preset mode selector (minimal vs existing) + conditional preset/sampling
   * - custom: hide preset mode selector & ST preset picker, ALWAYS show minimal sampling params
   */
  toggleApiModeSections() {
    const mode = this.globalSettings.plannerApiMode;
    const presetMode = this.globalSettings.plannerPresetMode;
    this.profileSectionEl?.classList.toggle("yc-hidden", mode !== "profile");
    this.customApiSectionEl?.classList.toggle("yc-hidden", mode !== "custom");
    if (mode === "tavern") {
      this.plannerPresetWrapEl?.classList.add("yc-hidden");
    } else if (mode === "profile") {
      this.plannerPresetWrapEl?.classList.remove("yc-hidden");
      this.plannerPresetModeRowEl?.classList.remove("yc-hidden");
      this.plannerPresetExistingWrap?.classList.toggle("yc-hidden", presetMode !== "existing");
      this.plannerSamplingWrap?.classList.toggle("yc-hidden", presetMode === "existing");
    } else {
      this.plannerPresetWrapEl?.classList.remove("yc-hidden");
      this.plannerPresetModeRowEl?.classList.add("yc-hidden");
      this.plannerPresetExistingWrap?.classList.add("yc-hidden");
      this.plannerSamplingWrap?.classList.remove("yc-hidden");
    }
  }
  updateVisibilityFromEnabled() {
    const showBall = this.globalSettings.enabled && this.globalSettings.showFloatingBall;
    this.launcherBtn?.classList.toggle("yc-hidden", !showBall);
    if (!this.globalSettings.enabled && this.isOpen) {
      this.close();
    }
  }
  switchRunnerTab(tab) {
    this.root?.querySelectorAll("[data-yc-rtab]").forEach((btn) => {
      btn.classList.toggle("yc-active", btn.dataset.ycRtab === tab);
    });
    this.root?.querySelectorAll("[data-yc-rpane]").forEach((pane) => {
      pane.classList.toggle("yc-hidden", pane.dataset.ycRpane !== tab);
    });
    if (tab === "action") {
      this.refreshOptionAndRegexPreviews();
      this.renderVariablePreviewHint();
    }
  }
  switchConfigTab(tab) {
    this.configContainer?.querySelectorAll("[data-yc-ctab]").forEach((btn) => {
      btn.classList.toggle("yc-active", btn.dataset.ycCtab === tab);
    });
    this.configContainer?.querySelectorAll("[data-yc-cpane]").forEach((pane) => {
      pane.classList.toggle("yc-hidden", pane.dataset.ycCpane !== tab);
    });
  }
  // ==================== Profiles (1:1 with ChatCoopState) ====================
  renderSavedProfileDropdown() {
    const list = this.globalSettings.savedProfiles;
    const currentId = this.chatState.activeProfileId;
    this.profileSelect.innerHTML = `<option value="">\uFF08\u5F53\u524D\u804A\u5929\u81EA\u5B9A\u4E49\u914D\u7F6E\uFF09</option>` + list.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join("");
    const matched = list.some((p) => p.id === currentId);
    this.profileSelect.value = matched ? currentId : "";
    this.deleteProfileBtn.disabled = !matched;
    if (this.profilesCountHint) {
      this.profilesCountHint.textContent = `${list.length} \u4E2A\u65B9\u6848`;
    }
  }
  applySavedProfile(prof) {
    this.chatState = this.host.writeChatState(
      normalizeChatState({
        activeProfileId: prof.id,
        actionMode: prof.actionMode,
        autoOption: prof.autoOption,
        task: prof.task,
        rounds: prof.rounds,
        stopRules: prof.stopRules,
        aiContext: prof.aiContext
      })
    );
    this.syncFloatingFromState();
  }
  handleSaveProfile() {
    const current = this.globalSettings.savedProfiles.find((p) => p.id === this.chatState.activeProfileId);
    const defaultName = current?.name ?? `\u65B9\u6848 ${this.globalSettings.savedProfiles.length + 1}`;
    const name = window.prompt("\u4FDD\u5B58\u6D4B\u8BD5\u65B9\u6848\u540D\u79F0\uFF08\u540C\u540D\u5C06\u8986\u76D6\uFF09\uFF1A", defaultName)?.trim();
    if (!name) return;
    const existing = this.globalSettings.savedProfiles.find((p) => p.name === name);
    const id = existing?.id ?? makeProfileId();
    const saved = {
      id,
      name,
      actionMode: this.chatState.actionMode,
      autoOption: { ...this.chatState.autoOption },
      task: this.chatState.task,
      rounds: this.chatState.rounds,
      stopRules: { ...this.chatState.stopRules },
      aiContext: {
        ...this.chatState.aiContext,
        contextFilter: { ...this.chatState.aiContext.contextFilter },
        selectedEntries: JSON.parse(JSON.stringify(this.chatState.aiContext.selectedEntries))
      }
    };
    const nextList = existing ? this.globalSettings.savedProfiles.map((p) => p.id === id ? saved : p) : [...this.globalSettings.savedProfiles, saved];
    this.updateGlobalSettings({ savedProfiles: nextList });
    this.updateChatState({ activeProfileId: id });
    this.renderSavedProfileDropdown();
  }
  handleDeleteProfile() {
    const id = this.profileSelect.value;
    if (!id) return;
    const prof = this.globalSettings.savedProfiles.find((p) => p.id === id);
    if (!prof) return;
    if (!window.confirm(`\u786E\u5B9A\u5220\u9664\u6D4B\u8BD5\u65B9\u6848\u300C${prof.name}\u300D\u5417\uFF1F`)) return;
    const nextList = this.globalSettings.savedProfiles.filter((p) => p.id !== id);
    this.updateGlobalSettings({ savedProfiles: nextList });
    if (this.chatState.activeProfileId === id) {
      this.updateChatState({ activeProfileId: "" });
    }
    this.renderSavedProfileDropdown();
  }
  handleExportProfiles() {
    const payload = {
      version: "0.9.0",
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      profiles: this.globalSettings.savedProfiles
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `yamadacoop-profiles-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
  async handleImportProfiles() {
    const file = this.importFileInput?.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.profiles) ? parsed.profiles : [];
      const imported = normalizeSavedProfiles(rawList);
      if (imported.length === 0) {
        window.alert("\u672A\u5728 JSON \u6587\u4EF6\u4E2D\u627E\u5230\u6709\u6548\u7684\u6D4B\u8BD5\u65B9\u6848\u3002");
        return;
      }
      const byName = new Map(this.globalSettings.savedProfiles.map((p) => [p.name, p]));
      for (const p of imported) {
        byName.set(p.name, p);
      }
      this.updateGlobalSettings({ savedProfiles: [...byName.values()] });
      this.renderSavedProfileDropdown();
      window.alert(`\u5DF2\u6210\u529F\u5BFC\u5165 ${imported.length} \u4E2A\u6D4B\u8BD5\u65B9\u6848\u3002`);
    } catch (err) {
      window.alert(`\u5BFC\u5165\u5931\u8D25\uFF1A${formatDetailedError(err)}`);
    } finally {
      if (this.importFileInput) this.importFileInput.value = "";
    }
  }
  // ==================== Worldbook Picker ====================
  async refreshWorldbookDropdown(autoSelectBound) {
    const allNames = this.host.getWorldbookNames();
    this.boundWorldbooks = await this.host.getBoundWorldbooks();
    const boundMap = new Map(this.boundWorldbooks.map((b) => [b.name, b.tags]));
    const boundOptions = [];
    const otherOptions = [];
    for (const name of allNames) {
      const tags = boundMap.get(name);
      if (tags && tags.length > 0) {
        const tagText = tags.map((t) => `[${BIND_TAG_LABELS[t]}]`).join("");
        boundOptions.push(`<option value="${escapeHtml(name)}">${escapeHtml(`${tagText} ${name}`)}</option>`);
      } else {
        otherOptions.push(`<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`);
      }
    }
    let html = `<option value="">\uFF08\u9009\u62E9\u4E16\u754C\u4E66\uFF09</option>`;
    if (boundOptions.length > 0) {
      html += `<optgroup label="\u5F53\u524D\u7ED1\u5B9A\u4E16\u754C\u4E66">${boundOptions.join("")}</optgroup>`;
    }
    if (otherOptions.length > 0) {
      html += `<optgroup label="\u5168\u90E8\u4E16\u754C\u4E66">${otherOptions.join("")}</optgroup>`;
    }
    this.wbSelect.innerHTML = html;
    let target = this.currentWorldbook;
    if ((!target || !allNames.includes(target)) && autoSelectBound) {
      const firstSelectedBook = Object.keys(this.chatState.aiContext.selectedEntries)[0];
      target = (firstSelectedBook && allNames.includes(firstSelectedBook) ? firstSelectedBook : "") || this.boundWorldbooks[0]?.name || "";
    }
    this.wbSelect.value = target;
    if (target) {
      await this.loadSelectedWorldbook(target);
    } else {
      this.currentWorldbook = "";
      this.currentWorldbookEntries = [];
      this.renderWorldbookEntries();
    }
  }
  async loadSelectedWorldbook(name) {
    this.currentWorldbook = name;
    if (!name) {
      this.currentWorldbookEntries = [];
      this.renderWorldbookEntries();
      return;
    }
    this.wbListEl.innerHTML = `<div class="yc-empty">\u6B63\u5728\u52A0\u8F7D\u300C${escapeHtml(name)}\u300D\u2026</div>`;
    try {
      const raw = await this.host.loadWorldbook(name);
      this.currentWorldbookEntries = raw ? summarizeWorldbookEntries(raw) : [];
    } catch {
      this.currentWorldbookEntries = [];
    }
    this.renderWorldbookEntries();
  }
  renderWorldbookEntries() {
    if (!this.currentWorldbook) {
      this.wbListEl.innerHTML = `<div class="yc-empty">\u8BF7\u5148\u5728\u4E0A\u65B9\u9009\u62E9\u4E00\u672C\u4E16\u754C\u4E66</div>`;
      return;
    }
    const q = this.worldbookSearch;
    const filtered = q ? this.currentWorldbookEntries.filter(
      (e) => e.title.toLowerCase().includes(q) || e.keysPreview.toLowerCase().includes(q)
    ) : this.currentWorldbookEntries;
    if (filtered.length === 0) {
      this.wbListEl.innerHTML = `<div class="yc-empty">\u6CA1\u6709\u5339\u914D\u7684\u4E16\u754C\u4E66\u6761\u76EE</div>`;
      return;
    }
    const selectedIds = new Set(this.chatState.aiContext.selectedEntries[this.currentWorldbook] ?? []);
    this.wbListEl.innerHTML = filtered.map(
      (e) => `
      <label class="yc-entry-item">
        <input type="checkbox" data-wb-entry="${escapeHtml(e.id)}" ${selectedIds.has(e.id) ? "checked" : ""} />
        <div class="yc-entry-meta">
          <div class="yc-entry-title-row">
            <span class="yc-entry-title">${escapeHtml(e.title)}${e.disabled ? "\uFF08\u5DF2\u7981\u7528\uFF09" : ""}</span>
            <span class="yc-entry-size">${e.charCount} \u5B57</span>
          </div>
          ${e.keysPreview ? `<div class="yc-entry-keys">${escapeHtml(e.keysPreview)}</div>` : ""}
        </div>
      </label>
    `
    ).join("");
    this.wbListEl.querySelectorAll("[data-wb-entry]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.dataset.wbEntry;
        const map = { ...this.chatState.aiContext.selectedEntries };
        const set = new Set(map[this.currentWorldbook] ?? []);
        if (cb.checked) set.add(id);
        else set.delete(id);
        if (set.size > 0) map[this.currentWorldbook] = [...set];
        else delete map[this.currentWorldbook];
        this.updateChatState({ aiContext: { ...this.chatState.aiContext, selectedEntries: map } });
        this.renderWorldbookSummary();
      });
    });
  }
  selectAllFilteredEntries() {
    if (!this.currentWorldbook) return;
    const q = this.worldbookSearch;
    const filtered = q ? this.currentWorldbookEntries.filter(
      (e) => e.title.toLowerCase().includes(q) || e.keysPreview.toLowerCase().includes(q)
    ) : this.currentWorldbookEntries;
    const map = { ...this.chatState.aiContext.selectedEntries };
    const set = new Set(map[this.currentWorldbook] ?? []);
    for (const e of filtered) set.add(e.id);
    if (set.size > 0) map[this.currentWorldbook] = [...set];
    this.updateChatState({ aiContext: { ...this.chatState.aiContext, selectedEntries: map } });
    this.renderWorldbookEntries();
    this.renderWorldbookSummary();
  }
  clearCurrentBookEntries() {
    if (!this.currentWorldbook) return;
    const map = { ...this.chatState.aiContext.selectedEntries };
    delete map[this.currentWorldbook];
    this.updateChatState({ aiContext: { ...this.chatState.aiContext, selectedEntries: map } });
    this.renderWorldbookEntries();
    this.renderWorldbookSummary();
  }
  renderWorldbookSummary() {
    const map = this.chatState.aiContext.selectedEntries;
    const total = countSelectedEntries(map);
    const books = Object.keys(map).length;
    this.wbSummaryEl.textContent = books > 0 ? `\u5DF2\u9009 ${total} \u6761 / ${books} \u672C` : "\u5DF2\u9009 0 \u6761";
  }
  // ==================== Live Previews ====================
  schedulePreviewRefresh() {
    if (this.previewDebounceTimer !== null) {
      window.clearTimeout(this.previewDebounceTimer);
    }
    this.previewDebounceTimer = window.setTimeout(() => {
      this.previewDebounceTimer = null;
      this.refreshOptionAndRegexPreviews();
    }, 250);
  }
  refreshOptionAndRegexPreviews() {
    this.renderOptionLivePreview();
    this.renderRegexLivePreview();
  }
  renderOptionLivePreview() {
    const opt = this.chatState.autoOption;
    const recent = this.host.getRecentMessages(8);
    const lastAssistant = [...recent].reverse().find((m) => m.role === "assistant");
    const strategyDesc = opt.selectMode === "fixed" ? `\u56FA\u5B9A\u7B2C ${opt.fixedIndex} \u9879` : SELECT_MODE_LABELS[opt.selectMode];
    if (!lastAssistant) {
      this.optPreviewBadgeEl.textContent = "\u65E0\u89D2\u8272\u56DE\u590D";
      this.optPreviewListEl.innerHTML = `<div class="yc-empty">\u5F53\u524D\u804A\u5929\u6682\u65E0\u89D2\u8272\u56DE\u590D</div>`;
      this.optionSummaryMetaEl.textContent = `\u7B56\u7565\uFF1A${strategyDesc} \xB7 \u5F53\u524D\u804A\u5929\u6682\u65E0\u89D2\u8272\u56DE\u590D`;
      return;
    }
    const parsed = extractAutoOptions(lastAssistant.message, opt);
    if (parsed.error) {
      this.optPreviewBadgeEl.textContent = "\u6B63\u5219\u9519\u8BEF";
      this.optPreviewBadgeEl.dataset.state = "error";
      this.optPreviewListEl.innerHTML = `<div class="yc-hint yc-hint-error">${escapeHtml(parsed.error)}</div>`;
      this.optionSummaryMetaEl.textContent = `\u7B56\u7565\uFF1A${strategyDesc} \xB7 \u6B63\u5219\u8BED\u6CD5\u9519\u8BEF`;
      return;
    }
    this.optPreviewBadgeEl.dataset.state = parsed.options.length > 0 ? "busy" : "idle";
    this.optPreviewBadgeEl.textContent = `\u547D\u4E2D ${parsed.options.length} \u9879`;
    this.optionSummaryMetaEl.textContent = parsed.options.length > 0 ? `\u7B56\u7565\uFF1A${strategyDesc} \xB7 \u6700\u65B0\u56DE\u590D\u547D\u4E2D ${parsed.options.length} \u4E2A\u9009\u9879` : `\u7B56\u7565\uFF1A${strategyDesc} \xB7 \u6700\u65B0\u56DE\u590D\u672A\u547D\u4E2D\u9009\u9879`;
    if (parsed.options.length === 0) {
      this.optPreviewListEl.innerHTML = `<div class="yc-empty">\u672A\u4ECE\u6700\u65B0\u89D2\u8272\u56DE\u590D\u63D0\u53D6\u5230\u9009\u9879\uFF0C\u8BF7\u8C03\u6574\u5757\u6B63\u5219\u6216\u9009\u9879\u884C\u6B63\u5219</div>`;
      return;
    }
    this.optPreviewListEl.innerHTML = parsed.options.map(
      (text, idx) => `
      <div class="yc-msg">
        <div class="yc-msg-name">\u9009\u9879 #${idx + 1}</div>
        <div class="yc-msg-text">${escapeHtml(text)}</div>
      </div>
    `
    ).join("");
  }
  renderRegexLivePreview() {
    const cf = this.chatState.aiContext.contextFilter;
    if (!cf.regexEnabled) {
      this.regexPreviewBadgeEl.textContent = "\u672A\u542F\u7528\u6B63\u5219";
      this.regexPreviewBadgeEl.dataset.state = "idle";
      return;
    }
    const raw = this.host.getRecentMessages(Math.min(cf.historyWindow, 6));
    const filtered = filterContextMessages(raw, cf);
    if (filtered.regexError) {
      this.regexPreviewBadgeEl.textContent = "\u6B63\u5219\u9519\u8BEF";
      this.regexPreviewBadgeEl.dataset.state = "error";
      this.regexPreviewListEl.innerHTML = `<div class="yc-hint yc-hint-error">${escapeHtml(filtered.regexError)}</div>`;
      return;
    }
    this.regexPreviewBadgeEl.dataset.state = "idle";
    this.regexPreviewBadgeEl.textContent = `\u4FDD\u7559 ${filtered.keptCount} / \u8DF3\u8FC7 ${filtered.skippedCount}`;
    const tail = filtered.messages.slice(-4);
    if (tail.length === 0) {
      this.regexPreviewListEl.innerHTML = `<div class="yc-empty">\u65E0\u5339\u914D\u6D88\u606F</div>`;
      return;
    }
    this.regexPreviewListEl.innerHTML = tail.map(
      (m) => `
      <div class="yc-msg" data-role="${m.role}">
        <div class="yc-msg-name">${escapeHtml(m.name)}</div>
        <div class="yc-msg-text">${escapeHtml(m.message.slice(0, 260))}${m.message.length > 260 ? "\u2026" : ""}</div>
      </div>
    `
    ).join("");
  }
  renderVariablePreviewHint() {
    const paths = this.chatState.aiContext.variablePaths.trim();
    if (!paths) {
      this.varPreviewHintEl.textContent = "\u672A\u914D\u7F6E\u53D8\u91CF\u8DEF\u5F84";
      return;
    }
    const vars = this.host.getLatestVariables();
    const res = formatSelectedVariables(vars, paths);
    this.varPreviewHintEl.textContent = res.foundCount > 0 ? `\u5F53\u524D\u804A\u5929\u5DF2\u547D\u4E2D ${res.foundCount} \u9879\u53D8\u91CF` : "\u5F53\u524D\u804A\u5929\u6682\u672A\u5339\u914D\u5230\u4E0A\u8FF0\u53D8\u91CF\u8DEF\u5F84";
  }
  refreshContextHeader() {
    const charCtx = this.host.getCharacterContext();
    if (!charCtx) {
      this.subtitleEl.textContent = "\u672A\u6253\u5F00\u89D2\u8272\u804A\u5929";
      return;
    }
    const personaFlag = charCtx.personaDescription ? " \xB7 Persona\u2713" : "";
    this.subtitleEl.textContent = `${charCtx.characterName}\uFF08\u626E\u6F14 ${charCtx.userName}${personaFlag}\uFF09`;
  }
  // ==================== Actions & Runner ====================
  async startRun(manualAction) {
    try {
      await this.runner.run({
        manualAction,
        rounds: this.chatState.rounds,
        globalSettings: this.globalSettings,
        chatState: this.chatState,
        getLatestConfig: () => ({
          globalSettings: this.globalSettings,
          chatState: this.chatState
        })
      });
    } catch {
    }
  }
  async handlePreviewClick() {
    const isPureOption = this.chatState.actionMode === "option" && !this.chatState.autoOption.fallbackToAi;
    if (isPureOption) {
      this.switchRunnerTab("action");
      this.renderOptionLivePreview();
      return;
    }
    const res = await this.runner.buildDryRun({
      rounds: this.chatState.rounds,
      globalSettings: this.globalSettings,
      chatState: this.chatState
    });
    this.dryRunStatsEl.innerHTML = [
      `<span>\u603B\u5B57\u7B26\uFF1A<b>${res.totalChars}</b></span>`,
      `<span>\u4F30\u7B97\uFF1A<b>~${res.estimatedTokens} tokens</b></span>`,
      `<span>\u6D88\u606F\uFF1A<b>${res.keptMessages}</b> \u4FDD\u7559 / ${res.skippedMessages} \u8DF3\u8FC7</span>`,
      `<span>\u4E16\u754C\u4E66\uFF1A<b>${res.selectedEntriesCount}</b> \u6761</span>`,
      `<span>\u53D8\u91CF\uFF1A<b>${res.variablesFoundCount}</b> \u9879</span>`,
      res.regexError ? `<span class="yc-hint-error">\u6B63\u5219\u9519\u8BEF\uFF1A${escapeHtml(res.regexError)}</span>` : ""
    ].join("");
    this.dryRunListEl.innerHTML = res.messages.map(
      (m, idx) => `
      <div class="yc-dryrun-msg" data-role="${m.role}">
        <div class="yc-dryrun-msg-head">
          <span>#${idx + 1} \xB7 ${m.role.toUpperCase()}</span>
          <span>${m.content.length} \u5B57\u7B26</span>
        </div>
        <pre>${escapeHtml(m.content)}</pre>
      </div>
    `
    ).join("");
    this.dryRunOverlayEl.classList.remove("yc-hidden");
  }
  renderRunnerSnapshot(snap) {
    this.latestSnapshot = snap;
    this.launcherBtn.dataset.busy = snap.busy ? "true" : "false";
    this.startBtn.disabled = snap.busy;
    this.manualSendBtn.disabled = snap.busy;
    this.stopBtn.disabled = !snap.busy;
    if (snap.busy) {
      this.badgeEl.dataset.state = "busy";
      this.badgeEl.textContent = `${snap.currentRound}/${snap.totalRounds}`;
      this.startTimerLoop();
    } else if (snap.phase === "error") {
      this.badgeEl.dataset.state = "error";
      this.badgeEl.textContent = "\u51FA\u9519";
      this.stopTimerLoop();
    } else {
      this.badgeEl.dataset.state = "idle";
      this.badgeEl.textContent = "\u5C31\u7EEA";
      this.stopTimerLoop();
    }
    this.updateTimerDisplay();
    this.statusBarEl.dataset.error = snap.phase === "error" ? "true" : "false";
    this.statusBarEl.textContent = snap.statusText || "\u5C31\u7EEA";
    this.statusBarEl.title = snap.statusText || "";
  }
  startTimerLoop() {
    if (this.timerInterval !== null) return;
    this.timerInterval = window.setInterval(() => this.updateTimerDisplay(), 1e3);
  }
  stopTimerLoop() {
    if (this.timerInterval !== null) {
      window.clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }
  updateTimerDisplay() {
    const snap = this.latestSnapshot;
    if (!snap?.startedAt) {
      this.timerEl.classList.add("yc-hidden");
      return;
    }
    const end = snap.busy ? Date.now() : snap.finishedAt ?? Date.now();
    this.timerEl.classList.remove("yc-hidden");
    const avg = snap.avgRoundMs ? ` \xB7 ~${(snap.avgRoundMs / 1e3).toFixed(1)}s/\u8F6E` : "";
    this.timerEl.textContent = `${formatDuration(end - snap.startedAt)}${avg}`;
  }
  renderLogs(logs) {
    this.logCountBadgeEl.textContent = `${logs.length} \u6761\u8BB0\u5F55`;
    if (logs.length === 0) {
      this.logListEl.innerHTML = `<div class="yc-empty">\u6682\u65E0\u8FD0\u884C\u65E5\u5FD7</div>`;
      return;
    }
    this.logListEl.innerHTML = logs.map((l) => {
      const dur = l.durationMs !== void 0 ? `${(l.durationMs / 1e3).toFixed(1)}s` : "";
      return `
        <div class="yc-log-item" data-level="${l.level}">
          <div class="yc-log-meta">
            <span>${formatClock(l.timestamp)} \xB7 \u7B2C ${l.round} \u8F6E</span>
            <span>${dur}</span>
          </div>
          <div>${escapeHtml(l.message)}</div>
        </div>
      `;
    }).join("");
    this.logListEl.scrollTop = this.logListEl.scrollHeight;
  }
  // ==================== Global Config Helpers ====================
  populateConnectionProfiles() {
    if (!this.connProfileSelect) return;
    const list = this.host.getConnectionProfiles();
    this.connProfileSelect.innerHTML = `<option value="">\uFF08\u8BF7\u9009\u62E9 Connection Profile\uFF09</option>` + list.map((p) => {
      const extra = [p.api, p.model].filter(Boolean).join(" / ");
      return `<option value="${escapeHtml(p.id)}">${escapeHtml(extra ? `${p.name} (${extra})` : p.name)}</option>`;
    }).join("");
    this.connProfileSelect.value = this.globalSettings.connectionProfileId;
  }
  populatePresets() {
    if (!this.plannerPresetNameSelect) return;
    const names = this.host.getPresetNames();
    this.plannerPresetNameSelect.innerHTML = `<option value="profile_default">\uFF08\u4F7F\u7528 Profile \u7ED1\u5B9A\u7684\u9ED8\u8BA4\u9884\u8BBE\uFF09</option>` + names.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("");
    this.plannerPresetNameSelect.value = this.globalSettings.plannerPresetName;
  }
  async handleTestConnection() {
    if (!this.testConnBtn || !this.testConnHint) return;
    this.testConnBtn.disabled = true;
    this.testConnHint.className = "yc-hint";
    this.testConnHint.textContent = "\u6B63\u5728\u6D4B\u8BD5\u8FDE\u63A5\u2026";
    try {
      const reply = await this.host.testPlannerConnection(this.globalSettings);
      this.testConnHint.textContent = `\u8FDE\u63A5\u6210\u529F\uFF1A${reply}`;
    } catch (err) {
      this.testConnHint.className = "yc-hint yc-hint-error";
      this.testConnHint.textContent = `\u5931\u8D25\uFF1A${formatDetailedError(err)}`;
    } finally {
      this.testConnBtn.disabled = false;
    }
  }
  async handleSelfUpdate() {
    if (!this.stUpdateBtn || !this.stUpdateHint) return;
    this.stUpdateBtn.disabled = true;
    this.stUpdateHint.classList.remove("yc-hidden", "yc-hint-error");
    this.stUpdateHint.textContent = "\u6B63\u5728\u68C0\u67E5\u5E76\u62C9\u53D6\u66F4\u65B0\u2026";
    try {
      const res = await this.host.updateSelfExtension();
      if (res.isUpToDate) {
        this.stUpdateHint.textContent = `\u5DF2\u662F\u6700\u65B0\u7248\u672C (${res.shortCommitHash ?? ""})`;
      } else {
        this.stUpdateHint.textContent = `\u66F4\u65B0\u6210\u529F (${res.shortCommitHash ?? ""})\uFF0C\u8BF7\u5237\u65B0\u9875\u9762\u751F\u6548\u3002`;
      }
    } catch (err) {
      this.stUpdateHint.classList.add("yc-hint-error");
      this.stUpdateHint.textContent = `\u66F4\u65B0\u5931\u8D25\uFF1A${formatDetailedError(err)}`;
    } finally {
      this.stUpdateBtn.disabled = false;
    }
  }
  // ==================== Suite Helpers ====================
  loadSavedSuiteDraft() {
    try {
      const saved = window.localStorage?.getItem(SUITE_DRAFT_STORAGE_KEY) ?? "";
      if (saved) {
        this.suiteScriptInput.value = saved;
        this.validateSuiteText(saved);
      }
    } catch {
    }
  }
  setSuiteScriptText(text) {
    this.suiteScriptInput.value = text;
    this.saveAndValidateSuiteDraft(text);
  }
  saveAndValidateSuiteDraft(text) {
    try {
      window.localStorage?.setItem(SUITE_DRAFT_STORAGE_KEY, text);
    } catch {
    }
    this.validateSuiteText(text);
  }
  validateSuiteText(text) {
    if (!text.trim()) {
      this.suiteValidationEl.className = "yc-hint";
      this.suiteValidationEl.textContent = "\u5C1A\u672A\u52A0\u8F7D\u5267\u672C";
      return;
    }
    const res = parseSuiteText(text);
    if (res.error || !res.summary) {
      this.suiteValidationEl.className = "yc-hint yc-hint-error";
      this.suiteValidationEl.textContent = res.error ?? "\u89E3\u6790\u5931\u8D25";
      return;
    }
    const s = res.summary;
    const extras = s.hasSkeletonOverride ? " \xB7 \u542B\u6A21\u677F\u8986\u76D6" : "";
    this.suiteValidationEl.className = "yc-hint";
    this.suiteValidationEl.textContent = `\u2713 \u300C${s.name}\u300D\uFF1A${s.totalSteps} \u6B65 \xB7 ${s.checkpointCount} \u68C0\u67E5\u70B9 \xB7 ${s.branchCount} \u6761\u5206\u652F${extras}`;
  }
  async handleImportSuiteFile() {
    const file = this.suiteFileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      this.setSuiteScriptText(text);
    } catch (err) {
      this.suiteValidationEl.className = "yc-hint yc-hint-error";
      this.suiteValidationEl.textContent = `\u8BFB\u53D6\u6587\u4EF6\u5931\u8D25\uFF1A${formatDetailedError(err)}`;
    } finally {
      this.suiteFileInput.value = "";
    }
  }
  async handleStartSuite() {
    const parsed = parseSuiteText(this.suiteScriptInput.value);
    if (parsed.error || !parsed.spec) {
      this.suiteValidationEl.className = "yc-hint yc-hint-error";
      this.suiteValidationEl.textContent = parsed.error ?? "\u8BF7\u5148\u5BFC\u5165\u6216\u586B\u5199\u6709\u6548\u7684\u5267\u672C";
      return;
    }
    try {
      await this.suiteRunner.run({
        spec: parsed.spec,
        globalSettings: this.globalSettings,
        chatState: this.chatState,
        interceptAlerts: this.suiteInterceptAlertsCheck.checked
      });
    } catch {
    }
  }
  renderSuiteSnapshot(snap) {
    this.suiteStartBtn.disabled = snap.busy;
    this.suiteStopBtn.disabled = !snap.busy;
    this.suiteStatusEl.textContent = snap.statusText || "\u5C31\u7EEA";
    if (snap.results.length === 0) {
      this.suiteResultsEl.innerHTML = "";
      return;
    }
    const statusBadge = (st) => {
      if (st === "pass") return `<span class="yc-badge" data-state="busy">PASS</span>`;
      if (st === "fail") return `<span class="yc-badge" data-state="error">FAIL</span>`;
      if (st === "error") return `<span class="yc-badge" data-state="error">\u51FA\u9519</span>`;
      if (st === "running") return `<span class="yc-badge" data-state="busy">\u8FD0\u884C\u4E2D</span>`;
      if (st === "stopped") return `<span class="yc-badge">\u5DF2\u505C\u6B62</span>`;
      return `<span class="yc-badge">\u7B49\u5F85</span>`;
    };
    this.suiteResultsEl.innerHTML = snap.results.map((r) => {
      const dur = r.durationMs > 0 ? `${(r.durationMs / 1e3).toFixed(1)}s` : "";
      const jumpBtn = r.branchChatName ? `<button type="button" class="yc-btn yc-btn-sm" data-open-branch="${escapeHtml(r.branchChatName)}">\u6253\u5F00\u804A\u5929</button>` : "";
      const assertionsHtml = r.assertions.map(
        (a) => `<div class="yc-suite-assert" data-passed="${a.passed ? "true" : "false"}">${a.passed ? "\u2713" : "\u2717"} ${escapeHtml(a.name)}\uFF1A${escapeHtml(a.detail)}</div>`
      ).join("");
      const errHtml = r.error ? `<div class="yc-hint yc-hint-error">${escapeHtml(r.error)}</div>` : "";
      return `
        <div class="yc-suite-card">
          <div class="yc-suite-card-head">
            <span class="yc-suite-card-title">${escapeHtml(r.name)}</span>
            ${statusBadge(r.status)}
          </div>
          <div class="yc-suite-card-meta">
            <span>\u6267\u884C ${r.roundsExecuted} \u8F6E${dur ? ` \xB7 ${dur}` : ""}</span>
            ${jumpBtn}
          </div>
          ${assertionsHtml}
          ${errHtml}
        </div>
      `;
    }).join("");
  }
  bindHostEvents() {
    const onChatChanged = () => {
      this.chatState = this.host.readChatState();
      this.currentWorldbook = "";
      this.syncFloatingFromState();
      void this.refreshWorldbookDropdown(true);
    };
    const onMessageUpdate = () => {
      if (this.isOpen) {
        this.schedulePreviewRefresh();
        this.renderVariablePreviewHint();
      }
    };
    this.unsubEvents.push(
      this.host.onHostEvent("CHAT_CHANGED", onChatChanged),
      this.host.onHostEvent("MESSAGE_RECEIVED", onMessageUpdate),
      this.host.onHostEvent("MESSAGE_SENT", onMessageUpdate),
      this.host.onHostEvent("MESSAGE_EDITED", onMessageUpdate),
      this.host.onHostEvent("MESSAGE_DELETED", onMessageUpdate)
    );
  }
};

// src/index.ts
function bootstrap() {
  window.__YAMADA_COOP__?.ui.unmount();
  const host = new SillyTavernHostAdapter();
  const runner = new CoopRunner(host);
  const suiteRunner = new SuiteRunner(host, runner);
  const ui = new YamadaCoopUI(host, runner, suiteRunner);
  ui.mount();
  window.__YAMADA_COOP__ = {
    ui,
    runner,
    suiteRunner,
    host,
    open: (tab) => ui.open(tab),
    openConfig: (tab) => ui.openConfig(tab),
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
/*! Bundled license information:

js-yaml/dist/js-yaml.mjs:
  (*! js-yaml 5.6.0 https://github.com/nodeca/js-yaml @license MIT *)
*/
