import * as crypto from 'node:crypto';

/**
 * Signed compliance attestations for agent actions.
 *
 * This is NOT a zero-knowledge proof. The attestor evaluates the policy checks itself
 * (PII count == 0, click inside the authorised bounds) and signs the statement, the
 * check results and a SHA-256 commitment to the witness with Ed25519. A verifier learns
 * the check results, can detect any tampering, and must trust the holder of the signing
 * key. The witness itself is not revealed; only its salted hash commitment is.
 * (Earlier MCCA versions shipped simulated "zk-STARK/Groth16" objects; those were removed.)
 */

export interface AuditWitness {
  piiItemsDetected?: string[];
  clickedCoordinates?: { x: number; y: number };
  systemCallPayload?: string;
  authorizedAppBounds?: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface AttestationStatement {
  policyId: string;
  description: string;
  targetApp: string;
  actionType: string;
  timestamp: number;
}

export interface ComplianceAttestation {
  attestationId: string;
  statement: AttestationStatement;
  results: {
    policyHash: string;
    boundsConstraintSatisfied: boolean;
    piiZeroLeaked: boolean;
    /** sha256(salt || canonical witness), hex. */
    witnessCommitment: string;
  };
  algorithm: 'ed25519';
  /** SPKI DER public key, base64. */
  publicKey: string;
  /** Ed25519 signature over the canonical JSON of {attestationId, statement, results}, base64. */
  signature: string;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).filter(k => obj[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
}

export class ComplianceAttestor {
  private policyHashes: Map<string, string> = new Map();
  private privateKey: crypto.KeyObject;
  private publicKey: crypto.KeyObject;

  /** Pass a persistent Ed25519 private key (PEM or KeyObject) so attestations stay verifiable across runs. */
  constructor(privateKey?: crypto.KeyObject | string) {
    if (privateKey) {
      this.privateKey = typeof privateKey === 'string' ? crypto.createPrivateKey(privateKey) : privateKey;
      this.publicKey = crypto.createPublicKey(this.privateKey);
    } else {
      const pair = crypto.generateKeyPairSync('ed25519');
      this.privateKey = pair.privateKey;
      this.publicKey = pair.publicKey;
    }
    this.registerPolicy('ZERO_PII_LEAK', 'Policy: Zero unredacted PII allowed across network or disk boundaries');
    this.registerPolicy('BOUNDED_UI_EXECUTION', 'Policy: Execution coordinates strictly within licensed application viewport');
  }

  public registerPolicy(policyId: string, description: string): string {
    const hash = crypto.createHash('sha256').update(`${policyId}:${description}`).digest('hex');
    this.policyHashes.set(policyId, hash);
    return hash;
  }

  public getPublicKeyBase64(): string {
    return this.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  }

  public attest(statement: AttestationStatement, witness: AuditWitness): ComplianceAttestation {
    const policyHash = this.policyHashes.get(statement.policyId) || crypto.createHash('sha256').update(statement.policyId).digest('hex');
    const piiZeroLeaked = !(witness.piiItemsDetected && witness.piiItemsDetected.length > 0);
    let boundsConstraintSatisfied = true;
    if (witness.clickedCoordinates && witness.authorizedAppBounds) {
      const { x, y } = witness.clickedCoordinates;
      const b = witness.authorizedAppBounds;
      boundsConstraintSatisfied = x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
    }
    const salt = crypto.randomBytes(16);
    const witnessCommitment = crypto.createHash('sha256').update(salt).update(canonical(witness)).digest('hex');
    const attestationId = `att-${statement.timestamp}-${crypto.randomBytes(6).toString('hex')}`;
    const results = { policyHash, boundsConstraintSatisfied, piiZeroLeaked, witnessCommitment };
    const signature = crypto.sign(null, Buffer.from(canonical({ attestationId, statement, results })), this.privateKey).toString('base64');
    return { attestationId, statement, results, algorithm: 'ed25519', publicKey: this.getPublicKeyBase64(), signature };
  }

  /**
   * Verifies the signature (against `trustedPublicKey` if given, else this attestor's key)
   * and that both policy checks passed.
   */
  public verify(att: ComplianceAttestation, trustedPublicKey?: string): { isValid: boolean; reason?: string } {
    return ComplianceAttestor.verifyWith(att, trustedPublicKey ?? this.getPublicKeyBase64());
  }

  public static verifyWith(att: ComplianceAttestation, trustedPublicKeyBase64: string): { isValid: boolean; reason?: string } {
    if (att.algorithm !== 'ed25519') return { isValid: false, reason: 'Unsupported algorithm' };
    let ok = false;
    try {
      const key = crypto.createPublicKey({ key: Buffer.from(trustedPublicKeyBase64, 'base64'), format: 'der', type: 'spki' });
      ok = crypto.verify(null, Buffer.from(canonical({ attestationId: att.attestationId, statement: att.statement, results: att.results })), key, Buffer.from(att.signature, 'base64'));
    } catch {
      ok = false;
    }
    if (!ok) return { isValid: false, reason: 'Signature verification failed (tampered or signed by an untrusted key)' };
    if (!att.results.piiZeroLeaked) return { isValid: false, reason: 'Policy failure: PII detected' };
    if (!att.results.boundsConstraintSatisfied) return { isValid: false, reason: 'Policy failure: action outside the authorised bounds' };
    return { isValid: true };
  }
}
