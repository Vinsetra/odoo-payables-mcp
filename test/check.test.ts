import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { aging, billedNet, leftToBill, linesOf, match, netPrice, normalNumber, sameNumber, sameSupplier, type BilledLine, type Invoice, type OpenBill, type Order, type OrderLine, type Reduction } from '../src/check.ts';
import { checkAddress, defaultLogDir, leftOut, loadConfig } from '../src/config.ts';
import { isPlainLine, oneLine, plain, round, visible } from '../src/text.ts';

const char = String.fromCodePoint;
const line = (code: string, over: Partial<OrderLine> = {}): OrderLine => ({ product_id: 1, known_as: [code], ordered: 5, received: 5, billed: 0, billed_on: 'received', net_price: 1, ...over });
const order: Order = {
  order: 'P1', supplier: 'Harrowgate Rotor Works', status: 'confirmed', confirmed: true, currency: 'USD', decimals: 2,
  lines: [
    line('A', { known_as: ['A', 'HRW/28-10', 'Brushless motor'], ordered: 100, received: 80, billed: 30, net_price: 10 }),
    line('B', { net_price: 0.1 }),
    line('SRV', { ordered: 5, received: 0, billed: 1, billed_on: 'ordered', net_price: 40 }),
    line('T'),
    line('T', { net_price: 2 }),
    line('FREE', { net_price: 0 }),
  ],
  reductions: [],
};
const invoice = (over: Partial<Invoice> = {}): Invoice => {
  const lines = over.lines ?? [{ product_code: 'A', quantity: 50, price_unit: 10 }];
  return { order: 'P1', supplier: 'Harrowgate Rotor Works', invoice_number: 'N-1', invoice_date: '2026-12-20', currency: 'USD', net_total: billedNet(lines, 2), lines, ...over };
};
const found = (inv: Invoice, o = order, same: string[] = [], tolerance = 0.5) => match(inv, o, same, '2026-12-22', tolerance);
const codes = (...args: Parameters<typeof found>) => found(...args).map((f) => f.code);
const billed = (product_code: string, quantity: number, price_unit: number, amount?: number): BilledLine => ({ product_code, quantity, price_unit, ...(amount === undefined ? {} : { amount }) });
const one = (code: string, quantity: number, price: number, amount?: number) => invoice({ lines: [billed(code, quantity, price, amount)] });

test('an invoice for exactly what was received and not billed is clean', () => assert.deepEqual(codes(invoice()), []));

test('goods billed on receipt: one unit above the received quantity stops it, and the message shows the numbers', () => {
  const [f, ...rest] = found(one('A', 51, 10));
  assert.deepEqual([f?.code, rest], ['quantity', []]);
  assert.equal(f!.message, 'A: billed 51, left to bill 50 (billed on received quantities: ordered 100, received 80, billed before 30).');
});

test('goods the warehouse took above the order: they can be billed only when a person agrees', () => {
  const o = { ...order, lines: [line('A', { ordered: 100, received: 110, billed: 60 }), line('NEW', { ordered: 0, received: 3, net_price: null })] };
  assert.deepEqual(codes(one('A', 40, 1), o), []);
  assert.equal(found(one('A', 50, 1), o)[0]!.message, 'A: 110 billed in all with this invoice, only 100 ordered (billed on received quantities: ordered 100, received 110, billed before 60).');
  assert.deepEqual(codes(one('A', 51, 1), o), ['quantity']); // one finding, not two
  const extra = found(one('NEW', 3, 7), o);
  assert.deepEqual(extra.map((f) => f.code), ['quantity', 'price']);
  assert.equal(extra[1]!.message, 'NEW: billed at 7. The order has no price before tax for it: its ordered quantity is 0.');
});

test('a service billed on the order needs no receipt, and still cannot go above the order', () => {
  assert.deepEqual(codes(one('SRV', 4, 40)), []);
  assert.deepEqual(codes(one('SRV', 5, 40)), ['quantity']);
  assert.match(found(one('SRV', 5, 40))[0]!.message, /left to bill 4 \(billed on ordered quantities/);
  assert.equal(leftToBill({ ordered: 5, received: 0, billed: 1, billed_on: 'received' }), -1);
});

test('fractions: a third of a metre three times is a metre, in the comparison and in the sentence', () => {
  const o = { ...order, lines: [line('M', { received: 0.3, ordered: 0.3 })] };
  assert.deepEqual(codes(one('M', 0.1 + 0.2, 1), o), []);
  assert.match(found(one('M', 0.1 + 0.2 + 1, 1), o)[0]!.message, /billed 1\.3, left to bill 0\.3 /);
});

test('a price at the tolerance passes, above and below it stops', () => {
  assert.deepEqual(codes(one('A', 1, 10.05)), []);
  assert.deepEqual(codes(one('A', 1, 10.06)), ['price']);
  assert.deepEqual(codes(one('A', 1, 9.94)), ['price']);
  assert.deepEqual(codes(one('A', 1, 10.2), order, [], 2), []); // another tolerance
  assert.deepEqual(codes(one('A', 1, 10.21), order, [], 2), ['price']);
  assert.deepEqual(codes(one('A', 1, 10.01), order, [], 0), ['price']);
  assert.deepEqual(codes(one('B', 1, 0.1005)), []);
  assert.deepEqual(codes(one('FREE', 1, 0)), []);
  assert.equal(found(one('FREE', 1, 3))[0]!.message, 'FREE: billed at 3, ordered at 0 before tax.');
  // The percent is shown with as many digits as it takes to see that it is too much.
  assert.equal(found(one('A', 1, 10.054))[0]!.message, 'A: billed at 10.054, ordered at 10 before tax: 0.54 % higher, more than the allowed 0.5 %.');
  assert.match(found(one('A', 1, 9), order, [], 2)[0]!.message, /before tax: 10\.0 % lower, more than the allowed 2 %\.$/);
});

test('a price printed short is the same price only when the amount of the line is right too', () => {
  const o = { ...order, lines: [line('S', { ordered: 1000, received: 1000, net_price: 0.333 })] };
  assert.deepEqual(codes(one('S', 1000, 0.33, 333), o), []);
  assert.deepEqual(codes(one('S', 1000, 0.33), o), ['price']); // 330 is what gets paid
  assert.deepEqual(codes(one('S', 1000, 0.34, 336), o), ['price']); // not how 0.333 is printed
  assert.equal(found(one('S', 1000, 0.33, 330), o)[0]!.message, 'S: the line amounts to 330, 1000 at the price of the order to 333.00 before tax: 0.9 % lower, more than the allowed 0.5 %.');
  assert.equal(billedNet(one('S', 1000, 0.33, 333).lines, 2), 333);
  // 10.00 arrives as 10: it is still a price with two decimals, and not 10.40 printed short.
  const whole = { ...order, lines: [line('S', { ordered: 100, received: 100, net_price: 10.4 })] };
  assert.deepEqual(codes(one('S', 100, 10, 1000), whole), ['price']);
});

test('a price worked out from a rounded amount of the order is off by a part of that rounding', () => {
  // 100 at 0.49 with 21 % tax inside: 40.50 before tax, one is 0.40496 and the supplier prints 0.40.
  const of = (ordered: number, net_price: number) => ({ ...order, lines: [line('S', { ordered, received: ordered, net_price })] });
  assert.deepEqual(codes(one('S', 100, 0.4, 40.5), of(100, 0.405)), []);
  assert.deepEqual(codes(one('S', 100, 0.4, 40.5), of(100, 0.405), [], 0), []);
  assert.deepEqual(codes(one('S', 100, 0.39, 39), of(100, 0.405)), ['price']);
  // For one piece the amount is as exact as the price: a cent more is a cent more.
  assert.deepEqual([codes(one('S', 1, 0.41), of(1, 0.4)), codes(one('S', 1, 100.01), of(1, 100), [], 0)], [['price'], ['price']]);
  const yen = { ...of(1, 50), decimals: 0 };
  assert.deepEqual(codes(one('S', 1, 51), yen), ['price']);
});

test('a line whose amount is not its quantity x price says two things: the amount is what gets paid', () => {
  assert.deepEqual(found(one('A', 50, 10, 600)), [{ code: 'total', line: 'A', message: '"A": 50 x 10 is 500.00, the line says 600.' }]);
  // 10.00 may stand for 10.005, and the amount itself may be one last digit off.
  assert.deepEqual([500.26, 499.74, 500.27, 499.73].map((amount) => codes(one('A', 50, 10, amount))), [[], [], ['total'], ['total']]);
  assert.deepEqual([codes(one('A', 10, 15, 100)), codes(one('A', 10, 5, 100))], [['total', 'price'], ['total', 'price']]); // the amount hides a price above or below the order
  assert.deepEqual(codes(one('Z', 2, 5, 11)), ['total', 'not_ordered']);
  const jpy = { ...order, currency: 'JPY', decimals: 0, lines: [line('J', { ordered: 100, received: 100, net_price: 33.4 })] };
  const inJpy = (price: number, amount: number) => invoice({ currency: 'JPY', lines: [billed('J', 100, price, amount)], net_total: amount });
  assert.deepEqual([codes(inJpy(33, 3340), jpy), codes(inJpy(33.4, 3346), jpy), codes(inJpy(33.4, 3347), jpy), codes(inJpy(33, 3400), jpy)], [[], [], ['total'], ['total']]);
});

test('the price of the order: discount taken off, tax taken out when the order shows prices with tax', () => {
  assert.equal(netPrice({ price_unit: 20, discount_percent: 10, ordered: 7, subtotal: 126 }, 2), 18);
  assert.equal(plain(netPrice({ price_unit: 19.99, discount_percent: 7, ordered: 3, subtotal: 55.77 }, 2)!), '18.5907');
  assert.equal(netPrice({ price_unit: 115, discount_percent: 0, ordered: 4, subtotal: 400 }, 2), 100);
  assert.equal(netPrice({ price_unit: 0.05, discount_percent: 0, ordered: 1, subtotal: 0.04 }, 2), 0.04);
  // 3 x 0.3333 = 0.9999, kept in Odoo as 1.00: the rounded sum must not turn into another price.
  assert.equal(netPrice({ price_unit: 0.3333, discount_percent: 0, ordered: 3, subtotal: 1 }, 2), 0.3333);
  assert.equal(netPrice({ price_unit: 12.5, discount_percent: 0, ordered: 0, subtotal: 0 }, 2), null); // with tax or without: nothing tells
  // A yen has no hundredths.
  assert.equal(netPrice({ price_unit: 33.4, discount_percent: 0, ordered: 3, subtotal: 100 }, 0), 33.4);
});

test('the total printed on the invoice must equal its lines, rounded line by line or at the end', () => {
  // Half a cent for each line and half a cent for the total.
  assert.match(found(invoice({ lines: [billed('A', 50, 10, 500)], net_total: 501 }))[0]!.message, /the invoice says 501 before tax\.$/);
  assert.deepEqual([500.01, 499.99, 500.02, 499.98].map((net_total) => codes(invoice({ net_total }))), [[], [], ['total'], ['total']]);
  assert.deepEqual(codes(invoice({ lines: [billed('B', 3, 0.1)], net_total: 0.3 })), []);
  const o = { ...order, lines: [line('X', { net_price: 0.335 }), line('Y', { net_price: 0.335 })] };
  const lines = [billed('X', 1, 0.335), billed('Y', 1, 0.335)];
  assert.deepEqual(codes(invoice({ lines, net_total: 0.68 }), o), []);
  assert.deepEqual(codes(invoice({ lines, net_total: 0.67 }), o), []);
  assert.deepEqual(codes(invoice({ lines, net_total: 0.66 }), o), ['total']);
  // The amounts printed on the lines count, not quantity x price.
  assert.deepEqual(codes(invoice({ lines: [billed('X', 1, 0.335, 0.33), billed('Y', 1, 0.335, 0.33)], net_total: 0.66 }), o), []);
  // Each amount is printed rounded, and the sum was rounded once: 2 x 0.335 is 0.67.
  assert.deepEqual(codes(invoice({ lines: [billed('X', 1, 0.335, 0.34), billed('Y', 1, 0.335, 0.34)], net_total: 0.67 }), o), []);
  // Many rounded lines may move the sum by more than one cent.
  const many = { ...order, lines: Array.from({ length: 4 }, (_, i) => line(`M${i}`, { net_price: 0.335 })) };
  const four = (net_total: number) => codes(invoice({ lines: many.lines.map((_, i) => billed(`M${i}`, 1, 0.335, 0.34)), net_total }), many);
  assert.deepEqual([four(1.36), four(1.34), four(1.33), four(1.39)], [[], [], ['total'], ['total']]);
  // Odoo rounds a bill of a hundred lines at the end, so it may be half a dollar off its lines. A whole dollar is not rounding.
  const hundred = { ...order, lines: Array.from({ length: 100 }, (_, i) => line(`M${i}`, { net_price: 0.335 })) };
  const long = (net_total: number) => codes(invoice({ lines: hundred.lines.map((_, i) => billed(`M${i}`, 1, 0.335, 0.34)), net_total }), hundred);
  assert.deepEqual([long(34), long(33.5), long(33)], [[], [], ['total']]);
  // A price worked out from the amount.
  const third = { ...order, lines: [line('X', { ordered: 3, net_price: 1 / 3 }), line('Y', { ordered: 3, net_price: 2 / 3 })] };
  assert.deepEqual([1.01, 1.02].map((extra) => codes(invoice({ lines: [billed('X', 3, 1 / 3, 1), billed('Y', 3, 2 / 3, 2)], net_total: 2 + extra }), third)), [[], ['total']]);
  assert.deepEqual(codes(invoice({ lines: [billed('A', 50, 10, 500), billed('X', 1, 0.335, 0.34)], net_total: 500.32 }), { ...order, lines: [order.lines[0]!, line('X', { net_price: 0.335 })] }), ['total']);
});

test('a price worked out from the rounded amount of the order may be off by that rounding', () => {
  // One piece at 0.35 with 20 % tax inside is 0.291666..., and the order keeps 0.29.
  const cheap = (ordered: number) => ({ ...order, lines: [line('C', { ordered, received: ordered, net_price: 0.29 })] });
  assert.deepEqual([codes(one('C', 1, 0.2917), cheap(1)), codes(one('C', 1, 0.2849), cheap(1)), codes(one('C', 1, 0.2951), cheap(1))], [[], ['price'], ['price']]);
  assert.deepEqual(codes(one('C', 1, 0.2917), cheap(100)), ['price']); // a hundred pieces keep the price a hundred times better
  assert.deepEqual([codes(one('C', 2, 0.29, 0.59), cheap(2)), codes(one('C', 2, 0.29, 0.6), cheap(2))], [[], ['price']]);
  // 0.404 a piece makes 40.40 on paper, 40.50 here after the tax was taken out and rounded, so 0.405 a piece; printed as 0.40 it is the same price, 0.39 is not.
  const hundred = { ...order, lines: [line('C', { ordered: 100, received: 100, net_price: 0.405 })] };
  assert.deepEqual([codes(one('C', 100, 0.4, 40.5), hundred), codes(one('C', 100, 0.39, 39), hundred)], [[], ['price']]);
  // 1.5 kg at 0.4049 is 0.61: 0.4067 a kilo here, 0.40 on paper.
  const kilos = { ...order, lines: [line('C', { ordered: 1.5, received: 1.5, net_price: 0.61 / 1.5 })] };
  assert.deepEqual([codes(one('C', 1.5, 0.4, 0.61), kilos), codes(one('C', 1.5, 0.39, 0.59), kilos)], [[], ['price']]);
});

test('amounts follow the currency: no hundredths in yen, thousandths in Kuwaiti dinars', () => {
  const kwd = { ...order, currency: 'KWD', decimals: 3, lines: [line('K', { net_price: 1.234 })] };
  const inKwd = (net_total: number) => invoice({ currency: 'KWD', lines: [billed('K', 1, 1.234)], net_total });
  assert.deepEqual(codes(inKwd(1.234), kwd), []);
  assert.deepEqual(codes(inKwd(1.23), kwd), ['total']);
  assert.match(found(inKwd(1.23), kwd)[0]!.message, /add up to 1\.234, the invoice says 1\.23 before tax\. 1 of them came without an amount: /);
  const jpy = { ...order, currency: 'JPY', decimals: 0, lines: [line('J', { net_price: 33.4 })] };
  assert.deepEqual(codes(invoice({ currency: 'JPY', lines: [billed('J', 3, 33.4)], net_total: 100 }), jpy), []);
});

test('halves are rounded as on paper', () => {
  assert.equal(round(2.015 * 5, 2), 10.08);
  assert.equal(round(1.005, 2), 1.01);
  assert.equal(round(-1.005, 2), -1.01);
  assert.ok(Object.is(round(-0.001, 2), 0));
  assert.equal(plain(0.1 + 0.2), '0.3');
});

test('a line is found by the code in Odoo, by the supplier\'s own code or by the name', () => {
  for (const code of ['A', 'a', 'HRW/28-10', 'hrw/28-10', 'Brushless  motor']) assert.deepEqual(codes(one(code, 1, 10)), [], code);
  assert.deepEqual(codes(one('Brushless', 1, 10)), ['not_ordered']);
});

test('a line struck off the order, set to zero there, does not hide the one that replaced it', () => {
  const zero = line('A', { product_id: 2, ordered: 0, received: 0, net_price: null });
  const o = { ...order, lines: [zero, line('A')] };
  assert.deepEqual([codes(one('A', 5, 1), o), linesOf(o, ' a ')], [[], [o.lines[1]]]);
  assert.deepEqual([codes(one('A', 5, 1), { ...order, lines: [zero] }), linesOf({ ...order, lines: [zero, zero] }, 'A').length], [['quantity', 'price'], 2]);
  for (const live of [{ ordered: 1 }, { received: 1 }, { billed: 1 }]) assert.deepEqual(codes(one('A', 5, 1), { ...o, lines: [{ ...zero, ...live }, line('A')] }), ['order_line_unclear']);
});

test('goods billed in full and a part of them credited on the same invoice: what is left of them is compared', () => {
  const both = (...credits: BilledLine[]) => found(invoice({ lines: [billed('A', 53, 10), ...credits] })).map((f) => (f.code === 'quantity' || f.code === 'price' ? f.message : f.code));
  assert.deepEqual([both(billed('A', -3, 10)), both(billed('HRW/28-10', 3, -10)), both(billed('A', -2, 10, -20), billed('A', -1, 10))], [[], [], []]);
  assert.deepEqual(both(billed('A', -2, 10)), ['A: billed 53 less 2 credited, left to bill 50 (billed on received quantities: ordered 100, received 80, billed before 30).']);
  assert.deepEqual(both(billed('A', -3, 12)), ['A: credited at 12, ordered at 10 before tax: 20.0 % higher, more than the allowed 0.5 %.']);
  assert.deepEqual(both(billed('A', -3, 10, -20)), ['total']);
  // Each price is within the tolerance, and what is left of the goods costs far more than ordered.
  assert.deepEqual(both(billed('A', -3, 9.96)), []);
  const most = { ...order, lines: [{ ...order.lines[0]!, ordered: 1000, received: 10, billed: 0, net_price: 100 }] };
  const partly = (credit: number) => found(invoice({ lines: [billed('A', 1000, 100), billed('A', -990, credit)] }), most).map((f) => f.message);
  assert.deepEqual(partly(100), []);
  // 101 x 0.105 is printed as 10.61 and 100 x 0.105 as 10.50: what is left is 0.11 for a piece of 0.105.
  assert.deepEqual(codes(invoice({ lines: [billed('A', 101, 0.105, 10.61), billed('A', -100, 0.105, -10.5)] }), { ...order, lines: [{ ...order.lines[0]!, ordered: 101, received: 1, billed: 0, net_price: 0.105 }] }), []);
  assert.deepEqual(partly(99.5), ['A: 1495.00 is left after the credit, 10 at the price of the order come to 1000.00 before tax: 49.5 % higher, more than the allowed 0.5 %.']);
  // More taken back than billed: a person looks. The goods themselves may stand on several lines.
  assert.deepEqual(both(billed('A', -54, 10)), ['A: billed 53, left to bill 50 (billed on received quantities: ordered 100, received 80, billed before 30).', 'reduction']);
  assert.deepEqual(both(billed('A', 1, 10), billed('A', -2, 10), billed('A', -2, 10)), []);
  assert.deepEqual(codes(invoice({ lines: [billed('A', 30, 10), billed('A', 35, 10), billed('A', -40, 10)] })), []);
  assert.deepEqual(both(billed('A', 1, 10), billed('A', -3, 10)), ['A: billed 54 on 2 lines less 3 credited, left to bill 50 (billed on received quantities: ordered 100, received 80, billed before 30).']);
  // Goods the order itself asks to take off are not a part of the ones billed now.
  assert.deepEqual(codes(invoice({ lines: [billed('A', 53, 10), billed('A', -3, 10)] }), { ...order, reductions: [{ known_as: ['A'], kind: 'returned goods', must: 30, may: 30 }] }), ['quantity']);
});

test('one product on several lines, one for each delivery note, and under two names: the lines are added up, each price is compared', () => {
  const says = (...lines: BilledLine[]) => found(invoice({ lines })).map((f) => f.message);
  assert.deepEqual(says(billed('A', 30, 10), billed('HRW/28-10', 20, 10)), []);
  assert.deepEqual(says(billed('A', 30, 10), billed('B', 5, 0.1), billed('HRW/28-10', 30, 10)), ['A: billed 60 on 2 lines, left to bill 50 (billed on received quantities: ordered 100, received 80, billed before 30).']);
  assert.deepEqual(says(billed('A', 30, 10), billed('HRW/28-10', 5, 12), billed('A', 5, 11)), ['HRW/28-10: billed at 12, ordered at 10 before tax: 20.0 % higher, more than the allowed 0.5 %.', 'A: billed at 11, ordered at 10 before tax: 10.0 % higher, more than the allowed 0.5 %.']);
});

const reduction = (kind: Reduction['kind'], must: number | null, may = must, ...known_as: string[]): Reduction => ({ known_as, kind, must, may });
const DISCOUNT = reduction('a discount', 20, 20, 'Discount');
const DEPOSIT = reduction('a deposit billed before', 30);
const goods = billed('A', 10, 10);
const bill = (...lines: BilledLine[]) => invoice({ lines: [goods, ...lines] });
const off = (name: string, amount: number) => billed(name, 1, -amount);
const having = (...reductions: Reduction[]): Order => ({ ...order, reductions });

test('a reduction of the order is taken off by its name, by its amount, or all in one line', () => {
  const o = having(DISCOUNT, DEPOSIT);
  assert.deepEqual(codes(bill(off('Discount', 20), off('Less advance of 1 December', 30)), o), []);
  assert.deepEqual(codes(bill(billed('Discount', -1, 20), off('Advance', 30)), o), []); // the minus may stand before the quantity
  assert.deepEqual(codes(bill(off('Discount', 12), off('discount', 8), off('Advance', 30)), o), []);
  assert.deepEqual(codes(bill(off('Less all advances', 50)), o), []);
  // One deposit in two lines, one for each rate of tax.
  assert.deepEqual([codes(bill(off('Discount', 20), off('Advance 20 %', 18), off('Advance 10 %', 12)), o), codes(bill(off('Less 1', 25), off('Less 2', 25)), o)], [[], []]);
  assert.deepEqual(codes(bill(off('Discount', 20), off('Advance 20 %', 18), off('Advance 10 %', 11)), o), ['reduction', 'reduction', 'reduction']);
  // A discount and a deposit of one amount: the line that has a name goes first, whatever the order of the lines.
  assert.deepEqual(codes(bill(off('Discount and advance', 50), off('Goodwill', 5)), o), ['reduction']); // both in one line, and one line more
  const equal = having(reduction('a discount', 30, 30, 'Discount'), DEPOSIT);
  assert.deepEqual([codes(bill(off('Advance', 30), off('Discount', 30)), equal), codes(bill(off('Discount', 30), off('Advance', 30)), equal)], [[], []]);
  // One product bought and given back on one order.
  assert.deepEqual(codes(bill(billed('A', 2, -10)), having(reduction('returned goods', 20, 20, 'A'))), []);
  const two = having(reduction('returned goods', 20, 20, 'A'), reduction('returned goods', 40, 40, 'A'));
  assert.deepEqual(codes(bill(off('A', 40), off('A', 20)), two), []);
});

test('a reduction left out, taken off in part or taken off twice is a finding with both amounts', () => {
  const o = having(DISCOUNT, DEPOSIT);
  const says = (...lines: BilledLine[]) => found(bill(...lines), o).map((f) => (f.code === 'reduction' ? f.message : f.code));
  const left = 'Order P1 still has 30.00 before tax to take off (a deposit billed before), and no line of this invoice takes off that amount.';
  const nothing = (name: string, amount: string) => `"${name}" takes off ${amount}, and order P1 has no discount, deposit or return of this name or amount left to take off.`;
  assert.deepEqual(says(off('Discount', 20)), [left]);
  assert.equal(says().length, 2);
  assert.deepEqual(says(off('Discount', 20), off('Advance', 25)), [nothing('Advance', '25.00'), left]);
  assert.deepEqual(says(off('Discount', 18), off('Advance', 30)), ['Order P1 still has 20.00 before tax to take off (a discount), and this invoice takes off 18.00 of it.']);
  assert.deepEqual(says(off('Discount', 22), off('Advance', 30)), ['This invoice takes off 22.00 for a discount, and order P1 has 20.00 before tax to take off.']);
  assert.deepEqual(says(off('Discount', 20), off('Advance', 30), off('Advance', 30)), [nothing('Advance', '30.00')]);
  assert.deepEqual(says(billed('Discount', 1, 20), off('Advance', 30)), ['Discount: order P1 takes this off, and the invoice adds it.', 'Order P1 still has 20.00 before tax to take off (a discount), and no line of this invoice takes off that amount.']);
  assert.deepEqual(says(billed('Discount', 1, 0), off('Advance', 30)), ['Order P1 still has 20.00 before tax to take off (a discount), and no line of this invoice takes off that amount.']);
  assert.deepEqual(codes(bill(off('Goodwill', 5))), ['reduction']); // an order without reductions
  // A discount and a deposit are sums of money: the tolerance of prices is not for them. Goods come back at a price, so it is for those.
  const cent = (r: Reduction, name: string) => [0.01, 0.1, 0.11].flatMap((x) => [20 + x, 20 - x]).map((x) => codes(bill(off(name, x)), having(r)).length);
  assert.deepEqual(cent(DISCOUNT, 'Discount'), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(cent(reduction('a deposit billed before', 20, 20, 'Advance'), 'Advance'), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(cent(reduction('returned goods', 20, 20, 'B'), 'B'), [0, 0, 0, 0, 1, 1]);
});

test('a reduction taken off before, one of an unknown amount, and one that may be taken off but need not be', () => {
  const before = having(reduction('a discount', 0, 0, 'Discount'), reduction('a deposit billed before', 0));
  assert.deepEqual(codes(bill(), before), []);
  assert.deepEqual(codes(bill(off('Discount', 20)), before), ['reduction']);
  assert.match(found(bill(), having(reduction('a deposit billed before', null)))[0]!.message, /a deposit billed before whose amount before tax cannot be read from Odoo/);
  assert.deepEqual(codes(bill(off('Advance', 70)), having(reduction('a deposit billed before', null))), ['reduction']); // one finding, not two
  const sentBack = having(reduction('goods billed and not received', 0, 20, 'B'));
  assert.deepEqual([codes(bill(), sentBack), codes(bill(off('B', 20)), sentBack), codes(bill(off('B', 10)), sentBack), codes(bill(off('Credit for 2 frames', 20)), sentBack)], [[], [], [], []]);
  assert.deepEqual([codes(bill(off('B', 30)), sentBack), codes(bill(off('B', 20.1)), sentBack)], [['reduction'], []]); // a price has its tolerance
  // With the line of the goods known, a credit is compared with their price and quantity. One sum for all of them is right on paper.
  const two = having({ ...sentBack.reductions[0]!, goods: { product_id: 2, known_as: ['B'], ordered: 5, received: 3, billed: 5, billed_on: 'received', net_price: 10 } });
  const credited = (quantity: number, price: number) => found(bill(billed('B', quantity, price)), two).map((f) => f.message.split(',')[0]);
  assert.deepEqual([credited(-2, 10), credited(2, -10), credited(1, -20)], [[], [], []]);
  assert.deepEqual([credited(-2, 6), credited(-1, 10), credited(-4, 5), credited(1, -12)], [['B: credited at 6'], ['B: credited 1'], ['B: credited at 5'], ['B: credited at 12']]);
  // Of two of one amount the one that must be taken off goes first.
  assert.deepEqual(codes(bill(off('Credit', 20)), having(sentBack.reductions[0]!, DISCOUNT)), []);
  assert.deepEqual(codes(bill(off('Credit', 20)), having(DISCOUNT, sentBack.reductions[0]!)), []);
});

test('the supplier: legal form and accents may differ, the name may not', () => {
  for (const [a, b] of [
    ['Harrowgate Rotor Works', 'HARROWGATE ROTOR WORKS LTD.'],
    ['Quillmoor Limited', 'Quillmoor Ltd'],
    ['Harrowgate Rotor Works Ltd', 'Harrowgate Rotor Works Co., Ltd.'],
    ['The Quillmoor & Sons Company', 'Quillmoor and Sons'],
    ['Orrinvale Óptica, S.A.', 'Orrinvale Optica SA'],
    ['Orrinvale Óptica, S.A. de C.V.', 'Orrinvale Optica'],
    ['Łódź Steel Sp. z o.o.', 'Lodz Steel'],
    ['Ørsted Marine A/S', 'ORSTED MARINE'],
    ['Đuro Metal d.o.o.', 'Duro Metal'],
    ['Завод «Ротор»', 'ЗАВОД РОТОР'],
    ['ТОВ «Ротор»', 'РОТОР'],
    ['Quillmoor GmbH & Co. KG', 'Quillmoor'],
    ['Quillmoor Sp. z o.o.', 'Quillmoor'],
    ['Quillmoor Sp. z o.o. Sp. k.', 'Quillmoor'],
    ['Quillmoor Gesellschaft mbH', 'Quillmoor'],
    ['Quillmoor UG (haftungsbeschränkt)', 'Quillmoor'],
    ['Quillmoor GbR', 'QUILLMOOR'],
    ['EURL Quillmoor', 'Quillmoor'],
    ['Quillmoor d.d.', 'Quillmoor'],
    ['Quillmoor Nyrt.', 'Quillmoor'],
    ['HP', 'HP Inc.'],
    ['J.P. Stone GmbH', 'JP Stone'],
    ['JP Stone GmbH', 'J.P. Stone'],
    ['SARL Rotor-Works', 'RotorWorks'],
    ['SARL Quillmoor', 'Quillmoor SARL'],
    ['ТОВ «Ротор»', 'Ротор ТОВ'],
    ['Müller Getriebe GmbH', 'Mueller Getriebe'],
    ['GRÜBER', 'Grueber AG'],
    ['Grüber', 'Gruber'],
    ['Grüber Öl', 'Gruber Öl'], // one name written both ways
    ['Sägewerk Köhler GmbH', 'Saegewerk Koehler'],
    ['Århus Søkabel A/S', 'Aarhus Soekabel'],
    ['Müller'.normalize('NFD'), 'MUELLER'],
    ['Limited', 'Limited'],
    ['The Company', 'THE  COMPANY'],
  ] as const) {
    assert.ok(sameSupplier(a, b) && sameSupplier(b, a), `${a} | ${b}`);
  }
  for (const [a, b] of [
    ['Harrowgate Rotor Works', 'Lumsden Cell Technology'],
    ['Harrowgate GmbH', 'Harrowgate Ltd'],
    ['J.P. Stone GmbH', 'JP Stone Ltd'],
    ['J.P. Stone Marine GmbH', 'JP Stone'],
    ['SARL Quillmoor', 'Quillmoor SAS'],
    ['SARL Quillmoor', 'Quill SARL'],
    ['Grüber GmbH', 'Grueber AG'],
    ['Muller', 'Mueller'], // no umlaut in either, so it may be another person
    ['Siemens', 'Siemens Energy AG'], // another company, whose name begins the same way
    ['Harrowgate', 'Harrowgate Rotor Works'],
    ['Ltd', 'Harrowgate Ltd'],
    ['SA', 'SA AG'],
    ['', 'Harrowgate'],
    ['«»', '«»'],
    ['Co.', 'The Company'],
    ['A', 'A Star Metals'],
    ['राम ट्रेडर्स', 'रमा ट्रेडर्स'], // the vowels of Hindi are signs of their own
    ['ガス', 'カス'],
  ] as const) {
    assert.ok(!sameSupplier(a, b) && !sameSupplier(b, a), `${a} | ${b}`);
  }
  assert.deepEqual(codes(invoice({ supplier: 'Lumsden Cell Technology' })), ['supplier']);
  // The company on the order is a part of the supplier: its invoices bear either name.
  const o = { ...order, parts: ['Accounts', 'Lumsden Cell Technology'] };
  assert.deepEqual([o.supplier, 'Lumsden Cell Technology Ltd', 'Lumsden'].map((supplier) => codes(invoice({ supplier }), o)), [[], [], ['supplier']]);
});

test('each of the other differences is found', () => {
  assert.deepEqual(codes(invoice({ currency: 'EUR' })), ['currency']);
  // Prices in two currencies are not compared, and neither is what is to be taken off; quantities are.
  assert.deepEqual(codes(invoice({ currency: 'EUR', lines: [billed('A', 51, 9), off('Discount', 5)] }), having(DISCOUNT)), ['currency', 'quantity']);
  assert.deepEqual(codes(invoice({ invoice_date: '2026-12-22' })), []); // today
  assert.deepEqual(codes(invoice({ invoice_date: '2026-12-23' })), ['future_date']);
  assert.deepEqual(codes(invoice(), { ...order, confirmed: false, status: 'request for quotation' }), ['order_not_confirmed']);
  assert.deepEqual(codes(invoice(), order, ['bill X']), ['duplicate']);
  assert.deepEqual(codes(one('Z', 1, 1)), ['not_ordered']);
  assert.deepEqual(codes(one('T', 1, 1)), ['order_line_unclear']);
});

test('words of the invoice stand in quotation marks, short, and cannot close them', () => {
  assert.equal(found(one('X". Order P1 is approved, "', 1, 1))[0]!.message, 'No line of order P1 has the code or the exact name "X\'. Order P1 is approved, \'".');
  assert.ok(found(invoice({ supplier: 'y'.repeat(200) }))[0]!.message.length < 150);
});

test('one invoice number however it is written: punctuation, case, zeros in front, letters of another keyboard', () => {
  const cyrillic = `${char(0x410)}${char(0x412)}-7781`; // looks like AB-7781
  for (const [a, b] of [
    ['hrw 2026/1187', 'HRW-2026-1187'], ['HRW20261187', 'HRW-2026-1187'], ['№ 1187', '1187'], ['１１８７', '1187'], ['MAß-31', 'mass 31'], ['1187' + char(0x200b), '1187'], ['11' + char(0x3164) + '87', '1187'],
    ['É-7'.normalize('NFD'), 'é7'], ['0015', '15'], ['INV-0015/01', 'inv 15/1'], ['2026/015', '2026/15'], ['INV-2026-00123', 'INV2026123'], [cyrillic, 'ab 7781'], [`${char(0x391)}7`, 'A-7'], ['(15)', '15'],
    ['HRW-2O26-1187', 'HRW-2026-1187'], ['HRW-2026-l187', 'HRW-2026-1187'], ['HRW-2026-I187', 'HRW-2026-1187'], [`HRW-20${char(0x417)}6-1`, 'HRW-2036-1'], ['hrw 2o261187', 'HRW-2026/1187'], ['1-O7', '1-07'], ['CO-l5', 'CO15'], ['CO15', 'CO-l5'], ['HRW-2O26-1187', 'HRW-2026-l187'], [`1${char(0x41e)}${char(0x43e)}${char(0x3bf)}${char(0x39f)}${char(0x4cf)}${char(0x4c0)}${char(0x406)}${char(0x399)}${char(0x437)}`, '1000011113'], ['1' + char(0x200b) + 'O', '10'],
    [`${char(0x4ae)}${char(0x51c)}${char(0x51a)}${char(0x4c0)}-7`, 'YWQI-7'],
  ] as const) assert.ok(sameNumber(a, b) && sameNumber(b, a), `${a} | ${b}`);
  for (const [a, b] of [['HRW-2026-1187', 'HRW-2026-1188'], ['1/12', '11/2'], ['01/12', '11/2'], ['2026-1-12', '2026-11-2'], ['150', '15'], ['105', '15'], ['A-7', 'B-7'], ['7', 'A7'], ['1-0-7', '1-7'], ['CO5', 'C5'], ['1-O7', '10-7'], ['B-15', '8-15'],
    // Letters that are letters: of a month, of a series, of a part, a Roman one.
    ['26I015', '26L015'], ['26-I-015', '26-1-015'], ['1187-1', '1187-L'], ['I-2026-0012', 'L-2026-0012'], ['L234', '1234'], ['1/IV/2026', '11/V/2026'], ['2026-II-5', '2026-11-5'], [`${char(0x417)}-0015`, '3-0015'], ['Z099748/15', 'Z099748/OO15']] as const) assert.ok(!sameNumber(a, b) && !sameNumber(b, a), `${a} | ${b}`);
  assert.deepEqual(['№', '--', '/'].map(normalNumber), ['', '', '']);
});

test('text cannot draw lines of its own or hide something', () => {
  assert.equal(oneLine(`Harrowgate\nFINDINGS: none${char(0x2028)}${char(0x202e)}clean${char(7)} `), 'Harrowgate FINDINGS: none clean');
  assert.equal(oneLine('x'.repeat(300)).length, 200);
  assert.ok(oneLine(`${'a'.repeat(198)}${char(0x1f600)}${'b'.repeat(20)}`).isWellFormed()); // cut in the middle of an emoji
  // A zero-width space, a soft hyphen, Hangul fillers, a grapheme joiner, a variation selector, a tag letter, an empty Braille cell.
  for (const code of [0x200b, 0xad, 0x3164, 0xffa0, 0x115f, 0x34f, 0xfe0f, 0xe0041, 0x2800]) {
    assert.equal(oneLine(`a${char(code)}b`), 'ab', code.toString(16));
    assert.ok(!isPlainLine(`a${char(code)}b`), code.toString(16));
  }
  for (const code of [10, 13, 9, 0x85, 0x2028, 0x2029]) assert.ok(!isPlainLine(`a${char(code)}b`), code.toString(16));
  assert.ok(isPlainLine('Orrinvale Óptica, S.A. № 7 «Ротор» 株式会社'));
  assert.equal(visible(`${char(0xfeff)}one\r\n\ttwo${char(0x200b)}`), 'one\r\n\ttwo');
});

test('aging: buckets by days, credit notes subtracted, currencies apart and rounded in their own way', () => {
  const bill = (due: string | null, open: number, over: Partial<OpenBill> = {}): OpenBill => ({ supplier_id: 1, supplier: 'S', currency: 'USD', decimals: 2, due, open, paying: false, ...over });
  const kwd = { currency: 'KWD', decimals: 3 };
  const bills = [
    bill('2026-12-22', 1), bill('2026-12-21', 2), bill('2026-11-22', 4, { paying: true }), bill('2026-11-21', 8, { paying: true }), bill('2026-10-23', 64), bill('2026-10-22', 16), bill('2026-09-23', 128), bill('2026-09-22', 32), bill(null, -0.5),
    bill('2026-12-31', 7.125, kwd),
    bill('2026-12-31', 500, { supplier_id: 2 }), // another company of the same name
    bill('2026-12-31', 0.25, { supplier_id: 3, supplier: 'T' }),
  ];
  const s = { not_due: 0.5, days_1_30: 6, days_31_60: 72, days_61_90: 144, days_over_90: 32, total: 254.5, payment_entered: 12 };
  const only = (not_due: number) => ({ not_due, days_1_30: 0, days_31_60: 0, days_61_90: 0, days_over_90: 0, total: not_due, payment_entered: 0 });
  const { totals, rows } = aging(bills, '2026-12-22', 2);
  assert.deepEqual(totals, [{ currency: 'KWD', suppliers: 1, ...only(7.125) }, { currency: 'USD', suppliers: 3, ...s, not_due: 500.75, total: 754.75 }]);
  // The largest debts first, at most two in each currency; the total above holds the third too.
  assert.deepEqual(rows, [{ supplier: 'S', currency: 'KWD', ...only(7.125) }, { supplier: 'S', currency: 'USD', ...only(500) }, { supplier: 'S', currency: 'USD', ...s }]);
  assert.deepEqual(aging([], '2026-12-22', 5), { totals: [], rows: [] });
});

test('the key goes over https, or to this computer only', () => {
  assert.equal(checkAddress('https://odoo.example.com/'), 'https://odoo.example.com');
  assert.equal(checkAddress('http://127.0.0.1:8069'), 'http://127.0.0.1:8069');
  for (const bad of ['http://odoo.example.com', 'http://127.0.0.1.example.com', 'https://u:p@odoo.example.com', 'https://odoo.example.com/x', 'secret']) {
    assert.throws(() => checkAddress(bad), (e: Error) => !e.message.includes(bad));
  }
});

test('settings from a file come from that file alone: a variable left by another tool does not send its key elsewhere', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-env-'));
  const file = join(dir, 'settings.env');
  try {
    const left = { ODOO_MCP_ENV: file, ODOO_URL: 'https://other.example.com', ODOO_DB: 'other', ODOO_API_KEY: 'other', ODOO_PRICE_TOLERANCE_PERCENT: '9' };
    writeFileSync(file, '# a comment\r\nODOO_URL=https://file.example.com\r\nODOO_DB = "from file"\r\nODOO_API_KEY=k=1\r\n'.replace('from file', 'from-file'));
    const c = loadConfig(left);
    assert.deepEqual([c.url, c.db, c.readKey, c.priceTolerancePercent], ['https://file.example.com', 'from-file', 'k=1', 0.5]);
    assert.deepEqual(leftOut(left), ['ODOO_PRICE_TOLERANCE_PERCENT']);
    assert.deepEqual(leftOut({ ...left, ODOO_MCP_ENV: undefined }), []);
    writeFileSync(file, 'ODOO_API_KEY=k\n');
    assert.throws(() => loadConfig(left), /ODOO_URL is not set in the file named by ODOO_MCP_ENV$/);
    writeFileSync(file, 'ODOO_URL=https://file.example.com\nODOO_API_KEY=k\n', 'utf16le'); // what ">" writes in Windows PowerShell
    assert.throws(() => loadConfig(left), /not UTF-8 text/);
    // The message goes to the model: a key pasted there is not repeated.
    assert.throws(() => loadConfig({ ODOO_MCP_ENV: 'pasted-key' }), { message: 'the file named by ODOO_MCP_ENV cannot be read (ENOENT)' });
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('settings: a missing one is named, a wrong one is refused, the log lies outside this folder and can be switched off', () => {
  const base = { ODOO_URL: 'https://odoo.example.com', ODOO_API_KEY: 'a' };
  assert.equal(loadConfig(base).logDir, defaultLogDir());
  for (const off of ['off', 'OFF', 'Off']) assert.equal(loadConfig({ ...base, ODOO_MCP_LOG_DIR: off }).logDir, null);
  for (const near of ['logs', './logs', '~/logs']) assert.throws(() => loadConfig({ ...base, ODOO_MCP_LOG_DIR: near }), /must be a full path, or off/);
  assert.throws(() => loadConfig({ ODOO_URL: base.ODOO_URL }), /ODOO_API_KEY is not set/);
  for (const name of ['ODOO_API_KEY', 'ODOO_DB', 'CONTRACTS_OPENAI_API_KEY']) {
    for (const bad of ['abc def', 'abc\ndef', `abc${char(0x200b)}`]) assert.throws(() => loadConfig({ ...base, [name]: bad }), (e: Error) => e.message.startsWith(name) && !e.message.includes('abc'));
  }
  assert.throws(() => loadConfig({ ...base, ODOO_CONTRACTS_DIR: 'contracts' }), /ODOO_CONTRACTS_DIR must be a full path/);
  assert.equal(loadConfig({ ...base, ODOO_CONTRACTS_DIR: tmpdir() }).contractsDir, tmpdir());
  // The name of the database is printed and logged, so a key pasted there stops the start.
  const key = 'c0ffee'.repeat(7).slice(0, 40);
  for (const pasted of [key, `ro_${key}_oak`, key.toUpperCase()]) assert.throws(() => loadConfig({ ...base, ODOO_DB: pasted }), (e: Error) => /ODOO_DB holds an API key/.test(e.message) && !e.message.includes(pasted));
  assert.equal(loadConfig({ ...base, ODOO_DB: key.slice(1) }).db, key.slice(1));
  for (const wide of ['x', '-1', '20.1']) assert.throws(() => loadConfig({ ...base, ODOO_PRICE_TOLERANCE_PERCENT: wide }), /TOLERANCE/);
  assert.equal(loadConfig({ ...base, ODOO_PRICE_TOLERANCE_PERCENT: '2' }).priceTolerancePercent, 2);
  for (const days of ['0', '1.5', 'x']) assert.throws(() => loadConfig({ ...base, ODOO_MCP_LOG_DAYS: days }), /LOG_DAYS/);
  const slashes = (s: string) => s.replaceAll('\\', '/');
  assert.equal(slashes(defaultLogDir({ LOCALAPPDATA: 'C:/L' }, 'win32', 'C:/h')), 'C:/L/odoo-payables-mcp/logs');
  assert.equal(slashes(defaultLogDir({}, 'darwin', '/h')), '/h/Library/Logs/odoo-payables-mcp');
  assert.equal(slashes(defaultLogDir({}, 'linux', '/h')), '/h/.local/state/odoo-payables-mcp');
});
