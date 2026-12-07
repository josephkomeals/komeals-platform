// Read-only Katana client: copies items across so production info can be attached to them.
// Katana API: https://developer.katanamrp.com — bearer token from Katana Settings → API.

const BASE = 'https://api.katanamrp.com/v1';

type KatanaVariant = {
  id: number;
  sku: string | null;
  product_id: number | null;
  type: string;
  product_or_material?: { name: string; uom: string | null; category_name: string | null; is_producible?: boolean } | null;
};

export type SyncedItem = {
  katana_variant_id: number;
  katana_product_id: number | null;
  sku: string | null;
  name: string;
  uom: string | null;
  category: string | null;
  is_producible: number;
};

/** All product variants (not materials), paged. Stops after 40 pages (10,000 items) as a safety net. */
export async function fetchKatanaProducts(apiKey: string): Promise<SyncedItem[]> {
  const out: SyncedItem[] = [];
  for (let page = 1; page <= 40; page++) {
    const res = await fetch(`${BASE}/variants?extend=product_or_material&limit=250&page=${page}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    });
    if (res.status === 401) throw new Error('Katana rejected the API key.');
    if (!res.ok) throw new Error(`Katana answered ${res.status}.`);
    const body = (await res.json()) as { data: KatanaVariant[] };
    for (const v of body.data) {
      if (v.type !== 'product' || !v.product_or_material) continue;
      out.push({
        katana_variant_id: v.id,
        katana_product_id: v.product_id,
        sku: v.sku,
        name: v.product_or_material.name,
        uom: v.product_or_material.uom,
        category: v.product_or_material.category_name,
        is_producible: v.product_or_material.is_producible ? 1 : 0,
      });
    }
    const pg = JSON.parse(res.headers.get('X-Pagination') ?? '{}') as { last_page?: string };
    if (pg.last_page !== 'false' || body.data.length === 0) break;
  }
  return out;
}
