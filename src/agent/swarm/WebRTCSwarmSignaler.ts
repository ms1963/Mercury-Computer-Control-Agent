import { EventEmitter } from 'node:events';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Peer-to-peer link between MCCA nodes over plain HTTP.
 *
 * Despite the historical class name this is NOT WebRTC (Node has no built-in WebRTC stack and
 * MCCA has no runtime dependencies). Each node runs a small HTTP endpoint (`listen()`); offers
 * and answers carry that endpoint URL, exchanged out-of-band by the caller (e.g. via the mesh
 * coordinator). Data is delivered with real HTTP POSTs. No STUN/ICE/NAT traversal is done:
 * peers must be directly reachable (same host, LAN, VPN or a reverse proxy).
 */

export interface SignalingOffer {
  fromNodeId: string;
  toNodeId: string;
  type: 'offer' | 'answer';
  /** HTTP endpoint where `fromNodeId` accepts data, e.g. http://127.0.0.1:47001/mcca-swarm */
  endpoint: string;
}

export interface PeerMeshLink {
  peerId: string;
  endpoint?: string;
  connectionState: 'NEW' | 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'FAILED';
  channelOpen: boolean;
  bytesSent: number;
  bytesReceived: number;
  lastError?: string;
}

export interface SwarmSignalerOptions {
  /** Interface to bind (default 127.0.0.1). */
  host?: string;
  /** Shared secret sent as `X-MCCA-Swarm-Token`; inbound requests without it are rejected. */
  token?: string;
  fetchImpl?: typeof fetch;
}

const PATH = '/mcca-swarm';

export class WebRTCSwarmSignaler extends EventEmitter {
  private localNodeId: string;
  private host: string;
  private token?: string;
  private fetchImpl: typeof fetch;
  private server: http.Server | null = null;
  private endpoint: string | null = null;
  private peerLinks: Map<string, PeerMeshLink> = new Map();

  constructor(localNodeId: string, options: SwarmSignalerOptions = {}) {
    super();
    this.localNodeId = localNodeId;
    this.host = options.host || '127.0.0.1';
    this.token = options.token;
    this.fetchImpl = options.fetchImpl || fetch;
  }

  /** Starts the inbound HTTP endpoint (port 0 = random free port). Returns the endpoint URL. */
  public async listen(port = 0): Promise<string> {
    if (this.endpoint) return this.endpoint;
    this.server = http.createServer((req, res) => this.handleRequest(req, res));
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(port, this.host, () => resolve());
    });
    const addr = this.server.address() as AddressInfo;
    const h = this.host.includes(':') ? `[${this.host}]` : this.host;
    this.endpoint = `http://${h}:${addr.port}${PATH}`;
    return this.endpoint;
  }

  public async close(): Promise<void> {
    for (const l of this.peerLinks.values()) { l.channelOpen = false; l.connectionState = 'DISCONNECTED'; }
    if (this.server) await new Promise<void>(r => this.server!.close(() => r()));
    this.server = null;
    this.endpoint = null;
  }

  public getEndpoint(): string | null {
    return this.endpoint;
  }

  private requireEndpoint(): string {
    if (!this.endpoint) throw new Error('Call listen() before creating or accepting offers');
    return this.endpoint;
  }

  public createOffer(toNodeId: string): SignalingOffer {
    const endpoint = this.requireEndpoint();
    this.peerLinks.set(toNodeId, { peerId: toNodeId, connectionState: 'CONNECTING', channelOpen: false, bytesSent: 0, bytesReceived: 0 });
    const offer: SignalingOffer = { fromNodeId: this.localNodeId, toNodeId, type: 'offer', endpoint };
    this.emit('offer_created', offer);
    return offer;
  }

  /** Accepts an offer and verifies the offerer's endpoint is reachable (HTTP ping). */
  public async acceptOffer(offer: SignalingOffer): Promise<SignalingOffer> {
    const endpoint = this.requireEndpoint();
    const link: PeerMeshLink = { peerId: offer.fromNodeId, endpoint: offer.endpoint, connectionState: 'CONNECTING', channelOpen: false, bytesSent: 0, bytesReceived: 0 };
    this.peerLinks.set(offer.fromNodeId, link);
    await this.ping(link);
    this.emit('offer_accepted', { peerId: offer.fromNodeId });
    return { fromNodeId: this.localNodeId, toNodeId: offer.fromNodeId, type: 'answer', endpoint };
  }

  public async handleAnswer(answer: SignalingOffer): Promise<void> {
    const link = this.peerLinks.get(answer.fromNodeId);
    if (!link) throw new Error(`No pending offer to ${answer.fromNodeId}`);
    link.endpoint = answer.endpoint;
    await this.ping(link);
    this.emit('peer_connected', { peerId: answer.fromNodeId });
  }

  private async ping(link: PeerMeshLink): Promise<void> {
    try {
      await this.post(link.endpoint!, { kind: 'ping', from: this.localNodeId });
      link.connectionState = 'CONNECTED';
      link.channelOpen = true;
      link.lastError = undefined;
    } catch (e) {
      link.connectionState = 'FAILED';
      link.channelOpen = false;
      link.lastError = (e as Error).message;
      throw new Error(`Peer ${link.peerId} unreachable at ${link.endpoint}: ${link.lastError}`);
    }
  }

  /** Sends data to a connected peer with an HTTP POST. Resolves false if not connected or the POST fails. */
  public async sendData(peerId: string, payload: string | Buffer): Promise<boolean> {
    const link = this.peerLinks.get(peerId);
    if (!link?.channelOpen || !link.endpoint) return false;
    const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
    try {
      await this.post(link.endpoint, { kind: 'data', from: this.localNodeId, payloadBase64: buf.toString('base64') });
      link.bytesSent += buf.byteLength;
      this.emit('data_sent', { peerId, bytes: buf.byteLength });
      return true;
    } catch (e) {
      link.lastError = (e as Error).message;
      link.connectionState = 'FAILED';
      link.channelOpen = false;
      return false;
    }
  }

  private async post(url: string, body: Record<string, unknown>): Promise<void> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.token) headers['X-MCCA-Swarm-Token'] = this.token;
    const res = await this.fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.method !== 'POST' || req.url !== PATH) { res.writeHead(404).end(); return; }
    if (this.token && req.headers['x-mcca-swarm-token'] !== this.token) { res.writeHead(401).end(); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 16 * 1024 * 1024) { res.writeHead(413).end(); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const from = String(msg.from || '');
        if (msg.kind === 'data') {
          const data = Buffer.from(String(msg.payloadBase64 || ''), 'base64');
          const link = this.peerLinks.get(from);
          if (link) link.bytesReceived += data.byteLength;
          this.emit('data', { peerId: from, data });
        }
        res.writeHead(204).end();
      } catch {
        res.writeHead(400).end();
      }
    });
  }

  public getPeerLink(peerId: string): PeerMeshLink | undefined {
    return this.peerLinks.get(peerId);
  }

  public getMeshTopology() {
    return {
      localNodeId: this.localNodeId,
      endpoint: this.endpoint,
      transport: 'http',
      connectedPeers: Array.from(this.peerLinks.values()).filter(l => l.connectionState === 'CONNECTED').length,
      links: Array.from(this.peerLinks.values())
    };
  }
}

/** Accurate name for the HTTP-based peer signaler (WebRTCSwarmSignaler is kept for compatibility). */
export const HttpSwarmSignaler = WebRTCSwarmSignaler;
export type HttpSwarmSignaler = WebRTCSwarmSignaler;
