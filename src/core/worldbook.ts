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

/**
 * Builds the worldbook reference text strictly from the user's explicitly checked entries.
 */
export function buildSelectedEntriesLore(
  books: WorldbookData[],
  selectedEntries: SelectedEntriesMap,
  budgetChars = 12000,
): SelectedLoreBuildResult {
  const chunks: string[] = [];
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

      const body = typeof entry.content === 'string' ? entry.content.trim() : '';
      if (!body) continue;

      const title = getEntryTitle(entry, i);
      const block = `【${book.name} / ${title}】\n${body}`;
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
