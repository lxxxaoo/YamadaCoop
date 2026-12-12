import type { CharacterContext, ChatMessageView, PlannerMessage } from './types';

export interface PlannerInput {
  character: CharacterContext;
  recentMessages: ChatMessageView[];
  direction: string;
  playerStyle: string;
  loreText: string;
}

export function buildPlannerMessages(input: PlannerInput): PlannerMessage[] {
  const { character, recentMessages, direction, playerStyle, loreText } = input;
  const userName = character.userName || '玩家';
  const charName = character.characterName || '角色';

  const systemParts: string[] = [
    `你是代玩助手，现在只扮演玩家「${userName}」，不要代替「${charName}」或任何 NPC 行动、说话或决定结果。`,
    '请根据当前剧情进展，自然、具体地决定玩家下一步的言行与动作，推动剧情向前发展。',
    '输出要求：只输出将要直接发送给角色的一段玩家行动正文；不要写解释、不要加引号包裹整段、不要加“玩家：”或角色名前缀、不要输出思考过程。',
  ];

  if (direction.trim()) {
    systemParts.push(`本次陪玩方向：\n${direction.trim()}`);
  }
  if (playerStyle.trim()) {
    systemParts.push(`玩家人设与行文风格：\n${playerStyle.trim()}`);
  }

  const contextParts: string[] = [];
  if (character.description.trim()) {
    contextParts.push(`【角色设定：${charName}】\n${character.description.trim()}`);
  }
  if (character.personality.trim()) {
    contextParts.push(`【角色性格】\n${character.personality.trim()}`);
  }
  if (character.scenario.trim()) {
    contextParts.push(`【当前场景】\n${character.scenario.trim()}`);
  }
  if (loreText.trim()) {
    contextParts.push(`【独立世界书参考】\n${loreText.trim()}`);
  }

  const messages: PlannerMessage[] = [
    { role: 'system', content: systemParts.join('\n\n') },
  ];

  if (contextParts.length > 0) {
    messages.push({ role: 'system', content: contextParts.join('\n\n') });
  }

  for (const msg of recentMessages) {
    if (msg.isHidden) continue;
    const text = msg.message.trim();
    if (!text) continue;
    if (msg.role === 'user') {
      messages.push({ role: 'user', content: text });
    } else if (msg.role === 'assistant') {
      messages.push({ role: 'assistant', content: text });
    } else {
      messages.push({ role: 'system', content: text });
    }
  }

  messages.push({
    role: 'user',
    content: `请直接输出「${userName}」接下来的下一步行动正文。`,
  });

  return messages;
}

export function buildReplyInjection(direction: string, loreText: string): string {
  const parts: string[] = [];
  if (direction.trim()) {
    parts.push(`[YamadaCoop 陪玩方向]\n${direction.trim()}`);
  }
  if (loreText.trim()) {
    parts.push(`[YamadaCoop 独立世界书]\n${loreText.trim()}`);
  }
  return parts.join('\n\n');
}

export function sanitizePlannedAction(raw: string, userName = ''): string {
  let text = String(raw ?? '').trim();
  // Strip accidental <think>...</think> blocks if a reasoning model leaked them
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  // Strip wrapping markdown code fences
  if (text.startsWith('```') && text.endsWith('```')) {
    text = text.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  // Strip leading "玩家：" / "Player:" / "<userName>:" prefixes
  const escapedUser = userName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixPattern = escapedUser
    ? new RegExp(`^(?:玩家|User|Player|${escapedUser})\\s*[:：]\\s*`, 'i')
    : /^(?:玩家|User|Player)\s*[:：]\s*/i;
  text = text.replace(prefixPattern, '').trim();
  return text;
}
