// Items: copied from Katana, each with a Production section kept in our own database.
// Katana stays the source for name, SKU and unit. Who does what, which machine and how long live only here,
// linked to the Katana item by its variant id.

import { Hono, type Context } from 'hono';
import { Shell } from '../../shared/layout';
import { audit } from '../../shared/auth';
import type { AppEnv } from '../../shared/types';
import { Flash, KOSHER, KosherPill, isKosher, kosherLabel, MACHINE_TYPES, editorsOnlyForPosts, fmtNum, fmtWhen, loadResources, numField, withMsg, type Resource } from './common';
import { fetchKatanaItems } from './katana';
import { UnitsSection, unitRoutes } from './units';
import { QcSection } from '../../manager/qc-config';
import { HistoryTab, InfoTab, ItemHeader, TransactionsTab, tabsFor, type Tab } from './item-tabs';
import { ITEM_CSS, OverviewTab, RecipeTab, StatsRow, loadBatchTracked, loadStock } from './item-overview';
import { NutritionTab, nutritionRoutes } from './nutrition';

export const itemRoutes = new Hono<AppEnv>();
itemRoutes.use('*', editorsOnlyForPosts);
itemRoutes.route('/', unitRoutes);
itemRoutes.route('/', nutritionRoutes);

export type Item = {
  id: number;
  katana_variant_id: number;
  katana_product_id: number | null;
  sku: string | null;
  name: string;
  uom: string | null;
  category: string | null;
  is_producible: number;
  kind: string;
  purchase_uom: string | null;
  purchase_uom_rate: number | null;
  unit_mode?: string | null; // 'auto' | 'fixed' (missing until database update 0009)
  shelf_life_days?: number | null; // use-by days after made (missing until database update 0023)
  synced_at: string;
};
type Task = { id?: number; rank?: number; name: string; resource_id: number | null; setup_min: number; minutes: number; per_qty: number };
type Step = {
  id?: number;
  rank?: number;
  machine_type: string;
  resource_id: number | null;
  qty_per_cycle: number;
  minutes_per_cycle: number;
  load_note: string | null;
};

const unit = (it: Item) => it.uom || 'pcs';

/** Tasks and machine steps share one order (Prep 1, iCombi 2, Blast chiller 3, Break up 4).
 *  Rows with the same number run at the same time (Plate 3, Label 3). Ties list tasks first. */
export function orderedSeq<T extends { rank?: number }, S extends { rank?: number }>(tasks: T[], steps: S[]) {
  const all = [...tasks.map((t) => ({ kind: 'task' as const, rank: t.rank ?? 0, t })), ...steps.map((st) => ({ kind: 'step' as const, rank: st.rank ?? 0, st }))];
  return all
    .map((x, i) => ({ ...x, i }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ i: _i, ...x }) => x) as ({ kind: 'task'; rank: number; t: T } | { kind: 'step'; rank: number; st: S })[];
}

/** The Production form's rows as typed (so a form with a mistake comes back as it was). */
type DraftTask = { rank: string; name: string; who: string; setup: string; min: string; per: string; del: boolean; saved: boolean };
type DraftStep = { rank: string; machine: string; qty: string; min: string; note: string; del: boolean; saved: boolean };
type Draft = { kosher: string; notes: string; batch: string; tasks: DraftTask[]; steps: DraftStep[] };

/** The item's usual batch size: saved on the item, else the "per" amount its tasks were entered with. */
const batchOf = (prod: { batch_qty?: number | null } | null, tasks: Task[]) => (prod?.batch_qty && prod.batch_qty > 0 ? prod.batch_qty : tasks[0]?.per_qty ?? null);
const hm = (min: number) => {
  const m = Math.round(min);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};
const isMachineType = (t: string) => (MACHINE_TYPES as readonly string[]).includes(t);

// ---------- List ----------

itemRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  const q = (c.req.query('q') ?? '').trim();
  const kind = c.req.query('kind') ?? '';
  const where: string[] = [];
  const binds: unknown[] = [];
  if (kind === 'product' || kind === 'material') {
    where.push('i.kind = ?');
    binds.push(kind);
  }
  if (q) {
    where.push('(i.name LIKE ? OR i.sku LIKE ?)');
    binds.push(`%${q}%`, `%${q}%`);
  }
  const rows = (
    await c.env.DB.prepare(
      `SELECT i.*, p.updated_at AS prod_updated, p.kosher AS kosher,
         (SELECT COUNT(*) FROM item_tasks t WHERE t.item_id = i.id) AS n_tasks,
         (SELECT COUNT(*) FROM item_steps s WHERE s.item_id = i.id) AS n_steps
       FROM items i LEFT JOIN item_production p ON p.item_id = i.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY i.name LIMIT 300`,
    )
      .bind(...binds)
      .all<Item & { prod_updated: string | null; kosher: string | null; n_tasks: number; n_steps: number }>()
  ).results;
  const stats = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n, MAX(synced_at) AS last, (SELECT COUNT(*) FROM item_production) AS with_prod FROM items`,
  ).first<{ n: number; last: string | null; with_prod: number }>();
  const canEdit = user.role !== 'operator';

  const title = kind === 'product' ? 'Products' : kind === 'material' ? 'Ingredients and materials' : 'All items';
  return c.html(
    <Shell title="Items" path="/items" user={user} env={c.env.APP_ENV} flush>
      <div class="list-h">
        <form method="get" action="/items">
          {q && <input type="hidden" name="q" value={q} />}
          <select name="kind" class="title-select" aria-label="Which items" onchange="this.form.submit()">
            <option value="">All items</option>
            <option value="product" selected={kind === 'product'}>
              Products
            </option>
            <option value="material" selected={kind === 'material'}>
              Ingredients and materials
            </option>
          </select>
        </form>
        <span class="muted" style="font-size:12.5px">
          {stats?.n ?? 0} items · {stats?.with_prod ?? 0} with production info · last copied from Katana{' '}
          {stats?.last ? fmtWhen(stats.last) : 'never'}
        </span>
        <div class="grow" />
        <form class="search" method="get" action="/items">
          {kind && <input type="hidden" name="kind" value={kind} />}
          <input name="q" value={q} placeholder="Search name or SKU" style="width:220px" aria-label="Search name or SKU" />
        </form>
        {canEdit && (
          <form method="post" action="/items/sync">
            <button class="btn" type="submit">
              Copy items from Katana
            </button>
          </form>
        )}
      </div>
      {(c.req.query('msg') || c.req.query('err')) && (
        <div style="padding:14px 20px 0">
          <Flash msg={c.req.query('msg')} err={c.req.query('err')} />
        </div>
      )}
      {rows.length ? (
        <table>
          <thead>
            <tr>
              <th style="padding-left:20px">Name</th>
              <th>SKU</th>
              <th>Type</th>
              <th>Category</th>
              <th>Unit</th>
              <th>Pareve / Meaty</th>
              <th>Production info</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr data-panel={String(r.id)}>
                <td style="padding-left:20px">
                  <a href={`/items/${r.id}${q || kind ? '?' + new URLSearchParams({ ...(q ? { q } : {}), ...(kind ? { kind } : {}) }) : ''}`}>{r.name}</a>
                </td>
                <td>{r.sku ?? <span class="muted">None</span>}</td>
                <td>{r.kind === 'material' ? 'Ingredient / material' : 'Product'}</td>
                <td>{r.category ?? ''}</td>
                <td>{unit(r)}</td>
                <td>{r.prod_updated ? <KosherPill k={r.kosher} /> : ''}</td>
                <td>
                  {r.kind === 'material' ? (
                    ''
                  ) : r.prod_updated ? (
                    <span class="pill green">
                      {r.n_tasks} task{r.n_tasks === 1 ? '' : 's'}, {r.n_steps} machine step{r.n_steps === 1 ? '' : 's'}
                    </span>
                  ) : (
                    <span class="pill orange">Not added</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p class="card-b muted">{stats?.n ? 'No items match.' : 'No items yet. Click "Copy items from Katana" to bring them across.'}</p>
      )}
      {rows.length === 300 && <p class="card-b muted">Showing the first 300. Search or pick a type to narrow the list.</p>}
      <style dangerouslySetInnerHTML={{ __html: ITEM_CSS }} />
      <script dangerouslySetInnerHTML={{ __html: PANEL_JS }} />
    </Shell>,
  );
});

// Clicking a row opens the item in a side panel (Ctrl/Cmd-click on the name still opens the full page).
const PANEL_JS = `
(() => {
  let bg = null, box = null, on = null;
  const close = () => { bg?.remove(); box?.remove(); bg = box = null; on?.classList.remove('on'); on = null; };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.querySelector('tbody')?.addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-panel]');
    if (!tr || e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return;
    e.preventDefault(); close(); on = tr; tr.classList.add('on');
    bg = document.createElement('div'); bg.className = 'ipanel-bg'; bg.onclick = close;
    box = document.createElement('aside'); box.className = 'ipanel'; box.setAttribute('aria-label', 'Item');
    box.innerHTML = '<p class="card-b muted">Loading…</p>';
    document.body.append(bg, box);
    const mine = box;
    const html = await fetch('/items/' + tr.dataset.panel + '/panel' + location.search).then((r) => r.text()).catch(() => '<p class="card-b msg">Couldn’t open the item. Check your connection.</p>');
    if (box !== mine) return;
    box.innerHTML = html;
    box.querySelector('[data-close-panel]')?.addEventListener('click', close);
  });
})();`;

// ---------- Copy from Katana ----------

itemRoutes.post('/sync', async (c) => {
  const key = c.env.KATANA_API_KEY;
  if (!key)
    return c.redirect(
      withMsg('/items', 'This version of the app can’t see a Katana API key. Add it as the KATANA_API_KEY secret on the komeals-platform-test Worker in Cloudflare, under both Production and Previews Base. A key added after a build only reaches the app from the next build.', false),
    );
  let items;
  try {
    items = await fetchKatanaItems(key);
  } catch (e) {
    return c.redirect(withMsg('/items', `Couldn't copy from Katana: ${(e as Error).message}`, false));
  }
  const now = new Date().toISOString();
  const stmt = c.env.DB.prepare(
    `INSERT INTO items (katana_variant_id, katana_product_id, kind, sku, name, uom, category, is_producible, purchase_uom, purchase_uom_rate, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(katana_variant_id) DO UPDATE SET katana_product_id = excluded.katana_product_id, kind = excluded.kind, sku = excluded.sku,
       name = excluded.name, uom = excluded.uom, category = excluded.category, is_producible = excluded.is_producible,
       purchase_uom = excluded.purchase_uom, purchase_uom_rate = excluded.purchase_uom_rate, synced_at = excluded.synced_at`,
  );
  const before = (await c.env.DB.prepare('SELECT COUNT(*) AS n FROM items').first<{ n: number }>())?.n ?? 0;
  for (let i = 0; i < items.length; i += 50) {
    await c.env.DB.batch(
      items
        .slice(i, i + 50)
        .map((it) =>
          stmt.bind(it.katana_variant_id, it.katana_product_id, it.kind, it.sku, it.name, it.uom, it.category, it.is_producible, it.purchase_uom, it.purchase_uom_rate, now),
        ),
    );
  }
  const after = (await c.env.DB.prepare('SELECT COUNT(*) AS n FROM items').first<{ n: number }>())?.n ?? 0;
  await audit(c.env.DB, c.get('user')!.id, 'items', null, 'sync_from_katana', { fetched: items.length, added: after - before });
  return c.redirect(withMsg('/items', `Copied ${items.length} items from Katana (${after - before} new).`));
});

// ---------- Item page ----------

async function loadItem(db: D1Database, id: number) {
  const item = await db.prepare('SELECT * FROM items WHERE id = ?').bind(id).first<Item>();
  if (!item) return null;
  const prod = await db
    .prepare('SELECT p.*, u.name AS by_name FROM item_production p LEFT JOIN users u ON u.id = p.updated_by WHERE p.item_id = ?')
    .bind(id)
    .first<{ notes: string | null; kosher: string | null; batch_qty?: number | null; updated_at: string; by_name: string | null }>();
  const tasks = (await db.prepare('SELECT * FROM item_tasks WHERE item_id = ? ORDER BY rank').bind(id).all<Task>()).results;
  const steps = (await db.prepare('SELECT * FROM item_steps WHERE item_id = ? ORDER BY rank').bind(id).all<Step>()).results;
  return { item, prod, tasks, steps };
}

itemRoutes.get('/:id{[0-9]+}', (c) => itemPage(c));

/** What the Overview's Production card shows. */
function factsOf(prod: { batch_qty?: number | null; kosher: string | null } | null, tasks: Task[], steps: Step[]) {
  const batch = batchOf(prod, tasks);
  const handsOn = tasks.length ? tasks.reduce((a, t) => a + (Number(t.setup_min) || 0) + ((Number(t.minutes) || 0) * (batch ?? t.per_qty ?? 1)) / (Number(t.per_qty) || 1), 0) : null;
  return { prod, nTasks: tasks.length, nSteps: steps.length, handsOn, batch };
}

// The side panel on the Items list: header, numbers and the Overview cards, as a piece of page.
itemRoutes.get('/:id{[0-9]+}/panel', async (c) => {
  const user = c.get('user')!;
  const data = await loadItem(c.env.DB, Number(c.req.param('id')));
  if (!data) return c.html(<p class="card-b muted">That item no longer exists.</p>, 404);
  const { item, prod, tasks, steps } = data;
  const listQuery = new URLSearchParams(Object.entries({ q: c.req.query('q') ?? '', kind: c.req.query('kind') ?? '' }).filter(([, v]) => v)).toString();
  const base = listQuery ? `&${listQuery}` : '';
  const [stock, tracked] = await Promise.all([loadStock(c.env.DB, c.env.KATANA_API_KEY, item), loadBatchTracked(c.env.DB, c.env.KATANA_API_KEY, item)]);
  return c.html(
    <>
      <ItemHeader
        item={item}
        tab="overview"
        kosher={item.kind === 'material' ? null : prod?.kosher ?? null}
        tracked={tracked}
        unlocked={false}
        editHref={null}
        doneHref={null}
        canEdit={user.role !== 'operator'}
        listQuery={listQuery}
        stats={<StatsRow item={item} stock={stock} base={base} />}
        panel
      />
      <div class="tab-b">
        <OverviewTab db={c.env.DB} item={item} stock={stock} tracked={tracked} facts={factsOf(prod, tasks, steps)} apiKey={c.env.KATANA_API_KEY} base={base} compact />
      </div>
    </>,
  );
});

/** The item page. `again` re-shows the Production form with what was typed and the problem, instead of losing it. */
async function itemPage(c: Context<AppEnv>, again?: { err: string; draft: Draft }) {
  const user = c.get('user')!;
  const id = Number(c.req.param('id'));
  const data = await loadItem(c.env.DB, id);
  if (!data) return c.redirect(withMsg('/items', 'That item no longer exists.', false));
  const { item, prod, tasks, steps } = data;
  const canEdit = user.role !== 'operator';
  // Production lives on the Item info tab. Old links (?tab=production&edit=1) still work.
  const oldProd = c.req.query('tab') === 'production';
  const edit = canEdit ? (again ? 'production' : oldProd && c.req.query('edit') === '1' ? 'production' : c.req.query('edit') ?? '') : '';
  // Overview is the default, but opening a card to edit it (?edit=…) lands on Item info.
  const wanted = (oldProd || again ? 'info' : c.req.query('tab') ?? (edit && edit !== '1' ? 'info' : 'overview')) as Tab;
  const tab: Tab = tabsFor(item).some((t) => t.key === wanted) ? wanted : 'overview';
  // Record discipline: the KoMeals cards on Item info are locked until Edit is clicked (or one is opened to edit).
  const unlocked = canEdit && (c.req.query('unlock') === '1' || !!edit);
  const q = (c.req.query('q') ?? '').trim();
  const kind = c.req.query('kind') ?? '';
  const keep = new URLSearchParams();
  if (q) keep.set('q', q);
  if (kind) keep.set('kind', kind);
  const listQuery = keep.toString();
  const base = listQuery ? `&${listQuery}` : '';
  const editHref = !canEdit ? null : tab === 'nutrition' ? `/items/${id}?tab=nutrition&edit=1${base}` : `/items/${id}?tab=info&unlock=1${base}`;
  const doneHref = tab === 'info' && unlocked && !edit ? `/items/${id}?tab=info${base}` : null;
  const [stock, tracked] = await Promise.all([loadStock(c.env.DB, c.env.KATANA_API_KEY, item), loadBatchTracked(c.env.DB, c.env.KATANA_API_KEY, item)]);

  let body;
  let production = null;
  if (tab === 'info' && item.kind !== 'material') {
    const editing = edit === 'production';
    const resources = await loadResources(c.env.DB, !editing);
    const byId = new Map(resources.map((r) => [r.id, r]));
    const u = unit(item);
    const tryQty = numField(c.req.query('qty'), 0) || 0;
    production = (
      <section class="card" style="overflow:hidden">
        <div class="card-h">
          <h2 style="flex:1" id="production">
            Production
          </h2>
          {prod && !editing && (
            <span class="muted" style="font-size:13px">
              Saved {fmtWhen(prod.updated_at)}
              {prod.by_name ? ` by ${prod.by_name}` : ''}
            </span>
          )}
          {unlocked && !editing && (
            <a class="icon-btn" href={`/items/${id}?edit=production#production`} title={prod ? 'Edit production info' : 'Add production info'}>
              {prod ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />
                </svg>
              ) : (
                'Add'
              )}
            </a>
          )}
        </div>
        {editing ? (
          <ProductionForm
            id={id}
            unit={u}
            draft={again?.draft ?? draftFromSaved(tasks, steps, prod?.notes ?? '', prod?.kosher ?? '', batchOf(prod, tasks))}
            people={resources.filter((r) => r.kind === 'person')}
            machines={resources.filter((r) => r.kind === 'machine')}
          />
        ) : prod ? (
          <ProductionView unit={u} tasks={tasks} steps={steps} notes={prod.notes} kosher={prod.kosher} byId={byId} tryQty={tryQty || batchOf(prod, tasks) || 0} batch={batchOf(prod, tasks)} id={id} />
        ) : (
          <p class="card-b muted">
            No production info yet.{' '}
            {unlocked ? 'Click "Add" to say who does each task, which machine it goes in, and how long it takes.' : canEdit ? 'Click Edit at the top to add it.' : ''}
          </p>
        )}
      </section>
    );
  }
  if (tab === 'nutrition') {
    body = <NutritionTab db={c.env.DB} itemId={id} canEdit={canEdit} editing={edit === '1'} />;
  } else if (tab === 'transactions') {
    body = (
      <TransactionsTab
        item={item}
        apiKey={c.env.KATANA_API_KEY}
        type={c.req.query('type') ?? ''}
        page={Math.max(1, Math.floor(numField(c.req.query('page'), 1) || 1))}
        listQuery={listQuery}
      />
    );
  } else if (tab === 'history') {
    body = <HistoryTab db={c.env.DB} item={item} />;
  } else if (tab === 'recipe') {
    body = <RecipeTab db={c.env.DB} item={item} apiKey={c.env.KATANA_API_KEY} />;
  } else if (tab === 'overview') {
    body = <OverviewTab db={c.env.DB} item={item} stock={stock} tracked={tracked} facts={factsOf(prod, tasks, steps)} apiKey={c.env.KATANA_API_KEY} base={base} />;
  } else {
    // The Quality check card shows its own Edit button to office staff, so while locked it gets a view-only user.
    const qcUser = unlocked ? user : { ...user, role: 'operator' as typeof user.role };
    body = (
      <InfoTab
        item={item}
        kosher={prod?.kosher ?? null}
        units={<UnitsSection db={c.env.DB} item={item} canEdit={unlocked} editing={edit === 'units'} check={c.req.query('check')} katanaKey={c.env.KATANA_API_KEY} />}
        production={production ?? undefined}
        qc={item.kind === 'material' ? undefined : <QcSection db={c.env.DB} itemId={id} user={qcUser} editing={unlocked && edit === 'qc'} />}
      />
    );
  }

  return c.html(
    <Shell title={item.name} path="/items" user={user} env={c.env.APP_ENV} flush>
      <style dangerouslySetInnerHTML={{ __html: ITEM_CSS }} />
      <div class="detail">
        <ItemHeader
          item={item}
          tab={tab}
          kosher={item.kind === 'material' ? null : prod?.kosher ?? null}
          tracked={tracked}
          unlocked={unlocked}
          editHref={unlocked ? null : editHref}
          doneHref={doneHref}
          canEdit={canEdit}
          listQuery={listQuery}
          stats={<StatsRow item={item} stock={stock} base={base} />}
        />
        <div class="tab-b">
          <Flash msg={again ? undefined : c.req.query('msg')} err={again?.err ?? c.req.query('err')} />
          {body}
        </div>
      </div>
    </Shell>,
  );
}

function ProductionView(props: {
  id: number;
  unit: string;
  tasks: Task[];
  steps: Step[];
  notes: string | null;
  kosher: string | null;
  byId: Map<number, Resource>;
  tryQty: number;
  batch: number | null;
}) {
  const { unit: u, tryQty: q } = props;
  const name = (rid: number | null) => (rid ? props.byId.get(rid)?.name ?? 'Removed' : null);
  const seqView = orderedSeq(props.tasks, props.steps);
  const same = (r: number) => seqView.filter((x) => x.rank === r).length > 1;
  const taskMin = (t: Task) => t.setup_min + (t.minutes * q) / (t.per_qty || 1);
  const cycles = (s: Step) => (s.qty_per_cycle > 0 ? Math.ceil(q / s.qty_per_cycle - 1e-9) : 0);
  const lastFill = (s: Step) => {
    const n = cycles(s);
    return n ? (q - (n - 1) * s.qty_per_cycle) / s.qty_per_cycle : 1;
  };
  return (
    <>
      <div class="card-b row" style="align-items:center;justify-content:space-between">
        <span>
          <KosherPill k={props.kosher} />{' '}
          <span class="muted">
            {props.kosher ? `Only goes in ${kosherLabel(props.kosher)} machines.` : 'Set Pareve or Meaty so the planner knows which machines it can use.'}
          </span>
        </span>
        <span class="muted">Batch size: {props.batch ? `${fmtNum(props.batch)} ${u}` : 'not set'}</span>
        <form class="row" method="get" action={`/items/${props.id}#production`}>
          <label>
            Work it out for
            <span class="row" style="gap:6px;align-items:center">
              <input name="qty" value={q ? String(q) : ''} inputmode="decimal" placeholder="e.g. 600" style="width:110px" />
              <span>{u}</span>
            </span>
          </label>
          <button class="btn ghost small" type="submit">
            Work out
          </button>
        </form>
      </div>
      <div class="card-h" style="border-top:1px solid var(--line)">
        <h2>Steps, in order</h2>
        <span class="muted" style="font-size:13px">Tasks before the first machine are done in the same batches as its loads.</span>
      </div>
      {props.tasks.length + props.steps.length ? (
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Step</th>
              <th>Who or which machine</th>
              <th>Time</th>
              {q > 0 && <th>For {fmtNum(q)} {u}</th>}
            </tr>
          </thead>
          <tbody>
            {seqView.map((x) => {
              if (x.kind === 'task') {
                const t = x.t;
                return (
                  <tr>
                    <td>{x.rank}{same(x.rank) ? <span class="muted"> · same time</span> : ''}</td>
                    <td>{t.name}</td>
                    <td>{name(t.resource_id) ?? <span class="muted">Anyone free</span>}</td>
                    <td>
                      {t.setup_min ? `${fmtNum(t.setup_min)} min setup` : ''}
                      {t.setup_min && t.minutes ? ' + ' : ''}
                      {t.minutes
                        ? props.batch
                          ? `${fmtNum((t.minutes * props.batch) / (t.per_qty || 1))} min per batch`
                          : `${fmtNum(t.minutes)} min per ${fmtNum(t.per_qty)} ${u}`
                        : ''}
                      {!t.setup_min && !t.minutes ? <span class="muted">No time set</span> : ''}
                    </td>
                    {q > 0 && <td>{hm(taskMin(t))}</td>}
                  </tr>
                );
              }
              const st = x.st;
              const n = cycles(st);
              const fill = lastFill(st);
              return (
                <tr>
                  <td>{x.rank}{same(x.rank) ? <span class="muted"> · same time</span> : ''}</td>
                  <td>
                    {st.machine_type} · {fmtNum(st.qty_per_cycle)} {u} a load
                    {st.load_note && <span class="muted"> ({st.load_note})</span>}
                  </td>
                  <td>{name(st.resource_id) ?? `Any ${props.kosher ? kosherLabel(props.kosher) + ' ' : ''}${st.machine_type}`}</td>
                  <td>{hm(st.minutes_per_cycle)} a load</td>
                  {q > 0 && (
                    <td>
                      {n} load{n === 1 ? '' : 's'}, {hm(n * st.minutes_per_cycle)}
                      {n > 0 && fill < 0.6 && (
                        <>
                          {' '}
                          <span class="pill orange">last load {Math.round(fill * 100)}% full</span>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p class="card-b muted">No steps yet.</p>
      )}
      {q > 0 && (
        <p class="card-b" style="border-top:1px solid var(--line)">
          <b>Hands-on time:</b> {hm(props.tasks.reduce((t, x) => t + taskMin(x), 0))} ·{' '}
          <b>Machine time:</b> {hm(props.steps.reduce((t, s) => t + cycles(s) * s.minutes_per_cycle, 0))}
          <span class="muted"> (end to end, before splitting work between people)</span>
        </p>
      )}
      {props.notes && (
        <p class="card-b" style="border-top:1px solid var(--line);white-space:pre-wrap">
          <b>Notes:</b> {props.notes}
        </p>
      )}
    </>
  );
}

const BLANK_TASKS = 3;
const BLANK_STEPS = 2;

/** Saved rows as form rows, numbered in their shared order, plus blank rows to add more. */
function draftFromSaved(tasks: Task[], steps: Step[], notes: string, kosher: string, batch: number | null): Draft {
  const seq = orderedSeq(tasks, steps);
  const dTasks: DraftTask[] = [];
  const dSteps: DraftStep[] = [];
  seq.forEach((x) => {
    if (x.kind === 'task')
      dTasks.push({
        rank: String(x.rank),
        name: x.t.name,
        who: x.t.resource_id ? String(x.t.resource_id) : '',
        setup: String(x.t.setup_min),
        // shown per batch
        min: String(batch && x.t.per_qty ? Number(((x.t.minutes * batch) / x.t.per_qty).toFixed(2)) : x.t.minutes),
        per: '',
        del: false,
        saved: true,
      });
    else
      dSteps.push({
        rank: String(x.rank),
        machine: x.st.resource_id ? `res:${x.st.resource_id}` : `type:${x.st.machine_type}`,
        qty: String(x.st.qty_per_cycle),
        min: String(x.st.minutes_per_cycle),
        note: x.st.load_note ?? '',
        del: false,
        saved: true,
      });
  });
  let next = Math.max(0, ...seq.map((x) => x.rank));
  for (let i = 0; i < BLANK_TASKS; i++) dTasks.push({ rank: String(++next), name: '', who: '', setup: '', min: '', per: '', del: false, saved: false });
  for (let i = 0; i < BLANK_STEPS; i++) dSteps.push({ rank: String(++next), machine: '', qty: '', min: '', note: '', del: false, saved: false });
  return { kosher, notes, batch: batch ? String(batch) : '', tasks: dTasks, steps: dSteps };
}

/** The form exactly as it was posted. */
function draftFromPost(f: Record<string, unknown>, nTasks: number, nSteps: number): Draft {
  const s = (k: string) => String(f[k] ?? '').trim();
  return {
    kosher: s('kosher'),
    notes: String(f.notes ?? ''),
    batch: s('batch'),
    tasks: Array.from({ length: nTasks }, (_, i) => ({
      rank: s(`t${i}_rank`),
      name: s(`t${i}_name`),
      who: s(`t${i}_who`),
      setup: s(`t${i}_setup`),
      min: s(`t${i}_min`),
      per: s(`t${i}_per`),
      del: !!f[`t${i}_del`],
      saved: s(`t${i}_saved`) === '1',
    })),
    steps: Array.from({ length: nSteps }, (_, i) => ({
      rank: s(`s${i}_rank`),
      machine: s(`s${i}_machine`),
      qty: s(`s${i}_qty`),
      min: s(`s${i}_min`),
      note: s(`s${i}_note`),
      del: !!f[`s${i}_del`],
      saved: s(`s${i}_saved`) === '1',
    })),
  };
}

function ProductionForm(props: { id: number; unit: string; draft: Draft; people: Resource[]; machines: Resource[] }) {
  const u = props.unit;
  const d = props.draft;
  const small = 'width:90px';
  return (
    <form method="post" action={`/items/${props.id}/production`}>
      <input type="hidden" name="n_tasks" value={String(d.tasks.length)} />
      <input type="hidden" name="n_steps" value={String(d.steps.length)} />
      <div class="card-b">
        <label style="max-width:260px">
          Pareve or Meaty
          <select name="kosher">
            <option value="">Pick one</option>
            {KOSHER.map((k) => (
              <option value={k} selected={d.kosher === k}>
                {kosherLabel(k)}
              </option>
            ))}
          </select>
        </label>
        <p class="muted" style="font-size:13px;margin:6px 0 0">Machine steps can only use machines of the same kind.</p>
        <label style="max-width:260px;margin-top:12px">
          Batch size ({u})
          <input name="batch" value={d.batch} inputmode="decimal" placeholder="e.g. 44" style="width:120px" />
        </label>
        <p class="muted" style="font-size:13px;margin:6px 0 0">Task times below are for one batch of this size. The planner scales them to each order.</p>
        <p class="muted" style="font-size:13px;margin:10px 0 0">
          <b>Order</b> is shared by tasks and machine steps, so a task can come after a machine. For example: Prep 1, iCombi 2, Blast chiller 3, Break up 4. Give two steps the same number to do them at the same time, for example Plate 5 and Label 5.
          Tasks before the first machine are split into the same batches as its loads, so the oven can start as soon as the first batch is prepped.
        </p>
      </div>
      <div class="card-h" style="border-top:1px solid var(--line)">
        <h2>Tasks (people)</h2>
        <span class="muted" style="font-size:13px">Time = setup once + minutes for one batch. Leave a row blank to skip it.</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Order</th>
            <th>Task</th>
            <th>Who</th>
            <th>Setup (min)</th>
            <th>Minutes per batch</th>
            <th>Remove</th>
          </tr>
        </thead>
        <tbody>
          {d.tasks.map((t, i) => (
            <tr>
              <td>
                <input type="hidden" name={`t${i}_saved`} value={t.saved ? '1' : ''} />
                <input name={`t${i}_rank`} value={t.rank} inputmode="numeric" style="width:60px" />
              </td>
              <td>
                <input name={`t${i}_name`} value={t.name} maxlength={60} placeholder={t.saved ? '' : 'e.g. Prep'} />
              </td>
              <td>
                <select name={`t${i}_who`}>
                  <option value="">Anyone free</option>
                  {props.people.map((p) => (
                    <option value={String(p.id)} selected={t.who === String(p.id)}>
                      {p.name}
                      {p.active ? '' : ' (inactive)'}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input name={`t${i}_setup`} value={t.setup} inputmode="decimal" style={small} />
              </td>
              <td>
                <input name={`t${i}_min`} value={t.min} inputmode="decimal" style={small} />
              </td>
              <td>{t.saved && <input type="checkbox" name={`t${i}_del`} value="1" checked={t.del} style="height:auto" />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div class="card-h" style="border-top:1px solid var(--line)">
        <h2>Machine steps</h2>
        <span class="muted" style="font-size:13px">One load = how much fits in one cycle. The planner splits a batch into loads.</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Order</th>
            <th>Machine</th>
            <th>One load ({u})</th>
            <th>Minutes per load</th>
            <th>Load note</th>
            <th>Remove</th>
          </tr>
        </thead>
        <tbody>
          {d.steps.map((st, i) => (
            <tr>
              <td>
                <input type="hidden" name={`s${i}_saved`} value={st.saved ? '1' : ''} />
                <input name={`s${i}_rank`} value={st.rank} inputmode="numeric" style="width:60px" />
              </td>
              <td>
                <select name={`s${i}_machine`}>
                  <option value="">{st.saved ? '' : 'Pick a machine'}</option>
                  {MACHINE_TYPES.map((t) => (
                    <option value={`type:${t}`} selected={st.machine === `type:${t}`}>
                      Any {t}
                    </option>
                  ))}
                  {props.machines.map((m) => (
                    <option value={`res:${m.id}`} selected={st.machine === `res:${m.id}`}>
                      {m.name} ({kosherLabel(m.kosher)})
                      {m.active ? '' : ' (inactive)'}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input name={`s${i}_qty`} value={st.qty} inputmode="decimal" style={small} />
              </td>
              <td>
                <input name={`s${i}_min`} value={st.min} inputmode="decimal" style={small} />
              </td>
              <td>
                <input name={`s${i}_note`} value={st.note} maxlength={80} placeholder="15 trays × 16 slices" />
              </td>
              <td>{st.saved && <input type="checkbox" name={`s${i}_del`} value="1" checked={st.del} style="height:auto" />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div class="card-b" style="border-top:1px solid var(--line)">
        <label>
          Notes
          <textarea name="notes" rows={3} maxlength={1000} style="font:inherit;border:1px solid var(--field);border-radius:6px;padding:8px 12px">
            {d.notes}
          </textarea>
        </label>
        <p class="muted" style="font-size:13px">Need more rows? Save, then click Edit again for more blank rows.</p>
        <div class="row">
          <button class="btn" type="submit">
            Save
          </button>
          <a class="btn ghost" href={`/items/${props.id}#production`}>
            Cancel
          </a>
        </div>
      </div>
    </form>
  );
}

// ---------- Save production info ----------

itemRoutes.post('/:id{[0-9]+}/production', async (c) => {
  const id = Number(c.req.param('id'));
  const data = await loadItem(c.env.DB, id);
  if (!data) return c.redirect(withMsg('/items', 'That item no longer exists.', false));
  const f = await c.req.parseBody();
  const s = (k: string) => String(f[k] ?? '').trim();
  const resources = await loadResources(c.env.DB, false);
  const byId = new Map(resources.map((r) => [r.id, r]));
  const nTasks = Math.min(200, numField(f.n_tasks, NaN) || data.tasks.length + BLANK_TASKS);
  const nSteps = Math.min(200, numField(f.n_steps, NaN) || data.steps.length + BLANK_STEPS);
  // On a mistake, show the form again exactly as typed, with the problem at the top.
  const fail = (msg: string) => itemPage(c, { err: msg, draft: draftFromPost(f, nTasks, nSteps) });

  const kosher = s('kosher');
  if (!isKosher(kosher)) return fail('Say whether this item is Pareve or Meaty.');
  const batch = numField(f.batch, NaN);

  const tasks: (Task & { rank: number })[] = [];
  for (let i = 0; i < nTasks; i++) {
    const name = s(`t${i}_name`);
    if (!name || f[`t${i}_del`]) continue;
    const who = s(`t${i}_who`) ? Number(s(`t${i}_who`)) : null;
    const setup = numField(f[`t${i}_setup`]);
    const minutes = numField(f[`t${i}_min`]);
    if ([setup, minutes].some(Number.isNaN)) return fail(`Task "${name}": times must be numbers.`);
    if (minutes > 0 && !(batch > 0)) return fail(`Enter the batch size (${unit(data.item)}) so the task times can be worked out.`);
    const per = batch > 0 ? batch : 1;
    if (who !== null && byId.get(who)?.kind !== 'person') return fail(`Task "${name}": pick a person.`);
    tasks.push({ rank: numField(f[`t${i}_rank`], i + 1) || i + 1, name, resource_id: who, setup_min: setup, minutes, per_qty: per });
  }

  const steps: (Step & { rank: number })[] = [];
  for (let i = 0; i < nSteps; i++) {
    const m = s(`s${i}_machine`);
    const qtyRaw = s(`s${i}_qty`);
    if (f[`s${i}_del`] || (!m && !qtyRaw)) continue;
    const label = `Machine step ${i + 1}`;
    let machineType = '';
    let rid: number | null = null;
    if (m.startsWith('type:') && isMachineType(m.slice(5))) machineType = m.slice(5);
    else if (m.startsWith('res:')) {
      const r = byId.get(Number(m.slice(4)));
      if (r?.kind !== 'machine' || !r.machine_type) return fail(`${label}: pick a machine.`);
      if (r.kosher !== kosher)
        return fail(`${label}: ${r.name} is ${kosherLabel(r.kosher)}, but this item is ${kosherLabel(kosher)}. Pick a ${kosherLabel(kosher)} machine.`);
      rid = r.id;
      machineType = r.machine_type;
    } else return fail(`${label}: pick a machine.`);
    const qty = numField(f[`s${i}_qty`], NaN);
    const min = numField(f[`s${i}_min`], NaN);
    if (!(qty > 0) || !(min > 0)) return fail(`${label}: enter how much fits in one load and the minutes per load.`);
    steps.push({
      rank: numField(f[`s${i}_rank`], i + 1) || i + 1,
      machine_type: machineType,
      resource_id: rid,
      qty_per_cycle: qty,
      minutes_per_cycle: min,
      load_note: s(`s${i}_note`) || null,
    });
  }
  // One shared order for tasks and machine steps: sort by the numbers typed (ties keep the form's order), then number 1, 2, 3…
  const order = [...tasks.map((t, i) => ({ x: t as { rank: number }, k: i })), ...steps.map((st, i) => ({ x: st as { rank: number }, k: 1000 + i }))].sort(
    (a, b) => a.x.rank - b.x.rank || a.k - b.k,
  );
  // Renumber 1, 2, 3… keeping equal numbers equal: steps with the same number run at the same time.
  let grp = 0, last = NaN;
  order.forEach((o) => {
    if (o.x.rank !== last) grp++;
    last = o.x.rank;
    o.x.rank = grp;
  });
  tasks.sort((a, b) => a.rank - b.rank);
  steps.sort((a, b) => a.rank - b.rank);
  const notes = s('notes') || null;
  const userId = c.get('user')!.id;
  const now = new Date().toISOString();

  const db = c.env.DB;
  await db.batch([
    db.prepare('DELETE FROM item_tasks WHERE item_id = ?').bind(id),
    db.prepare('DELETE FROM item_steps WHERE item_id = ?').bind(id),
    ...tasks.map((t, i) =>
      db
        .prepare('INSERT INTO item_tasks (item_id, rank, name, resource_id, setup_min, minutes, per_qty) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(id, t.rank, t.name, t.resource_id, t.setup_min, t.minutes, t.per_qty),
    ),
    ...steps.map((st, i) =>
      db
        .prepare(
          'INSERT INTO item_steps (item_id, rank, machine_type, resource_id, qty_per_cycle, minutes_per_cycle, load_note) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(id, st.rank, st.machine_type, st.resource_id, st.qty_per_cycle, st.minutes_per_cycle, st.load_note),
    ),
    db
      .prepare(
        `INSERT INTO item_production (item_id, notes, kosher, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET notes = excluded.notes, kosher = excluded.kosher, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      )
      .bind(id, notes, kosher, userId, now),
  ]);
  const strip = <T extends { id?: number; item_id?: number; rank?: number }>(rows: T[]) =>
    rows.map(({ id: _i, item_id: _it, ...rest }) => rest);
  await audit(db, userId, 'item_production', id, data.prod ? 'update' : 'create', {
    item: data.item.name,
    before: data.prod ? { notes: data.prod.notes, kosher: data.prod.kosher, tasks: strip(data.tasks), steps: strip(data.steps) } : null,
    after: { notes, kosher, batch: batch > 0 ? batch : null, tasks: strip(tasks), steps: strip(steps) },
  });
  // Batch size (needs database update 0012; task times are stored per batch size either way).
  await db.prepare('UPDATE item_production SET batch_qty = ? WHERE item_id = ?').bind(batch > 0 ? batch : null, id).run().catch(() => undefined);
  return c.redirect(`${withMsg(`/items/${id}`, 'Production info saved.')}#production`);
});
