// Starts the server the way a program does that has it installed: with the command and the fields its description file names.
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export type Installed = {
  command: { command: string; args: string[]; env: Record<string, string> };
  fields: Record<string, { default?: unknown }>;
  /** The placeholder of the folder and what stands for it. */
  folder: [string, string];
  /** What the program passes for a field that was left empty and has no default. */
  empty: (placeholder: string) => string;
  /** The Node.js that runs the server, when it is not the one of the test. */
  node?: string;
  /** Speak the 2026-07-28 protocol when the server knows it, instead of the one before. */
  modern?: boolean;
};

/** The server stays when a setting is wrong, and says which one: in its log, in its instructions and in the answer of a tool. */
export function assertSays({ tools, orders, said, instructions }: Awaited<ReturnType<typeof startInstalled>>, reason: RegExp) {
  assert.ok(tools.includes('list_purchase_orders'));
  assert.equal(orders.isError, true);
  for (const text of [said, instructions ?? '', JSON.stringify(orders.content)]) assert.match(text, reason);
  assert.doesNotMatch(said, /ready/);
}

export async function startInstalled(installed: Installed, given: Record<string, string>, home: string, invoice?: Record<string, unknown>) {
  const values: Record<string, string> = Object.fromEntries([installed.folder]);
  for (const [name, field] of Object.entries(installed.fields)) {
    const value = given[name] ?? field.default;
    values[`user_config.${name}`] = value === undefined ? installed.empty(`\${user_config.${name}}`) : String(value);
  }
  const fill = (text: string) => text.replace(/\$\{([^}]+)\}/g, (_, name) => {
    assert.ok(name in values, `nothing stands for ${name}`);
    return values[name]!;
  });
  const { command, args, env } = installed.command;
  assert.equal(command, 'node');
  const transport = new StdioClientTransport({
    command: installed.node ?? process.execPath,
    args: args.map(fill),
    env: { ...Object.fromEntries(Object.entries(env).map(([k, v]) => [k, fill(v)])), HOME: home, USERPROFILE: home, LOCALAPPDATA: home, XDG_STATE_HOME: home },
    stderr: 'pipe',
  });
  let said = '';
  transport.stderr!.on('data', (d) => (said += d));
  const client = new Client({ name: 'test', version: '1' }, installed.modern ? { versionNegotiation: { mode: 'auto' } } : {});
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    const orders = await client.callTool({ name: 'list_purchase_orders', arguments: {} });
    const check = invoice && (await client.callTool({ name: 'check_vendor_invoice', arguments: invoice }));
    return { tools, orders, check, said, server: client.getServerVersion(), instructions: client.getInstructions() };
  } finally {
    await client.close();
  }
}
