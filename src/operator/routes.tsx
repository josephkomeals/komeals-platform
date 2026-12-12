// Operator app: a separate, tablet-first app for the kitchen floor. Own look (no office sidebar), big touch targets.
// Lives in this repo and shares the database and PIN login. Reads make orders from Katana and units from this platform.
// Reference design: design/operator-app/Operator.dc.html. This first step is read-only: no writes to Katana yet.

import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { Doc } from '../shared/layout';
import type { AppEnv } from '../shared/types';
import { fmtNum, fmtWhen } from '../modules/production/common';
import { katanaGet } from '../modules/production/katana';
import type { Item } from '../modules/production/items';
import { loadUnits, type Unit } from '../modules/production/units';

export const operatorRoutes = new Hono<AppEnv>();

type MO = {
  id: number;
  status: string;
  order_no: string;
  variant_id: number;
  planned_quantity: number;
  production_deadline_date: string | null;
  additional_info: string | null;
};
type RecipeRow = { id: number; variant_id: number; notes: string | null; planned_quantity_per_unit: number; total_actual_quantity: number | null };

const css = `
.op{max-width:1100px;margin:0 auto;padding:20px 20px 60px;display:flex;flex-direction:column;gap:16px}
.opbar{height:56px;background:#21263c;color:#fff;display:flex;align-items:center;gap:14px;padding:0 20px}
.opbar b{font-size:18px;font-weight:500}.opbar .grow{flex:1}
.opbar a,.opbar button{color:#fff}
.jobs{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.job{display:block;background:#fff;border:1px solid var(--line);border-radius:10px;padding:16px 18px;color:var(--ink);text-decoration:none}
.job:hover{border-color:var(--blue);text-decoration:none;color:var(--ink)}
.job .n{font-size:18px;font-weight:500}.job .q{font-size:22px;margin-top:8px}.job .m{color:var(--muted);margin-top:6px;font-size:13px}
.big{font-size:26px;font-weight:500}
.rtable td{padding:14px 16px;vertical-align:middle}
.amt{font-size:22px;font-weight:500}.small{font-size:12.5px;color:var(--muted)}
.ubtns{display:flex;gap:6px;flex-wrap:wrap}
.ubtns button{min-width:52px;height:40px;border:1px solid var(--field);border-radius:8px;background:#fff;font:inherit;font-size:15px;cursor:pointer;padding:0 10px}
.ubtns button.on{background:var(--blue);border-color:var(--blue);color:#fff}
.back{font-size:15px}
`;

function OpShell(props: { title: string; name: string; children: Child }) {
  return (
    <Doc title={props.title}>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <header class="opbar">
        <b>KoMeals · Kitchen</b>
        <span class="grow" />
        <span>{props.name}</span>
        <form method="post" action="/logout">
          <button class="btn ghost small" type="submit" style="background:transparent;border-color:#4b5272;color:#fff">
            Log out
          </button>
        </form>
      </header>
      <div class="op">{props.children}</div>
    </Doc>
  );
}

const fmtAmt = (x: number) => {
  const n = Number(x) || 0;
  return Math.abs(n) >= 10 ? fmtNum(n, 1) : Math.abs(n) >= 1 ? fmtNum(n, 2) : Number(n.toPrecision(3)).toString();
};

async function itemsByVariant(db: D1Database, ids: number[]) {
  const out = new Map<number, Item>();
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const rows = (await db.prepare(`SELECT * FROM items WHERE katana_variant_id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all<Item>()).results;
    for (const r of rows) out.set(r.katana_variant_id, r);
  }
  return out;
}

const statusPill = (s: string) =>
  s === 'IN_PROGRESS' ? <span class="pill blue">In progress</span> : s === 'BLOCKED' ? <span class="pill red">Blocked</span> : <span class="pill orange">Not started</span>;

// ---------- Jobs: open make orders from Katana ----------

operatorRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  if (!key)
    return c.html(
      <OpShell title="Jobs" name={user.name}>
        <p class="msg">This app can’t reach Katana yet, so there are no jobs to show.</p>
      </OpShell>,
    );
  let mos: MO[] = [];
  try {
    const [a, b] = await Promise.all([
      katanaGet<MO>(key, '/manufacturing_orders?status=IN_PROGRESS&limit=100'),
      katanaGet<MO>(key, '/manufacturing_orders?status=NOT_STARTED&limit=100'),
    ]);
    mos = [...a.data, ...b.data];
  } catch (e) {
    return c.html(
      <OpShell title="Jobs" name={user.name}>
        <p class="msg">Couldn't read jobs from Katana: {(e as Error).message}</p>
      </OpShell>,
    );
  }
  mos.sort((x, y) => (x.status === 'IN_PROGRESS' ? 0 : 1) - (y.status === 'IN_PROGRESS' ? 0 : 1) || (x.production_deadline_date ?? '9').localeCompare(y.production_deadline_date ?? '9'));
  const items = await itemsByVariant(c.env.DB, [...new Set(mos.map((m) => m.variant_id))]);
  return c.html(
    <OpShell title="Jobs" name={user.name}>
      <div>
        <h1>Jobs</h1>
        <p class="sub">Open make orders from Katana. In progress first, then by deadline. Tap a job to see its recipe.</p>
      </div>
      {mos.length ? (
        <div class="jobs">
          {mos.map((m) => {
            const it = items.get(m.variant_id);
            return (
              <a class="job" href={`/op/mo/${m.id}`}>
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
                  <span class="n">{it?.name ?? 'Item not copied yet'}</span>
                  {statusPill(m.status)}
                </div>
                <div class="q">
                  {fmtNum(Number(m.planned_quantity) || 0, 2)} {it?.uom ?? ''}
                </div>
                <div class="m">
                  {m.order_no}
                  {m.production_deadline_date ? ` · due ${fmtWhen(m.production_deadline_date)}` : ''}
                </div>
              </a>
            );
          })}
        </div>
      ) : (
        <p class="muted">No open make orders in Katana.</p>
      )}
    </OpShell>,
  );
});

// ---------- One job: the recipe in kitchen units ----------

operatorRoutes.get('/mo/:id{[0-9]+}', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const id = c.req.param('id');
  if (!key) return c.redirect('/op');
  let mo: MO;
  let rows: RecipeRow[];
  try {
    const res = await fetch(`https://api.katanamrp.com/v1/manufacturing_orders/${id}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
    if (!res.ok) throw new Error(res.status === 404 ? 'That make order no longer exists.' : `Katana answered ${res.status}.`);
    mo = (await res.json()) as MO;
    rows = (await katanaGet<RecipeRow>(key, `/manufacturing_order_recipe_rows?manufacturing_order_id=${id}&limit=250`)).data;
  } catch (e) {
    return c.html(
      <OpShell title="Job" name={user.name}>
        <a class="back" href="/op">
          ← All jobs
        </a>
        <p class="msg">Couldn't read this job from Katana: {(e as Error).message}</p>
      </OpShell>,
    );
  }
  const items = await itemsByVariant(c.env.DB, [mo.variant_id, ...rows.map((r) => r.variant_id)]);
  const product = items.get(mo.variant_id);
  const qty = Number(mo.planned_quantity) || 0; // Katana sends some numbers as strings
  const lines: { name: string; base: string; perUnit: number; total: number; units: Unit[]; notes: string | null }[] = [];
  for (const r of rows) {
    const it = items.get(r.variant_id);
    const base = it?.uom || '';
    const units = it ? (await loadUnits(c.env.DB, it)).filter((u) => u.show_operators || u.is_default).map((u) => ({ ...u, factor: Number(u.factor) || 1 })) : [];
    const per = Number(r.planned_quantity_per_unit) || 0;
    lines.push({ name: it?.name ?? `Katana item ${r.variant_id}`, base, perUnit: per, total: per * qty, units, notes: r.notes });
  }
  const pu = product?.uom || 'pcs';
  return c.html(
    <OpShell title={product?.name ?? 'Job'} name={user.name}>
      <a class="back" href="/op">
        ← All jobs
      </a>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div>
          <h1 class="big">{product?.name ?? 'Item not copied yet'}</h1>
          <p class="sub">
            {mo.order_no}
            {mo.production_deadline_date ? ` · due ${fmtWhen(mo.production_deadline_date)}` : ''}
          </p>
        </div>
        <div style="text-align:right">
          <div class="big">
            {fmtNum(qty, 2)} {pu}
          </div>
          {statusPill(mo.status)}
        </div>
      </div>
      {mo.additional_info && <p class="card card-b" style="margin:0;white-space:pre-wrap">{mo.additional_info}</p>}
      <section class="card" style="overflow:hidden">
        <div class="card-h">
          <h2 style="flex:1">Recipe</h2>
          <span class="muted">Tap a unit to switch. Small text is the Katana amount.</span>
        </div>
        {lines.length ? (
          <table class="rtable">
            <thead>
              <tr>
                <th>Ingredient</th>
                <th style="text-align:right">Per {pu}</th>
                <th style="text-align:right">For this order</th>
                <th>Unit</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const def = l.units.find((u) => u.is_default) ?? l.units[0];
                const f = def?.factor || 1;
                return (
                  <tr data-row={String(i)} data-per={String(l.perUnit)} data-total={String(l.total)}>
                    <td>
                      <div style="font-size:16px">{l.name}</div>
                      {l.notes && <div class="small">{l.notes}</div>}
                    </td>
                    <td style="text-align:right">
                      <div class="amt" style="font-size:17px" data-per-out>
                        {fmtAmt(l.perUnit / f)} {def?.name ?? l.base}
                      </div>
                      <div class="small">
                        {fmtAmt(l.perUnit)} {l.base}
                      </div>
                    </td>
                    <td style="text-align:right">
                      <div class="amt" data-total-out>
                        {fmtAmt(l.total / f)} {def?.name ?? l.base}
                      </div>
                      <div class="small">
                        {fmtAmt(l.total)} {l.base}
                      </div>
                    </td>
                    <td>
                      <div class="ubtns">
                        {l.units.map((u) => (
                          <button type="button" class={u === def ? 'on' : ''} data-f={String(u.factor)} data-u={u.name}>
                            {u.name}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p class="card-b muted">This make order has no recipe rows in Katana.</p>
        )}
      </section>
      <p class="muted">Next step: start and pause the job, and close it in Katana with "Done as recipe".</p>
      <script
        dangerouslySetInnerHTML={{
          __html: `
const fmt=n=>{const a=Math.abs(n);return a>=10?n.toLocaleString('en-GB',{maximumFractionDigits:1}):a>=1?n.toLocaleString('en-GB',{maximumFractionDigits:2}):String(Number(n.toPrecision(3)))};
document.querySelectorAll('tr[data-row]').forEach(tr=>{tr.querySelectorAll('.ubtns button').forEach(b=>b.addEventListener('click',()=>{
  const f=Number(b.dataset.f)||1,u=b.dataset.u;
  tr.querySelector('[data-per-out]').textContent=fmt(Number(tr.dataset.per)/f)+' '+u;
  tr.querySelector('[data-total-out]').textContent=fmt(Number(tr.dataset.total)/f)+' '+u;
  tr.querySelectorAll('.ubtns button').forEach(x=>x.classList.toggle('on',x===b));
}))});`,
        }}
      />
    </OpShell>,
  );
});
