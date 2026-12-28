// The terms agreed with the suppliers: a folder of Markdown contracts, one search over the sections of the contract that was in force
// on the day of the order. By words, and, when a key for it is set, also by meaning (OpenAI embeddings): «sea freight» and «who
// carries the cost of transport» share no word. Without the key nothing leaves this computer.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { quoted } from './check.mjs';
import { postJson } from './http.mjs';
import { oneLine, visible } from './text.mjs';
const MODEL = 'text-embedding-3-small';
const DIMS = 512;
const URL = 'https://api.openai.com/v1/embeddings';
const TIMEOUT_MS = 15_000;
const TERMS = 4;
// Reciprocal rank fusion: 1 / (60 + place) from each list; the list by meaning counts twice.
const FUSION = 60;
const MEANING_COUNTS = 2;
/** The name of a file in a message: the supplier may have chosen it, so it stands in quotation marks as a name and not as a sentence of this server. */
const called = (file) => quoted(file, 100);
const codeOf = (e) => e.code;
/** 2026-02-30 is not a day: Date refuses it or turns it into another one. */
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
/** Front matter of `key: value` lines, then one section for each `## <number> <name>`. With a file that breaks this form the server reads nothing and names it. */
export function readContract(text, file) {
    const bad = (what) => {
        throw new Error(`${called(file)}: ${what}`);
    };
    // Without the characters nobody sees, so that the model reads the term a person reads.
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(visible(text)) ?? bad('no block of settings between two lines of ---');
    const meta = new Map();
    for (const line of m[1].split(/\r?\n/)) {
        const [, key, value] = /^([a-z]+):\s*(.*?)\s*$/.exec(line) ?? bad('a line that is not «key: value»');
        meta.set(key, value.replace(/^"(.*)"$/, '$1'));
    }
    const need = (key) => meta.get(key) || bad(`no ${key}`);
    const [from, until] = [need('from'), need('to')];
    const to = until === 'null' ? null : until;
    if (!isDay(from) || (to !== null && (!isDay(to) || to < from)))
        bad('its days must be real days written YYYY-MM-DD, the first before the last');
    const [before, ...parts] = m[2].split(/^## /m);
    if (before.trim() || !parts.length)
        bad('every text stands under a heading «## <number> <name>»');
    const sections = parts.map((part) => {
        const [, number, name, body] = /^(\d+) ([^\r\n]+)\r?\n([\s\S]*)$/.exec(part) ?? bad('a heading must be «## <whole number> <name>»');
        if (!body.trim())
            bad(`section ${number} is empty`);
        return { number: Number(number), name: oneLine(name), text: body.trim().replace(/\s+/g, ' ') };
    });
    if (new Set(sections.map((s) => s.number)).size !== sections.length)
        bad('two sections have one number');
    return { file, supplier: need('supplier'), title: need('title'), version: need('version'), from, to, sections };
}
export function openAiEmbed(apiKey) {
    return async (texts) => {
        const { status, text } = await postJson(URL, { Authorization: `Bearer ${apiKey}` }, { model: MODEL, dimensions: DIMS, input: texts }, TIMEOUT_MS);
        if (status !== 200)
            throw new Error(`${MODEL}: HTTP ${status}`);
        let data;
        try {
            ({ data } = JSON.parse(text));
        }
        catch {
            throw new Error(`${MODEL}: the answer is not JSON`);
        }
        const vectors = [...(data ?? [])].sort((a, b) => a.index - b.index).map((d) => d.embedding);
        if (vectors.length !== texts.length || vectors.some((v) => v.length !== DIMS))
            throw new Error(`${MODEL}: the answer does not fit the question`);
        return vectors;
    };
}
const STOP = new Set('a an and any are as at be been but by can did do does for from had has have he if in into is it its may must not of on or our she should so than that the their them then there they this to us was we were what when where which who will with would you your'.split(' '));
/** Words in lower case without the common endings, so that «prices» finds «price». */
export const wordsOf = (text) => (text.toLowerCase().match(/[\p{L}\p{N}]+(?:[.,-][\p{L}\p{N}]+)*/gu) ?? []).filter((w) => !STOP.has(w)).map((w) => (/\d/.test(w) ? w : w.replace(/(?:ies|ing|ed|es|s|e|y)$/, '')));
const searchText = (c, s) => `${c.title}. ${s.name}. ${s.text}`;
/** The numbers of the sections by BM25; a section that shares no word with the question is left out. */
function byWords(c, question) {
    const texts = c.sections.map((s) => wordsOf(`${s.name} ${s.name} ${s.text}`));
    const mean = texts.reduce((n, t) => n + t.length, 0) / texts.length;
    const score = texts.map((t) => {
        let sum = 0;
        for (const w of new Set(wordsOf(question))) {
            const n = t.filter((x) => x === w).length;
            const df = texts.filter((x) => x.includes(w)).length;
            if (n)
                sum += Math.log(1 + (texts.length - df + 0.5) / (df + 0.5)) * ((n * 2.2) / (n + 1.2 * (0.25 + (0.75 * t.length) / mean)));
        }
        return sum;
    });
    return best(score, 0);
}
const cosine = (a, b) => {
    let [ab, aa, bb] = [0, 0, 0];
    for (let i = 0; i < a.length; i++)
        [ab, aa, bb] = [ab + a[i] * b[i], aa + a[i] ** 2, bb + b[i] ** 2];
    return ab / Math.sqrt(aa * bb);
};
const best = (score, above = -Infinity) => score.map((s, i) => [s, i]).filter(([s]) => s > above).sort((x, y) => y[0] - x[0] || x[1] - y[1]).map(([, i]) => i);
export class Contracts {
    all;
    #embed;
    // The numbers of one contract are asked for at the first question about it, so nothing is sent about the others.
    #vectors = new Map();
    constructor(all, embed) {
        for (const [i, a] of all.entries()) {
            for (const b of all.slice(i + 1)) {
                if (oneLine(a.supplier) === oneLine(b.supplier) && a.from <= (b.to ?? '9999') && b.from <= (a.to ?? '9999'))
                    throw new Error(`${called(a.file)} and ${called(b.file)}: two contracts of one supplier hold on the same day`);
            }
        }
        this.all = all;
        this.#embed = embed;
    }
    static load(dir, openAiKey) {
        let names;
        try {
            names = readdirSync(dir);
        }
        catch (e) {
            throw new Error(`the folder in ODOO_CONTRACTS_DIR cannot be read (${codeOf(e)})`);
        }
        const files = names.filter((f) => f.toLowerCase().endsWith('.md')).sort();
        if (!files.length)
            throw new Error('ODOO_CONTRACTS_DIR holds no contract (*.md)');
        // Node.js puts the whole path into its message, and this one goes to the model.
        const read = (f, how) => {
            try {
                return how(join(dir, f));
            }
            catch (e) {
                throw new Error(`${called(f)}: cannot be read (${codeOf(e)})`);
            }
        };
        // A link may lead out of the folder, to a file nobody meant to show.
        for (const f of files)
            if (!read(f, (path) => lstatSync(path)).isFile())
                throw new Error(`${called(f)}: not a file but a link or a folder. Put the contract itself here`);
        return new Contracts(files.map((f) => readContract(read(f, (path) => readFileSync(path, 'utf8')), f)), openAiKey ? openAiEmbed(openAiKey) : undefined);
    }
    /** The contracts with this supplier, whatever their days. */
    of(supplier) {
        return this.all.filter((c) => oneLine(c.supplier) === oneLine(supplier));
    }
    /** The contract with this supplier that holds on this day. */
    inForce(supplier, day) {
        return this.of(supplier).find((c) => c.from <= day && (c.to === null || c.to >= day)) ?? null;
    }
    async #meaning(c, question) {
        let sections = this.#vectors.get(c);
        if (!sections) {
            sections = this.#embed(c.sections.map((s) => searchText(c, s)));
            this.#vectors.set(c, sections);
            sections.catch(() => this.#vectors.delete(c)); // a failure is not kept
        }
        const [own, [asked]] = await Promise.all([sections, this.#embed([question])]);
        return best(own.map((v) => cosine(v, asked)));
    }
    /** Every section in the order of one way to search; `eval/contract-search.ts` compares the three. */
    async rank(c, question, how) {
        const words = how === 'meaning' ? [] : byWords(c, question);
        if (how === 'words')
            return words;
        const meaning = await this.#meaning(c, question);
        const at = (list, i, times) => (list.includes(i) ? times / (FUSION + 1 + list.indexOf(i)) : 0);
        return best(c.sections.map((_, i) => at(words, i, 1) + at(meaning, i, MEANING_COUNTS)), 0);
    }
    /** The closest sections. When the search by meaning fails, the one by words still answers and says so. */
    async search(c, question) {
        const pick = (list) => list.slice(0, TERMS).map((i) => c.sections[i]);
        if (!this.#embed)
            return { searched_by: 'words', sections: pick(await this.rank(c, question, 'words')) };
        try {
            return { searched_by: 'words_and_meaning', sections: pick(await this.rank(c, question, 'both')) };
        }
        catch (e) {
            return { searched_by: 'words', sections: pick(await this.rank(c, question, 'words')), failed: e.message };
        }
    }
}
