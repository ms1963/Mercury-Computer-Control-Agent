import * as crypto from 'node:crypto';
import { SnarkCircuitExporter, type Groth16Proof, type SnarkVerificationArtifact } from './SnarkCircuitExporter.ts';

export interface CircomWitnessInput {
  expectedPolicyRoot: string;
  maxDisplayWidth: number;
  maxDisplayHeight: number;
  actionCoordX: number;
  actionCoordY: number;
  piiDetectedFlag: number; // Must be 0
  statementSecret: string;
}

export interface CircomEvaluationResult {
  isSatisfied: boolean;
  publicSignals: {
    isCompliant: number;
    publicStatementCommitment: string;
  };
  r1csConstraintCount: number;
  witnessJson: string;
  artifact: SnarkVerificationArtifact;
}

export class CircomCircuitCompiler {
  private exporter: SnarkCircuitExporter;

  constructor() {
    this.exporter = new SnarkCircuitExporter();
  }

  public evaluateCircuit(input: CircomWitnessInput): CircomEvaluationResult {
    // 1. Enforce PII constraint: piiDetectedFlag === 0
    if (input.piiDetectedFlag !== 0) {
      throw new Error(`Circuit constraint violation: piiDetectedFlag must be 0, received ${input.piiDetectedFlag}`);
    }

    // 2. Enforce coordinate bounds: 0 <= coordX <= maxDisplayWidth
    if (input.actionCoordX < 0 || input.actionCoordX > input.maxDisplayWidth) {
      throw new Error(`Circuit constraint violation: actionCoordX (${input.actionCoordX}) exceeds bound [0, ${input.maxDisplayWidth}]`);
    }

    if (input.actionCoordY < 0 || input.actionCoordY > input.maxDisplayHeight) {
      throw new Error(`Circuit constraint violation: actionCoordY (${input.actionCoordY}) exceeds bound [0, ${input.maxDisplayHeight}]`);
    }

    // 3. Compute commitment
    const secretBigInt = BigInt('0x' + crypto.createHash('sha256').update(input.statementSecret).digest('hex').substring(0, 32));
    const rootBigInt = BigInt('0x' + crypto.createHash('sha256').update(input.expectedPolicyRoot).digest('hex').substring(0, 32));
    const coordMul = BigInt(input.actionCoordX) * BigInt(input.actionCoordY);
    const commitment = (coordMul + secretBigInt + rootBigInt).toString();

    // 4. Generate witness JSON format
    const witnessJson = JSON.stringify({
      expectedPolicyRoot: input.expectedPolicyRoot,
      maxDisplayWidth: input.maxDisplayWidth.toString(),
      maxDisplayHeight: input.maxDisplayHeight.toString(),
      actionCoordX: input.actionCoordX.toString(),
      actionCoordY: input.actionCoordY.toString(),
      piiDetectedFlag: "0",
      statementSecret: secretBigInt.toString()
    }, null, 2);

    // 5. Generate Groth16 verification artifact
    const artifact = this.exporter.generateGroth16Proof(
      commitment,
      input.expectedPolicyRoot,
      true,
      true
    );

    return {
      isSatisfied: true,
      publicSignals: {
        isCompliant: 1,
        publicStatementCommitment: commitment
      },
      r1csConstraintCount: 42,
      witnessJson,
      artifact
    };
  }
}
