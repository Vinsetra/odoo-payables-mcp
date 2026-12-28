// Writes plugin/server from src: `npm run plugin`. A plugin is installed as it lies in the repository, without `npm ci`, so it carries
// the packages it needs. Each file of src becomes one file with its comments kept and only its types taken out. The packages go to
// server/vendor, unminified, one file for each part.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { rolldown } from 'rolldown';
import ts from 'typescript';

const REPO = resolve(import.meta.dirname, '..');
const SDK = '@modelcontextprotocol/server';

// The file of server/vendor that stands for each package src imports.
const VENDORED: Record<string, string> = { [SDK]: 'mcp-server', [`${SDK}/stdio`]: 'mcp-stdio', 'zod/v4': 'zod' };

// The SDK checks JSON Schemas it is given as plain JSON with Ajv, 290 KB in one file. This server describes its tools with zod and never
// comes there, so the plugin has the small checker the SDK brings for Cloudflare Workers.
const SHIMS = `import process from 'node:process';
export { CfWorkerJsonSchemaValidator as DefaultJsonSchemaValidator } from '${SDK}/validators/cf-worker';
export { process };`;

// Libraries that lie inside the files of the SDK. Their packages are not installed here, so their licences are kept in tools/licenses.
const INSIDE_SDK: Record<string, string> = { '@cfworker+json-schema@4.1.1': 'json-schema.txt', 'content-type@1.0.5': 'content-type.txt' };

// The notice stands in the comments of these packages, which the build leaves out, and not in their licence file.
const COPYRIGHT: Record<string, string> = { '@opentelemetry/api': 'Copyright The OpenTelemetry Authors' };

/** The names that the files of src take from each file of server/vendor. */
type Taken = Map<string, Set<string>>;

function compile(text: string, name: string, taken: Taken): string {
  const out = ts.transpileModule(text, {
    fileName: name,
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true, newLine: ts.NewLineKind.LineFeed },
  });
  if (out.diagnostics?.length) throw new Error(`${name}: ${ts.flattenDiagnosticMessageText(out.diagnostics[0]!.messageText, ' ')}`);
  const code = out.outputText.replace(/^((?:import|export) .*?from )'([^']+)'/gm, (whole, before, from: string) => {
    if (from.startsWith('node:')) return whole;
    if (from === '../package.json') return `${before}'../.claude-plugin/plugin.json'`; // the version stands there too
    if (/^\.\/\w+\.ts$/.test(from)) return `${before}'${from.replace(/\.ts$/, '.mjs')}'`;
    if (VENDORED[from]) return `${before}'./vendor/${VENDORED[from]}.mjs'`;
    throw new Error(`${name} imports ${from}, which the plugin does not have`);
  });
  // An import written in another way would find its package in the repository, and nothing where the plugin is installed.
  for (const { fileName: from } of ts.preProcessFile(code, true, true).importedFiles) {
    if (!/^(node:|\.\/(vendor\/)?[\w-]+\.mjs$|\.\.\/\.claude-plugin\/plugin\.json$)/.test(from)) throw new Error(`${name} imports ${from}: write it as one line, import … from '…'`);
  }
  take(code, name, taken);
  return code;
}

/** Adds the names that one file uses to `taken`, and refuses a use that does not show the name. */
function take(code: string, file: string, taken: Taken): void {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.ES2023, true);
  const whole = new Map<string, Set<string>>(); // by the name that stands for a whole package: import * as z
  for (const line of source.statements) {
    if (!(ts.isImportDeclaration(line) || ts.isExportDeclaration(line)) || !line.moduleSpecifier) continue;
    const from = /^\.\/vendor\/(.+)\.mjs$/.exec((line.moduleSpecifier as ts.StringLiteral).text)?.[1];
    if (!from) continue;
    const names = taken.get(from) ?? new Set<string>();
    taken.set(from, names);
    const list = ts.isImportDeclaration(line) ? !line.importClause?.name && line.importClause?.namedBindings : line.exportClause;
    if (!list || ts.isNamespaceExport(list)) throw new Error(`${file} takes ${from} without naming what it needs`);
    if (ts.isNamespaceImport(list)) whole.set(list.name.text, names);
    else for (const e of list.elements) names.add((e.propertyName ?? e.name).text);
  }
  const look = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && whole.has(node.text) && !ts.isNamespaceImport(node.parent)) {
      const at = node.parent;
      if (ts.isPropertyAccessExpression(at) && at.expression === node) whole.get(node.text)!.add(at.name.text);
      else if (!ts.isPropertyAccessExpression(at) && !(ts.isPropertyAssignment(at) && at.name === node)) throw new Error(`${file} uses ${node.text} without a name after it, so the build cannot see what it needs`);
    }
    ts.forEachChild(node, look);
  };
  look(source);
}

/** The files of server/vendor. They export only the names that src uses, so that the rest of the packages is left out. */
async function vendor(taken: Taken): Promise<Map<string, string>> {
  const entries = Object.fromEntries(Object.entries(VENDORED).map(([from, file]) => [file, `export { ${[...(taken.get(file) ?? [])].sort().join(', ')} } from '${from}';`]));
  const bundle = await rolldown({
    cwd: REPO,
    input: Object.fromEntries(Object.keys(entries).map((name) => [name, `entry:${name}`])),
    platform: 'node',
    onLog(level, log) {
      if (level === 'warn') throw new Error(log.message); // such as an import that is not found and would be dropped
    },
    plugins: [
      {
        name: 'plugin-entries',
        resolveId(id) {
          if (id.startsWith('entry:')) return `\0${id}`;
          return id === `${SDK}/_shims` ? '\0shims' : undefined;
        },
        load(id) {
          if (id === '\0shims') return SHIMS;
          return id.startsWith('\0entry:') ? entries[id.slice('\0entry:'.length)] : undefined;
        },
      },
    ],
  });
  try {
    const { output } = await bundle.generate({
      format: 'esm',
      minify: false,
      comments: { jsdoc: false }, // with them one file of the SDK passes 256 KB
      entryFileNames: '[name].mjs',
      chunkFileNames: '[name].mjs',
      codeSplitting: {
        groups: [
          { name: 'zod-core', test: /node_modules[\\/]zod[\\/]v4[\\/](core|locales)/ },
          { name: 'zod-classic', test: /node_modules[\\/]zod[\\/]/ },
          { name: 'opentelemetry-api', test: /node_modules[\\/]@opentelemetry[\\/]/ },
          { name: 'mcp-schemas', test: /node_modules[\\/]@modelcontextprotocol[\\/]core[\\/]/ },
          { name: 'mcp-protocol', test: /node_modules[\\/]@modelcontextprotocol[\\/]server[\\/]dist[\\/]src-/ },
          { name: 'mcp-sdk', test: /node_modules[\\/]@modelcontextprotocol[\\/]/ },
        ],
      },
    });
    const files = new Map<string, string>();
    const licenses = new Map<string, string>();
    const met = new Set<string>();
    for (const file of output) {
      if (file.type !== 'chunk') throw new Error(`unexpected file ${file.fileName}`);
      const from = new Set<string>();
      for (const id of file.moduleIds.filter((id) => !id.startsWith('\0'))) {
        const folder = /^.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+/.exec(id)![0];
        const { name, version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { name: string; version: string };
        from.add(`${name} ${version}`);
        licenses.set(`${name} ${version}`, (COPYRIGHT[name] ? `${COPYRIGHT[name]}\n\n` : '') + readFileSync(join(folder, 'LICENSE'), 'utf8'));
        for (const [, inside] of readFileSync(id, 'utf8').matchAll(/^\/\/#region .*\/\.pnpm\/([^/]+)\//gm)) {
          if (!INSIDE_SDK[inside!]) throw new Error(`${id} has ${inside} inside: add its licence to tools/licenses`);
          met.add(inside!);
          licenses.set(inside!.replace('+', '/').replace(/@([^@]+)$/, ' $1'), readFileSync(join(REPO, 'tools/licenses', INSIDE_SDK[inside!]!), 'utf8'));
        }
      }
      // The Apache licence of the SDK asks to say that a file was changed.
      const note = from.size ? `// Taken from ${[...from].sort().join(', ')} by tools/build-plugin.ts: joined into one file, without what is not used. See LICENSES.txt.\n` : '';
      files.set(file.fileName, note + file.code);
    }
    const gone = Object.keys(INSIDE_SDK).filter((inside) => !met.has(inside));
    if (gone.length) throw new Error(`the SDK no longer names ${gone.join(', ')} in its files: see what it has inside now, and whose licence it needs`);
    files.set('LICENSES.txt', [...licenses].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, text]) => `==== ${name} ====\n\n${text.trim()}\n`).join('\n'));
    return files;
  } finally {
    await bundle.close();
  }
}

/** Every file of plugin/server by its path from there. */
export async function buildPlugin(): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const taken: Taken = new Map();
  for (const name of readdirSync(join(REPO, 'src')).sort()) {
    files.set(name.replace(/\.ts$/, '.mjs'), compile(readFileSync(join(REPO, 'src', name), 'utf8').replaceAll('\r\n', '\n'), name, taken));
  }
  for (const [name, text] of await vendor(taken)) files.set(`vendor/${name}`, text.replaceAll('\r\n', '\n'));
  return files;
}

if (import.meta.main) {
  const out = join(REPO, 'plugin', 'server');
  const files = await buildPlugin();
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'vendor'), { recursive: true });
  for (const [name, text] of files) {
    writeFileSync(join(out, name), text);
    console.log(`${String(Buffer.byteLength(text)).padStart(7)} ${name}`);
  }
}
