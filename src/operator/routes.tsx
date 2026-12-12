// Operator app: a separate, tablet-first app for the kitchen floor. Own look (no office sidebar), big touch targets.
// Lives in this repo and shares the database and PIN login. Reads make orders from Katana and units from this platform.
// Reference design: design/operator-app/Operator.dc.html. This first step is read-only: no writes to Katana yet.

import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { Doc } from '../shared/layout';
import type { AppEnv } from '../shared/types';
import { Flash, fmtNum, fmtWhen, withMsg } from '../modules/production/common';
import { audit } from '../shared/auth';
import { cachedKatana, dropKatanaCache, katanaGet } from '../modules/production/katana';
import type { Item } from '../modules/production/items';
import { bestUnit, loadUnits, withSmallMetric, type Unit } from '../modules/production/units';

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
.seg{display:flex;gap:0;border:1px solid var(--field);border-radius:8px;overflow:hidden;width:max-content;max-width:100%}
.seg a{padding:12px 18px;font-size:15px;color:var(--ink);text-decoration:none;border-right:1px solid var(--field)}.seg a:last-child{border-right:0}
.seg a.on{background:var(--blue);color:#fff}.seg a:hover{text-decoration:none}
`;

function OpShell(props: { title: string; name: string; office?: boolean; children: Child }) {
  return (
    <Doc title={props.title}>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <header class="opbar">
        <b>KoMeals · Kitchen</b>
        <span class="grow" />
        {props.office && (
          <a href="/" style="color:#d6d9e6">
            ← Back to the main app
          </a>
        )}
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

// ---------- Jobs: open make order operations from Katana ----------
// A job is one operation on a make order (for example "Plate" or "Packaging"); Katana assigns operators per operation.

type OpRow = {
  id: number;
  manufacturing_order_id: number;
  operation_name: string | null;
  status: string;
  rank: number;
  assigned_operators: { operator_id: number; name: string }[];
};
type Operator = { id: number; operator_name: string };

const OPEN_OP = ['NOT_STARTED', 'IN_PROGRESS', 'PAUSED', 'BLOCKED'];

/** Calendar day (YYYY-MM-DD) in London time. */
const londonDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

async function allPages<T>(key: string, path: string, maxPages = 8) {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await katanaGet<T>(key, `${path}${path.includes('?') ? '&' : '?'}limit=250&page=${page}`);
    out.push(...r.data);
    if (!r.more) break;
  }
  return out;
}

/** The Katana operator for this app user: matched by full name, then first name. */
export function operatorFor(ops: Operator[], userName: string) {
  const full = userName.trim().toLowerCase();
  const first = full.split(/\s+/)[0];
  return ops.find((o) => o.operator_name.trim().toLowerCase() === full) ?? ops.find((o) => o.operator_name.trim().toLowerCase() === first) ?? null;
}

const WHEN = [
  { key: 'today', label: 'Due today' },
  { key: 'tomorrow', label: 'Due tomorrow' },
  { key: 'week', label: 'Due this week' },
  { key: 'all', label: 'All open jobs' },
] as const;

operatorRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const when = (WHEN.find((w) => w.key === c.req.query('when'))?.key ?? 'today') as (typeof WHEN)[number]['key'];
  const who = ['me', 'unassigned', 'everyone'].includes(c.req.query('who') ?? '') ? (c.req.query('who') as string) : 'me';
  if (!key)
    return c.html(
      <OpShell title="Jobs" name={user.name} office={user.role !== 'operator'}>
        <p class="msg">This app can’t reach Katana yet, so there are no jobs to show.</p>
      </OpShell>,
    );
  let mos: MO[] = [];
  let rows: OpRow[] = [];
  let ops: Operator[] = [];
  try {
    // One shared snapshot for every tablet, refreshed at most every 90 seconds (Katana allows about 60 requests a minute).
    ({ mos, ops, rows } = await cachedKatana(c.env.DB, 'op_jobs', 90, async () => {
      const mosAll: MO[] = [];
      for (const st of ['IN_PROGRESS', 'NOT_STARTED']) mosAll.push(...(await allPages<MO>(key, `/manufacturing_orders?status=${st}`, 4)));
      const opsList = (await katanaGet<Operator>(key, '/operators?limit=250')).data;
      const rowAll: OpRow[] = [];
      for (const st of OPEN_OP) rowAll.push(...(await allPages<OpRow>(key, `/manufacturing_order_operation_rows?status=${st}`)));
      const open = new Set(mosAll.map((m) => m.id));
      return {
        mos: mosAll.map((m) => ({ id: m.id, status: m.status, order_no: m.order_no, variant_id: m.variant_id, planned_quantity: m.planned_quantity, production_deadline_date: m.production_deadline_date, additional_info: null })),
        ops: opsList.map((o) => ({ id: o.id, operator_name: o.operator_name })),
        rows: rowAll
          .filter((r) => open.has(r.manufacturing_order_id))
          .map((r) => ({ id: r.id, manufacturing_order_id: r.manufacturing_order_id, operation_name: r.operation_name, status: r.status, rank: r.rank, assigned_operators: r.assigned_operators.map((o) => ({ operator_id: o.operator_id, name: o.name })) })),
      };
    }));
  } catch (e) {
    return c.html(
      <OpShell title="Jobs" name={user.name} office={user.role !== 'operator'}>
        <p class="msg">Couldn't read jobs from Katana: {(e as Error).message}</p>
      </OpShell>,
    );
  }
  const me = operatorFor(ops, user.name);
  const moById = new Map(mos.map((m) => [m.id, m]));
  const today = londonDay(new Date());
  const tomorrow = addDays(today, 1);
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  const sunday = addDays(today, dow === 0 ? 0 : 7 - dow);
  const dueOk = (m: MO) => {
    if (when === 'all') return true;
    if (!m.production_deadline_date) return false;
    const d = londonDay(new Date(m.production_deadline_date));
    if (when === 'today') return d <= today; // overdue jobs stay on today's list
    if (when === 'tomorrow') return d === tomorrow;
    return d <= sunday;
  };
  const jobs = rows
    .filter((r) => moById.has(r.manufacturing_order_id))
    .filter((r) =>
      who === 'unassigned' ? r.assigned_operators.length === 0 : who === 'me' ? !!me && r.assigned_operators.some((o) => o.operator_id === me.id) : true,
    )
    .filter((r) => dueOk(moById.get(r.manufacturing_order_id)!))
    .sort((x, y) => {
      const a = moById.get(x.manufacturing_order_id)!;
      const b = moById.get(y.manufacturing_order_id)!;
      return (a.production_deadline_date ?? '9').localeCompare(b.production_deadline_date ?? '9') || a.id - b.id || x.rank - y.rank;
    });
  const items = await itemsByVariant(c.env.DB, [...new Set(jobs.map((j) => moById.get(j.manufacturing_order_id)!.variant_id))]);
  const link = (w: string, h: string) => `/op?when=${w}&who=${h}`;
  const unassignedCount = rows.filter((r) => moById.has(r.manufacturing_order_id) && r.assigned_operators.length === 0 && dueOk(moById.get(r.manufacturing_order_id)!)).length;
  return c.html(
    <OpShell title="Jobs" name={user.name} office={user.role !== 'operator'}>
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <h1 style="flex:1">{who === 'unassigned' ? 'Not assigned' : who === 'everyone' ? 'Everyone’s jobs' : 'My jobs'}</h1>
        <form method="get" action="/op">
          <input type="hidden" name="who" value={who} />
          <select name="when" onchange="this.form.submit()" style="height:44px;font-size:16px" aria-label="Which days">
            {WHEN.map((w) => (
              <option value={w.key} selected={w.key === when}>
                {w.label}
              </option>
            ))}
          </select>
        </form>
      </div>
      <div class="seg">
        <a class={who === 'me' ? 'on' : ''} href={link(when, 'me')}>
          My jobs
        </a>
        <a class={who === 'unassigned' ? 'on' : ''} href={link(when, 'unassigned')}>
          Not assigned{unassignedCount ? ` (${unassignedCount})` : ''}
        </a>
        <a class={who === 'everyone' ? 'on' : ''} href={link(when, 'everyone')}>
          Everyone
        </a>
      </div>
      <Flash msg={c.req.query('msg')} err={c.req.query('err')} />
      {who === 'me' && !me && (
        <p class="msg">
          “{user.name}” isn’t an operator in Katana, so no jobs can be assigned to you. Ask the office to add you in Katana under Settings → Operators,
          using the same name.
        </p>
      )}
      {jobs.length ? (
        <div class="jobs">
          {jobs.map((j) => {
            const m = moById.get(j.manufacturing_order_id)!;
            const it = items.get(m.variant_id);
            const overdue = m.production_deadline_date && londonDay(new Date(m.production_deadline_date)) < today;
            return (
              <a class="job" href={`/op/mo/${m.id}`}>
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
                  <span class="n">{it?.name ?? 'Item not copied yet'}</span>
                  {overdue ? <span class="pill red">Overdue</span> : opPill(j.status)}
                </div>
                <div class="q">
                  {j.operation_name ?? 'Job'} · {fmtNum(Number(m.planned_quantity) || 0, 2)} {it?.uom ?? ''}
                </div>
                <div class="m">
                  {m.order_no}
                  {m.production_deadline_date ? ` · due ${fmtWhen(m.production_deadline_date)}` : ''}
                </div>
                <div class="m">{j.assigned_operators.length ? j.assigned_operators.map((o) => o.name).join(', ') : 'Not assigned'}</div>
              </a>
            );
          })}
        </div>
      ) : (
        <p class="muted" style="font-size:16px">
          No {who === 'unassigned' ? 'unassigned ' : ''}jobs {WHEN.find((w) => w.key === when)!.label.toLowerCase()}.
        </p>
      )}
    </OpShell>,
  );
});

const opPill = (s: string) =>
  s === 'IN_PROGRESS' ? (
    <span class="pill blue">In progress</span>
  ) : s === 'PAUSED' ? (
    <span class="pill orange">Paused</span>
  ) : s === 'BLOCKED' ? (
    <span class="pill red">Blocked</span>
  ) : s === 'COMPLETED' ? (
    <span class="pill green">Done</span>
  ) : (
    <span class="pill orange">Not started</span>
  );

// ---------- Assign a job to me (writes to Katana) ----------
// Only fills an empty assignment: it never takes a job from someone else. Checks Katana before and after, and logs it.

operatorRoutes.post('/op-row/:id{[0-9]+}/assign', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const rowId = c.req.param('id');
  const moId = String((await c.req.parseBody())['mo'] ?? '');
  const back = /^[0-9]+$/.test(moId) ? `/op/mo/${moId}` : '/op';
  if (!key) return c.redirect(back);
  const hdr = { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' };
  try {
    const me = operatorFor((await katanaGet<Operator>(key, '/operators?limit=250')).data, user.name);
    if (!me) return c.redirect(withMsg(back, `“${user.name}” isn’t an operator in Katana yet. Ask the office to add you there.`, false));
    const before = (await katanaGet<OpRow>(key, `/manufacturing_order_operation_rows?ids=${rowId}`)).data[0];
    if (!before) return c.redirect(withMsg(back, 'That job no longer exists in Katana.', false));
    if (before.assigned_operators.length)
      return c.redirect(withMsg(back, `Already assigned to ${before.assigned_operators.map((o) => o.name).join(', ')}.`, false));
    const res = await fetch(`https://api.katanamrp.com/v1/manufacturing_order_operation_rows/${rowId}`, {
      method: 'PATCH',
      headers: hdr,
      body: JSON.stringify({ assigned_operators: [{ operator_id: me.id }] }),
    });
    if (!res.ok) throw new Error(`Katana answered ${res.status}.`);
    const after = (await katanaGet<OpRow>(key, `/manufacturing_order_operation_rows?ids=${rowId}`)).data[0];
    const ok = !!after?.assigned_operators.some((o) => o.operator_id === me.id);
    await dropKatanaCache(c.env.DB, 'op_jobs');
    await audit(c.env.DB, user.id, 'katana_operation', rowId, 'assign', { mo: before.manufacturing_order_id, operation: before.operation_name, operator: me.operator_name, verified: ok });
    return c.redirect(ok ? withMsg(back, `${before.operation_name ?? 'Job'} is now assigned to you in Katana.`) : withMsg(back, 'Katana accepted the change but doesn’t show it yet. Check again in a minute.', false));
  } catch (e) {
    return c.redirect(withMsg(back, `Couldn't assign in Katana: ${(e as Error).message}`, false));
  }
});

// ---------- One job: the recipe in kitchen units ----------

operatorRoutes.get('/mo/:id{[0-9]+}', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const id = c.req.param('id');
  if (!key) return c.redirect('/op');
  let mo: MO;
  let rows: RecipeRow[];
  let opRows: OpRow[] = [];
  let operators: Operator[] = [];
  try {
    const res = await fetch(`https://api.katanamrp.com/v1/manufacturing_orders/${id}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
    if (!res.ok) throw new Error(res.status === 404 ? 'That make order no longer exists.' : `Katana answered ${res.status}.`);
    mo = (await res.json()) as MO;
    rows = (await katanaGet<RecipeRow>(key, `/manufacturing_order_recipe_rows?manufacturing_order_id=${id}&limit=250`)).data;
    [opRows, operators] = await Promise.all([
      katanaGet<OpRow>(key, `/manufacturing_order_operation_rows?manufacturing_order_id=${id}&limit=100`).then((r) => r.data),
      katanaGet<Operator>(key, '/operators?limit=250').then((r) => r.data),
    ]);
  } catch (e) {
    return c.html(
      <OpShell title="Job" name={user.name} office={user.role !== 'operator'}>
        <a class="back" href="/op">
          ← All jobs
        </a>
        <p class="msg">Couldn't read this job from Katana: {(e as Error).message}</p>
      </OpShell>,
    );
  }
  const me = operatorFor(operators, user.name);
  const items = await itemsByVariant(c.env.DB, [mo.variant_id, ...rows.map((r) => r.variant_id)]);
  const product = items.get(mo.variant_id);
  const qty = Number(mo.planned_quantity) || 0; // Katana sends some numbers as strings
  const lines: { name: string; base: string; perUnit: number; total: number; units: Unit[]; mode: string; notes: string | null }[] = [];
  for (const r of rows) {
    const it = items.get(r.variant_id);
    const base = it?.uom || '';
    const units = it ? withSmallMetric(await loadUnits(c.env.DB, it), base).filter((u) => u.show_operators || u.is_default).map((u) => ({ ...u, factor: Number(u.factor) || 1 })) : [];
    const per = Number(r.planned_quantity_per_unit) || 0;
    lines.push({ name: it?.name ?? `Katana item ${r.variant_id}`, base, perUnit: per, total: per * qty, units, mode: it?.unit_mode ?? 'auto', notes: r.notes });
  }
  const pu = product?.uom || 'pcs';
  return c.html(
    <OpShell title={product?.name ?? 'Job'} name={user.name} office={user.role !== 'operator'}>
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
      <Flash msg={c.req.query('msg')} err={c.req.query('err')} />
      <section class="card" style="overflow:hidden">
        <div class="card-h">
          <h2 style="flex:1">Jobs on this order</h2>
        </div>
        {opRows.length ? (
          <table class="rtable">
            <tbody>
              {opRows
                .sort((a, b) => a.rank - b.rank)
                .map((r) => (
                  <tr>
                    <td style="font-size:16px">{r.operation_name ?? 'Job'}</td>
                    <td>{opPill(r.status)}</td>
                    <td>{r.assigned_operators.length ? r.assigned_operators.map((o) => o.name).join(', ') : <span class="muted">Not assigned</span>}</td>
                    <td style="text-align:right">
                      {!r.assigned_operators.length && r.status !== 'COMPLETED' && me && (
                        <form method="post" action={`/op/op-row/${r.id}/assign`}>
                          <input type="hidden" name="mo" value={String(mo.id)} />
                          <button class="btn" type="submit" style="height:44px;font-size:15px">
                            Assign to me
                          </button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : (
          <p class="card-b muted">No jobs (operations) on this order in Katana.</p>
        )}
        {!me && <p class="card-b muted" style="border-top:1px solid var(--line)">“{user.name}” isn’t an operator in Katana, so “Assign to me” isn’t available.</p>}
      </section>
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
                const pu1 = bestUnit(l.perUnit, l.units, l.mode);
                const tu = bestUnit(l.total, l.units, l.mode);
                const fp = pu1?.factor || 1;
                const ft = tu?.factor || 1;
                return (
                  <tr data-row={String(i)} data-per={String(l.perUnit)} data-total={String(l.total)}>
                    <td>
                      <div style="font-size:16px">{l.name}</div>
                      {l.notes && <div class="small">{l.notes}</div>}
                    </td>
                    <td style="text-align:right">
                      <div class="amt" style="font-size:17px" data-per-out>
                        {fmtAmt(l.perUnit / fp)} {pu1?.name ?? l.base}
                      </div>
                      <div class="small">
                        {fmtAmt(l.perUnit)} {l.base}
                      </div>
                    </td>
                    <td style="text-align:right">
                      <div class="amt" data-total-out>
                        {fmtAmt(l.total / ft)} {tu?.name ?? l.base}
                      </div>
                      <div class="small">
                        {fmtAmt(l.total)} {l.base}
                      </div>
                    </td>
                    <td>
                      <div class="ubtns">
                        {l.units.map((u) => (
                          <button type="button" class={u === tu ? 'on' : ''} data-f={String(u.factor)} data-u={u.name}>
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
