// Kitchen app: batch codes and ingredient availability, read from Katana.
// - Which items are batch tracked (product or material setting in Katana).
// - Batches in stock for an ingredient, for the operator to pick when closing an order.
// - The default batch code for what we make: the day it's completed, DDMMYY (e.g. 131226), matching codes already in Katana.

import { katanaGet } from '../modules/production/katana';

type VariantPM = { id: number; product_or_material?: { batch_tracked?: boolean } | null };
export type BatchStock = { batch_id: number | null; batch_number: string | null; batch_created_date: string | null; expiration_date: string | null; location_id: number; variant_id: number; quantity_in_stock: number | string };

/** Variant ids (of those given) whose item is batch tracked in Katana. */
export async function batchTracked(key: string, variantIds: number[]) {
  const out = new Set<number>();
  const ids = [...new Set(variantIds)];
  for (let i = 0; i < ids.length; i += 50) {
    const q = ids.slice(i, i + 50).map((v) => `ids[]=${v}`).join('&');
    const r = await katanaGet<VariantPM>(key, `/variants?${q}&extend=product_or_material&limit=50`);
    for (const v of r.data) if (v.product_or_material?.batch_tracked) out.add(v.id);
  }
  return out;
}

/** Batches of a variant with stock at a location (newest first). */
export async function batchesInStock(key: string, variantId: number, locationId?: number | null) {
  const r = await katanaGet<BatchStock>(key, `/batch_stocks?variant_id=${variantId}${locationId ? `&location_id=${locationId}` : ''}&limit=100`);
  return r.data
    .filter((b) => b.batch_id != null && (Number(b.quantity_in_stock) || 0) > 0)
    .sort((a, b) => (b.batch_created_date ?? '').localeCompare(a.batch_created_date ?? ''));
}

/** Today's batch code in London time: DDMMYY. */
export function todayBatchCode(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: '2-digit', month: '2-digit', year: '2-digit' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('day')}${g('month')}${g('year')}`;
}

/** Katana says the ingredient isn't in stock (not there, or only expected). */
export const notAvailable = (a: string | null | undefined) => a === 'NOT_AVAILABLE' || a === 'EXPECTED';

export const NOT_AVAILABLE_MSG = 'Item not available on system, please talk to your manager.';
