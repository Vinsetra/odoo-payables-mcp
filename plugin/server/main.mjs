// Started by an MCP client (Claude Code, Claude Desktop, Cursor) as a child process that talks over stdin and stdout.
// With --check it looks at the settings and the rights of the key, prints what it found, and ends.
import { serveStdio } from './vendor/mcp-stdio.mjs';
import { leftOut, loadConfig } from './config.mjs';
import { Contracts } from './contracts.mjs';
import { buildServer } from './server.mjs';
import { checkSetup } from './setup.mjs';
const onlyCheck = process.argv.includes('--check');
const say = (text) => console.error(`odoo-payables: ${text}`);
try {
    // The plugin holds plain JavaScript: an old Node.js would start it and fail in the middle of an answer.
    if (!Map.groupBy)
        throw new Error(`this needs Node.js 22 or later, and it was started with ${process.version}`);
    let deps;
    try {
        const cfg = loadConfig();
        for (const name of leftOut())
            say(`${name} is set in the environment and not in the file named by ODOO_MCP_ENV, so it is not used`);
        deps = { cfg, contracts: cfg.contractsDir ? Contracts.load(cfg.contractsDir, cfg.contractsOpenAiKey) : undefined };
    }
    catch (e) {
        if (onlyCheck)
            throw e;
        // Of a server that has ended a client shows only that it failed. This one stays, reads nothing, and each of its tools says what is wrong.
        const wrong = e.message;
        say(wrong);
        deps = { cfg: { url: 'https://odoo.invalid', readKey: '', priceTolerancePercent: 0.5, logDir: null, logDays: 1 }, wrong };
    }
    if (onlyCheck) {
        const { ok, lines } = await checkSetup(deps.cfg, deps.contracts);
        console.log(lines.join('\n'));
        process.exitCode = ok ? 0 : 1;
    }
    else {
        const handle = serveStdio(() => buildServer(deps), { onerror: (e) => say(e.message) });
        if (!deps.wrong)
            say(`ready, read only${deps.contracts ? `, ${deps.contracts.all.length} contracts` : ''}`);
        process.on('SIGINT', () => void handle.close());
    }
}
catch (e) {
    // Claude Desktop keeps the process open around the server, so it has to end itself; the message goes out first.
    process.stderr.write(`odoo-payables: ${e.message}\n`, () => process.exit(1));
}
