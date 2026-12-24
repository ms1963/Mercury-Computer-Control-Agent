import { EventEmitter } from 'node:events';
import { MultiSeatDesktopManager, type VirtualSeat, type SeatActionDispatch } from './MultiSeatDesktopManager.ts';

export interface MultiSeatTelemetryFrame {
  timestamp: number;
  activeSeatCount: number;
  seats: Array<{
    seatId: string;
    seatName: string;
    display: string;
    resolution: { width: number; height: number };
    cursor: { x: number; y: number };
    windows: string[];
    isForegroundStolen: boolean;
  }>;
  recentDispatches: SeatActionDispatch[];
}

export class MultiSeatWebBridge extends EventEmitter {
  private manager: MultiSeatDesktopManager;
  private actionHistory: SeatActionDispatch[] = [];
  private maxHistory: number = 25;

  constructor(manager: MultiSeatDesktopManager) {
    super();
    this.manager = manager;

    this.manager.on('stealth_action_dispatched', (dispatch: SeatActionDispatch) => {
      this.actionHistory.unshift(dispatch);
      if (this.actionHistory.length > this.maxHistory) {
        this.actionHistory.pop();
      }
      this.emit('telemetry_update', this.getSnapshot());
    });
  }

  public getSnapshot(): MultiSeatTelemetryFrame {
    const seats = this.manager.listSeats().map((s: VirtualSeat) => ({
      seatId: s.seatId,
      seatName: s.seatName,
      display: s.displayIdentifier,
      resolution: s.resolution,
      cursor: s.virtualCursorPosition,
      windows: [...s.activeWindows],
      isForegroundStolen: s.isForegroundStolen
    }));

    return {
      timestamp: Date.now(),
      activeSeatCount: seats.length,
      seats,
      recentDispatches: [...this.actionHistory]
    };
  }

  public async dispatchWebAction(seatId: string, action: SeatActionDispatch['action'], coordinates?: { x: number; y: number }, text?: string) {
    const dispatch: SeatActionDispatch = {
      actionId: `web-act-${Date.now().toString(36)}`,
      seatId,
      action,
      coordinates,
      text
    };
    return this.manager.dispatchStealthAction(dispatch);
  }

  public renderStandaloneVisualizerHtml(): string {
    const snapshot = this.getSnapshot();
    const snapshotJson = JSON.stringify(snapshot, null, 2);

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>MCCA Multi-Seat Desktop Visualizer</title>
  <style>
    :root { --bg: #0b0f19; --card: #151d2f; --accent: #3b82f6; --text: #f8fafc; --muted: #94a3b8; --border: #1e293b; --green: #10b981; }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace; }
    body { background: var(--bg); color: var(--text); padding: 24px; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border); padding-bottom: 16px; margin-bottom: 24px; }
    .title { font-size: 20px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
    .badge { background: #064e3b; color: #34d399; font-size: 11px; padding: 4px 8px; border-radius: 4px; text-transform: uppercase; }
    .grid { display: grid; grid-template-columns: 2fr 1fr; gap: 24px; }
    .canvas-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; }
    canvas { background: #000; border-radius: 8px; border: 1px solid #334155; width: 100%; height: auto; display: block; }
    .seat-bar { display: flex; gap: 10px; margin-bottom: 16px; }
    .seat-tab { background: #1e293b; border: 1px solid var(--border); color: var(--muted); padding: 8px 14px; border-radius: 6px; cursor: pointer; font-size: 13px; }
    .seat-tab.active { background: var(--accent); color: #fff; border-color: var(--accent); }
    .sidebar { display: flex; flex-direction: column; gap: 16px; }
    .side-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px; font-size: 13px; }
    .side-card h3 { font-size: 14px; margin-bottom: 12px; color: var(--accent); }
    .log-item { padding: 6px 0; border-bottom: 1px solid #1e293b; font-family: monospace; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <div class="title">
      <span>MCCA Multi-Seat Desktop Visualizer</span>
      <span class="badge">Stealth Background Execution</span>
    </div>
    <div style="font-size: 13px; color: var(--muted);" id="live-clock">Ready</div>
  </header>

  <div class="grid">
    <div class="canvas-card">
      <div class="seat-bar" id="seat-tabs"></div>
      <canvas id="virtual-screen" width="960" height="540"></canvas>
      <div style="margin-top: 12px; font-size: 12px; color: var(--muted); display: flex; justify-content: space-between;">
        <span id="seat-meta">Display: --</span>
        <span id="cursor-meta">Cursor: (0, 0)</span>
      </div>
    </div>

    <div class="sidebar">
      <div class="side-card">
        <h3>Virtual Seat Fleet</h3>
        <div id="seat-list"></div>
      </div>
      <div class="side-card">
        <h3>Dispatched Action Stream</h3>
        <div id="action-log"></div>
      </div>
    </div>
  </div>

  <script>
    const state = ${snapshotJson};
    let activeIndex = 0;

    function renderTabs() {
      const bar = document.getElementById('seat-tabs');
      bar.innerHTML = '';
      state.seats.forEach((seat, idx) => {
        const btn = document.createElement('button');
        btn.className = 'seat-tab' + (idx === activeIndex ? ' active' : '');
        btn.innerText = seat.seatName + (seat.isForegroundStolen ? ' (Interactive)' : ' (Stealth)');
        btn.onclick = () => { activeIndex = idx; drawScreen(); renderTabs(); };
        bar.appendChild(btn);
      });
    }

    function drawScreen() {
      const canvas = document.getElementById('virtual-screen');
      const ctx = canvas.getContext('2d');
      const seat = state.seats[activeIndex] || state.seats[0];
      if (!seat) return;

      document.getElementById('seat-meta').innerText = 'Seat: ' + seat.seatName + ' | Display: ' + seat.display;
      document.getElementById('cursor-meta').innerText = 'Stealth Cursor: (' + seat.cursor.x + ', ' + seat.cursor.y + ')';

      // Clear Canvas
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Draw Desktop background grid
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      for (let x = 0; x < canvas.width; x += 40) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
      }
      for (let y = 0; y < canvas.height; y += 40) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
      }

      // Draw Windows
      seat.windows.forEach((win, i) => {
        const wx = 60 + (i * 90);
        const wy = 50 + (i * 60);
        const ww = 400;
        const wh = 240;

        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(wx, wy, ww, wh, 8);
        ctx.fill();
        ctx.stroke();

        // Titlebar
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.roundRect(wx, wy, ww, 30, [8, 8, 0, 0]);
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.font = '12px monospace';
        ctx.fillText(win, wx + 14, wy + 20);
      });

      // Draw Stealth Virtual Cursor
      const scaleX = canvas.width / seat.resolution.width;
      const scaleY = canvas.height / seat.resolution.height;
      const cx = seat.cursor.x * scaleX;
      const cy = seat.cursor.y * scaleY;

      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Pulsing circle
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, 2 * Math.PI);
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.4)';
      ctx.stroke();
    }

    function renderLogs() {
      const logDiv = document.getElementById('action-log');
      logDiv.innerHTML = '';
      if (state.recentDispatches.length === 0) {
        logDiv.innerHTML = '<div style="color:var(--muted)">No background dispatches yet.</div>';
        return;
      }
      state.recentDispatches.forEach(d => {
        const item = document.createElement('div');
        item.className = 'log-item';
        item.innerHTML = '<strong>' + d.action.toUpperCase() + '</strong> on ' + d.seatId + ' at (' + (d.coordinates ? d.coordinates.x + ',' + d.coordinates.y : '-') + ')';
        logDiv.appendChild(item);
      });
    }

    renderTabs();
    drawScreen();
    renderLogs();
  </script>
</body>
</html>`;
  }
}
