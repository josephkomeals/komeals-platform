// Items: every ingredient, sub-recipe and product, with saved views, filters and a peek panel.

import { Hono } from 'hono';
import { audit } from '../../shared/auth';
import { Shell, Svg } from '../../shared/layout';
import type { AppEnv } from '../../shared/types';
import {
  available, byStatusThenName, loadItems, money, qty, status, TYPE_LABEL, when,
  type Item, type ItemType,
} from './data';
import { Pill, Style, Tabs } from './ui';

const VIEWS: { key: string; label: string; test: (i: Item) => boolean; dot?: 'orange' | 'red' }[] = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'ingredients', label: 'Ingredients', test: (i) => i.type === 'ingredient' },
  { key: 'sub-recipes', label: 'Sub-recipes', test: (i) => i.type === 'sub_recipe' },
  { key: 'products', label: 'Products', test: (i) => i.type === 'product' },
  { key: 'low', label: 'Low stock', test: (i) => status(i) !== 'ok', dot: 'orange' },
  { key: 'allergens', label: 'Missing allergens', test: (i) => i.allergens === null, dot: 'red' },
];

// "£4.60 / meal", not "/ meals".
const per = (unit: string) => unit.replace(/s$/, '');
const allergenText = (a: string | null) => (a === null ? 'Not recorded' : a === '' ? 'None' : a);

export const itemRoutes = new Hono<AppEnv>();

itemRoutes.get('/', async (c) => {
  const db = c.env.DB;
  const user = c.get('user')!;
  const items = (await loadItems(db)).sort(byStatusThenName);
  const viewKey = c.req.query('view') ?? 'all';
  const view = VIEWS.find((v) => v.key === viewKey) ?? VIEWS[0];
  const cat = c.req.query('cat') ?? '';
  const q = (c.req.query('q') ?? '').trim().toLowerCase();
  const peekId = Number(c.req.query('peek') ?? 0);
  const msg = c.req.query('msg');

  const cats = [...new Set(items.map((i) => i.category).filter(Boolean))].sort();
  const shown = items.filter(
    (i) => view.test(i) && (!cat || i.category === cat) && (!q || i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q)),
  );
  const params = (extra: Record<string, string | number>) => {
    const p = new URLSearchParams();
    if (view.key !== 'all') p.set('view', view.key);
    if (cat) p.set('cat', cat);
    if (q) p.set('q', q);
    for (const [k, v] of Object.entries(extra)) p.set(k, String(v));
    const s = p.toString();
    return s ? `?${s}` : '';
  };

  const peek = items.find((i) => i.id === peekId);
  let history: { at: string; action: string; who: string | null }[] = [];
  let isFav = false;
  const peekHref = peek ? `/inventory/items?peek=${peek.id}` : '';
  if (peek) {
    history = (
      await db
        .prepare(
          `SELECT a.at, a.action, u.name AS who FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
           WHERE a.entity = 'item' AND a.entity_id = ? ORDER BY a.id DESC LIMIT 3`,
        )
        .bind(String(peek.id))
        .all<{ at: string; action: string; who: string | null }>()
    ).results;
    isFav = !!(await db.prepare('SELECT 1 FROM favourites WHERE user_id = ? AND href = ?').bind(user.id, peekHref).first());
  }
  const here = `/inventory/items${params(peek ? { peek: peek.id } : {})}`;

  return c.html(
    <Shell title="Items" path="/inventory/items" user={user} env={c.env.APP_ENV} nav={c.get('nav')}>
      <Style />
      <div class="head">
        <div>
          <div class="crumb">Inventory</div>
          <h1>Items</h1>
        </div>
        <div class="grow" />
        <a class="btn" href="/inventory/items/new">
          + New item
        </a>
      </div>
      {msg && <p class="msg ok">{msg}</p>}
      <Tabs
        items={VIEWS.map((v) => ({
          href: `/inventory/items${v.key === 'all' ? '' : `?view=${v.key}`}`,
          label: v.label,
          n: items.filter(v.test).length,
          on: v === view,
          dot: v.dot,
        }))}
      />
      <div class="split">
        <div class="list">
          <form class="filters" method="get" action="/inventory/items">
            {view.key !== 'all' && <input type="hidden" name="view" value={view.key} />}
            <input type="search" name="q" value={q} placeholder="Name or SKU" aria-label="Search name or SKU" />
            <select name="cat" aria-label="Category">
              <option value="">Any category</option>
              {cats.map((x) => (
                <option value={x} selected={x === cat}>
                  {x}
                </option>
              ))}
            </select>
            <button class="btn ghost small" type="submit">
              Filter
            </button>
            {(q || cat) && <a href={`/inventory/items${view.key === 'all' ? '' : `?view=${view.key}`}`}>Clear</a>}
            <span class="hint">Click an item to peek · Ctrl K to jump</span>
          </form>
          <section class="card scroll">
            {shown.length === 0 ? (
              <p class="empty">
                {items.length === 0 ? 'No items yet. They will appear here once the Katana sync runs, or add one with New item.' : 'No items match.'}
              </p>
            ) : (
              <table class="t" style="min-width:720px">
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    <th scope="col">Category</th>
                    <th scope="col" class="num">In stock</th>
                    <th scope="col" class="num">Available</th>
                    <th scope="col" class="num">Cost</th>
                    <th scope="col">Allergens</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((i) => {
                    const a = available(i);
                    return (
                      <tr class={i.id === peekId ? 'sel' : ''}>
                        <td>
                          <div class="name">
                            <a href={`/inventory/items${params({ peek: i.id })}`}>{i.name}</a>
                            <small>
                              {i.sku} · {TYPE_LABEL[i.type]}
                            </small>
                          </div>
                        </td>
                        <td class="nw">{i.category}</td>
                        <td class="num">{qty(i.in_stock, i.base_unit)}</td>
                        <td class={`num${a < 0 ? ' neg' : ''}`}>{qty(a, i.base_unit)}</td>
                        <td class="num">{i.cost_pence === null ? '—' : `${money(i.cost_pence)} / ${per(i.base_unit)}`}</td>
                        <td class={i.allergens === null ? 'nw neg' : i.allergens === '' ? 'nw muted' : 'nw'}>{allergenText(i.allergens)}</td>
                        <td>
                          <Pill s={status(i)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
          <div class="muted" style="font-size:13px">
            Showing {shown.length} of {items.length} · sorted by status, then name
          </div>
        </div>
        {peek && (
          <aside class="peek" aria-label={`${peek.name} preview`}>
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
              <div style="display:flex;flex-direction:column;gap:4px">
                <span class="crumb">
                  {peek.sku} · {TYPE_LABEL[peek.type]}
                </span>
                <h2>{peek.name}</h2>
              </div>
              <div style="display:flex;gap:6px;align-items:center">
                <form method="post" action="/favourites">
                  <input type="hidden" name="href" value={peekHref} />
                  <input type="hidden" name="label" value={peek.name} />
                  <input type="hidden" name="back" value={here} />
                  <button class={`star${isFav ? ' on' : ''}`} type="submit" aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={isFav ? 'true' : 'false'}>
                    <Svg name="star" size={20} />
                  </button>
                </form>
                <a class="icon-btn" href={`/inventory/items${params({})}`} aria-label="Close preview">
                  ×
                </a>
              </div>
            </div>
            <div class="tags">
              {peek.locked_at && (
                <span class="pill">
                  <Svg name="lock" size={12} /> Locked · click Edit to unlock
                </span>
              )}
              {peek.katana_id && <span class="pill">From Katana</span>}
              {peek.batch_tracked ? <span class="pill" style="background:#e8f0fd;color:#1f55b3">Batch tracked</span> : null}
              <Pill s={status(peek)} />
            </div>
            <div class="counts">
              <div class="count"><span class="k">In stock</span><span class="v">{qty(peek.in_stock, peek.base_unit)}</span></div>
              <div class="count"><span class="k">Committed</span><span class="v">{qty(peek.committed, peek.base_unit)}</span><span class="s">make and sales orders</span></div>
              <div class="count"><span class="k">Expected</span><span class="v">{qty(peek.expected, peek.base_unit)}</span><span class="s">on order</span></div>
              <div class="count">
                <span class="k">Available</span>
                <span class={`v ${available(peek) < 0 ? 'neg' : 'pos'}`}>{qty(available(peek), peek.base_unit)}</span>
                <span class="s">{peek.reorder_at === null ? 'No reorder point' : `Reorder at ${qty(peek.reorder_at, peek.base_unit)}`}</span>
              </div>
            </div>
            <div>
              <div class="kv"><span>Category</span><span>{peek.category || '—'}</span></div>
              <div class="kv"><span>Base unit</span><span>{peek.base_unit}</span></div>
              <div class="kv"><span>Cost</span><span>{peek.cost_pence === null ? '—' : `${money(peek.cost_pence)} / ${per(peek.base_unit)}`}</span></div>
              <div class="kv"><span>Allergens</span><span class={peek.allergens === null ? 'neg' : ''}>{allergenText(peek.allergens)}</span></div>
              <div class="kv"><span>Hechsher</span><span>{peek.hechsher || '—'}</span></div>
              {peek.stock_updated && <div class="kv"><span>Stock updated</span><span>{when(peek.stock_updated)}</span></div>}
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;font-size:13px">
              <strong>Recent changes</strong>
              {history.length === 0 ? (
                <span class="muted">No changes recorded yet.</span>
              ) : (
                history.map((h) => (
                  <span>
                    <span class="muted">{when(h.at)}</span> · {h.who ?? 'System'} · {h.action}
                  </span>
                ))
              )}
            </div>
          </aside>
        )}
      </div>
    </Shell>,
  );
});

// ---- New item. Editing, locking and unlocking come with the full item page.

const TYPES = Object.keys(TYPE_LABEL) as ItemType[];

itemRoutes.get('/new', (c) => {
  const err = c.req.query('err');
  return c.html(
    <Shell title="New item" path="/inventory/items" user={c.get('user')!} env={c.env.APP_ENV} nav={c.get('nav')}>
      <Style />
      <div>
        <div class="crumb">
          <a href="/inventory/items">Items</a> › New
        </div>
        <h1>New item</h1>
        <p class="sub">Items synced from Katana appear on their own. Use this for anything Katana doesn't hold.</p>
      </div>
      {err && <p class="msg">{err}</p>}
      <form class="card card-b" method="post" action="/inventory/items" style="display:flex;flex-direction:column;gap:16px;max-width:760px">
        <div class="row">
          <label>Name<input name="name" required maxlength={120} style="width:320px" /></label>
          <label>SKU<input name="sku" required maxlength={40} placeholder="ING-0200" /></label>
          <label>
            Type
            <select name="type">
              {TYPES.map((t) => <option value={t}>{TYPE_LABEL[t]}</option>)}
            </select>
          </label>
        </div>
        <div class="row">
          <label>Category<input name="category" maxlength={60} placeholder="Dry goods" /></label>
          <label>Base unit<input name="base_unit" required maxlength={12} value="kg" style="width:100px" /></label>
          <label>Cost per unit (£)<input name="cost" inputmode="decimal" pattern="\d+(\.\d{1,2})?" style="width:130px" /></label>
          <label>Reorder at<input name="reorder_at" inputmode="decimal" pattern="\d+(\.\d+)?" style="width:110px" /></label>
        </div>
        <div class="row">
          <label>Allergens<input name="allergens" maxlength={200} placeholder="Leave empty if not known yet" style="width:280px" /></label>
          <label style="flex-direction:row;align-items:center;gap:8px;color:var(--ink)"><input type="checkbox" name="no_allergens" value="1" style="height:auto" /> Contains no allergens</label>
          <label>Hechsher<input name="hechsher" maxlength={120} placeholder="KLBD, Badatz" /></label>
          <label style="flex-direction:row;align-items:center;gap:8px;color:var(--ink)"><input type="checkbox" name="batch_tracked" value="1" style="height:auto" /> Batch tracked</label>
        </div>
        <div class="row">
          <button class="btn" type="submit">Save item</button>
          <a class="btn ghost" href="/inventory/items">Cancel</a>
        </div>
      </form>
    </Shell>,
  );
});

const num = (v: unknown) => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

itemRoutes.post('/', async (c) => {
  const f = await c.req.parseBody();
  const name = String(f.name ?? '').trim();
  const sku = String(f.sku ?? '').trim().toUpperCase();
  const type = String(f.type ?? '') as ItemType;
  const unit = String(f.base_unit ?? '').trim();
  const cost = num(f.cost);
  const reorder = num(f.reorder_at);
  const fail = (m: string) => c.redirect(`/inventory/items/new?err=${encodeURIComponent(m)}`);
  if (!name || !sku || !unit) return fail('Name, SKU and base unit are needed.');
  if (!TYPES.includes(type)) return fail('Pick a type.');
  if (Number.isNaN(cost) || Number.isNaN(reorder)) return fail('Cost and reorder point must be numbers.');
  const allergens = f.no_allergens ? '' : String(f.allergens ?? '').trim() || null;

  const db = c.env.DB;
  if (await db.prepare('SELECT 1 FROM items WHERE sku = ?').bind(sku).first()) return fail(`SKU ${sku} is already used.`);
  const values = {
    sku, name, type, category: String(f.category ?? '').trim(), base_unit: unit,
    cost_pence: cost === null ? null : Math.round(cost * 100), reorder_at: reorder, allergens,
    hechsher: String(f.hechsher ?? '').trim(), batch_tracked: f.batch_tracked ? 1 : 0,
  };
  const res = await db
    .prepare(
      `INSERT INTO items (sku, name, type, category, base_unit, cost_pence, reorder_at, allergens, hechsher, batch_tracked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(values.sku, values.name, values.type, values.category, values.base_unit, values.cost_pence, values.reorder_at, values.allergens, values.hechsher, values.batch_tracked)
    .run();
  const id = Number(res.meta.last_row_id);
  await db.prepare('INSERT INTO stock_levels (item_id) VALUES (?)').bind(id).run();
  await audit(db, c.get('user')!.id, 'item', id, 'create', values);
  return c.redirect(`/inventory/items?peek=${id}&msg=${encodeURIComponent(`${name} added`)}`);
});
