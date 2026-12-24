import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { MCCAShell } from '../../src/cli/MCCAShell.ts';

describe('MCCA Interactive Shell & CLI Test Suite', () => {
  test('MCCAShell: Command parsing and execution', async () => {
    const shell = new MCCAShell({ simulate: true });
    await shell.initialize();

    // 1. Help command
    const helpOutput = await shell.executeLine('help');
    assert.ok(helpOutput.includes('Available MCCA Shell Commands'));
    assert.ok(helpOutput.includes('vault store'));

    // 2. Status command
    const statusOutput = await shell.executeLine('status');
    assert.ok(statusOutput.includes('OS Status: ONLINE'));

    // 3. Vault commands
    const storeRes = await shell.executeLine('vault store api_key secret_xyz_99');
    assert.ok(storeRes.includes('encrypted and stored'));
    const listRes = await shell.executeLine('vault list');
    assert.ok(listRes.includes('1 secret(s)'));

    // 4. RAG commands
    const ragIngest = await shell.executeLine('rag ingest doc1 # Presentation SOP\n1. Launch PowerPoint\n2. Select template\n3. Save');
    assert.ok(ragIngest.includes('Ingested 1 chunk(s)'));
    const ragQuery = await shell.executeLine('rag query how to select template');
    assert.ok(ragQuery.includes('Presentation SOP'));

    // 5. Audit command
    const auditRes = await shell.executeLine('audit');
    assert.ok(auditRes.includes('Audit Ledger'));

    // 6. Exit command
    const exitRes = await shell.executeLine('exit');
    assert.strictEqual(exitRes, 'EXIT');
  });
});
