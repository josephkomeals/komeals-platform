// Item page, new layout (Joseph, 31 Dec 2026): a row of stock numbers under the header, an Overview tab that answers
// "is this item ready?" at a glance, a Recipe tab (Katana's recipe plus our method), and the side panel on the Items list.
// Everything here reads; editing stays on the cards of the Item info and Nutrition tabs.

import { fmtNum, fmtWhen } from './common';
import { cachedKatana, katanaGet, type KatanaStock } from './katana';
import type { Item } from './items';
import { loadNutrition } from './nutrition';

const n = (v: string | number | null | undefined) => (v == null || v === '' ? 0 : Number(v));
const uom = (it: Item) => it.uom || 'pcs';

// ---------- Live numbers from Katana (kept 5 minutes, so opening items doesn't hit Katana's limit) ----------

export type Stock = { inStock: number; committed: number; expected: number; available: number; avg: number; value: number };

export async function loadStock(db: D1Database, apiKey: string | undefined, it: Item): Promise<Stock | null> {
  if (!apiKey) return null;
  try {
    return await cachedKatana(db, `item_stock:${it.katana_variant_id}`, 300, async () => {
      const rows = (await katanaGet<KatanaStock>(apiKey, `/inventory?variant_id=${it.katana_variant_id}`)).data;
      const sum = (k: keyof KatanaStock) => rows.reduce((a, r) => a + n(r[k] as string | null), 0);
      const inStock = sum('quantity_in_stock');
      const committed = sum('quantity_committed');
      const value = sum('value_in_stock');
      return { inStock, committed, expected: sum('quantity_expected'), available: inStock - committed, avg: inStock > 0 ? value / inStock : n(rows[0]?.average_cost), value };
    });
  } catch {
    return null;
  }
}

/** Whether Katana batch-tracks this item (kept an hour). */
export async function loadBatchTracked(db: D1Database, apiKey: string | undefined, it: Item): Promise<boolean | null> {
  if (!apiKey) return null;
  try {
    return await cachedKatana(db, `item_tracked:${it.katana_variant_id}`, 3600, async () => {
      const r = await katanaGet<{ product_or_material?: { batch_tracked?: boolean } }>(apiKey, `/variants?ids[]=${it.katana_variant_id}&extend=product_or_material`);
      return !!r.data[0]?.product_or_material?.batch_tracked;
    });
  } catch {
    return null;
  }
}

type BomRow = { ingredient_variant_id: number; product_variant_id: number; quantity: number | null; notes: string | null; rank: number };
export type RecipeLine = { variantId: number; qty: number | null; notes: string | null; item: { id: number; name: string; uom: string | null } | null };

/** Katana's recipe for a product (what goes into one unit), or for an ingredient: the products that use it. Kept 10 minutes. */
export async function loadRecipe(db: D1Database, apiKey: string | undefined, it: Item): Promise<{ lines: RecipeLine[]; err: string | null }> {
  if (!apiKey) return { lines: [], err: 'The recipe shows here once the app can reach Katana.' };
  const usedIn = it.kind === 'material';
  let rows: BomRow[];
  try {
    rows = await cachedKatana(db, `item_bom:${usedIn ? 'in' : 'of'}:${it.katana_variant_id}`, 600, async () =>
      (await katanaGet<BomRow>(apiKey, `/bom_rows?${usedIn ? 'ingredient_variant_id' : 'product_variant_id'}=${it.katana_variant_id}&limit=250`)).data.map((r) => ({
        ingredient_variant_id: r.ingredient_variant_id,
        product_variant_id: r.product_variant_id,
        quantity: r.quantity == null ? null : Number(r.quantity),
        notes: r.notes,
        rank: Number(r.rank) || 0,
      })),
    );
  } catch (e) {
    return { lines: [], err: `Couldn’t read the recipe from Katana: ${(e as Error).message}` };
  }
  rows.sort((a, b) => a.rank - b.rank);
  const vids = [...new Set(rows.map((r) => (usedIn ? r.product_variant_id : r.ingredient_variant_id)))];
  const items = new Map<number, { id: number; name: string; uom: string | null; katana_variant_id: number }>();
  for (let i = 0; i < vids.length; i += 80) {
    const part = vids.slice(i, i + 80);
    const r = await db
      .prepare(`SELECT id, name, uom, katana_variant_id FROM items WHERE katana_variant_id IN (${part.map(() => '?').join(',')})`)
      .bind(...part)
      .all<{ id: number; name: string; uom: string | null; katana_variant_id: number }>();
    for (const x of r.results) items.set(x.katana_variant_id, x);
  }
  return {
    lines: rows.map((r) => {
      const v = usedIn ? r.product_variant_id : r.ingredient_variant_id;
      return { variantId: v, qty: r.quantity, notes: r.notes, item: items.get(v) ?? null };
    }),
    err: null,
  };
}

async function loadMethod(db: D1Database, itemId: number) {
  try {
    return (await db.prepare('SELECT method FROM item_method WHERE item_id = ?').bind(itemId).first<{ method: string }>())?.method ?? null;
  } catch {
    return null;
  }
}

// ---------- The row of five numbers under the header ----------

export function StatsRow(props: { item: Item; stock: Stock | null; base: string }) {
  const it = props.item;
  const u = uom(it);
  const s = props.stock;
  const tx = (type: string) => `/items/${it.id}?tab=transactions${type ? `&type=${type}` : ''}${props.base}`;
  const made = it.kind === 'material' ? 'po' : 'mo';
  const cells: [string, string, string, string?][] = s
    ? [
        ['In stock', `${fmtNum(s.inStock, 2)} ${u}`, tx(''), s.inStock < 0 ? 'minus' : ''],
        ['Committed', `${fmtNum(s.committed, 2)} ${u}`, tx('so')],
        ['Expected', `${fmtNum(s.expected, 2)} ${u}`, tx(made)],
        ['Available', `${fmtNum(s.available, 2)} ${u}`, tx(''), s.available < 0 ? 'minus' : ''],
        ['Average cost', `£${fmtNum(s.avg, 2)} / ${u}`, tx(made)],
      ]
    : [];
  return (
    <div class="istats" role="list">
      {s ? (
        cells.map(([k, v, href, cls]) => (
          <a role="listitem" href={href} class="istat">
            <span class="k">{k}</span>
            <span class={`v ${cls ?? ''}`}>{v}</span>
          </a>
        ))
      ) : (
        <span class="muted" style="font-size:13px;padding:10px 14px;grid-column:1/-1">Stock numbers show here when Katana can be reached.</span>
      )}
    </div>
  );
}

// ---------- Overview tab ----------

type Facts = {
  prod: { batch_qty?: number | null; kosher: string | null } | null;
  nTasks: number;
  nSteps: number;
  handsOn: number | null; // minutes per batch
  batch: number | null;
};

async function loadQc(db: D1Database, itemId: number) {
  try {
    const on = !!(await db.prepare('SELECT enabled FROM item_qc WHERE item_id = ?').bind(itemId).first<{ enabled: number }>())?.enabled;
    const nq = (await db.prepare('SELECT COUNT(*) AS n FROM item_qc_questions WHERE item_id = ? AND active = 1').bind(itemId).first<{ n: number }>())?.n ?? 0;
    const last = await db
      .prepare(`SELECT result, order_no, COALESCE(checked_at, created_at) AS at FROM qc_checks WHERE item_id = ? AND result != 'draft' ORDER BY COALESCE(checked_at, created_at) DESC LIMIT 1`)
      .bind(itemId)
      .first<{ result: string; order_no: string | null; at: string }>();
    return { ready: true, on, nq, last };
  } catch {
    return { ready: false, on: false, nq: 0, last: null };
  }
}

export const HIST_ENTITIES = ['item_production', 'item_units', 'item_nutrition', 'item_qc', 'item'];
const HIST_ENTITY: Record<string, string> = { item_production: 'Production info', item_units: 'Units', item_nutrition: 'Nutrition', item_qc: 'Quality check', item: 'Use-by' };
const HIST_ACTION: Record<string, string> = { create: 'added', update: 'updated', delete: 'removed', lock: 'locked', unlock: 'unlocked', shelf_life: 'updated' };

export async function loadHistory(db: D1Database, itemId: number, limit: number) {
  return (
    await db
      .prepare(
        `SELECT a.at, a.entity, a.action, u.name AS who FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.entity IN (${HIST_ENTITIES.map(() => '?').join(',')}) AND a.entity_id = ?
         ORDER BY a.at DESC LIMIT ?`,
      )
      .bind(...HIST_ENTITIES, String(itemId), limit)
      .all<{ at: string; entity: string; action: string; who: string | null }>()
  ).results.map((r) => ({ ...r, what: `${HIST_ENTITY[r.entity] ?? r.entity} ${HIST_ACTION[r.action] ?? r.action}` }));
}

function Card(props: { title: string; href: string; tone: 'green' | 'orange' | 'red' | ''; badge: string; children: unknown }) {
  return (
    <a class={`acard ${props.tone}`} href={props.href}>
      <div class="acard-h">
        <b>{props.title}</b>
        <span class={`pill ${props.tone}`}>{props.badge}</span>
      </div>
      <div class="acard-b">{props.children}</div>
    </a>
  );
}

export async function OverviewTab(props: { db: D1Database; item: Item; stock: Stock | null; tracked: boolean | null; facts: Facts; apiKey: string | undefined; base: string; compact?: boolean }) {
  const { db, item: it, stock, facts } = props;
  const u = uom(it);
  const id = it.id;
  const product = it.kind !== 'material';
  const [nutr, qc, recipe, history] = await Promise.all([
    loadNutrition(db, id).catch(() => null),
    loadQc(db, id),
    loadRecipe(db, props.apiKey, it),
    props.compact ? Promise.resolve([]) : loadHistory(db, id, 5),
  ]);
  const link = (tab: string, hash = '') => `/items/${id}?tab=${tab}${props.base}${hash}`;
  const allergens = nutr?.allergens ? nutr.allergens.split(',').map((x) => x.trim()).filter(Boolean) : [];

  // What still needs doing, most serious first.
  const red: string[] = [];
  const orange: string[] = [];
  if (stock && stock.available < 0) red.push(`${fmtNum(-stock.available, 2)} ${u} short: more is committed than is in stock`);
  if (product && !facts.prod) orange.push('no production info');
  if (product && facts.prod && !facts.prod.kosher) orange.push('Pareve or Meaty not set');
  if (!nutr) orange.push('no nutrition or allergens');
  if (props.tracked && it.shelf_life_days == null) orange.push('no use-by days');
  if (qc.on && qc.nq === 0) orange.push('quality check is on but has no questions');
  if (qc.last?.result === 'rejected') red.push('the last quality check was rejected');
  const tone = red.length ? 'red' : orange.length ? 'orange' : 'green';
  const sentence = (xs: string[]) => xs.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.';

  return (
    <>
      <div class={`statusline ${tone}`}>
        <span class="dot" aria-hidden="true" />
        {tone === 'green' ? <span>Ready: everything this item needs is set up.</span> : <span>{sentence([...red, ...orange])}</span>}
      </div>
      <div class="acards">
        <Card title="Stock" href={link('transactions')} tone={!stock ? '' : stock.available < 0 ? 'red' : stock.available === 0 ? 'orange' : 'green'} badge={!stock ? 'Not read' : stock.available < 0 ? 'Short' : stock.available === 0 ? 'None free' : 'Available'}>
          {stock ? (
            <>
              <div class="big">
                {fmtNum(stock.available, 2)} {u}
              </div>
              <div class="muted">
                available · {fmtNum(stock.inStock, 2)} in stock, {fmtNum(stock.committed, 2)} committed
              </div>
            </>
          ) : (
            <div class="muted">Katana couldn’t be reached.</div>
          )}
        </Card>
        {product && (
          <Card title="Production" href={link('info', '#production')} tone={facts.prod ? 'green' : 'orange'} badge={facts.prod ? 'Set' : 'Not added'}>
            {facts.prod ? (
              <>
                <div class="big">{facts.nTasks + facts.nSteps} steps</div>
                <div class="muted">
                  {facts.batch ? `Batch ${fmtNum(facts.batch)} ${u}` : 'No batch size'}
                  {facts.handsOn != null ? ` · ${fmtNum(facts.handsOn)} min hands-on per batch` : ''}
                </div>
              </>
            ) : (
              <div class="muted">Say who does each task, which machine and how long.</div>
            )}
          </Card>
        )}
        <Card
          title={product ? 'Recipe' : 'Used in'}
          href={link('recipe')}
          tone={recipe.err ? '' : recipe.lines.length ? 'green' : product ? 'orange' : ''}
          badge={recipe.err ? 'Not read' : `${recipe.lines.length}`}
        >
          {recipe.err ? (
            <div class="muted">{recipe.err}</div>
          ) : recipe.lines.length ? (
            <div class="muted">
              {recipe.lines
                .slice(0, 4)
                .map((l) => l.item?.name ?? `Katana item ${l.variantId}`)
                .join(', ')}
              {recipe.lines.length > 4 ? ` and ${recipe.lines.length - 4} more` : ''}
            </div>
          ) : (
            <div class="muted">{product ? 'No recipe in Katana.' : 'Not used in any recipe.'}</div>
          )}
        </Card>
        <Card
          title="Use-by"
          href={link('info', '#units')}
          tone={props.tracked == null ? '' : !props.tracked ? '' : it.shelf_life_days != null ? 'green' : 'orange'}
          badge={props.tracked == null ? 'Not read' : !props.tracked ? 'Not tracked' : it.shelf_life_days != null ? 'Set' : 'Missing'}
        >
          {props.tracked && it.shelf_life_days != null ? (
            <div class="big">{it.shelf_life_days} days</div>
          ) : (
            <div class="muted">{props.tracked ? 'Batch tracked in Katana, but no use-by days yet.' : props.tracked === false ? 'Not batch tracked in Katana.' : 'Katana couldn’t be reached.'}</div>
          )}
        </Card>
        <Card
          title="Quality check"
          href={link('info', '#qc')}
          tone={!qc.ready || !qc.on ? '' : qc.last?.result === 'rejected' ? 'red' : qc.nq ? 'green' : 'orange'}
          badge={!qc.ready ? 'Not set up' : qc.on ? 'On' : 'Off'}
        >
          {qc.on ? (
            <>
              <div class="big">{qc.nq} questions</div>
              <div class="muted">{qc.last ? `Last check ${fmtWhen(qc.last.at)}: ${qc.last.result}${qc.last.order_no ? ` (${qc.last.order_no})` : ''}` : 'No checks yet.'}</div>
            </>
          ) : (
            <div class="muted">Not checked after it’s made.</div>
          )}
        </Card>
        <Card title="Allergens" href={link('nutrition')} tone={!nutr ? 'orange' : allergens.length ? 'red' : 'green'} badge={!nutr ? 'Not added' : allergens.length ? `${allergens.length}` : 'None'}>
          {nutr ? (
            allergens.length ? (
              <div>{allergens.join(', ')}</div>
            ) : (
              <div class="muted">None of the 14 allergens.</div>
            )
          ) : (
            <div class="muted">Add nutrition and allergens.</div>
          )}
        </Card>
      </div>
      {!props.compact && (
        <section class="card" style="overflow:hidden">
          <div class="card-h">
            <h2 style="flex:1">Recent history</h2>
            <a href={link('history')} style="font-size:13px">
              All history
            </a>
          </div>
          {history.length ? (
            <table>
              <tbody>
                {history.map((r) => (
                  <tr>
                    <td style="width:200px">{fmtWhen(r.at)}</td>
                    <td>
                      {r.what}
                      <span class="muted"> by {r.who ?? 'the system'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p class="card-b muted">No changes yet.</p>
          )}
        </section>
      )}
    </>
  );
}

// ---------- Recipe tab ----------

export async function RecipeTab(props: { db: D1Database; item: Item; apiKey: string | undefined }) {
  const it = props.item;
  const product = it.kind !== 'material';
  const [{ lines, err }, method] = await Promise.all([loadRecipe(props.db, props.apiKey, it), product ? loadMethod(props.db, it.id) : Promise.resolve(null)]);
  return (
    <>
      <section class="card" style="overflow:hidden">
        <div class="card-h">
          <h2 style="flex:1">{product ? `Recipe for 1 ${uom(it)}` : 'Used in these recipes'}</h2>
          <span class="muted" style="font-size:13px">
            From Katana
          </span>
        </div>
        {err ? (
          <p class="card-b muted">{err}</p>
        ) : lines.length ? (
          <table>
            <thead>
              <tr>
                <th>{product ? 'Ingredient' : 'Product'}</th>
                <th style="text-align:right">{product ? 'Amount' : 'Amount per unit made'}</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr>
                  <td>{l.item ? <a href={`/items/${l.item.id}?tab=${product ? 'overview' : 'recipe'}`}>{l.item.name}</a> : <span class="muted">Katana item {l.variantId}</span>}</td>
                  <td style="text-align:right">
                    {l.qty == null ? <span class="muted">Not set</span> : `${fmtNum(l.qty, 4)} ${product ? l.item?.uom || '' : uom(it)}`}
                  </td>
                  <td>{l.notes ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="card-b muted">{product ? 'This item has no recipe in Katana.' : 'No recipe in Katana uses this item.'}</p>
        )}
      </section>
      {product && (
        <section class="card" style="overflow:hidden">
          <div class="card-h">
            <h2 style="flex:1">Method</h2>
            <span class="muted" style="font-size:13px">
              Shown to the kitchen on the job screen
            </span>
          </div>
          {method ? (
            <ol class="card-b" style="margin:0;padding-left:36px;display:flex;flex-direction:column;gap:6px">
              {method
                .split('\n')
                .map((x) => x.trim())
                .filter(Boolean)
                .map((x) => (
                  <li>{x}</li>
                ))}
            </ol>
          ) : (
            <p class="card-b muted">No method yet. It’s written from the Kitchen app’s job screen.</p>
          )}
        </section>
      )}
    </>
  );
}

// ---------- Styles for the new layout (kept here so the shared layout file isn't touched) ----------

export const ITEM_CSS = `
.ihead{padding:18px 24px 0;display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap}
.ihead h1{font-size:21px;font-weight:400;margin:0}
.itags{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.itags .pill{text-transform:none;letter-spacing:0;font-size:12px}
.iacts{display:flex;gap:8px;align-items:center;margin-left:auto}
.more{position:relative}.more summary{list-style:none;cursor:pointer}.more summary::-webkit-details-marker{display:none}
.more-m{position:absolute;right:0;top:36px;background:#fff;border:1px solid var(--line);border-radius:6px;box-shadow:0 8px 24px #0000001f;min-width:220px;z-index:20;padding:4px 0}
.more-m a,.more-m button{display:block;width:100%;text-align:left;padding:8px 14px;background:none;border:0;font:inherit;font-size:13.5px;color:var(--ink);cursor:pointer;text-decoration:none}
.more-m a:hover,.more-m button:hover{background:var(--blue-soft)}
.istats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0;margin:16px 24px 0;border:1px solid var(--line);border-radius:6px;overflow:hidden}
.istat{display:flex;flex-direction:column;gap:3px;padding:10px 14px;text-decoration:none;color:var(--ink);border-right:1px solid var(--line)}
.istat:last-child{border-right:0}.istat:hover{background:var(--blue-soft);text-decoration:none}
.istat .k{font-size:12px;color:var(--muted)}.istat .v{font-size:17px}
.statusline{display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:6px;font-size:14px}
.statusline .dot{width:10px;height:10px;border-radius:50%;flex:none;background:currentColor}
.statusline.green{background:var(--green-soft);color:var(--green)}.statusline.orange{background:var(--orange-soft);color:var(--orange)}.statusline.red{background:var(--red-soft);color:var(--red)}
.acards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.acard{display:flex;flex-direction:column;gap:8px;padding:14px 16px;border:1px solid var(--line);border-radius:6px;background:#fff;color:var(--ink);text-decoration:none;min-height:104px}
.acard:hover{border-color:var(--blue);text-decoration:none}
.acard-h{display:flex;align-items:center;gap:8px}.acard-h b{flex:1;font-weight:500}
.acard .big{font-size:18px}.acard .muted{font-size:13px}
.icols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;align-items:start}
.icols>div{display:flex;flex-direction:column;gap:20px;min-width:0}
.katana-card{background:#fafafc}.katana-card .kv dd{color:#555b70}
.ipanel-bg{position:fixed;inset:0;background:#21263c33;z-index:40}
.ipanel{position:fixed;top:0;right:0;bottom:0;width:min(560px,100%);background:#fff;z-index:41;box-shadow:-8px 0 24px #0000002a;overflow-y:auto;display:flex;flex-direction:column}
.ipanel .tab-b{padding:16px 24px 28px}
.ipanel .acards{grid-template-columns:repeat(2,minmax(0,1fr))}
tr[data-panel]{cursor:pointer}tr[data-panel]:hover td{background:#f8f9fd}tr[data-panel].on td{background:#eef4fe}
@media (max-width:1100px){.istats{grid-template-columns:repeat(2,minmax(0,1fr))}.istat{border-bottom:1px solid var(--line)}.acards,.icols{grid-template-columns:1fr}}
`;
