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
    templates
  } = input;
  const userName = character.userName || "\u73A9\u5BB6";
  const charName = character.characterName || "\u89D2\u8272";
  const charCard = templates.includeCharCard ? buildCharacterCardSummary(character) : "";
  const persona = templates.includePersona ? (character.personaDescription ?? "").trim() : "";
  const rules = (templates.globalRules ?? "").trim();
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
  let systemText = renderPromptTemplate(templates.systemTemplate, vars);
  if (rules && !templates.systemTemplate.includes("rules")) {
    systemText = systemText ? `${systemText}

\u3010\u73A9\u5BB6\u626E\u6F14\u6307\u5357\u4E0E\u8F93\u51FA\u7EA6\u675F\u3011
${rules}` : rules;
  }
  if (persona && !templates.systemTemplate.includes("persona")) {
    systemText = systemText ? `${systemText}

\u3010\u73A9\u5BB6\u89D2\u8272\u8BBE\u5B9A\uFF08${userName}\uFF09\u3011
${persona}` : persona;
  }
  if (enableAiStop && !templates.systemTemplate.includes("ai_stop_rule")) {
    systemText = systemText ? `${systemText}

${AI_STOP_RULE_TEXT}` : AI_STOP_RULE_TEXT;
  }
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
  enabled: false,
  blockPattern: "<options>([\\s\\S]*?)</options>",
  itemPattern: "^\\s*\\d+[\\.\u3001\\)]\\s*(.+)$",
  selectMode: "random",
  fixedIndex: 1
};
var DEFAULT_PROMPT_TEMPLATES = {
  systemTemplate: DEFAULT_SYSTEM_TEMPLATE,
  turnTemplate: DEFAULT_TURN_TEMPLATE,
  globalRules: "",
  includeCharCard: true,
  includePersona: true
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
  plannerApiMode: "tavern",
  connectionProfileId: "",
  customApi: {
    apiUrl: "",
    apiKey: "",
    model: "",
    maxTokens: 2048,
    temperature: 0.7
  },
  plannerPresetMode: "minimal",
  plannerPresetName: "profile_default",
  plannerSampling: { ...DEFAULT_PLANNER_SAMPLING },
  replyPreset: "in_use",
  defaultRounds: 10,
  roundDelaySec: 0,
  waitForMvu: true,
  mvuWaitTimeoutSec: 45,
  maxRetries: 2,
  retryDelaySec: 3,
  enableAiStop: true,
  variablePaths: "",
  variableStopExpr: "",
  stallLimitRounds: 0,
  loreBudgetChars: 12e3,
  defaultTask: "",
  stopRegex: "",
  contextFilter: { ...DEFAULT_CONTEXT_FILTER },
  autoOption: { ...DEFAULT_AUTO_OPTION },
  promptTemplates: { ...DEFAULT_PROMPT_TEMPLATES },
  selectedEntries: {},
  savedProfiles: [],
  activeProfileId: "",
  showFloatingBall: true,
  ballBottom: 24,
  ballRight: 20
};
var DEFAULT_CHAT_STATE = {
  task: "",
  rounds: null,
  stopRegex: "",
  useCustomEntries: true,
  selectedEntries: {}
};
var VALID_MODES = /* @__PURE__ */ new Set(["tavern", "profile", "custom"]);
var VALID_PRESET_MODES = /* @__PURE__ */ new Set(["minimal", "existing"]);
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
    enabled: Boolean(src.enabled),
    blockPattern: typeof src.blockPattern === "string" && src.blockPattern.trim() ? src.blockPattern : DEFAULT_AUTO_OPTION.blockPattern,
    itemPattern: typeof src.itemPattern === "string" && src.itemPattern.trim() ? src.itemPattern : DEFAULT_AUTO_OPTION.itemPattern,
    selectMode: VALID_AUTO_OPT_MODES.has(String(src.selectMode)) ? src.selectMode : DEFAULT_AUTO_OPTION.selectMode,
    fixedIndex: clampInt(src.fixedIndex, 1, 50, DEFAULT_AUTO_OPTION.fixedIndex)
  };
}
function normalizePromptTemplates(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    systemTemplate: typeof src.systemTemplate === "string" && src.systemTemplate.trim() ? src.systemTemplate : DEFAULT_SYSTEM_TEMPLATE,
    turnTemplate: typeof src.turnTemplate === "string" && src.turnTemplate.trim() ? src.turnTemplate : DEFAULT_TURN_TEMPLATE,
    globalRules: typeof src.globalRules === "string" ? src.globalRules : "",
    includeCharCard: typeof src.includeCharCard === "boolean" ? src.includeCharCard : DEFAULT_PROMPT_TEMPLATES.includeCharCard,
    includePersona: typeof src.includePersona === "boolean" ? src.includePersona : DEFAULT_PROMPT_TEMPLATES.includePersona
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
    out.push({
      id,
      name,
      task: typeof p.task === "string" ? p.task : "",
      rounds: clampInt(p.rounds, 1, 500, DEFAULT_GLOBAL_SETTINGS.defaultRounds),
      stopRegex: typeof p.stopRegex === "string" ? p.stopRegex : "",
      enableAiStop: typeof p.enableAiStop === "boolean" ? p.enableAiStop : true,
      contextFilter: normalizeContextFilter(p.contextFilter),
      autoOption: normalizeAutoOption(p.autoOption),
      selectedEntries: normalizeSelectedEntries(p.selectedEntries),
      variablePaths: typeof p.variablePaths === "string" ? p.variablePaths : "",
      variableStopExpr: typeof p.variableStopExpr === "string" ? p.variableStopExpr : "",
      stallLimitRounds: clampInt(p.stallLimitRounds, 0, 50, 0),
      promptTemplates: normalizePromptTemplates(p.promptTemplates),
      plannerApiMode: typeof p.plannerApiMode === "string" && VALID_MODES.has(p.plannerApiMode) ? p.plannerApiMode : DEFAULT_GLOBAL_SETTINGS.plannerApiMode,
      connectionProfileId: typeof p.connectionProfileId === "string" ? p.connectionProfileId.trim() : "",
      plannerPresetMode: typeof p.plannerPresetMode === "string" && VALID_PRESET_MODES.has(p.plannerPresetMode) ? p.plannerPresetMode : DEFAULT_GLOBAL_SETTINGS.plannerPresetMode,
      plannerPresetName: typeof p.plannerPresetName === "string" && p.plannerPresetName.trim() ? p.plannerPresetName.trim() : DEFAULT_GLOBAL_SETTINGS.plannerPresetName,
      plannerSampling: normalizePlannerSampling(p.plannerSampling),
      replyPreset: typeof p.replyPreset === "string" && p.replyPreset.trim() ? p.replyPreset.trim() : "in_use"
    });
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
      model: typeof custom.model === "string" ? custom.model.trim() : "",
      maxTokens: clampInt(custom.maxTokens, 64, 32768, DEFAULT_GLOBAL_SETTINGS.customApi.maxTokens),
      temperature: clampFloat(custom.temperature, 0, 2, DEFAULT_GLOBAL_SETTINGS.customApi.temperature)
    },
    plannerPresetMode: typeof src.plannerPresetMode === "string" && VALID_PRESET_MODES.has(src.plannerPresetMode) ? src.plannerPresetMode : DEFAULT_GLOBAL_SETTINGS.plannerPresetMode,
    plannerPresetName: typeof src.plannerPresetName === "string" && src.plannerPresetName.trim() ? src.plannerPresetName.trim() : DEFAULT_GLOBAL_SETTINGS.plannerPresetName,
    plannerSampling: normalizePlannerSampling(src.plannerSampling, custom),
    replyPreset: typeof src.replyPreset === "string" && src.replyPreset.trim() ? src.replyPreset.trim() : "in_use",
    defaultRounds: clampInt(src.defaultRounds, 1, 500, DEFAULT_GLOBAL_SETTINGS.defaultRounds),
    roundDelaySec: clampFloat(src.roundDelaySec, 0, 60, DEFAULT_GLOBAL_SETTINGS.roundDelaySec),
    waitForMvu: typeof src.waitForMvu === "boolean" ? src.waitForMvu : DEFAULT_GLOBAL_SETTINGS.waitForMvu,
    mvuWaitTimeoutSec: clampInt(src.mvuWaitTimeoutSec, 5, 180, DEFAULT_GLOBAL_SETTINGS.mvuWaitTimeoutSec),
    maxRetries: clampInt(src.maxRetries, 0, 10, DEFAULT_GLOBAL_SETTINGS.maxRetries),
    retryDelaySec: clampInt(src.retryDelaySec, 1, 60, DEFAULT_GLOBAL_SETTINGS.retryDelaySec),
    enableAiStop: typeof src.enableAiStop === "boolean" ? src.enableAiStop : DEFAULT_GLOBAL_SETTINGS.enableAiStop,
    variablePaths: typeof src.variablePaths === "string" ? src.variablePaths : "",
    variableStopExpr: typeof src.variableStopExpr === "string" ? src.variableStopExpr : "",
    stallLimitRounds: clampInt(src.stallLimitRounds, 0, 50, DEFAULT_GLOBAL_SETTINGS.stallLimitRounds),
    loreBudgetChars: clampInt(src.loreBudgetChars, 500, 1e5, DEFAULT_GLOBAL_SETTINGS.loreBudgetChars),
    defaultTask: typeof src.defaultTask === "string" ? src.defaultTask : "",
    stopRegex: typeof src.stopRegex === "string" ? src.stopRegex : "",
    contextFilter: normalizeContextFilter(src.contextFilter),
    autoOption: normalizeAutoOption(src.autoOption),
    promptTemplates: normalizePromptTemplates(src.promptTemplates),
    selectedEntries: normalizeSelectedEntries(src.selectedEntries),
    savedProfiles: normalizeSavedProfiles(src.savedProfiles),
    activeProfileId: typeof src.activeProfileId === "string" ? src.activeProfileId.trim() : "",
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
    useCustomEntries: typeof src.useCustomEntries === "boolean" ? src.useCustomEntries : true,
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
    const effective = resolveEffectiveRunConfig(request.globalSettings, request.chatState);
    const totalRounds = Math.max(1, Math.min(500, Math.round(Number(request.rounds ?? effective.rounds) || 1)));
    const rawRecent = this.host.getRecentMessages(request.globalSettings.contextFilter.historyWindow);
    const filtered = filterContextMessages(rawRecent, request.globalSettings.contextFilter);
    const books = await this.loadBooksForSelection(effective.selectedEntries);
    const selectedLore = buildSelectedEntriesLore(
      books,
      effective.selectedEntries,
      request.globalSettings.loreBudgetChars
    );
    const latestVars = this.host.getLatestVariables();
    const varsFormatted = formatSelectedVariables(latestVars, request.globalSettings.variablePaths);
    const messages = buildPlannerMessages({
      character: charCtx,
      filteredMessages: filtered.messages,
      task: effective.task,
      loreText: selectedLore.text,
      variablesText: varsFormatted.text,
      enableAiStop: request.globalSettings.enableAiStop,
      round: 1,
      totalRounds,
      templates: request.globalSettings.promptTemplates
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
    const initialEffective = resolveEffectiveRunConfig(request.globalSettings, request.chatState);
    const manualText = (request.manualAction ?? "").trim();
    const rawRounds = request.rounds ?? initialEffective.rounds;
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
    if (initialEffective.stopRegex) {
      const check = compileContextRegex(initialEffective.stopRegex, "i");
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
      request.globalSettings.variablePaths
    ).snapshotKey;
    let unchangedStreak = 0;
    const runStartedAt = Date.now();
    const roundDurations = [];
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
      statusText: `\u51C6\u5907\u5F00\u59CB\uFF08\u5171 ${totalRounds} \u8F6E\uFF09\u2026`
    });
    this.pushLog(
      "info",
      0,
      `\u5F00\u59CB\u4EFB\u52A1\uFF1A\u76EE\u6807 ${totalRounds} \u8F6E${initialEffective.task ? ` \xB7 ${initialEffective.task.slice(0, 60)}` : ""}`
    );
    try {
      const books = await this.loadBooksForSelection(initialEffective.selectedEntries);
      const selectedLore = buildSelectedEntriesLore(
        books,
        initialEffective.selectedEntries,
        request.globalSettings.loreBudgetChars
      );
      for (let i = 0; i < totalRounds; i++) {
        if (this.stopRequested || signal.aborted) break;
        const currentChar = this.host.getCharacterContext();
        if (!currentChar || currentChar.chatId !== startChar.chatId) {
          throw new Error("\u68C0\u6D4B\u5230\u5F53\u524D\u804A\u5929\u5DF2\u5207\u6362\uFF0C\u5DF2\u81EA\u52A8\u4E2D\u6B62\u4EFB\u52A1\u3002");
        }
        const live = request.getLatestConfig ? request.getLatestConfig() : request;
        const liveGlobal = live.globalSettings;
        const liveChat = live.chatState;
        const effective = resolveEffectiveRunConfig(liveGlobal, liveChat);
        const stopRe = effective.stopRegex ? compileContextRegex(effective.stopRegex, "i").regex : null;
        const roundNum = i + 1;
        const roundStartAt = Date.now();
        const rawRecent = this.host.getRecentMessages(liveGlobal.contextFilter.historyWindow);
        const filtered = filterContextMessages(rawRecent, liveGlobal.contextFilter);
        const varsBefore = formatSelectedVariables(
          this.host.getLatestVariables(),
          liveGlobal.variablePaths
        );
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
          let pickedDirectly = false;
          if (liveGlobal.autoOption.enabled) {
            const lastAssistant = [...rawRecent].reverse().find((m) => m.role === "assistant");
            if (lastAssistant) {
              const extracted = extractAutoOptions(lastAssistant.message, liveGlobal.autoOption);
              if (extracted.error) {
                throw new Error(extracted.error);
              }
              const chosen = pickAutoOption(extracted.options, liveGlobal.autoOption, i);
              if (chosen) {
                action = chosen.text;
                pickedDirectly = true;
                this.pushLog(
                  "info",
                  roundNum,
                  `[\u76F4\u9009\u9009\u9879 #${chosen.index + 1}/${extracted.options.length}\uFF0C\u8DF3\u8FC7 AI] ${action.slice(0, 80)}${action.length > 80 ? "\u2026" : ""}`
                );
                this.emit({
                  phase: "sending_user",
                  currentRound: roundNum,
                  lastPlannedAction: action,
                  statusText: `\u7B2C ${roundNum}/${totalRounds} \u8F6E\uFF1A\u76F4\u9009\u9009\u9879 #${chosen.index + 1}\u2026`
                });
              } else {
                this.pushLog("info", roundNum, "\u672A\u5339\u914D\u5230\u53EF\u9009\u9009\u9879\uFF0C\u56DE\u9000\u81F3\u73A9\u5BB6 AI \u751F\u6210");
              }
            }
          }
          if (!pickedDirectly) {
            const plannerMessages = buildPlannerMessages({
              character: currentChar,
              filteredMessages: filtered.messages,
              task: effective.task,
              loreText: selectedLore.text,
              variablesText: varsBefore.text,
              enableAiStop: liveGlobal.enableAiStop,
              round: roundNum,
              totalRounds,
              templates: liveGlobal.promptTemplates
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
                const checkStop = liveGlobal.enableAiStop && parseAiStopSignal(rawPlan).shouldStop;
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
                if (this.stopRequested || signal.aborted || attempt >= maxAttempts) {
                  break;
                }
                await abortableSleep(retryMs, signal);
              }
            }
            if (this.stopRequested || signal.aborted) break;
            if (lastErr) throw lastErr;
            const planMs = Date.now() - planStartAt;
            if (liveGlobal.enableAiStop) {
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
            this.pushLog("info", roundNum, `\u73A9\u5BB6\u884C\u52A8\uFF1A${action.slice(0, 80)}${action.length > 80 ? "\u2026" : ""}`, planMs);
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
            if (this.stopRequested || signal.aborted || attempt >= replyMaxAttempts) {
              break;
            }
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
              ...liveGlobal.contextFilter,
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
          if (liveGlobal.variableStopExpr.trim() && evaluateVariableCondition(latestVars, liveGlobal.variableStopExpr)) {
            matchedStopRegex = true;
            stopReason = "\u547D\u4E2D\u53D8\u91CF\u505C\u6B62\u6761\u4EF6";
            break;
          }
          if (liveGlobal.stallLimitRounds > 0 && liveGlobal.variablePaths.trim()) {
            const afterSnap = formatSelectedVariables(latestVars, liveGlobal.variablePaths).snapshotKey;
            if (afterSnap && afterSnap === prevVarSnap) {
              unchangedStreak++;
              if (unchangedStreak >= liveGlobal.stallLimitRounds) {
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
var BIND_TAG_LABELS = {
  chat: "\u804A\u5929",
  character: "\u89D2\u8272",
  character_extra: "\u89D2\u8272\u9644\u52A0",
  global: "\u5168\u5C40"
};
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
  activeConfigTab = "api";
  activeRunnerTab = "task";
  regexPreviewRaw = false;
  regexDebounceTimer = null;
  timerInterval = null;
  cachedLogs = [];
  worldbookNames = [];
  boundWorldbooks = [];
  activeBookName = "";
  entryCache = /* @__PURE__ */ new Map();
  entrySearch = "";
  presetNames = [];
  globalSettings;
  chatState;
  unsubscribers = [];
  // Floating Runner header & tabs
  subtitleEl;
  badgeEl;
  timerEl;
  runnerTabTaskBtn;
  runnerTabContextBtn;
  runnerTabLogsBtn;
  runnerPaneTask;
  runnerPaneContext;
  runnerPaneLogs;
  logListEl;
  logSummaryEl;
  // Task tab refs
  savedProfileSelect;
  historyEl;
  taskInput;
  enableAiStopCheck;
  stopRegexInput;
  manualInput;
  roundsInput;
  runBtn;
  dryRunBtn;
  stopBtn;
  statusBar;
  dryRunOverlay;
  dryRunStatsEl;
  dryRunListEl;
  lastDryRunText = "";
  // Context tab refs (inside floating panel — high-frequency controls!)
  globalRulesInput;
  includePersonaCheck;
  historyWindowInput;
  roleFilterSelect;
  maxCharsInput;
  regexEnabledCheck;
  regexAssistantOnlyCheck;
  regexFieldsWrap;
  regexPatternInput;
  regexFlagsInput;
  regexModeSelect;
  regexNoMatchSelect;
  regexStatusHint;
  regexPreviewToggleBtn;
  regexPreviewListEl;
  // Auto-Option Direct Picker refs
  autoOptEnabledCheck;
  autoOptFieldsWrap;
  autoOptBlockInput;
  autoOptItemInput;
  autoOptModeSelect;
  autoOptFixedWrap;
  autoOptFixedInput;
  autoOptPreviewStatus;
  autoOptPreviewList;
  useChatEntriesCheck;
  bookSelect;
  entrySearchInput;
  entryListEl;
  entryCountHint;
  loreBudgetInput;
  variablePathsInput;
  variableStopInput;
  stallLimitInput;
  // Native ST Extensions Config refs (global toggle + API + Prompt)
  enabledMasterCheck;
  cfgTabApiBtn;
  cfgTabPromptBtn;
  cfgPaneApi;
  cfgPanePrompt;
  apiModeSelect;
  profileWrap;
  profileSelect;
  customApiWrap;
  plannerPresetModeSelect;
  plannerMinimalWrap;
  plannerExistingWrap;
  plannerPresetSelect;
  apiUrlInput;
  apiKeyInput;
  apiModelInput;
  apiMaxTokensInput;
  apiTempInput;
  apiTopPInput;
  apiFreqPenInput;
  apiPresPenInput;
  testApiBtn;
  testApiResult;
  roundDelayInput;
  waitForMvuCheck;
  mvuTimeoutInput;
  maxRetriesInput;
  retryDelayInput;
  showBallCheck;
  includeCharCardCheck;
  systemPromptInput;
  turnPromptInput;
  defaultTaskInput;
  mount() {
    this.unmount();
    const root = el("div", { id: ROOT_ID });
    const launcher = el("button", {
      id: "yc-launcher",
      type: "button",
      "aria-label": "\u6253\u5F00 YamadaCoop \u9762\u677F",
      "data-busy": "false"
    });
    launcher.append(el("span", { class: "yc-dot" }), el("span", void 0, "YamadaCoop"));
    const panel = el("section", {
      id: "yc-panel",
      class: "yc-hidden",
      role: "dialog",
      "aria-label": "YamadaCoop \u81EA\u52A8\u5316\u4EFB\u52A1\u4E0E\u4E0A\u4E0B\u6587\u9762\u677F"
    });
    panel.append(
      this.buildRunnerHeader(),
      this.buildRunnerTabs(),
      this.buildRunnerBody(),
      this.buildDryRunOverlay()
    );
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
    this.mountSTExtensionsConfig();
    this.unsubscribers.push(this.runner.subscribe((snap) => this.applyRunnerSnapshot(snap)));
    this.unsubscribers.push(this.runner.subscribeLogs((logs) => {
      this.cachedLogs = logs;
      this.renderLogs();
    }));
    this.unsubscribers.push(
      this.host.onHostEvent("CHAT_CHANGED", () => {
        if (this.runner.getSnapshot().busy) {
          this.runner.stop();
        }
        this.chatState = this.host.readChatState();
        this.activeBookName = "";
        void this.refreshWorldbookCatalogAndSelection();
        this.syncSettingsToForm();
        this.refreshChatView();
        this.updateRegexPreview();
      })
    );
    this.unsubscribers.push(
      this.host.onHostEvent("MESSAGE_RECEIVED", () => {
        if (!this.isOpen) return;
        if (this.activeRunnerTab === "task") this.refreshChatView();
        else if (this.activeRunnerTab === "context") {
          this.updateRegexPreview();
          this.updateAutoOptionPreview();
        }
      })
    );
    this.unsubscribers.push(
      this.host.onHostEvent("MESSAGE_SENT", () => {
        if (!this.isOpen) return;
        if (this.activeRunnerTab === "task") this.refreshChatView();
        else this.updateRegexPreview();
      })
    );
    this.applyEnabledState();
    this.refreshApiCatalogs();
    this.syncSettingsToForm();
    this.refreshChatView();
    this.updateRegexPreview();
    void this.refreshWorldbookCatalogAndSelection();
  }
  unmount() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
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
    if (!this.globalSettings.enabled) {
      notifyToast("YamadaCoop \u5F53\u524D\u5DF2\u5173\u95ED\uFF0C\u8BF7\u5148\u5728\u6269\u5C55\u9762\u677F\u4E2D\u5F00\u542F\u603B\u5F00\u5173\u3002", "info");
      this.openConfig("api");
      return;
    }
    if (tab) this.switchRunnerTab(tab);
    this.isOpen = true;
    this.panel?.classList.remove("yc-hidden");
    this.chatState = this.host.readChatState();
    this.globalSettings = this.host.readGlobalSettings();
    this.syncSettingsToForm();
    this.refreshChatView();
    this.updateRegexPreview();
    if (this.activeRunnerTab === "context") {
      void this.refreshWorldbookCatalogAndSelection();
    }
  }
  close() {
    this.isOpen = false;
    this.panel?.classList.add("yc-hidden");
  }
  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }
  switchRunnerTab(tab) {
    this.activeRunnerTab = tab;
    this.runnerTabTaskBtn?.classList.toggle("yc-active", tab === "task");
    this.runnerTabContextBtn?.classList.toggle("yc-active", tab === "context");
    this.runnerTabLogsBtn?.classList.toggle("yc-active", tab === "logs");
    this.runnerPaneTask?.classList.toggle("yc-hidden", tab !== "task");
    this.runnerPaneContext?.classList.toggle("yc-hidden", tab !== "context");
    this.runnerPaneLogs?.classList.toggle("yc-hidden", tab !== "logs");
    if (tab === "context") {
      this.updateRegexPreview();
      this.updateAutoOptionPreview();
      void this.refreshWorldbookCatalogAndSelection();
    } else if (tab === "logs") {
      this.renderLogs();
    } else {
      this.refreshChatView();
    }
  }
  openConfig(tab = "api") {
    this.switchConfigTab(tab);
    this.refreshApiCatalogs();
    this.syncSettingsToForm();
    const extDrawer = document.getElementById("rm_extensions_block");
    const isExtOpen = extDrawer?.classList.contains("openDrawer");
    if (!isExtOpen) {
      document.querySelector("#extensions-settings-button .drawer-toggle")?.click();
    }
    setTimeout(() => {
      const root = document.getElementById(ST_SETTINGS_ID);
      if (!root) return;
      const content = root.querySelector(".inline-drawer-content");
      const isExpanded = content && getComputedStyle(content).display !== "none";
      if (!isExpanded) {
        root.querySelector(".inline-drawer-toggle")?.click();
      }
      root.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);
  }
  switchConfigTab(tab) {
    this.activeConfigTab = tab;
    this.cfgTabApiBtn?.classList.toggle("yc-active", tab === "api");
    this.cfgTabPromptBtn?.classList.toggle("yc-active", tab === "prompt");
    this.cfgPaneApi?.classList.toggle("yc-hidden", tab !== "api");
    this.cfgPanePrompt?.classList.toggle("yc-hidden", tab !== "prompt");
    if (tab === "api") {
      this.refreshApiCatalogs();
      this.syncSettingsToForm();
    }
  }
  // ==================== Native SillyTavern Extensions Config (Master Toggle + API + Prompt) ====================
  mountSTExtensionsConfig() {
    const container = document.getElementById("extensions_settings2") ?? document.getElementById("extensions_settings");
    if (!container) return;
    document.getElementById(ST_SETTINGS_ID)?.remove();
    const wrapper = el("div", { id: ST_SETTINGS_ID, class: "inline-drawer" });
    const header = el("div", { class: "inline-drawer-toggle inline-drawer-header" });
    header.append(
      el("b", void 0, "YamadaCoop v0.8.0 \xB7 AI \u81EA\u52A8\u5316\u6D4B\u8BD5 / \u966A\u73A9"),
      el("div", { class: "inline-drawer-icon fa-solid fa-circle-chevron-down down" })
    );
    const drawerContent = el("div", { class: "inline-drawer-content" });
    const cfg = el("div", { class: "yc-st-config" });
    const topbar = el("div", { class: "yc-st-topbar" });
    const masterToggle = el("label", { class: "yc-check" });
    this.enabledMasterCheck = el("input", { type: "checkbox" });
    this.enabledMasterCheck.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.applyEnabledState();
    });
    masterToggle.append(this.enabledMasterCheck, el("strong", void 0, "\u542F\u7528 YamadaCoop"));
    const topBtns = el("div", { class: "yc-row-gap" });
    const updateBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button", title: "\u4ECE GitHub \u62C9\u53D6\u6700\u65B0\u7248\u672C" }, "\u66F4\u65B0");
    updateBtn.addEventListener("click", () => void this.handleSelfUpdate(updateBtn));
    const refreshApiBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5237\u65B0\u5217\u8868");
    refreshApiBtn.addEventListener("click", () => {
      this.refreshApiCatalogs();
      this.syncSettingsToForm();
    });
    const openRunnerBtn = el("button", { class: "yc-btn yc-btn-primary yc-btn-sm", type: "button" }, "\u6253\u5F00\u4EFB\u52A1/\u4E0A\u4E0B\u6587\u9762\u677F");
    openRunnerBtn.addEventListener("click", () => this.open("task"));
    topBtns.append(updateBtn, refreshApiBtn, openRunnerBtn);
    topbar.append(masterToggle, topBtns);
    const nav = el("div", { class: "yc-tabs" });
    this.cfgTabApiBtn = el("button", { class: "yc-tab yc-active", type: "button" }, "API \u4E0E\u8FD0\u884C");
    this.cfgTabPromptBtn = el("button", { class: "yc-tab", type: "button" }, "Prompt \u6A21\u677F");
    this.cfgTabApiBtn.addEventListener("click", () => this.switchConfigTab("api"));
    this.cfgTabPromptBtn.addEventListener("click", () => this.switchConfigTab("prompt"));
    nav.append(this.cfgTabApiBtn, this.cfgTabPromptBtn);
    this.cfgPaneApi = this.buildConfigApiPane();
    this.cfgPanePrompt = this.buildConfigPromptPane();
    cfg.append(
      topbar,
      el("p", { class: "yc-hint" }, "\u63D0\u793A\uFF1A\u6613\u53D8\u7684\u4EFB\u52A1\u76EE\u6807\u3001\u6B63\u5219\u63D0\u53D6\u9884\u89C8\u4E0E\u4E16\u754C\u4E66\u6761\u76EE\u52FE\u9009\u5DF2\u653E\u5728\u53F3\u4E0B\u89D2\u60AC\u6D6E\u9762\u677F\u4E2D\uFF0C\u65B9\u4FBF\u968F\u65F6\u5FAE\u8C03\u3002"),
      nav,
      this.cfgPaneApi,
      this.cfgPanePrompt
    );
    drawerContent.append(cfg);
    wrapper.append(header, drawerContent);
    container.append(wrapper);
  }
  buildConfigApiPane() {
    const pane = el("div", { class: "yc-config-pane" });
    const secApi = el("section", { class: "yc-section" });
    secApi.append(el("h3", { class: "yc-section-title" }, "API \u5207\u6362\u4E0E\u8FDE\u63A5\u8BBE\u7F6E"));
    const modeField = el("label", { class: "yc-field" });
    modeField.append(el("span", { class: "yc-label" }, "\u4EE3\u73A9 / \u6D4B\u8BD5 AI \u8FDE\u63A5\u65B9\u5F0F"));
    this.apiModeSelect = el("select", { class: "yc-select" });
    this.apiModeSelect.append(
      el("option", { value: "tavern" }, "\u590D\u7528\u9152\u9986\u5F53\u524D\u8FDE\u63A5"),
      el("option", { value: "profile" }, "\u9152\u9986 Connection Profile\uFF08\u4E00\u952E\u5207\u6362\uFF0C\u514D\u91CD\u586B Key\uFF09"),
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
    this.customApiWrap = el("div", { class: "yc-field yc-hidden", style: "gap:8px;" });
    this.apiUrlInput = el("input", { class: "yc-input", type: "url", placeholder: "https://api.openai.com/v1" });
    this.apiKeyInput = el("input", { class: "yc-input", type: "password", placeholder: "sk-...", autocomplete: "off" });
    this.apiModelInput = el("input", { class: "yc-input", type: "text", placeholder: "gpt-4o-mini / deepseek-chat" });
    for (const inp of [this.apiUrlInput, this.apiKeyInput, this.apiModelInput]) {
      inp.addEventListener("change", () => this.saveGlobalFromForm());
    }
    const urlField = el("label", { class: "yc-field" });
    urlField.append(el("span", { class: "yc-label" }, "API \u5730\u5740\uFF08OpenAI \u517C\u5BB9\uFF0C\u9700\u652F\u6301 CORS\uFF09"), this.apiUrlInput);
    const keyField = el("label", { class: "yc-field" });
    keyField.append(el("span", { class: "yc-label" }, "API Key"), this.apiKeyInput);
    const modelField = el("label", { class: "yc-field" });
    modelField.append(el("span", { class: "yc-label" }, "\u6A21\u578B\u540D\u79F0"), this.apiModelInput);
    this.customApiWrap.append(urlField, keyField, modelField);
    secApi.append(this.customApiWrap);
    const pPresetModeField = el("label", { class: "yc-field" });
    pPresetModeField.append(el("span", { class: "yc-label" }, "\u73A9\u5BB6\u56DE\u590D\u751F\u6210\u9884\u8BBE\uFF08\u4EC5\u4F5C\u7528\u4E8E\u4EE3\u73A9 AI\uFF0C\u4E0D\u52A8\u9152\u9986\u89D2\u8272\u9884\u8BBE\uFF09"));
    this.plannerPresetModeSelect = el("select", { class: "yc-select" });
    this.plannerPresetModeSelect.append(
      el("option", { value: "minimal" }, "\u7A7A\u767D\u6781\u7B80\u9884\u8BBE\uFF08\u53EF\u7F16\u8F91\u91C7\u6837\u53C2\u6570\uFF0C\u7559\u7A7A\u8D70\u9ED8\u8BA4\uFF09"),
      el("option", { value: "existing" }, "\u590D\u7528\u9152\u9986\u5DF2\u6709\u9884\u8BBE")
    );
    this.plannerPresetModeSelect.addEventListener("change", () => this.saveGlobalFromForm());
    pPresetModeField.append(this.plannerPresetModeSelect);
    secApi.append(pPresetModeField);
    this.plannerMinimalWrap = el("div", { class: "yc-field", style: "gap:6px;" });
    this.apiMaxTokensInput = el("input", { class: "yc-input", type: "number", min: "64", max: "32768", step: "128" });
    this.apiTempInput = el("input", { class: "yc-input", type: "number", min: "0", max: "2", step: "0.1", placeholder: "\u7559\u7A7A\u4E0D\u4F20" });
    this.apiTopPInput = el("input", { class: "yc-input", type: "number", min: "0", max: "1", step: "0.05", placeholder: "\u7559\u7A7A\u4E0D\u4F20" });
    this.apiFreqPenInput = el("input", { class: "yc-input", type: "number", min: "-2", max: "2", step: "0.1", placeholder: "\u7559\u7A7A\u4E0D\u4F20" });
    this.apiPresPenInput = el("input", { class: "yc-input", type: "number", min: "-2", max: "2", step: "0.1", placeholder: "\u7559\u7A7A\u4E0D\u4F20" });
    for (const inp of [
      this.apiMaxTokensInput,
      this.apiTempInput,
      this.apiTopPInput,
      this.apiFreqPenInput,
      this.apiPresPenInput
    ]) {
      inp.addEventListener("change", () => this.saveGlobalFromForm());
    }
    const row1 = el("div", { class: "yc-grid-2" });
    const fTok = el("label", { class: "yc-field" });
    fTok.append(el("span", { class: "yc-label" }, "Max Tokens"), this.apiMaxTokensInput);
    const fTemp = el("label", { class: "yc-field" });
    fTemp.append(el("span", { class: "yc-label" }, "Temperature"), this.apiTempInput);
    row1.append(fTok, fTemp);
    const row2 = el("div", { class: "yc-grid-2" });
    const fTopP = el("label", { class: "yc-field" });
    fTopP.append(el("span", { class: "yc-label" }, "Top P"), this.apiTopPInput);
    const fFreq = el("label", { class: "yc-field" });
    fFreq.append(el("span", { class: "yc-label" }, "Frequency Penalty"), this.apiFreqPenInput);
    row2.append(fTopP, fFreq);
    const fPres = el("label", { class: "yc-field" });
    fPres.append(el("span", { class: "yc-label" }, "Presence Penalty\uFF08\u53EF\u9009\uFF0C\u7559\u7A7A\u5747\u4F7F\u7528\u63A5\u53E3\u9ED8\u8BA4\uFF09"), this.apiPresPenInput);
    this.plannerMinimalWrap.append(row1, row2, fPres);
    secApi.append(this.plannerMinimalWrap);
    this.plannerExistingWrap = el("label", { class: "yc-field yc-hidden" });
    this.plannerExistingWrap.append(el("span", { class: "yc-label" }, "\u9009\u62E9\u5DF2\u6709\u9884\u8BBE"));
    this.plannerPresetSelect = el("select", { class: "yc-select" });
    this.plannerPresetSelect.addEventListener("change", () => this.saveGlobalFromForm());
    this.plannerExistingWrap.append(this.plannerPresetSelect);
    secApi.append(this.plannerExistingWrap);
    const testRow = el("div", { class: "yc-field", style: "gap:4px;" });
    const testBtnRow = el("div", { class: "yc-row-gap" });
    this.testApiBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u6D4B\u8BD5\u5F53\u524D\u8FDE\u63A5");
    this.testApiBtn.addEventListener("click", () => void this.handleTestApi());
    testBtnRow.append(this.testApiBtn);
    this.testApiResult = el("div", { class: "yc-hint", style: "white-space:normal;word-break:break-word;" }, "");
    testRow.append(testBtnRow, this.testApiResult);
    secApi.append(testRow);
    const secRun = el("section", { class: "yc-section" });
    secRun.append(el("h3", { class: "yc-section-title" }, "\u8FD0\u884C\u7B56\u7565\u4E0E\u5F02\u6B65 MVU"));
    const delayField = el("label", { class: "yc-field" });
    delayField.append(el("span", { class: "yc-label" }, "\u8F6E\u95F4\u5EF6\u8FDF\uFF08\u79D2\uFF09"));
    this.roundDelayInput = el("input", { class: "yc-input", type: "number", min: "0", max: "60", step: "0.5" });
    this.roundDelayInput.addEventListener("change", () => this.saveGlobalFromForm());
    delayField.append(this.roundDelayInput);
    secRun.append(delayField);
    const mvuToggle = el("label", { class: "yc-check" });
    this.waitForMvuCheck = el("input", { type: "checkbox" });
    this.waitForMvuCheck.addEventListener("change", () => this.saveGlobalFromForm());
    mvuToggle.append(this.waitForMvuCheck, "\u7B49\u5F85\u5F02\u6B65 MVU \u53D8\u91CF\u66F4\u65B0\uFF08\u542B\u989D\u5916\u6A21\u578B\u89E3\u6790\uFF09\u5B8C\u6210\u540E\u518D\u5F00\u4E0B\u4E00\u8F6E");
    secRun.append(mvuToggle);
    const mvuGrid = el("div", { class: "yc-grid-2" });
    const mvuTimeoutField = el("label", { class: "yc-field" });
    mvuTimeoutField.append(el("span", { class: "yc-label" }, "MVU \u7B49\u5F85\u4E0A\u9650\uFF08\u79D2\uFF09"));
    this.mvuTimeoutInput = el("input", { class: "yc-input", type: "number", min: "5", max: "180" });
    this.mvuTimeoutInput.addEventListener("change", () => this.saveGlobalFromForm());
    mvuTimeoutField.append(this.mvuTimeoutInput);
    const retryField = el("label", { class: "yc-field" });
    retryField.append(el("span", { class: "yc-label" }, "\u5931\u8D25\u81EA\u52A8\u91CD\u8BD5\u6B21\u6570 (0-10)"));
    this.maxRetriesInput = el("input", { class: "yc-input", type: "number", min: "0", max: "10" });
    this.maxRetriesInput.addEventListener("change", () => this.saveGlobalFromForm());
    retryField.append(this.maxRetriesInput);
    mvuGrid.append(mvuTimeoutField, retryField);
    secRun.append(mvuGrid);
    const retryDelayField = el("label", { class: "yc-field" });
    retryDelayField.append(el("span", { class: "yc-label" }, "\u5931\u8D25\u91CD\u8BD5\u7B49\u5F85\u95F4\u9694\uFF08\u79D2\uFF0C\u4F5C\u7528\u4E8E\u73A9\u5BB6\u4E0E\u89D2\u8272\u751F\u6210\uFF09"));
    this.retryDelayInput = el("input", { class: "yc-input", type: "number", min: "1", max: "60" });
    this.retryDelayInput.addEventListener("change", () => this.saveGlobalFromForm());
    retryDelayField.append(this.retryDelayInput);
    secRun.append(retryDelayField);
    const showBallLabel = el("label", { class: "yc-check" });
    this.showBallCheck = el("input", { type: "checkbox" });
    this.showBallCheck.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.applyEnabledState();
    });
    showBallLabel.append(this.showBallCheck, "\u663E\u793A\u53F3\u4E0B\u89D2\u60AC\u6D6E\u6309\u94AE");
    secRun.append(showBallLabel);
    const ioRow = el("div", { class: "yc-row-gap", style: "margin-top:4px;" });
    const exportBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5BFC\u51FA\u5168\u90E8\u65B9\u6848 JSON");
    exportBtn.addEventListener("click", () => this.handleExportProfiles());
    const importBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5BFC\u5165\u65B9\u6848 JSON");
    importBtn.addEventListener("click", () => this.handleImportProfiles());
    ioRow.append(exportBtn, importBtn);
    secRun.append(ioRow);
    pane.append(secApi, secRun);
    return pane;
  }
  buildConfigPromptPane() {
    const pane = el("div", { class: "yc-config-pane yc-hidden" });
    const secPrompt = el("section", { class: "yc-section" });
    const promptHead = el("div", { class: "yc-section-head" });
    promptHead.append(el("h3", { class: "yc-section-title" }, "Prompt \u6A21\u677F\u914D\u7F6E"));
    const resetPromptBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u6062\u590D\u9ED8\u8BA4");
    resetPromptBtn.addEventListener("click", () => {
      this.systemPromptInput.value = DEFAULT_SYSTEM_TEMPLATE;
      this.turnPromptInput.value = DEFAULT_TURN_TEMPLATE;
      this.saveGlobalFromForm();
      notifyToast("\u5DF2\u6062\u590D\u9ED8\u8BA4 Prompt \u6A21\u677F", "info");
    });
    promptHead.append(resetPromptBtn);
    secPrompt.append(promptHead);
    const cardToggle = el("label", { class: "yc-check" });
    this.includeCharCardCheck = el("input", { type: "checkbox" });
    this.includeCharCardCheck.addEventListener("change", () => this.saveGlobalFromForm());
    cardToggle.append(this.includeCharCardCheck, "\u5728 {{char_card}} \u4E2D\u6CE8\u5165\u89D2\u8272\u5361\u63CF\u8FF0\u4E0E\u573A\u666F");
    secPrompt.append(cardToggle);
    const sysField = el("label", { class: "yc-field" });
    sysField.append(el("span", { class: "yc-label" }, "System Prompt \u6A21\u677F"));
    this.systemPromptInput = el("textarea", { class: "yc-textarea yc-code-textarea" });
    this.systemPromptInput.addEventListener("change", () => this.saveGlobalFromForm());
    sysField.append(this.systemPromptInput);
    const turnField = el("label", { class: "yc-field" });
    turnField.append(el("span", { class: "yc-label" }, "\u6BCF\u8F6E\u672B\u6761\u6307\u4EE4\u6A21\u677F"));
    this.turnPromptInput = el("textarea", { class: "yc-textarea yc-code-textarea", style: "min-height: 54px;" });
    this.turnPromptInput.addEventListener("change", () => this.saveGlobalFromForm());
    turnField.append(this.turnPromptInput);
    secPrompt.append(
      sysField,
      turnField,
      el(
        "p",
        { class: "yc-hint" },
        "\u53EF\u7528\u53D8\u91CF\uFF1A{{user}} {{char}} {{persona}} {{rules}} {{task}} {{worldbook}} {{variables}} {{ai_stop_rule}} {{char_card}} {{char_description}} {{char_personality}} {{scenario}} {{round}} {{total_rounds}}\uFF0C\u652F\u6301 {{#if \u53D8\u91CF}}...{{/if}}\u3002"
      )
    );
    const secDef = el("section", { class: "yc-section" });
    secDef.append(el("h3", { class: "yc-section-title" }, "\u5168\u5C40\u9ED8\u8BA4\u4EFB\u52A1"));
    const defTaskField = el("label", { class: "yc-field" });
    defTaskField.append(el("span", { class: "yc-label" }, "\u672C\u804A\u5929\u672A\u586B\u4EFB\u52A1\u65F6\u751F\u6548"));
    this.defaultTaskInput = el("textarea", {
      class: "yc-textarea",
      placeholder: "\u4F8B\u5982\uFF1A\u4FDD\u6301\u5408\u7406\u4EBA\u8BBE\u81EA\u7136\u63A8\u8FDB\u5267\u60C5\uFF0C\u9047\u5230\u9009\u9879\u4F18\u5148\u63A2\u7D22\u65B0\u5206\u652F"
    });
    this.defaultTaskInput.addEventListener("change", () => this.saveGlobalFromForm());
    defTaskField.append(this.defaultTaskInput);
    secDef.append(defTaskField);
    pane.append(secPrompt, secDef);
    return pane;
  }
  // ==================== Floating Panel (High-Frequency: Task + Context/Regex/Worldbooks) ====================
  buildRunnerHeader() {
    const header = el("header", { class: "yc-header" });
    const brand = el("div", { class: "yc-brand" });
    const titleRow = el("div", { class: "yc-title-row" });
    const title = el("span", { class: "yc-title" }, "YamadaCoop");
    this.badgeEl = el("span", { class: "yc-badge", "data-state": "idle" }, "\u5C31\u7EEA");
    this.timerEl = el("span", { class: "yc-timer yc-hidden", title: "\u672C\u6B21\u8FD0\u884C\u8BA1\u65F6" }, "00:00");
    titleRow.append(title, this.badgeEl, this.timerEl);
    this.subtitleEl = el("div", { class: "yc-subtitle" }, "\u672A\u9009\u62E9\u89D2\u8272");
    brand.append(titleRow, this.subtitleEl);
    const headerActions = el("div", { class: "yc-row-gap" });
    const configBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button", title: "\u5728\u9152\u9986\u6269\u5C55\u9762\u677F\u4E2D\u914D\u7F6E API \u4E0E Prompt" }, "\u2699 \u5168\u5C40\u8BBE\u7F6E");
    configBtn.addEventListener("click", () => this.openConfig("api"));
    const closeBtn = el(
      "button",
      { class: "yc-icon-btn", type: "button", title: "\u5173\u95ED\u9762\u677F (Esc)", "aria-label": "\u5173\u95ED\u9762\u677F" },
      "\xD7"
    );
    closeBtn.addEventListener("click", () => this.close());
    headerActions.append(configBtn, closeBtn);
    header.append(brand, headerActions);
    return header;
  }
  buildRunnerTabs() {
    const nav = el("nav", { class: "yc-tabs", style: "padding: 0 14px;" });
    this.runnerTabTaskBtn = el("button", { class: "yc-tab yc-active", type: "button" }, "\u4EFB\u52A1");
    this.runnerTabContextBtn = el("button", { class: "yc-tab", type: "button" }, "\u4E0A\u4E0B\u6587 / \u4E16\u754C\u4E66");
    this.runnerTabLogsBtn = el("button", { class: "yc-tab", type: "button" }, "\u65E5\u5FD7");
    this.runnerTabTaskBtn.addEventListener("click", () => this.switchRunnerTab("task"));
    this.runnerTabContextBtn.addEventListener("click", () => this.switchRunnerTab("context"));
    this.runnerTabLogsBtn.addEventListener("click", () => this.switchRunnerTab("logs"));
    nav.append(this.runnerTabTaskBtn, this.runnerTabContextBtn, this.runnerTabLogsBtn);
    return nav;
  }
  buildRunnerBody() {
    const body = el("div", { class: "yc-body" });
    this.runnerPaneTask = this.buildRunnerTaskPane();
    this.runnerPaneContext = this.buildRunnerContextPane();
    this.runnerPaneLogs = this.buildRunnerLogsPane();
    body.append(this.runnerPaneTask, this.runnerPaneContext, this.runnerPaneLogs);
    return body;
  }
  buildRunnerLogsPane() {
    const pane = el("div", { class: "yc-runner-pane yc-runner-pane-task yc-hidden" });
    const head = el("div", { class: "yc-row-between", style: "flex-shrink:0;" });
    this.logSummaryEl = el("span", { class: "yc-hint" }, "\u6682\u65E0\u8FD0\u884C\u65E5\u5FD7");
    const btns = el("div", { class: "yc-row-gap" });
    const copyBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u590D\u5236\u65E5\u5FD7");
    copyBtn.addEventListener("click", () => {
      const text = this.cachedLogs.map((item) => {
        const ts = new Date(item.timestamp).toTimeString().slice(0, 8);
        const dur = item.durationMs !== void 0 ? ` (${(item.durationMs / 1e3).toFixed(1)}s)` : "";
        return `[${ts}][R${item.round}][${item.level.toUpperCase()}] ${item.message}${dur}`;
      }).join("\n");
      if (!text) return;
      void navigator.clipboard?.writeText(text).then(
        () => notifyToast("\u5DF2\u590D\u5236\u8FD0\u884C\u65E5\u5FD7", "success"),
        () => notifyToast("\u590D\u5236\u5931\u8D25", "error")
      );
    });
    const clearBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u6E05\u7A7A");
    clearBtn.addEventListener("click", () => this.runner.clearLogs());
    btns.append(copyBtn, clearBtn);
    head.append(this.logSummaryEl, btns);
    this.logListEl = el("div", { class: "yc-log-list" });
    pane.append(head, this.logListEl);
    return pane;
  }
  buildRunnerTaskPane() {
    const pane = el("div", { class: "yc-runner-pane yc-runner-pane-task" });
    const profileBar = el("div", { class: "yc-row-gap", style: "flex-shrink:0;" });
    this.savedProfileSelect = el("select", { class: "yc-select", style: "flex:1;min-width:0;height:28px;font-size:12px;" });
    this.savedProfileSelect.addEventListener("change", () => {
      const id = this.savedProfileSelect.value;
      if (id) this.applySavedProfile(id);
    });
    const saveProfBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button", title: "\u5C06\u5F53\u524D\u4EFB\u52A1\u3001\u6B63\u5219\u3001\u4E16\u754C\u4E66\u3001Prompt \u4E0E API \u4FDD\u5B58\u4E3A\u547D\u540D\u65B9\u6848" }, "\u4FDD\u5B58\u65B9\u6848");
    saveProfBtn.addEventListener("click", () => this.handleSaveProfile());
    const delProfBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button", title: "\u5220\u9664\u5F53\u524D\u9009\u4E2D\u7684\u65B9\u6848" }, "\u5220");
    delProfBtn.addEventListener("click", () => this.handleDeleteProfile());
    profileBar.append(this.savedProfileSelect, saveProfBtn, delProfBtn);
    const ctxBox = el("div", { class: "yc-context-box" });
    const boxHead = el("div", { class: "yc-box-head" });
    boxHead.append(el("span", void 0, "\u6700\u8FD1\u5BF9\u8BDD\u901F\u89C8"));
    const refreshBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5237\u65B0");
    refreshBtn.addEventListener("click", () => this.refreshChatView());
    boxHead.append(refreshBtn);
    this.historyEl = el("div", { class: "yc-history" });
    ctxBox.append(boxHead, this.historyEl);
    const controls = el("div", { class: "yc-play-controls" });
    const taskField = el("label", { class: "yc-field" });
    taskField.append(el("span", { class: "yc-label" }, "\u672C\u6B21\u4EFB\u52A1\u76EE\u6807\uFF08\u6309\u804A\u5929\u4FDD\u5B58\uFF0C\u7559\u7A7A\u7528\u5168\u5C40\u9ED8\u8BA4\uFF09"));
    this.taskInput = el("textarea", {
      class: "yc-textarea",
      style: "min-height: 54px;",
      placeholder: "\u4F8B\u5982\uFF1A\u4FDD\u6301\u5584\u826F\u9009\u9879\uFF0C\u4E3B\u52A8\u524D\u5F80\u7070\u96FE\u8C37\u63A8\u8FDB\u300A\u96FE\u4EBA\u7684\u65B0\u5973\u738B\u300B\u8D70\u5411\u300C\u7ACB\u738B\u300D\u7ED3\u5C40"
    });
    this.taskInput.addEventListener("change", () => this.saveChatFromForm());
    taskField.append(this.taskInput);
    const taskMetaRow = el("div", { class: "yc-row-between" });
    const roundsWrap = el("label", { class: "yc-rounds-wrap" });
    this.roundsInput = el("input", {
      class: "yc-input yc-rounds-input",
      type: "number",
      min: "1",
      max: "500",
      value: String(this.globalSettings.defaultRounds)
    });
    this.roundsInput.addEventListener("change", () => {
      const val = Math.max(1, Math.min(500, Math.round(Number(this.roundsInput.value) || 1)));
      this.roundsInput.value = String(val);
      this.chatState = this.host.writeChatState({ ...this.chatState, rounds: val });
    });
    roundsWrap.append("\u8FD0\u884C", this.roundsInput, "\u8F6E");
    const chips = el("div", { class: "yc-chips" });
    for (const presetN of [10, 30, 100]) {
      const chip = el("button", { class: "yc-chip", type: "button" }, `${presetN}\u8F6E`);
      chip.addEventListener("click", () => {
        this.roundsInput.value = String(presetN);
        this.chatState = this.host.writeChatState({ ...this.chatState, rounds: presetN });
      });
      chips.append(chip);
    }
    taskMetaRow.append(roundsWrap, chips);
    const aiStopLabel = el("label", { class: "yc-check" });
    this.enableAiStopCheck = el("input", { type: "checkbox" });
    this.enableAiStopCheck.addEventListener("change", () => this.saveGlobalFromForm());
    aiStopLabel.append(this.enableAiStopCheck, "\u5141\u8BB8 AI \u4E3B\u52A8\u5224\u5B9A\u505C\u6B62\uFF08\u8F93\u51FA [YAMADA_STOP: \u539F\u56E0]\uFF09");
    const stopField = el("label", { class: "yc-field" });
    this.stopRegexInput = el("input", {
      class: "yc-input",
      type: "text",
      placeholder: "\u53EF\u9009\u786C\u505C\u6B62\u6B63\u5219\uFF08\u5339\u914D\u63D0\u53D6\u540E\u56DE\u590D\uFF0C\u5982\uFF1A\u5F80\u4E8B\u5F52\u6863|\u7EC8\u5C40\uFF09"
    });
    this.stopRegexInput.addEventListener("change", () => this.saveChatFromForm());
    stopField.append(this.stopRegexInput);
    this.manualInput = el("textarea", {
      class: "yc-textarea",
      style: "min-height: 44px;",
      placeholder: "\u53EF\u9009\uFF1A\u624B\u52A8\u8F93\u5165\u4E00\u8F6E\u884C\u52A8\uFF08\u7559\u7A7A\u5219\u6309\u4E0A\u65B9\u4EFB\u52A1\u81EA\u52A8\u8DD1\uFF1BCtrl+Enter \u53D1\u9001\uFF09"
    });
    this.manualInput.addEventListener("input", () => this.updateRunButtonLabel());
    this.manualInput.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        void this.handleRun();
      }
    });
    const actionRow = el("div", { class: "yc-action-row" });
    this.statusBar = el("div", { class: "yc-status-bar", style: "flex:1;min-width:0;", "data-error": "false" }, "\u5C31\u7EEA");
    const btnGroup = el("div", { class: "yc-btn-group" });
    this.dryRunBtn = el("button", { class: "yc-btn", type: "button", title: "\u4EC5\u9884\u89C8\u53D1\u7ED9\u6D4B\u8BD5 AI \u7684\u5B8C\u6574 Prompt\uFF0C\u4E0D\u53D1\u9001\u8BF7\u6C42" }, "\u9884\u89C8");
    this.dryRunBtn.addEventListener("click", () => void this.handleDryRun());
    this.stopBtn = el("button", { class: "yc-btn yc-btn-danger yc-hidden", type: "button" }, "\u505C\u6B62");
    this.stopBtn.addEventListener("click", () => this.runner.stop());
    this.runBtn = el("button", { class: "yc-btn yc-btn-primary", type: "button" }, "\u5F00\u59CB\u4EFB\u52A1");
    this.runBtn.addEventListener("click", () => void this.handleRun());
    btnGroup.append(this.dryRunBtn, this.stopBtn, this.runBtn);
    actionRow.append(this.statusBar, btnGroup);
    controls.append(taskField, taskMetaRow, aiStopLabel, stopField, this.manualInput, actionRow);
    pane.append(profileBar, ctxBox, controls);
    return pane;
  }
  buildRunnerContextPane() {
    const pane = el("div", { class: "yc-runner-pane yc-hidden" });
    const secRules = el("section", { class: "yc-section", style: "padding-top: 2px;" });
    const rulesHead = el("div", { class: "yc-section-head" });
    rulesHead.append(el("h3", { class: "yc-section-title" }, "\u73A9\u5BB6\u626E\u6F14\u6307\u5357\u4E0E\u8D44\u6599\u6765\u6E90"));
    const editPromptBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button", title: "\u6253\u5F00\u5B8C\u6574 System / \u6BCF\u8F6E Prompt \u6A21\u677F" }, "\u5B8C\u6574 Prompt \u6A21\u677F");
    editPromptBtn.addEventListener("click", () => this.openConfig("prompt"));
    rulesHead.append(editPromptBtn);
    secRules.append(rulesHead);
    const rulesField = el("label", { class: "yc-field" });
    rulesField.append(el("span", { class: "yc-label" }, "\u73A9\u5BB6\u626E\u6F14\u6307\u5357\u4E0E\u8F93\u51FA\u7EA6\u675F\uFF08\u6027\u683C\u3001\u89C6\u89D2\u3001\u5B57\u6570\u4E0A\u9650\u7B49\uFF0C\u4E0D\u5C5E\u4E8E\u4EFB\u52A1\u76EE\u6807\uFF09"));
    this.globalRulesInput = el("textarea", {
      class: "yc-textarea",
      style: "min-height: 52px;",
      placeholder: "\u4F8B\u5982\uFF1A\u6027\u683C\u51B7\u9759\u8C28\u614E\u3001\u5584\u7528\u89C2\u5BDF\u548C\u63D0\u95EE\uFF1B\u6BCF\u6B21\u8F93\u51FA\u63A7\u5236\u5728 100 \u5B57\u4EE5\u5185\uFF0C\u53EA\u5199\u5177\u4F53\u884C\u52A8\u4E0E\u5BF9\u8BDD\uFF0C\u4E0D\u8981\u5199\u5197\u957F\u5FC3\u7406\u72EC\u767D"
    });
    this.globalRulesInput.addEventListener("change", () => this.saveGlobalFromForm());
    rulesField.append(this.globalRulesInput);
    const personaToggle = el("label", { class: "yc-check" });
    this.includePersonaCheck = el("input", { type: "checkbox" });
    this.includePersonaCheck.addEventListener("change", () => this.saveGlobalFromForm());
    personaToggle.append(this.includePersonaCheck, "\u6CE8\u5165\u73A9\u5BB6\u81EA\u5DF1\u7684\u89D2\u8272\u8BBE\u5B9A\uFF08\u9876\u90E8\u7B11\u8138 Persona\uFF09");
    secRules.append(rulesField, personaToggle);
    const secScope = el("section", { class: "yc-section" });
    secScope.append(el("h3", { class: "yc-section-title" }, "\u4E0A\u4E0B\u6587\u53EF\u89C1\u8303\u56F4"));
    const gridScope = el("div", { class: "yc-grid-2" });
    const winField = el("label", { class: "yc-field" });
    winField.append(el("span", { class: "yc-label" }, "\u53EF\u89C1\u6700\u8FD1\u697C\u6570 (1-200)"));
    this.historyWindowInput = el("input", { class: "yc-input", type: "number", min: "1", max: "200" });
    this.historyWindowInput.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    winField.append(this.historyWindowInput);
    const maxField = el("label", { class: "yc-field" });
    maxField.append(el("span", { class: "yc-label" }, "\u5355\u6761\u5B57\u6570\u4E0A\u9650 (0\u4E0D\u9650)"));
    this.maxCharsInput = el("input", { class: "yc-input", type: "number", min: "0", max: "50000", step: "200" });
    this.maxCharsInput.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    maxField.append(this.maxCharsInput);
    gridScope.append(winField, maxField);
    const roleField = el("label", { class: "yc-field" });
    roleField.append(el("span", { class: "yc-label" }, "\u5305\u542B\u6D88\u606F\u89D2\u8272"));
    this.roleFilterSelect = el("select", { class: "yc-select" });
    this.roleFilterSelect.append(
      el("option", { value: "all" }, "\u5168\u90E8\u6D88\u606F\uFF08\u7528\u6237 + \u89D2\u8272 + \u7CFB\u7EDF\uFF09"),
      el("option", { value: "dialog" }, "\u4EC5\u5BF9\u8BDD\uFF08\u7528\u6237 + \u89D2\u8272\uFF09"),
      el("option", { value: "assistant_only" }, "\u4EC5\u89D2\u8272\u56DE\u590D\uFF08assistant\uFF09")
    );
    this.roleFilterSelect.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    roleField.append(this.roleFilterSelect);
    secScope.append(gridScope, roleField);
    const secRegex = el("section", { class: "yc-section" });
    secRegex.append(el("h3", { class: "yc-section-title" }, "\u6B63\u5219\u63D0\u53D6\u4E0E\u5B9E\u65F6\u9884\u89C8"));
    const regexToggle = el("label", { class: "yc-check" });
    this.regexEnabledCheck = el("input", { type: "checkbox" });
    this.regexEnabledCheck.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    regexToggle.append(this.regexEnabledCheck, "\u542F\u7528\u6B63\u5219\u63D0\u53D6\uFF08\u5265\u79BB\u72B6\u6001\u680F / \u53D8\u91CF\u5757\uFF0C\u53EA\u4FDD\u7559\u6B63\u6587\uFF09");
    secRegex.append(regexToggle);
    this.regexFieldsWrap = el("div", { class: "yc-field yc-hidden", style: "gap:8px;" });
    const scopeOnlyLabel = el("label", { class: "yc-check" });
    this.regexAssistantOnlyCheck = el("input", { type: "checkbox" });
    this.regexAssistantOnlyCheck.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    scopeOnlyLabel.append(this.regexAssistantOnlyCheck, "\u4EC5\u5BF9\u89D2\u8272\u56DE\u590D (assistant) \u5E94\u7528\u6B63\u5219\uFF08\u907F\u514D\u8BEF\u5220\u73A9\u5BB6\u53D1\u8A00\uFF09");
    const patField = el("label", { class: "yc-field" });
    patField.append(el("span", { class: "yc-label" }, "\u6B63\u5219\u8868\u8FBE\u5F0F\uFF08\u4F8B\u5982\uFF1A<content>([\\s\\S]*?)</content>\uFF09"));
    this.regexPatternInput = el("input", {
      class: "yc-input",
      type: "text",
      placeholder: "<content>([\\s\\S]*?)</content>"
    });
    const onRegexInputDebounced = () => {
      if (this.regexDebounceTimer) clearTimeout(this.regexDebounceTimer);
      this.regexDebounceTimer = setTimeout(() => {
        this.saveGlobalFromForm();
        this.updateRegexPreview();
      }, 250);
    };
    this.regexPatternInput.addEventListener("input", onRegexInputDebounced);
    patField.append(this.regexPatternInput);
    const regexGrid = el("div", { class: "yc-grid-2" });
    const flagsField = el("label", { class: "yc-field" });
    flagsField.append(el("span", { class: "yc-label" }, "Flags"));
    this.regexFlagsInput = el("input", { class: "yc-input", type: "text", placeholder: "gs" });
    this.regexFlagsInput.addEventListener("input", onRegexInputDebounced);
    flagsField.append(this.regexFlagsInput);
    const modeField = el("label", { class: "yc-field" });
    modeField.append(el("span", { class: "yc-label" }, "\u63D0\u53D6\u5185\u5BB9"));
    this.regexModeSelect = el("select", { class: "yc-select" });
    this.regexModeSelect.append(
      el("option", { value: "group1" }, "\u4F18\u5148\u7B2C 1 \u6355\u83B7\u7EC4"),
      el("option", { value: "full_match" }, "\u6574\u6BB5\u5339\u914D\u7ED3\u679C")
    );
    this.regexModeSelect.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    modeField.append(this.regexModeSelect);
    regexGrid.append(flagsField, modeField);
    const noMatchField = el("label", { class: "yc-field" });
    noMatchField.append(el("span", { class: "yc-label" }, "\u67D0\u6761\u6D88\u606F\u672A\u547D\u4E2D\u65F6"));
    this.regexNoMatchSelect = el("select", { class: "yc-select" });
    this.regexNoMatchSelect.append(
      el("option", { value: "fallback_original" }, "\u4FDD\u7559\u8BE5\u6761\u539F\u6587"),
      el("option", { value: "skip_message" }, "\u8DF3\u8FC7\u8BE5\u6761\u6D88\u606F")
    );
    this.regexNoMatchSelect.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.updateRegexPreview();
    });
    noMatchField.append(this.regexNoMatchSelect);
    this.regexFieldsWrap.append(scopeOnlyLabel, patField, regexGrid, noMatchField);
    secRegex.append(this.regexFieldsWrap);
    const previewBox = el("div", { class: "yc-regex-preview-box" });
    const previewHead = el("div", { class: "yc-box-head" });
    this.regexStatusHint = el("span", { class: "yc-hint" }, "\u5B9E\u65F6\u63D0\u53D6\u9884\u89C8");
    this.regexPreviewToggleBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u9884\u89C8\uFF1A\u63D0\u53D6\u540E");
    this.regexPreviewToggleBtn.addEventListener("click", () => {
      this.regexPreviewRaw = !this.regexPreviewRaw;
      this.regexPreviewToggleBtn.textContent = this.regexPreviewRaw ? "\u9884\u89C8\uFF1A\u539F\u6587" : "\u9884\u89C8\uFF1A\u63D0\u53D6\u540E";
      this.updateRegexPreview();
    });
    previewHead.append(this.regexStatusHint, this.regexPreviewToggleBtn);
    this.regexPreviewListEl = el("div", { class: "yc-regex-preview-list" });
    previewBox.append(previewHead, this.regexPreviewListEl);
    secRegex.append(previewBox);
    const secAutoOpt = el("section", { class: "yc-section" });
    secAutoOpt.append(el("h3", { class: "yc-section-title" }, "\u9009\u9879\u76F4\u9009\uFF08\u547D\u4E2D\u5219\u8DF3\u8FC7\u73A9\u5BB6 AI \u76F4\u63A5\u53D1\u9001\uFF09"));
    const autoOptToggle = el("label", { class: "yc-check" });
    this.autoOptEnabledCheck = el("input", { type: "checkbox" });
    this.autoOptEnabledCheck.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.updateAutoOptionPreview();
    });
    autoOptToggle.append(this.autoOptEnabledCheck, "\u542F\u7528\u9009\u9879\u76F4\u9009\uFF08\u672A\u547D\u4E2D\u65F6\u81EA\u52A8\u56DE\u9000\u81F3\u73A9\u5BB6 AI\uFF09");
    secAutoOpt.append(autoOptToggle);
    this.autoOptFieldsWrap = el("div", { class: "yc-field yc-hidden", style: "gap:8px;" });
    const onAutoOptDebounced = () => {
      if (this.regexDebounceTimer) clearTimeout(this.regexDebounceTimer);
      this.regexDebounceTimer = setTimeout(() => {
        this.saveGlobalFromForm();
        this.updateAutoOptionPreview();
      }, 250);
    };
    const blkField = el("label", { class: "yc-field" });
    blkField.append(el("span", { class: "yc-label" }, "1. \u5B9A\u4F4D\u9009\u9879\u5757\u6B63\u5219\uFF08\u5982\uFF1A<options>([\\s\\S]*?)</options>\uFF09"));
    this.autoOptBlockInput = el("input", {
      class: "yc-input",
      type: "text",
      placeholder: "<options>([\\s\\S]*?)</options>"
    });
    this.autoOptBlockInput.addEventListener("input", onAutoOptDebounced);
    blkField.append(this.autoOptBlockInput);
    const itemField = el("label", { class: "yc-field" });
    itemField.append(el("span", { class: "yc-label" }, "2. \u5B9A\u4F4D\u5355\u6761\u9009\u9879\u6B63\u5219\uFF08\u5982\uFF1A^\\s*\\d+[\\.\u3001\\)]\\s*(.+)$\uFF09"));
    this.autoOptItemInput = el("input", {
      class: "yc-input",
      type: "text",
      placeholder: "^\\s*\\d+[\\.\u3001\\)]\\s*(.+)$"
    });
    this.autoOptItemInput.addEventListener("input", onAutoOptDebounced);
    itemField.append(this.autoOptItemInput);
    const optModeGrid = el("div", { class: "yc-grid-2" });
    const optModeField = el("label", { class: "yc-field" });
    optModeField.append(el("span", { class: "yc-label" }, "3. \u9009\u62E9\u65B9\u5F0F"));
    this.autoOptModeSelect = el("select", { class: "yc-select" });
    this.autoOptModeSelect.append(
      el("option", { value: "random" }, "\u968F\u673A\u9009\u62E9\u4E00\u4E2A\u9009\u9879"),
      el("option", { value: "fixed" }, "\u56FA\u5B9A\u9009\u62E9\u7B2C N \u4E2A\u9009\u9879"),
      el("option", { value: "cycle" }, "\u6309\u8F6E\u6B21\u987A\u5E8F\u8F6E\u9009 (1\u21922\u21923\u2026)")
    );
    this.autoOptModeSelect.addEventListener("change", () => {
      this.saveGlobalFromForm();
      this.autoOptFixedWrap.classList.toggle("yc-hidden", this.autoOptModeSelect.value !== "fixed");
    });
    optModeField.append(this.autoOptModeSelect);
    this.autoOptFixedWrap = el("label", { class: "yc-field yc-hidden" });
    this.autoOptFixedWrap.append(el("span", { class: "yc-label" }, "\u56FA\u5B9A\u5E8F\u53F7 (\u4ECE 1 \u5F00\u59CB)"));
    this.autoOptFixedInput = el("input", { class: "yc-input", type: "number", min: "1", max: "50" });
    this.autoOptFixedInput.addEventListener("change", () => this.saveGlobalFromForm());
    this.autoOptFixedWrap.append(this.autoOptFixedInput);
    optModeGrid.append(optModeField, this.autoOptFixedWrap);
    const optPrevBox = el("div", { class: "yc-regex-preview-box" });
    const optPrevHead = el("div", { class: "yc-box-head" });
    this.autoOptPreviewStatus = el("span", { class: "yc-hint" }, "\u5B9E\u65F6\u9009\u9879\u89E3\u6790\u9884\u89C8");
    const optRefreshBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5237\u65B0");
    optRefreshBtn.addEventListener("click", () => this.updateAutoOptionPreview());
    optPrevHead.append(this.autoOptPreviewStatus, optRefreshBtn);
    this.autoOptPreviewList = el("div", { class: "yc-regex-preview-list" });
    optPrevBox.append(optPrevHead, this.autoOptPreviewList);
    this.autoOptFieldsWrap.append(blkField, itemField, optModeGrid, optPrevBox);
    secAutoOpt.append(this.autoOptFieldsWrap);
    const secEntries = el("section", { class: "yc-section" });
    const entryHead = el("div", { class: "yc-section-head" });
    entryHead.append(el("h3", { class: "yc-section-title" }, "\u53EF\u89C1\u4E16\u754C\u4E66\u6761\u76EE\uFF08\u4F18\u5148\u663E\u793A\u5F53\u524D\u7ED1\u5B9A\uFF09"));
    const refreshBooksBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5237\u65B0");
    refreshBooksBtn.addEventListener("click", () => {
      this.entryCache.clear();
      void this.refreshWorldbookCatalogAndSelection(true);
    });
    entryHead.append(refreshBooksBtn);
    secEntries.append(entryHead);
    const scopeToggle = el("label", { class: "yc-check" });
    this.useChatEntriesCheck = el("input", { type: "checkbox" });
    this.useChatEntriesCheck.addEventListener("change", () => {
      this.saveChatFromForm();
      this.renderEntryList();
    });
    scopeToggle.append(this.useChatEntriesCheck, "\u4EC5\u5BF9\u5F53\u524D\u804A\u5929\u5355\u72EC\u52FE\u9009\u4E16\u754C\u4E66\u6761\u76EE");
    secEntries.append(scopeToggle);
    const bookRow = el("div", { class: "yc-row-gap" });
    this.bookSelect = el("select", { class: "yc-select", style: "flex:1;min-width:0;" });
    this.bookSelect.addEventListener("change", () => {
      this.activeBookName = this.bookSelect.value;
      void this.ensureActiveBookLoaded();
    });
    const selectAllBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u5168\u9009\u7B5B\u9009");
    selectAllBtn.addEventListener("click", () => this.batchToggleFilteredEntries(true));
    const clearBookBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u6E05\u7A7A\u672C\u4E66");
    clearBookBtn.addEventListener("click", () => this.batchToggleFilteredEntries(false));
    const clearAllBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button", title: "\u6E05\u7A7A\u6240\u6709\u4E16\u754C\u4E66\u7684\u52FE\u9009\u6761\u76EE" }, "\u6E05\u7A7A\u5168\u90E8");
    clearAllBtn.addEventListener("click", () => {
      this.writeActiveEntriesMap({});
      this.renderEntryList();
    });
    bookRow.append(this.bookSelect, selectAllBtn, clearBookBtn, clearAllBtn);
    secEntries.append(bookRow);
    this.entrySearchInput = el("input", {
      class: "yc-input",
      type: "search",
      placeholder: "\u6309\u6761\u76EE\u540D\u6216\u5173\u952E\u8BCD\u641C\u7D22\uFF08\u5982\uFF1A\u96FE\u4EBA\u7684\u65B0\u5973\u738B\uFF09\u2026"
    });
    this.entrySearchInput.addEventListener("input", () => {
      this.entrySearch = this.entrySearchInput.value.trim().toLowerCase();
      this.renderEntryList();
    });
    secEntries.append(this.entrySearchInput);
    this.entryListEl = el("div", { class: "yc-entry-list" });
    this.entryCountHint = el("p", { class: "yc-hint" }, "\u5DF2\u52FE\u9009 0 \u6761");
    const budgetField = el("label", { class: "yc-field" });
    budgetField.append(el("span", { class: "yc-label" }, "\u53EF\u89C1\u4E16\u754C\u4E66\u603B\u5B57\u6570\u4E0A\u9650"));
    this.loreBudgetInput = el("input", { class: "yc-input", type: "number", min: "500", max: "100000", step: "1000" });
    this.loreBudgetInput.addEventListener("change", () => this.saveGlobalFromForm());
    budgetField.append(this.loreBudgetInput);
    secEntries.append(this.entryListEl, this.entryCountHint, budgetField);
    const secVars = el("section", { class: "yc-section" });
    secVars.append(el("h3", { class: "yc-section-title" }, "\u53EF\u9009\uFF1AMVU \u53D8\u91CF\u6CE8\u5165\u4E0E\u72B6\u6001\u5B88\u536B"));
    const varPathField = el("label", { class: "yc-field" });
    varPathField.append(el("span", { class: "yc-label" }, "\u989D\u5916\u6CE8\u5165\u53D8\u91CF\u8DEF\u5F84\uFF08\u6CE8\u5165\u5230 {{variables}}\uFF0C\u7559\u7A7A\u4E0D\u6CE8\u5165\uFF09"));
    this.variablePathsInput = el("textarea", {
      class: "yc-textarea",
      style: "min-height: 44px;",
      placeholder: "\u4F8B\u5982\uFF1Astat_data.\u4E8B\u4EF6.\u96FE\u4EBA\u65B0\u5973\u738B"
    });
    this.variablePathsInput.addEventListener("change", () => this.saveGlobalFromForm());
    varPathField.append(this.variablePathsInput);
    const varGuardGrid = el("div", { class: "yc-grid-2" });
    const varStopField = el("label", { class: "yc-field" });
    varStopField.append(el("span", { class: "yc-label" }, "\u53D8\u91CF\u505C\u6B62\u6761\u4EF6\uFF08\u53EF\u9009\uFF09"));
    this.variableStopInput = el("input", {
      class: "yc-input",
      type: "text",
      placeholder: "stat_data.\u4E8B\u4EF6.\u96FE\u4EBA\u65B0\u5973\u738B.\u9636\u6BB5 == \u7EC8\u5C40"
    });
    this.variableStopInput.addEventListener("change", () => this.saveGlobalFromForm());
    varStopField.append(this.variableStopInput);
    const stallField = el("label", { class: "yc-field" });
    stallField.append(el("span", { class: "yc-label" }, "\u53D8\u91CF\u65E0\u53D8\u5316\u6682\u505C\u8F6E\u6570 (0\u5173)"));
    this.stallLimitInput = el("input", { class: "yc-input", type: "number", min: "0", max: "50" });
    this.stallLimitInput.addEventListener("change", () => this.saveGlobalFromForm());
    stallField.append(this.stallLimitInput);
    varGuardGrid.append(varStopField, stallField);
    secVars.append(varPathField, varGuardGrid);
    pane.append(secRules, secScope, secRegex, secAutoOpt, secEntries, secVars);
    return pane;
  }
  buildDryRunOverlay() {
    const overlay = el("div", { class: "yc-dryrun-overlay yc-hidden" });
    const header = el("header", { class: "yc-header" });
    const title = el("span", { class: "yc-title" }, "Dry-Run Prompt \u9884\u89C8");
    const actions = el("div", { class: "yc-row-gap" });
    const copyBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u590D\u5236\u5168\u6587");
    copyBtn.addEventListener("click", () => {
      if (!this.lastDryRunText) return;
      void navigator.clipboard?.writeText(this.lastDryRunText).then(
        () => notifyToast("\u5DF2\u590D\u5236 Dry-Run Prompt", "success"),
        () => notifyToast("\u590D\u5236\u5931\u8D25\uFF0C\u8BF7\u624B\u52A8\u9009\u4E2D\u590D\u5236", "error")
      );
    });
    const closeBtn = el("button", { class: "yc-btn yc-btn-sm", type: "button" }, "\u8FD4\u56DE");
    closeBtn.addEventListener("click", () => overlay.classList.add("yc-hidden"));
    actions.append(copyBtn, closeBtn);
    header.append(title, actions);
    this.dryRunStatsEl = el("div", { class: "yc-dryrun-stats" });
    this.dryRunListEl = el("div", { class: "yc-dryrun-list" });
    overlay.append(header, this.dryRunStatsEl, this.dryRunListEl);
    this.dryRunOverlay = overlay;
    return overlay;
  }
  // ==================== State Sync & Handlers ====================
  applyEnabledState() {
    const enabled = this.globalSettings.enabled;
    if (!enabled) {
      if (this.runner.getSnapshot().busy) {
        this.runner.stop();
      }
      this.close();
    }
    if (this.launcher) {
      this.launcher.classList.toggle("yc-hidden", !enabled || !this.globalSettings.showFloatingBall);
      this.launcher.style.bottom = `${this.globalSettings.ballBottom}px`;
      this.launcher.style.right = `${this.globalSettings.ballRight}px`;
    }
  }
  refreshApiCatalogs() {
    this.presetNames = this.host.getPresetNames();
    const profiles = this.host.getConnectionProfiles();
    if (this.profileSelect) {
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
    }
    if (this.plannerPresetSelect) {
      this.plannerPresetSelect.innerHTML = "";
      this.plannerPresetSelect.append(el("option", { value: "profile_default" }, "\u4F7F\u7528 Profile \u7ED1\u5B9A\u9884\u8BBE"));
      for (const name of this.presetNames) {
        this.plannerPresetSelect.append(el("option", { value: name }, name));
      }
    }
  }
  async refreshWorldbookCatalogAndSelection(forceReload = false) {
    this.worldbookNames = this.host.getWorldbookNames();
    this.boundWorldbooks = await this.host.getBoundWorldbooks();
    if (!this.bookSelect) return;
    this.bookSelect.innerHTML = "";
    if (this.worldbookNames.length === 0 && this.boundWorldbooks.length === 0) {
      this.bookSelect.append(el("option", { value: "" }, "\u5F53\u524D\u9152\u9986\u6CA1\u6709\u4E16\u754C\u4E66"));
      this.activeBookName = "";
      this.renderEntryList();
      return;
    }
    const boundSet = new Set(this.boundWorldbooks.map((b) => b.name));
    if (this.boundWorldbooks.length > 0) {
      const boundGroup = el("optgroup", { label: "\u5F53\u524D\u7ED1\u5B9A\uFF08\u804A\u5929 / \u89D2\u8272 / \u5168\u5C40\uFF09" });
      for (const b of this.boundWorldbooks) {
        const tagText = b.tags.map((t) => BIND_TAG_LABELS[t]).join("\xB7");
        boundGroup.append(el("option", { value: b.name }, `[${tagText}] ${b.name}`));
      }
      this.bookSelect.append(boundGroup);
    }
    const others = this.worldbookNames.filter((n) => !boundSet.has(n));
    if (others.length > 0) {
      const otherGroup = el("optgroup", { label: this.boundWorldbooks.length > 0 ? "\u5176\u4ED6\u5168\u90E8\u4E16\u754C\u4E66" : "\u5168\u90E8\u4E16\u754C\u4E66" });
      for (const name of others) {
        otherGroup.append(el("option", { value: name }, name));
      }
      this.bookSelect.append(otherGroup);
    }
    const allValid = /* @__PURE__ */ new Set([...boundSet, ...others]);
    if (!this.activeBookName || !allValid.has(this.activeBookName)) {
      this.activeBookName = this.boundWorldbooks[0]?.name ?? others[0] ?? "";
    }
    this.bookSelect.value = this.activeBookName;
    await this.ensureActiveBookLoaded(forceReload);
  }
  syncSettingsToForm() {
    const g = this.globalSettings;
    const c = this.chatState;
    const eff = resolveEffectiveRunConfig(g, c);
    this.taskInput.value = c.task;
    this.roundsInput.value = String(eff.rounds);
    this.enableAiStopCheck.checked = g.enableAiStop;
    this.stopRegexInput.value = c.stopRegex;
    this.renderSavedProfilesSelect();
    this.globalRulesInput.value = g.promptTemplates.globalRules;
    this.includePersonaCheck.checked = g.promptTemplates.includePersona;
    this.historyWindowInput.value = String(g.contextFilter.historyWindow);
    this.roleFilterSelect.value = g.contextFilter.roleFilter;
    this.maxCharsInput.value = String(g.contextFilter.maxCharsPerMessage);
    this.regexEnabledCheck.checked = g.contextFilter.regexEnabled;
    this.regexAssistantOnlyCheck.checked = g.contextFilter.regexApplyScope === "assistant_only";
    this.regexPatternInput.value = g.contextFilter.regexPattern;
    this.regexFlagsInput.value = g.contextFilter.regexFlags;
    this.regexModeSelect.value = g.contextFilter.regexMode;
    this.regexNoMatchSelect.value = g.contextFilter.regexNoMatch;
    this.regexFieldsWrap.classList.toggle("yc-hidden", !g.contextFilter.regexEnabled);
    this.autoOptEnabledCheck.checked = g.autoOption.enabled;
    this.autoOptBlockInput.value = g.autoOption.blockPattern;
    this.autoOptItemInput.value = g.autoOption.itemPattern;
    this.autoOptModeSelect.value = g.autoOption.selectMode;
    this.autoOptFixedInput.value = String(g.autoOption.fixedIndex);
    this.autoOptFieldsWrap.classList.toggle("yc-hidden", !g.autoOption.enabled);
    this.autoOptFixedWrap.classList.toggle("yc-hidden", g.autoOption.selectMode !== "fixed");
    this.useChatEntriesCheck.checked = c.useCustomEntries;
    this.loreBudgetInput.value = String(g.loreBudgetChars);
    this.variablePathsInput.value = g.variablePaths;
    this.variableStopInput.value = g.variableStopExpr;
    this.stallLimitInput.value = String(g.stallLimitRounds);
    if (this.enabledMasterCheck) {
      this.enabledMasterCheck.checked = g.enabled;
    }
    if (this.apiModeSelect) {
      this.apiModeSelect.value = g.plannerApiMode;
      this.profileSelect.value = g.connectionProfileId;
      this.apiUrlInput.value = g.customApi.apiUrl;
      this.apiKeyInput.value = g.customApi.apiKey;
      this.apiModelInput.value = g.customApi.model;
      this.plannerPresetModeSelect.value = g.plannerPresetMode;
      this.plannerPresetSelect.value = g.plannerPresetName === "profile_default" || this.presetNames.includes(g.plannerPresetName) ? g.plannerPresetName : "profile_default";
      this.apiMaxTokensInput.value = String(g.plannerSampling.maxTokens);
      this.apiTempInput.value = g.plannerSampling.temperature !== null ? String(g.plannerSampling.temperature) : "";
      this.apiTopPInput.value = g.plannerSampling.topP !== null ? String(g.plannerSampling.topP) : "";
      this.apiFreqPenInput.value = g.plannerSampling.frequencyPenalty !== null ? String(g.plannerSampling.frequencyPenalty) : "";
      this.apiPresPenInput.value = g.plannerSampling.presencePenalty !== null ? String(g.plannerSampling.presencePenalty) : "";
      this.roundDelayInput.value = String(g.roundDelaySec);
      this.waitForMvuCheck.checked = g.waitForMvu;
      this.mvuTimeoutInput.value = String(g.mvuWaitTimeoutSec);
      this.maxRetriesInput.value = String(g.maxRetries);
      this.retryDelayInput.value = String(g.retryDelaySec);
      this.showBallCheck.checked = g.showFloatingBall;
      this.toggleApiModeSections(g.plannerApiMode);
      this.includeCharCardCheck.checked = g.promptTemplates.includeCharCard;
      this.systemPromptInput.value = g.promptTemplates.systemTemplate;
      this.turnPromptInput.value = g.promptTemplates.turnTemplate;
      this.defaultTaskInput.value = g.defaultTask;
    }
    this.renderEntryList();
  }
  toggleApiModeSections(mode) {
    this.profileWrap?.classList.toggle("yc-hidden", mode !== "profile");
    this.customApiWrap?.classList.toggle("yc-hidden", mode !== "custom");
    const pMode = this.plannerPresetModeSelect?.value || this.globalSettings.plannerPresetMode;
    this.plannerMinimalWrap?.classList.toggle("yc-hidden", mode === "tavern" || pMode !== "minimal");
    this.plannerExistingWrap?.classList.toggle("yc-hidden", mode === "tavern" || pMode !== "existing");
  }
  saveGlobalFromForm() {
    const next = {
      ...this.globalSettings,
      enabled: this.enabledMasterCheck ? this.enabledMasterCheck.checked : this.globalSettings.enabled,
      enableAiStop: this.enableAiStopCheck ? this.enableAiStopCheck.checked : this.globalSettings.enableAiStop,
      loreBudgetChars: Number(this.loreBudgetInput.value) || 12e3,
      variablePaths: this.variablePathsInput.value,
      variableStopExpr: this.variableStopInput.value,
      stallLimitRounds: Number(this.stallLimitInput.value) || 0,
      contextFilter: {
        historyWindow: Number(this.historyWindowInput.value) || 20,
        roleFilter: this.roleFilterSelect.value,
        maxCharsPerMessage: Number(this.maxCharsInput.value) || 0,
        regexEnabled: this.regexEnabledCheck.checked,
        regexApplyScope: this.regexAssistantOnlyCheck.checked ? "assistant_only" : "all",
        regexPattern: this.regexPatternInput.value,
        regexFlags: this.regexFlagsInput.value || "gs",
        regexMode: this.regexModeSelect.value,
        regexNoMatch: this.regexNoMatchSelect.value
      },
      autoOption: {
        enabled: this.autoOptEnabledCheck.checked,
        blockPattern: this.autoOptBlockInput.value,
        itemPattern: this.autoOptItemInput.value,
        selectMode: this.autoOptModeSelect.value,
        fixedIndex: Number(this.autoOptFixedInput.value) || 1
      },
      promptTemplates: {
        ...this.globalSettings.promptTemplates,
        globalRules: this.globalRulesInput.value,
        includePersona: this.includePersonaCheck.checked
      }
    };
    if (this.apiModeSelect) {
      const parseOpt = (v) => v.trim() === "" ? null : Number(v);
      next.plannerApiMode = this.apiModeSelect.value;
      next.connectionProfileId = this.profileSelect.value;
      next.plannerPresetMode = this.plannerPresetModeSelect.value;
      next.plannerPresetName = this.plannerPresetSelect.value || "profile_default";
      next.plannerSampling = {
        maxTokens: Number(this.apiMaxTokensInput.value) || 2048,
        temperature: parseOpt(this.apiTempInput.value),
        topP: parseOpt(this.apiTopPInput.value),
        frequencyPenalty: parseOpt(this.apiFreqPenInput.value),
        presencePenalty: parseOpt(this.apiPresPenInput.value)
      };
      next.customApi = {
        apiUrl: this.apiUrlInput.value.trim(),
        apiKey: this.apiKeyInput.value,
        model: this.apiModelInput.value.trim(),
        maxTokens: next.plannerSampling.maxTokens,
        temperature: next.plannerSampling.temperature ?? 0.7
      };
      next.replyPreset = "in_use";
      next.roundDelaySec = Number(this.roundDelayInput.value) || 0;
      next.waitForMvu = this.waitForMvuCheck.checked;
      next.mvuWaitTimeoutSec = Number(this.mvuTimeoutInput.value) || 45;
      next.maxRetries = Number(this.maxRetriesInput.value);
      next.retryDelaySec = Number(this.retryDelayInput.value) || 3;
      next.showFloatingBall = this.showBallCheck.checked;
      next.promptTemplates = {
        ...next.promptTemplates,
        includeCharCard: this.includeCharCardCheck.checked,
        systemTemplate: this.systemPromptInput.value,
        turnTemplate: this.turnPromptInput.value
      };
      next.defaultTask = this.defaultTaskInput.value;
    }
    this.globalSettings = this.host.writeGlobalSettings(next);
    this.regexFieldsWrap.classList.toggle("yc-hidden", !this.globalSettings.contextFilter.regexEnabled);
    this.autoOptFieldsWrap.classList.toggle("yc-hidden", !this.globalSettings.autoOption.enabled);
    this.autoOptFixedWrap.classList.toggle("yc-hidden", this.globalSettings.autoOption.selectMode !== "fixed");
    this.toggleApiModeSections(this.globalSettings.plannerApiMode);
  }
  saveChatFromForm() {
    this.chatState = this.host.writeChatState({
      ...this.chatState,
      task: this.taskInput.value,
      stopRegex: this.stopRegexInput.value.trim(),
      useCustomEntries: this.useChatEntriesCheck ? this.useChatEntriesCheck.checked : this.chatState.useCustomEntries
    });
  }
  updateRegexPreview() {
    if (!this.regexPreviewListEl) return;
    const raw = this.host.getRecentMessages(this.globalSettings.contextFilter.historyWindow);
    const res = filterContextMessages(raw, this.globalSettings.contextFilter);
    if (res.regexError) {
      this.regexStatusHint.className = "yc-hint yc-hint-error";
      this.regexStatusHint.textContent = `\u6B63\u5219\u8BED\u6CD5\u9519\u8BEF\uFF1A${res.regexError}`;
      this.regexPreviewListEl.innerHTML = "";
      this.regexPreviewListEl.append(el("div", { class: "yc-empty" }, "\u8BF7\u4FEE\u6B63\u6B63\u5219\u8868\u8FBE\u5F0F\u540E\u518D\u9884\u89C8"));
      return;
    }
    this.regexStatusHint.className = "yc-hint";
    this.regexStatusHint.textContent = `\u4FDD\u7559 ${res.keptCount} \u6761 / \u8DF3\u8FC7 ${res.skippedCount} \u6761 \xB7 ${res.totalChars} \u5B57`;
    const displayList = this.regexPreviewRaw ? raw.filter((m) => !m.isHidden && m.message.trim()) : res.messages;
    this.regexPreviewListEl.innerHTML = "";
    if (displayList.length === 0) {
      this.regexPreviewListEl.append(
        el("div", { class: "yc-empty" }, this.regexPreviewRaw ? "\u6682\u65E0\u804A\u5929\u8BB0\u5F55" : "\u5F53\u524D\u6B63\u5219\u672A\u63D0\u53D6\u5230\u4EFB\u4F55\u5185\u5BB9")
      );
      return;
    }
    for (const msg of displayList) {
      const card = el("article", { class: "yc-msg", "data-role": msg.role });
      card.append(
        el("div", { class: "yc-msg-name" }, `${msg.name} (${msg.message.length}\u5B57)`),
        el("div", { class: "yc-msg-text" }, msg.message)
      );
      this.regexPreviewListEl.append(card);
    }
    this.regexPreviewListEl.scrollTop = this.regexPreviewListEl.scrollHeight;
  }
  updateAutoOptionPreview() {
    if (!this.autoOptPreviewList || !this.globalSettings.autoOption.enabled) return;
    const raw = this.host.getRecentMessages(6);
    const lastAssistant = [...raw].reverse().find((m) => m.role === "assistant");
    this.autoOptPreviewList.innerHTML = "";
    if (!lastAssistant) {
      this.autoOptPreviewStatus.className = "yc-hint";
      this.autoOptPreviewStatus.textContent = "\u6682\u65E0\u89D2\u8272\u56DE\u590D\u53EF\u4F9B\u9884\u89C8";
      this.autoOptPreviewList.append(el("div", { class: "yc-empty" }, "\u6682\u65E0\u89D2\u8272\u56DE\u590D"));
      return;
    }
    const res = extractAutoOptions(lastAssistant.message, this.globalSettings.autoOption);
    if (res.error) {
      this.autoOptPreviewStatus.className = "yc-hint yc-hint-error";
      this.autoOptPreviewStatus.textContent = res.error;
      this.autoOptPreviewList.append(el("div", { class: "yc-empty" }, "\u8BF7\u4FEE\u6B63\u6B63\u5219\u8868\u8FBE\u5F0F"));
      return;
    }
    this.autoOptPreviewStatus.className = "yc-hint";
    if (!res.matchedBlock) {
      this.autoOptPreviewStatus.textContent = "\u6700\u65B0\u56DE\u590D\u672A\u547D\u4E2D\u5B9A\u4F4D\u5757\uFF08\u5C06\u56DE\u9000\u73A9\u5BB6 AI\uFF09";
      this.autoOptPreviewList.append(el("div", { class: "yc-empty" }, "\u672A\u547D\u4E2D\u9009\u9879\u5757"));
      return;
    }
    if (res.options.length === 0) {
      this.autoOptPreviewStatus.textContent = "\u5DF2\u547D\u4E2D\u9009\u9879\u5757\uFF0C\u4F46\u672A\u63D0\u53D6\u5230\u4EFB\u4F55\u9009\u9879";
      this.autoOptPreviewList.append(el("div", { class: "yc-empty" }, "\u672A\u63D0\u53D6\u5230\u9009\u9879\uFF0C\u8BF7\u68C0\u67E5\u7B2C 2 \u6761\u6B63\u5219"));
      return;
    }
    this.autoOptPreviewStatus.textContent = `\u5DF2\u89E3\u6790\u51FA ${res.options.length} \u4E2A\u9009\u9879\uFF08\u5C06\u8DF3\u8FC7\u73A9\u5BB6 AI\uFF09`;
    res.options.forEach((opt, idx) => {
      const card = el("article", { class: "yc-msg", "data-role": "user" });
      card.append(
        el("div", { class: "yc-msg-name" }, `\u9009\u9879 #${idx + 1}`),
        el("div", { class: "yc-msg-text" }, opt)
      );
      this.autoOptPreviewList.append(card);
    });
  }
  async ensureActiveBookLoaded(force = false) {
    if (!this.entryListEl) return;
    const bookName = this.activeBookName;
    if (!bookName) {
      this.renderEntryList();
      return;
    }
    if (!force && this.entryCache.has(bookName)) {
      this.renderEntryList();
      return;
    }
    this.entryListEl.innerHTML = "";
    this.entryListEl.append(el("div", { class: "yc-empty" }, "\u6B63\u5728\u52A0\u8F7D\u4E16\u754C\u4E66\u6761\u76EE\u2026"));
    try {
      const raw = await this.host.loadWorldbook(bookName);
      this.entryCache.set(bookName, summarizeWorldbookEntries(raw ?? []));
    } catch {
      this.entryCache.set(bookName, []);
    }
    this.renderEntryList();
  }
  getActiveEntriesMap() {
    return this.chatState.useCustomEntries ? this.chatState.selectedEntries : this.globalSettings.selectedEntries;
  }
  writeActiveEntriesMap(next) {
    if (this.chatState.useCustomEntries) {
      this.chatState = this.host.writeChatState({ ...this.chatState, selectedEntries: next });
    } else {
      this.globalSettings = this.host.writeGlobalSettings({ ...this.globalSettings, selectedEntries: next });
    }
  }
  getFilteredBookEntries() {
    const entries = this.entryCache.get(this.activeBookName) ?? [];
    if (!this.entrySearch) return entries;
    return entries.filter(
      (e) => e.title.toLowerCase().includes(this.entrySearch) || e.keysPreview.toLowerCase().includes(this.entrySearch)
    );
  }
  batchToggleFilteredEntries(select) {
    if (!this.activeBookName) return;
    const currentMap = { ...this.getActiveEntriesMap() };
    const existing = new Set(currentMap[this.activeBookName] ?? []);
    if (select) {
      for (const item of this.getFilteredBookEntries()) {
        existing.add(item.id);
      }
      currentMap[this.activeBookName] = [...existing];
    } else {
      delete currentMap[this.activeBookName];
    }
    this.writeActiveEntriesMap(currentMap);
    this.renderEntryList();
  }
  renderEntryList() {
    if (!this.entryListEl) return;
    const map = this.getActiveEntriesMap();
    const selectedSet = new Set(map[this.activeBookName] ?? []);
    const entries = this.getFilteredBookEntries();
    this.entryListEl.innerHTML = "";
    if (!this.activeBookName) {
      this.entryListEl.append(el("div", { class: "yc-empty" }, "\u672A\u9009\u62E9\u4E16\u754C\u4E66"));
    } else if (entries.length === 0) {
      this.entryListEl.append(el("div", { class: "yc-empty" }, "\u5F53\u524D\u4E16\u754C\u4E66\u6CA1\u6709\u5339\u914D\u6761\u76EE"));
    } else {
      for (const item of entries) {
        const row = el("label", { class: "yc-entry-item yc-check" });
        const cb = el("input", { type: "checkbox" });
        cb.checked = selectedSet.has(item.id);
        cb.addEventListener("change", () => {
          const nextMap = { ...this.getActiveEntriesMap() };
          const nextSet = new Set(nextMap[this.activeBookName] ?? []);
          if (cb.checked) nextSet.add(item.id);
          else nextSet.delete(item.id);
          if (nextSet.size > 0) nextMap[this.activeBookName] = [...nextSet];
          else delete nextMap[this.activeBookName];
          this.writeActiveEntriesMap(nextMap);
          this.renderEntryList();
        });
        const meta = el("div", { class: "yc-entry-meta" });
        const titleRow = el("div", { class: "yc-entry-title-row" });
        const badgePrefix = item.disabled ? "[\u7981] " : item.constant ? "[\u5E38] " : "";
        titleRow.append(
          el("span", { class: "yc-entry-title", title: item.title }, `${badgePrefix}${item.title}`),
          el("span", { class: "yc-entry-size" }, `${item.charCount}\u5B57`)
        );
        meta.append(titleRow);
        if (item.keysPreview) {
          meta.append(el("span", { class: "yc-entry-keys", title: item.keysPreview }, `\u5173\u952E\u8BCD\uFF1A${item.keysPreview}`));
        }
        row.append(cb, meta);
        this.entryListEl.append(row);
      }
    }
    const totalSelected = countSelectedEntries(map);
    const scope = this.chatState.useCustomEntries ? "\u672C\u804A\u5929\u72EC\u7ACB\u914D\u7F6E" : "\u5168\u5C40\u9ED8\u8BA4\u914D\u7F6E";
    const breakdown = Object.entries(map).filter(([, ids]) => ids.length > 0).map(([book, ids]) => `${book}(${ids.length})`).join("\u3001");
    this.entryCountHint.textContent = breakdown ? `\u5DF2\u52FE\u9009 ${totalSelected} \u6761\uFF08${scope}\uFF09\uFF1A${breakdown}` : `\u5DF2\u52FE\u9009 0 \u6761\uFF08${scope}\uFF09\uFF1B\u4EC5\u4F5C\u4E3A\u6D4B\u8BD5 AI \u53EF\u89C1\u8D44\u6599\uFF0C\u4E0D\u6539\u89D2\u8272\u5361\u7ED1\u5B9A\u3002`;
  }
  async handleSelfUpdate(btn) {
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = "\u66F4\u65B0\u4E2D\u2026";
    try {
      const res = await this.host.updateSelfExtension();
      if (res.isUpToDate) {
        notifyToast("YamadaCoop \u5DF2\u662F\u6700\u65B0\u7248\u672C", "success");
      } else {
        const hash = res.shortCommitHash ? ` (${res.shortCommitHash})` : "";
        notifyToast(`\u5DF2\u66F4\u65B0\u5230\u6700\u65B0\u7248${hash}\uFF0C\u8BF7\u5237\u65B0\u9875\u9762\u751F\u6548`, "success");
        if (window.confirm(`YamadaCoop \u5DF2\u66F4\u65B0\u5230\u6700\u65B0\u7248${hash}\uFF0C\u662F\u5426\u7ACB\u5373\u5237\u65B0\u9875\u9762\u751F\u6548\uFF1F`)) {
          window.location.reload();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyToast(`\u66F4\u65B0\u5931\u8D25\uFF1A${msg}`, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }
  async handleTestApi() {
    this.saveGlobalFromForm();
    this.testApiBtn.disabled = true;
    this.testApiResult.className = "yc-hint";
    this.testApiResult.textContent = "\u6D4B\u8BD5\u4E2D\u2026";
    this.testApiResult.title = "";
    try {
      const reply = await this.host.testPlannerConnection(this.globalSettings);
      this.testApiResult.textContent = `\u6210\u529F\uFF1A${reply}`;
      this.testApiResult.title = reply;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.testApiResult.className = "yc-hint yc-hint-error";
      this.testApiResult.textContent = `\u5931\u8D25\uFF1A${msg}`;
      this.testApiResult.title = msg;
    } finally {
      this.testApiBtn.disabled = false;
    }
  }
  refreshChatView() {
    const charCtx = this.host.getCharacterContext();
    this.subtitleEl.textContent = charCtx ? `${charCtx.characterName} \xB7 \u73A9\u5BB6\uFF1A${charCtx.userName}` : "\u672A\u6253\u5F00\u89D2\u8272\u6216\u7FA4\u804A";
    const raw = this.host.getRecentMessages(this.globalSettings.contextFilter.historyWindow);
    const list = this.globalSettings.contextFilter.regexEnabled ? filterContextMessages(raw, this.globalSettings.contextFilter).messages : raw.filter((m) => !m.isHidden && m.message.trim());
    this.renderMessages(list);
  }
  renderMessages(messages) {
    this.historyEl.innerHTML = "";
    if (messages.length === 0) {
      this.historyEl.append(el("div", { class: "yc-empty" }, "\u6682\u65E0\u804A\u5929\u8BB0\u5F55"));
      return;
    }
    for (const msg of messages) {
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
    this.runBtn.textContent = this.manualInput.value.trim() ? "\u53D1\u9001\u4E00\u8F6E" : "\u5F00\u59CB\u4EFB\u52A1";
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
      this.badgeEl.textContent = snap.totalRounds > 0 ? `\u7B2C ${Math.max(1, snap.currentRound)}/${snap.totalRounds} \u8F6E` : "\u8FD0\u884C\u4E2D";
    } else if (snap.phase === "error") {
      this.badgeEl.setAttribute("data-state", "error");
      this.badgeEl.textContent = "\u51FA\u9519";
    } else {
      this.badgeEl.setAttribute("data-state", "idle");
      this.badgeEl.textContent = snap.matchedStopRegex ? "\u547D\u4E2D\u505C\u6B62" : "\u5C31\u7EEA";
    }
    this.statusBar.setAttribute("data-error", String(snap.phase === "error"));
    this.statusBar.textContent = snap.statusText || "\u5C31\u7EEA";
    this.statusBar.title = snap.statusText || "";
    this.updateTimerDisplay(snap);
    if (snap.busy && !this.timerInterval) {
      this.timerInterval = setInterval(() => this.updateTimerDisplay(this.runner.getSnapshot()), 1e3);
    } else if (!snap.busy && this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (snap.phase === "waiting_reply" || snap.phase === "idle") {
      this.refreshChatView();
    }
  }
  formatElapsed(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1e3));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor(totalSec % 3600 / 60);
    const s = totalSec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }
  updateTimerDisplay(snap) {
    if (!this.timerEl) return;
    if (!snap.startedAt) {
      this.timerEl.classList.add("yc-hidden");
      return;
    }
    const end = snap.busy ? Date.now() : snap.finishedAt ?? Date.now();
    const elapsedStr = this.formatElapsed(end - snap.startedAt);
    const avgStr = snap.avgRoundMs ? ` \xB7 \u5747${(snap.avgRoundMs / 1e3).toFixed(1)}s` : "";
    this.timerEl.textContent = `${elapsedStr}${avgStr}`;
    this.timerEl.classList.remove("yc-hidden");
  }
  renderLogs() {
    if (!this.logListEl) return;
    const logs = this.cachedLogs;
    if (this.runnerTabLogsBtn) {
      this.runnerTabLogsBtn.textContent = logs.length > 0 ? `\u65E5\u5FD7 (${logs.length})` : "\u65E5\u5FD7";
    }
    const snap = this.runner.getSnapshot();
    const avgHint = snap.avgRoundMs ? ` \xB7 \u5747 ${(snap.avgRoundMs / 1e3).toFixed(1)}s/\u8F6E` : "";
    this.logSummaryEl.textContent = `\u5171 ${logs.length} \u6761\u8BB0\u5F55${avgHint}`;
    this.logListEl.innerHTML = "";
    if (logs.length === 0) {
      this.logListEl.append(el("div", { class: "yc-empty" }, "\u6682\u65E0\u8FD0\u884C\u65E5\u5FD7\uFF0C\u5F00\u59CB\u4EFB\u52A1\u540E\u5C06\u81EA\u52A8\u8BB0\u5F55\u6BCF\u8F6E\u8017\u65F6\u4E0E\u4E8B\u4EF6"));
      return;
    }
    for (const item of logs) {
      const row = el("div", { class: "yc-log-item", "data-level": item.level });
      const ts = new Date(item.timestamp).toTimeString().slice(0, 8);
      const dur = item.durationMs !== void 0 ? `${(item.durationMs / 1e3).toFixed(1)}s` : "";
      const meta = el("div", { class: "yc-log-meta" });
      meta.append(
        el("span", void 0, `${ts}${item.round > 0 ? ` \xB7 \u7B2C ${item.round} \u8F6E` : ""}`),
        el("span", void 0, dur)
      );
      row.append(meta, el("div", void 0, item.message));
      this.logListEl.append(row);
    }
    this.logListEl.scrollTop = this.logListEl.scrollHeight;
  }
  async handleDryRun() {
    this.saveChatFromForm();
    const rounds = Math.max(1, Math.min(500, Math.round(Number(this.roundsInput.value) || 1)));
    const result = await this.runner.buildDryRun({
      rounds,
      globalSettings: this.globalSettings,
      chatState: this.chatState
    });
    this.dryRunStatsEl.innerHTML = "";
    const badges = [
      `\u5171 ${result.messages.length} \u6761\u6D88\u606F`,
      `${result.totalChars} \u5B57`,
      `\u2248 ${result.estimatedTokens} tokens`,
      `\u5386\u53F2\u4FDD\u7559 ${result.keptMessages} / \u8DF3\u8FC7 ${result.skippedMessages}`,
      `\u4E16\u754C\u4E66 ${result.selectedEntriesCount} \u6761`,
      `\u53D8\u91CF ${result.variablesFoundCount} \u9879`
    ];
    for (const b of badges) {
      this.dryRunStatsEl.append(el("span", { class: "yc-badge" }, b));
    }
    if (result.regexError) {
      this.dryRunStatsEl.append(
        el("span", { class: "yc-badge", "data-state": "error" }, `\u6B63\u5219\u9519\u8BEF\uFF1A${result.regexError}`)
      );
    }
    this.dryRunListEl.innerHTML = "";
    const dumpParts = [];
    result.messages.forEach((m, idx) => {
      const card = el("div", { class: "yc-dryrun-msg", "data-role": m.role });
      const head = el("div", { class: "yc-dryrun-msg-head" });
      head.append(
        el("span", void 0, `#${idx + 1} ${m.role.toUpperCase()}`),
        el("span", void 0, `${m.content.length} \u5B57`)
      );
      card.append(head, el("pre", void 0, m.content));
      this.dryRunListEl.append(card);
      dumpParts.push(`=== #${idx + 1} [${m.role.toUpperCase()}] ===
${m.content}`);
    });
    this.lastDryRunText = dumpParts.join("\n\n");
    this.dryRunOverlay.classList.remove("yc-hidden");
  }
  async handleRun() {
    if (this.runner.getSnapshot().busy) return;
    this.saveChatFromForm();
    const manualText = this.manualInput.value.trim();
    const rounds = Math.max(1, Math.min(500, Math.round(Number(this.roundsInput.value) || 1)));
    if (manualText) {
      this.manualInput.value = "";
      this.updateRunButtonLabel();
    }
    try {
      await this.runner.run({
        manualAction: manualText,
        rounds,
        globalSettings: this.globalSettings,
        chatState: this.chatState,
        getLatestConfig: () => ({
          globalSettings: this.globalSettings,
          chatState: this.chatState
        })
      });
      this.refreshChatView();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyToast(msg, "error");
    }
  }
  // ==================== Saved Test Profiles ====================
  renderSavedProfilesSelect() {
    if (!this.savedProfileSelect) return;
    this.savedProfileSelect.innerHTML = "";
    this.savedProfileSelect.append(el("option", { value: "" }, "\u5DF2\u4FDD\u5B58\u65B9\u6848\uFF08\u9009\u62E9\u5373\u53EF\u5207\u6362\uFF09\u2026"));
    for (const p of this.globalSettings.savedProfiles) {
      this.savedProfileSelect.append(el("option", { value: p.id }, `${p.name} (${p.rounds}\u8F6E)`));
    }
    const valid = this.globalSettings.savedProfiles.some((p) => p.id === this.globalSettings.activeProfileId);
    this.savedProfileSelect.value = valid ? this.globalSettings.activeProfileId : "";
  }
  handleSaveProfile() {
    this.saveChatFromForm();
    this.saveGlobalFromForm();
    const current = this.globalSettings.savedProfiles.find(
      (p) => p.id === this.globalSettings.activeProfileId
    );
    const defaultName = current?.name || `\u6D4B\u8BD5\u65B9\u6848 ${this.globalSettings.savedProfiles.length + 1}`;
    const inputName = window.prompt("\u8F93\u5165\u65B9\u6848\u540D\u79F0\uFF08\u540C\u540D\u5C06\u8986\u76D6\u5DF2\u6709\u65B9\u6848\uFF09\uFF1A", defaultName);
    if (!inputName || !inputName.trim()) return;
    const name = inputName.trim();
    const eff = resolveEffectiveRunConfig(this.globalSettings, this.chatState);
    const existing = this.globalSettings.savedProfiles.find((p) => p.name === name);
    const id = existing?.id || `prof_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const snapshot = {
      id,
      name,
      task: eff.task,
      rounds: Math.max(1, Math.min(500, Math.round(Number(this.roundsInput.value) || eff.rounds))),
      stopRegex: eff.stopRegex,
      enableAiStop: this.globalSettings.enableAiStop,
      contextFilter: { ...this.globalSettings.contextFilter },
      autoOption: { ...this.globalSettings.autoOption },
      selectedEntries: JSON.parse(JSON.stringify(eff.selectedEntries)),
      variablePaths: this.globalSettings.variablePaths,
      variableStopExpr: this.globalSettings.variableStopExpr,
      stallLimitRounds: this.globalSettings.stallLimitRounds,
      promptTemplates: { ...this.globalSettings.promptTemplates },
      plannerApiMode: this.globalSettings.plannerApiMode,
      connectionProfileId: this.globalSettings.connectionProfileId,
      plannerPresetMode: this.globalSettings.plannerPresetMode,
      plannerPresetName: this.globalSettings.plannerPresetName,
      plannerSampling: { ...this.globalSettings.plannerSampling },
      replyPreset: this.globalSettings.replyPreset
    };
    const nextProfiles = existing ? this.globalSettings.savedProfiles.map((p) => p.id === id ? snapshot : p) : [...this.globalSettings.savedProfiles, snapshot];
    this.globalSettings = this.host.writeGlobalSettings({
      ...this.globalSettings,
      savedProfiles: nextProfiles,
      activeProfileId: id
    });
    this.renderSavedProfilesSelect();
    notifyToast(`\u5DF2\u4FDD\u5B58\u65B9\u6848\u300C${name}\u300D`, "success");
  }
  applySavedProfile(id) {
    const profile = this.globalSettings.savedProfiles.find((p) => p.id === id);
    if (!profile) return;
    this.globalSettings = this.host.writeGlobalSettings({
      ...this.globalSettings,
      activeProfileId: profile.id,
      enableAiStop: profile.enableAiStop,
      contextFilter: { ...profile.contextFilter },
      autoOption: { ...profile.autoOption },
      selectedEntries: JSON.parse(JSON.stringify(profile.selectedEntries)),
      variablePaths: profile.variablePaths,
      variableStopExpr: profile.variableStopExpr,
      stallLimitRounds: profile.stallLimitRounds,
      promptTemplates: { ...profile.promptTemplates },
      plannerApiMode: profile.plannerApiMode,
      connectionProfileId: profile.connectionProfileId,
      plannerPresetMode: profile.plannerPresetMode,
      plannerPresetName: profile.plannerPresetName,
      plannerSampling: { ...profile.plannerSampling },
      replyPreset: profile.replyPreset
    });
    this.chatState = this.host.writeChatState({
      ...this.chatState,
      task: profile.task,
      rounds: profile.rounds,
      stopRegex: profile.stopRegex,
      useCustomEntries: true,
      selectedEntries: JSON.parse(JSON.stringify(profile.selectedEntries))
    });
    this.syncSettingsToForm();
    this.refreshChatView();
    this.updateRegexPreview();
    notifyToast(`\u5DF2\u5207\u6362\u65B9\u6848\u300C${profile.name}\u300D`, "info");
  }
  handleDeleteProfile() {
    const id = this.savedProfileSelect.value;
    if (!id) return;
    const target = this.globalSettings.savedProfiles.find((p) => p.id === id);
    if (!target) return;
    if (!window.confirm(`\u786E\u5B9A\u5220\u9664\u65B9\u6848\u300C${target.name}\u300D\u5417\uFF1F`)) return;
    this.globalSettings = this.host.writeGlobalSettings({
      ...this.globalSettings,
      savedProfiles: this.globalSettings.savedProfiles.filter((p) => p.id !== id),
      activeProfileId: ""
    });
    this.renderSavedProfilesSelect();
    notifyToast(`\u5DF2\u5220\u9664\u65B9\u6848\u300C${target.name}\u300D`, "info");
  }
  handleExportProfiles() {
    const json = JSON.stringify(
      { format: "yamada-coop-profiles", version: 1, profiles: this.globalSettings.savedProfiles },
      null,
      2
    );
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "yamada-coop-profiles.json";
    a.click();
    URL.revokeObjectURL(url);
  }
  handleImportProfiles() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const incoming = normalizeSavedProfiles(Array.isArray(parsed) ? parsed : parsed?.profiles);
        if (incoming.length === 0) {
          notifyToast("\u6587\u4EF6\u4E2D\u6CA1\u6709\u6709\u6548\u7684\u6D4B\u8BD5\u65B9\u6848", "error");
          return;
        }
        const byName = new Map(this.globalSettings.savedProfiles.map((p) => [p.name, p]));
        for (const item of incoming) {
          byName.set(item.name, item);
        }
        this.globalSettings = this.host.writeGlobalSettings({
          ...this.globalSettings,
          savedProfiles: [...byName.values()]
        });
        this.renderSavedProfilesSelect();
        notifyToast(`\u5DF2\u5BFC\u5165 ${incoming.length} \u4E2A\u6D4B\u8BD5\u65B9\u6848`, "success");
      } catch (err) {
        notifyToast(`\u5BFC\u5165\u5931\u8D25\uFF1A${err instanceof Error ? err.message : String(err)}`, "error");
      }
    });
    input.click();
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
