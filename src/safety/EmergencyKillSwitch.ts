import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mccaHome } from '../config/paths.ts';
import { GlobalStopHotkey, type GlobalStopHotkeyOptions, type HotkeyStatus } from './GlobalStopHotkey.ts';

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
  /**
   * System-wide stop hotkey (default Ctrl+Alt+Escape, configurable with MCCA_STOP_HOTKEY, "off" disables it).
   * null disables it; an object configures the listener (tests inject a fake process there).
   */
  hotkey?: GlobalStopHotkeyOptions | null;
}

/**
 * Emergency stop for the agent.
 *  - triggerKill(): programmatic stop (also used by the web console "STOP" button and the MCP server)
 *  - SIGINT / SIGTERM (Ctrl+C in the terminal running MCCA)
 *  - stop file: `touch ~/.mcca/STOP` from any terminal stops the agent before its next action
 *  - global hotkey (default Ctrl+Alt+Escape) pressed in any window while a task runs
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
  private readonly hotkey: GlobalStopHotkey | null;
  private hotkeyStart: Promise<HotkeyStatus> | null = null;

  constructor(options: KillSwitchOptions = {}) {
    super();
    this.stopFile = options.stopFile === undefined ? path.join(mccaHome(), 'STOP') : options.stopFile;
    this.handleSignals = options.handleSignals ?? true;
    this.pollMs = options.pollMs ?? 250;
    this.hotkey = options.hotkey === null ? null : new GlobalStopHotkey(options.hotkey ?? {});
    this.hotkey?.on('trigger', ({ combo }) => this.triggerKill(`Emergency stop hotkey ${combo} pressed`));
  }

  /**
   * Resolves with the hotkey state once the listener started (or failed to start) after arm().
   * Never reports "active" unless the native listener is actually running.
   */
  public async hotkeyReady(): Promise<HotkeyStatus> {
    if (!this.hotkey) return { active: false, combo: null, reason: 'disabled' };
    return this.hotkeyStart ?? this.hotkey.getStatus();
  }

  /** One line for the operator, e.g. "Emergency stop hotkey: Ctrl+Alt+Escape (active)". */
  public static describeHotkey(s: HotkeyStatus): string {
    return s.active ? `Emergency stop hotkey: ${s.combo} (active in every window)` : `Emergency stop hotkey not available${s.combo ? ` (${s.combo})` : ''}: ${s.reason}`;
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
    if (this.hotkey && !this.hotkeyStart) this.hotkeyStart = this.hotkey.start();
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
    if (this.hotkey && this.hotkeyStart) {
      // stop() also cancels a listener that is still starting, so no process is left behind.
      this.hotkeyStart = null;
      this.hotkey.stop();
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
