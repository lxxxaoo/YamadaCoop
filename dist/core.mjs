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
export {
  AI_STOP_RULE_TEXT,
  CoopRunner,
  DEFAULT_AI_CONTEXT,
  DEFAULT_AUTO_OPTION,
  DEFAULT_CHAT_STATE,
  DEFAULT_CONTEXT_FILTER,
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_PLANNER_SAMPLING,
  DEFAULT_PROMPT_SKELETON,
  DEFAULT_STOP_RULES,
  DEFAULT_SYSTEM_TEMPLATE,
  DEFAULT_TURN_TEMPLATE,
  buildCharacterCardSummary,
  buildPlannerMessages,
  buildSelectedEntriesLore,
  compileContextRegex,
  countSelectedEntries,
  evaluateVariableCondition,
  extractAutoOptions,
  extractTextWithRegex,
  filterContextMessages,
  formatEntryMeta,
  formatSelectedVariables,
  getEntryId,
  getEntryTitle,
  normalizeAiContext,
  normalizeAutoOption,
  normalizeChatState,
  normalizeContextFilter,
  normalizeGlobalSettings,
  normalizePlannerSampling,
  normalizePromptSkeleton,
  normalizeSavedProfiles,
  normalizeSelectedEntries,
  normalizeStopRules,
  normalizeWorldbookEntries,
  parseAiStopSignal,
  parseVariablePaths,
  pickAutoOption,
  readDotPath,
  renderPromptTemplate,
  sanitizePlannedAction,
  summarizeWorldbookEntries
};
