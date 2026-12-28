// Settings come from a file of KEY=VALUE lines when ODOO_MCP_ENV names one, otherwise from environment variables. Never from both: a
// variable left by another tool would send the key of the file to another address.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export type Config = {
  url: string;
  db?: string;
  /** Key of an Odoo user who may only read accounting. */
  readKey: string;
  /** How far a billed price may be from the order's, in percent. */
  priceTolerancePercent: number;
  /** Folder with the contracts of the suppliers. Without it there is no tool that searches them. */
  contractsDir?: string;
  /** Key for the search by meaning. It has a name of its own, so that a key meant for something else never sends a contract out. */
  contractsOpenAiKey?: string;
  /** Null: no log. */
  logDir: string | null;
  /** How many days of the log are kept. */
  logDays: number;
};

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];

function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new Error(`the file named by ODOO_MCP_ENV cannot be read (${(e as NodeJS.ErrnoException).code})`);
  }
  if (text.includes(String.fromCharCode(0))) throw new Error('the file named by ODOO_MCP_ENV is not UTF-8 text: save it again with the encoding UTF-8');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const eq = line.indexOf('=');
    if (!line || line.startsWith('#') || eq < 1) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return out;
}

// The key travels in a header, so it goes over https, or over http to this computer only. The messages never repeat the value: a
// wrong address may be a secret pasted into the wrong line.
export function checkAddress(value: string): string {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new Error('ODOO_URL must be a whole address, for example https://your-odoo.example.com');
  }
  if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
    throw new Error('ODOO_URL must be the bare address, without a user, path or query, for example https://your-odoo.example.com');
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.includes(u.hostname))) {
    throw new Error('ODOO_URL must be https; http is allowed for this computer only');
  }
  return u.origin;
}

type Env = Record<string, string | undefined>;

/** Where programs of this system keep their logs, so that names and amounts do not land in a folder that is copied or committed. */
export function defaultLogDir(env: Env = process.env, platform: string = process.platform, home = homedir()): string {
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'odoo-payables-mcp', 'logs');
  if (platform === 'darwin') return join(home, 'Library', 'Logs', 'odoo-payables-mcp');
  return join(env.XDG_STATE_HOME || join(home, '.local', 'state'), 'odoo-payables-mcp');
}

// Claude Desktop passes the placeholder of a field that was left empty in the extension as it stands in manifest.json.
const NOT_FILLED_IN = /^\$\{user_config\.\w+\}$/;

const reader = (env: Env) => {
  const from = env.ODOO_MCP_ENV ? parseEnvFile(env.ODOO_MCP_ENV) : env;
  return (name: string) => (from[name] && !NOT_FILLED_IN.test(from[name]!) ? from[name] : undefined);
};
const SETTINGS = ['ODOO_URL', 'ODOO_DB', 'ODOO_API_KEY', 'ODOO_PRICE_TOLERANCE_PERCENT', 'ODOO_CONTRACTS_DIR', 'CONTRACTS_OPENAI_API_KEY', 'ODOO_MCP_LOG_DIR', 'ODOO_MCP_LOG_DAYS'];
/** Settings that stand in the environment only while a file is named: the server works without them, and the person should know. */
export const leftOut = (env: Env = process.env) => {
  if (!env.ODOO_MCP_ENV) return [];
  const get = reader(env);
  return SETTINGS.filter((name) => env[name] && !get(name));
};
/** One setting, for the script in eval/ that needs no Odoo. */
export const setting = (name: string, env: Env = process.env) => reader(env)(name);

export function loadConfig(env: Env = process.env): Config {
  const get = reader(env);
  const need = (name: string) => {
    const v = get(name);
    if (!v) throw new Error(`${name} is not set${env.ODOO_MCP_ENV ? ' in the file named by ODOO_MCP_ENV' : ''}`);
    return v;
  };
  // The message does not repeat the value.
  const word = (name: string, value: string | undefined) => {
    if (value && !/^[\x21-\x7e]+$/.test(value)) throw new Error(`${name} holds a space or a character outside plain Latin text`);
    return value;
  };
  const tolerance = Number(get('ODOO_PRICE_TOLERANCE_PERCENT') ?? '0.5');
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 20) {
    throw new Error('ODOO_PRICE_TOLERANCE_PERCENT must be a number from 0 to 20');
  }
  const logDays = Number(get('ODOO_MCP_LOG_DAYS') ?? '30');
  if (!Number.isInteger(logDays) || logDays < 1 || logDays > 3650) throw new Error('ODOO_MCP_LOG_DAYS must be a whole number from 1 to 3650');
  const logDir = get('ODOO_MCP_LOG_DIR') ?? defaultLogDir(env);
  const noLog = logDir.toLowerCase() === 'off';
  // The client chooses the folder the server starts in, so a relative path would land anywhere.
  if (!noLog && !isAbsolute(logDir)) throw new Error('ODOO_MCP_LOG_DIR must be a full path, or off');
  const contractsDir = get('ODOO_CONTRACTS_DIR');
  if (contractsDir && !isAbsolute(contractsDir)) throw new Error('ODOO_CONTRACTS_DIR must be a full path');
  // The name of the database is printed and logged. The two lines stand side by side, and a key is easily pasted into the wrong one.
  const db = word('ODOO_DB', get('ODOO_DB'));
  if (db && /^(ro_)?[0-9a-f]{40}(_oak)?$/i.test(db)) throw new Error('ODOO_DB holds an API key. The name of the database belongs there, and the key in ODOO_API_KEY');
  return {
    url: checkAddress(need('ODOO_URL')),
    db,
    readKey: word('ODOO_API_KEY', need('ODOO_API_KEY'))!,
    priceTolerancePercent: tolerance,
    contractsDir,
    contractsOpenAiKey: word('CONTRACTS_OPENAI_API_KEY', get('CONTRACTS_OPENAI_API_KEY')),
    logDir: noLog ? null : resolve(logDir),
    logDays,
  };
}
