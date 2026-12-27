// A stand-in for Odoo's JSON-2 address: a few records and the search operators the server uses. It has no method that writes.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

type Rec = Record<string, unknown> & { id: number };
type Term = '&' | '|' | [string, string, unknown];
export const KEY = 'r'.repeat(40);
export const READ_ONLY_KEY = `ro_${KEY}_oak`; // as Odoo 20 makes them

const MADE = '2026-11-28 09:00:00'; // when the orders were entered
const PIECES = { sequence: 10, display_type: false, is_downpayment: false, product_uom_id: [1, 'Units'] };

export class FakeOdoo {
  calls: { path: string; body: Record<string, unknown>; db: unknown }[] = [];
  /** What the user of the key may change: a model, or one operation such as `purchase.order/unlink`. */
  mayChange: string[] = [];
  /** Runs before a call is answered; return a status and body to answer with instead. */
  before: (path: string) => { status: number; body: unknown } | undefined = () => undefined;
  /** The language of the user of the key. */
  lang: string | false = 'en_US';
  /** The time zone of that user. */
  tz: string | false = 'Europe/Kyiv';
  /** Milliseconds before an answer. */
  delay = 0;
  tables: Record<string, Rec[]> = {
    'res.company': [{ id: 1, name: 'Veltrask Avionics' }],
    'res.users': [{ id: 1, company_id: [9, 'Another company'] }, { id: 2, company_id: [1, 'Veltrask Avionics'] }], // the second is the user of the key
    'res.currency': [{ id: 1, name: 'USD', decimal_places: 2 }, { id: 2, name: 'KWD', decimal_places: 3 }, { id: 3, name: 'JPY', decimal_places: 0 }],
    'uom.uom': [{ id: 1, factor: 1 }, { id: 4, factor: 1 }, { id: 7, factor: 12 }], // units, hours, dozens
    'res.partner': [
      { id: 8, type: 'contact', name: 'Harrowgate Rotor Works', complete_name: 'Harrowgate Rotor Works', commercial_partner_id: [8, 'Harrowgate Rotor Works'] },
      { id: 9, name: 'Lumsden 100% Cells', complete_name: 'Lumsden 100% Cells', commercial_partner_id: [9, 'Lumsden 100% Cells'] },
      { id: 12, name: 'Accounts', complete_name: 'Harrowgate Rotor Works, Accounts', commercial_partner_id: [8, 'Harrowgate Rotor Works'] },
    ],
    'product.product': [
      { id: 10, default_code: 'MTR-2810', name: 'Brushless motor', product_tmpl_id: [110, 'Brushless motor'], purchase_method: 'receive' },
      { id: 11, default_code: 'PRP-1555', name: 'Propeller pair', product_tmpl_id: [111, 'Propeller pair'], purchase_method: 'receive' },
      { id: 13, default_code: false, name: 'Calibration', product_tmpl_id: [113, 'Calibration'], purchase_method: 'purchase' },
    ],
    'product.supplierinfo': [
      { id: 1, partner_id: [8, 'Harrowgate Rotor Works'], product_tmpl_id: [110, 'Brushless motor'], product_id: false, product_code: 'HRW-28', product_name: 'Rotor drive 28', date_end: false },
      { id: 2, partner_id: [9, 'Lumsden 100% Cells'], product_tmpl_id: [111, 'Propeller pair'], product_id: false, product_code: 'LC-7', product_name: 'Blade set', date_end: false },
      { id: 3, partner_id: [8, 'Harrowgate Rotor Works'], product_tmpl_id: [111, 'Propeller pair'], product_id: [99, 'Propeller pair (Red)'], product_code: 'HRW-RED', product_name: false, date_end: false },
    ],
    'purchase.order': [
      { id: 25, name: 'P00058', partner_id: [12, 'Harrowgate Rotor Works, Accounts'], state: 'purchase', date_order: '2026-11-28 10:00:00', date_approve: '2026-12-02 10:00:00', currency_id: [1, 'USD'], amount_untaxed: 5740, amount_total: 5740, invoice_status: 'to invoice', create_date: MADE },
      { id: 26, name: 'P00059', partner_id: [9, 'Lumsden 100% Cells'], state: 'purchase', date_order: '2026-12-03 10:00:00', date_approve: '2026-12-03 10:00:00', currency_id: [1, 'USD'], amount_untaxed: 10, amount_total: 10, invoice_status: 'invoiced', create_date: MADE },
    ],
    'purchase.order.line': [
      { id: 34, order_id: [25, 'P00058'], ...PIECES, product_id: [10, '[MTR-2810] Brushless motor'], product_qty: 200, qty_received: 200, qty_invoiced: 0, price_unit: 20, discount: 8, price_subtotal: 3680 },
      { id: 35, order_id: [25, 'P00058'], ...PIECES, product_id: [11, '[PRP-1555] Propeller pair'], product_qty: 300, qty_received: 300, qty_invoiced: 0, price_unit: 7.44, discount: 0, price_subtotal: 1860 },
      { id: 36, order_id: [25, 'P00058'], ...PIECES, display_type: 'line_note', product_uom_id: false, product_id: false, product_qty: 0, qty_received: 0, qty_invoiced: 0, price_unit: 0, discount: 0, price_subtotal: 0 },
      { id: 37, order_id: [25, 'P00058'], ...PIECES, product_uom_id: [4, 'Hours'], product_id: [13, 'Calibration'], product_qty: 5, qty_received: 0, qty_invoiced: 0, price_unit: 40, discount: 0, price_subtotal: 200 },
    ],
    'account.move': [
      { id: 1, name: 'BILL/2026/10/0003', ref: 'HRW-2026-0985', move_type: 'in_invoice', partner_id: [8, 'Harrowgate Rotor Works'], commercial_partner_id: [8, 'Harrowgate Rotor Works'], state: 'posted', payment_state: 'not_paid', invoice_date: '2026-10-24', invoice_date_due: '2026-12-20', currency_id: [1, 'USD'], amount_untaxed: 100, amount_total: 100, amount_residual: 100 },
      { id: 2, name: 'RBILL/2026/11/0001', ref: false, move_type: 'in_refund', partner_id: [12, 'Harrowgate Rotor Works, Accounts'], commercial_partner_id: [8, 'Harrowgate Rotor Works'], state: 'posted', payment_state: 'not_paid', invoice_date: '2026-11-24', invoice_date_due: '2026-12-31', currency_id: [1, 'USD'], amount_untaxed: 30, amount_total: 30, amount_residual: 30 },
      // An invoice of the company itself: money owed to it and not by it.
      { id: 3, name: 'INV/2026/00012', ref: 'HRW-2026-1219', move_type: 'out_invoice', partner_id: [8, 'Harrowgate Rotor Works'], commercial_partner_id: [8, 'Harrowgate Rotor Works'], state: 'posted', payment_state: 'not_paid', invoice_date: '2026-12-20', invoice_date_due: '2026-12-21', currency_id: [1, 'USD'], amount_untaxed: 9000, amount_total: 9000, amount_residual: 9000 },
    ],
    'account.move.line': [
      { id: 1, name: 'P00027: Deposit', move_id: [1, 'BILL/2026/10/0003'], move_name: 'BILL/2026/10/0003', move_type: 'in_invoice', parent_state: 'posted', date: '2026-10-24', create_date: '2026-10-24 09:00:00', partner_id: [8, 'Harrowgate Rotor Works'], purchase_line_id: [1, 'P00027: Deposit'], purchase_order_id: [7, 'P00027'], product_id: false, display_type: 'product', currency_id: [1, 'USD'], quantity: 1, price_unit: 60, discount: 0, product_uom_id: [1, 'Units'], price_subtotal: 50 },
    ],
  };
  #fields = Object.fromEntries(Object.entries(this.tables).map(([model, rows]) => [model, new Set(rows.flatMap((r) => Object.keys(r)))]));
  #server?: Server;

  /** Odoo 20 calls the unit of an order line uom_id. */
  becomeOdoo20(): void {
    for (const l of this.tables['purchase.order.line']!) {
      l.uom_id = l.product_uom_id;
      delete l.product_uom_id;
    }
    this.#fields['purchase.order.line']!.add('uom_id').delete('product_uom_id');
  }

  /** Odoo refuses a field it does not have, and so does this. */
  #known(model: string, field: string): string {
    if (!this.#fields[model]?.has(field)) throw new Error(`the stand-in: ${model} has no field ${field}`);
    return field;
  }

  bill(over: Partial<Rec>): void {
    const bills = this.tables['account.move']!;
    bills.push({ ...bills[0]!, id: 1000 + bills.length, name: `BILL/${bills.length}`, ref: false, ...over });
  }

  /** A line of a bill, linked to no order unless told. */
  billLine(over: Partial<Rec>): void {
    const lines = this.tables['account.move.line']!;
    lines.push({ ...lines[0]!, id: 1000 + lines.length, purchase_line_id: false, purchase_order_id: false, date: '2026-12-20', create_date: '2026-12-20 09:00:00', ...over });
  }

  /** The values of a field, following a path such as partner_id.commercial_partner_id.name or move_id.amount_untaxed. */
  #read(model: string, rec: Rec, path: string): unknown {
    const [field, ...rest] = path.split('.') as [string, ...string[]];
    const raw = rec[this.#known(model, field)];
    if (!rest.length) return Array.isArray(raw) ? raw[0] : raw;
    const to = field === 'move_id' ? 'account.move' : 'res.partner';
    const next = Array.isArray(raw) ? this.tables[to]!.find((r) => r.id === raw[0]) : undefined;
    return next && this.#read(to, next, rest.join('.'));
  }

  #matches(model: string, rec: Rec, [path, op, want]: [string, string, unknown]): boolean {
    const have = this.#read(model, rec, path);
    const like = (whole: boolean) => {
      const parts = [...String(want).matchAll(/\\(.)|(%)|(_)|([^])/gu)].map((m) => (m[2] ? '.*' : m[3] ? '.' : (m[1] ?? m[4])!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      return typeof have === 'string' && new RegExp(whole ? `^${parts.join('')}$` : parts.join(''), 'iu').test(have);
    };
    switch (op) {
      case '=': return have === want;
      case '!=': return have !== want;
      case '<': return typeof have === 'string' && have < String(want);
      case '>': return typeof have === 'number' && have > Number(want);
      case '>=': return typeof have === 'string' && have >= String(want);
      case 'in': return (want as unknown[]).includes(have);
      case 'not in': return !(want as unknown[]).includes(have);
      // Up from the record named: over its company, unless it has a parent of its own.
      case 'parent_of': {
        const up = (id: unknown, r = this.tables[model]!.find((x) => x.id === id)): unknown[] => (r ? [r.id, ...(r.parent ? up(r.parent) : (r.commercial_partner_id as [number])[0] === r.id ? [] : up((r.commercial_partner_id as [number])[0]))] : []);
        return up(want).includes(have);
      }
      case 'ilike': return like(false);
      case '=ilike': return like(true);
      default: throw new Error(`the stand-in does not know ${op}`);
    }
  }

  /** Odoo's prefix notation: terms side by side are joined by "and", "|" joins the next two by "or". */
  #fits(model: string, rec: Rec, domain: Term[]): boolean {
    let at = 0;
    const next = (): boolean => {
      const t = domain[at++]!;
      if (typeof t !== 'string') return this.#matches(model, rec, t);
      const [a, b] = [next(), next()];
      return t === '|' ? a || b : a && b;
    };
    let fits = true;
    while (at < domain.length) fits = next() && fits;
    return fits;
  }

  #answer(model: string, method: string, body: Record<string, unknown>): unknown {
    if (`${model}/${method}` === 'res.users/context_get') return { lang: this.lang, tz: this.tz, uid: 2 };
    if (method === 'fields_get') return Object.fromEntries((body.allfields as string[]).filter((f) => this.#fields[model]!.has(f)).map((f) => [f, { type: 'many2one' }]));
    // Without a record Odoo 20 says yes for contacts to everybody: each user may change their own.
    if (method === 'has_access') return this.mayChange.some((m) => m === model || m === `${model}/${String(body.operation)}`) || (model === 'res.partner' && body.operation === 'write' && !(body.ids as number[] | undefined)?.length);
    const context = (body.context ?? {}) as { active_test?: boolean; allowed_company_ids?: number[] };
    // Without a company Odoo answers for all of them, so a request that names none, or another one, is a mistake here.
    const companies = context.allowed_company_ids;
    const own = (this.tables['res.users']!.find((u) => u.id === 2)?.company_id as [number, string] | undefined)?.[0];
    if (!['res.users', 'res.company'].includes(model) && String(companies) !== String(own)) throw new Error(`the stand-in: ${model} is asked for the companies ${String(companies)}`);
    const found = this.tables[model]!.filter((r) => this.#fits(model, r, body.domain as Term[]) && !(context.active_test !== false && r.active === false) && !(model === 'res.company' && companies && !companies.includes(r.id)));
    if (method === 'search_count') return found.length;
    if (method !== 'search_read') throw new Error(`the stand-in does not know ${method}`);
    const terms = String(body.order ?? 'id').split(',').map((t) => /^(\w+)( desc)?( nulls last)?$/.exec(t.trim())!);
    found.sort((a, b) => terms.reduce((sofar, [, field, desc, nullsLast]) => sofar || this.#compare(a, b, this.#known(model, field!), Boolean(desc), Boolean(nullsLast)), 0));
    const from = (body.offset as number | undefined) ?? 0;
    return found.slice(from, from + (body.limit as number)).map((r) => Object.fromEntries([['id', r.id], ...(body.fields as string[]).map((f) => [f, r[this.#known(model, f)] ?? false])]));
  }

  /** As PostgreSQL sorts: an empty value stands last, and first when the order is turned round. */
  #compare(a: Rec, b: Rec, field: string, desc: boolean, nullsLast: boolean): number {
    const [x, y] = [a[field] || null, b[field] || null] as (string | number | null)[];
    if (x === y) return 0;
    if (x === null || y === null) return (x === null ? 1 : -1) * (desc && !nullsLast ? -1 : 1);
    return (x! < y! ? -1 : 1) * (desc ? -1 : 1);
  }

  async start(): Promise<string> {
    this.#server = createServer((req, res) => {
      let text = '';
      req.on('data', (d) => (text += d)).on('end', () => {
        const [, , , model, method] = req.url!.split('/') as string[];
        const body = JSON.parse(text) as Record<string, unknown>;
        const path = `${model}/${method}`;
        this.calls.push({ path, body, db: req.headers['x-odoo-database'] });
        const reply = (status: number, data: unknown) => void setTimeout(() => res.writeHead(status, { 'Content-Type': 'application/json' }).end(typeof data === 'string' ? data : JSON.stringify(data)), this.delay);
        const instead = this.before(path);
        if (instead) return reply(instead.status, instead.body);
        if (![KEY, READ_ONLY_KEY].some((k) => req.headers.authorization === `bearer ${k}`)) return reply(401, { name: 'Unauthorized', message: 'Invalid apikey' });
        try {
          reply(200, this.#answer(model!, method!, body));
        } catch (e) {
          reply(400, { name: 'stand-in', message: (e as Error).message });
        }
      });
    });
    await new Promise<void>((r) => this.#server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(this.#server!.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.#server?.closeAllConnections();
    await new Promise((r) => this.#server?.close(r));
  }
}
