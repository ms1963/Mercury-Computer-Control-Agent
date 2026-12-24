import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { SelfHealingExecutionEngine } from '../src/agent/recovery/SelfHealingExecutionEngine.ts';
import { AdaptiveRateLimiter } from '../src/os/throttle/AdaptiveRateLimiter.ts';
import { MultilingualActionNormalizer } from '../src/perception/localization/MultilingualActionNormalizer.ts';
import { VisualVerificationAuditor } from '../src/perception/verification/VisualVerificationAuditor.ts';
import { AgentTelemetryCollector } from '../src/safety/telemetry/AgentTelemetryCollector.ts';

describe('MCCA Quality & Enterprise Functionality Measures Test Suite', () => {
  test('1. SelfHealingExecutionEngine: Transient failure recovery and diagnosis', async () => {
    const engine = new SelfHealingExecutionEngine({ maxRetries: 3, backoffFactorMs: 10 });
    let attempts = 0;

    const result = await engine.executeWithSelfHealing(async (currAttempt) => {
      attempts++;
      if (currAttempt < 2) {
        throw new Error('Element obscured by modal dialog');
      }
      return 'Action completed successfully';
    });

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.attempts, 2);
    assert.strictEqual(attempts, 2);
    assert.strictEqual(result.diagnosedFailureMode, 'OBSTRUCTED_MODAL');
    assert.strictEqual(result.remedyApplied, 'SEND_ESCAPE_DISMISS_BACKDROP');
    assert.strictEqual(result.value, 'Action completed successfully');
  });

  test('2. AdaptiveRateLimiter: App responsiveness profiles and pacing delays', () => {
    const limiter = new AdaptiveRateLimiter({ profile: 'legacy-desktop' });
    assert.strictEqual(limiter.getProfile(), 'legacy-desktop');
    assert.strictEqual(limiter.getInterKeyDelayMs(), 35);
    assert.strictEqual(limiter.getMinClickSettleMs(), 100);

    limiter.setProfile('virtualized-remote');
    assert.strictEqual(limiter.getProfile(), 'virtualized-remote');
    assert.strictEqual(limiter.getInterKeyDelayMs(), 60);
    assert.strictEqual(limiter.getMinClickSettleMs(), 200);

    limiter.setProfile('modern-local');
    assert.strictEqual(limiter.getInterKeyDelayMs(), 8);
    assert.strictEqual(limiter.getMinClickSettleMs(), 30);
  });

  test('3. MultilingualActionNormalizer: Cross-lingual matching (DE, FR, ES, ZH)', () => {
    const normalizer = new MultilingualActionNormalizer();

    // German SAP: Speichern matches English Save
    assert.strictEqual(normalizer.matchesSynonym('Speichern', 'Save'), true);
    assert.strictEqual(normalizer.matchesSynonym('Abbrechen', 'Cancel'), true);
    assert.strictEqual(normalizer.matchesSynonym('Datei exportieren', 'Export File'), true);

    // French & Spanish
    assert.strictEqual(normalizer.matchesSynonym('Sauvegarder', 'Save'), true);
    assert.strictEqual(normalizer.matchesSynonym('Eliminar', 'Delete'), true);

    // Chinese
    assert.strictEqual(normalizer.matchesSynonym('保存', 'Save'), true);

    // Custom enterprise transaction synonym
    normalizer.registerCustomSynonym('va01', ['auftrag anlegen', 'create sales order']);
    assert.strictEqual(normalizer.matchesSynonym('Auftrag anlegen', 'va01'), true);
  });

  test('4. VisualVerificationAuditor: State transition auditing & diff ratios', () => {
    const auditor = new VisualVerificationAuditor(0.01);
    const bufA = Buffer.alloc(1000, 1);
    const bufIdentical = Buffer.alloc(1000, 1);
    const bufChanged = Buffer.alloc(1000, 2);

    // No change
    const resNoChange = auditor.auditTransition(bufA, bufIdentical);
    assert.strictEqual(resNoChange.outcome, 'NO_CHANGE');
    assert.strictEqual(resNoChange.isActionVerified, false);

    // Verified state transition
    const resTransition = auditor.auditTransition(bufA, bufChanged);
    assert.strictEqual(resTransition.outcome, 'STATE_TRANSITION');
    assert.strictEqual(resTransition.isActionVerified, true);
    assert.ok(resTransition.diffRatio > 0.5);
  });

  test('5. AgentTelemetryCollector: Metric snapshots and OpenTelemetry formatting', () => {
    const collector = new AgentTelemetryCollector();
    collector.recordTask();
    collector.recordAction(3, 'a11y');
    collector.recordAction(4, 'a11y');
    collector.recordAction(1800, 'vlm');
    collector.recordRecovery();

    const snap = collector.getSnapshot();
    assert.strictEqual(snap.totalTasksExecuted, 1);
    assert.strictEqual(snap.totalActionsDispatched, 3);
    assert.strictEqual(snap.a11yFastPathHits, 2);
    assert.strictEqual(snap.vlmGroundingHits, 1);
    assert.strictEqual(snap.fastPathRatio, 0.67);
    assert.strictEqual(snap.selfHealingRecoveries, 1);
    assert.strictEqual(snap.averageActionLatencyMs, 602);
    assert.ok(!('averageSpeedupFactor' in snap));

    const otel = collector.toOpenTelemetryFormat();
    assert.strictEqual(otel.resource.attributes['service.name'], 'mcca-computer-control-agent');
    assert.ok(otel.metrics.length >= 6);
  });
});
