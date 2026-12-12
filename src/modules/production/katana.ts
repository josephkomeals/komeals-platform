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
