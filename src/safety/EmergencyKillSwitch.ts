import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mccaHome } from '../config/paths.ts';

export interface KillSwitchOptions {
  /**
   * File whose existence stops the agent ("touch ~/.mcca/STOP"). Checked before every action.
   * Set to null to disable. Default: $MCCA_HOME/STOP.
   */
  stopFile?: string | null;
  /** Stop on Ctrl+C / SIGINT / SIGTERM. Default true. */
  handleSignals?: boolean;
  /** Poll interval for the stop file while armed (ms). Default 250. */
  pollMs?: number;
}

/**
 * Emergency stop for the agent.
 *  - triggerKill(): programmatic stop (also used by the web console "STOP" button and the MCP server)
 *  - SIGINT / SIGTERM (Ctrl+C in the terminal running MCCA)
 *  - stop file: `touch ~/.mcca/STOP` from any terminal stops the agent before its next action
 * Once triggered, every further action is refused until reset() is called.
 */
export class EmergencyKillSwitch extends EventEmitter {
  private isKilled: boolean = false;
  private killReason: string | null = null;
  private readonly stopFile: string | null;
  private readonly handleSignals: boolean;
  private readonly pollMs: number;
  private poller: NodeJS.Timeout | null = null;
  private signalHandler: (() => void) | null = null;

  constructor(options: KillSwitchOptions = {}) {
    super();
    this.stopFile = options.stopFile === undefined ? path.join(mccaHome(), 'STOP') : options.stopFile;
    this.handleSignals = options.handleSignals ?? true;
    this.pollMs = options.pollMs ?? 250;
  }

  public getStopFile(): string | null {
    return this.stopFile;
  }

  /** Starts watching signals and the stop file. Call when a task starts; disarm() when it ends. */
  public arm(): void {
    if (this.stopFile && fs.existsSync(this.stopFile)) {
      // A stale stop file from an earlier session must not silently block a new run.
      try { fs.unlinkSync(this.stopFile); } catch { /* ignore */ }
    }
    if (this.handleSignals && !this.signalHandler) {
      this.signalHandler = () => this.triggerKill('Interrupted by operator (SIGINT/SIGTERM)');
      process.once('SIGINT', this.signalHandler);
      process.once('SIGTERM', this.signalHandler);
    }
    if (this.stopFile && !this.poller) {
      this.poller = setInterval(() => this.checkStopFile(), this.pollMs);
      this.poller.unref();
    }
  }

  public disarm(): void {
    if (this.poller) {
      clearInterval(this.poller);
      this.poller = null;
    }
    if (this.signalHandler) {
      process.removeListener('SIGINT', this.signalHandler);
      process.removeListener('SIGTERM', this.signalHandler);
      this.signalHandler = null;
    }
  }

  private checkStopFile(): void {
    if (this.stopFile && !this.isKilled && fs.existsSync(this.stopFile)) {
      this.triggerKill(`Stop file detected: ${this.stopFile}`);
    }
  }

  public triggerKill(reason: string): void {
    if (this.isKilled) return;
    this.isKilled = true;
    this.killReason = reason;
    this.emit('kill', { timestamp: Date.now(), reason });
  }

  public assertAlive(): void {
    this.checkStopFile();
    if (this.isKilled) {
      throw new Error(`Action aborted: Emergency kill-switch is active${this.killReason ? ` (${this.killReason})` : ''}.`);
    }
  }

  /** Called right before each real action. Throws when the agent has been stopped. */
  public async beforeAction(): Promise<void> {
    this.assertAlive();
  }

  public getKillReason(): string | null {
    return this.killReason;
  }

  public reset(): void {
    this.isKilled = false;
    this.killReason = null;
  }

  public isEmergencyStopped(): boolean {
    this.checkStopFile();
    return this.isKilled;
  }
}
