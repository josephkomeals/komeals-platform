// Zoho Inventory style item page: item list on the left, the item on the right with tabs.
// Products: Item info, Production, Nutrition, Transactions, History.
// Ingredients and materials: Item info, Nutrition, Transactions, History.

import type { Child } from 'hono/jsx';
import { KosherPill, fmtNum, fmtWhen, kosherLabel } from './common';
import { katanaGet, type KatanaMovement, type KatanaStock } from './katana';
import type { Item } from './items';

export type Tab = 'info' | 'production' | 'nutrition' | 'transactions' | 'history';

export const tabsFor = (it: Item): { key: Tab; label: string }[] => [
  { key: 'info', label: 'Item info' },
  { key: 'nutrition', label: 'Nutrition' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'history', label: 'History' },
];

export const kindLabel = (it: Item) => (it.kind === 'material' ? 'Ingredient / material' : 'Product');

// ---------- Left-hand item list ----------

export async function ItemListPane(props: { db: D1Database; current: Item; q: string; kind: string }) {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (props.kind === 'product' || props.kind === 'material') {
    where.push('kind = ?');
    binds.push(props.kind);
  }
  if (props.q) {
    where.push('(name LIKE ? OR sku LIKE ?)');
    binds.push(`%${props.q}%`, `%${props.q}%`);
  }
  const rows = (
    await props.db
      .prepare(`SELECT id, name, sku, kind, uom FROM items ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name LIMIT 500`)
      .bind(...binds)
      .all<Pick<Item, 'id' | 'name' | 'sku' | 'kind' | 'uom'>>()
  ).results;
  const keep = new URLSearchParams();
  if (props.q) keep.set('q', props.q);
  if (props.kind) keep.set('kind', props.kind);
  const suffix = keep.toString() ? `?${keep}` : '';
  return (
    <aside class="ilist" aria-label="Items">
      <div class="ilist-h">
        <form method="get" action={`/items/${props.current.id}`}>
          {props.q && <input type="hidden" name="q" value={props.q} />}
          <select name="kind" class="title-select" aria-label="Which items" onchange="this.form.submit()">
            <option value="">All items</option>
            <option value="product" selected={props.kind === 'product'}>
              Products
            </option>
            <option value="material" selected={props.kind === 'material'}>
              Ingredients
            </option>
          </select>
        </form>
        <form method="get" action={`/items/${props.current.id}`}>
          {props.kind && <input type="hidden" name="kind" value={props.kind} />}
          <input name="q" value={props.q} placeholder="Search" aria-label="Search items" />
        </form>
      </div>
      <div class="ilist-b">
        {rows.map((r) => (
          <a href={`/items/${r.id}${suffix}`} class={r.id === props.current.id ? 'on' : ''}>
            <div class="n">{r.name}</div>
            <div class="s">
              <span>SKU: {r.sku ?? 'none'}</span>
              <span class="t">{r.kind === 'material' ? 'Ingredient' : 'Product'}</span>
            </div>
          </a>
        ))}
        {!rows.length && <p class="card-b muted">No items match.</p>}
      </div>
      <script dangerouslySetInnerHTML={{ __html: "document.querySelector('.ilist-b a.on')?.scrollIntoView({block:'center'})" }} />
    </aside>
  );
}

// ---------- Header and tabs ----------

export function ItemHeader(props: { item: Item; tab: Tab; kosher: string | null; editHref: string | null; listQuery: string }) {
  const it = props.item;
  const q = props.listQuery ? `&${props.listQuery}` : '';
  return (
    <>
      <div class="detail-h">
        <div style="flex:1;min-width:0">
          <h1>{it.name}</h1>
          <p class="sub">
            {kindLabel(it)}
            {it.sku ? ` · SKU ${it.sku}` : ''}
          </p>
        </div>
        {props.kosher && <KosherPill k={props.kosher} />}
        {props.editHref && (
          <a class="icon-btn" href={props.editHref} title="Edit" aria-label="Edit">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />
            </svg>
          </a>
        )}
        <a href={`/items${props.listQuery ? '?' + props.listQuery : ''}`} title="Close" aria-label="Back to all items" class="icon-btn plain">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </a>
      </div>
      <nav class="tabs" aria-label="Item sections">
        {tabsFor(it).map((t) => (
          <a href={`/items/${it.id}?tab=${t.key}${q}`} class={t.key === props.tab ? 'on' : ''} aria-current={t.key === props.tab ? 'page' : undefined}>
            {t.label}
          </a>
        ))}
      </nav>
    </>
  );
}

// ---------- Item info ----------

const n = (v: string | number | null | undefined) => (v == null || v === '' ? 0 : Number(v));

async function StockPanel(props: { apiKey: string | undefined; item: Item }) {
  const u = props.item.uom || 'pcs';
  if (!props.apiKey) return <p class="muted">Stock shows here once the app can reach Katana.</p>;
  let rows: KatanaStock[];
  try {
    rows = (await katanaGet<KatanaStock>(props.apiKey, `/inventory?variant_id=${props.item.katana_variant_id}`)).data;
  } catch (e) {
    return <p class="muted">Couldn't read stock from Katana: {(e as Error).message}</p>;
  }
  const sum = (k: keyof KatanaStock) => rows.reduce((a, r) => a + n(r[k] as string | null), 0);
  const inStock = sum('quantity_in_stock');
  const committed = sum('quantity_committed');
  const expected = sum('quantity_expected');
  const value = sum('value_in_stock');
  const avg = inStock > 0 ? value / inStock : n(rows[0]?.average_cost);
  return (
    <>
      <h3 class="h3">Stock (live from Katana)</h3>
      <dl class="kv" style="grid-template-columns:150px 1fr">
        <dt>In stock</dt>
        <dd class={inStock < 0 ? 'minus' : ''}>
          {fmtNum(inStock, 2)} {u}
        </dd>
        <dt>Committed</dt>
        <dd>
          {fmtNum(committed, 2)} {u}
        </dd>
        <dt>Available</dt>
        <dd class={inStock - committed < 0 ? 'minus' : ''}>
          {fmtNum(inStock - committed, 2)} {u}
        </dd>
      </dl>
      <div class="boxes">
        <div class="box">
          <div class="v">{fmtNum(expected, 2)}</div>
          <div class="k">Expected ({u})</div>
        </div>
        <div class="box">
          <div class="v">£{fmtNum(avg, 2)}</div>
          <div class="k">Average cost per {u}</div>
        </div>
        <div class="box" style="grid-column:span 2">
          <div class="v">£{fmtNum(value, 2)}</div>
          <div class="k">Stock value</div>
        </div>
      </div>
    </>
  );
}

export function InfoTab(props: { item: Item; kosher: string | null; apiKey: string | undefined; units: Child; editingUnits: boolean; production?: Child }) {
  const it = props.item;
  return (
    <>
      <div class="cols">
        <div>
          <h3 class="h3">Primary details</h3>
          <dl class="kv">
            <dt>Item name</dt>
            <dd>{it.name}</dd>
            <dt>Item type</dt>
            <dd>{kindLabel(it)}</dd>
            <dt>SKU</dt>
            <dd>{it.sku ?? <span class="muted">None</span>}</dd>
            <dt>Category</dt>
            <dd>{it.category ?? <span class="muted">None</span>}</dd>
            <dt>Stock unit</dt>
            <dd>{it.uom || 'pcs'}</dd>
            {it.kind !== 'material' && (
              <>
                <dt>Pareve / Meaty</dt>
                <dd>{props.kosher ? kosherLabel(props.kosher) : <span class="muted">Not set (see Production)</span>}</dd>
                <dt>Made here</dt>
                <dd>{it.is_producible ? 'Yes' : 'No'}</dd>
              </>
            )}
          </dl>
          {it.kind === 'material' && (
            <>
              <h3 class="h3" style="margin-top:28px">Purchase information</h3>
              <dl class="kv">
                <dt>Purchase unit</dt>
                <dd>{it.purchase_uom ?? <span class="muted">Same as stock unit</span>}</dd>
                {it.purchase_uom && it.purchase_uom_rate && (
                  <>
                    <dt>Conversion</dt>
                    <dd>
                      1 {it.purchase_uom} = {fmtNum(it.purchase_uom_rate, 4)} {it.uom || 'pcs'}
                    </dd>
                  </>
                )}
              </dl>
            </>
          )}
          <h3 class="h3" style="margin-top:28px">Katana</h3>
          <dl class="kv">
            <dt>Katana variant</dt>
            <dd>{it.katana_variant_id}</dd>
            <dt>Last copied</dt>
            <dd>{fmtWhen(it.synced_at)}</dd>
          </dl>
          {!props.editingUnits && <div style="margin-top:28px">{props.units}</div>}
        </div>
        <div style="display:flex;flex-direction:column;gap:16px">
          <div class="imgbox">Photos can be added here at a later step.</div>
          <div class="panel">
            <StockPanel apiKey={props.apiKey} item={it} />
          </div>
        </div>
      </div>
      {props.editingUnits && props.units}
      {props.production && <div style="margin-top:28px">{props.production}</div>}
    </>
  );
}

// ---------- Transactions (live from Katana) ----------

const MOVE_TYPES: { key: string; label: string; types: string[] }[] = [
  { key: '', label: 'All transactions', types: [] },
  { key: 'mo', label: 'Made (make orders)', types: ['Production'] },
  { key: 'used', label: 'Used in make orders', types: ['ProductionIngredient'] },
  { key: 'so', label: 'Sales orders', types: ['SalesOrderRow'] },
  { key: 'po', label: 'Purchase orders', types: ['PurchaseOrderRow'] },
  { key: 'adj', label: 'Stock adjustments', types: ['StockAdjustmentRow'] },
  { key: 'tr', label: 'Stock transfers', types: ['StockTransferRow'] },
];
const MOVE_LABEL: Record<string, string> = {
  Production: 'Made (make order)',
  ProductionIngredient: 'Used in make order',
  SalesOrderRow: 'Sales order',
  PurchaseOrderRow: 'Purchase order',
  PurchaseOrderRecipeRow: 'Outsourced PO',
  StockAdjustmentRow: 'Stock adjustment',
  StockTransferRow: 'Stock transfer',
  SystemGenerated: 'System',
};

export async function TransactionsTab(props: { item: Item; apiKey: string | undefined; type: string; page: number; listQuery: string }) {
  const it = props.item;
  const u = it.uom || 'pcs';
  const sel = MOVE_TYPES.find((t) => t.key === props.type) ?? MOVE_TYPES[0];
  const base = `/items/${it.id}?tab=transactions${props.listQuery ? '&' + props.listQuery : ''}`;
  const filter = (
    <form class="row" method="get" action={`/items/${it.id}`} style="align-items:center">
      <input type="hidden" name="tab" value="transactions" />
      <label style="flex-direction:row;align-items:center;gap:8px">
        Show
        <select name="type" onchange="this.form.submit()">
          {MOVE_TYPES.map((t) => (
            <option value={t.key} selected={t.key === sel.key}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <span class="muted" style="font-size:13px">
        Live from Katana, newest first.
      </span>
    </form>
  );
  if (!props.apiKey) return <p class="muted">Transactions show here once the app can reach Katana.</p>;
  let rows: KatanaMovement[];
  let more = false;
  try {
    const p = new URLSearchParams({ variant_ids: String(it.katana_variant_id), limit: '50', page: String(props.page) });
    if (sel.types[0]) p.set('resource_type', sel.types[0]);
    ({ data: rows, more } = await katanaGet<KatanaMovement>(props.apiKey, `/inventory_movements?${p}`));
  } catch (e) {
    return (
      <>
        {filter}
        <p class="msg">Couldn't read transactions from Katana: {(e as Error).message}</p>
      </>
    );
  }
  const typeQ = sel.key ? `&type=${sel.key}` : '';
  return (
    <>
      {filter}
      <section class="card" style="overflow:hidden">
        {rows.length ? (
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Order</th>
                <th style="text-align:right">Quantity</th>
                <th style="text-align:right">Stock after</th>
                <th style="text-align:right">Cost per {u}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr>
                  <td>{fmtWhen(m.movement_date)}</td>
                  <td>{MOVE_LABEL[m.resource_type] ?? m.resource_type}</td>
                  <td>{m.caused_by_order_no ?? <span class="muted">None</span>}</td>
                  <td style="text-align:right" class={m.quantity_change < 0 ? 'minus' : 'plus'}>
                    {m.quantity_change > 0 ? '+' : ''}
                    {fmtNum(m.quantity_change, 2)} {u}
                  </td>
                  <td style="text-align:right">{fmtNum(m.balance_after, 2)}</td>
                  <td style="text-align:right">£{fmtNum(m.value_per_unit, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="card-b muted">No {sel.key ? sel.label.toLowerCase() : 'transactions'} for this item in Katana.</p>
        )}
      </section>
      {(props.page > 1 || more) && (
        <div class="row" style="justify-content:flex-end">
          {props.page > 1 && (
            <a class="btn ghost small" href={`${base}${typeQ}&page=${props.page - 1}`}>
              Newer
            </a>
          )}
          {more && (
            <a class="btn ghost small" href={`${base}${typeQ}&page=${props.page + 1}`}>
              Older
            </a>
          )}
        </div>
      )}
    </>
  );
}

// ---------- History (our audit log) ----------

const HIST_ENTITY: Record<string, string> = {
  item_production: 'Production info',
  item_units: 'Units',
  item_nutrition: 'Nutrition',
};
const HIST_ACTION: Record<string, string> = { create: 'added', update: 'updated', delete: 'removed', lock: 'locked', unlock: 'unlocked' };

export async function HistoryTab(props: { db: D1Database; item: Item }) {
  const rows = (
    await props.db
      .prepare(
        `SELECT a.at, a.entity, a.action, u.name AS who FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.entity IN ('item_production', 'item_units', 'item_nutrition') AND a.entity_id = ?
         ORDER BY a.at DESC LIMIT 200`,
      )
      .bind(String(props.item.id))
      .all<{ at: string; entity: string; action: string; who: string | null }>()
  ).results;
  return (
    <section class="card" style="overflow:hidden">
      <table>
        <thead>
          <tr>
            <th style="width:200px">Date</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td>{fmtWhen(r.at)}</td>
              <td>
                {HIST_ENTITY[r.entity] ?? r.entity} {HIST_ACTION[r.action] ?? r.action}
                <span class="muted"> by {r.who ?? 'the system'}</span>
              </td>
            </tr>
          ))}
          <tr>
            <td>{fmtWhen(props.item.synced_at)}</td>
            <td>
              Last copied from Katana <span class="muted">(name, SKU, category and units come from Katana)</span>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
