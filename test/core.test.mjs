import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CoopRunner,
  DEFAULT_AI_CONTEXT,
  DEFAULT_AUTO_OPTION,
  DEFAULT_CHAT_STATE,
  DEFAULT_CONTEXT_FILTER,
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_PROMPT_SKELETON,
  DEFAULT_STOP_RULES,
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
  sanitizePlannedAction,
  summarizeWorldbookEntries,
} from '../dist/core.mjs';

test('normalizeGlobalSettings & normalizeChatState enforce 3-layer boundaries and migrate v0.8.0 configs', () => {
  const g = normalizeGlobalSettings({
    plannerApiMode: 'custom',
    maxRetries: 5,
    promptTemplates: {
      systemTemplate: 'CUSTOM_SYS {{task}}',
      turnTemplate: 'CUSTOM_TURN {{round}}',
    },
  });
  assert.equal(g.plannerApiMode, 'custom');
  assert.equal(g.maxRetries, 5);
  assert.equal(g.promptSkeleton.systemTemplate, 'CUSTOM_SYS {{task}}');
  assert.equal(g.promptSkeleton.turnTemplate, 'CUSTOM_TURN {{round}}');

  // Legacy v0.8.0 global fields migrate cleanly into per-chat ChatCoopState
  const migratedChat = normalizeChatState(
    {},
    {
      defaultRounds: 100,
      defaultTask: '测试善良线',
      autoOption: { enabled: true, selectMode: 'cycle' },
      contextFilter: {
        ...DEFAULT_CONTEXT_FILTER,
        historyWindow: 120,
        regexEnabled: true,
        regexPattern: '<content>([\\s\\S]*?)</content>',
        regexFlags: 'gs',
      },
      selectedEntries: { '命定之诗': ['101', '101', '102'] },
      promptTemplates: { globalRules: '不超过80字', includePersona: false },
    },
  );
  assert.equal(migratedChat.rounds, 100);
  assert.equal(migratedChat.task, '测试善良线');
  assert.equal(migratedChat.actionMode, 'option');
  assert.equal(migratedChat.autoOption.selectMode, 'cycle');
  assert.equal(migratedChat.autoOption.fallbackToAi, true);
  assert.equal(migratedChat.aiContext.contextFilter.historyWindow, 120);
  assert.deepEqual(migratedChat.aiContext.selectedEntries, { '命定之诗': ['101', '102'] });
  assert.equal(migratedChat.aiContext.globalRules, '不超过80字');
  assert.equal(migratedChat.aiContext.includePersona, false);

  // Legacy SavedTestProfile migrates cleanly too
  const saved = normalizeSavedProfiles([
    {
      id: 'p1',
      name: '立王方案',
      rounds: 100,
      task: '走立王',
      stopRegex: '终局',
      autoOption: { enabled: true, selectMode: 'fixed', fixedIndex: 2 },
      selectedEntries: { '命定之诗': ['101'] },
    },
  ]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].rounds, 100);
  assert.equal(saved[0].actionMode, 'option');
  assert.equal(saved[0].autoOption.fixedIndex, 2);
  assert.equal(saved[0].autoOption.fallbackToAi, true);
  assert.equal(saved[0].stopRules.stopRegex, '终局');
  assert.deepEqual(saved[0].aiContext.selectedEntries, { '命定之诗': ['101'] });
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

test('buildSelectedEntriesLore includes only explicitly checked worldbook entries and optional meta', () => {
  const rawBook = {
    entries: {
      '101': {
        uid: 101,
        comment: '雾人的新女王',
        key: ['雾人', '蜂巢'],
        selective: true,
        selectiveLogic: 3,
        keysecondary: ['女王', '高岗镇'],
        probability: 80,
        content: '五幕蜂巢族战役详情',
      },
      '102': { uid: 102, comment: '未勾选条目', key: ['其他'], content: '不应被包含' },
      '103': { uid: 103, comment: '世界观常驻', constant: true, disable: true, content: '常驻背景' },
    },
  };
  const summaries = summarizeWorldbookEntries(rawBook);
  assert.equal(summaries.length, 3);
  assert.equal(summaries[0].id, '101');

  const lorePlain = buildSelectedEntriesLore(
    [{ name: '命定之诗', entries: Object.values(rawBook.entries) }],
    { '命定之诗': ['101'] },
    5000,
    { includeMeta: false },
  );
  assert.equal(lorePlain.selectedCount, 1);
  assert.match(lorePlain.text, /五幕蜂巢族战役详情/);
  assert.doesNotMatch(lorePlain.text, /不应被包含/);
  assert.doesNotMatch(lorePlain.text, /\[元信息\]/);

  const loreWithMeta = buildSelectedEntriesLore(
    [{ name: '命定之诗', entries: Object.values(rawBook.entries) }],
    { '命定之诗': ['101', '103'] },
    5000,
    { includeMeta: true },
  );
  assert.equal(loreWithMeta.selectedCount, 2);
  assert.match(loreWithMeta.text, /\[元信息\] 触发: 绿灯关键词 \| 主激活词: 雾人, 蜂巢 \| 副激活词\(全部匹配\): 女王, 高岗镇 \| 触发概率: 80%/);
  assert.match(loreWithMeta.text, /\[元信息\] 触发: 蓝灯常驻 \| 状态: 已禁用/);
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
    skeleton: DEFAULT_PROMPT_SKELETON,
    aiContext: {
      ...DEFAULT_AI_CONTEXT,
      globalRules: '每次输出不超过 80 字',
    },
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
      personaDescription: '',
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
  const globalSettings = normalizeGlobalSettings(DEFAULT_GLOBAL_SETTINGS);
  const chatState = normalizeChatState({
    ...DEFAULT_CHAT_STATE,
    actionMode: 'ai',
    task: '走立王结局',
    rounds: 100,
    stopRules: { ...DEFAULT_STOP_RULES, stopRegex: '往事归档' },
    aiContext: {
      ...DEFAULT_AI_CONTEXT,
      contextFilter: {
        ...DEFAULT_CONTEXT_FILTER,
        regexEnabled: true,
        regexPattern: '<content>([\\s\\S]*?)</content>',
        regexFlags: 'gs',
        regexMode: 'group1',
      },
      selectedEntries: { '命定之诗': ['101'] },
    },
  });

  const res = await runner.run({ globalSettings, chatState });
  assert.equal(res.completedRounds, 2);
  assert.equal(res.matchedStopRegex, true);
  assert.equal(res.stopped, false);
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
      personaDescription: '',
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
  });
  const chatState = normalizeChatState({
    ...DEFAULT_CHAT_STATE,
    rounds: 10,
    stopRules: {
      ...DEFAULT_STOP_RULES,
      variableStopExpr: 'stat_data.事件.雾人新女王.阶段 == 终局',
    },
    aiContext: {
      ...DEFAULT_AI_CONTEXT,
      variablePaths: 'stat_data.事件.雾人新女王',
    },
  });

  const dry = await runner.buildDryRun({ globalSettings, chatState });
  assert.equal(planAttempts, 0);
  assert.equal(dry.variablesFoundCount, 1);
  assert.ok(dry.estimatedTokens > 0);
  assert.match(dry.messages[0].content, /第一幕/);

  const res = await runner.run({ globalSettings, chatState });
  assert.equal(planAttempts, 2);
  assert.equal(replyAttempts, 2);
  assert.equal(sawRetryReplyOnly, true);
  assert.equal(waitedMvu, true);
  assert.equal(res.completedRounds, 1);
  assert.equal(res.matchedStopRegex, true);
});

test('AI self-stop signal stops cleanly before sending user message and stopRegex ignores <thinking>', async () => {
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
      personaDescription: '',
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
  const globalSettings = normalizeGlobalSettings(DEFAULT_GLOBAL_SETTINGS);
  const chatState = normalizeChatState({
    ...DEFAULT_CHAT_STATE,
    rounds: 10,
    stopRules: { ...DEFAULT_STOP_RULES, enableAiStop: true, stopRegex: '终局' },
    aiContext: {
      ...DEFAULT_AI_CONTEXT,
      contextFilter: {
        ...DEFAULT_CONTEXT_FILTER,
        regexEnabled: true,
        regexPattern: '<content>([\\s\\S]*?)</content>',
        regexFlags: 'gs',
        regexMode: 'group1',
      },
    },
  });

  const res = await runner.run({ globalSettings, chatState });
  assert.equal(sentCount, 1);
  assert.equal(res.completedRounds, 1);
  assert.equal(res.stoppedByAi, true);
  assert.match(res.stopReason, /立王结局已触发/);
  assert.deepEqual(presetSwitches, []);
});

test('option actionMode supports both pure direct mode (error on miss, 0 AI calls) and fallback-to-AI mode', async () => {
  const sampleReply = `正文结束。\n<options>\n1. 莫墨趁这五分钟休整走向鄂芜身边，低声确认出怪方位。\n2. 莫墨顺手检查了一下制式防毒呼吸器的滤芯接口。\n3. 莫墨看向正靠在舱壁边活动手腕的02和柏崎星奈。\n4. 莫墨留在原地调整呼吸。\n</options>`;
  const ext = extractAutoOptions(sampleReply, DEFAULT_AUTO_OPTION);
  assert.equal(ext.error, null);
  assert.equal(ext.matchedBlock, true);
  assert.equal(ext.options.length, 4);
  assert.match(ext.options[1], /防毒呼吸器/);

  assert.equal(pickAutoOption(ext.options, { ...DEFAULT_AUTO_OPTION, selectMode: 'fixed', fixedIndex: 2 }, 0).index, 1);
  assert.equal(pickAutoOption(ext.options, { ...DEFAULT_AUTO_OPTION, selectMode: 'cycle' }, 2).index, 2);
  assert.equal(pickAutoOption(ext.options, { ...DEFAULT_AUTO_OPTION, selectMode: 'random' }, 0, () => 0.75).index, 3);

  // Case 1: Pure option mode (fallbackToAi = false) stops with error on round 2 when no <options> present, 0 AI calls
  let purePlannerCalls = 0;
  const pureSent = [];
  const pureMsgs = [{ id: 0, name: '叙事者', role: 'assistant', message: sampleReply }];
  const pureHost = {
    getCharacterContext: () => ({
      chatId: 'c-opt-pure',
      characterName: '测试卡',
      userName: '莫墨',
      personaDescription: '',
      description: '',
      personality: '',
      scenario: '',
    }),
    getRecentMessages: () => [...pureMsgs],
    getLatestVariables: () => null,
    getWorldbookNames: () => [],
    loadWorldbook: async () => [],
    getPresetNames: () => [],
    getCurrentPresetName: () => null,
    selectPreset: () => true,
    getConnectionProfiles: () => [],
    generatePlan: async () => {
      purePlannerCalls++;
      return '不应被调用';
    },
    sendUserMessageAndWaitReply: async action => {
      pureSent.push(action);
      pureMsgs.push({ id: pureMsgs.length, name: '莫墨', role: 'user', message: action });
      pureMsgs.push({ id: pureMsgs.length, name: '叙事者', role: 'assistant', message: '没有选项块的普通回复。' });
    },
    stopGeneration: () => {},
  };

  const pureRunner = new CoopRunner(pureHost);
  await assert.rejects(
    pureRunner.run({
      rounds: 2,
      globalSettings: normalizeGlobalSettings(DEFAULT_GLOBAL_SETTINGS),
      chatState: normalizeChatState({
        ...DEFAULT_CHAT_STATE,
        actionMode: 'option',
        autoOption: { ...DEFAULT_AUTO_OPTION, selectMode: 'fixed', fixedIndex: 2, fallbackToAi: false },
      }),
    }),
    /纯选项直选模式下未从最新角色回复匹配到任何选项/,
  );
  assert.equal(purePlannerCalls, 0);
  assert.equal(pureSent.length, 1);
  assert.match(pureSent[0], /防毒呼吸器/);

  // Case 2: Hybrid mode (fallbackToAi = true) skips AI on round 1, falls back to AI on round 2
  let hybridPlannerCalls = 0;
  const hybridSent = [];
  const hybridMsgs = [{ id: 0, name: '叙事者', role: 'assistant', message: sampleReply }];
  const hybridHost = {
    ...pureHost,
    getRecentMessages: () => [...hybridMsgs],
    generatePlan: async () => {
      hybridPlannerCalls++;
      return '回退 AI 生成的行动';
    },
    sendUserMessageAndWaitReply: async action => {
      hybridSent.push(action);
      hybridMsgs.push({ id: hybridMsgs.length, name: '莫墨', role: 'user', message: action });
      hybridMsgs.push({ id: hybridMsgs.length, name: '叙事者', role: 'assistant', message: '没有选项块的普通回复。' });
    },
  };

  const hybridRunner = new CoopRunner(hybridHost);
  const res = await hybridRunner.run({
    rounds: 2,
    globalSettings: normalizeGlobalSettings(DEFAULT_GLOBAL_SETTINGS),
    chatState: normalizeChatState({
      ...DEFAULT_CHAT_STATE,
      actionMode: 'option',
      autoOption: { ...DEFAULT_AUTO_OPTION, selectMode: 'fixed', fixedIndex: 2, fallbackToAi: true },
    }),
  });
  assert.equal(res.completedRounds, 2);
  assert.equal(hybridPlannerCalls, 1);
  assert.match(hybridSent[0], /防毒呼吸器/);
  assert.equal(hybridSent[1], '回退 AI 生成的行动');
});
