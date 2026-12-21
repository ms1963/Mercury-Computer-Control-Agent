#!/usr/bin/env node
import * as readline from 'node:readline';
import { MCPServer } from './MCPServer.ts';

async function runStdioServer() {
  const server = new MCPServer();
  await server.initialize();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false
  });

  rl.on('line', async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const response = await server.handleJsonRpc(trimmed);
      if (response) {
        process.stdout.write(response + '\n');
      }
    } catch (err: any) {
      const errResp = JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: err.message }
      });
      process.stdout.write(errResp + '\n');
    }
  });
}

runStdioServer().catch((err) => {
  console.error("Fatal MCP Server Error:", err);
  process.exit(1);
});
