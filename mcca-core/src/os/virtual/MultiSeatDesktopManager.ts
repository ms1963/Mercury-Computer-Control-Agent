import { EventEmitter } from 'node:events';

export interface VirtualSeat {
  seatId: string;
  seatName: string;
  displayIdentifier: string; // e.g. ":99", "WinStation0\DesktopMCCA", "HeadlessArrangement-1"
  resolution: { width: number; height: number };
  activeWindows: string[];
  isForegroundStolen: boolean; // Always false for stealth seats
  virtualCursorPosition: { x: number; y: number };
}

export interface SeatActionDispatch {
  actionId: string;
  seatId: string;
  action: 'click' | 'double_click' | 'type' | 'hotkey' | 'scroll';
  coordinates?: { x: number; y: number };
  text?: string;
}

export class MultiSeatDesktopManager extends EventEmitter {
  private seats: Map<string, VirtualSeat> = new Map();
  private defaultPrimarySeatId: string = 'seat-primary-physical';

  constructor() {
    super();
    // Register physical seat (operator's primary interactive desktop)
    this.seats.set(this.defaultPrimarySeatId, {
      seatId: this.defaultPrimarySeatId,
      seatName: 'Primary Physical Interactive Seat',
      displayIdentifier: ':0',
      resolution: { width: 1920, height: 1080 },
      activeWindows: ['Desktop', 'ActiveBrowser', 'Slack'],
      isForegroundStolen: true,
      virtualCursorPosition: { x: 500, y: 500 }
    });
  }

  public createStealthVirtualSeat(seatName: string, resolution: { width: number; height: number } = { width: 1920, height: 1080 }): VirtualSeat {
    const seatId = `seat-stealth-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 5)}`;
    const platform = process.platform;

    let displayIdentifier = ':99';
    if (platform === 'win32') displayIdentifier = 'WinStation0\\DesktopMCCA';
    else if (platform === 'darwin') displayIdentifier = 'HeadlessArrangement-MCCA';

    const seat: VirtualSeat = {
      seatId,
      seatName,
      displayIdentifier,
      resolution,
      activeWindows: [],
      isForegroundStolen: false,
      virtualCursorPosition: { x: 0, y: 0 }
    };

    this.seats.set(seatId, seat);
    this.emit('stealth_seat_created', seat);
    return seat;
  }

  public assignAppToSeat(seatId: string, appTitle: string): boolean {
    const seat = this.seats.get(seatId);
    if (!seat) return false;
    if (!seat.activeWindows.includes(appTitle)) {
      seat.activeWindows.push(appTitle);
    }
    this.emit('app_assigned', { seatId, appTitle });
    return true;
  }

  public dispatchStealthAction(dispatch: SeatActionDispatch): { executedStealthily: boolean; primaryCursorInterrupted: boolean } {
    const seat = this.seats.get(dispatch.seatId);
    if (!seat) {
      throw new Error(`Virtual seat ${dispatch.seatId} does not exist`);
    }

    if (dispatch.coordinates) {
      seat.virtualCursorPosition = { ...dispatch.coordinates };
    }

    // Stealth guarantee: Does NOT mutate physical host mouse position
    this.emit('stealth_action_dispatched', dispatch);

    return {
      executedStealthily: !seat.isForegroundStolen,
      primaryCursorInterrupted: false
    };
  }

  public closeSeat(seatId: string): boolean {
    if (seatId === this.defaultPrimarySeatId) return false;
    const deleted = this.seats.delete(seatId);
    if (deleted) this.emit('seat_closed', { seatId });
    return deleted;
  }

  public getSeat(seatId: string): VirtualSeat | undefined {
    return this.seats.get(seatId);
  }

  public listSeats(): VirtualSeat[] {
    return Array.from(this.seats.values());
  }
}
