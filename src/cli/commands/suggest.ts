export const COMMANDS = ['start', 'setup', 'doctor', 'run', 'guide', 'shell', 'demo', 'observe', 'listen', 'mcp', 'config', 'web', 'audit', 'version', 'help'];

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** Known command within two typos of the input, or undefined. */
export function closestCommand(input: string): string | undefined {
  const [best] = COMMANDS.map((c) => ({ c, d: editDistance(input.toLowerCase(), c) })).sort((x, y) => x.d - y.d);
  return best.d <= 2 ? best.c : undefined;
}
