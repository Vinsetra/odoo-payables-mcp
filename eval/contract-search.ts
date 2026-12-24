// How often each way to search puts the right section first: the questions of contract-questions.json over the made-up contracts of
// contracts-example/. No Odoo. Paid, far below a cent: CONTRACTS_OPENAI_API_KEY in the environment or in the file ODOO_MCP_ENV names.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setting } from '../src/config.ts';
import { Contracts, type How } from '../src/contracts.ts';

type Question = { supplier: string; day: string; question: string; section: number | null };
const key = setting('CONTRACTS_OPENAI_API_KEY');
if (!key) throw new Error('CONTRACTS_OPENAI_API_KEY is not set');
const { questions } = JSON.parse(readFileSync(join(import.meta.dirname, 'contract-questions.json'), 'utf8')) as { questions: Question[] };
const contracts = Contracts.load(join(import.meta.dirname, '..', 'contracts-example'), key);

const ways: How[] = ['words', 'meaning', 'both'];
const rows = await Promise.all(
  questions.filter((q) => q.section !== null).map(async (q) => {
    const c = contracts.inForce(q.supplier, q.day);
    if (!c) throw new Error(`no contract with ${q.supplier} on ${q.day}`);
    const places = await Promise.all(ways.map(async (how) => (await contracts.rank(c, q.question, how)).map((i) => c.sections[i]!.number).indexOf(q.section!) + 1));
    return { q, c, places };
  }),
);
for (const { q, c, places } of rows) console.log(`${places.map((p) => (p || 'none').toString().padStart(4)).join(' ')}   ${c.file} §${q.section}  ${q.question}`);
const count = (way: number, top: number) => rows.filter((r) => r.places[way]! > 0 && r.places[way]! <= top).length;
console.log(JSON.stringify({ contracts: contracts.all.length, sections: contracts.all.reduce((n, c) => n + c.sections.length, 0), questions: rows.length, ...Object.fromEntries(ways.map((how, i) => [how, { first: count(i, 1), first_4: count(i, 4) }])) }, null, 1));
