import { describe, it } from 'node:test';
import assert from 'node:assert';
import { MCPServer, MCP_PROTOCOL_VERSION } from '../../src/mcp/MCPServer.ts';
import { MCCAAgent } from '../../src/agent/MCCAAgent.ts';

// Protocol unit tests run headless: the agent uses the simulated desktop explicitly.
const simServer = () => new MCPServer(new MCCAAgent({ simulate: true }));

describe('MCPServer for Mercury Agent Integration Test Suite', () => {
  it('1. Handles initialize handshake compliant with MCP 2026-07-01', async () => {
    const server = simServer();
    const req = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2026-07-01' }
    });

    const res = await server.handleJsonRpc(req);
    const parsed = JSON.parse(res);

    assert.strictEqual(parsed.id, 1);
    assert.strictEqual(parsed.result.protocolVersion, MCP_PROTOCOL_VERSION);
    assert.strictEqual(parsed.result.serverInfo.name, 'mcca-desktop-controller');
  });

  it('2. Exposes desktop computer-use tools via tools/list', async () => {
    const server = simServer();
    const req = JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {}
    });

    const res = await server.handleJsonRpc(req);
    const parsed = JSON.parse(res);

    assert.strictEqual(parsed.id, 2);
    const toolNames = parsed.result.tools.map((t: any) => t.name);
    assert.ok(toolNames.includes('mcca_execute_goal'), 'Missing mcca_execute_goal');
    assert.ok(toolNames.includes('mcca_inspect_screen'), 'Missing mcca_inspect_screen');
    assert.ok(toolNames.includes('mcca_system_status'), 'Missing mcca_system_status');
    assert.ok(toolNames.includes('mcca_remember_knowledge'), 'Missing mcca_remember_knowledge');
  });

  it('3. Executes mcca_system_status via tools/call', async () => {
    const server = simServer();
    const req = JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'mcca_system_status',
        arguments: {}
      }
    });

    const res = await server.handleJsonRpc(req);
    const parsed = JSON.parse(res);

    assert.strictEqual(parsed.id, 3);
    assert.ok(parsed.result.content[0].text);
    const status = JSON.parse(parsed.result.content[0].text);
    assert.strictEqual(status.osOnline, true);
    assert.strictEqual(status.auditIntegrityVerified, true);
  });

  it('4. Executes autonomous desktop goal via tools/call', async () => {
    const server = simServer();
    const req = JSON.stringify({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'mcca_execute_goal',
        arguments: {
          goal: 'Open Word and write document',
          maxIterations: 5
        }
      }
    });

    const res = await server.handleJsonRpc(req);
    const parsed = JSON.parse(res);

    assert.strictEqual(parsed.id, 4);
    const taskReport = JSON.parse(parsed.result.content[0].text);
    assert.strictEqual(taskReport.success, true);
    assert.ok(taskReport.auditSignature);
  });
});
