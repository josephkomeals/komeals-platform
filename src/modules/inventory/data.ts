// Inventory data: items with their stock levels, and the rules for Short / Low / OK.

export type ItemType = 'ingredient' | 'sub_recipe' | 'product';
export const TYPE_LABEL: Record<ItemType, string> = { ingredient: 'Ingredient', sub_recipe: 'Sub-recipe', product: 'Product' };

export type Item = {
  id: number;
  sku: string;
  katana_id: string | null;
  name: string;
  type: ItemType;
  category: string;
  base_unit: string;
  cost_pence: number | null;
  reorder_at: number | null;
  allergens: string | null;
  hechsher: string;
  batch_tracked: number;
  locked_at: string | null;
  updated_at: string;
  in_stock: number;
  committed: number;
  expected: number;
  stock_updated: string | null;
};

export type Status = 'short' | 'low' | 'ok';
export const STATUS: Record<Status, { label: string; cls: string; order: number }> = {
  short: { label: 'Short', cls: 'red', order: 0 },
  low: { label: 'Low', cls: 'orange', order: 1 },
  ok: { label: 'OK', cls: 'green', order: 2 },
};

export const available = (i: Item) => i.in_stock - i.committed + i.expected;

/** Short = orders need more than we have and expect. Low = below the reorder point. */
export function status(i: Item): Status {
  const a = available(i);
  if (a < 0) return 'short';
  if (i.reorder_at !== null && a < i.reorder_at) return 'low';
  return 'ok';
}

export const byStatusThenName = (a: Item, b: Item) =>
  STATUS[status(a)].order - STATUS[status(b)].order || a.name.localeCompare(b.name);

export async function loadItems(db: D1Database): Promise<Item[]> {
  return (
    await db
      .prepare(
        `SELECT i.*, COALESCE(s.in_stock, 0) AS in_stock, COALESCE(s.committed, 0) AS committed,
                COALESCE(s.expected, 0) AS expected, s.updated_at AS stock_updated
         FROM items i LEFT JOIN stock_levels s ON s.item_id = i.id
         WHERE i.active = 1`,
      )
      .all<Item>()
  ).results;
}

export const qty = (n: number, unit: string) => {
  const r = Math.round(n * 10) / 10;
  const s = Math.abs(r).toLocaleString('en-GB', { maximumFractionDigits: 1 });
  return `${r < 0 ? '−' : ''}${s} ${unit}`;
};

export const money = (pence: number) =>
  '£' + (pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' });

/** Sidebar badge on Stock: how many items need action; red when any are short. */
export async function stockBadge(db: D1Database) {
  const items = await loadItems(db);
  const st = items.map(status);
  return { '/inventory/stock': { n: st.filter((s) => s !== 'ok').length, red: st.includes('short') } };
}

export async function jumpItems(db: D1Database, q: string) {
  const like = `%${q.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
  const rows = (
    await db
      .prepare(
        `SELECT id, sku, name, type FROM items WHERE active = 1 AND (name LIKE ?1 ESCAPE '\\' OR sku LIKE ?1 ESCAPE '\\')
         ORDER BY name LIMIT 8`,
      )
      .bind(like)
      .all<{ id: number; sku: string; name: string; type: ItemType }>()
  ).results;
  return rows.map((r) => ({ label: r.name, hint: `${r.sku} · ${TYPE_LABEL[r.type]}`, href: `/inventory/items?peek=${r.id}` }));
}
