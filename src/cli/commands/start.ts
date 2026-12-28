import { loadConfig } from '../../config/ConfigLoader.ts';
import { openBrowser } from '../../setup/FirstRun.ts';
import { WebConsoleServer, type WebConsoleOptions } from './web.ts';
import type { CliArgs } from './CliArgs.ts';

/** Short hint for beginners when no AI model is set up yet. */
export const START_HINT = 'No AI model is set up yet. Run "mcca start" for a guided setup in your browser (or "mcca setup" in the terminal).';

/** True when a model provider is configured (config file or environment). */
export function isConfigured(): boolean {
  try {
    return loadConfig().configured;
  } catch {
    return false;
  }
}

export interface StartOptions {
  port?: number;
  /** Do not try to open a browser (tests, servers without a desktop). */
  noBrowser?: boolean;
  open?: (url: string) => Promise<boolean>;
  log?: (line: string) => void;
  server?: Omit<WebConsoleOptions, 'port'>;
}

/**
 * Starts the local console on 127.0.0.1 and opens the guided first-run page. When the requested port is busy
 * (for example because "mcca web" already runs), a free port is used instead.
 */
export async function startGuidedSetup(opts: StartOptions = {}): Promise<{ server: WebConsoleServer; url: string; opened: boolean }> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const wanted = opts.port ?? 3000;
  let server = new WebConsoleServer({ ...opts.server, port: wanted });
  let port: number;
  try {
    port = await server.listen();
  } catch (err: any) {
    if (!/already in use/.test(String(err?.message))) throw err;
    server = new WebConsoleServer({ ...opts.server, port: 0 });
    port = await server.listen();
  }
  const url = `http://127.0.0.1:${port}/start#token=${server.token}`;
  const opened = opts.noBrowser ? false : await (opts.open ?? openBrowser)(url);
  log('');
  log('MCCA guided setup is running on this computer only.');
  log(opened ? 'Your browser should now show the setup page. If it does not, open this link:' : 'Open this link in a browser on this computer:');
  log(`  ${url}`);
  log('');
  log('Keep this window open while you use the page. Press Ctrl+C here to stop MCCA.');
  return { server, url, opened };
}

/** mcca start [--port 3000] [--no-browser] */
export async function cmdStart(cli: CliArgs): Promise<void> {
  const port = parseInt(cli.flag('--port') || '3000', 10);
  let server: WebConsoleServer;
  try {
    ({ server } = await startGuidedSetup({ port: Number.isFinite(port) ? port : 3000, noBrowser: cli.has('--no-browser') }));
  } catch (err: any) {
    console.error(`[MCCA] Could not start the setup page: ${err.message}`);
    process.exitCode = 1;
    return;
  }
  process.once('SIGINT', () => server.close().then(() => process.exit(0)));
}
