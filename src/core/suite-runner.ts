import { compileContextRegex } from './context';
import type { CoopRunner } from './runner';
import {
  mergeSuiteRunConfig,
  type SuiteAssertionResult,
  type SuiteBranchRunResult,
  type SuiteCheckpointRef,
  type SuiteSnapshot,
  type SuiteStep,
  type TestSuiteSpec,
} from './suite';
import type { ChatCoopState, CoopHostAdapter, GlobalSettings } from './types';
import { evaluateVariableCondition } from './variables';

export type SuiteListener = (snapshot: SuiteSnapshot) => void;

export interface SuiteRunRequest {
  spec: TestSuiteSpec;
  globalSettings: GlobalSettings;
  chatState: ChatCoopState;
  interceptAlerts?: boolean;
}

export class SuiteRunner {
  private snapshot: SuiteSnapshot = {
    busy: false,
    suiteName: '',
    statusText: '就绪',
    currentPath: '',
    startedAt: null,
    finishedAt: null,
    checkpoints: {},
    results: [],
  };

  private listeners = new Set<SuiteListener>();
  private stopRequested = false;

  constructor(
    private readonly host: CoopHostAdapter,
    private readonly coopRunner: CoopRunner,
  ) {}

  getSnapshot(): SuiteSnapshot {
    return {
      ...this.snapshot,
      checkpoints: { ...this.snapshot.checkpoints },
      results: this.snapshot.results.map(r => ({ ...r, assertions: [...r.assertions] })),
    };
  }

  subscribe(listener: SuiteListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<SuiteSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    const snap = this.getSnapshot();
    for (const cb of this.listeners) cb(snap);
  }

  stop(): void {
    if (!this.snapshot.busy) return;
    this.stopRequested = true;
    this.emit({ statusText: '正在停止剧本…' });
    this.coopRunner.stop();
  }

  async run(request: SuiteRunRequest): Promise<SuiteSnapshot> {
    if (this.snapshot.busy || this.coopRunner.getSnapshot().busy) {
      throw new Error('当前已有运行中的任务或剧本，请先停止后再启动。');
    }

    const { spec, globalSettings, chatState } = request;
    const interceptAlerts = request.interceptAlerts ?? spec.defaults?.interceptAlerts ?? true;
    const startedAt = Date.now();
    this.stopRequested = false;

    const checkpoints: Record<string, SuiteCheckpointRef> = {};
    const results: SuiteBranchRunResult[] = [];

    const updateResults = () => {
      this.emit({
        checkpoints: { ...checkpoints },
        results: results.map(r => ({ ...r, assertions: [...r.assertions] })),
      });
    };

    this.emit({
      busy: true,
      suiteName: spec.name,
      statusText: `开始执行剧本：${spec.name}`,
      currentPath: spec.name,
      startedAt,
      finishedAt: null,
      checkpoints: {},
      results: [],
    });
    this.coopRunner.appendExternalLog('info', `[剧本] 开始执行「${spec.name}」`);

    const restoreAlerts =
      interceptAlerts && this.host.installAlertInterceptor
        ? this.host.installAlertInterceptor(msg => {
            this.coopRunner.appendExternalLog('warn', `[剧本拦截 alert] ${msg}`);
          })
        : () => {};

    const rootItem: SuiteBranchRunResult = {
      id: 'root',
      name: `${spec.name}（主干）`,
      status: 'running',
      branchChatName: this.host.getCurrentChatInfo?.()?.chatId ?? null,
      roundsExecuted: 0,
      durationMs: 0,
      assertions: [],
      error: null,
    };
    results.push(rootItem);
    updateResults();

    const rootStart = Date.now();
    try {
      await this.executeSteps(spec.steps, {
        spec,
        baseGlobal: globalSettings,
        baseChat: chatState,
        checkpoints,
        results,
        activeResult: rootItem,
        updateResults,
        pathPrefix: spec.name,
      });

      rootItem.durationMs = Date.now() - rootStart;
      if (this.stopRequested) {
        rootItem.status = 'stopped';
      } else if (rootItem.assertions.some(a => !a.passed)) {
        rootItem.status = 'fail';
      } else {
        rootItem.status = 'pass';
      }
      updateResults();

      const totalMs = Date.now() - startedAt;
      const failCount = results.filter(r => r.status === 'fail' || r.status === 'error').length;
      const doneMsg = this.stopRequested
        ? '剧本已手动停止'
        : failCount > 0
          ? `剧本执行完毕（${failCount} 项未通过/出错）`
          : `剧本全部通过（共 ${results.length} 个阶段/分支）`;

      this.coopRunner.appendExternalLog(failCount > 0 ? 'warn' : 'success', `[剧本] ${doneMsg}`, totalMs);
      this.emit({
        busy: false,
        statusText: doneMsg,
        finishedAt: Date.now(),
      });
      return this.getSnapshot();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      rootItem.durationMs = Date.now() - rootStart;
      rootItem.status = this.stopRequested ? 'stopped' : 'error';
      rootItem.error = msg;
      updateResults();

      this.coopRunner.appendExternalLog('error', `[剧本] 执行出错：${msg}`, Date.now() - startedAt);
      this.emit({
        busy: false,
        statusText: `剧本出错：${msg}`,
        finishedAt: Date.now(),
      });
      throw err;
    } finally {
      restoreAlerts();
      this.stopRequested = false;
    }
  }

  private async executeSteps(
    steps: SuiteStep[],
    ctx: {
      spec: TestSuiteSpec;
      baseGlobal: GlobalSettings;
      baseChat: ChatCoopState;
      checkpoints: Record<string, SuiteCheckpointRef>;
      results: SuiteBranchRunResult[];
      activeResult: SuiteBranchRunResult;
      updateResults: () => void;
      pathPrefix: string;
    },
  ): Promise<void> {
    for (let i = 0; i < steps.length; i++) {
      if (this.stopRequested) break;
      const step = steps[i];
      const stepLabel = step.name || `${step.type}#${i + 1}`;
      const curPath = `${ctx.pathPrefix} / ${stepLabel}`;
      this.emit({ currentPath: curPath, statusText: `执行中：${curPath}` });

      if (step.type === 'send') {
        const repeat = Math.max(1, Math.round(Number(step.repeat) || 1));
        const cfg = mergeSuiteRunConfig(ctx.baseGlobal, ctx.baseChat, ctx.spec.defaults);
        for (let r = 0; r < repeat; r++) {
          if (this.stopRequested) break;
          this.coopRunner.appendExternalLog(
            'info',
            `[剧本 send ${r + 1}/${repeat}] ${step.text.slice(0, 80)}${step.text.length > 80 ? '…' : ''}`,
          );
          const res = await this.coopRunner.run({
            manualAction: step.text,
            rounds: 1,
            globalSettings: cfg.globalSettings,
            chatState: cfg.chatState,
          });
          ctx.activeResult.roundsExecuted += res.completedRounds;
          ctx.updateResults();
        }
      } else if (step.type === 'run') {
        const cfg = mergeSuiteRunConfig(ctx.baseGlobal, ctx.baseChat, ctx.spec.defaults, step);
        this.coopRunner.appendExternalLog('info', `[剧本 run] ${stepLabel}（最多 ${cfg.chatState.rounds} 轮）`);
        const res = await this.coopRunner.run({
          rounds: cfg.chatState.rounds,
          globalSettings: cfg.globalSettings,
          chatState: cfg.chatState,
        });
        ctx.activeResult.roundsExecuted += res.completedRounds;
        ctx.updateResults();
      } else if (step.type === 'checkpoint') {
        const info = this.host.getCurrentChatInfo?.();
        if (!info || info.lastMessageId < 0) {
          throw new Error(`无法记录检查点「${step.id}」：当前聊天为空或宿主不支持获取楼层信息。`);
        }
        ctx.checkpoints[step.id] = {
          id: step.id,
          chatName: info.chatId,
          mesId: info.lastMessageId,
        };
        this.coopRunner.appendExternalLog(
          'success',
          `[剧本 checkpoint] 已记录「${step.id}」@ ${info.chatId} #${info.lastMessageId}`,
        );
        ctx.updateResults();
      } else if (step.type === 'assert') {
        const assertion = this.evaluateAssertion(step.name || `断言 #${i + 1}`, step.expr, step.replyRegex);
        ctx.activeResult.assertions.push(assertion);
        this.coopRunner.appendExternalLog(
          assertion.passed ? 'success' : 'error',
          `[剧本 assert] ${assertion.passed ? 'PASS' : 'FAIL'} · ${assertion.name}：${assertion.detail}`,
        );
        ctx.updateResults();
        if (!assertion.passed && step.haltOnFail) {
          throw new Error(`断言失败：${assertion.name}（${assertion.detail}）`);
        }
      } else if (step.type === 'branch') {
        const cp = ctx.checkpoints[step.from];
        if (!cp) {
          throw new Error(`分支步骤引用了不存在的检查点「${step.from}」`);
        }
        const mode = step.mode ?? 'new_branch';

        for (let b = 0; b < step.branches.length; b++) {
          if (this.stopRequested) break;
          const br = step.branches[b];
          const brResult: SuiteBranchRunResult = {
            id: `branch_${Date.now()}_${b}`,
            name: br.name,
            status: 'running',
            branchChatName: null,
            roundsExecuted: 0,
            durationMs: 0,
            assertions: [],
            error: null,
          };
          ctx.results.push(brResult);
          ctx.updateResults();

          const brStart = Date.now();
          try {
            // Ensure we are on the checkpoint's source chat first
            const curInfo = this.host.getCurrentChatInfo?.();
            if (curInfo && curInfo.chatId !== cp.chatName) {
              if (!this.host.openChatByName) {
                throw new Error('当前宿主不支持切换聊天，无法回到检查点。');
              }
              await this.host.openChatByName(cp.chatName);
            }

            if (mode === 'new_branch') {
              if (!this.host.createBranchFromMessage || !this.host.openChatByName) {
                throw new Error('当前宿主不支持创建原生分支聊天。');
              }
              this.coopRunner.appendExternalLog(
                'info',
                `[剧本 branch] 从检查点「${cp.id}」(#${cp.mesId}) 创建分支：${br.name}`,
              );
              const branchChatName = await this.host.createBranchFromMessage(cp.mesId);
              brResult.branchChatName = branchChatName;
              await this.host.openChatByName(branchChatName);
              ctx.updateResults();
            } else {
              if (!this.host.rewindToMessage) {
                throw new Error('当前宿主不支持原地回退楼层。');
              }
              this.coopRunner.appendExternalLog(
                'info',
                `[剧本 rewind] 回退至检查点「${cp.id}」(#${cp.mesId})：${br.name}`,
              );
              await this.host.rewindToMessage(cp.mesId);
              brResult.branchChatName = cp.chatName;
              ctx.updateResults();
            }

            await this.executeSteps(br.steps, {
              ...ctx,
              activeResult: brResult,
              pathPrefix: `${ctx.pathPrefix} / ${br.name}`,
            });

            brResult.durationMs = Date.now() - brStart;
            if (this.stopRequested) {
              brResult.status = 'stopped';
            } else if (brResult.assertions.some(a => !a.passed)) {
              brResult.status = 'fail';
            } else {
              brResult.status = 'pass';
            }
            ctx.updateResults();
          } catch (err) {
            brResult.durationMs = Date.now() - brStart;
            brResult.status = this.stopRequested ? 'stopped' : 'error';
            brResult.error = err instanceof Error ? err.message : String(err);
            this.coopRunner.appendExternalLog('error', `[剧本 branch] 「${br.name}」出错：${brResult.error}`);
            ctx.updateResults();
          }
        }

        // Return to checkpoint's root chat after all branches complete
        if (!this.stopRequested && mode === 'new_branch' && this.host.openChatByName) {
          const curInfo = this.host.getCurrentChatInfo?.();
          if (curInfo && curInfo.chatId !== cp.chatName) {
            await this.host.openChatByName(cp.chatName);
          }
        }
      }
    }
  }

  private evaluateAssertion(name: string, expr?: string, replyRegex?: string): SuiteAssertionResult {
    const details: string[] = [];
    let passed = true;

    if (expr?.trim()) {
      const vars = this.host.getLatestVariables();
      const ok = evaluateVariableCondition(vars, expr);
      if (!ok) passed = false;
      details.push(`变量「${expr.trim()}」→ ${ok ? '命中' : '未命中'}`);
    }

    if (replyRegex?.trim()) {
      const compiled = compileContextRegex(replyRegex, 'i');
      if (compiled.error || !compiled.regex) {
        passed = false;
        details.push(`正则语法错误：${compiled.error}`);
      } else {
        const recent = this.host.getRecentMessages(6);
        const lastAssistant = [...recent].reverse().find(m => m.role === 'assistant');
        const ok = Boolean(lastAssistant && compiled.regex.test(lastAssistant.message));
        if (!ok) passed = false;
        details.push(`回复正则「${replyRegex.trim()}」→ ${ok ? '命中' : '未命中'}`);
      }
    }

    return {
      name,
      passed,
      detail: details.join('；'),
    };
  }
}
