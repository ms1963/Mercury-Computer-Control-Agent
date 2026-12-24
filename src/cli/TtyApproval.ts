import * as readline from 'node:readline';
import type { UserApprovalHandler, UserApprovalRequest } from '../safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';

/** Asks a yes/no question on the terminal. Resolves false when stdin is not a TTY (never auto-approve). */
export async function askYesNo(question: string, input = process.stdin, output = process.stderr): Promise<boolean> {
  if (!(input as any).isTTY) return false;
  const rl = readline.createInterface({ input, output });
  try {
    const answer: string = await new Promise((resolve) => rl.question(`${question} [y/N] `, resolve));
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/** Approval handler for interactive CLI use: prompts on the TTY, denies when unattended. */
export const ttyApprovalHandler: UserApprovalHandler = async (req: UserApprovalRequest) => {
  if (!process.stdin.isTTY) {
    process.stderr.write(`[MCCA Safety] Approval required but no interactive terminal; denied: ${req.reason}\n`);
    return false;
  }
  process.stderr.write(`\n[MCCA Safety] Approval required${req.category ? ` (${req.category})` : ''}:\n  ${req.reason}\n`);
  return askYesNo('Allow this?');
};
