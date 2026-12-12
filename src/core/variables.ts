/**
 * Safe dot-path reader and lightweight stop-condition evaluator for SillyTavern / MVU variables.
 */

export function readDotPath(root: unknown, path: string): unknown {
  const parts = path
    .trim()
    .split('.')
    .map(p => p.trim())
    .filter(Boolean);
  let cur: any = root;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') {
      return undefined;
    }
    cur = cur[part];
  }
  return cur;
}

export function parseVariablePaths(raw: string): string[] {
  return raw
    .split(/[\n,，]+/)
    .map(s => s.trim())
    .filter(Boolean);
}

export function formatSelectedVariables(
  varRoot: Record<string, unknown> | null,
  pathsRaw: string,
  budgetChars = 4000,
): { text: string; snapshotKey: string; foundCount: number } {
  const paths = parseVariablePaths(pathsRaw);
  if (!varRoot || paths.length === 0) {
    return { text: '', snapshotKey: '', foundCount: 0 };
  }

  const sections: string[] = [];
  const snapParts: string[] = [];
  let foundCount = 0;

  for (const p of paths) {
    const val = readDotPath(varRoot, p);
    snapParts.push(`${p}=${JSON.stringify(val ?? null)}`);
    if (val === undefined) continue;
    foundCount++;
    const rendered = typeof val === 'string' ? val : JSON.stringify(val, null, 2);
    sections.push(`【${p}】\n${rendered}`);
  }

  let text = sections.join('\n\n');
  if (budgetChars > 0 && text.length > budgetChars) {
    text = `${text.slice(0, budgetChars - 1)}…`;
  }

  return {
    text,
    snapshotKey: snapParts.join('|'),
    foundCount,
  };
}

/**
 * Evaluates simple expressions like:
 *   stat_data.事件.雾人新女王.阶段 == 终局
 *   stat_data.事件.雾人新女王.结局 != ""
 *   stat_data.主角.等级 >= 10
 */
export function evaluateVariableCondition(
  varRoot: Record<string, unknown> | null,
  expr: string,
): boolean {
  const trimmed = expr.trim();
  if (!trimmed || !varRoot) return false;

  const match = trimmed.match(/^(.+?)\s*(==|!=|>=|<=|>|<|includes)\s*(.+)$/);
  if (!match) return false;

  const [, rawPath, op, rawExpected] = match;
  const actual = readDotPath(varRoot, rawPath.trim());
  if (actual === undefined) return false;

  const cleanExpected = rawExpected.trim().replace(/^["']|["']$/g, '');

  if (op === 'includes') {
    if (Array.isArray(actual)) return actual.map(String).includes(cleanExpected);
    return String(actual).includes(cleanExpected);
  }

  if (op === '==' || op === '!=') {
    const eq = String(actual) === cleanExpected;
    return op === '==' ? eq : !eq;
  }

  const aNum = Number(actual);
  const bNum = Number(cleanExpected);
  if (!Number.isFinite(aNum) || !Number.isFinite(bNum)) return false;
  if (op === '>=') return aNum >= bNum;
  if (op === '<=') return aNum <= bNum;
  if (op === '>') return aNum > bNum;
  if (op === '<') return aNum < bNum;
  return false;
}
