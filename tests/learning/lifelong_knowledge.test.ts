import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { ApplicationKnowledgeGraph } from '../../src/learning/ApplicationKnowledgeGraph.ts';
import { IncrementalSkillLearner } from '../../src/learning/IncrementalSkillLearner.ts';
import { LifelongKnowledgeEngine } from '../../src/learning/LifelongKnowledgeEngine.ts';

describe('MCCA Lifelong Incremental Learning & Knowledge Accumulation Test Suite', () => {
  test('1. ApplicationKnowledgeGraph: Topology mapping, transition probabilities, and shortest path', () => {
    const akg = new ApplicationKnowledgeGraph();

    // Record initial screen
    const nodeA = akg.recordState('SAP GUI', 'Easy Access Menu', [
      { id: 'btn_va01', role: 'button', name: 'Create Sales Order', confidence: 0.8 },
      { id: 'input_tcode', role: 'edit', name: 'Transaction Code', confidence: 0.9 },
    ]);

    // Record second screen
    const nodeB = akg.recordState('SAP GUI', 'Create Sales Order: Initial Screen', [
      { id: 'input_order_type', role: 'combobox', name: 'Order Type', confidence: 0.85 },
    ]);

    // Record third screen
    const nodeC = akg.recordState('SAP GUI', 'Create Standard Order: Overview', [
      { id: 'table_items', role: 'grid', name: 'Line Items Table', confidence: 0.95 },
    ]);

    assert.strictEqual(akg.getNodes().length, 3);

    // Record transitions
    akg.recordTransition(nodeA.id, nodeB.id, 'type:VA01->press:Enter', true, 250);
    akg.recordTransition(nodeB.id, nodeC.id, 'type:OR->press:Enter', true, 400);

    // Verify pathfinding
    const path = akg.findShortestPath(nodeA.id, nodeC.id);
    assert.ok(path);
    assert.strictEqual(path.length, 2);
    assert.strictEqual(path[0].fromNodeId, nodeA.id);
    assert.strictEqual(path[0].toNodeId, nodeB.id);
    assert.strictEqual(path[1].fromNodeId, nodeB.id);
    assert.strictEqual(path[1].toNodeId, nodeC.id);

    // App mastery score
    const mastery = akg.getAppMasteryScore('SAP GUI');
    assert.ok(mastery >= 0.5);
  });

  test('2. IncrementalSkillLearner: Generalization, parameterization, and reuse', () => {
    const learner = new IncrementalSkillLearner();

    const rawTrace = [
      { actionType: 'click' as const, targetSelector: '#btn_filter' },
      { actionType: 'type' as const, targetSelector: '#input_search', inputValue: 'Order_42001' },
      { actionType: 'click' as const, targetSelector: '#btn_export_csv' },
    ];

    // Extract skill with parameter binding for 'Order_42001'
    const skill = learner.extractSkillFromTrace(
      'SAP GUI',
      'export_order_csv',
      'Filter order grid by ID and export CSV report',
      rawTrace,
      { 'Order_42001': 'order_id' }
    );

    assert.strictEqual(skill.parameters.length, 1);
    assert.strictEqual(skill.parameters[0].name, 'order_id');
    assert.strictEqual(skill.steps.length, 3);
    assert.strictEqual(skill.steps[1].parameterBinding, 'order_id');

    // Match skill against intent
    const matched = learner.findMatchingSkill('export order csv report', 'SAP GUI');
    assert.ok(matched);
    assert.strictEqual(matched?.id, skill.id);

    // Resolve execution plan with new dynamic parameter
    const plan = learner.resolveExecutionPlan(matched!, { order_id: 'Order_99887' });
    assert.strictEqual(plan[1].value, 'Order_99887');

    // Record successful execution outcome
    learner.recordExecutionOutcome(skill.id, true, 280);
    assert.strictEqual(learner.getSkill(skill.id)?.executionCount, 2);
    assert.strictEqual(learner.getSkill(skill.id)?.successCount, 2);
  });

  test('3. LifelongKnowledgeEngine: Experience consolidation, knowledge retrieval, and domain telemetry', async () => {
    const engine = new LifelongKnowledgeEngine();

    // Ingest first task experience (SAP Order creation)
    await engine.ingestExperience({
      taskId: 'task_001',
      appName: 'SAP GUI',
      taskIntent: 'create sales order',
      success: true,
      durationMs: 1200,
      visitedWindows: ['Main Menu', 'Sales Order Form'],
      actionsTaken: [
        { actionType: 'type', targetSelector: '#tcode', inputValue: 'VA01' },
        { actionType: 'click', targetSelector: '#save_btn' },
      ],
      parameterBindings: { 'VA01': 'transaction_code' },
    });

    // Ingest second task experience (Excel Pivot Table)
    await engine.ingestExperience({
      taskId: 'task_002',
      appName: 'Microsoft Excel',
      taskIntent: 'generate pivot table',
      success: true,
      durationMs: 800,
      visitedWindows: ['Workbook Sheet1', 'Pivot Builder Dialog'],
      actionsTaken: [
        { actionType: 'click', targetSelector: '#insert_pivot' },
        { actionType: 'click', targetSelector: '#apply_pivot' },
      ],
    });

    // Retrieve knowledge for a familiar task
    const recommendation = engine.retrieveKnowledge('create sales order', 'SAP GUI');
    assert.ok(recommendation.recommendedSkill);
    assert.strictEqual(recommendation.fastPathFeasible, true);

    // Check enterprise telemetry
    const telemetry = engine.getTelemetry();
    assert.strictEqual(telemetry.totalKnownWindows, 4);
    assert.strictEqual(telemetry.totalReusableSkills, 2);
    assert.ok(telemetry.domainMasteryIndex > 0);
  });
});
