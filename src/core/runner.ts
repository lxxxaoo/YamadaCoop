import { compileContextRegex, filterContextMessages } from './context';
import { extractAutoOptions, pickAutoOption } from './options';
import { buildPlannerMessages, parseAiStopSignal, sanitizePlannedAction } from './planner';
import { resolveEffectiveRunConfig } from './settings';
import type {
  ChatCoopState,
  CoopHostAdapter,
  DryRunResult,
  GlobalSettings,
  LogLevel,
  RunnerLogEntry,
  RunnerSnapshot,
  SelectedEntriesMap,
  WorldbookData,
} from './types';
import { evaluateVariableCondition, formatSelectedVariables } from './variables';
import { buildSelectedEntriesLore } from './worldbook';

export interface RunRequest {
  manualAction?: string;
  rounds?: number;
  globalSettings: GlobalSettings;
  chatState: ChatCoopState;
  /** Optional live config reader so mid-run edits to task/stop conditions apply on the next round */
  getLatestConfig?: () => { globalSettings: GlobalSettings; chatState: ChatCoopState };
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

function estimateTokens(text: string): number {
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else nonAscii++;
  }
  return Math.ceil(ascii / 4 + nonAscii / 1.5);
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
    startedAt: null,
    finishedAt: null,
    avgRoundMs: null,
  };

  private listeners = new Set<RunnerListener>();
  private logListeners = new Set<(logs: RunnerLogEntry[]) => void>();
  private logs: RunnerLogEntry[] = [];
  private abortController: AbortController | null = null;
  private stopRequested = false;

  constructor(private readonly host: CoopHostAdapter) {}

  getSnapshot(): RunnerSnapshot {
    return { ...this.snapshot };
  }

  getLogs(): RunnerLogEntry[] {
    return [...this.logs];
  }

  clearLogs(): void {
    this.logs = [];
    for (const cb of this.logListeners) cb([]);
  }

  subscribeLogs(listener: (logs: RunnerLogEntry[]) => void): () => void {
    this.logListeners.add(listener);
    listener(this.getLogs());
    return () => {
      this.logListeners.delete(listener);
    };
  }

  private pushLog(level: LogLevel, round: number, message: string, durationMs?: number): void {
    const entry: RunnerLogEntry = {
      timestamp: Date.now(),
      level,
      round,
      message,
      durationMs,
    };
    this.logs.push(entry);
    if (this.logs.length > 500) {
      this.logs = this.logs.slice(-500);
    }
    const copy = this.getLogs();
    for (const cb of this.logListeners) cb(copy);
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

  async buildDryRun(request: RunRequest): Promise<DryRunResult> {
    const charCtx = this.host.getCharacterContext() ?? {
      chatId: 'preview',
      characterName: '当前角色',
      userName: '玩家',
      personaDescription: '',
      description: '',
      personality: '',
      scenario: '',
    };

    const effective = resolveEffectiveRunConfig(request.globalSettings, request.chatState);
    const totalRounds = Math.max(1, Math.min(500, Math.round(Number(request.rounds ?? effective.rounds) || 1)));
    const rawRecent = this.host.getRecentMessages(request.globalSettings.contextFilter.historyWindow);
    const filtered = filterContextMessages(rawRecent, request.globalSettings.contextFilter);

    const books = await this.loadBooksForSelection(effective.selectedEntries);
    const selectedLore = buildSelectedEntriesLore(
      books,
      effective.selectedEntries,
      request.globalSettings.loreBudgetChars,
    );

    const latestVars = this.host.getLatestVariables();
    const varsFormatted = formatSelectedVariables(latestVars, request.globalSettings.variablePaths);

    const messages = buildPlannerMessages({
      character: charCtx,
      filteredMessages: filtered.messages,
      task: effective.task,
      loreText: selectedLore.text,
      variablesText: varsFormatted.text,
      enableAiStop: request.globalSettings.enableAiStop,
      round: 1,
      totalRounds,
      templates: request.globalSettings.promptTemplates,
    });

    const fullText = messages.map(m => m.content).join('\n');
    return {
      messages,
      totalChars: fullText.length,
      estimatedTokens: estimateTokens(fullText),
      keptMessages: filtered.keptCount,
      skippedMessages: filtered.skippedCount,
      selectedEntriesCount: selectedLore.selectedCount,
      variablesFoundCount: varsFormatted.foundCount,
      regexError: filtered.regexError,
    };
  }

  async run(
    request: RunRequest,
  ): Promise<{
    completedRounds: number;
    stopped: boolean;
    matchedStopRegex: boolean;
    stoppedByAi: boolean;
    stopReason?: string;
  }> {
    if (this.snapshot.busy) {
      return { completedRounds: 0, stopped: false, matchedStopRegex: false, stoppedByAi: false };
    }

    const startChar = this.host.getCharacterContext();
    if (!startChar) {
      const msg = '当前没有打开的角色或群聊，无法开始任务。';
      this.emit({ phase: 'error', lastError: msg, statusText: msg });
      throw new Error(msg);
    }

    const initialEffective = resolveEffectiveRunConfig(request.globalSettings, request.chatState);
    const manualText = (request.manualAction ?? '').trim();
    const rawRounds = request.rounds ?? initialEffective.rounds;
    const totalRounds = manualText
      ? 1
      : Math.max(1, Math.min(500, Math.round(Number(rawRounds) || 1)));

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

    if (initialEffective.stopRegex) {
      const check = compileContextRegex(initialEffective.stopRegex, 'i');
      if (check.error) {
        const msg = `停止条件正则语法错误：${check.error}`;
        this.emit({ phase: 'error', lastError: msg, statusText: msg });
        throw new Error(msg);
      }
    }

    this.stopRequested = false;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    let completedRounds = 0;
    let matchedStopRegex = false;
    let stoppedByAi = false;
    let stopReason = '';
    let prevVarSnap = formatSelectedVariables(
      this.host.getLatestVariables(),
      request.globalSettings.variablePaths,
    ).snapshotKey;
    let unchangedStreak = 0;

    const runStartedAt = Date.now();
    const roundDurations: number[] = [];

    this.emit({
      busy: true,
      phase: 'planning',
      currentRound: 0,
      totalRounds,
      lastError: null,
      matchedStopRegex: false,
      startedAt: runStartedAt,
      finishedAt: null,
      avgRoundMs: null,
      statusText: `准备开始（共 ${totalRounds} 轮）…`,
    });
    this.pushLog(
      'info',
      0,
      `开始任务：目标 ${totalRounds} 轮${initialEffective.task ? ` · ${initialEffective.task.slice(0, 60)}` : ''}`,
    );

    try {
      const books = await this.loadBooksForSelection(initialEffective.selectedEntries);
      const selectedLore = buildSelectedEntriesLore(
        books,
        initialEffective.selectedEntries,
        request.globalSettings.loreBudgetChars,
      );

      for (let i = 0; i < totalRounds; i++) {
        if (this.stopRequested || signal.aborted) break;

        const currentChar = this.host.getCharacterContext();
        if (!currentChar || currentChar.chatId !== startChar.chatId) {
          throw new Error('检测到当前聊天已切换，已自动中止任务。');
        }

        // Re-read live config each round so mid-run edits to task / stop conditions apply immediately
        const live = request.getLatestConfig ? request.getLatestConfig() : request;
        const liveGlobal = live.globalSettings;
        const liveChat = live.chatState;
        const effective = resolveEffectiveRunConfig(liveGlobal, liveChat);
        const stopRe = effective.stopRegex ? compileContextRegex(effective.stopRegex, 'i').regex : null;

        const roundNum = i + 1;
        const roundStartAt = Date.now();
        const rawRecent = this.host.getRecentMessages(liveGlobal.contextFilter.historyWindow);
        const filtered = filterContextMessages(rawRecent, liveGlobal.contextFilter);
        const varsBefore = formatSelectedVariables(
          this.host.getLatestVariables(),
          liveGlobal.variablePaths,
        );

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
          // Optional: Direct Option Picker — skip Planner AI if latest assistant message has matching options!
          let pickedDirectly = false;
          if (liveGlobal.autoOption.enabled) {
            const lastAssistant = [...rawRecent].reverse().find(m => m.role === 'assistant');
            if (lastAssistant) {
              const extracted = extractAutoOptions(lastAssistant.message, liveGlobal.autoOption);
              if (extracted.error) {
                throw new Error(extracted.error);
              }
              const chosen = pickAutoOption(extracted.options, liveGlobal.autoOption, i);
              if (chosen) {
                action = chosen.text;
                pickedDirectly = true;
                this.pushLog(
                  'info',
                  roundNum,
                  `[直选选项 #${chosen.index + 1}/${extracted.options.length}，跳过 AI] ${action.slice(0, 80)}${action.length > 80 ? '…' : ''}`,
                );
                this.emit({
                  phase: 'sending_user',
                  currentRound: roundNum,
                  lastPlannedAction: action,
                  statusText: `第 ${roundNum}/${totalRounds} 轮：直选选项 #${chosen.index + 1}…`,
                });
              } else {
                this.pushLog('info', roundNum, '未匹配到可选选项，回退至玩家 AI 生成');
              }
            }
          }

          if (!pickedDirectly) {
            const plannerMessages = buildPlannerMessages({
              character: currentChar,
              filteredMessages: filtered.messages,
              task: effective.task,
              loreText: selectedLore.text,
              variablesText: varsBefore.text,
              enableAiStop: liveGlobal.enableAiStop,
              round: roundNum,
              totalRounds,
              templates: liveGlobal.promptTemplates,
            });

            const maxAttempts = 1 + Math.max(0, Math.min(10, liveGlobal.maxRetries));
            const retryMs = Math.max(1, liveGlobal.retryDelaySec || 3) * 1000;
            let rawPlan = '';
            let lastErr: unknown = null;
            const planStartAt = Date.now();

            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
              if (this.stopRequested || signal.aborted) break;
              this.emit({
                phase: 'planning',
                currentRound: roundNum,
                statusText:
                  attempt === 1
                    ? `第 ${roundNum}/${totalRounds} 轮：生成玩家回复…`
                    : `第 ${roundNum}/${totalRounds} 轮：重试生成玩家回复 (${attempt}/${maxAttempts})…`,
              });
              try {
                rawPlan = await this.host.generatePlan(plannerMessages, liveGlobal, signal);
                const checkStop = liveGlobal.enableAiStop && parseAiStopSignal(rawPlan).shouldStop;
                if (!checkStop && !sanitizePlannedAction(rawPlan, currentChar.userName)) {
                  throw new Error('AI 返回了空的玩家行动');
                }
                lastErr = null;
                break;
              } catch (err) {
                lastErr = err;
                this.pushLog(
                  'warn',
                  roundNum,
                  `玩家回复生成失败 (${attempt}/${maxAttempts})：${err instanceof Error ? err.message : String(err)}${attempt < maxAttempts ? `，${liveGlobal.retryDelaySec}s 后重试` : ''}`,
                );
                if (this.stopRequested || signal.aborted || attempt >= maxAttempts) {
                  break;
                }
                await abortableSleep(retryMs, signal);
              }
            }

            if (this.stopRequested || signal.aborted) break;
            if (lastErr) throw lastErr;
            const planMs = Date.now() - planStartAt;

            // Check AI self-stop signal BEFORE sending any user message!
            if (liveGlobal.enableAiStop) {
              const aiStop = parseAiStopSignal(rawPlan);
              if (aiStop.shouldStop) {
                stoppedByAi = true;
                matchedStopRegex = true;
                stopReason = `AI 判定停止：${aiStop.reason}`;
                this.pushLog('success', roundNum, stopReason, planMs);
                break;
              }
            }

            action = sanitizePlannedAction(rawPlan, currentChar.userName);
            if (!action) {
              throw new Error('AI 未生成有效的玩家行动，请检查 API 或 Prompt 配置。');
            }
            this.pushLog('info', roundNum, `玩家行动：${action.slice(0, 80)}${action.length > 80 ? '…' : ''}`, planMs);

            this.emit({
              phase: 'sending_user',
              currentRound: roundNum,
              lastPlannedAction: action,
              statusText: `第 ${roundNum}/${totalRounds} 轮：发送玩家行动…`,
            });
          }
        }

        if (this.stopRequested || signal.aborted) break;

        const replyMaxAttempts = 1 + Math.max(0, Math.min(10, liveGlobal.maxRetries));
        const replyRetryMs = Math.max(1, liveGlobal.retryDelaySec || 3) * 1000;
        const replyStartAt = Date.now();
        let waitedMvuFlag = false;
        let replyErr: unknown = null;

        for (let attempt = 1; attempt <= replyMaxAttempts; attempt++) {
          if (this.stopRequested || signal.aborted) break;
          this.emit({
            phase: 'waiting_reply',
            currentRound: roundNum,
            statusText:
              attempt === 1
                ? `第 ${roundNum}/${totalRounds} 轮：等待角色回复…`
                : `第 ${roundNum}/${totalRounds} 轮：重试角色回复 (${attempt}/${replyMaxAttempts})…`,
          });
          try {
            await this.host.sendUserMessageAndWaitReply(action, signal, {
              waitForMvu: liveGlobal.waitForMvu,
              mvuWaitTimeoutSec: liveGlobal.mvuWaitTimeoutSec,
              retryReplyOnly: attempt > 1,
              onWaitingMvu: () => {
                waitedMvuFlag = true;
                this.emit({
                  phase: 'waiting_mvu',
                  currentRound: roundNum,
                  statusText: `第 ${roundNum}/${totalRounds} 轮：等待异步 MVU 变量更新…`,
                });
              },
            });
            replyErr = null;
            break;
          } catch (err) {
            replyErr = err;
            this.pushLog(
              'warn',
              roundNum,
              `角色回复失败 (${attempt}/${replyMaxAttempts})：${err instanceof Error ? err.message : String(err)}${attempt < replyMaxAttempts ? `，${liveGlobal.retryDelaySec}s 后重试` : ''}`,
            );
            if (this.stopRequested || signal.aborted || attempt >= replyMaxAttempts) {
              break;
            }
            await abortableSleep(replyRetryMs, signal);
          }
        }

        if (this.stopRequested || signal.aborted) break;
        if (replyErr) throw replyErr;

        completedRounds = roundNum;
        const roundMs = Date.now() - roundStartAt;
        const replyMs = Date.now() - replyStartAt;
        roundDurations.push(roundMs);
        const avgRoundMs = Math.round(roundDurations.reduce((a, b) => a + b, 0) / roundDurations.length);
        this.emit({ avgRoundMs });
        this.pushLog(
          'info',
          roundNum,
          `第 ${roundNum} 轮完成（角色回复${waitedMvuFlag ? '+MVU' : ''} ${(replyMs / 1000).toFixed(1)}s）`,
          roundMs,
        );

        if (!this.stopRequested && !signal.aborted) {
          // 1. Check text stop regex against EXTRACTED assistant text (so <thinking> won't false-trigger!)
          if (stopRe) {
            const latestRaw = this.host.getRecentMessages(4);
            const latestFiltered = filterContextMessages(latestRaw, {
              ...liveGlobal.contextFilter,
              roleFilter: 'assistant_only',
            });
            const lastAssistant = latestFiltered.messages.at(-1);
            if (lastAssistant && stopRe.test(lastAssistant.message)) {
              matchedStopRegex = true;
              stopReason = '命中回复停止正则';
              break;
            }
          }

          // 2. Check MVU variable stop expression
          const latestVars = this.host.getLatestVariables();
          if (
            liveGlobal.variableStopExpr.trim() &&
            evaluateVariableCondition(latestVars, liveGlobal.variableStopExpr)
          ) {
            matchedStopRegex = true;
            stopReason = '命中变量停止条件';
            break;
          }

          // 3. Check variable stall detection
          if (liveGlobal.stallLimitRounds > 0 && liveGlobal.variablePaths.trim()) {
            const afterSnap = formatSelectedVariables(latestVars, liveGlobal.variablePaths).snapshotKey;
            if (afterSnap && afterSnap === prevVarSnap) {
              unchangedStreak++;
              if (unchangedStreak >= liveGlobal.stallLimitRounds) {
                matchedStopRegex = true;
                stopReason = `监测变量连续 ${unchangedStreak} 轮无变化，已自动暂停`;
                break;
              }
            } else {
              unchangedStreak = 0;
              prevVarSnap = afterSnap;
            }
          }
        }

        if (
          i + 1 < totalRounds &&
          liveGlobal.roundDelaySec > 0 &&
          !this.stopRequested &&
          !signal.aborted
        ) {
          this.emit({
            phase: 'cooldown',
            currentRound: roundNum,
            statusText: `第 ${roundNum}/${totalRounds} 轮完成，等待 ${liveGlobal.roundDelaySec}s…`,
          });
          await abortableSleep(liveGlobal.roundDelaySec * 1000, signal);
        }
      }

      const stopped = this.stopRequested || signal.aborted;
      const totalElapsedMs = Date.now() - runStartedAt;
      const doneStatus = matchedStopRegex
        ? `${stopReason || '已命中停止条件'}（完成 ${completedRounds}/${totalRounds} 轮）`
        : stopped
          ? `已手动停止（完成 ${completedRounds}/${totalRounds} 轮）`
          : `任务完成（共 ${completedRounds} 轮）`;

      this.pushLog(matchedStopRegex || !stopped ? 'success' : 'warn', completedRounds, doneStatus, totalElapsedMs);
      this.emit({
        busy: false,
        phase: 'idle',
        matchedStopRegex,
        finishedAt: Date.now(),
        statusText: doneStatus,
      });
      return { completedRounds, stopped, matchedStopRegex, stoppedByAi, stopReason };
    } catch (err) {
      const stopped = this.stopRequested || signal.aborted;
      if (stopped) {
        this.pushLog('warn', completedRounds, `已手动停止（完成 ${completedRounds}/${totalRounds} 轮）`, Date.now() - runStartedAt);
        this.emit({
          busy: false,
          phase: 'idle',
          finishedAt: Date.now(),
          statusText: `已手动停止（完成 ${completedRounds}/${totalRounds} 轮）`,
        });
        return { completedRounds, stopped: true, matchedStopRegex: false, stoppedByAi: false };
      }
      const message = err instanceof Error ? err.message : String(err);
      this.pushLog('error', completedRounds, `出错：${message}`, Date.now() - runStartedAt);
      this.emit({
        busy: false,
        phase: 'error',
        lastError: message,
        finishedAt: Date.now(),
        statusText: `出错：${message}`,
      });
      throw err;
    } finally {
      this.abortController = null;
      this.stopRequested = false;
    }
  }
}
