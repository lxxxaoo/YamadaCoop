import type { ChatMessageView, ContextFilterSettings } from './types';

export interface RegexCompileResult {
  regex: RegExp | null;
  error: string | null;
}

export function compileContextRegex(pattern: string, flags: string): RegexCompileResult {
  const trimmed = pattern.trim();
  if (!trimmed) return { regex: null, error: null };
  const cleanFlags = [...new Set(flags.replace(/[^gimsu]/g, '').split(''))].join('');
  try {
    return { regex: new RegExp(trimmed, cleanFlags), error: null };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : '无效的正则表达式',
    };
  }
}

export function extractTextWithRegex(
  text: string,
  regex: RegExp,
  mode: 'full_match' | 'group1',
): string | null {
  const matches: string[] = [];
  if (regex.global) {
    const re = new RegExp(regex.source, regex.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const picked = mode === 'group1' && m[1] !== undefined ? m[1] : m[0];
      if (picked) matches.push(picked);
      if (m[0].length === 0) {
        re.lastIndex++;
      }
    }
  } else {
    const m = regex.exec(text);
    if (m) {
      const picked = mode === 'group1' && m[1] !== undefined ? m[1] : m[0];
      if (picked) matches.push(picked);
    }
  }

  if (matches.length === 0) return null;
  return matches.join('\n').trim() || null;
}

export interface FilteredContextResult {
  messages: ChatMessageView[];
  regexError: string | null;
  totalChars: number;
  keptCount: number;
  skippedCount: number;
}

export function filterContextMessages(
  rawMessages: ChatMessageView[],
  filter: ContextFilterSettings,
): FilteredContextResult {
  const compiled = filter.regexEnabled
    ? compileContextRegex(filter.regexPattern, filter.regexFlags)
    : { regex: null, error: null };

  const out: ChatMessageView[] = [];
  let totalChars = 0;
  let skippedCount = 0;

  for (const msg of rawMessages) {
    if (msg.isHidden) {
      skippedCount++;
      continue;
    }
    if (filter.roleFilter === 'dialog' && msg.role === 'system') {
      skippedCount++;
      continue;
    }
    if (filter.roleFilter === 'assistant_only' && msg.role !== 'assistant') {
      skippedCount++;
      continue;
    }

    let text = String(msg.message ?? '').trim();
    if (!text) {
      skippedCount++;
      continue;
    }

    if (filter.regexEnabled && compiled.regex) {
      const shouldApply = filter.regexApplyScope === 'all' || msg.role === 'assistant';
      if (shouldApply) {
        const extracted = extractTextWithRegex(text, compiled.regex, filter.regexMode);
        if (extracted !== null) {
          text = extracted;
        } else if (filter.regexNoMatch === 'skip_message') {
          skippedCount++;
          continue;
        }
      }
    }

    if (filter.maxCharsPerMessage > 0 && text.length > filter.maxCharsPerMessage) {
      text = `${text.slice(0, filter.maxCharsPerMessage - 1)}…`;
    }

    totalChars += text.length;
    out.push({ ...msg, message: text });
  }

  return {
    messages: out,
    regexError: compiled.error,
    totalChars,
    keptCount: out.length,
    skippedCount,
  };
}
