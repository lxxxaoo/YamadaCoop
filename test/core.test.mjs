import assert from 'node:assert/strict';
import test from 'node:test';
import {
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
  sanitizePlannedAction,
} from '../dist/core.mjs';

test('normalizeGlobalSettings clamps values and deduplicates worldbooks', () => {
  const s = normalizeGlobalSettings({
    plannerApiMode: 'profile',
    defaultRounds: 999,
    historyWindow: 1,
    loreBudgetChars: 10,
    worldbooks: ['地理', '地理', '  ', '事件'],
    replyPreset: '  ',
  });
  assert.equal(s.plannerApiMode, 'profile');
  assert.equal(s.defaultRounds, 50);
  assert.equal(s.historyWindow, 4);
  assert.equal(s.loreBudgetChars, 500);
  assert.deepEqual(s.worldbooks, ['地理', '事件']);
  assert.equal(s.replyPreset, 'in_use');
});

test('resolveEffectiveConfig prefers chat overrides when present', () => {
  const g = normalizeGlobalSettings({
    defaultDirection: '全局慢节奏',
    playerStyle: '沉稳',
    worldbooks: ['全局书'],
  });
  const c1 = normalizeChatState({});
  assert.deepEqual(resolveEffectiveConfig(g, c1), {
    direction: '全局慢节奏',
    playerStyle: '沉稳',
    worldbooks: ['全局书'],
  });

  const c2 = normalizeChatState({
    direction: '本局优先探索港口',
    useCustomWorldbooks: true,
    worldbooks: ['港口书'],
  });
  assert.deepEqual(resolveEffectiveConfig(g, c2), {
    direction: '本局优先探索港口',
    playerStyle: '沉稳',
    worldbooks: ['港口书'],
  });
});

test('worldbook matching supports native ST entries, regex keys, secondary logic, and budget cap', () => {
  assert.equal(
    isEntryActive({ disable: true, constant: true, content: 'ignored' }, ''),
    false,
  );
  assert.equal(
    isEntryActive({ constant: true, content: '常驻设定' }, ''),
    true,
  );
  assert.equal(
    isEntryActive({ key: ['港口', '/码头|船坞/i'], content: '海港资料' }, '前往船坞'),
    true,
  );
  assert.equal(
    isEntryActive(
      { key: ['酒馆'], keysecondary: ['黑市', '海盗'], selectiveLogic: 3, content: '情报' },
      '酒馆里提到了黑市和海盗',
    ),
    true,
  );
  assert.equal(
    isEntryActive(
      { key: ['酒馆'], keysecondary: ['黑市', '海盗'], selectiveLogic: 3, content: '情报' },
      '酒馆里只提到了黑市',
    ),
    false,
  );

  const normalized = normalizeWorldbookEntries({
    entries: {
      '0': { comment: '条目A', constant: true, content: 'A'.repeat(100) },
      '1': { comment: '条目B', constant: true, content: 'B'.repeat(100) },
    },
  });
  assert.equal(normalized.length, 2);

  const lore = buildWorldbookLore([{ name: '测试书', entries: normalized }], '', 140);
  assert.equal(lore.truncated, true);
  assert.equal(lore.matchedCount, 1);
});

test('planner prompt and action sanitizer strip prefixes and reasoning tags', () => {
  const msgs = buildPlannerMessages({
    character: {
      chatId: 'c1',
      characterName: '艾琳',
      userName: '旅人',
      description: '资深航海士',
      personality: '冷静',
      scenario: '里斯本港',
    },
    recentMessages: [
      { id: 0, name: '艾琳', role: 'assistant', message: '准备起航了吗？' },
      { id: 1, name: '隐藏', role: 'system', message: 'secret', isHidden: true },
    ],
    direction: '先去酒馆收集情报',
    playerStyle: '简洁第一人称',
    loreText: '【港口】雾气很重',
  });
  assert.equal(msgs[0].role, 'system');
  assert.match(msgs[0].content, /旅人/);
  assert.match(msgs[0].content, /先去酒馆收集情报/);
  assert.equal(msgs.some(m => m.content === 'secret'), false);

  assert.equal(
    sanitizePlannedAction('<think>思考中</think>\n```\n旅人：我推开酒馆大门。\n```', '旅人'),
    '我推开酒馆大门。',
  );
  assert.match(buildReplyInjection('慢节奏', '【港口】雾气'), /YamadaCoop/);
});

test('CoopRunner re-scans worldbook with planned action, restores preset, and honors stop()', async () => {
  const events = [];
  let currentPreset = '原预设';
  let chatId = 'chat-1';
  const messages = [{ id: 0, name: '艾琳', role: 'assistant', message: '港口大雾弥漫。' }];

  const host = {
    getCharacterContext: () => ({
      chatId,
      characterName: '艾琳',
      userName: '旅人',
      description: '船长',
      personality: '',
      scenario: '',
    }),
    getRecentMessages: () => [...messages],
    getWorldbookNames: () => ['港口书', '不存在的书'],
    loadWorldbook: async name => {
      if (name === '不存在的书') throw new Error('missing');
      return [
        { comment: '酒馆情报', key: ['酒馆'], content: '独眼水手知道暗礁位置。' },
      ];
    },
    getPresetNames: () => ['原预设', '战斗预设'],
    getCurrentPresetName: () => currentPreset,
    selectPreset: name => {
      events.push(`preset:${name}`);
      currentPreset = name;
      return true;
    },
    getConnectionProfiles: () => [],
    generatePlan: async () => '玩家：我走进码头边的酒馆打听消息。',
    setTemporaryPrompt: content => events.push(`inject:${content}`),
    clearTemporaryPrompt: () => events.push('clearInject'),
    sendUserMessageAndWaitReply: async action => {
      events.push(`send:${action}`);
      messages.push({ id: messages.length, name: '旅人', role: 'user', message: action });
      messages.push({ id: messages.length, name: '艾琳', role: 'assistant', message: '酒馆里人声鼎沸。' });
    },
    stopGeneration: () => events.push('stopGen'),
  };

  const runner = new CoopRunner(host);
  const res = await runner.run({
    rounds: 1,
    globalSettings: normalizeGlobalSettings({
      ...DEFAULT_GLOBAL_SETTINGS,
      replyPreset: '战斗预设',
      worldbooks: ['港口书', '不存在的书'],
    }),
    chatState: DEFAULT_CHAT_STATE,
  });

  assert.equal(res.completedRounds, 1);
  assert.equal(res.stopped, false);
  assert.equal(currentPreset, '原预设');
  assert.equal(events.some(e => e.startsWith('inject:') && e.includes('独眼水手知道暗礁位置')), true);
  assert.equal(events.at(-1), 'clearInject');

  // Test chat-switch guard
  chatId = 'chat-2';
  const hostSwitch = {
    ...host,
    generatePlan: async () => {
      chatId = 'chat-3';
      return '继续前进';
    },
  };
  const runner2 = new CoopRunner(hostSwitch);
  await assert.rejects(
    () =>
      runner2.run({
        rounds: 2,
        globalSettings: DEFAULT_GLOBAL_SETTINGS,
        chatState: DEFAULT_CHAT_STATE,
      }),
    /聊天已切换/,
  );
});
