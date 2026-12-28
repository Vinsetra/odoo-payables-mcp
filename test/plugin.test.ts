// The plugin for Claude Code: the folder plugin/ is installed as it lies in the repository. PLUGIN_NODE names another Node.js to start it with.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { buildPlugin } from '../tools/build-plugin.ts';
import { FakeOdoo, KEY } from './fake-odoo.ts';
import { assertSays, startInstalled } from './start-installed.ts';

const REPO = resolve(import.meta.dirname, '..');
const PLUGIN = join(REPO, 'plugin');
const text = (...path: string[]) => readFileSync(join(REPO, ...path), 'utf8');
const plugin = JSON.parse(text('plugin/.claude-plugin/plugin.json'));
const manifest = JSON.parse(text('manifest.json'));

let odoo: FakeOdoo;
let url: string;
let home: string;
let installed: string;
beforeEach(async () => {
  odoo = new FakeOdoo();
  url = await odoo.start();
  home = mkdtempSync(join(tmpdir(), 'mcp-plugin-'));
  installed = join(home, 'installed');
  cpSync(PLUGIN, installed, { recursive: true }); // here it finds no package in node_modules of the repository
});
afterEach(async () => {
  await odoo.stop();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

/** Starts the server as Claude Code does: a field that was left empty and has no default is an empty variable (seen in Claude Code 2.1.358). */
const start = (given: Record<string, string>, invoice?: Record<string, unknown>, modern = false) =>
  startInstalled(
    { command: plugin.mcpServers['odoo-payables'], fields: plugin.userConfig, folder: ['CLAUDE_PLUGIN_ROOT', installed], empty: () => '', node: process.env.PLUGIN_NODE, modern },
    given,
    home,
    invoice,
  );

test('plugin/server is what `npm run plugin` writes from src', async () => {
  const built = await buildPlugin();
  const there = readdirSync(join(PLUGIN, 'server'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(join(PLUGIN, 'server').length + 1).replaceAll('\\', '/'));
  assert.deepEqual(there.sort(), [...built.keys()].sort());
  for (const [name, code] of built) assert.ok(code === text('plugin/server', name), `plugin/server/${name} is old: run npm run plugin`);
});

test('no file is too large for the plugin directory to read', () => {
  for (const f of readdirSync(PLUGIN, { recursive: true, withFileTypes: true })) {
    if (f.isFile()) assert.ok(statSync(join(f.parentPath, f.name)).size < 256 * 1024, f.name);
  }
});

test('the plugin has the version, the fields and the licence of the extension', () => {
  assert.equal(plugin.version, JSON.parse(text('package.json')).version);
  assert.deepEqual(plugin.userConfig, manifest.user_config);
  // Claude Code passes on the variables of the person. Empty, these two take nothing from there: neither another Odoo nor a key.
  assert.deepEqual(plugin.mcpServers['odoo-payables'].env, { ...manifest.server.mcp_config.env, ODOO_MCP_ENV: '', CONTRACTS_OPENAI_API_KEY: '' });
  assert.equal(text('plugin/LICENSE'), text('LICENSE'));
  assert.ok(readFileSync(join(PLUGIN, 'icon.png')).equals(readFileSync(join(REPO, 'icon.png'))));
});

for (const modern of [true, false]) test(`the plugin starts with the required fields alone and checks an invoice, in the ${modern ? '2026-07-28 protocol' : 'protocol before it'}`, async () => {
  const invoice = { order: 'P00058', supplier: 'Harrowgate Rotor Works', invoice_number: 'HRW-901', invoice_date: '2026-12-20', currency: 'USD', net_total: 645, lines: [{ product_code: 'PRP-1555', quantity: 100, price_unit: 6.45 }] };
  const { tools, orders, check, said, server } = await start({ odoo_url: url, odoo_api_key: KEY }, invoice, modern);
  assert.equal(said.trim(), 'odoo-payables: ready, read only');
  assert.equal(server?.version, plugin.version);
  assert.notEqual(orders?.isError, true);
  assert.deepEqual(tools, manifest.tools.map((t: { name: string }) => t.name).filter((n: string) => n !== 'find_contract_terms').sort());
  assert.match(JSON.stringify(check?.structuredContent ?? check), /PRP-1555: billed at 6\.45, ordered at 6\.2 before tax/);
  assert.ok(existsSync(join(home, 'odoo-payables-mcp')) || existsSync(join(home, 'Library')), 'the log is on');
});

test('every field of the plugin reaches its setting', async () => {
  const given = { odoo_url: url, odoo_api_key: KEY, odoo_db: 'demo', contracts_dir: join(REPO, 'contracts-example'), log_dir: 'off' };
  const all = await start(given);
  assert.deepEqual(all.tools, manifest.tools.map((t: { name: string }) => t.name).sort());
  assert.ok(!existsSync(join(home, 'odoo-payables-mcp')) && !existsSync(join(home, 'Library')), 'no log');
});

test('the plugin stays when a setting is wrong or missing, and every way to it says which one', async () => {
  const given = { odoo_url: url, odoo_api_key: KEY };
  assertSays(await start({ ...given, price_tolerance: '21' }), /ODOO_PRICE_TOLERANCE_PERCENT must be a number from 0 to 20/);
  assertSays(await start({ ...given, odoo_db: KEY.replaceAll('r', 'a') }), /ODOO_DB holds an API key/);
  assertSays(await start({ ...given, contracts_dir: join(home, 'none') }), /the folder in ODOO_CONTRACTS_DIR cannot be read \(ENOENT\)/);
  assertSays(await start({ odoo_url: 'odoo.example.com', odoo_api_key: KEY }), /ODOO_URL must be a whole address/);
  assertSays(await start({ odoo_url: url }), /ODOO_API_KEY is not set/);
  assert.equal(odoo.calls.length, 0, 'it asks Odoo nothing');
});
