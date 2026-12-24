// The action log: one JSON line per call, one file per day, on this computer only. stdout belongs to the protocol, so nothing here
// writes to it. The log holds what was asked (supplier names, invoice numbers, amounts) and never the key.
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export type Entry = { run: string; odoo: string; tool: string; outcome: 'ok' | 'error'; args?: unknown; detail?: unknown; ms?: number };

// Only files with this name are ever deleted: the folder may hold something else.
const NAME = /^odoo-payables-mcp-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const today = () => new Date().toISOString().slice(0, 10);

export class ActionLog {
  readonly #dir: string | null;
  readonly #days: number;
  #swept = '';
  /** Without a folder nothing is written. */
  constructor(dir: string | null, days: number) {
    this.#dir = dir;
    this.#days = days;
    if (dir && existsSync(dir)) this.#sweep(today()); // old files go even when nobody asks anything
  }

  /** A full disk does not hide the books: a failure goes to stderr and the answer goes to the client. */
  write(entry: Entry): void {
    if (!this.#dir) return;
    try {
      const at = new Date().toISOString();
      const day = at.slice(0, 10);
      mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
      if (this.#swept !== day) this.#sweep(day);
      appendFileSync(join(this.#dir, `odoo-payables-mcp-${day}.jsonl`), JSON.stringify({ at, ...entry }) + '\n', { encoding: 'utf8', mode: 0o600 });
    } catch (e) {
      console.error(`action log: ${(e as Error).message}`);
    }
  }

  #sweep(day: string): void {
    this.#swept = day;
    const oldest = new Date(Date.parse(day) - (this.#days - 1) * 86_400_000).toISOString().slice(0, 10);
    try {
      for (const f of readdirSync(this.#dir!)) {
        const m = NAME.exec(f);
        if (m && m[1]! < oldest) this.#remove(f);
      }
    } catch (e) {
      console.error(`action log: ${(e as Error).message}`);
    }
  }

  /** A file held open by another program stays until the next time: today's calls are still written. */
  #remove(file: string): void {
    try {
      rmSync(join(this.#dir!, file), { force: true });
    } catch (e) {
      console.error(`action log: ${(e as Error).message}`);
    }
  }
}
