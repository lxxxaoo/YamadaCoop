import type {
  CharacterContext,
  ChatMessageView,
  PlannerMessage,
  PromptTemplateSettings,
} from './types';

export interface PlannerInput {
  character: CharacterContext;
  filteredMessages: ChatMessageView[];
  task: string;
  loreText: string;
  variablesText?: string;
  round: number;
  totalRounds: number;
  templates: PromptTemplateSettings;
}

export function renderPromptTemplate(
  template: string,
  vars: Record<string, string>,
): string {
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
  const { character, filteredMessages, task, loreText, variablesText = '', round, totalRounds, templates } = input;
  const userName = character.userName || '玩家';
  const charName = character.characterName || '角色';
  const charCard = templates.includeCharCard ? buildCharacterCardSummary(character) : '';

  const vars: Record<string, string> = {
    user: userName,
    char: charName,
    task: task.trim(),
    worldbook: loreText.trim(),
    variables: variablesText.trim(),
    char_card: charCard,
    char_description: character.description.trim(),
    char_personality: character.personality.trim(),
    scenario: character.scenario.trim(),
    round: String(round),
    total_rounds: String(totalRounds),
  };

  const systemText = renderPromptTemplate(templates.systemTemplate, vars);
  const turnText = renderPromptTemplate(templates.turnTemplate, vars);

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

export function sanitizePlannedAction(raw: string, userName = ''): string {
  let text = String(raw ?? '').trim();
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (text.startsWith('```') && text.endsWith('```')) {
    text = text.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  const escapedUser = userName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixPattern = escapedUser
    ? new RegExp(`^(?:玩家|User|Player|${escapedUser})\\s*[:：]\\s*`, 'i')
    : /^(?:玩家|User|Player)\s*[:：]\s*/i;
  text = text.replace(prefixPattern, '').trim();
  return text;
}
