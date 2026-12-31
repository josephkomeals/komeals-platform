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

/** Kitchen rounding (12/31): grams and millilitres to whole numbers (9.25 g → 9 g), other units to one decimal
 *  (2.08 kg → 2.1 kg), whole numbers from 100 up. Tiny amounts keep enough digits not to show 0. The same rule
 *  runs on the tablet (KROUND_JS), and the rounded amounts are what goes to Katana on closing. */
export const SMALL_UNITS = /^(g|gr|gram|grams|ml|millilitre|millilitres|milliliter|milliliters|cc)$/i;
export function kround(n: number, unit: string | null | undefined) {
  const a = Math.abs(n);
  if (!(a > 0)) return 0;
  const dp = SMALL_UNITS.test((unit ?? '').trim()) ? (a >= 1 ? 0 : 1) : a >= 100 ? 0 : a >= 0.1 ? 1 : 2;
  const r = Math.round(n * 10 ** dp) / 10 ** dp;
  return r === 0 ? Number(n.toPrecision(1)) : r;
}
/** Rounding when only Katana's base unit is known (QC closes): kg and L under 1 round as whole g / ml. */
export function kroundBase(n: number, uom: string | null | undefined) {
  const u = (uom ?? '').trim().toLowerCase();
  if ((u === 'kg' || u === 'l' || u === 'ltr' || u === 'litre' || u === 'liter') && Math.abs(n) < 1) return kround(n * 1000, 'g') / 1000;
  return kround(n, uom);
}

/** Base unit of each variant's item in Katana. */
export async function variantUoms(key: string, variantIds: number[]) {
  const out = new Map<number, string>();
  const ids = [...new Set(variantIds)];
  for (let i = 0; i < ids.length; i += 50) {
    const q = ids.slice(i, i + 50).map((v) => `ids[]=${v}`).join('&');
    const r = await katanaGet<{ id: number; product_or_material?: { uom?: string | null } | null }>(key, `/variants?${q}&extend=product_or_material&limit=50`);
    for (const v of r.data) if (v.product_or_material?.uom) out.set(v.id, v.product_or_material.uom);
  }
  return out;
}

/** Whether an item has Quality check switched on (managers app's item_qc table, migration 0043 on their branch).
 *  Null when that table isn't there yet; callers then fall back to "final dishes go to QC". Kept here rather
 *  than imported so the Kitchen app doesn't depend on the managers module. */
export async function qcOn(db: D1Database, variantId: number): Promise<boolean | null> {
  try {
    const r = await db.prepare('SELECT q.enabled FROM item_qc q JOIN items i ON i.id = q.item_id WHERE i.katana_variant_id = ?').bind(variantId).first<{ enabled: number }>();
    return !!r?.enabled;
  } catch {
    return null;
  }
}
