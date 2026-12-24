import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { StrategyFeedbackEngine } from '../../src/learning/StrategyFeedbackEngine.ts';
import { IncrementalSkillLearner } from '../../src/learning/IncrementalSkillLearner.ts';
import { LifelongKnowledgeEngine } from '../../src/learning/LifelongKnowledgeEngine.ts';

describe('MCCA Strategy Feedback Reinforcement & Policy Shaping Test Suite', () => {
  test('1. Thumbs Up evaluation boosts strategy confidence and encourages repetition', async () => {
    const learner = new IncrementalSkillLearner();
    const feedbackEngine = new StrategyFeedbackEngine(learner);

    // Register a baseline skill with 0.7 confidence
    const skill = learner.extractSkillFromTrace(
      'SAP GUI',
      'quick_order_lookup',
      'Lookup sales order using transaction code VA03',
      [{ actionType: 'type', targetSelector: '#tcode', inputValue: 'VA03' }]
    );
    assert.strictEqual(skill.confidence, 0.75);

    // Operator submits Thumbs Up with positive comment
    const res = await feedbackEngine.submitFeedback({
      taskId: 'task_1001',
      appName: 'SAP GUI',
      strategyId: skill.id,
      rating: 'thumbs_up',
      reason: 'Great shortcut usage with VA03 instead of navigating full menu tree',
    });

    assert.strictEqual(res.encouraged, true);
    assert.strictEqual(res.rating, 'thumbs_up');
    assert.ok(res.newConfidence > 0.75);
    assert.strictEqual(learner.getSkill(skill.id)?.confidence, 0.9);

    const rules = feedbackEngine.getRules();
    assert.strictEqual(rules.length, 1);
    assert.strictEqual(rules[0].ruleType, 'encourage');
  });

  test('2. Thumbs Down evaluation penalizes strategy and enforces avoidance heuristic', async () => {
    const learner = new IncrementalSkillLearner();
    const feedbackEngine = new StrategyFeedbackEngine(learner);

    const skill = learner.extractSkillFromTrace(
      'SAP GUI',
      'export_csv_dump',
      'Export grid directly to CSV format without formatting',
      [{ actionType: 'click', targetSelector: '#btn_csv_export' }]
    );
    assert.strictEqual(skill.confidence, 0.75);

    // Operator submits Thumbs Down with critique
    const res = await feedbackEngine.submitFeedback({
      taskId: 'task_1002',
      appName: 'SAP GUI',
      strategyId: skill.id,
      rating: 'thumbs_down',
      reason: 'Do not use CSV format because it strips date formatting and leading zeros',
    });

    assert.strictEqual(res.encouraged, false);
    assert.strictEqual(res.rating, 'thumbs_down');
    assert.ok(res.newConfidence < 0.75);
    assert.strictEqual(learner.getSkill(skill.id)?.confidence, 0.4);

    // Verify preference evaluation detects discouraged candidate action
    const evalResult = feedbackEngine.evaluateStrategyPreference('SAP GUI', 'Export table in CSV format');
    assert.strictEqual(evalResult.preferred, false);
    assert.ok(evalResult.warning?.includes('strips date formatting'));
  });

  test('3. LifelongKnowledgeEngine: Disables fast-path for discouraged strategies and issues warning', async () => {
    const engine = new LifelongKnowledgeEngine();

    // Ingest task
    await engine.ingestExperience({
      taskId: 'task_1003',
      appName: 'Microsoft Excel',
      taskIntent: 'macro save without backup',
      success: true,
      durationMs: 400,
      visitedWindows: ['Main Window'],
      actionsTaken: [{ actionType: 'click', targetSelector: '#quick_save' }],
    });

    const initialRec = engine.retrieveKnowledge('macro save without backup', 'Microsoft Excel');
    assert.ok(initialRec.recommendedSkill);
    assert.strictEqual(initialRec.fastPathFeasible, true);

    // Operator votes Thumbs Down on this strategy
    await engine.submitUserFeedback({
      taskId: 'task_1003',
      appName: 'Microsoft Excel',
      strategyId: initialRec.recommendedSkill.id,
      rating: 'thumbs_down',
      reason: 'Always create backup file before running macro save',
    });

    // Re-query knowledge: Fast-path should be disabled and preference warning surfaced
    const updatedRec = engine.retrieveKnowledge('macro save without backup', 'Microsoft Excel');
    assert.strictEqual(updatedRec.fastPathFeasible, false);
    assert.ok(updatedRec.preferenceWarning);
    assert.ok(updatedRec.preferenceWarning.includes('Always create backup file'));

    const telemetry = engine.getTelemetry();
    assert.strictEqual(telemetry.totalFeedbackReceived, 1);
  });
});
