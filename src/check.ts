// The three-way match: what the supplier billed, what was ordered, what was received. Pure functions, no calls.
import { oneLine, plain, round, visible } from './text.ts';

/** A reduction, such as a discount or a deposit taken off, is a line with an amount below zero. */
export type BilledLine = {
  product_code: string;
  quantity: number;
  price_unit: number;
  amount?: number;
  /** For a line that is known by a key and not by its code: what a finding calls it, and which of several lines of that name it is. */
  label?: string;
  place?: string;
  /** The price was worked out from the amount, which is rounded. */
  price_from_amount?: boolean;
};
export type Invoice = {
  order: string;
  supplier: string;
  invoice_number: string;
  invoice_date: string;
  currency: string;
  net_total: number;
  lines: BilledLine[];
};
export type OrderLine = {
  /** The id of the product in Odoo. */
  product_id: number;
  /** Everything an invoice may call this product: the code in Odoo, the supplier's codes, the name. */
  known_as: string[];
  ordered: number;
  received: number;
  billed: number;
  /** The control policy of the product: goods are usually billed on what was received, services on what was ordered. */
  billed_on: 'ordered' | 'received';
  /** One unit before tax and after the discount, whichever way the order shows its prices. Null when the order does not tell. */
  net_price: number | null;
};
/** What the order takes off: amounts above zero, before tax. */
export type Reduction = {
  known_as: string[];
  kind: 'a discount' | 'returned goods' | 'a deposit billed before' | 'goods billed and not received' | 'goods billed above the order';
  /** An invoice that takes off less leaves something out. Null when the amount before tax is not known. */
  must: number | null;
  /** An invoice that takes off more asks for a credit the order does not give. */
  may: number | null;
  /** The line of the goods that are credited: their price and quantity are compared too, and not only the sum of money. */
  goods?: OrderLine;
};
export type Order = {
  order: string;
  supplier: string;
  /** Names of the companies between the vendor on the order and the supplier, when Odoo counts them as parts of the supplier. */
  parts?: string[];
  status: string;
  confirmed: boolean;
  currency: string;
  /** How many decimals an amount in this currency has: 2 for USD, 0 for JPY, 3 for KWD. */
  decimals: number;
  lines: OrderLine[];
  reductions: Reduction[];
};
export type Finding = { code: string; line: string | null; message: string };

// Letters of the Cyrillic and Greek alphabets that look like Latin ones: a number typed on another keyboard is still the same number.
const LOOK_ALIKE = new Map([...'АВЕКМНОРСТУХІЈЅҮԜԚӀΑΒΕΖΗΙΚΜΝΟΡΤΥΧ'].map((c, i) => [c, 'ABEKMHOPCTYXIJSYWQIABEZHIKMNOPTYX'[i]!]));
// Letters that the eye, or a program that reads a scan, takes for digits. Not a capital L: "26I015" and "26L015" are two invoices.
const LIKE_DIGIT = new Map([...'OoОоΟοIlІӀӏΙЗз'].map((c, i) => [c, '00000011111133'[i]!]));
const DIGITS_AND_LIKE = new RegExp(`[0-9${[...LIKE_DIGIT.keys()].join('')}]+`, 'gu');
const ascii = (s: string) => visible(s).replaceAll('№', '').normalize('NFKC');
/** Read as digits only beside a digit: the I of "1/IV/2026" or of "I-2026-12" stays a letter. */
const misread = (s: string) => ascii(s).replace(DIGITS_AND_LIKE, (run) => (/[0-9]/.test(run) ? [...run].map((c) => LIKE_DIGIT.get(c) ?? c).join('') : run));
/** Letters and digits of an invoice number, with "/" wherever something else stood between two digits: "HRW-2026.1187" is HRW2026/1187. */
export const normalNumber = (s: string) =>
  [...ascii(s).toUpperCase()]
    .map((c) => LOOK_ALIKE.get(c) ?? c)
    .join('')
    .replace(/(?<=\p{N})[^\p{L}\p{N}]+(?=\p{N})/gu, '/')
    .replace(/[^\p{L}\p{N}/]/gu, '')
    .replace(/(?<!\p{N})\/|\/(?!\p{N})/gu, '');
const sameParts = (x: string, y: string) => x === y || (x.split('/').length !== y.split('/').length && x.replaceAll('/', '') === y.replaceAll('/', ''));
/** "HRW-2026/01187", "№ hrw 2026 1187", "HRW20261187" and "HRW-2O26-1187" are one number, and so are "0015" and "15". "1/12" and "11/2" are two. */
export function sameNumber(a: string, b: string): boolean {
  const [x, y] = [normalNumber(a), normalNumber(b)];
  const short = (s: string) => s.replace(/(?<!\p{N})0+(?=\p{N})/gu, '');
  if (sameParts(x, y) || sameParts(short(x), short(y))) return true;
  // Zeros in front count when letters are read as digits: "CO5" is not "C5".
  const [p, q] = [normalNumber(misread(a)), normalNumber(misread(b))];
  return sameParts(p, q) || sameParts(p, y) || sameParts(x, q);
}

const productKey = (s: string) => s.normalize('NFKC').toUpperCase().replace(/\s+/g, ' ').trim();

const FORMS: Record<string, string> = { LIMITED: 'LTD', INCORPORATED: 'INC', CORPORATION: 'CORP', PRIVATE: 'PVT', COMPANY: '', CO: '', THE: '', AND: '' };
// Accents are dropped. Signs that are letters of their script stay: the vowels of Hindi, the voiced sounds of Japanese.
const ACCENTS = /(?![\u{3099}\u{309A}])\p{Script=Inherited}/gu;
const PLAIN_LETTER: Record<string, string> = { Ł: 'L', Ø: 'O', Đ: 'D', Ð: 'D', Æ: 'AE', Œ: 'OE' };
const SPELLED: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ø: 'oe', å: 'aa' };
/** As a name is written where these letters cannot be typed: "Müller" is "Mueller". */
const spelled = (s: string) => s.normalize('NFC').toLowerCase().replace(/[äöüøå]/g, (c) => SPELLED[c]!);
const nameWords = (s: string) =>
  s.normalize('NFKD').replace(ACCENTS, '').toUpperCase().replace(/[ŁØĐÐÆŒ]/g, (c) => PLAIN_LETTER[c]!).split(/[^\p{L}\p{M}\p{N}]+/u).map((w) => FORMS[w] ?? w).filter(Boolean);
// Joined, because "S.A." and "Sp. z o.o." fall into single letters. A form missing here only sends the invoice to a person.
const LEGAL = new Set(
  `LTD INC CORP LLC LLP LP PLC PTY PTYLTD PVTLTD PTELTD BHD SDNBHD GMBH GMBHKG MBH GESELLSCHAFTMBH GBR AG AGKG KG KGAA OHG UG UGHAFTUNGSBESCHRANKT EK SE EURL SA SAS SASU SARL SNC SRL SPA SL SLU SADECV SRLDECV LDA LTDA
   BV NV AB AS ASA APS OY OYJ OU SIA UAB SPZOO SPZOOSPK SPJ SPK SRO DOO DD AD OOD EOOD KFT ZRT NYRT ТОВ ТЗОВ ПП ПАТ ПРАТ АТ ФОП ООО ОАО ЗАО АО ИП`.split(/\s+/),
);
/** A name and its legal form, whichever stands first. Joined, because "J.P. Stone" and "JP Stone" are one name in three words and in two. */
const withoutForm = (words: string[]) =>
  words
    .flatMap((_, i) => (i ? [[words.slice(0, i), words.slice(i)], [words.slice(i), words.slice(0, i)]] : []))
    .map((parts) => parts.map((p) => p.join('')))
    .filter(([, form]) => LEGAL.has(form!));
function sameName(a: string, b: string): boolean {
  const [x, y] = [nameWords(a), nameWords(b)];
  if (!x.length || !y.length) return false;
  const missing = (name: string[], full: string[]) => !LEGAL.has(name.at(-1)!) && withoutForm(full).some(([rest]) => rest === name.join(''));
  const moved = () => withoutForm(x).some(([p, form]) => withoutForm(y).some(([q, other]) => p === q && form === other));
  return x.join('') === y.join('') || missing(x, y) || missing(y, x) || moved();
}
/** "Harrowgate Rotor Works" and "Harrowgate Rotor Works Co., Ltd." are one supplier. "... GmbH" and "... Ltd" are two, and so are "Harrowgate" and "Harrowgate Rotor Works". A name of nothing but such words, "The Company", is itself. */
export const sameSupplier = (a: string, b: string): boolean => (/[\p{L}\p{N}]/u.test(a) && productKey(a) === productKey(b)) || sameName(a, b) || sameName(spelled(a), b) || sameName(a, spelled(b));

/** What is left to bill on an order line, by the rule Odoo itself uses. */
export const leftToBill = (o: Pick<OrderLine, 'ordered' | 'received' | 'billed' | 'billed_on'>) => (o.billed_on === 'ordered' ? o.ordered : o.received) - o.billed;

/** Half of the last digit of an amount, and a little for binary fractions. */
const halfDigit = (decimals: number) => 0.5 * 10 ** -decimals + 1e-6;

/** The price of one unit before tax and after the discount. Prices of an order may include tax; its subtotal never does. Null without a subtotal. */
export function netPrice(line: { price_unit: number; discount_percent: number; ordered: number; subtotal: number }, decimals: number): number | null {
  if (!line.ordered) return null;
  const discounted = line.price_unit * (1 - line.discount_percent / 100);
  // The subtotal is rounded, so it replaces the price only when the difference is more than that rounding.
  return Math.abs(discounted * line.ordered - line.subtotal) <= halfDigit(decimals) ? discounted : line.subtotal / line.ordered;
}

/** How many digits a number has after the point. */
const digitsOf = (x: number) => String(x).split('.')[1]?.length ?? 0;

const amountOf = (l: BilledLine) => l.amount ?? l.quantity * l.price_unit;
/** The lines added up: the amount printed on the line, or quantity x price where the invoice prints none. */
export const billedNet = (lines: BilledLine[], decimals: number): number =>
  round(lines.reduce((sum, l) => sum + (l.amount ?? round(l.quantity * l.price_unit, decimals)), 0), decimals);

/** Quantities are compared with room for binary fractions, not for a real difference. */
const above = (a: number, b: number, room = 1e-6) => a - b > room;
export const quoted = (s: string, max = 60) => `"${oneLine(s.replace(/["“”„«»]/g, "'"), max)}"`;
/** A code or a number stands in a message as it is. A text of several words stands in quotation marks, or it would speak with the voice of this tool. */
export const bare = (s: string) => (/^\S{1,40}$/u.test(s) ? s : quoted(s));
const sum = <T>(all: T[], of: (x: T) => number) => all.reduce((n, x) => n + of(x), 0);

/** What a text of the invoice may mean: the same code or the same name, letter case and spaces aside. */
function named<T extends { known_as: string[] }>(all: T[], text: string): T[] {
  const key = productKey(text);
  return all.filter((o) => o.known_as.some((k) => productKey(k) === key));
}
/** The lines of the order with this product. One set to zero, as Odoo keeps a line struck off a confirmed order, counts only when there is no other. */
export function linesOf(order: Order, text: string): OrderLine[] {
  const all = named(order.lines, text);
  const live = all.filter((o) => o.ordered || o.received || o.billed);
  return live.length ? live : all;
}

export const duplicate = (number: string, bill: string): Finding => ({ code: 'duplicate', line: null, message: `Invoice ${bare(number)} of this supplier is already in Odoo: ${bill}.` });
export const inFuture = (date: string, today: string): Finding[] => (date > today ? [{ code: 'future_date', line: null, message: `The invoice date ${date} is in the future.` }] : []);

// Every difference is a finding. A person settles it with the supplier; the model does not explain it away. The messages hold what the
// caller wrote, and from Odoo numbers and the names of documents. A text that somebody typed there stands in quotation marks.
export function match(inv: Invoice, order: Order, already: string[], today: string, tolerancePercent: number): Finding[] {
  const out: Finding[] = [];
  const add = (code: string, message: string, line: string | null = null) => out.push({ code, line, message });

  out.push(...already.map((bill) => duplicate(inv.invoice_number, bill)));
  if (![order.supplier, ...(order.parts ?? [])].some((name) => sameSupplier(name, inv.supplier))) add('supplier', `The invoice is from ${quoted(inv.supplier)}, order ${order.order} is with a supplier of another name.`);
  if (!order.confirmed) add('order_not_confirmed', `Order ${order.order} is not confirmed. Its status: ${order.status}.`);
  if (inv.currency !== order.currency) add('currency', `The invoice is in ${inv.currency}, the order in ${order.currency}, so nobody compared the prices and what is to be taken off.`);
  out.push(...inFuture(inv.invoice_date, today));

  // Suppliers, and Odoo itself, round each line or only the sum, and both are right: each line and the total may be half a digit off.
  const d = order.decimals;
  const byLine = billedNet(inv.lines, d);
  if (above(Math.abs(round(inv.net_total, d) - byLine), ((inv.lines.length + 1) / 2) * 10 ** -d)) {
    const without = inv.lines.filter((l) => l.amount === undefined).length;
    const why = without ? ` ${without} of them came without an amount: it was worked out from the price, which may be printed short.` : '';
    add('total', `The lines add up to ${byLine.toFixed(d)}, the invoice says ${plain(inv.net_total)} before tax.${why}`);
  }

  const lineOf = (l: BilledLine) => `${l.label ?? l.product_code}${l.place ?? ''}`;
  const nameOf = (l: BilledLine) => `${bare(l.label ?? l.product_code)}${l.place ?? ''}`;
  const money = (x: number) => round(x, d).toFixed(d);
  // A price is printed with the digits of the currency or more, so an amount may differ from quantity x price by that rounding, and by
  // its own last digit.
  const digits = (l: BilledLine) => Math.max(d, digitsOf(l.price_unit));
  const addsUp = (l: BilledLine) => !above(Math.abs(amountOf(l) - l.quantity * l.price_unit), Math.abs(l.quantity) * 0.5 * 10 ** -digits(l) + 10 ** -d);
  const ruleOf = (o: OrderLine) => `billed on ${o.billed_on} quantities: ordered ${plain(o.ordered)}, received ${plain(o.received)}, billed before ${plain(o.billed)}`;
  /** A line that takes off, with its numbers as those of goods. */
  const turned = (l: BilledLine): BilledLine => ({ ...l, quantity: Math.abs(l.quantity), price_unit: Math.abs(l.price_unit), amount: Math.abs(amountOf(l)) });
  /** The difference in percent, with as many digits as it takes to show that it is more than the allowed one. */
  const apart = (is: number, should: number) => {
    if (!should) return '.';
    const percent = Math.abs((is - should) / should) * 100;
    const shown = [1, 2, 3, 4].map((n) => percent.toFixed(n)).find((s) => Number(s) > tolerancePercent) ?? plain(percent);
    return `: ${shown} % ${is > should ? 'higher' : 'lower'}, more than the allowed ${tolerancePercent} %.`;
  };
  // The order keeps its own amount rounded, and a price worked out from it is off by a part of that rounding.
  const allowedOn = (price: number, o: OrderLine) => Math.max((Math.abs(price) * tolerancePercent) / 100, halfDigit(d) / Math.abs(o.ordered));
  /** Whether the price is the one of the order. */
  const comparePrice = (l: BilledLine, o: OrderLine, done: 'billed' | 'credited'): boolean => {
    const [name, line] = [nameOf(l), lineOf(l)];
    const before = out.length;
    if (o.net_price === null) {
      add('price', `${name}: ${done} at ${plain(l.price_unit)}. The order has no price before tax for it: its ordered quantity is 0.`, line);
      return false;
    }
    const allowed = allowedOn(o.net_price, o);
    const rounded = l.price_from_amount ? halfDigit(d) / Math.abs(l.quantity) : 0;
    const expected = l.quantity * o.net_price;
    // A price of 0.333 is printed as 0.33. That is the same price if the amount of the line, compared below, is right too. The price of the
    // order may itself be worked out from a rounded amount: 100 for 40.50 are 0.405 here and were 0.404 there.
    const printedShort = Math.abs(o.net_price - l.price_unit) < 0.5 * 10 ** -digits(l) + (0.5 * 10 ** -d) / Math.abs(o.ordered) - 1e-9;
    if (!printedShort && above(Math.abs(l.price_unit - o.net_price), allowed + rounded, 1e-9 * Math.max(1, Math.abs(o.net_price)))) {
      add('price', `${name}: ${done} at ${plain(l.price_unit)}, ordered at ${plain(o.net_price)} before tax${apart(l.price_unit, o.net_price)}`, line);
    } else if (addsUp(l) && above(Math.abs(amountOf(l) - expected), l.quantity * allowed, halfDigit(d))) {
      add('price', `${name}: the line amounts to ${plain(amountOf(l))}, ${plain(l.quantity)} at the price of the order to ${money(expected)} before tax${apart(amountOf(l), expected)}`, line);
    }
    return out.length === before;
  };

  const places = inv.lines.map((l) => linesOf(order, l.product_code));
  // One product may stand on several lines, one for each delivery note or lot, and a part of it may be credited at once because it was
  // refused or sent back: 6, 4 and -3 are 7.
  const groups = new Map<OrderLine, { goods: BilledLine[]; back: BilledLine[] }>();
  for (const o of new Set(places.flatMap((p) => (p.length === 1 ? p : [])))) {
    const own = inv.lines.filter((_, i) => places[i]!.length === 1 && places[i]![0] === o);
    const goods = own.filter((l) => amountOf(l) >= 0);
    const back = own.filter((l) => amountOf(l) < 0 && !named(order.reductions, l.product_code).length);
    groups.set(o, { goods, back: above(sum(back, (l) => Math.abs(l.quantity)), sum(goods, (l) => l.quantity)) ? [] : back });
  }

  const seen = new Set<OrderLine>();
  for (const [i, l] of inv.lines.entries()) {
    const code = l.product_code;
    const [name, line] = [nameOf(l), lineOf(l)];
    if (!addsUp(l)) add('total', `${quoted(line)}: ${plain(l.quantity)} x ${plain(l.price_unit)} is ${money(l.quantity * l.price_unit)}, the line says ${plain(l.amount!)}.`, line);
    if (amountOf(l) < 0) continue; // a credit or a reduction, below
    const onOrder = places[i]!;
    if (onOrder.length === 0) {
      if (named(order.reductions, code).length) {
        if (amountOf(l)) add('reduction', `${name}: order ${order.order} takes this off, and the invoice adds it.`, line); // with 0 it takes nothing off: below
      } else add('not_ordered', `No line of order ${order.order} has the code or the exact name ${quoted(line)}.`, line);
      continue;
    }
    if (onOrder.length > 1) {
      add('order_line_unclear', `${name} is on ${onOrder.length} lines of order ${order.order}, so the right one is unclear.`, line);
      continue;
    }
    const o = onOrder[0]!;
    if (seen.has(o)) continue; // compared with the first line of this product
    seen.add(o);
    const { goods, back } = groups.get(o)!;
    const billed = sum(goods, (g) => g.quantity);
    const less = sum(back, (c) => Math.abs(c.quantity));
    const quantity = billed - less;
    const left = leftToBill(o);
    const rule = ruleOf(o);
    if (above(quantity, left)) {
      add('quantity', `${name}: billed ${plain(billed)}${goods.length > 1 ? ` on ${goods.length} lines` : ''}${less ? ` less ${plain(less)} credited` : ''}, left to bill ${plain(Math.max(0, left))} (${rule}).`, line);
    } else if (above(o.billed + quantity, o.ordered)) {
      add('quantity', `${name}: ${plain(o.billed + quantity)} billed in all with this invoice, only ${plain(o.ordered)} ordered (${rule}).`, line);
    }
    if (inv.currency !== order.currency) continue;
    let right = true;
    for (const g of goods) right = comparePrice(g, o, 'billed') && right;
    for (const c of back) right = comparePrice(turned(c), o, 'credited') && right;
    // Billed a little above the price and credited a little below it: both pass, and on the few pieces that are left it is a lot.
    if (right && back.length && [...goods, ...back].every(addsUp)) {
      const [is, should] = [sum(goods, amountOf) + sum(back, amountOf), quantity * o.net_price!];
      if (above(Math.abs(is - should), quantity * allowedOn(o.net_price!, o), (goods.length + back.length) * halfDigit(d))) {
        add('price', `${name}: ${money(is)} is left after the credit, ${plain(quantity)} at the price of the order come to ${money(should)} before tax${apart(is, should)}`, line);
      }
    }
  }

  if (inv.currency !== order.currency) return out;

  // Suppliers call a reduction as they like. One with a name of the order belongs to it; the others are found by their amount.
  const taken = new Map<Reduction, number>();
  const take = (r: Reduction, x: number) => taken.set(r, (taken.get(r) ?? 0) + x);
  const same = (a: number, b: number | null) => b !== null && Math.abs(a - b) <= halfDigit(d);
  const free = () => order.reductions.filter((r) => !taken.has(r));
  const settled = new Set([...groups.values()].flatMap((g) => g.back));
  const credits = new Map<Reduction, BilledLine[]>();
  let rest: BilledLine[] = [];
  for (const l of inv.lines.filter((x) => amountOf(x) < 0 && !settled.has(x))) {
    const byName = named(order.reductions, l.product_code);
    const r = byName.length === 1 ? byName[0] : byName.find((x) => !taken.has(x) && same(-amountOf(l), x.may));
    if (r) {
      take(r, -amountOf(l));
      credits.set(r, [...(credits.get(r) ?? []), turned(l)]);
    } else rest.push(l);
  }
  rest = rest.filter((l) => {
    const ofThisAmount = free().filter((x) => same(-amountOf(l), x.may));
    const r = ofThisAmount.find((x) => x.must) ?? ofThisAmount[0];
    if (r) take(r, -amountOf(l));
    return !r;
  });
  /** All that is still due, taken off at once by these lines. */
  const takeAll = (lines: BilledLine[]): boolean => {
    const due = free().filter((r) => r.must);
    if (!same(-sum(lines, amountOf), sum(due, (r) => r.must!))) return false;
    for (const r of due) take(r, r.must!);
    return true;
  };
  // A deposit may stand on the invoice in two lines, one for each rate of tax, and several reductions may stand in one line. When Odoo
  // does not tell the amount of one, nobody knows whose these lines are: the finding about that one, below, says so.
  if (!takeAll(rest) && order.reductions.every((r) => r.must !== null)) {
    for (const l of rest) {
      if (!takeAll([l])) add('reduction', `${quoted(lineOf(l))} takes off ${money(-amountOf(l))}, and order ${order.order} has no discount, deposit or return of this name or amount left to take off.`, lineOf(l));
    }
  }
  for (const r of order.reductions) {
    // Goods come back at a price, and a price has its tolerance. A discount and a deposit are sums of money.
    const [x, room] = [taken.get(r) ?? 0, r.kind === 'a discount' || r.kind === 'a deposit billed before' ? 0 : ((r.may ?? 0) * tolerancePercent) / 100];
    if (r.must === null || r.may === null) {
      add('reduction', `Order ${order.order} has ${r.kind} whose amount before tax cannot be read from Odoo, so nobody checked that this invoice takes it off.`);
    } else if (above(x, r.may, room + halfDigit(d))) {
      add('reduction', `This invoice takes off ${money(x)} for ${r.kind}, and order ${order.order} has ${money(r.may)} before tax to take off.`);
    } else if (above(r.must, x, room + halfDigit(d))) {
      add('reduction', `Order ${order.order} still has ${money(r.must)} before tax to take off (${r.kind}), and ${x ? `this invoice takes off ${money(x)} of it` : 'no line of this invoice takes off that amount'}.`);
    } else if (r.goods && credits.has(r)) {
      const [lines, goods] = [credits.get(r)!, r.goods];
      // On paper the credit may be one sum, "1 x 180.00" for 20 pieces. A line in Odoo is known by its label, and Odoo counts its quantity.
      if (lines.length === 1 && lines[0]!.quantity === 1 && lines[0]!.label === undefined && same(x, r.may)) continue;
      const right = lines.map((l) => comparePrice(l, goods, 'credited')).every(Boolean);
      const [back, due] = [sum(lines, (l) => l.quantity), -leftToBill(goods)];
      // The tolerance above is for the price. Of the pieces none may be missing.
      if (right && above(due, back)) add('quantity', `${nameOf(lines[0]!)}: credited ${plain(back)}, to be credited ${plain(due)} (${ruleOf(goods)}).`, lineOf(lines[0]!));
    }
  }
  return out;
}

export type OpenBill = { supplier_id: number; supplier: string; currency: string; decimals: number; due: string | null; open: number; paying: boolean };
const EMPTY = { not_due: 0, days_1_30: 0, days_31_60: 0, days_61_90: 0, days_over_90: 0, total: 0, payment_entered: 0 };
export type Buckets = typeof EMPTY;
export type AgingRow = { supplier: string; currency: string } & Buckets;
export type AgingTotal = { currency: string; suppliers: number } & Buckets;
const DAY = 86_400_000;

/** Open amounts by currency, and in each currency the `most` suppliers owed the most. Currencies are never added together. */
export function aging(bills: OpenBill[], today: string, most: number): { totals: AgingTotal[]; rows: AgingRow[] } {
  const currencies = new Map<string, { decimals: number; sum: Buckets; suppliers: Map<number, { supplier: string; sum: Buckets }> }>();
  for (const b of bills) {
    let c = currencies.get(b.currency);
    if (!c) currencies.set(b.currency, (c = { decimals: b.decimals, sum: { ...EMPTY }, suppliers: new Map() }));
    let s = c.suppliers.get(b.supplier_id);
    if (!s) c.suppliers.set(b.supplier_id, (s = { supplier: b.supplier, sum: { ...EMPTY } }));
    const late = b.due ? Math.round((Date.parse(today) - Date.parse(b.due)) / DAY) : 0;
    const bucket = late <= 0 ? 'not_due' : late <= 30 ? 'days_1_30' : late <= 60 ? 'days_31_60' : late <= 90 ? 'days_61_90' : 'days_over_90';
    for (const sum of [c.sum, s.sum]) {
      sum[bucket] += b.open;
      sum.total += b.open;
      if (b.paying) sum.payment_entered += b.open;
    }
  }
  const rounded = (sum: Buckets, decimals: number) => Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, round(v, decimals)])) as Buckets;
  const sorted = [...currencies].sort(([a], [b]) => a.localeCompare(b));
  return {
    totals: sorted.map(([currency, c]) => ({ currency, suppliers: c.suppliers.size, ...rounded(c.sum, c.decimals) })),
    rows: sorted.flatMap(([currency, c]) =>
      [...c.suppliers.values()]
        .sort((a, b) => b.sum.total - a.sum.total || a.supplier.localeCompare(b.supplier))
        .slice(0, most)
        .map((s) => ({ supplier: s.supplier, currency, ...rounded(s.sum, c.decimals) })),
    ),
  };
}
