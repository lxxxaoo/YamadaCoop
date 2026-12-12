import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPlannerMessages,
  buildSelectedEntriesLore,
  CoopRunner,
  compileContextRegex,
  DEFAULT_AI_CONTEXT,
  DEFAULT_AUTO_OPTION,
  DEFAULT_CHAT_STATE,
  DEFAULT_CONTEXT_FILTER,
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_PROMPT_SKELETON,
  DEFAULT_STOP_RULES,
  DEFAULT_SUITE_EXAMPLE_YAML,
  evaluateVariableCondition,
  extractAutoOptions,
  filterContextMessages,
  formatSelectedVariables,
  normalizeChatState,
  normalizeGlobalSettings,
  normalizeSavedProfiles,
  parseAiStopSignal,
  parseSuiteText,
  pickAutoOption,
  renderPromptTemplate,
  SuiteRunner,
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
      defaultTask: '测试善良路线',
      autoOption: { enabled: true, selectMode: 'cycle' },
      contextFilter: {
        ...DEFAULT_CONTEXT_FILTER,
        historyWindow: 120,
        regexEnabled: true,
        regexPattern: '<content>([\\s\\S]*?)</content>',
        regexFlags: 'gs',
      },
      selectedEntries: { 示例世界书: ['101', '101', '102'] },
      promptTemplates: { globalRules: '不超过80字', includePersona: false },
    },
  );
  assert.equal(migratedChat.rounds, 100);
  assert.equal(migratedChat.task, '测试善良路线');
  assert.equal(migratedChat.actionMode, 'option');
  assert.equal(migratedChat.autoOption.selectMode, 'cycle');
  assert.equal(migratedChat.autoOption.fallbackToAi, true);
  assert.equal(migratedChat.aiContext.contextFilter.historyWindow, 120);
  assert.deepEqual(migratedChat.aiContext.selectedEntries, { 示例世界书: ['101', '102'] });
  assert.equal(migratedChat.aiContext.globalRules, '不超过80字');
  assert.equal(migratedChat.aiContext.includePersona, false);

  // Legacy SavedTestProfile migrates cleanly too
  const saved = normalizeSavedProfiles([
    {
      id: 'p1',
      name: '主线方案A',
      rounds: 100,
      task: '走和平结局',
      stopRegex: '终局',
      autoOption: { enabled: true, selectMode: 'fixed', fixedIndex: 2 },
      selectedEntries: { 示例世界书: ['101'] },
    },
  ]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].rounds, 100);
  assert.equal(saved[0].actionMode, 'option');
  assert.equal(saved[0].autoOption.fixedIndex, 2);
  assert.equal(saved[0].autoOption.fallbackToAi, true);
  assert.equal(saved[0].stopRules.stopRegex, '终局');
  assert.deepEqual(saved[0].aiContext.selectedEntries, { 示例世界书: ['101'] });
});

test('filterContextMessages extracts regex matches and handles fallback vs skip', () => {
  const msgs = [
    {
      id: 0,
      name: '叙事者',
      role: 'assistant',
      message: '<thinking>忽略</thinking><content>边境小镇大雾弥漫。</content><UpdateVariable>[]</UpdateVariable>',
    },
    {
      id: 1,
      name: '玩家',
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
  assert.equal(extracted.messages[0].message, '边境小镇大雾弥漫。');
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
      101: {
        uid: 101,
        comment: '主线剧情事件',
        key: ['遗迹', '密室'],
        selective: true,
        selectiveLogic: 3,
        keysecondary: ['钥匙', '祭坛'],
        probability: 80,
        content: '三幕探索事件详情',
      },
      102: { uid: 102, comment: '未勾选条目', key: ['其他'], content: '不应被包含' },
      103: { uid: 103, comment: '世界观常驻', constant: true, disable: true, content: '常驻背景' },
    },
  };
  const summaries = summarizeWorldbookEntries(rawBook);
  assert.equal(summaries.length, 3);
  assert.equal(summaries[0].id, '101');

  const lorePlain = buildSelectedEntriesLore(
    [{ name: '示例世界书', entries: Object.values(rawBook.entries) }],
    { 示例世界书: ['101'] },
    5000,
    { includeMeta: false },
  );
  assert.equal(lorePlain.selectedCount, 1);
  assert.match(lorePlain.text, /三幕探索事件详情/);
  assert.doesNotMatch(lorePlain.text, /不应被包含/);
  assert.doesNotMatch(lorePlain.text, /\[元信息\]/);

  const loreWithMeta = buildSelectedEntriesLore(
    [{ name: '示例世界书', entries: Object.values(rawBook.entries) }],
    { 示例世界书: ['101', '103'] },
    5000,
    { includeMeta: true },
  );
  assert.equal(loreWithMeta.selectedCount, 2);
  assert.match(
    loreWithMeta.text,
    /\[元信息\] 触发: 绿灯关键词 \| 主激活词: 遗迹, 密室 \| 副激活词\(全部匹配\): 钥匙, 祭坛 \| 触发概率: 80%/,
  );
  assert.match(loreWithMeta.text, /\[元信息\] 触发: 蓝灯常驻 \| 状态: 已禁用/);
});

test('renderPromptTemplate & buildPlannerMessages render custom prompts with placeholders', () => {
  const rendered = renderPromptTemplate('角色={{char}} {{#if task}}任务={{task}}{{/if}} {{#if missing}}隐藏{{/if}}', {
    char: '艾琳',
    task: '善良路线',
    missing: '',
  });
  assert.equal(rendered, '角色=艾琳 任务=善良路线');

  const msgs = buildPlannerMessages({
    character: {
      chatId: 'c1',
      characterName: '测试角色',
      userName: '旅人',
      personaDescription: '来自北境的流浪骑士，寡言少语',
      description: '奇幻沙盒',
      personality: '',
      scenario: '边境山谷',
    },
    filteredMessages: [{ id: 0, name: '叙事者', role: 'assistant', message: '雾气涌来。' }],
    task: '保持善良选项，走和平结局',
    loreText: '【示例世界书 / 主线事件】达成条件…',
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
  assert.match(msgs[0].content, /达成条件/);
  assert.match(msgs[0].content, /来自北境的流浪骑士/);
  assert.match(msgs[0].content, /每次输出不超过 80 字/);
  assert.match(msgs.at(-1).content, /3\/100/);

  assert.equal(sanitizePlannedAction('<think>x</think>旅人：我举起火把。', '旅人'), '我举起火把。');
});

test('CoopRunner runs multi-round task, feeds regex-extracted context & checked entries, and stops on stopRegex', async () => {
  let receivedPlannerMsgs = null;
  let roundCounter = 0;
  const messages = [
    {
      id: 0,
      name: '叙事者',
      role: 'assistant',
      message: '<thinking>内部</thinking><content>边境小镇戒严。</content>',
    },
  ];

  const host = {
    getCharacterContext: () => ({
      chatId: 'chat-main',
      characterName: '测试角色',
      userName: '旅人',
      personaDescription: '',
      description: '',
      personality: '',
      scenario: '',
    }),
    getRecentMessages: () => [...messages],
    getLatestVariables: () => null,
    getWorldbookNames: () => ['示例世界书'],
    loadWorldbook: async () => [
      { uid: 101, comment: '主线事件', content: '触发和平结局需要理性调解双方停火。' },
      { uid: 102, comment: '无关条目', content: '无关内容' },
    ],
    getPresetNames: () => ['默认'],
    getCurrentPresetName: () => '默认',
    selectPreset: () => true,
    getConnectionProfiles: () => [],
    generatePlan: async msgs => {
      receivedPlannerMsgs = msgs;
      return '我决定出面调解双方停火。';
    },
    sendUserMessageAndWaitReply: async action => {
      roundCounter++;
      messages.push({ id: messages.length, name: '旅人', role: 'user', message: action });
      const reply =
        roundCounter === 2 ? '<content>【事件归档】和平结局达成。</content>' : '<content>双方守卫停下脚步。</content>';
      messages.push({ id: messages.length, name: '叙事者', role: 'assistant', message: reply });
    },
    stopGeneration: () => {},
  };

  const runner = new CoopRunner(host);
  const globalSettings = normalizeGlobalSettings(DEFAULT_GLOBAL_SETTINGS);
  const chatState = normalizeChatState({
    ...DEFAULT_CHAT_STATE,
    actionMode: 'ai',
    task: '走和平结局',
    rounds: 100,
    stopRules: { ...DEFAULT_STOP_RULES, stopRegex: '事件归档' },
    aiContext: {
      ...DEFAULT_AI_CONTEXT,
      contextFilter: {
        ...DEFAULT_CONTEXT_FILTER,
        regexEnabled: true,
        regexPattern: '<content>([\\s\\S]*?)</content>',
        regexFlags: 'gs',
        regexMode: 'group1',
      },
      selectedEntries: { 示例世界书: ['101'] },
    },
  });

  const res = await runner.run({ globalSettings, chatState });
  assert.equal(res.completedRounds, 2);
  assert.equal(res.matchedStopRegex, true);
  assert.equal(res.stopped, false);
  assert.equal(
    receivedPlannerMsgs.some(m => m.content.includes('<thinking>')),
    false,
  );
  assert.equal(receivedPlannerMsgs[0].content.includes('触发和平结局'), true);
  assert.equal(receivedPlannerMsgs[0].content.includes('无关内容'), false);
});

test('variables reader, variableStopExpr, Dry-Run, async MVU wait, and retries work', async () => {
  const vars = { stat_data: { 事件: { 主线任务: { 阶段: '第一幕', 结局: '' } } } };
  const formatted = formatSelectedVariables(vars, 'stat_data.事件.主线任务');
  assert.equal(formatted.foundCount, 1);
  assert.match(formatted.text, /第一幕/);
  assert.equal(evaluateVariableCondition(vars, 'stat_data.事件.主线任务.阶段 == 第一幕'), true);
  assert.equal(evaluateVariableCondition(vars, 'stat_data.事件.主线任务.阶段 == 终局'), false);

  let planAttempts = 0;
  let replyAttempts = 0;
  let sawRetryReplyOnly = false;
  let waitedMvu = false;
  let currentVars = { stat_data: { 事件: { 主线任务: { 阶段: '第一幕' } } } };

  const host = {
    getCharacterContext: () => ({
      chatId: 'c-mvu',
      characterName: '测试角色',
      userName: '旅人',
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
      currentVars = { stat_data: { 事件: { 主线任务: { 阶段: '终局' } } } };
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
      variableStopExpr: 'stat_data.事件.主线任务.阶段 == 终局',
    },
    aiContext: {
      ...DEFAULT_AI_CONTEXT,
      variablePaths: 'stat_data.事件.主线任务',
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
  assert.deepEqual(parseAiStopSignal('[YAMADA_STOP: 已达成「和平」结局]'), {
    shouldStop: true,
    reason: '已达成「和平」结局',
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
      characterName: '测试角色',
      userName: '旅人',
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
        return '[YAMADA_STOP: 目标结局已触发，测试完成]';
      }
      return '继续推进剧情。';
    },
    sendUserMessageAndWaitReply: async action => {
      sentCount++;
      msgs.push({ id: msgs.length, name: '旅人', role: 'user', message: action });
      msgs.push({
        id: msgs.length,
        name: '叙事者',
        role: 'assistant',
        message: '<thinking>目前还不能进入终局</thinking><content>对方朝你点头致意。</content>',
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
  assert.match(res.stopReason, /目标结局已触发/);
  assert.deepEqual(presetSwitches, []);
});

test('option actionMode supports both pure direct mode (error on miss, 0 AI calls) and fallback-to-AI mode', async () => {
  const sampleReply = `正文结束。\n<options>\n1. 趁休整时间走到队友身边，低声确认下一轮的防守站位。\n2. 顺手检查了一下随身装备的接口与补给状态。\n3. 走向大厅另一侧的控制台，查看传感器读数。\n4. 留在原地调整呼吸，静待下一阶段开始。\n</options>`;
  const ext = extractAutoOptions(sampleReply, DEFAULT_AUTO_OPTION);
  assert.equal(ext.error, null);
  assert.equal(ext.matchedBlock, true);
  assert.equal(ext.options.length, 4);
  assert.match(ext.options[1], /随身装备/);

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
      userName: '玩家',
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
      pureMsgs.push({ id: pureMsgs.length, name: '玩家', role: 'user', message: action });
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
  assert.match(pureSent[0], /随身装备/);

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
      hybridMsgs.push({ id: hybridMsgs.length, name: '玩家', role: 'user', message: action });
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
  assert.match(hybridSent[0], /随身装备/);
  assert.equal(hybridSent[1], '回退 AI 生成的行动');
});

test('SuiteRunner parses YAML/JSON suites, checkpoints, branches natively, applies template overrides, and evaluates assertions', async () => {
  const parsedExample = parseSuiteText(DEFAULT_SUITE_EXAMPLE_YAML);
  assert.equal(parsedExample.error, null);
  assert.equal(parsedExample.summary.checkpointCount, 1);
  assert.equal(parsedExample.summary.branchCount, 2);

  const badRef = parseSuiteText(
    `name: bad\nsteps:\n  - type: branch\n    from: missing_cp\n    branches:\n      - name: b1\n        steps: [{ type: send, text: "hi" }]`,
  );
  assert.match(badRef.error, /尚未在前面定义/);

  const suiteYaml = `
name: 多分支回归套件
defaults:
  promptSkeleton:
    systemTemplate: "CUSTOM_SUITE_SYS {{task}}"
steps:
  - type: send
    name: 前置到达入口
    text: "触发入口"
  - type: checkpoint
    id: entry_cp
  - type: branch
    from: entry_cp
    mode: new_branch
    branches:
      - name: 路线A
        steps:
          - type: run
            task: "走A线"
            rounds: 1
          - type: assert
            name: A线变量达标
            expr: "stat_data.route == A"
      - name: 路线B
        steps:
          - type: send
            text: "走B线"
          - type: assert
            name: B线回复校验
            replyRegex: "已进入B分支"
`;
  const parsed = parseSuiteText(suiteYaml);
  assert.equal(parsed.error, null);
  assert.equal(parsed.summary.hasSkeletonOverride, true);

  let currentChat = 'root_chat';
  const chats = {
    root_chat: {
      msgs: [{ id: 0, name: '叙事者', role: 'assistant', message: '开场。' }],
      vars: { stat_data: { route: 'init' } },
    },
  };
  let branchSeq = 0;
  let sawCustomSkeleton = false;
  let alertRestored = false;

  const host = {
    getCharacterContext: () => ({
      chatId: currentChat,
      characterName: '测试卡',
      userName: '玩家',
      personaDescription: '',
      description: '',
      personality: '',
      scenario: '',
    }),
    getRecentMessages: () => [...chats[currentChat].msgs],
    getLatestVariables: () => chats[currentChat].vars,
    getWorldbookNames: () => [],
    loadWorldbook: async () => [],
    getPresetNames: () => [],
    getCurrentPresetName: () => null,
    selectPreset: () => true,
    getConnectionProfiles: () => [],
    getCurrentChatInfo: () => ({
      chatId: currentChat,
      messageCount: chats[currentChat].msgs.length,
      lastMessageId: chats[currentChat].msgs.length - 1,
    }),
    createBranchFromMessage: async mesId => {
      branchSeq++;
      const name = `${currentChat} - Branch #${branchSeq}`;
      chats[name] = {
        msgs: chats[currentChat].msgs.slice(0, mesId + 1).map(m => ({ ...m })),
        vars: JSON.parse(JSON.stringify(chats[currentChat].vars)),
      };
      return name;
    },
    openChatByName: async name => {
      currentChat = name;
    },
    installAlertInterceptor: () => () => {
      alertRestored = true;
    },
    generatePlan: async msgs => {
      if (msgs[0].content.includes('CUSTOM_SUITE_SYS 走A线')) {
        sawCustomSkeleton = true;
      }
      return '执行A线行动';
    },
    sendUserMessageAndWaitReply: async action => {
      const c = chats[currentChat];
      c.msgs.push({ id: c.msgs.length, name: '玩家', role: 'user', message: action });
      if (action.includes('A线')) {
        c.vars = { stat_data: { route: 'A' } };
        c.msgs.push({ id: c.msgs.length, name: '叙事者', role: 'assistant', message: '已进入A分支' });
      } else if (action.includes('B线')) {
        c.vars = { stat_data: { route: 'B' } };
        c.msgs.push({ id: c.msgs.length, name: '叙事者', role: 'assistant', message: '已进入B分支' });
      } else {
        c.msgs.push({ id: c.msgs.length, name: '叙事者', role: 'assistant', message: '入口已开启' });
      }
    },
    stopGeneration: () => {},
  };

  const coopRunner = new CoopRunner(host);
  const suiteRunner = new SuiteRunner(host, coopRunner);
  const baseGlobal = normalizeGlobalSettings(DEFAULT_GLOBAL_SETTINGS);
  const snap = await suiteRunner.run({
    spec: parsed.spec,
    globalSettings: baseGlobal,
    chatState: DEFAULT_CHAT_STATE,
    interceptAlerts: true,
  });

  assert.equal(snap.busy, false);
  assert.equal(sawCustomSkeleton, true);
  assert.equal(alertRestored, true);
  assert.equal(baseGlobal.promptSkeleton.systemTemplate, DEFAULT_PROMPT_SKELETON.systemTemplate);
  assert.equal(currentChat, 'root_chat');
  assert.equal(snap.results.length, 3);
  assert.equal(snap.results[0].status, 'pass');
  assert.equal(snap.results[1].status, 'pass');
  assert.equal(snap.results[1].branchChatName, 'root_chat - Branch #1');
  assert.equal(snap.results[2].status, 'pass');
  assert.equal(snap.results[2].branchChatName, 'root_chat - Branch #2');
});
