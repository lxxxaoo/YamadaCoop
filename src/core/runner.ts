import { buildPlannerMessages, buildReplyInjection, sanitizePlannedAction } from './planner';
import { resolveEffectiveConfig } from './settings';
import type {
  ChatCoopState,
  CoopHostAdapter,
  GlobalSettings,
  RunnerSnapshot,
  WorldbookData,
} from './types';
import { buildWorldbookLore } from './worldbook';

export interface RunRequest {
  manualAction?: string;
  rounds: number;
  globalSettings: GlobalSettings;
  chatState: ChatCoopState;
}

export type RunnerListener = (snapshot: RunnerSnapshot) => void;

export class CoopRunner {
  private snapshot: RunnerSnapshot = {
    busy: false,
    phase: 'idle',
    currentRound: 0,
    totalRounds: 0,
    statusText: '就绪',
    lastError: null,
    lastPlannedAction: '',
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

  private async loadSelectedWorldbooks(names: string[]): Promise<WorldbookData[]> {
    if (names.length === 0) return [];
    const results = await Promise.all(
      names.map(async name => {
        try {
          const entries = await this.host.loadWorldbook(name);
          return entries ? { name, entries } : null;
        } catch {
          // Single missing/renamed worldbook should not crash the whole run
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

  async run(request: RunRequest): Promise<{ completedRounds: number; stopped: boolean }> {
    if (this.snapshot.busy) {
      return { completedRounds: 0, stopped: false };
    }

    const startChar = this.host.getCharacterContext();
    if (!startChar) {
      const msg = '当前没有打开的角色或群聊，无法开始陪玩。';
      this.emit({ phase: 'error', lastError: msg, statusText: msg });
      throw new Error(msg);
    }

    const manualText = (request.manualAction ?? '').trim();
    const totalRounds = manualText
      ? 1
      : Math.max(1, Math.min(50, Math.round(Number(request.rounds) || 1)));

    const effective = resolveEffectiveConfig(request.globalSettings, request.chatState);
    this.stopRequested = false;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    let completedRounds = 0;

    this.emit({
      busy: true,
      phase: 'planning',
      currentRound: 0,
      totalRounds,
      lastError: null,
      statusText: `准备开始（共 ${totalRounds} 楼）…`,
    });

    try {
      const books = await this.loadSelectedWorldbooks(effective.worldbooks);

      for (let i = 0; i < totalRounds; i++) {
        if (this.stopRequested || signal.aborted) break;

        const currentChar = this.host.getCharacterContext();
        if (!currentChar || currentChar.chatId !== startChar.chatId) {
          throw new Error('检测到当前聊天已切换，已自动中止陪玩。');
        }

        const roundNum = i + 1;
        const recent = this.host.getRecentMessages(request.globalSettings.historyWindow);
        const baseScanText = recent.map(m => m.message).join('\n');

        let action = '';
        if (i === 0 && manualText) {
          action = manualText;
          this.emit({
            phase: 'sending_user',
            currentRound: roundNum,
            lastPlannedAction: action,
            statusText: `第 ${roundNum}/${totalRounds} 楼：发送手动行动…`,
          });
        } else {
          this.emit({
            phase: 'planning',
            currentRound: roundNum,
            statusText: `第 ${roundNum}/${totalRounds} 楼：规划玩家行动…`,
          });
          const planLore = buildWorldbookLore(books, baseScanText, request.globalSettings.loreBudgetChars);
          const plannerMessages = buildPlannerMessages({
            character: currentChar,
            recentMessages: recent,
            direction: effective.direction,
            playerStyle: effective.playerStyle,
            loreText: planLore.text,
          });
          const rawPlan = await this.host.generatePlan(plannerMessages, request.globalSettings, signal);
          if (this.stopRequested || signal.aborted) break;

          action = sanitizePlannedAction(rawPlan, currentChar.userName);
          if (!action) {
            throw new Error('AI 未生成有效的玩家行动，请检查模型配置或重试。');
          }
          this.emit({
            phase: 'sending_user',
            currentRound: roundNum,
            lastPlannedAction: action,
            statusText: `第 ${roundNum}/${totalRounds} 楼：发送玩家行动…`,
          });
        }

        if (this.stopRequested || signal.aborted) break;

        // Re-scan independent worldbooks WITH the newly planned player action!
        const replyLore = buildWorldbookLore(
          books,
          `${baseScanText}\n${action}`,
          request.globalSettings.loreBudgetChars,
        );
        const replyInjection = buildReplyInjection(effective.direction, replyLore.text);

        this.emit({
          phase: 'waiting_reply',
          currentRound: roundNum,
          statusText: `第 ${roundNum}/${totalRounds} 楼：等待角色回复…`,
        });

        try {
          if (replyInjection) {
            this.host.setTemporaryPrompt(replyInjection);
          } else {
            this.host.clearTemporaryPrompt();
          }

          await this.withReplyPreset(request.globalSettings.replyPreset, () =>
            this.host.sendUserMessageAndWaitReply(action, signal),
          );
        } finally {
          this.host.clearTemporaryPrompt();
        }

        completedRounds = roundNum;
      }

      const stopped = this.stopRequested || signal.aborted;
      this.emit({
        busy: false,
        phase: 'idle',
        statusText: stopped
          ? `已停止（已完成 ${completedRounds}/${totalRounds} 楼）`
          : `已完成 ${completedRounds} 楼`,
      });
      return { completedRounds, stopped };
    } catch (err) {
      const stopped = this.stopRequested || signal.aborted;
      if (stopped) {
        this.emit({
          busy: false,
          phase: 'idle',
          statusText: `已停止（已完成 ${completedRounds}/${totalRounds} 楼）`,
        });
        return { completedRounds, stopped: true };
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
