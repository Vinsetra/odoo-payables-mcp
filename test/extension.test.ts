// The extension for Claude Desktop: manifest.json says how the app starts the server and which fields it shows, and server.json is the
// entry in the MCP Registry. EXTENSION_DIR names an unpacked .mcpb, to start the file people download and not only this folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { FakeOdoo, KEY } from './fake-odoo.ts';

const REPO = resolve(import.meta.dirname, '..');
const EXTENSION = resolve(process.env.EXTENSION_DIR ?? REPO);
const json = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
const manifest = json(EXTENSION, 'manifest.json');

let odoo: FakeOdoo;
let url: string;
let home: string;
beforeEach(async () => {
  odoo = new FakeOdoo();
  url = await odoo.start();
  home = mkdtempSync(join(tmpdir(), 'mcp-extension-'));
});
afterEach(async () => {
  await odoo.stop();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

/** Starts the server as Claude Desktop does: a field that was left empty and has no default stays in the environment as its placeholder. */
async function start(fields: Record<string, string>) {
  const values: Record<string, string> = { __dirname: EXTENSION };
  for (const [name, field] of Object.entries<{ default?: unknown }>(manifest.user_config)) {
    const value = fields[name] ?? field.default;
    if (value !== undefined) values[`user_config.${name}`] = String(value);
  }
  const fill = (text: string) => text.replace(/\$\{([^}]+)\}/g, (whole, name) => values[name] ?? whole);
  const { command, args, env } = manifest.server.mcp_config;
  assert.equal(command, 'node');
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: args.map(fill),
    env: { ...Object.fromEntries(Object.entries<string>(env).map(([k, v]) => [k, fill(v)])), HOME: home, USERPROFILE: home, LOCALAPPDATA: home, XDG_STATE_HOME: home },
    stderr: 'pipe',
  });
  let said = '';
  transport.stderr!.on('data', (d) => (said += d));
  const client = new Client({ name: 'test', version: '1' });
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    const orders = await client.callTool({ name: 'list_purchase_orders', arguments: {} });
    return { tools, orders, said, server: client.getServerVersion() };
  } catch (e) {
    if (!said) throw e;
    return { tools: [], orders: undefined, said, server: undefined };
  } finally {
    await client.close();
  }
}

test('one version in the package, the extension and the registry entry', () => {
  const { version } = json(REPO, 'package.json');
  const entry = json(REPO, 'server.json');
  assert.deepEqual([json(EXTENSION, 'package.json').version, manifest.version, entry.version], [version, version, version]);
  assert.equal(entry.packages[0].identifier, `https://github.com/Vinsetra/odoo-payables-mcp/releases/download/v${version}/odoo-payables-mcp.mcpb`);
  assert.ok(entry.description.length <= 100, 'the registry takes up to 100 characters');
  assert.ok(existsSync(join(EXTENSION, manifest.icon)));
});

test('the extension starts with the required fields alone', async () => {
  const { tools, orders, said, server } = await start({ odoo_url: url, odoo_api_key: KEY });
  assert.equal(said.trim(), 'odoo-payables: ready, read only');
  assert.equal(server?.version, manifest.version);
  assert.notEqual(orders?.isError, true);
  assert.deepEqual(tools, manifest.tools.map((t: { name: string }) => t.name).filter((n: string) => n !== 'find_contract_terms').sort());
  assert.ok(existsSync(join(home, 'odoo-payables-mcp')) || existsSync(join(home, 'Library')), 'the log is on');
});

test('a wrong setting ends the server at once', () => {
  // Claude Desktop runs the server inside a program of its own that stays open. Here a timer does that.
  const stayOpen = 'data:text/javascript,setInterval(() => {}, 1000)';
  const { status, stderr } = spawnSync(process.execPath, ['--import', stayOpen, join(EXTENSION, 'src/main.ts')], {
    env: { ODOO_URL: 'odoo.example.com', ODOO_API_KEY: KEY, HOME: home, USERPROFILE: home, LOCALAPPDATA: home },
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.equal(status, 1);
  assert.match(stderr, /^odoo-payables: ODOO_URL/);
});

test('every field of the extension reaches its setting', async () => {
  const given = { odoo_url: url, odoo_api_key: KEY, odoo_db: 'demo', contracts_dir: join(REPO, 'contracts-example'), log_dir: 'off' };
  const all = await start(given);
  assert.deepEqual(all.tools, manifest.tools.map((t: { name: string }) => t.name).sort());
  assert.ok(!existsSync(join(home, 'odoo-payables-mcp')) && !existsSync(join(home, 'Library')), 'no log');
  assert.match((await start({ ...given, price_tolerance: '21' })).said, /ODOO_PRICE_TOLERANCE_PERCENT must be a number from 0 to 20/);
  assert.match((await start({ ...given, odoo_db: KEY.replaceAll('r', 'a') })).said, /ODOO_DB holds an API key/);
});
