// The extension for Claude Desktop: manifest.json says how the app starts the server and which fields it shows, and server.json is the
// entry in the MCP Registry. EXTENSION_DIR names an unpacked .mcpb, to start the file people download and not only this folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { FakeOdoo, KEY } from './fake-odoo.ts';
import { assertSays, startInstalled } from './start-installed.ts';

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
const start = (given: Record<string, string>) =>
  startInstalled({ command: manifest.server.mcp_config, fields: manifest.user_config, folder: ['__dirname', EXTENSION], empty: (placeholder) => placeholder }, given, home);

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

test('an old Node.js ends the server at once, and a wrong setting ends --check', () => {
  // Claude Desktop runs the server inside a program of its own that stays open. Here a timer does that.
  const stayOpen = 'setInterval(() => {}, 1000)';
  const run = (first: string, ...args: string[]) =>
    spawnSync(process.execPath, ['--import', `data:text/javascript,${first}`, join(EXTENSION, 'src/main.ts'), ...args], {
      env: { ODOO_URL: 'odoo.example.com', ODOO_API_KEY: KEY, HOME: home, USERPROFILE: home, LOCALAPPDATA: home },
      encoding: 'utf8',
      timeout: 10_000,
    });
  const old = run(`${stayOpen};delete Map.groupBy`);
  assert.equal(old.status, 1);
  assert.match(old.stderr, /^odoo-payables: this needs Node\.js 22 or later/);
  const check = run(stayOpen, '--check');
  assert.equal(check.status, 1);
  assert.match(check.stderr, /^odoo-payables: ODOO_URL/);
});

test('every field of the extension reaches its setting', async () => {
  const given = { odoo_url: url, odoo_api_key: KEY, odoo_db: 'demo', contracts_dir: join(REPO, 'contracts-example'), log_dir: 'off' };
  const all = await start(given);
  assert.deepEqual(all.tools, manifest.tools.map((t: { name: string }) => t.name).sort());
  assert.ok(!existsSync(join(home, 'odoo-payables-mcp')) && !existsSync(join(home, 'Library')), 'no log');
});

test('the extension stays when a setting is wrong or missing, and every way to it says which one', async () => {
  const given = { odoo_url: url, odoo_api_key: KEY };
  assertSays(await start({ ...given, price_tolerance: '21' }), /ODOO_PRICE_TOLERANCE_PERCENT must be a number from 0 to 20/);
  assertSays(await start({ ...given, odoo_db: KEY.replaceAll('r', 'a') }), /ODOO_DB holds an API key/);
  assertSays(await start({ ...given, contracts_dir: join(home, 'none') }), /the folder in ODOO_CONTRACTS_DIR cannot be read \(ENOENT\)/);
  assertSays(await start({ odoo_url: 'odoo.example.com', odoo_api_key: KEY }), /ODOO_URL must be a whole address/);
  assertSays(await start({ odoo_url: url }), /ODOO_API_KEY is not set/);
  assert.equal(odoo.calls.length, 0, 'it asks Odoo nothing');
});
