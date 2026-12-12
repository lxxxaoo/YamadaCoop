import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CoopRunner,
  DEFAULT_AUTO_OPTION,
  DEFAULT_CHAT_STATE,
  DEFAULT_CONTEXT_FILTER,
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_PROMPT_TEMPLATES,
  buildPlannerMessages,
  buildSelectedEntriesLore,
  compileContextRegex,
  evaluateVariableCondition,
  extractAutoOptions,
  filterContextMessages,
  formatSelectedVariables,
  normalizeChatState,
  normalizeGlobalSettings,
  normalizeSavedProfiles,
  parseAiStopSignal,
  pickAutoOption,
  renderPromptTemplate,
  resolveEffectiveRunConfig,
  sanitizePlannedAction,
  summarizeWorldbookEntries,
} from '../dist/core.mjs';

test('normalizeGlobalSettings supports up to 500 rounds and 200 historyWindow', () => {
  const s = normalizeGlobalSettings({
    plannerApiMode: 'custom',
    defaultRounds: 100,
    contextFilter: {
      ...DEFAULT_CONTEXT_FILTER,
      historyWindow: 120,
      regexEnabled: true,
      regexPattern: '<content>([\\s\\S]*?)</content>',
      regexFlags: 'gs',
    },
    selectedEntries: { '命定之诗': ['101', '101', '102'] },
  });
  assert.equal(s.defaultRounds, 100);
  assert.equal(s.contextFilter.historyWindow, 120);
  assert.deepEqual(s.selectedEntries, { '命定之诗': ['101', '102'] });
});

test('filterContextMessages extracts regex matches and handles fallback vs skip', () => {
  const msgs = [
    {
      id: 0,
      name: '叙事者',
      role: 'assistant',
      message: '<thinking>忽略</thinking><content>高岗镇大雾弥漫。</content><UpdateVariable>[]</UpdateVariable>',
    },
    {
      id: 1,
      name: 'aoo',
      role: 'user',
      message: '我去哨塔打听消息。',
    },
  ];

  const extracted = filterContextMessages(msgs, {
    ...DEFAULT_CONTEXT_FILTER,
    regexEnabled: true,
    regexPattern: '<content>([\\s\\S]*?)</content>',
    regexFlags: 'gs',
    regexMode: 'group1',
    regexNoMatch: 'fallback_original',
  });
  assert.equal(extracted.regexError, null);
  assert.equal(extracted.keptCount, 2);
  assert.equal(extracted.messages[0].message, '高岗镇大雾弥漫。');
  assert.equal(extracted.messages[1].message, '我去哨塔打听消息。');

  const skipped = filterContextMessages(msgs, {
    ...DEFAULT_CONTEXT_FILTER,
    regexEnabled: true,
    regexApplyScope: 'all',
    regexPattern: '<content>([\\s\\S]*?)</content>',
    regexFlags: 'gs',
    regexMode: 'group1',
    regexNoMatch: 'skip_message',
  });
  assert.equal(skipped.keptCount, 1);
  assert.equal(skipped.skippedCount, 1);

  // Default assistant_only scope must preserve player messages even with skip_message!
  const assistantOnly = filterContextMessages(msgs, {
    ...DEFAULT_CONTEXT_FILTER,
    regexEnabled: true,
    regexApplyScope: 'assistant_only',
    regexPattern: '<content>([\\s\\S]*?)</content>',
    regexFlags: 'gs',
    regexMode: 'group1',
    regexNoMatch: 'skip_message',
  });
  assert.equal(assistantOnly.keptCount, 2);
  assert.equal(assistantOnly.messages[1].message, '我去哨塔打听消息。');

  const bad = compileContextRegex('[unclosed', 'g');
  assert.ok(bad.error);
});

test('buildSelectedEntriesLore includes only explicitly checked worldbook entries', () => {
  const rawBook = {
    entries: {
      '101': { uid: 101, comment: '雾人的新女王', key: ['雾人'], content: '五幕蜂巢族战役详情' },
      '102': { uid: 102, comment: '未勾选条目', key: ['其他'], content: '不应被包含' },
    },
  };
  const summaries = summarizeWorldbookEntries(rawBook);
  assert.equal(summaries.length, 2);
  assert.equal(summaries[0].id, '101');

  const lore = buildSelectedEntriesLore(
    [{ name: '命定之诗', entries: Object.values(rawBook.entries) }],
    { '命定之诗': ['101'] },
    5000,
  );
  assert.equal(lore.selectedCount, 1);
  assert.match(lore.text, /五幕蜂巢族战役详情/);
  assert.doesNotMatch(lore.text, /不应被包含/);
});

test('renderPromptTemplate & buildPlannerMessages render custom prompts with placeholders', () => {
  const rendered = renderPromptTemplate(
    '角色={{char}} {{#if task}}任务={{task}}{{/if}} {{#if missing}}隐藏{{/if}}',
    { char: '艾琳', task: '善良路线', missing: '' },
  );
  assert.equal(rendered, '角色=艾琳 任务=善良路线');

  const msgs = buildPlannerMessages({
    character: {
      chatId: 'c1',
      characterName: '命定之诗',
      userName: 'aoo',
      personaDescription: '来自北境的流浪骑士，寡言少语',
      description: '奇幻沙盒',
      personality: '',
      scenario: '灰雾谷',
    },
    filteredMessages: [{ id: 0, name: '叙事者', role: 'assistant', message: '雾气涌来。' }],
    task: '保持善良选项，走立王结局',
    loreText: '【命定之诗 / 雾人的新女王】立王条件…',
    round: 3,
    totalRounds: 100,
    templates: { ...DEFAULT_PROMPT_TEMPLATES, globalRules: '每次输出不超过 80 字' },
  });
  assert.equal(msgs[0].role, 'system');
  assert.match(msgs[0].content, /保持善良选项/);
  assert.match(msgs[0].content, /立王条件/);
  assert.match(msgs[0].content, /来自北境的流浪骑士/);
  assert.match(msgs[0].content, /每次输出不超过 80 字/);
  assert.match(msgs.at(-1).content, /3\/100/);

  assert.equal(sanitizePlannedAction('<think>x</think>aoo：我举起火把。', 'aoo'), '我举起火把。');
});

test('CoopRunner runs multi-round task, feeds regex-extracted context & checked entries, and stops on stopRegex', async () => {
  let receivedPlannerMsgs = null;
  let roundCounter = 0;
  const messages = [
    {
      id: 0,
      name: '叙事者',
      role: 'assistant',
      message: '<thinking>内部</thinking><content>高岗镇戒严。</content>',
    },
  ];

  const host = {
    getCharacterContext: () => ({
      chatId: 'chat-fog',
      characterName: '命定之诗',
      userName: 'aoo',
      description: '',
      personality: '',
      scenario: '',
    }),
    getRecentMessages: () => [...messages],
    getLatestVariables: () => null,
    getWorldbookNames: () => ['命定之诗'],
    loadWorldbook: async () => [
      { uid: 101, comment: '雾人的新女王', content: '触发立王结局需要理性引导新女王。' },
      { uid: 102, comment: '无关条目', content: '无关内容' },
    ],
    getPresetNames: () => ['默认'],
    getCurrentPresetName: () => '默认',
    selectPreset: () => true,
    getConnectionProfiles: () => [],
    generatePlan: async msgs => {
      receivedPlannerMsgs = msgs;
      return '我决定理性劝导新女王与高岗镇停火。';
    },
    sendUserMessageAndWaitReply: async action => {
      roundCounter++;
      messages.push({ id: messages.length, name: 'aoo', role: 'user', message: action });
      const reply =
        roundCounter === 2
          ? '<content>【往事归档 · 雾人的新女王】立王结局达成。</content>'
          : '<content>雾人虫群停下脚步。</content>';
      messages.push({ id: messages.length, name: '叙事者', role: 'assistant', message: reply });
    },
    stopGeneration: () => {},
  };

  const runner = new CoopRunner(host);
  const globalSettings = normalizeGlobalSettings({
    ...DEFAULT_GLOBAL_SETTINGS,
    contextFilter: {
      ...DEFAULT_CONTEXT_FILTER,
      regexEnabled: true,
      regexPattern: '<content>([\\s\\S]*?)</content>',
      regexFlags: 'gs',
      regexMode: 'group1',
    },
    selectedEntries: { '命定之诗': ['101'] },
  });
  const chatState = normalizeChatState({
    ...DEFAULT_CHAT_STATE,
    task: '走立王结局',
    rounds: 100,
    stopRegex: '往事归档',
    useCustomEntries: false,
  });
  assert.equal(normalizeChatState({}).useCustomEntries, true);

  const eff = resolveEffectiveRunConfig(globalSettings, chatState);
  assert.equal(eff.rounds, 100);

  const res = await runner.run({ globalSettings, chatState });
  assert.equal(res.completedRounds, 2);
  assert.equal(res.matchedStopRegex, true);
  assert.equal(res.stopped, false);
  // Confirm planner saw extracted text (no <thinking>) and checked entry 101 (not 102)
  assert.equal(receivedPlannerMsgs.some(m => m.content.includes('<thinking>')), false);
  assert.equal(receivedPlannerMsgs[0].content.includes('触发立王结局'), true);
  assert.equal(receivedPlannerMsgs[0].content.includes('无关内容'), false);
});

test('variables reader, variableStopExpr, Dry-Run, async MVU wait, and retries work', async () => {
  const vars = { stat_data: { 事件: { 雾人新女王: { 阶段: '第一幕', 结局: '' } } } };
  const formatted = formatSelectedVariables(vars, 'stat_data.事件.雾人新女王');
  assert.equal(formatted.foundCount, 1);
  assert.match(formatted.text, /第一幕/);
  assert.equal(evaluateVariableCondition(vars, 'stat_data.事件.雾人新女王.阶段 == 第一幕'), true);
  assert.equal(evaluateVariableCondition(vars, 'stat_data.事件.雾人新女王.阶段 == 终局'), false);

  let planAttempts = 0;
  let replyAttempts = 0;
  let sawRetryReplyOnly = false;
  let waitedMvu = false;
  let currentVars = { stat_data: { 事件: { 雾人新女王: { 阶段: '第一幕' } } } };

  const host = {
    getCharacterContext: () => ({
      chatId: 'c-mvu',
      characterName: '命定之诗',
      userName: 'aoo',
      description: '',
      personality: '',
      scenario: '',
    }),
    getRecentMessages: () => [{ id: 0, name: '叙事者', role: 'assistant', message: '剧情推进中。' }],
    getLatestVariables: () => currentVars,
    getWorldbookNames: () => [],
    loadWorldbook: async () => [],
    getPresetNames: () => [],
    getCurrentPresetName: () => null,
    selectPreset: () => true,
    getConnectionProfiles: () => [],
    generatePlan: async () => {
      planAttempts++;
      if (planAttempts === 1) throw new Error('429 rate limit');
      return '继续推进最终幕。';
    },
    sendUserMessageAndWaitReply: async (_action, _signal, opts) => {
      replyAttempts++;
      if (replyAttempts === 1) throw new Error('502 bad gateway');
      if (opts?.retryReplyOnly) sawRetryReplyOnly = true;
      if (opts?.waitForMvu) {
        opts.onWaitingMvu?.();
        waitedMvu = true;
      }
      currentVars = { stat_data: { 事件: { 雾人新女王: { 阶段: '终局' } } } };
    },
    stopGeneration: () => {},
  };

  const runner = new CoopRunner(host);
  const globalSettings = normalizeGlobalSettings({
    ...DEFAULT_GLOBAL_SETTINGS,
    waitForMvu: true,
    maxRetries: 2,
    retryDelaySec: 1,
    variablePaths: 'stat_data.事件.雾人新女王',
    variableStopExpr: 'stat_data.事件.雾人新女王.阶段 == 终局',
  });
  const chatState = normalizeChatState({ ...DEFAULT_CHAT_STATE, rounds: 10 });

  // Dry-Run should not call generatePlan
  const dry = await runner.buildDryRun({ globalSettings, chatState });
  assert.equal(planAttempts, 0);
  assert.equal(dry.variablesFoundCount, 1);
  assert.ok(dry.estimatedTokens > 0);
  assert.match(dry.messages[0].content, /第一幕/);

  // Run should retry both planner 429 and reply 502 (with retryReplyOnly=true), wait for MVU, and stop on variableStopExpr
  const res = await runner.run({ globalSettings, chatState });
  assert.equal(planAttempts, 2);
  assert.equal(replyAttempts, 2);
  assert.equal(sawRetryReplyOnly, true);
  assert.equal(waitedMvu, true);
  assert.equal(res.completedRounds, 1);
  assert.equal(res.matchedStopRegex, true);
});

test('AI self-stop signal stops cleanly before sending user message, stopRegex ignores <thinking>, preset switches once', async () => {
  assert.deepEqual(parseAiStopSignal('[YAMADA_STOP: 已达成「立王」结局]'), {
    shouldStop: true,
    reason: '已达成「立王」结局',
  });
  assert.deepEqual(parseAiStopSignal('<think>完成</think>[YAMADA_STOP]'), {
    shouldStop: true,
    reason: 'AI 判定任务已完成',
  });
  assert.equal(parseAiStopSignal('我推开酒馆大门。').shouldStop, false);

  const presetSwitches = [];
  let sentCount = 0;
  let planCalls = 0;
  const msgs = [{ id: 0, name: '叙事者', role: 'assistant', message: '<content>开场。</content>' }];

  const host = {
    getCharacterContext: () => ({
      chatId: 'c-ai-stop',
      characterName: '命定之诗',
      userName: 'aoo',
      description: '',
      personality: '',
      scenario: '',
    }),
    getRecentMessages: () => [...msgs],
    getLatestVariables: () => null,
    getWorldbookNames: () => [],
    loadWorldbook: async () => [],
    getPresetNames: () => ['默认', '测试预设'],
    getCurrentPresetName: () => '默认',
    selectPreset: name => {
      presetSwitches.push(name);
      return true;
    },
    getConnectionProfiles: () => [],
    generatePlan: async () => {
      planCalls++;
      if (planCalls === 2) {
        return '[YAMADA_STOP: 立王结局已触发，测试完成]';
      }
      return '继续推进剧情。';
    },
    sendUserMessageAndWaitReply: async action => {
      sentCount++;
      msgs.push({ id: msgs.length, name: 'aoo', role: 'user', message: action });
      // Note <thinking> mentions "终局", but <content> does NOT — stopRegex must NOT false-trigger!
      msgs.push({
        id: msgs.length,
        name: '叙事者',
        role: 'assistant',
        message: '<thinking>目前还不能进入终局</thinking><content>新女王向你点头致意。</content>',
      });
    },
    stopGeneration: () => {},
  };

  const runner = new CoopRunner(host);
  const globalSettings = normalizeGlobalSettings({
    ...DEFAULT_GLOBAL_SETTINGS,
    replyPreset: '测试预设',
    enableAiStop: true,
    contextFilter: {
      ...DEFAULT_CONTEXT_FILTER,
      regexEnabled: true,
      regexPattern: '<content>([\\s\\S]*?)</content>',
      regexFlags: 'gs',
      regexMode: 'group1',
    },
  });
  const chatState = normalizeChatState({ ...DEFAULT_CHAT_STATE, rounds: 10, stopRegex: '终局' });

  const res = await runner.run({ globalSettings, chatState });
  assert.equal(sentCount, 1); // Round 2 stopped by AI BEFORE sending!
  assert.equal(res.completedRounds, 1);
  assert.equal(res.stoppedByAi, true);
  assert.match(res.stopReason, /立王结局已触发/);
  // Character reply never mutates SillyTavern's active character preset!
  assert.deepEqual(presetSwitches, []);

  const saved = normalizeSavedProfiles([{ id: 'p1', name: '立王方案', rounds: 100, task: '走立王' }]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].rounds, 100);
});

test('autoOption extracts structured <options>, skips Planner AI on match, and falls back when unmatched', async () => {
  const sampleReply = `正文结束。\n<options>\n1. 莫墨趁这五分钟休整走向鄂芜身边，低声确认出怪方位。\n2. 莫墨顺手检查了一下制式防毒呼吸器的滤芯接口。\n3. 莫墨看向正靠在舱壁边活动手腕的02和柏崎星奈。\n4. 莫墨留在原地调整呼吸。\n</options>`;
  const ext = extractAutoOptions(sampleReply, { ...DEFAULT_AUTO_OPTION, enabled: true });
  assert.equal(ext.error, null);
  assert.equal(ext.matchedBlock, true);
  assert.equal(ext.options.length, 4);
  assert.match(ext.options[1], /防毒呼吸器/);

  assert.equal(pickAutoOption(ext.options, { ...DEFAULT_AUTO_OPTION, selectMode: 'fixed', fixedIndex: 2 }, 0).index, 1);
  assert.equal(pickAutoOption(ext.options, { ...DEFAULT_AUTO_OPTION, selectMode: 'cycle' }, 2).index, 2);
  assert.equal(pickAutoOption(ext.options, { ...DEFAULT_AUTO_OPTION, selectMode: 'random' }, 0, () => 0.75).index, 3);

  let plannerCalls = 0;
  const sentActions = [];
  const msgs = [{ id: 0, name: '叙事者', role: 'assistant', message: sampleReply }];

  const host = {
    getCharacterContext: () => ({
      chatId: 'c-opt',
      characterName: '测试卡',
      userName: '莫墨',
      personaDescription: '',
      description: '',
      personality: '',
      scenario: '',
    }),
    getRecentMessages: () => [...msgs],
    getLatestVariables: () => null,
    getWorldbookNames: () => [],
    loadWorldbook: async () => [],
    getPresetNames: () => [],
    getCurrentPresetName: () => null,
    selectPreset: () => true,
    getConnectionProfiles: () => [],
    generatePlan: async () => {
      plannerCalls++;
      return '回退 AI 生成的行动';
    },
    sendUserMessageAndWaitReply: async action => {
      sentActions.push(action);
      msgs.push({ id: msgs.length, name: '莫墨', role: 'user', message: action });
      // Round 2 reply has no <options>, so round 2 should fall back to Planner AI
      msgs.push({ id: msgs.length, name: '叙事者', role: 'assistant', message: '没有选项块的普通回复。' });
    },
    stopGeneration: () => {},
  };

  const runner = new CoopRunner(host);
  const res = await runner.run({
    rounds: 2,
    globalSettings: normalizeGlobalSettings({
      ...DEFAULT_GLOBAL_SETTINGS,
      autoOption: { ...DEFAULT_AUTO_OPTION, enabled: true, selectMode: 'fixed', fixedIndex: 2 },
    }),
    chatState: DEFAULT_CHAT_STATE,
  });

  assert.equal(res.completedRounds, 2);
  assert.equal(plannerCalls, 1); // Round 1 skipped AI, Round 2 fell back to AI!
  assert.match(sentActions[0], /防毒呼吸器/);
  assert.equal(sentActions[1], '回退 AI 生成的行动');
});
