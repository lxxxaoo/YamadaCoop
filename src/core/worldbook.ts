import type { WorldbookData, WorldbookEntryLike } from './types';

function parsePattern(key: string | RegExp): RegExp | string {
  if (key instanceof RegExp) {
    return new RegExp(key.source, key.flags.replace(/g/g, ''));
  }
  const trimmed = key.trim();
  if (trimmed.length >= 3 && trimmed.startsWith('/')) {
    const lastSlash = trimmed.lastIndexOf('/');
    if (lastSlash > 0) {
      const source = trimmed.slice(1, lastSlash);
      const flags = trimmed.slice(lastSlash + 1).replace(/g/g, '');
      if (/^[imsuxdv]*$/.test(flags)) {
        try {
          return new RegExp(source, flags);
        } catch {
          // Fall back to literal substring match
        }
      }
    }
  }
  return trimmed;
}

function keyMatches(scanText: string, scanLower: string, rawKey: string | RegExp): boolean {
  const pattern = parsePattern(rawKey);
  if (pattern instanceof RegExp) {
    return pattern.test(scanText);
  }
  if (!pattern) return false;
  return scanLower.includes(pattern.toLocaleLowerCase());
}

function resolveSecondaryLogic(entry: WorldbookEntryLike): 'and_any' | 'and_all' | 'not_all' | 'not_any' {
  const raw = entry.strategy?.keys_secondary?.logic ?? entry.selectiveLogic;
  if (raw === 'and_all' || raw === 3) return 'and_all';
  if (raw === 'not_all' || raw === 1) return 'not_all';
  if (raw === 'not_any' || raw === 2) return 'not_any';
  return 'and_any';
}

export function isEntryActive(entry: WorldbookEntryLike, scanText: string): boolean {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.enabled === false || entry.disable === true) return false;

  const content = typeof entry.content === 'string' ? entry.content.trim() : '';
  if (!content) return false;

  if (entry.constant === true || entry.strategy?.type === 'constant') {
    return true;
  }

  const primaryKeys = entry.strategy?.keys ?? entry.key ?? entry.keys ?? [];
  if (!Array.isArray(primaryKeys) || primaryKeys.length === 0) {
    return false;
  }

  const scanLower = scanText.toLocaleLowerCase();
  const primaryHit = primaryKeys.some(k => keyMatches(scanText, scanLower, k));
  if (!primaryHit) return false;

  const secondaryKeys = entry.strategy?.keys_secondary?.keys ?? entry.keysecondary ?? [];
  if (!Array.isArray(secondaryKeys) || secondaryKeys.length === 0) {
    return true;
  }

  // Native ST selective flag: if explicitly false (and no strategy.keys_secondary), ignore secondary
  if (entry.selective === false && !entry.strategy?.keys_secondary?.keys?.length) {
    return true;
  }

  const matches = secondaryKeys.map(k => keyMatches(scanText, scanLower, k));
  const logic = resolveSecondaryLogic(entry);
  if (logic === 'and_all') return matches.every(Boolean);
  if (logic === 'not_all') return matches.some(m => !m);
  if (logic === 'not_any') return matches.every(m => !m);
  return matches.some(Boolean);
}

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

export interface WorldbookBuildResult {
  text: string;
  matchedCount: number;
  truncated: boolean;
}

export function buildWorldbookLore(
  books: WorldbookData[],
  scanText: string,
  budgetChars = 6000,
): WorldbookBuildResult {
  const chunks: string[] = [];
  let used = 0;
  let matchedCount = 0;
  let truncated = false;

  for (const book of books) {
    const entries = normalizeWorldbookEntries(book.entries);
    for (const entry of entries) {
      if (!isEntryActive(entry, scanText)) continue;
      const title = (entry.comment || entry.name || book.name || '世界书').trim();
      const body = (entry.content ?? '').trim();
      const block = `【${title}】\n${body}`;
      const separator = chunks.length > 0 ? 2 : 0;

      if (budgetChars > 0 && used + separator + block.length > budgetChars) {
        const remaining = budgetChars - used - separator;
        if (remaining > 60) {
          chunks.push(`${block.slice(0, remaining - 1)}…`);
          matchedCount++;
        }
        truncated = true;
        return { text: chunks.join('\n\n'), matchedCount, truncated };
      }

      chunks.push(block);
      used += separator + block.length;
      matchedCount++;
    }
  }

  return { text: chunks.join('\n\n'), matchedCount, truncated };
}
