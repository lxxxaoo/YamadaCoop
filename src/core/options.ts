import type { AutoOptionSettings } from './types';

export interface AutoOptionExtractResult {
  matchedBlock: boolean;
  options: string[];
  error: string | null;
}

export function extractAutoOptions(
  messageText: string,
  settings: AutoOptionSettings,
): AutoOptionExtractResult {
  const blockPat = settings.blockPattern.trim();
  const itemPat = settings.itemPattern.trim();
  if (!blockPat || !itemPat) {
    return { matchedBlock: false, options: [], error: null };
  }

  let blockRe: RegExp;
  try {
    blockRe = new RegExp(blockPat, 'is');
  } catch (err) {
    return {
      matchedBlock: false,
      options: [],
      error: `定位块正则错误：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  let itemRe: RegExp;
  try {
    itemRe = new RegExp(itemPat, 'gm');
  } catch (err) {
    return {
      matchedBlock: false,
      options: [],
      error: `定位选项正则错误：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const blockMatch = blockRe.exec(messageText);
  if (!blockMatch) {
    return { matchedBlock: false, options: [], error: null };
  }

  const blockContent = (blockMatch[1] !== undefined ? blockMatch[1] : blockMatch[0]).trim();
  if (!blockContent) {
    return { matchedBlock: true, options: [], error: null };
  }

  const options: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(blockContent)) !== null) {
    const picked = (m[1] !== undefined ? m[1] : m[0]).trim();
    if (picked) {
      options.push(picked);
    }
    if (m[0].length === 0) {
      itemRe.lastIndex++;
    }
  }

  return { matchedBlock: true, options, error: null };
}

export function pickAutoOption(
  options: string[],
  settings: AutoOptionSettings,
  roundZeroBased: number,
  rng: () => number = Math.random,
): { index: number; text: string } | null {
  if (options.length === 0) return null;

  let index = 0;
  if (settings.selectMode === 'fixed') {
    const wanted = Math.max(1, Math.round(settings.fixedIndex || 1)) - 1;
    index = Math.min(options.length - 1, wanted);
  } else if (settings.selectMode === 'cycle') {
    index = Math.abs(roundZeroBased) % options.length;
  } else {
    index = Math.min(options.length - 1, Math.floor(rng() * options.length));
  }

  return { index, text: options[index] };
}
