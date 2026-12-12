// Read-only Katana client: copies items across so production info and units can be attached to them.
// Katana API: https://developer.katanamrp.com — bearer token from Katana Settings → API.

const BASE = 'https://api.katanamrp.com/v1';

type KatanaVariant = {
  id: number;
  sku: string | null;
  product_id: number | null;
  material_id: number | null;
  type: string;
  product_or_material?: {
    name: string;
    uom: string | null;
    category_name: string | null;
    is_producible?: boolean;
    purchase_uom?: string | null;
    purchase_uom_conversion_rate?: string | number | null;
  } | null;
};

export type SyncedItem = {
  katana_variant_id: number;
  katana_product_id: number | null;
  kind: 'product' | 'material';
  sku: string | null;
  name: string;
  uom: string | null;
  category: string | null;
  is_producible: number;
  purchase_uom: string | null;
  purchase_uom_rate: number | null;
};

/** All product and material variants, paged. Stops after 80 pages (20,000 items) as a safety net. */
export async function fetchKatanaItems(apiKey: string): Promise<SyncedItem[]> {
  const out: SyncedItem[] = [];
  for (let page = 1; page <= 80; page++) {
    const res = await fetch(`${BASE}/variants?extend=product_or_material&limit=250&page=${page}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    });
    if (res.status === 401) throw new Error('Katana rejected the API key.');
    if (!res.ok) throw new Error(`Katana answered ${res.status}.`);
    const body = (await res.json()) as { data: KatanaVariant[] };
    for (const v of body.data) {
      const pm = v.product_or_material;
      if ((v.type !== 'product' && v.type !== 'material') || !pm) continue;
      const rate = pm.purchase_uom_conversion_rate == null ? null : Number(pm.purchase_uom_conversion_rate);
      out.push({
        katana_variant_id: v.id,
        katana_product_id: v.product_id ?? v.material_id,
        kind: v.type,
        sku: v.sku || null,
        name: pm.name,
        uom: pm.uom,
        category: pm.category_name,
        is_producible: v.type === 'product' && pm.is_producible !== false ? 1 : 0,
        purchase_uom: pm.purchase_uom || null,
        purchase_uom_rate: rate && Number.isFinite(rate) && rate > 0 ? rate : null,
      });
    }
    const pg = JSON.parse(res.headers.get('X-Pagination') ?? '{}') as { last_page?: string };
    if (pg.last_page !== 'false' || body.data.length === 0) break;
  }
  return out;
}

/** One read-only GET against the Katana API. Returns the data rows and whether there is a later page. */
export async function katanaGet<T>(apiKey: string, path: string): Promise<{ data: T[]; more: boolean }> {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } });
  if (res.status === 401) throw new Error('Katana rejected the API key.');
  if (res.status === 429) throw new Error('Katana is busy (too many requests this minute). Wait a minute and try again.');
  if (!res.ok) throw new Error(`Katana answered ${res.status}.`);
  const body = (await res.json()) as { data: T[] };
  const pg = JSON.parse(res.headers.get('X-Pagination') ?? '{}') as { last_page?: string };
  return { data: body.data ?? [], more: pg.last_page === 'false' };
}

export type KatanaStock = {
  location_id: number;
  quantity_in_stock: string | null;
  quantity_committed: string | null;
  quantity_expected: string | null;
  average_cost: string | null;
  value_in_stock: string | null;
};

export type KatanaMovement = {
  id: number;
  resource_type: string;
  caused_by_order_no: string | null;
  movement_date: string;
  quantity_change: number;
  balance_after: number;
  value_per_unit: number;
};

const memo = new Map<string, { at: number; value: unknown }>();

/** Keep a Katana answer for `ttlSec` seconds in the katana_cache table, shared by every user. Falls back to a live read. */
export async function cachedKatana<T>(db: D1Database, key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
  try {
    const row = await db.prepare('SELECT body, fetched_at FROM katana_cache WHERE key = ?').bind(key).first<{ body: string; fetched_at: string }>();
    if (row && Date.now() - Date.parse(row.fetched_at) < ttlSec * 1000) return JSON.parse(row.body) as T;
  } catch {
    // Table not there yet (database update not applied): keep a copy in this server's memory instead.
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < ttlSec * 1000) return hit.value as T;
    const value = await load();
    memo.set(key, { at: Date.now(), value });
    return value;
  }
  const fresh = await load();
  await db
    .prepare('INSERT INTO katana_cache (key, body, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at')
    .bind(key, JSON.stringify(fresh), new Date().toISOString())
    .run();
  return fresh;
}

export async function dropKatanaCache(db: D1Database, key: string) {
  memo.delete(key);
  try {
    await db.prepare('DELETE FROM katana_cache WHERE key = ?').bind(key).run();
  } catch {
    /* table not there yet */
  }
}

/** Calendar day (YYYY-MM-DD) in London time. */
export const londonDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Every page of a Katana list (250 a page, up to maxPages). */
export async function allPages<T>(key: string, path: string, maxPages = 8) {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await katanaGet<T>(key, `${path}${path.includes('?') ? '&' : '?'}limit=250&page=${page}`);
    out.push(...r.data);
    if (!r.more) break;
  }
  return out;
}

