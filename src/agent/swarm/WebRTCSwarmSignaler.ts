import { EventEmitter } from 'node:events';

export interface IceServerConfig {
  urls: string[];
  username?: string;
  credential?: string;
}

export interface SignalingOffer {
  fromNodeId: string;
  toNodeId: string;
  sdp: string;
  type: 'offer' | 'answer';
  iceCandidates: Array<{ candidate: string; sdpMid?: string; sdpMLineIndex?: number }>;
}

export interface PeerMeshLink {
  peerId: string;
  connectionState: 'NEW' | 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'FAILED';
  channelOpen: boolean;
  bytesSent: number;
  bytesReceived: number;
}

export class WebRTCSwarmSignaler extends EventEmitter {
  private localNodeId: string;
  private iceServers: IceServerConfig[];
  private peerLinks: Map<string, PeerMeshLink> = new Map();
  private pendingOffers: Map<string, SignalingOffer> = new Map();

  constructor(localNodeId: string, iceServers?: IceServerConfig[]) {
    super();
    this.localNodeId = localNodeId;
    this.iceServers = iceServers || [
      { urls: ['stun:stun.l.google.com:19302', 'stun:global.stun.twilio.com:3478'] }
    ];
  }

  public createOffer(toNodeId: string): SignalingOffer {
    const link: PeerMeshLink = {
      peerId: toNodeId,
      connectionState: 'CONNECTING',
      channelOpen: false,
      bytesSent: 0,
      bytesReceived: 0
    };
    this.peerLinks.set(toNodeId, link);

    const offer: SignalingOffer = {
      fromNodeId: this.localNodeId,
      toNodeId,
      sdp: `v=0\r\no=- ${Date.now()} 2 IN IP4 127.0.0.1\r\ns=MCCA-Swarm-DataChannel\r\nt=0 0\r\nm=application 9 DTLS/SCTP 5000\r\nc=IN IP4 0.0.0.0`,
      type: 'offer',
      iceCandidates: [
        { candidate: 'candidate:1 1 UDP 2122260223 10.0.0.1 50000 typ host', sdpMid: '0', sdpMLineIndex: 0 },
        { candidate: 'candidate:2 1 UDP 1686052607 198.51.100.1 50001 typ srflx', sdpMid: '0', sdpMLineIndex: 0 }
      ]
    };

    this.pendingOffers.set(toNodeId, offer);
    this.emit('offer_created', offer);
    return offer;
  }

  public acceptOffer(offer: SignalingOffer): SignalingOffer {
    const link: PeerMeshLink = {
      peerId: offer.fromNodeId,
      connectionState: 'CONNECTED',
      channelOpen: true,
      bytesSent: 0,
      bytesReceived: 0
    };
    this.peerLinks.set(offer.fromNodeId, link);

    const answer: SignalingOffer = {
      fromNodeId: this.localNodeId,
      toNodeId: offer.fromNodeId,
      sdp: `v=0\r\no=- ${Date.now()} 2 IN IP4 127.0.0.1\r\ns=MCCA-Swarm-DataChannel-Answer\r\nt=0 0\r\nm=application 9 DTLS/SCTP 5000\r\nc=IN IP4 0.0.0.0`,
      type: 'answer',
      iceCandidates: [
        { candidate: 'candidate:3 1 UDP 2122260223 10.0.0.2 50002 typ host', sdpMid: '0', sdpMLineIndex: 0 }
      ]
    };

    this.emit('offer_accepted', { peerId: offer.fromNodeId });
    return answer;
  }

  public handleAnswer(answer: SignalingOffer): void {
    const link = this.peerLinks.get(answer.fromNodeId);
    if (link) {
      link.connectionState = 'CONNECTED';
      link.channelOpen = true;
      this.emit('peer_connected', { peerId: answer.fromNodeId });
    }
  }

  public sendData(peerId: string, payload: string | Buffer): boolean {
    const link = this.peerLinks.get(peerId);
    if (!link || !link.channelOpen) return false;

    const size = typeof payload === 'string' ? payload.length : payload.byteLength;
    link.bytesSent += size;
    this.emit('data_sent', { peerId, bytes: size });
    return true;
  }

  public getPeerLink(peerId: string): PeerMeshLink | undefined {
    return this.peerLinks.get(peerId);
  }

  public getMeshTopology() {
    return {
      localNodeId: this.localNodeId,
      configuredIceServers: this.iceServers.length,
      connectedPeers: Array.from(this.peerLinks.values()).filter(l => l.connectionState === 'CONNECTED').length,
      links: Array.from(this.peerLinks.values())
    };
  }
}
