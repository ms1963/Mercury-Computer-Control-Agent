import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { ProactiveAppCartographer } from '../src/learning/proactive/ProactiveAppCartographer.ts';
import { ActiveExplorationPlanner } from '../src/learning/proactive/ActiveExplorationPlanner.ts';
import { ProactiveWorkflowSynthesizer } from '../src/learning/proactive/ProactiveWorkflowSynthesizer.ts';
import { ProactivePlaybookVerifier } from '../src/learning/proactive/ProactivePlaybookVerifier.ts';
import { FastPersistentMemoryStore } from '../src/learning/storage/FastPersistentMemoryStore.ts';

describe('MCCA Active & Proactive Learning Test Suite', () => {
  const mockElements = [
    { id: 'btn_export', label: 'Export to PDF', role: 'button', bbox: { x: 10, y: 10, width: 100, height: 30 } },
    { id: 'btn_new', label: 'Create New Record', role: 'button', bbox: { x: 120, y: 10, width: 120, height: 30 } },
    { id: 'btn_save', label: 'Save Changes', role: 'button', bbox: { x: 250, y: 10, width: 100, height: 30 } },
    { id: 'menu_file', label: 'File Menu', role: 'menu_item', bbox: { x: 0, y: 0, width: 50, height: 20 } },
    { id: 'btn_delete', label: 'Delete Record', role: 'button', bbox: { x: 400, y: 10, width: 100, height: 30 } },
  ];

  test('1. ProactiveAppCartographer: UI affordance discovery & capability categorization', () => {
    const cartographer = new ProactiveAppCartographer();
    const appMap = cartographer.mapApplication('app_sap_gui', 'saplogon.exe', mockElements);

    assert.strictEqual(appMap.appId, 'app_sap_gui');
    assert.strictEqual(appMap.category, 'erp_sap');
    assert.strictEqual(appMap.discoveredAffordances.length, 5);

    const exportAffordance = appMap.discoveredAffordances.find(a => a.id === 'btn_export');
    assert.ok(exportAffordance);
    assert.strictEqual(exportAffordance?.capabilityTag, 'export');
    assert.strictEqual(exportAffordance?.isDestructive, false);

    const deleteAffordance = appMap.discoveredAffordances.find(a => a.id === 'btn_delete');
    assert.ok(deleteAffordance);
    assert.strictEqual(deleteAffordance?.isDestructive, true);

    assert.ok(appMap.supportedUseCases.length >= 2);
  });

  test('2. ActiveExplorationPlanner: Epistemic uncertainty scoring & safe probe planning', () => {
    const cartographer = new ProactiveAppCartographer();
    const appMap = cartographer.mapApplication('app_sap_gui', 'saplogon.exe', mockElements);

    const planner = new ActiveExplorationPlanner();
    const plan = planner.planExploration(appMap);

    assert.strictEqual(plan.appId, 'app_sap_gui');
    assert.strictEqual(plan.uncertaintyScore, 1.0); // all unvisited initially
    assert.ok(plan.scheduledProbes.length > 0);

    // Destructive 'Delete Record' must be routed to operator clarification, not auto-probed
    assert.ok(plan.operatorQueries.some(q => q.includes('Delete Record')));
    assert.ok(!plan.scheduledProbes.some(p => p.targetAffordanceId === 'btn_delete'));

    // Mark export explored
    planner.markAffordanceExplored('btn_export');
    assert.strictEqual(planner.isExplored('btn_export'), true);
    assert.ok(planner.getExplorationCoverage(appMap) > 0);
  });

  test('3. ProactiveWorkflowSynthesizer: Playbook generation & cognitive memory persistence', async () => {
    const testDbPath = path.join(os.tmpdir(), `mcca_proactive_${Date.now()}.sqlite`);
    const memory = new FastPersistentMemoryStore(testDbPath);

    const cartographer = new ProactiveAppCartographer();
    const appMap = cartographer.mapApplication('app_sap_gui', 'saplogon.exe', mockElements);

    const synthesizer = new ProactiveWorkflowSynthesizer(memory);
    const playbooks = await synthesizer.synthesizePlaybooks(appMap);

    assert.ok(playbooks.length >= 2);
    const exportPlaybook = playbooks.find(p => p.playbookId.includes('export'));
    assert.ok(exportPlaybook);
    assert.strictEqual(exportPlaybook?.steps.length, 3);
    assert.ok(exportPlaybook?.confidenceScore >= 0.85);

    // Verify cognitive memory persistence via rememberByNamespace
    const recalled = await memory.rememberByNamespace('usecases:playbooks');
    assert.ok(recalled.length >= 2);
    const recalledData = JSON.parse(recalled[0].content);
    assert.ok(recalledData.useCaseName);

    // Verify semantic query recall via rememberQuery
    const queryResult = await memory.rememberQuery('export', { namespace: 'usecases:playbooks' });
    assert.ok(queryResult.length >= 1);

    memory.close();
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  });

  test('4. ProactivePlaybookVerifier: Topology feasibility check & confidence updating', async () => {
    const cartographer = new ProactiveAppCartographer();
    const appMap = cartographer.mapApplication('app_sap_gui', 'saplogon.exe', mockElements);

    const synthesizer = new ProactiveWorkflowSynthesizer();
    const playbooks = await synthesizer.synthesizePlaybooks(appMap);
    const exportPlaybook = playbooks.find(p => p.playbookId.includes('export'))!;

    const verifier = new ProactivePlaybookVerifier();
    const report = verifier.verifyPlaybook(exportPlaybook, appMap);

    assert.strictEqual(report.playbookId, exportPlaybook.playbookId);
    assert.strictEqual(report.isFullyVerified, true);
    assert.strictEqual(report.passedStepsCount, exportPlaybook.steps.length);
    assert.strictEqual(report.updatedConfidenceScore, 1.0);
  });
});
