import * as readline from 'node:readline';
import { SetupWizard } from '../SetupWizard.ts';
import { MCPServer } from '../../mcp/MCPServer.ts';
import { MCCAAgent } from '../../agent/MCCAAgent.ts';
import type { CliArgs } from './CliArgs.ts';

/** mcca mcp            -> MCP server over stdio (JSON-RPC, one message per line)
 *  mcca mcp install    -> register MCCA in Claude Desktop's config */
export async function cmdMcp(cli: CliArgs): Promise<void> {
  if (cli.args[1]?.toLowerCase() === 'install') {
    const res = new SetupWizard().installMcpServer();
    console.log(`[MCCA MCP Install]: ${res.message} ${res.targetFile ? `(${res.targetFile})` : ''}`);
    return;
  }
  const server = new MCPServer(new MCCAAgent({ simulate: cli.simulate, persistAudit: true }));
  await server.initialize();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    try {
      const resp = await server.handleJsonRpc(line.trim());
      if (resp) process.stdout.write(resp + '\n');
    } catch (err: any) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: err.message } }) + '\n');
    }
  });
}
