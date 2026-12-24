import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { FastPersistentMemoryStore } from '../../src/learning/storage/FastPersistentMemoryStore.ts';

describe('Fast Persistent Memory Store Test Suite (Learn, Remember, Forget, Delete)', () => {
  const testDb = path.join(process.cwd(), 'test_mcca_memory.sqlite');
  let store: FastPersistentMemoryStore;

  before(async () => {
    if (fs.existsSync(testDb)) fs.unlinkSync(testDb);
    store = new FastPersistentMemoryStore(testDb);
    await store.initialize();
  });

  after(async () => {
    await store.close();
    if (fs.existsSync(testDb)) fs.unlinkSync(testDb);
    const wal = `${testDb}-wal`;
    const shm = `${testDb}-shm`;
    if (fs.existsSync(wal)) fs.unlinkSync(wal);
    if (fs.existsSync(shm)) fs.unlinkSync(shm);
  });

  test('1. Learn: Fast ACID ingestion of structured knowledge with metadata and TTL', async () => {
    const t0 = performance.now();

    await store.learn({
      key: 'sop:word_letter_export',
      namespace: 'procedures',
      content: 'Steps to export business letter in Microsoft Word as PDF format',
      data: { steps: ['File', 'Export', 'Create PDF/XPS', 'Publish'] },
      importance: 0.9,
      tags: ['word', 'export', 'pdf'],
      metadata: { createdBy: 'human_operator', confidence: 0.99 }
    });

    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 30, `Write should be ultra-fast (was ${elapsedMs.toFixed(2)}ms)`);

    const count = await store.count();
    assert.strictEqual(count, 1);
  });

  test('2. Remember: Key recall, access counting, and namespace filtering', async () => {
    const recalled = await store.remember('sop:word_letter_export');
    assert.ok(recalled);
    assert.strictEqual(recalled.key, 'sop:word_letter_export');
    assert.strictEqual(recalled.namespace, 'procedures');
    assert.deepStrictEqual(recalled.data.steps, ['File', 'Export', 'Create PDF/XPS', 'Publish']);
    assert.strictEqual(recalled.accessCount, 1);

    // Recall again to ensure access count increments
    const recalled2 = await store.remember('sop:word_letter_export');
    assert.ok(recalled2);
    assert.strictEqual(recalled2.accessCount, 2);

    const procs = await store.rememberByNamespace('procedures');
    assert.strictEqual(procs.length, 1);
  });

  test('3. Remember: Semantic relevance and scored query recall', async () => {
    await store.learn({
      key: 'fact:sap_erp_credentials',
      namespace: 'credentials',
      content: 'SAP ERP requires corporate SSO certificate on port 8443',
      importance: 0.8,
      tags: ['sap', 'erp', 'sso']
    });

    await store.learn({
      key: 'fact:excel_macro_warning',
      namespace: 'guidelines',
      content: 'Never execute VBA macros from untrusted email attachments',
      importance: 0.95,
      tags: ['excel', 'security']
    });

    const matches = await store.rememberQuery('Word PDF export');
    assert.ok(matches.length >= 1);
    assert.strictEqual(matches[0].key, 'sop:word_letter_export');
    assert.ok(matches[0].score > 0.5);

    const secMatches = await store.rememberQuery('security macros');
    assert.ok(secMatches.length >= 1);
    assert.strictEqual(secMatches[0].key, 'fact:excel_macro_warning');
  });

  test('4. Forget: TTL expiration and Ebbinghaus cognitive retention decay', async () => {
    // 1. Add ephemeral memory with 20ms TTL
    await store.learn({
      key: 'ephemeral:temp_clipboard_token',
      namespace: 'temporary',
      content: 'Temporary one-time auth code: 829104',
      ttlMs: 25,
      importance: 0.2
    });

    // 2. Add low-importance stale memory with high decay
    await store.learn({
      key: 'stale:hover_tooltip_dismissed',
      namespace: 'telemetry',
      content: 'User dismissed introductory popup on canvas',
      importance: 0.05,
      decayRate: 0.9,
      accessCount: 0,
      createdAt: Date.now() - 30 * 24 * 3600 * 1000 // 30 days ago
    });

    // Sleep 40ms to trigger TTL expiration
    await new Promise(res => setTimeout(res, 40));

    // Trying to remember expired entry returns null and purges it
    const expiredRecall = await store.remember('ephemeral:temp_clipboard_token');
    assert.strictEqual(expiredRecall, null);

    // Run cognitive decay forgetting
    const forgotten = await store.forgetDecayed(0.15);
    assert.ok(forgotten >= 1);

    // Stale memory was forgotten
    const staleRecall = await store.remember('stale:hover_tooltip_dismissed');
    assert.strictEqual(staleRecall, null);

    // High importance SOP still remembered
    const sopRecall = await store.remember('sop:word_letter_export');
    assert.ok(sopRecall);
  });

  test('5. Delete: Explicit key deletion, namespace purge, and vacuum', async () => {
    const deleted = await store.delete('fact:sap_erp_credentials');
    assert.strictEqual(deleted, true);

    const check = await store.remember('fact:sap_erp_credentials');
    assert.strictEqual(check, null);

    // Delete namespace
    const countDeleted = await store.deleteNamespace('guidelines');
    assert.strictEqual(countDeleted, 1);

    // Clear everything
    await store.clear();
    const remaining = await store.count();
    assert.strictEqual(remaining, 0);
  });
});
