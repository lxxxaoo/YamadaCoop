import { load as loadYaml } from 'js-yaml';
import {
  normalizeAiContext,
  normalizeAutoOption,
  normalizeChatState,
  normalizeGlobalSettings,
  normalizePromptSkeleton,
  normalizeStopRules,
} from './settings';
import type {
  ActionMode,
  AiContextSettings,
  AutoOptionSettings,
  ChatCoopState,
  GlobalSettings,
  PromptSkeletonSettings,
  StopRulesSettings,
} from './types';

export interface SuiteDefaults {
  actionMode?: ActionMode;
  autoOption?: Partial<AutoOptionSettings>;
  rounds?: number;
  stopRules?: Partial<StopRulesSettings>;
  aiContext?: Partial<AiContextSettings>;
  promptSkeleton?: Partial<PromptSkeletonSettings>;
  interceptAlerts?: boolean;
}

export interface SuiteSendStep {
  type: 'send';
  name?: string;
  text: string;
  repeat?: number;
}

export interface SuiteRunStep {
  type: 'run';
  name?: string;
  actionMode?: ActionMode;
  task?: string;
  rounds?: number;
  stopRules?: Partial<StopRulesSettings>;
  aiContext?: Partial<AiContextSettings>;
  autoOption?: Partial<AutoOptionSettings>;
}

export interface SuiteCheckpointStep {
  type: 'checkpoint';
  id: string;
  name?: string;
}

export interface SuiteBranchDef {
  name: string;
  steps: SuiteStep[];
}

export interface SuiteBranchStep {
  type: 'branch';
  name?: string;
  from: string;
  mode?: 'new_branch' | 'rewind';
  branches: SuiteBranchDef[];
}

export interface SuiteAssertStep {
  type: 'assert';
  name?: string;
  expr?: string;
  replyRegex?: string;
  haltOnFail?: boolean;
}

export type SuiteStep = SuiteSendStep | SuiteRunStep | SuiteCheckpointStep | SuiteBranchStep | SuiteAssertStep;

export interface TestSuiteSpec {
  version?: string;
  name: string;
  description?: string;
  defaults?: SuiteDefaults;
  steps: SuiteStep[];
}

export interface SuiteCheckpointRef {
  id: string;
  chatName: string;
  mesId: number;
}

export interface SuiteAssertionResult {
  name: string;
  passed: boolean;
  detail: string;
}

export type SuiteItemStatus = 'pending' | 'running' | 'pass' | 'fail' | 'error' | 'stopped';

export interface SuiteBranchRunResult {
  id: string;
  name: string;
  status: SuiteItemStatus;
  branchChatName: string | null;
  roundsExecuted: number;
  durationMs: number;
  assertions: SuiteAssertionResult[];
  error: string | null;
}

export interface SuiteSnapshot {
  busy: boolean;
  suiteName: string;
  statusText: string;
  currentPath: string;
  startedAt: number | null;
  finishedAt: number | null;
  checkpoints: Record<string, SuiteCheckpointRef>;
  results: SuiteBranchRunResult[];
}

export interface SuiteParseSummary {
  name: string;
  totalSteps: number;
  checkpointCount: number;
  branchCount: number;
  hasSkeletonOverride: boolean;
}

export interface SuiteParseResult {
  spec: TestSuiteSpec | null;
  summary: SuiteParseSummary | null;
  error: string | null;
}

export const DEFAULT_SUITE_EXAMPLE_YAML = `name: 示例多分支回归剧本
description: 先跑公共前置阶段并打检查点，再自动开原生分支跑 2 条路线
defaults:
  interceptAlerts: true
  aiContext:
    globalRules: "每次回复不超过 100 字，保持冷静调查。"
    includePersona: true
    includeCharCard: true
    includeLoreMeta: true
    contextFilter:
      regexEnabled: true
      regexApplyScope: assistant_only
      regexPattern: "<content>([\\\\s\\\\S]*?)</content>"
      regexFlags: gs
      regexMode: group1
    variablePaths: |
      stat_data.事件.主线任务
steps:
  - type: run
    name: 前置：进入主线事件
    task: "在初始地点触发主线入口事件"
    rounds: 5
    stopRules:
      variableStopExpr: "stat_data.事件.主线任务.阶段 == 第一幕"

  - type: checkpoint
    id: act1_entry

  - type: branch
    from: act1_entry
    mode: new_branch
    branches:
      - name: 路线A_和平结局
        steps:
          - type: run
            task: "始终选择善意调解选项，推进至和平结局"
            rounds: 20
            stopRules:
              enableAiStop: true
              variableStopExpr: "stat_data.事件.主线任务.阶段 == 终局"
          - type: assert
            name: 检查终局变量
            expr: "stat_data.事件.主线任务.阶段 == 终局"

      - name: 路线B_强攻测试
        steps:
          - type: send
            name: 固定触发测试指令
            text: "我直接推开大门查看内部情况。"
            repeat: 2
          - type: assert
            name: 检查回复包含关键描写
            replyRegex: "大门|大厅|走廊"
`;

function validateSteps(steps: unknown, knownCheckpoints: Set<string>, path: string): string | null {
  if (!Array.isArray(steps) || steps.length === 0) {
    return `${path} 必须是非空数组`;
  }

  for (let i = 0; i < steps.length; i++) {
    const raw = steps[i];
    const p = `${path}[${i}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return `${p} 必须是对象`;
    }
    const st = raw as Record<string, unknown>;
    const type = String(st.type ?? '');
    if (type === 'send') {
      if (typeof st.text !== 'string' || !st.text.trim()) {
        return `${p} (send) 缺少非空 text`;
      }
      if (st.repeat !== undefined && (!Number.isFinite(Number(st.repeat)) || Number(st.repeat) < 1)) {
        return `${p} (send) 的 repeat 必须是 >= 1 的数字`;
      }
    } else if (type === 'run') {
      if (st.actionMode !== undefined && st.actionMode !== 'ai' && st.actionMode !== 'option') {
        return `${p} (run) 的 actionMode 仅支持 "ai" 或 "option"`;
      }
    } else if (type === 'checkpoint') {
      if (typeof st.id !== 'string' || !st.id.trim()) {
        return `${p} (checkpoint) 缺少非空 id`;
      }
      knownCheckpoints.add(st.id.trim());
    } else if (type === 'branch') {
      if (typeof st.from !== 'string' || !st.from.trim()) {
        return `${p} (branch) 缺少 from 检查点 id`;
      }
      if (!knownCheckpoints.has(st.from.trim())) {
        return `${p} (branch) 引用的检查点「${st.from}」尚未在前面定义`;
      }
      if (st.mode !== undefined && st.mode !== 'new_branch' && st.mode !== 'rewind') {
        return `${p} (branch) 的 mode 仅支持 "new_branch" 或 "rewind"`;
      }
      if (!Array.isArray(st.branches) || st.branches.length === 0) {
        return `${p} (branch) 必须包含至少一条分支`;
      }
      for (let b = 0; b < st.branches.length; b++) {
        const br = st.branches[b] as Record<string, unknown> | null;
        if (!br || typeof br !== 'object' || typeof br.name !== 'string' || !br.name.trim()) {
          return `${p}.branches[${b}] 缺少分支名称 name`;
        }
        const subErr = validateSteps(br.steps, new Set(knownCheckpoints), `${p}.branches[${b}].steps`);
        if (subErr) return subErr;
      }
    } else if (type === 'assert') {
      const hasExpr = typeof st.expr === 'string' && st.expr.trim().length > 0;
      const hasRe = typeof st.replyRegex === 'string' && st.replyRegex.trim().length > 0;
      if (!hasExpr && !hasRe) {
        return `${p} (assert) 至少需要提供 expr 或 replyRegex 之一`;
      }
    } else {
      return `${p} 的 type「${type}」不受支持（仅支持 send / run / checkpoint / branch / assert）`;
    }
  }
  return null;
}

export function summarizeSuiteSpec(spec: TestSuiteSpec): SuiteParseSummary {
  let totalSteps = 0;
  let checkpointCount = 0;
  let branchCount = 0;

  const walk = (steps: SuiteStep[]) => {
    for (const s of steps) {
      totalSteps++;
      if (s.type === 'checkpoint') checkpointCount++;
      if (s.type === 'branch') {
        branchCount += s.branches.length;
        for (const b of s.branches) walk(b.steps);
      }
    }
  };
  walk(spec.steps);

  return {
    name: spec.name,
    totalSteps,
    checkpointCount,
    branchCount,
    hasSkeletonOverride: Boolean(
      spec.defaults?.promptSkeleton?.systemTemplate || spec.defaults?.promptSkeleton?.turnTemplate,
    ),
  };
}

export function parseSuiteText(rawText: string): SuiteParseResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { spec: null, summary: null, error: '剧本内容为空' };
  }

  let parsed: unknown;
  try {
    parsed = loadYaml(trimmed);
  } catch (err) {
    return {
      spec: null,
      summary: null,
      error: `YAML/JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { spec: null, summary: null, error: '剧本顶层必须是对象（包含 name 和 steps）' };
  }

  const obj = parsed as Record<string, unknown>;
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '未命名剧本';
  const err = validateSteps(obj.steps, new Set<string>(), 'steps');
  if (err) {
    return { spec: null, summary: null, error: err };
  }

  const spec: TestSuiteSpec = {
    version: typeof obj.version === 'string' ? obj.version : '1.0',
    name,
    description: typeof obj.description === 'string' ? obj.description : undefined,
    defaults: obj.defaults && typeof obj.defaults === 'object' ? (obj.defaults as SuiteDefaults) : undefined,
    steps: obj.steps as SuiteStep[],
  };

  return {
    spec,
    summary: summarizeSuiteSpec(spec),
    error: null,
  };
}

/**
 * Computes effective in-memory GlobalSettings & ChatCoopState for a suite run step
 * WITHOUT mutating the user's persisted globalSettings or chatState.
 */
export function mergeSuiteRunConfig(
  baseGlobal: GlobalSettings,
  baseChat: ChatCoopState,
  defaults?: SuiteDefaults,
  step?: Partial<SuiteRunStep>,
): { globalSettings: GlobalSettings; chatState: ChatCoopState } {
  const mergedSkeleton = defaults?.promptSkeleton
    ? normalizePromptSkeleton({
        ...baseGlobal.promptSkeleton,
        ...defaults.promptSkeleton,
      })
    : baseGlobal.promptSkeleton;

  const globalSettings = normalizeGlobalSettings({
    ...baseGlobal,
    promptSkeleton: mergedSkeleton,
  });

  const mergedAiContext = normalizeAiContext({
    ...baseChat.aiContext,
    ...(defaults?.aiContext ?? {}),
    ...(step?.aiContext ?? {}),
    contextFilter: {
      ...baseChat.aiContext.contextFilter,
      ...(defaults?.aiContext?.contextFilter ?? {}),
      ...(step?.aiContext?.contextFilter ?? {}),
    },
    selectedEntries:
      step?.aiContext?.selectedEntries ?? defaults?.aiContext?.selectedEntries ?? baseChat.aiContext.selectedEntries,
  });

  const mergedAutoOption = normalizeAutoOption({
    ...baseChat.autoOption,
    ...(defaults?.autoOption ?? {}),
    ...(step?.autoOption ?? {}),
  });

  const mergedStopRules = normalizeStopRules({
    ...baseChat.stopRules,
    ...(defaults?.stopRules ?? {}),
    ...(step?.stopRules ?? {}),
  });

  const chatState = normalizeChatState({
    ...baseChat,
    actionMode: step?.actionMode ?? defaults?.actionMode ?? baseChat.actionMode,
    task: step?.task ?? baseChat.task,
    rounds: step?.rounds ?? defaults?.rounds ?? baseChat.rounds,
    autoOption: mergedAutoOption,
    stopRules: mergedStopRules,
    aiContext: mergedAiContext,
  });

  return { globalSettings, chatState };
}
