import { EventEmitter } from 'node:events';
import { decodePng, encodePng, isPng } from '../image/PngCodec.ts';

export type RemoteClientProtocol = 'CITRIX_ICA' | 'RDP' | 'VMWARE_BLAST' | 'VNC' | 'GENERIC_STREAM';

export interface RemoteSessionInfo {
  sessionId: string;
  protocol: RemoteClientProtocol;
  clientProcessName: string;
  clientWindowBounds: { x: number; y: number; width: number; height: number };
  remoteVirtualResolution: { width: number; height: number };
  scaleFactorX: number;
  scaleFactorY: number;
  /** Always false: MCCA does not implement ICA/RDP/Blast virtual channels. */
  hasVirtualChannelAccess: boolean;
  /** True when the remote resolution was passed in, false when 1920x1080 was assumed. */
  remoteResolutionKnown: boolean;
}

export class RemoteStreamInterceptor extends EventEmitter {
  private activeSessions: Map<string, RemoteSessionInfo> = new Map();

  constructor() {
    super();
  }

  public detectRemoteSession(windowTitle: string, processName: string, windowBounds: { x: number; y: number; width: number; height: number }, remoteResolution?: { width: number; height: number }): RemoteSessionInfo | null {
    const p = processName.toLowerCase();
    const t = windowTitle.toLowerCase();

    let protocol: RemoteClientProtocol | null = null;
    if (p.includes('wfica') || t.includes('citrix') || t.includes('workspace')) {
      protocol = 'CITRIX_ICA';
    } else if (p.includes('mstsc') || t.includes('remote desktop') || t.includes('rdp')) {
      protocol = 'RDP';
    } else if (p.includes('vmware-view') || t.includes('horizon')) {
      protocol = 'VMWARE_BLAST';
    }

    if (!protocol) return null;

    // No virtual-channel negotiation is implemented: use the caller-supplied resolution or assume 1920x1080.
    const remoteVirtualResolution = remoteResolution ?? { width: 1920, height: 1080 };
    const scaleFactorX = remoteVirtualResolution.width / Math.max(1, windowBounds.width);
    const scaleFactorY = remoteVirtualResolution.height / Math.max(1, windowBounds.height);

    const sessionId = `vdi-${protocol.toLowerCase()}-${Date.now().toString(36)}`;
    const session: RemoteSessionInfo = {
      sessionId,
      protocol,
      clientProcessName: processName,
      clientWindowBounds: windowBounds,
      remoteVirtualResolution,
      scaleFactorX,
      scaleFactorY,
      hasVirtualChannelAccess: false,
      remoteResolutionKnown: !!remoteResolution
    };

    this.activeSessions.set(sessionId, session);
    this.emit('remote_session_attached', session);
    return session;
  }

  public translateLocalToRemoteCoordinates(sessionId: string, localClientX: number, localClientY: number): { remoteX: number; remoteY: number } {
    const session = this.activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Remote session ${sessionId} not found`);
    }

    const relX = localClientX - session.clientWindowBounds.x;
    const relY = localClientY - session.clientWindowBounds.y;

    return {
      remoteX: Math.round(relX * session.scaleFactorX),
      remoteY: Math.round(relY * session.scaleFactorY)
    };
  }

  public translateRemoteToLocalCoordinates(sessionId: string, remoteX: number, remoteY: number): { localX: number; localY: number } {
    const session = this.activeSessions.get(sessionId);
    if (!session) {
      throw new Error(`Remote session ${sessionId} not found`);
    }

    return {
      localX: Math.round(session.clientWindowBounds.x + remoteX / session.scaleFactorX),
      localY: Math.round(session.clientWindowBounds.y + remoteY / session.scaleFactorY)
    };
  }

  /**
   * Sharpens a captured remote-session frame (PNG, as Buffer or base64) with a real
   * 3x3 unsharp mask: out = px + amount * (px - box3x3(px)). Alpha is preserved.
   */
  public enhanceLossyStreamFrame(png: Buffer | string, sharpnessBoost: number = 1.25): { enhancedPayload: string; filterApplied: string; width: number; height: number } {
    const buf = typeof png === 'string' ? Buffer.from(png, 'base64') : png;
    if (!isPng(buf)) throw new Error('enhanceLossyStreamFrame expects a PNG frame (Buffer or base64)');
    const img = decodePng(buf);
    const { width: w, height: h, data } = img;
    const out = Buffer.from(data);
    const amount = Math.max(0, sharpnessBoost);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          let sum = 0, n = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy; if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx; if (xx < 0 || xx >= w) continue;
              sum += data[(yy * w + xx) * 4 + c]; n++;
            }
          }
          const v = data[i + c] + amount * (data[i + c] - sum / n);
          out[i + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
        }
      }
    }
    return { enhancedPayload: encodePng({ width: w, height: h, data: out }).toString('base64'), filterApplied: 'UNSHARP_MASK_3x3', width: w, height: h };
  }

  public getSession(sessionId: string): RemoteSessionInfo | undefined {
    return this.activeSessions.get(sessionId);
  }

  public listSessions(): RemoteSessionInfo[] {
    return Array.from(this.activeSessions.values());
  }
}
