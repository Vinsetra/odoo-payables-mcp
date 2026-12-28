// Calls to Odoo 19 and 20 over JSON-2: POST {url}/json/2/{model}/{method}, the key in the Authorization header, arguments by name.
// JSON-2 runs any public method the key's user may call, so this file holds a fixed list and refuses everything else before the key
// leaves this process. Odoo's own access rights are the second wall behind it.
import pkg from '../package.json' with { type: 'json' };
import type { Config } from './config.ts';
import { NoAnswer, postJson } from './http.ts';
import { oneLine } from './text.ts';

const TIMEOUT_MS = 30_000;
const PAGE = 1000;

/** A failure with a text that may be shown to the model. `detail` is for the log. */
export class OdooFailure extends Error {
  readonly detail: string;
  constructor(message: string, detail = '') {
    super(message);
    this.name = 'OdooFailure';
    this.detail = detail;
  }
}
/** More records than a tool reads. */
export class TooMany extends OdooFailure {}

// Odoo's error body also carries a traceback in `debug`. It is never read here, so it reaches neither the model nor the log.
function explain(cfg: Config, status: number, body: unknown): OdooFailure {
  const b = (body && typeof body === 'object' ? body : {}) as { name?: unknown; message?: unknown };
  const said = (v: unknown, max: number) => (typeof v === 'string' ? oneLine(v.replaceAll(cfg.readKey, '***'), max) : '');
  const message = said(b.message, 400);
  const detail = `${status} ${said(b.name, 120)} ${message}`.trim();
  if (status >= 300 && status < 400) return new OdooFailure('ODOO_URL leads to another address. Put the final https address there.', detail);
  if (status === 404) return new OdooFailure('Odoo does not know this address, model or database. When one server holds several databases, ODOO_DB names the right one.', detail);
  // An error of Odoo itself has a name. Without one it is a page of whatever stands in front.
  if (typeof b.name !== 'string') return new OdooFailure(`The answer (${status}) did not come from Odoo itself. A web server or a sign-in page in front of it may have refused the request, or not reached Odoo.`, detail);
  if (status === 401) return new OdooFailure('Odoo did not accept the API key: it is wrong, removed or expired. No call will work until a person makes a new key in Odoo (My Preferences > Security), puts it into ODOO_API_KEY and starts this server again.', detail);
  if (status === 403) return new OdooFailure('Odoo refused: the user of this key has no right to do that.', detail);
  // What Odoo says may repeat a text typed in there, so it goes to the log.
  return new OdooFailure(`Odoo failed (${status}). The log of this server, unless it is off, has its words.`, detail);
}

const NO_ANSWER: Record<NoAnswer['why'], string> = {
  late: `Odoo did not answer within ${TIMEOUT_MS / 1000} seconds.`,
  cancelled: 'The call was cancelled.',
  'too large': 'The answer of Odoo is too large for this tool.',
  unreachable: 'Odoo cannot be reached.',
};

async function post(cfg: Config, model: string, method: string, body: Record<string, unknown>, cancelled?: AbortSignal): Promise<unknown> {
  const headers: Record<string, string> = { Authorization: `bearer ${cfg.readKey}`, 'User-Agent': `odoo-payables-mcp/${pkg.version}` };
  if (cfg.db) headers['X-Odoo-Database'] = cfg.db;
  let answer: { status: number; text: string };
  try {
    answer = await postJson(`${cfg.url}/json/2/${model}/${method}`, headers, body, TIMEOUT_MS, cancelled);
  } catch (e) {
    if (e instanceof NoAnswer) throw new OdooFailure(NO_ANSWER[e.why], e.message);
    throw e;
  }
  const { status, text } = answer;
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // With another status it is a page of a web server in front of Odoo, such as "502 Bad Gateway": see explain().
    if (status === 200) throw new OdooFailure('ODOO_URL answered with something that is not JSON, so it may not be the address of Odoo 19 or later.', `${status}, ${text.length} characters`);
  }
  if (status !== 200) throw explain(cfg, status, data);
  return data;
}

// What the key is used for: these models, these fields, methods that read. A field missing here cannot be asked for by any tool.
const READABLE = {
  'purchase.order': ['name', 'partner_id', 'state', 'date_order', 'date_approve', 'currency_id', 'amount_untaxed', 'amount_total', 'invoice_status', 'create_date', 'partner_id.commercial_partner_id'],
  'purchase.order.line': ['order_id', 'product_id', 'display_type', 'is_downpayment', 'product_qty', 'qty_received', 'qty_invoiced', 'price_unit', 'discount', 'price_subtotal', 'uom_id', 'product_uom_id', 'sequence'],
  'product.product': ['default_code', 'name', 'product_tmpl_id', 'purchase_method'],
  'product.supplierinfo': ['partner_id', 'product_tmpl_id', 'product_id', 'product_code', 'product_name', 'date_end'],
  'account.move': ['name', 'ref', 'move_type', 'partner_id', 'state', 'payment_state', 'invoice_date', 'invoice_date_due', 'currency_id', 'amount_untaxed', 'amount_total', 'amount_residual', 'commercial_partner_id', 'partner_id.commercial_partner_id'],
  'account.move.line': ['name', 'purchase_line_id', 'purchase_order_id', 'parent_state', 'move_type', 'move_id', 'move_name', 'date', 'create_date', 'partner_id', 'product_id', 'display_type', 'currency_id', 'quantity', 'price_unit', 'discount', 'product_uom_id', 'price_subtotal', 'move_id.amount_untaxed', 'move_id.payment_state', 'partner_id.commercial_partner_id', 'move_id.partner_id.commercial_partner_id'],
  'res.partner': ['name', 'complete_name', 'commercial_partner_id', 'type'],
  'res.currency': ['name', 'decimal_places'],
  'uom.uom': ['factor'],
  'res.company': ['name'],
} as const;
export type ReadableModel = keyof typeof READABLE;
export type Row = Record<string, unknown> & { id: number };
export type Term = '&' | '|' | [field: string, operator: string, value: unknown];

/** The user of the key: language, time zone, and the company Odoo opens for them. */
type User = { lang?: unknown; tz?: unknown; company: [id: number, name: string] };

export class Reader {
  readonly #cfg: Config;
  readonly #cancelled?: AbortSignal;
  #user?: Promise<User>;
  /** When `cancelled` fires, the request on its way is dropped and no other one follows. */
  constructor(cfg: Config, cancelled?: AbortSignal) {
    this.#cfg = cfg;
    this.#cancelled = cancelled;
  }

  #post(model: ReadableModel, method: 'search_read' | 'search_count' | 'fields_get' | 'has_access', body: Record<string, unknown>): Promise<unknown>;
  #post(model: 'res.users', method: 'context_get' | 'search_read', body: Record<string, unknown>): Promise<unknown>;
  #post(model: string, method: string, body: Record<string, unknown>): Promise<unknown> {
    return post(this.#cfg, model, method, body, this.#cancelled);
  }

  async #whoAmI(): Promise<User> {
    const own = (await this.#post('res.users', 'context_get', {})) as { lang?: unknown; tz?: unknown; uid?: unknown } | null;
    const me = (await this.#post('res.users', 'search_read', { domain: [['id', '=', own?.uid ?? 0]], fields: ['company_id'], limit: 1 })) as { company_id?: unknown }[] | null;
    const company = me?.[0]?.company_id;
    if (!Array.isArray(company)) throw new OdooFailure('Odoo does not tell the company of the user of this key.');
    return { lang: own?.lang, tz: own?.tz, company: company as User['company'] };
  }
  #own(): Promise<User> {
    return (this.#user ??= this.#whoAmI());
  }
  /** The one company whose books are read. */
  async company(): Promise<string> {
    return oneLine(String((await this.#own()).company[1]));
  }
  /** How many companies the user of the key may open. */
  async companies(): Promise<number> {
    return Number(await this.#post('res.company', 'search_count', { domain: [] }));
  }
  /**
   * One company: without a word about it Odoo answers for all the user may open, and their orders and debts come mixed.
   * Products and suppliers archived since still stand on old orders, so they are read too. Names come in the language of the key's user:
   * JSON-2 does not take it from the user by itself, and without it every name comes in English.
   */
  async #inContext(): Promise<Record<string, unknown>> {
    const { lang, company } = await this.#own();
    return { allowed_company_ids: [company[0]], active_test: false, ...(typeof lang === 'string' && { lang }) };
  }
  /** The day of a moment as Odoo shows it to the key's user, YYYY-MM-DD. For a user without a time zone it is the day on this computer. */
  async dayIn(): Promise<(at: Date) => string> {
    const { tz } = await this.#own();
    const day = (at: Date, timeZone?: string) => at.toLocaleDateString('sv-SE', { timeZone });
    try {
      day(new Date(0), String(tz));
    } catch {
      return day; // no zone, or one that Node.js does not know
    }
    return (at) => day(at, String(tz));
  }

  // The filter and the order are checked too: a search by a hidden field tells its value one guess at a time.
  #check(model: ReadableModel, fields: readonly string[], domain: Term[], order = 'id'): void {
    const allowed: readonly string[] | undefined = Object.hasOwn(READABLE, model) ? READABLE[model] : undefined;
    if (!allowed) throw new Error(`reading ${model} is not on the list`);
    const asked = [...fields, ...domain.flatMap((t) => (typeof t === 'string' ? [] : [t[0]])), ...order.split(',').map((t) => t.trim().split(' ')[0]!)];
    const extra = asked.filter((f) => f !== 'id' && !allowed.includes(f));
    if (extra.length) throw new Error(`${model}: fields off the list: ${extra.join(', ')}`);
  }

  async rows(model: ReadableModel, domain: Term[], fields: string[], limit: number, order: string, offset = 0): Promise<Row[]> {
    this.#check(model, fields, domain, order);
    const data = await this.#post(model, 'search_read', { domain, fields, limit, offset, order, context: await this.#inContext() });
    if (!Array.isArray(data)) throw new OdooFailure('Odoo answered a list request with something else.', typeof data);
    return data as Row[];
  }

  async count(model: ReadableModel, domain: Term[]): Promise<number> {
    this.#check(model, [], domain);
    const data = await this.#post(model, 'search_count', { domain, context: await this.#inContext() });
    if (typeof data !== 'number') throw new OdooFailure('Odoo answered a count request with something else.', typeof data);
    return data;
  }

  /** Every row, page by page in the order of the ids. More than `max` is refused, never cut in silence: a sum over a part is a wrong sum. */
  async all(model: ReadableModel, domain: Term[], fields: string[], max: number): Promise<Row[]> {
    const out: Row[] = [];
    for (;;) {
      const page = await this.rows(model, [...domain, ['id', '>', out.at(-1)?.id ?? 0]], fields, PAGE, 'id');
      out.push(...page);
      if (out.length > max) throw new TooMany(`More than ${max} records match, too many for this tool.`);
      if (page.length < PAGE) return out;
    }
  }

  /** The unit of an order line: Odoo 19 calls the field product_uom_id, Odoo 20 uom_id. */
  async unitField(): Promise<'uom_id' | 'product_uom_id'> {
    const names = ['uom_id', 'product_uom_id'] as const;
    const known = (await this.#post('purchase.order.line', 'fields_get', { allfields: names, attributes: ['type'] })) as Record<string, unknown> | null;
    const name = names.find((n) => known && Object.hasOwn(known, n));
    if (!name) throw new OdooFailure('This Odoo keeps the unit of an order line in a field this server does not know. It works with Odoo 19 and 20.');
    return name;
  }

  /** Odoo 20 makes read-only keys too, and refuses every change made with one, whatever its user may do. */
  get readOnlyKey(): boolean {
    return this.#cfg.readKey.startsWith('ro_');
  }

  /**
   * For `--check`: whether the user of the key may add, change or delete records of this kind, be it only some of them. The question changes
   * nothing. For contacts it names one, because every user may change some contact, namely their own; without one that is not asked.
   */
  async mayChange(model: ReadableModel, id?: number): Promise<boolean> {
    this.#check(model, [], []);
    const operations = model === 'res.partner' && !id ? ['create', 'unlink'] : ['create', 'write', 'unlink'];
    const may = await Promise.all(operations.map((operation) => this.#post(model, 'has_access', { operation, ...(id && operation !== 'create' && { ids: [id] }) })));
    return may.some((x) => x !== false);
  }
}

export const MODELS = Object.keys(READABLE) as ReadableModel[];
/** The fields the tools read, without those of the other version of Odoo. */
export const fieldsOf = (model: ReadableModel, unitField: string): string[] => READABLE[model].filter((f) => !f.includes('.') && (model !== 'purchase.order.line' || !['uom_id', 'product_uom_id'].includes(f) || f === unitField));
