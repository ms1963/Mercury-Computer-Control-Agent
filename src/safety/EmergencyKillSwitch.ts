import { EventEmitter } from 'node:events';

export class EmergencyKillSwitch extends EventEmitter {
  private isKilled: boolean = false;

  constructor() {
    super();
  }

  public triggerKill(reason: string): void {
    if (this.isKilled) return;
    this.isKilled = true;
    this.emit('kill', { timestamp: Date.now(), reason });
  }

  public assertAlive(): void {
    if (this.isKilled) {
      throw new Error('Action aborted: Emergency kill-switch is active.');
    }
  }

  public reset(): void {
    this.isKilled = false;
  }

  public isEmergencyStopped(): boolean {
    return this.isKilled;
  }
}
