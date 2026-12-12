import { compileContextRegex, filterContextMessages } from './context';
import { buildPlannerMessages, sanitizePlannedAction } from './planner';
import { resolveEffectiveRunConfig } from './settings';
import type {
  ChatCoopState,
  CoopHostAdapter,
  GlobalSettings,
  RunnerSnapshot,
  SelectedEntriesMap,
  WorldbookData,
} from './types';
import { buildSelectedEntriesLore } from './worldbook';

export interface RunRequest {
  manualAction?: string;
  rounds?: number;
  globalSettings: GlobalSettings;
  chatState: ChatCoopState;
}

export type RunnerListener = (snapshot: RunnerSnapshot) => void;

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export class CoopRunner {
  private snapshot: RunnerSnapshot = {
    busy: false,
    phase: 'idle',
    currentRound: 0,
    totalRounds: 0,
    statusText: '就绪',
    lastError: null,
    lastPlannedAction: '',
    matchedStopRegex: false,
  };

  private listeners = new Set<RunnerListener>();
  private abortController: AbortController | null = null;
  private stopRequested = false;

  constructor(private readonly host: CoopHostAdapter) {}

  getSnapshot(): RunnerSnapshot {
    return { ...this.snapshot };
  }

  subscribe(listener: RunnerListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<RunnerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  stop(): void {
    if (!this.snapshot.busy) return;
    this.stopRequested = true;
    this.emit({ phase: 'stopping', statusText: '正在停止…' });
    this.abortController?.abort();
    try {
      this.host.stopGeneration();
    } catch {
      // Best-effort abort
    }
  }

  private async loadBooksForSelection(selectedEntries: SelectedEntriesMap): Promise<WorldbookData[]> {
    const names = Object.keys(selectedEntries).filter(k => selectedEntries[k]?.length > 0);
    if (names.length === 0) return [];
    const results = await Promise.all(
      names.map(async name => {
        try {
          const entries = await this.host.loadWorldbook(name);
          return entries ? { name, entries } : null;
        } catch {
          return null;
        }
      }),
    );
    return results.filter((item): item is WorldbookData => item !== null);
  }

  private async withReplyPreset<T>(presetName: string, fn: () => Promise<T>): Promise<T> {
    if (!presetName || presetName === 'in_use') {
      return fn();
    }
    const previous = this.host.getCurrentPresetName();
    if (previous === presetName) {
      return fn();
    }
    const switched = await this.host.selectPreset(presetName);
    if (!switched) {
      throw new Error(`无法切换到预设「${presetName}」`);
    }
    try {
      return await fn();
    } finally {
      if (previous) {
        await this.host.selectPreset(previous);
      }
    }
  }

  async run(
    request: RunRequest,
  ): Promise<{ completedRounds: number; stopped: boolean; matchedStopRegex: boolean }> {
    if (this.snapshot.busy) {
      return { completedRounds: 0, stopped: false, matchedStopRegex: false };
    }

    const startChar = this.host.getCharacterContext();
    if (!startChar) {
      const msg = '当前没有打开的角色或群聊，无法开始任务。';
      this.emit({ phase: 'error', lastError: msg, statusText: msg });
      throw new Error(msg);
    }

    const effective = resolveEffectiveRunConfig(request.globalSettings, request.chatState);
    const manualText = (request.manualAction ?? '').trim();
    const rawRounds = request.rounds ?? effective.rounds;
    const totalRounds = manualText
      ? 1
      : Math.max(1, Math.min(500, Math.round(Number(rawRounds) || 1)));

    // Validate context regex upfront if enabled
    if (request.globalSettings.contextFilter.regexEnabled && request.globalSettings.contextFilter.regexPattern.trim()) {
      const check = compileContextRegex(
        request.globalSettings.contextFilter.regexPattern,
        request.globalSettings.contextFilter.regexFlags,
      );
      if (check.error) {
        const msg = `上下文提取正则语法错误：${check.error}`;
        this.emit({ phase: 'error', lastError: msg, statusText: msg });
        throw new Error(msg);
      }
    }

    // Validate stop regex upfront if provided
    let stopRe: RegExp | null = null;
    if (effective.stopRegex) {
      const check = compileContextRegex(effective.stopRegex, 'i');
      if (check.error) {
        const msg = `停止条件正则语法错误：${check.error}`;
        this.emit({ phase: 'error', lastError: msg, statusText: msg });
        throw new Error(msg);
      }
      stopRe = check.regex;
    }

    this.stopRequested = false;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    let completedRounds = 0;
    let matchedStopRegex = false;

    this.emit({
      busy: true,
      phase: 'planning',
      currentRound: 0,
      totalRounds,
      lastError: null,
      matchedStopRegex: false,
      statusText: `准备开始（共 ${totalRounds} 轮）…`,
    });

    try {
      const books = await this.loadBooksForSelection(effective.selectedEntries);
      const selectedLore = buildSelectedEntriesLore(
        books,
        effective.selectedEntries,
        request.globalSettings.loreBudgetChars,
      );

      for (let i = 0; i < totalRounds; i++) {
        if (this.stopRequested || signal.aborted) break;

        const currentChar = this.host.getCharacterContext();
        if (!currentChar || currentChar.chatId !== startChar.chatId) {
          throw new Error('检测到当前聊天已切换，已自动中止任务。');
        }

        const roundNum = i + 1;
        const rawRecent = this.host.getRecentMessages(request.globalSettings.contextFilter.historyWindow);
        const filtered = filterContextMessages(rawRecent, request.globalSettings.contextFilter);

        let action = '';
        if (i === 0 && manualText) {
          action = manualText;
          this.emit({
            phase: 'sending_user',
            currentRound: roundNum,
            lastPlannedAction: action,
            statusText: `第 ${roundNum}/${totalRounds} 轮：发送手动行动…`,
          });
        } else {
          this.emit({
            phase: 'planning',
            currentRound: roundNum,
            statusText: `第 ${roundNum}/${totalRounds} 轮：AI 规划玩家行动…`,
          });

          const plannerMessages = buildPlannerMessages({
            character: currentChar,
            filteredMessages: filtered.messages,
            task: effective.task,
            loreText: selectedLore.text,
            round: roundNum,
            totalRounds,
            templates: request.globalSettings.promptTemplates,
          });

          const rawPlan = await this.host.generatePlan(plannerMessages, request.globalSettings, signal);
          if (this.stopRequested || signal.aborted) break;

          action = sanitizePlannedAction(rawPlan, currentChar.userName);
          if (!action) {
            throw new Error('AI 未生成有效的玩家行动，请检查 API 或 Prompt 配置。');
          }

          this.emit({
            phase: 'sending_user',
            currentRound: roundNum,
            lastPlannedAction: action,
            statusText: `第 ${roundNum}/${totalRounds} 轮：发送玩家行动…`,
          });
        }

        if (this.stopRequested || signal.aborted) break;

        this.emit({
          phase: 'waiting_reply',
          currentRound: roundNum,
          statusText: `第 ${roundNum}/${totalRounds} 轮：等待角色回复…`,
        });

        await this.withReplyPreset(request.globalSettings.replyPreset, () =>
          this.host.sendUserMessageAndWaitReply(action, signal),
        );

        completedRounds = roundNum;

        // Check stop-on-regex against the latest assistant message
        if (stopRe && !this.stopRequested && !signal.aborted) {
          const latest = this.host.getRecentMessages(4);
          const lastAssistant = [...latest].reverse().find(m => m.role === 'assistant');
          if (lastAssistant && stopRe.test(lastAssistant.message)) {
            matchedStopRegex = true;
            break;
          }
        }

        // Optional cooldown between rounds
        if (
          i + 1 < totalRounds &&
          request.globalSettings.roundDelaySec > 0 &&
          !this.stopRequested &&
          !signal.aborted
        ) {
          this.emit({
            phase: 'cooldown',
            currentRound: roundNum,
            statusText: `第 ${roundNum}/${totalRounds} 轮完成，等待 ${request.globalSettings.roundDelaySec}s…`,
          });
          await abortableSleep(request.globalSettings.roundDelaySec * 1000, signal);
        }
      }

      const stopped = this.stopRequested || signal.aborted;
      const doneStatus = matchedStopRegex
        ? `已命中停止条件（完成 ${completedRounds}/${totalRounds} 轮）`
        : stopped
          ? `已手动停止（完成 ${completedRounds}/${totalRounds} 轮）`
          : `任务完成（共 ${completedRounds} 轮）`;

      this.emit({
        busy: false,
        phase: 'idle',
        matchedStopRegex,
        statusText: doneStatus,
      });
      return { completedRounds, stopped, matchedStopRegex };
    } catch (err) {
      const stopped = this.stopRequested || signal.aborted;
      if (stopped) {
        this.emit({
          busy: false,
          phase: 'idle',
          statusText: `已手动停止（完成 ${completedRounds}/${totalRounds} 轮）`,
        });
        return { completedRounds, stopped: true, matchedStopRegex: false };
      }
      const message = err instanceof Error ? err.message : String(err);
      this.emit({
        busy: false,
        phase: 'error',
        lastError: message,
        statusText: `出错：${message}`,
      });
      throw err;
    } finally {
      this.abortController = null;
      this.stopRequested = false;
    }
  }
}
