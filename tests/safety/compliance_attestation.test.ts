import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { ComplianceAttestor } from '../../src/safety/attestation/ComplianceAttestor.ts';

describe('Cognitive Horizons 1 through 7 Test Suite', () => {

  it('Horizon 7: ComplianceAttestor signs (Ed25519) and verifies compliance attestations', () => {
    const prover = new ComplianceAttestor();
    const statement = {
      policyId: 'BOUNDED_UI_EXECUTION',
      description: 'Bounded UI execution within Word app bounds',
      targetApp: 'Microsoft Word',
      actionType: 'click',
      timestamp: 1735000000000
    };

    const validWitness = {
      clickedCoordinates: { x: 500, y: 400 },
      authorizedAppBounds: { minX: 100, minY: 100, maxX: 1200, maxY: 900 },
      piiItemsDetected: [] // Zero PII leaked
    };

    const proof = prover.attest(statement, validWitness);
    assert.equal(proof.results.boundsConstraintSatisfied, true);
    assert.equal(proof.results.piiZeroLeaked, true);
    assert.equal(proof.algorithm, 'ed25519');

    assert.equal(prover.verify(proof).isValid, true);
    assert.equal(ComplianceAttestor.verifyWith(proof, prover.getPublicKeyBase64()).isValid, true);

    // Tamper resistance: flipping a result breaks the signature
    const tamperedProof = JSON.parse(JSON.stringify(proof));
    tamperedProof.results.boundsConstraintSatisfied = false;
    const tamperedVerification = prover.verify(tamperedProof);
    assert.equal(tamperedVerification.isValid, false);
    assert.match(tamperedVerification.reason!, /Signature/);

    // A different key is not trusted
    assert.equal(new ComplianceAttestor().verify(proof).isValid, false);

    // Out-of-bounds click: validly signed, but the policy check fails
    const bad = prover.attest(statement, { ...validWitness, clickedCoordinates: { x: 5, y: 5 } });
    assert.equal(prover.verify(bad).isValid, false);
    assert.match(prover.verify(bad).reason!, /bounds/);
  });

});
