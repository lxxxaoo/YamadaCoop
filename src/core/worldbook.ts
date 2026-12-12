import type {
  SelectedEntriesMap,
  WorldbookData,
  WorldbookEntryLike,
  WorldbookEntrySummary,
} from './types';

export function normalizeWorldbookEntries(raw: unknown): WorldbookEntryLike[] {
  if (Array.isArray(raw)) return raw as WorldbookEntryLike[];
  if (raw && typeof raw === 'object') {
    const entries = (raw as { entries?: unknown }).entries;
    if (Array.isArray(entries)) return entries as WorldbookEntryLike[];
    if (entries && typeof entries === 'object') {
      return Object.values(entries as Record<string, WorldbookEntryLike>);
    }
  }
  return [];
}

export function getEntryId(entry: WorldbookEntryLike, index: number): string {
  if (entry.uid !== undefined && entry.uid !== null && String(entry.uid).trim() !== '') {
    return String(entry.uid);
  }
  const label = (entry.comment || entry.name || '').trim();
  return label ? `name:${label}` : `idx:${index}`;
}

export function getEntryTitle(entry: WorldbookEntryLike, index: number): string {
  const title = (entry.comment || entry.name || '').trim();
  if (title) return title;
  const keys = entry.strategy?.keys ?? entry.key ?? entry.keys ?? [];
  if (Array.isArray(keys) && keys.length > 0) {
    return `[关键词] ${keys.slice(0, 2).map(String).join(', ')}`;
  }
  return `未命名条目 #${index + 1}`;
}

export function summarizeWorldbookEntries(raw: unknown): WorldbookEntrySummary[] {
  const entries = normalizeWorldbookEntries(raw);
  return entries.map((entry, idx) => {
    const keys = entry.strategy?.keys ?? entry.key ?? entry.keys ?? [];
    const keysPreview = Array.isArray(keys)
      ? keys.slice(0, 4).map(String).join(', ')
      : '';
    const content = typeof entry.content === 'string' ? entry.content : '';
    return {
      id: getEntryId(entry, idx),
      title: getEntryTitle(entry, idx),
      keysPreview,
      charCount: content.length,
      disabled: entry.enabled === false || entry.disable === true,
      constant: entry.constant === true || entry.strategy?.type === 'constant',
      content,
    };
  });
}

export interface SelectedLoreBuildResult {
  text: string;
  selectedCount: number;
  totalChars: number;
  truncated: boolean;
}

export interface BuildSelectedLoreOptions {
  includeMeta?: boolean;
}

function formatSelectiveLogic(logic: number | string | undefined): string {
  switch (logic) {
    case 0:
    case 'and_any':
      return '匹配任意';
    case 1:
    case 'not_all':
      return '不全匹配';
    case 2:
    case 'not_any':
      return '均不匹配';
    case 3:
    case 'and_all':
      return '全部匹配';
    default:
      return '匹配任意';
  }
}

export function formatEntryMeta(entry: WorldbookEntryLike): string {
  const parts: string[] = [];
  const isConstant = entry.constant === true || entry.strategy?.type === 'constant';
  const isVectorized = entry.vectorized === true || entry.strategy?.type === 'vectorized';
  const isDisabled = entry.enabled === false || entry.disable === true;

  if (isConstant) {
    parts.push('触发: 蓝灯常驻');
  } else if (isVectorized) {
    parts.push('触发: 向量匹配');
  } else {
    parts.push('触发: 绿灯关键词');
  }

  const rawPrimary = entry.strategy?.keys ?? entry.key ?? entry.keys ?? [];
  const primaryKeys = Array.isArray(rawPrimary)
    ? rawPrimary.map(k => String(k).trim()).filter(Boolean)
    : [];
  if (primaryKeys.length > 0) {
    parts.push(`主激活词: ${primaryKeys.join(', ')}`);
  }

  const rawSecondary = entry.strategy?.keys_secondary?.keys ?? entry.keysecondary ?? [];
  const secondaryKeys = Array.isArray(rawSecondary)
    ? rawSecondary.map(k => String(k).trim()).filter(Boolean)
    : [];
  const useSecondary = entry.selective !== false && secondaryKeys.length > 0;
  if (useSecondary) {
    const logic = entry.strategy?.keys_secondary?.logic ?? entry.selectiveLogic;
    parts.push(`副激活词(${formatSelectiveLogic(logic)}): ${secondaryKeys.join(', ')}`);
  }

  if (
    entry.useProbability !== false &&
    typeof entry.probability === 'number' &&
    entry.probability >= 0 &&
    entry.probability < 100
  ) {
    parts.push(`触发概率: ${entry.probability}%`);
  }

  if (isDisabled) {
    parts.push('状态: 已禁用');
  }

  return `[元信息] ${parts.join(' | ')}`;
}

/**
 * Builds the worldbook reference text strictly from the user's explicitly checked entries.
 */
export function buildSelectedEntriesLore(
  books: WorldbookData[],
  selectedEntries: SelectedEntriesMap,
  budgetChars = 12000,
  options?: BuildSelectedLoreOptions,
): SelectedLoreBuildResult {
  const chunks: string[] = [];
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

      const body = typeof entry.content === 'string' ? entry.content.trim() : '';
      if (!body) continue;

      const title = getEntryTitle(entry, i);
      const metaLine = includeMeta ? `${formatEntryMeta(entry)}\n` : '';
      const block = `【${book.name} / ${title}】\n${metaLine}${body}`;
      const sep = chunks.length > 0 ? 2 : 0;

      if (budgetChars > 0 && used + sep + block.length > budgetChars) {
        const remaining = budgetChars - used - sep;
        if (remaining > 80) {
          chunks.push(`${block.slice(0, remaining - 1)}…`);
          used += sep + remaining;
          selectedCount++;
        }
        truncated = true;
        return { text: chunks.join('\n\n'), selectedCount, totalChars: used, truncated };
      }

      chunks.push(block);
      used += sep + block.length;
      selectedCount++;
    }
  }

  return {
    text: chunks.join('\n\n'),
    selectedCount,
    totalChars: used,
    truncated,
  };
}
