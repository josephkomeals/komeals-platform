// Zoho Inventory style item page: header with tags and actions, a row of stock numbers, then tabs:
// Overview, Item info, Recipe (Used in, for ingredients), Nutrition and allergens, Transactions, History.

import type { Child } from 'hono/jsx';
import { KosherPill, fmtNum, fmtWhen, kosherLabel } from './common';
import { loadHistory } from './item-overview';
import { katanaGet, type KatanaMovement } from './katana';
import type { Item } from './items';

export type Tab = 'overview' | 'info' | 'recipe' | 'production' | 'nutrition' | 'transactions' | 'history';

export const tabsFor = (it: Item): { key: Tab; label: string }[] => [
  { key: 'overview', label: 'Overview' },
  { key: 'info', label: 'Item info' },
  { key: 'recipe', label: it.kind === 'material' ? 'Used in' : 'Recipe' },
  { key: 'nutrition', label: 'Nutrition and allergens' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'history', label: 'History' },
];

export const kindLabel = (it: Item) => (it.kind === 'material' ? 'Ingredient / material' : 'Product');

// ---------- Header and tabs ----------

export function ItemHeader(props: {
  item: Item;
  tab: Tab;
  kosher: string | null;
  tracked: boolean | null;
  unlocked: boolean;
  editHref: string | null;
  doneHref: string | null;
  canEdit: boolean;
  listQuery: string;
  stats: Child;
  panel?: boolean;
}) {
  const it = props.item;
  const q = props.listQuery ? `&${props.listQuery}` : '';
  return (
    <>
      <div class="ihead">
        <div style="flex:1;min-width:240px">
          <h1>{it.name}</h1>
          <div class="itags">
            <span class="pill">SKU {it.sku ?? 'none'}</span>
            <span class="pill">{kindLabel(it)}</span>
            {props.kosher && <KosherPill k={props.kosher} />}
            {props.tracked && <span class="pill blue">Batch tracked</span>}
            {!props.panel && props.canEdit && (props.unlocked ? <span class="pill orange">Unlocked for editing</span> : <span class="pill">Locked</span>)}
            <span class="pill" title={`Name, SKU, category and units come from Katana. Last copied ${fmtWhen(it.synced_at)}.`}>
              From Katana
            </span>
          </div>
        </div>
        <div class="iacts">
          {props.panel ? (
            <>
              <a class="btn small" href={`/items/${it.id}${props.listQuery ? '?' + props.listQuery : ''}`}>
                Open item
              </a>
              <button class="icon-btn plain" type="button" data-close-panel title="Close" aria-label="Close">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </>
          ) : (
            <>
              {props.doneHref ? (
                <a class="btn small" href={props.doneHref}>
                  Done
                </a>
              ) : (
                props.editHref && (
                  <a class="btn small ghost" href={props.editHref} title="Unlock the KoMeals cards to edit them">
                    Edit
                  </a>
                )
              )}
              {it.kind !== 'material' && (
                <a class="btn small ghost" href="/production/calendar" title="Make orders come from Katana for now: the production calendar plans them">
                  Plan MO
                </a>
              )}
              <details class="more">
                <summary class="btn small ghost" aria-label="More actions">
                  •••
                </summary>
                <div class="more-m">
                  {props.canEdit && (
                    <form method="post" action="/items/sync" style="margin:0">
                      <button type="submit">Copy items again from Katana</button>
                    </form>
                  )}
                  <a href={`/items/${it.id}?tab=history${q}`}>History</a>
                  <a href={`/items${props.listQuery ? '?' + props.listQuery : ''}`}>Back to all items</a>
                </div>
              </details>
              <a href={`/items${props.listQuery ? '?' + props.listQuery : ''}`} title="Close" aria-label="Back to all items" class="icon-btn plain">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </a>
            </>
          )}
        </div>
      </div>
      {props.stats}
      {!props.panel && (
        <nav class="tabs" aria-label="Item sections">
          {tabsFor(it).map((t) => (
            <a href={`/items/${it.id}?tab=${t.key}${q}`} class={t.key === props.tab ? 'on' : ''} aria-current={t.key === props.tab ? 'page' : undefined}>
              {t.label}
            </a>
          ))}
        </nav>
      )}
    </>
  );
}

// ---------- Item info ----------

/** Item info: Katana's details (read only, greyed), Units and Batch and use-by on the left; Production and Quality check on the right. */
export function InfoTab(props: { item: Item; kosher: string | null; units: Child; production?: Child; qc?: Child }) {
  const it = props.item;
  return (
    <div class="icols">
      <div>
        <section class="card katana-card" style="overflow:hidden">
          <div class="card-h">
            <h2 style="flex:1">Details</h2>
            <span class="muted" style="font-size:13px">
              From Katana · copied {fmtWhen(it.synced_at)}
            </span>
          </div>
          <dl class="kv card-b" style="margin-top:0">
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
            {it.kind === 'material' ? (
              <>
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
              </>
            ) : (
              <>
                <dt>Pareve / Meaty</dt>
                <dd>{props.kosher ? kosherLabel(props.kosher) : <span class="muted">Not set (see Production)</span>}</dd>
                <dt>Made here</dt>
                <dd>{it.is_producible ? 'Yes' : 'No'}</dd>
              </>
            )}
            <dt>Katana variant</dt>
            <dd>{it.katana_variant_id}</dd>
          </dl>
        </section>
        {props.units}
      </div>
      <div>
        {props.production}
        {props.qc}
        {!props.production && !props.qc && <p class="muted">Production and quality check are set on products.</p>}
      </div>
    </div>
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

export async function HistoryTab(props: { db: D1Database; item: Item }) {
  const rows = await loadHistory(props.db, props.item.id, 200);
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
                {r.what}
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
