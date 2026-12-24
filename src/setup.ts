// What `--check` prints: whether the key reads what the tools need, and whether its user has more rights than that.
import type { Config } from './config.ts';
import type { Contracts } from './contracts.ts';
import { fieldsOf, MODELS, OdooFailure, Reader, type ReadableModel } from './odoo.ts';

const WATCHED: Partial<Record<ReadableModel, string>> = {
  'purchase.order': 'purchase orders',
  'account.move': 'vendor bills',
  'res.partner': 'suppliers',
  'product.product': 'products',
};

export async function checkSetup(cfg: Config, contracts?: Contracts): Promise<{ ok: boolean; lines: string[] }> {
  const odoo = new Reader(cfg);
  // Side by side, so that an address that never answers costs one time limit and not one for each model.
  const read = await Promise.all(
    MODELS.map(async (model) => {
      try {
        const unit = model === 'purchase.order.line' ? await odoo.unitField() : '';
        await odoo.rows(model, [], fieldsOf(model, unit), 1, 'id');
        return `ok    ${model}: ${await odoo.count(model, [])} records`;
      } catch (e) {
        const detail = e instanceof OdooFailure && e.detail ? ` (${e.detail})` : '';
        return `FAIL  ${model}: ${(e as Error).message}${detail}`;
      }
    }),
  );
  // First of all, which books these are.
  const lines = [`Odoo at ${cfg.url}, ${cfg.db ? `database ${cfg.db}` : 'no database named'}`, ...read];
  const ok = !lines.some((l) => l.startsWith('FAIL'));
  if (!ok) return { ok, lines };
  const others = (await odoo.companies()) - 1;
  lines.push(`ok    company: ${await odoo.company()}${others > 0 ? `, the default one of this user. It may open ${others} more, and this server does not read them` : ''}`);
  if (contracts) {
    lines.push(`ok    contracts: ${contracts.all.length}`);
    for (const supplier of new Set(contracts.all.map((c) => c.supplier))) {
      if (!(await odoo.count('res.partner', [['name', '=', supplier]]))) lines.push(`WARN  no supplier in Odoo is called exactly "${supplier}", so the contracts with this name are never found.`);
    }
  }
  if (odoo.readOnlyKey) {
    lines.push('ok    the key is read-only');
    return { ok, lines };
  }
  const supplier = (await odoo.rows('purchase.order', [], ['partner_id'], 1, 'id desc'))[0]?.partner_id as [number, string] | undefined;
  const more: string[] = [];
  for (const [model, name] of Object.entries(WATCHED) as [ReadableModel, string][]) {
    if (await odoo.mayChange(model, model === 'res.partner' ? supplier?.[0] : undefined)) more.push(name);
  }
  if (more.length) lines.push(`WARN  this server only reads, but the user of this key may also change ${more.join(', ')}. Take these rights away in Odoo, or on Odoo 20 use a read-only key.`);
  return { ok, lines };
}
