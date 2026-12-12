import type {
  AiContextSettings,
  CharacterContext,
  ChatMessageView,
  PlannerMessage,
  PromptSkeletonSettings,
} from './types';

export const AI_STOP_RULE_TEXT =
  '停止判定：当你确认本次任务目标已达成、目标事件分支已结束，或剧情已明确无法继续推进时，请不要输出玩家行动，只输出 [YAMADA_STOP: 简短原因] 即可自动结束任务。';

export interface PlannerInput {
  character: CharacterContext;
  filteredMessages: ChatMessageView[];
  task: string;
  loreText: string;
  variablesText?: string;
  enableAiStop?: boolean;
  round: number;
  totalRounds: number;
  skeleton: PromptSkeletonSettings;
  aiContext: Pick<AiContextSettings, 'globalRules' | 'includePersona' | 'includeCharCard'>;
}

export function renderPromptTemplate(template: string, vars: Record<string, string>): string {
  // Handle simple {{#if key}}...{{/if}} conditional blocks
  let out = template.replace(
    /\{\{#if\s+([a-zA-Z0-9_]+)\s*\}\}([\s\S]*?)\{\{\/if\}\}/g,
    (_, key: string, inner: string) => (vars[key]?.trim() ? inner : ''),
  );
  // Replace {{key}} placeholders
  out = out.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => vars[key] ?? '');
  // Collapse 3+ consecutive newlines into 2
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export function buildCharacterCardSummary(character: CharacterContext): string {
  const parts: string[] = [];
  if (character.description.trim()) {
    parts.push(`角色设定（${character.characterName || '角色'}）：\n${character.description.trim()}`);
  }
  if (character.personality.trim()) {
    parts.push(`角色性格：\n${character.personality.trim()}`);
  }
  if (character.scenario.trim()) {
    parts.push(`当前场景：\n${character.scenario.trim()}`);
  }
  return parts.join('\n\n');
}

export function buildPlannerMessages(input: PlannerInput): PlannerMessage[] {
  const {
    character,
    filteredMessages,
    task,
    loreText,
    variablesText = '',
    enableAiStop = true,
    round,
    totalRounds,
    skeleton,
    aiContext,
  } = input;
  const userName = character.userName || '玩家';
  const charName = character.characterName || '角色';
  const charCard = aiContext.includeCharCard ? buildCharacterCardSummary(character) : '';
  const persona = aiContext.includePersona ? (character.personaDescription ?? '').trim() : '';
  const rules = (aiContext.globalRules ?? '').trim();

  const vars: Record<string, string> = {
    user: userName,
    char: charName,
    persona,
    rules,
    task: task.trim(),
    worldbook: loreText.trim(),
    variables: variablesText.trim(),
    ai_stop_rule: enableAiStop ? AI_STOP_RULE_TEXT : '',
    char_card: charCard,
    char_description: character.description.trim(),
    char_personality: character.personality.trim(),
    scenario: character.scenario.trim(),
    round: String(round),
    total_rounds: String(totalRounds),
  };

  let systemText = renderPromptTemplate(skeleton.systemTemplate, vars);
  if (rules && !skeleton.systemTemplate.includes('rules')) {
    systemText = systemText ? `${systemText}\n\n【玩家扮演指南与输出约束】\n${rules}` : rules;
  }
  if (persona && !skeleton.systemTemplate.includes('persona')) {
    systemText = systemText ? `${systemText}\n\n【玩家角色设定（${userName}）】\n${persona}` : persona;
  }
  if (enableAiStop && !skeleton.systemTemplate.includes('ai_stop_rule')) {
    systemText = systemText ? `${systemText}\n\n${AI_STOP_RULE_TEXT}` : AI_STOP_RULE_TEXT;
  }
  const turnText = renderPromptTemplate(skeleton.turnTemplate, vars);

  const messages: PlannerMessage[] = [];
  if (systemText) {
    messages.push({ role: 'system', content: systemText });
  }

  for (const msg of filteredMessages) {
    const text = msg.message.trim();
    if (!text) continue;
    messages.push({ role: msg.role, content: text });
  }

  if (turnText) {
    messages.push({ role: 'user', content: turnText });
  }

  return messages;
}

export function parseAiStopSignal(raw: string): { shouldStop: boolean; reason: string } {
  const cleaned = String(raw ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  const match = cleaned.match(/\[\s*YAMADA_STOP(?:\s*[:：]\s*([^\]]*))?\s*\]/i);
  if (!match) {
    return { shouldStop: false, reason: '' };
  }
  return {
    shouldStop: true,
    reason: (match[1] ?? '').trim() || 'AI 判定任务已完成',
  };
}

export function sanitizePlannedAction(raw: string, userName = ''): string {
  let text = String(raw ?? '').trim();
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (text.startsWith('```') && text.endsWith('```')) {
    text = text
      .replace(/^```[^\n]*\n?/, '')
      .replace(/\n?```$/, '')
      .trim();
  }
  const escapedUser = userName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixPattern = escapedUser
    ? new RegExp(`^(?:玩家|User|Player|${escapedUser})\\s*[:：]\\s*`, 'i')
    : /^(?:玩家|User|Player)\s*[:：]\s*/i;
  text = text.replace(prefixPattern, '').trim();
  return text;
}
