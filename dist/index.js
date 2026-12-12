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
  let m;
  while ((m = itemRe.exec(blockContent)) !== null) {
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
                throw new Error("\u7EAF\u9009\u9879\u76F4\u9009\u6A21\u5F0F\u4E0B\u672A\u4ECE\u6700\u65B0\u89D2\u8272\u56DE\u590D\u5339\u914D\u5230\u4EFB\u4F55\u9009\u9879\uFF0C\u5DF2\u505C\u6B62\u4EFB\u52A1\uFF08\u53EF\u5728\u8FD0\u884C\u9875\u52FE\u9009\u300C\u672A\u547D\u4E2D\u65F6\u56DE\u9000\u81F3 AI\u300D\uFF09\u3002");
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
            const selectedLore = buildSelectedEntriesLore(
              cachedBooks,
              liveAi.selectedEntries,
              liveAi.loreBudgetChars,
              { includeMeta: liveAi.includeLoreMeta }
            );
            const varsBefore = formatSelectedVariables(
              this.host.getLatestVariables(),
              liveAi.variablePaths
            );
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
        this.pushLog("warn", completedRounds, `\u5DF2\u624B\u52A8\u505C\u6B62\uFF08\u5B8C\u6210 ${completedRounds}/${totalRounds} \u8F6E\uFF09`, Date.now() - runStartedAt);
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
    maxTokens: clampInt(
      src.maxTokens ?? legacyCustom?.maxTokens,
      64,
      32768,
      DEFAULT_PLANNER_SAMPLING.maxTokens
    ),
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
            throw new Error("\u8BE5 Connection Profile \u672A\u914D\u7F6E\u6A21\u578B\uFF0C\u8BF7\u5728\u9152\u9986 Connection Manager \u4E2D\u4E3A\u8BE5 Profile \u9009\u62E9\u4E00\u4E2A\u6A21\u578B\u3002");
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
};

// src/ui/panel.ts
var EXTENSION_DRAWER_ID = "yc-st-extension-settings";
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
  constructor(host, runner) {
    this.host = host;
    this.runner = runner;
    this.globalSettings = this.host.readGlobalSettings();
    this.chatState = this.host.readChatState();
  }
  root = null;
  configContainer = null;
  isOpen = false;
  activeRunnerTab = "run";
  activeConfigTab = "engine";
  globalSettings;
  chatState;
  unsubRunner = null;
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
    this.unsubLogs = this.runner.subscribeLogs((logs) => this.renderLogs(logs));
    this.syncAllUiFromState();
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
                <textarea id="yc-task-input" class="yc-textarea" rows="4" placeholder="\u4F8B\u5982\uFF1A\u6D4B\u8BD5\u96FE\u4EBA\u7684\u65B0\u5973\u738B\u5206\u652F\uFF0C\u59CB\u7EC8\u9009\u62E9\u5584\u610F\u4E14\u63A8\u52A8\u8C03\u67E5\u7684\u884C\u52A8\uFF0C\u76F4\u5230\u771F\u76F8\u63ED\u6653\u2026"></textarea>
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
\u597D\u611F\u5EA6.\u96FE\u4EBA\u5973\u738B"></textarea>
                  </div>
                  <div id="yc-var-preview-hint" class="yc-hint">\u672A\u914D\u7F6E\u53D8\u91CF\u8DEF\u5F84</div>
                </div>
              </div>
            </div>
          </div>

          <!-- Tab 3: \u65E5\u5FD7 -->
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
    this.globalSettings = this.host.writeGlobalSettings(
      normalizeGlobalSettings({ ...this.globalSettings, ...patch })
    );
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
    this.activeRunnerTab = tab;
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
    this.activeConfigTab = tab;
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
    if (!snap || !snap.startedAt) {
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
  const ui = new YamadaCoopUI(host, runner);
  ui.mount();
  window.__YAMADA_COOP__ = {
    ui,
    runner,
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
