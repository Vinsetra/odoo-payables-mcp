// Started by an MCP client (Claude Code, Claude Desktop, Cursor) as a child process that talks over stdin and stdout.
// With --check it looks at the settings and the rights of the key, prints what it found, and ends.
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { leftOut, loadConfig } from './config.ts';
import { Contracts } from './contracts.ts';
import { buildServer } from './server.ts';
import { checkSetup } from './setup.ts';

try {
  const cfg = loadConfig();
  for (const name of leftOut()) console.error(`odoo-payables: ${name} is set in the environment and not in the file named by ODOO_MCP_ENV, so it is not used`);
  const contracts = cfg.contractsDir ? Contracts.load(cfg.contractsDir, cfg.contractsOpenAiKey) : undefined;
  if (process.argv.includes('--check')) {
    const { ok, lines } = await checkSetup(cfg, contracts);
    console.log(lines.join('\n'));
    process.exitCode = ok ? 0 : 1;
  } else {
    const handle = serveStdio(() => buildServer({ cfg, contracts }), { onerror: (e) => console.error(`odoo-payables: ${e.message}`) });
    console.error(`odoo-payables: ready, read only${contracts ? `, ${contracts.all.length} contracts` : ''}`);
    process.on('SIGINT', () => void handle.close());
  }
} catch (e) {
  // Claude Desktop keeps the process open around the server, so it has to end itself; the message goes out first.
  process.stderr.write(`odoo-payables: ${(e as Error).message}\n`, () => process.exit(1));
}
