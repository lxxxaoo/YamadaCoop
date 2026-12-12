import { CoopRunner } from './core/runner';
import { SuiteRunner } from './core/suite-runner';
import { getSTContext, SillyTavernHostAdapter } from './host/sillytavern';
import { type ConfigTab, type RunnerTab, YamadaCoopUI } from './ui/panel';

declare global {
  interface Window {
    __YAMADA_COOP__?: {
      ui: YamadaCoopUI;
      runner: CoopRunner;
      suiteRunner: SuiteRunner;
      host: SillyTavernHostAdapter;
      open: (tab?: RunnerTab) => void;
      openConfig: (tab?: ConfigTab) => void;
      close: () => void;
    };
  }
}

function bootstrap(): void {
  // Clean up previous instance on hot reload
  window.__YAMADA_COOP__?.ui.unmount();

  const host = new SillyTavernHostAdapter();
  const runner = new CoopRunner(host);
  const suiteRunner = new SuiteRunner(host, runner);
  const ui = new YamadaCoopUI(host, runner, suiteRunner);
  ui.mount();

  window.__YAMADA_COOP__ = {
    ui,
    runner,
    suiteRunner,
    host,
    open: tab => ui.open(tab),
    openConfig: tab => ui.openConfig(tab),
    close: () => ui.close(),
  };
}

function init(): void {
  const ctx = getSTContext();
  if (ctx?.eventSource && ctx.eventTypes?.APP_READY && document.readyState === 'loading') {
    let booted = false;
    const runOnce = () => {
      if (booted) return;
      booted = true;
      bootstrap();
    };
    ctx.eventSource.on(ctx.eventTypes.APP_READY, runOnce);
    window.addEventListener('DOMContentLoaded', runOnce, { once: true });
    return;
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
}

init();
