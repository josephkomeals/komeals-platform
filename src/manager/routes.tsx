// Managers app (31 Dec 2026, Joseph's brief): one page with a toggle on top.
//   Jobs  – Katana make order steps. "Unassigned" or "All" (with status). Tick several and assign them in one go.
//   QC    – every finished final dish needs a QC check: 3 photos (product, on the scale, label), taste rating, approval stamp.
//   Tasks – tasks set for managers (by Joseph or another manager), with comments.
// Katana use is kept low: the job list reuses the Kitchen app's shared copy (op_jobs, refreshed at most every 45 s),
// finished orders are read once every 5 minutes for everyone, and assigning sends one change per step and nothing else.

import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import type { AppEnv, User } from '../shared/types';
import { Shell } from '../shared/layout';
import { audit } from '../shared/auth';
import { Flash, fmtWhen, withMsg } from '../modules/production/common';
import { addDays, allPages, cachedKatanaMeta, dropKatanaCache, londonDay } from '../modules/production/katana';
import { closeMakeOrder, operatorsCached } from '../operator/steps';
import { todayBatchCode } from '../operator/batches';
import { DiffList, recipeDiffs, recipeRoutes } from './recipes';
import { itemByVariant, loadQuestions, qcConfigRoutes, qcVariants, type Question } from './qc-config';
import { driveConnection, driveRoutes, fetchPhoto, folderLink, photoName, renamePhoto, uploadPhoto } from './drive';

export const managerRoutes = new Hono<AppEnv>();

// Office users only: kitchen staff have the Kitchen app.
managerRoutes.use('*', async (c, next) => {
  if (c.get('user')?.role === 'operator') return c.req.method === 'GET' ? c.redirect('/op') : c.text('Only managers and admins can do this.', 403);
  await next();
});

// ---------- Shared bits ----------

type MO = { id: number; status: string; order_no: string; variant_id: number; planned_quantity: number; production_deadline_date: string | null };
type OpRow = { id: number; manufacturing_order_id: number; operation_name: string | null; status: string; rank: number; assigned_operators: { operator_id: number; name: string }[] };
type Jobs = { mos: MO[]; ops: { id: number; operator_name: string }[]; rows: OpRow[] };

const OPEN_OP = ['NOT_STARTED', 'IN_PROGRESS', 'PAUSED', 'BLOCKED'];

/** The Kitchen app's shared job list (same key and shape as src/operator/routes.tsx), so both apps share one Katana read. */
function loadJobs(db: D1Database, key: string) {
  return cachedKatanaMeta<Jobs>(db, 'op_jobs', 45, async () => {
    const mosAll: MO[] = [];
    for (const st of ['IN_PROGRESS', 'NOT_STARTED']) mosAll.push(...(await allPages<MO>(key, `/manufacturing_orders?status=${st}`, 4)));
    const opsList = await operatorsCached(db, key);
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
  });
}

async function namesByVariant(db: D1Database, ids: number[]) {
  const out = new Map<number, string>();
  const uniq = [...new Set(ids)];
  for (let i = 0; i < uniq.length; i += 80) {
    const chunk = uniq.slice(i, i + 80);
    const rows = (await db.prepare(`SELECT katana_variant_id, name FROM items WHERE katana_variant_id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all<{ katana_variant_id: number; name: string }>()).results;
    for (const r of rows) out.set(r.katana_variant_id, r.name);
  }
  return out;
}

/** True when the managers-app database update has been applied. */
async function ready(db: D1Database) {
  try {
    await db.prepare('SELECT 1 FROM mgr_tasks LIMIT 1').first();
    return true;
  } catch {
    return false;
  }
}

const css = `
.mtop{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:16px}
.seg{display:inline-flex;border:1px solid var(--field);border-radius:8px;overflow:hidden;background:#fff}
.seg a{padding:7px 16px;color:var(--ink);text-decoration:none;font-weight:500;border-right:1px solid var(--field)}
.seg a:last-child{border-right:0}.seg a:hover{background:#f5f5f8}.seg a.on{background:var(--blue);color:#fff}
.seg.small a{padding:5px 12px;font-weight:400;font-size:13px}
.count{display:inline-block;min-width:18px;padding:0 5px;margin-left:6px;border-radius:9px;background:#00000014;font-size:11.5px;text-align:center}
.seg a.on .count{background:#ffffff33}
.bulk{position:sticky;bottom:0;display:flex;gap:10px;align-items:center;padding:12px 16px;background:#fff;border-top:1px solid var(--line);box-shadow:0 -2px 6px #0000000d}
.btn{white-space:nowrap}
.rowpick{width:18px;height:18px;margin:0;vertical-align:middle}
tr.sel td{background:#eef4fe}
.qcgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.qcph{border:1px dashed var(--field);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;align-items:flex-start;background:#fff}
.qcph img{width:100%;height:180px;object-fit:cover;border-radius:6px;background:#f3f4f7}
.qcph .empty{width:100%;height:180px;border-radius:6px;background:#f7f8fa;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:13px}
.stars{display:inline-flex;gap:6px}.stars label{cursor:pointer}.stars input{position:absolute;opacity:0}
.stars span{display:inline-flex;width:40px;height:40px;align-items:center;justify-content:center;border:1px solid var(--field);border-radius:8px;font-size:16px;background:#fff}
.stars input:checked+span{background:var(--blue);border-color:var(--blue);color:#fff}
.stamp{display:inline-block;border:3px solid currentColor;border-radius:8px;padding:6px 14px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;transform:rotate(-4deg)}
.stamp.ok{color:var(--green)}.stamp.no{color:var(--red)}
.comments{display:flex;flex-direction:column;gap:10px}
.cmt{background:#f7f8fa;border-radius:6px;padding:10px 12px}.cmt .w{font-size:12px;color:var(--muted);margin-bottom:3px}
textarea{height:auto;padding:8px 10px;min-height:70px;width:100%}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media (max-width:900px){.qcgrid,.grid2{grid-template-columns:1fr}}
`;

export function Page(props: { title: string; user: User; env: string; tab: 'jobs' | 'qc' | 'tasks'; counts?: Partial<Record<'jobs' | 'qc' | 'tasks', number>>; msg?: string; err?: string; children: Child }) {
  const t = (k: 'jobs' | 'qc' | 'tasks', label: string, href: string) => (
    <a class={props.tab === k ? 'on' : ''} href={href}>
      {label}
      {props.counts?.[k] ? <span class="count">{props.counts[k]}</span> : null}
    </a>
  );
  return (
    <Shell title={props.title} path={`/manager/${props.tab}`} user={props.user} env={props.env}>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <div class="mtop">
        <h1 style="margin:0">Managers</h1>
        <div class="seg" role="tablist">
          {t('jobs', 'Jobs', '/manager/jobs')}
          {t('qc', 'QC', '/manager/qc')}
          {t('tasks', 'Tasks', '/manager/tasks')}
        </div>
      </div>
      <Flash msg={props.msg} err={props.err} />
      {props.children}
    </Shell>
  );
}

function NotReady(props: { user: User; env: string; tab: 'jobs' | 'qc' | 'tasks' }) {
  return (
    <Page title="Managers" user={props.user} env={props.env} tab={props.tab}>
      <div class="card card-b">
        This page needs a database update first. An admin can apply it under <a href="/settings/database">Settings → Database</a>.
      </div>
    </Page>
  );
}

/** Open counts for the toggle badges: all from our own database, no Katana reads. */
async function counts(db: D1Database, user: User) {
  const tasks = await db.prepare("SELECT COUNT(*) AS n FROM mgr_tasks WHERE status = 'open' AND assigned_to = ?").bind(user.id).first<{ n: number }>();
  const diffs = await recipeDiffs(db, 'open').catch(() => []); // before the update is applied there's no reviews table
  return { tasks: (tasks?.n ?? 0) + diffs.length, mine: tasks?.n ?? 0, diffs };
}

managerRoutes.get('/', (c) => c.redirect('/manager/jobs'));
managerRoutes.route('/', driveRoutes);
managerRoutes.route('/', recipeRoutes);
managerRoutes.route('/', qcConfigRoutes);

// ---------- Jobs: unassigned / all, tick several, assign ----------

const WHEN = [
  { key: 'today', label: 'Due today' },
  { key: 'week', label: 'This week' },
  { key: 'all', label: 'All open' },
] as const;

const statusPill = (s: string) =>
  s === 'IN_PROGRESS' ? <span class="pill blue">In progress</span> : s === 'PAUSED' ? <span class="pill orange">Paused</span> : s === 'BLOCKED' ? <span class="pill red">Blocked</span> : <span class="pill">Not started</span>;

managerRoutes.get('/jobs', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const show = c.req.query('show') === 'all' ? 'all' : 'unassigned';
  const when = (WHEN.find((w) => w.key === c.req.query('when'))?.key ?? 'week') as (typeof WHEN)[number]['key'];
  const cnt = (await ready(c.env.DB)) ? await counts(c.env.DB, user) : {};
  if (!key)
    return c.html(
      <Page title="Jobs" user={user} env={c.env.APP_ENV} tab="jobs" counts={cnt}>
        <div class="card card-b">This app can’t reach Katana yet (no API key), so there are no jobs to show.</div>
      </Page>,
    );
  let jobs: Jobs;
  let staleAt: string | null = null;
  let fetchedAt = '';
  try {
    const got = await loadJobs(c.env.DB, key);
    jobs = got.value;
    staleAt = got.stale ? got.fetchedAt : null;
    fetchedAt = got.fetchedAt;
  } catch (e) {
    return c.html(
      <Page title="Jobs" user={user} env={c.env.APP_ENV} tab="jobs" counts={cnt}>
        <div class="card card-b">Couldn't read jobs from Katana: {(e as Error).message}</div>
      </Page>,
    );
  }
  const moById = new Map(jobs.mos.map((m) => [m.id, m]));
  const today = londonDay(new Date());
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const sunday = addDays(today, dow === 0 ? 0 : 7 - dow);
  const dueOk = (m: MO) => {
    if (when === 'all') return true;
    if (!m.production_deadline_date) return false;
    const d = londonDay(new Date(m.production_deadline_date));
    return when === 'today' ? d <= today : d <= sunday;
  };
  const inRange = jobs.rows.filter((r) => moById.has(r.manufacturing_order_id) && dueOk(moById.get(r.manufacturing_order_id)!));
  const unassigned = inRange.filter((r) => r.assigned_operators.length === 0);
  const list = (show === 'all' ? inRange : unassigned).sort((a, b) => {
    const ma = moById.get(a.manufacturing_order_id)!;
    const mb = moById.get(b.manufacturing_order_id)!;
    return (ma.production_deadline_date ?? '9').localeCompare(mb.production_deadline_date ?? '9') || ma.order_no.localeCompare(mb.order_no) || a.rank - b.rank;
  });
  const names = await namesByVariant(c.env.DB, list.map((r) => moById.get(r.manufacturing_order_id)!.variant_id));
  const ops = [...jobs.ops].sort((a, b) => a.operator_name.localeCompare(b.operator_name));
  const qs = (o: Record<string, string>) => `/manager/jobs?${new URLSearchParams({ show, when, ...o }).toString()}`;
  const back = qs({});
  return c.html(
    <Page title="Jobs" user={user} env={c.env.APP_ENV} tab="jobs" counts={{ ...cnt, jobs: unassigned.length }} msg={c.req.query('msg')} err={c.req.query('err')}>
      <div class="mtop">
        <div class="seg small">
          <a class={show === 'unassigned' ? 'on' : ''} href={qs({ show: 'unassigned' })}>
            Unassigned<span class="count">{unassigned.length}</span>
          </a>
          <a class={show === 'all' ? 'on' : ''} href={qs({ show: 'all' })}>
            All with status<span class="count">{inRange.length}</span>
          </a>
        </div>
        <div class="seg small">
          {WHEN.map((w) => (
            <a class={when === w.key ? 'on' : ''} href={qs({ when: w.key })}>
              {w.label}
            </a>
          ))}
        </div>
        <span class="muted" style="margin-left:auto;font-size:12.5px">
          {staleAt ? <span class="pill orange">Katana busy, list from {fmtWhen(staleAt)}</span> : <>From Katana at {fmtWhen(fetchedAt)}</>}
        </span>
      </div>
      <form method="post" action="/manager/jobs/assign" class="card" id="jobs">
        <input type="hidden" name="back" value={back} />
        {list.length === 0 ? (
          <div class="card-b muted">{show === 'unassigned' ? 'Nothing unassigned in this range. Nice.' : 'No open jobs in this range.'}</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th style="width:36px">
                  <input type="checkbox" class="rowpick" id="pickall" aria-label="Select all" />
                </th>
                <th>Due</th>
                <th>Order</th>
                <th>Dish</th>
                <th>Step</th>
                <th>Status</th>
                <th>Assigned to</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const m = moById.get(r.manufacturing_order_id)!;
                const due = m.production_deadline_date ? londonDay(new Date(m.production_deadline_date)) : null;
                return (
                  <tr>
                    <td>
                      <input type="checkbox" class="rowpick" name="row" value={String(r.id)} aria-label={`Select ${r.operation_name ?? 'job'} on ${m.order_no}`} />
                    </td>
                    <td>{due ? <span class={due < today ? 'minus' : ''}>{new Date(`${due}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</span> : <span class="muted">—</span>}</td>
                    <td>{m.order_no}</td>
                    <td>{names.get(m.variant_id) ?? <span class="muted">Item {m.variant_id}</span>}</td>
                    <td>{r.operation_name ?? 'Job'}</td>
                    <td>{statusPill(r.status)}</td>
                    <td>{r.assigned_operators.length ? r.assigned_operators.map((o) => o.name).join(', ') : <span class="pill orange">Unassigned</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {list.length > 0 && (
          <div class="bulk">
            <span id="nsel" class="muted">
              Tick jobs to assign
            </span>
            <select name="operator" required aria-label="Assign to">
              <option value="">Assign to…</option>
              {ops.map((o) => (
                <option value={String(o.id)}>{o.operator_name}</option>
              ))}
            </select>
            <button class="btn" type="submit" id="assignbtn" disabled>
              Assign
            </button>
            <span class="muted" style="font-size:12px">
              Up to 25 at a time. Replaces whoever is assigned now.
            </span>
          </div>
        )}
      </form>
      <script
        dangerouslySetInnerHTML={{
          __html: `(()=>{const f=document.getElementById('jobs');if(!f)return;const all=document.getElementById('pickall'),n=document.getElementById('nsel'),b=document.getElementById('assignbtn');
const boxes=()=>[...f.querySelectorAll('input[name=row]')];
const upd=()=>{const k=boxes().filter(x=>x.checked);boxes().forEach(x=>x.closest('tr').classList.toggle('sel',x.checked));if(n)n.textContent=k.length?k.length+' selected':'Tick jobs to assign';if(b)b.disabled=!k.length||k.length>25;};
f.addEventListener('change',e=>{if(e.target===all)boxes().forEach(x=>x.checked=all.checked);upd();});
f.addEventListener('click',e=>{const tr=e.target.closest('tbody tr');if(!tr||e.target.closest('input,a,select,button'))return;const x=tr.querySelector('input[name=row]');if(x){x.checked=!x.checked;upd();}});
f.addEventListener('submit',()=>{if(b){b.disabled=true;b.textContent='Assigning…';}});upd();})();`,
        }}
      />
    </Page>,
  );
});

managerRoutes.post('/jobs/assign', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const f = await c.req.parseBody({ all: true });
  const backRaw = String(f['back'] ?? '');
  const back = backRaw.startsWith('/manager/jobs') ? backRaw : '/manager/jobs';
  const ids = ([] as unknown[]).concat(f['row'] ?? []).map(String).filter((s) => /^[0-9]+$/.test(s));
  const opId = Number(f['operator']);
  if (!key) return c.redirect(withMsg(back, 'No Katana API key set.', false));
  if (!ids.length) return c.redirect(withMsg(back, 'Tick at least one job first.', false));
  if (ids.length > 25) return c.redirect(withMsg(back, 'Assign up to 25 jobs at a time, so Katana doesn’t get too many requests at once.', false));
  const ops = await operatorsCached(c.env.DB, key);
  const op = ops.find((o) => o.id === opId);
  if (!op) return c.redirect(withMsg(back, 'Pick who to assign them to.', false));

  // One change per step; Katana's answer shows the new assignment, so no extra reads are needed.
  const done: number[] = [];
  const failed: string[] = [];
  for (const id of ids) {
    try {
      const res = await fetch(`https://api.katanamrp.com/v1/manufacturing_order_operation_rows/${id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ assigned_operators: [{ operator_id: op.id }] }),
      });
      if (res.status === 429) {
        failed.push(`${ids.length - done.length - failed.length} not sent (Katana busy, try those again in a minute)`);
        break;
      }
      if (!res.ok) throw new Error(`Katana answered ${res.status}`);
      const after = (await res.json().catch(() => null)) as OpRow | null;
      if (after?.assigned_operators && !after.assigned_operators.some((o) => o.operator_id === op.id)) throw new Error('Katana did not keep the change');
      done.push(Number(id));
      await audit(c.env.DB, user.id, 'katana_operation', id, 'assign', { operator: op.operator_name, by: 'managers app', mo: after?.manufacturing_order_id, operation: after?.operation_name });
    } catch (e) {
      failed.push(`step ${id}: ${(e as Error).message}`);
    }
  }

  // Patch the shared job list in place (not its ':refreshing' lock row) so the change shows at once without a reload from Katana.
  if (done.length) {
    try {
      const row = await c.env.DB.prepare("SELECT body FROM katana_cache WHERE key = 'op_jobs'").first<{ body: string }>();
      if (row) {
        const j = JSON.parse(row.body) as Jobs;
        const set = new Set(done);
        for (const r of j.rows) if (set.has(r.id)) r.assigned_operators = [{ operator_id: op.id, name: op.operator_name }];
        await c.env.DB.prepare("UPDATE katana_cache SET body = ? WHERE key = 'op_jobs'").bind(JSON.stringify(j)).run();
      }
    } catch {
      /* the list reloads from Katana within 45 s anyway */
    }
  }
  if (failed.length) return c.redirect(withMsg(back, `Assigned ${done.length} to ${op.operator_name}. Not done: ${failed.join('; ')}.`, false));
  return c.redirect(withMsg(back, `Assigned ${done.length} job${done.length === 1 ? '' : 's'} to ${op.operator_name} in Katana.`));
});

// ---------- QC: every finished final dish gets checked ----------
// Final dish = a make order linked to a sales order (sub-recipe orders aren't). "Show all finished" lifts that filter.

type DoneMO = { id: number; order_no: string; variant_id: number; done_date: string | null; is_linked_to_sales_order: boolean; actual_quantity: number | null };
type QC = { id: number; katana_mo_id: number; order_no: string | null; product_name: string | null; taste_rating: number | null; batch_code: string | null; expiry_date: string | null; made_qty: number | null; item_id?: number | null; result: 'draft' | 'approved' | 'rejected'; checked_by: number | null; checked_at: string | null; checker?: string | null };

/** Orders finished in the last 7 days: one Katana read every 5 minutes, shared by everyone. */
const doneMos = (db: D1Database, key: string) =>
  cachedKatanaMeta<DoneMO[]>(db, 'mgr_done_mos', 300, async () => {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
    const all = await allPages<DoneMO & Record<string, unknown>>(key, `/manufacturing_orders?status=DONE&updated_at_min=${since}`, 3);
    return all.map((m) => ({ id: m.id, order_no: m.order_no, variant_id: m.variant_id, done_date: m.done_date, is_linked_to_sales_order: !!m.is_linked_to_sales_order, actual_quantity: m.actual_quantity }));
  });

/** Final dishes the kitchen has sent to QC (Kitchen app's op_pending_close), not closed yet. Our database only. */
type Pending = { katana_mo_id: number; order_no: string | null; operator_name: string | null; created_at: string; form_json: string };
async function pendingQc(db: D1Database): Promise<Pending[]> {
  try {
    return (await db.prepare('SELECT katana_mo_id, order_no, operator_name, created_at, form_json FROM op_pending_close WHERE closed_at IS NULL ORDER BY created_at').all<Pending>()).results;
  } catch {
    return []; // Kitchen app's update 0024 not applied yet
  }
}

/** Open orders from the shared job list copy (no Katana read when it's fresh). */
async function openMoInfo(env: AppEnv['Bindings']) {
  if (!env.KATANA_API_KEY) return new Map<number, MO>();
  const got = await loadJobs(env.DB, env.KATANA_API_KEY).catch(() => null);
  return new Map((got?.value.mos ?? []).map((m) => [m.id, m]));
}

const qcPill = (q?: QC | null) =>
  !q ? <span class="pill orange">To check</span> : q.result === 'approved' ? <span class="pill green">Approved</span> : q.result === 'rejected' ? <span class="pill red">Rejected</span> : <span class="pill orange">Started</span>;

managerRoutes.get('/qc', async (c) => {
  const user = c.get('user')!;
  if (!(await ready(c.env.DB))) return c.html(<NotReady user={user} env={c.env.APP_ENV} tab="qc" />);
  const key = c.env.KATANA_API_KEY;
  const cnt = await counts(c.env.DB, user);
  const showAll = c.req.query('all') === '1';
  const filter = ['todo', 'done'].includes(c.req.query('f') ?? '') ? c.req.query('f')! : 'todo';
  if (!key)
    return c.html(
      <Page title="QC" user={user} env={c.env.APP_ENV} tab="qc" counts={cnt}>
        <div class="card card-b">No Katana API key, so finished orders can’t be listed.</div>
      </Page>,
    );
  let mos: DoneMO[] = [];
  let staleAt: string | null = null;
  try {
    const got = await doneMos(c.env.DB, key);
    mos = got.value;
    staleAt = got.stale ? got.fetchedAt : null;
  } catch (e) {
    return c.html(
      <Page title="QC" user={user} env={c.env.APP_ENV} tab="qc" counts={cnt}>
        <div class="card card-b">Couldn't read finished orders from Katana: {(e as Error).message}</div>
      </Page>,
    );
  }
  const qcOn = await qcVariants(c.env.DB); // items with Quality check switched on (null before the update)
  const finals = mos.filter((m) => showAll || (qcOn ? qcOn.has(m.variant_id) : m.is_linked_to_sales_order));
  const pending = await pendingQc(c.env.DB);
  const openMos = pending.length ? await openMoInfo(c.env) : new Map<number, MO>();
  const pendNames = await namesByVariant(c.env.DB, pending.map((p) => openMos.get(p.katana_mo_id)?.variant_id ?? 0).filter(Boolean));
  const qcs = new Map(
    (await c.env.DB.prepare('SELECT q.*, u.name AS checker FROM qc_checks q LEFT JOIN users u ON u.id = q.checked_by ORDER BY q.id DESC LIMIT 500').all<QC>()).results.map((q) => [q.katana_mo_id, q]),
  );
  const names = await namesByVariant(c.env.DB, finals.map((m) => m.variant_id));
  const todo = finals.filter((m) => !qcs.get(m.id) || qcs.get(m.id)!.result === 'draft');
  const list = (filter === 'todo' ? todo : finals.filter((m) => !todo.includes(m))).sort((a, b) => (b.done_date ?? '').localeCompare(a.done_date ?? ''));
  const qs = (o: { f?: string; all?: boolean }) => `/manager/qc?${new URLSearchParams({ f: o.f ?? filter, ...((o.all ?? showAll) ? { all: '1' } : {}) }).toString()}`;
  return c.html(
    <Page title="QC" user={user} env={c.env.APP_ENV} tab="qc" counts={{ ...cnt, qc: todo.length + pending.length }} msg={c.req.query('msg')} err={c.req.query('err')}>
      <div class="mtop">
        <div class="seg small">
          <a class={filter === 'todo' ? 'on' : ''} href={qs({ f: 'todo' })}>
            To check<span class="count">{todo.length + pending.length}</span>
          </a>
          <a class={filter === 'done' ? 'on' : ''} href={qs({ f: 'done' })}>
            Checked
          </a>
        </div>
        <a class="muted" href={qs({ all: !showAll })} style="font-size:13px">
          {showAll ? 'Only items with Quality check on' : 'Show all finished orders'}
        </a>
        <span class="muted" style="margin-left:auto;font-size:12.5px">
          Finished in the last 7 days{staleAt ? ` · Katana busy, list from ${fmtWhen(staleAt)}` : ''}
        </span>
      </div>
      <DrivePanel user={user} conn={await driveConnection(c.env.DB)} />
      {filter === 'todo' && pending.length > 0 && (
        <div class="card" style="margin-bottom:16px">
          <div class="card-h">
            <h2 class="h3" style="flex:1">
              Ready for QC <span class="count" style="background:var(--orange-soft);color:var(--orange)">{pending.length}</span>
            </h2>
            <span class="muted" style="font-size:12.5px">Sent by the kitchen. Approving closes the order in Katana.</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Sent</th>
                <th>Order</th>
                <th>Dish</th>
                <th>Made by</th>
                <th>QC</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pending.map((p) => {
                const m = openMos.get(p.katana_mo_id);
                const q = qcs.get(p.katana_mo_id);
                return (
                  <tr>
                    <td>{fmtWhen(p.created_at.includes('T') ? p.created_at : `${p.created_at.replace(' ', 'T')}Z`)}</td>
                    <td>{p.order_no ?? m?.order_no ?? `MO ${p.katana_mo_id}`}</td>
                    <td>{(m && pendNames.get(m.variant_id)) ?? '—'}</td>
                    <td>{p.operator_name ?? '—'}</td>
                    <td>{qcPill(q)}</td>
                    <td style="text-align:right">
                      <a class="btn small" href={`/manager/qc/${p.katana_mo_id}`}>
                        Do QC
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div class="card">
        {list.length === 0 ? (
          <div class="card-b muted">{filter === 'todo' ? 'No finished orders waiting for a check.' : 'Nothing checked yet this week.'}</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Finished</th>
                <th>Order</th>
                <th>Dish</th>
                <th>QC</th>
                <th>Taste</th>
                <th>Checked by</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((m) => {
                const q = qcs.get(m.id);
                return (
                  <tr>
                    <td>{m.done_date ? fmtWhen(m.done_date) : '—'}</td>
                    <td>{m.order_no}</td>
                    <td>{names.get(m.variant_id) ?? `Item ${m.variant_id}`}</td>
                    <td>{qcPill(q)}</td>
                    <td>{q?.taste_rating ? `${q.taste_rating} / 5` : '—'}</td>
                    <td>{q?.checker ?? '—'}</td>
                    <td style="text-align:right">
                      <a class={`btn small${q && q.result !== 'draft' ? ' ghost' : ''}`} href={`/manager/qc/${m.id}`}>
                        {q && q.result !== 'draft' ? 'View' : 'Do QC'}
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Page>,
  );
});

function DrivePanel(props: { user: User; conn: Awaited<ReturnType<typeof driveConnection>> }) {
  const link = folderLink(props.conn);
  if (!props.conn && props.user.role !== 'admin') return null;
  return (
    <div class="card card-b" style="display:flex;gap:12px;align-items:center;margin-bottom:14px;font-size:13.5px">
      {props.conn ? (
        <>
          <span class="pill green">Google Drive on</span>
          <span>
            QC photos are saved to {link ? <a href={link} target="_blank" rel="noopener">the KoMeals QC photos folder</a> : 'a KoMeals QC photos folder (made with the first photo)'}
            {props.conn.email ? `, as ${props.conn.email}` : ''}.
          </span>
        </>
      ) : (
        <>
          <span class="pill orange">Google Drive off</span>
          <span>QC photos are kept in the app for now. Connect Drive to save them in a Drive folder, named by batch code.</span>
        </>
      )}
      {props.user.role === 'admin' && (
        <form method="post" action={props.conn ? '/manager/drive/disconnect' : '/manager/drive/connect'} style="margin-left:auto">
          <button class={`btn small${props.conn ? ' ghost' : ''}`} type="submit">
            {props.conn ? 'Disconnect' : 'Connect Google Drive'}
          </button>
        </form>
      )}
    </div>
  );
}

const PHOTO_KINDS = [
  { kind: 'product', label: 'Photo of the dish' },
  { kind: 'scale', label: 'Photo on the scale' },
  { kind: 'label', label: 'Photo of the label' },
] as const;

type Comment = { id: number; body: string; created_at: string; name: string };
const loadComments = async (db: D1Database, entity: 'task' | 'qc' | 'mo', id: number) =>
  (await db.prepare('SELECT c.id, c.body, c.created_at, u.name FROM mgr_comments c JOIN users u ON u.id = c.user_id WHERE c.entity = ? AND c.entity_id = ? ORDER BY c.id').bind(entity, id).all<Comment>()).results;

function Comments(props: { entity: 'task' | 'qc' | 'mo'; id: number; back: string; list: Comment[] }) {
  return (
    <div class="card">
      <div class="card-h">
        <h2 class="h3">Comments</h2>
      </div>
      <div class="card-b comments">
        {props.list.length === 0 && <div class="muted">No comments yet.</div>}
        {props.list.map((cm) => (
          <div class="cmt">
            <div class="w">
              {cm.name} · {fmtWhen(cm.created_at)}
            </div>
            <div style="white-space:pre-wrap">{cm.body}</div>
          </div>
        ))}
        <form method="post" action="/manager/comment" style="display:flex;flex-direction:column;gap:8px">
          <input type="hidden" name="entity" value={props.entity} />
          <input type="hidden" name="id" value={String(props.id)} />
          <input type="hidden" name="back" value={props.back} />
          <textarea name="body" required maxlength={2000} placeholder="Add a comment" aria-label="Comment" />
          <div>
            <button class="btn small" type="submit">
              Add comment
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Which item a QC check is for: from the open order (sent to QC) or the finished-orders list. Our database and caches only. */
async function qcContext(env: AppEnv['Bindings'], moId: number, q: QC | null) {
  let orderNo = q?.order_no ?? null;
  let product = q?.product_name ?? null;
  let itemId = q?.item_id ?? null;
  let madeDefault = '';
  let batchDefault = '';
  let expiryDefault = '';
  const pend = (await pendingQc(env.DB)).find((p) => p.katana_mo_id === moId) ?? null;
  let variant: number | null = null;
  if (pend) {
    const m = (await openMoInfo(env)).get(moId);
    orderNo = orderNo ?? pend.order_no ?? m?.order_no ?? null;
    if (m) {
      variant = m.variant_id;
      madeDefault = String(m.planned_quantity ?? '');
    }
    batchDefault = todayBatchCode();
  } else if (env.KATANA_API_KEY) {
    const m = (await doneMos(env.DB, env.KATANA_API_KEY).catch(() => null))?.value.find((x) => x.id === moId);
    if (m) {
      variant = m.variant_id;
      orderNo = orderNo ?? m.order_no;
      if (m.actual_quantity != null) madeDefault = String(m.actual_quantity);
    }
  }
  if (variant) {
    const it = await itemByVariant(env.DB, variant);
    product = product ?? it?.name ?? `Item ${variant}`;
    itemId = itemId ?? it?.id ?? null;
    if (pend && it?.shelf_life_days != null) expiryDefault = addDays(londonDay(new Date()), it.shelf_life_days);
  }
  const questions = itemId ? await loadQuestions(env.DB, itemId) : [];
  return { orderNo, product, itemId, madeDefault, batchDefault, expiryDefault, pend, questions };
}

type Answer = { id: number; question_id: number; value: string | null; has_photo: number };
/** Latest answer per question (a new answer row is added each time one changes). */
async function latestAnswers(db: D1Database, qcId: number) {
  const rows = (
    await db
      .prepare("SELECT id, question_id, value, (photo_b64 IS NOT NULL AND photo_b64 != '') OR drive_file_id IS NOT NULL AS has_photo FROM qc_answers WHERE qc_id = ? ORDER BY id")
      .bind(qcId)
      .all<Answer>()
      .catch(() => ({ results: [] as Answer[] }))
  ).results;
  return new Map(rows.map((r) => [r.question_id, r]));
}

function QuestionField(props: { q: Question; a?: Answer; locked: boolean }) {
  const { q, a, locked } = props;
  const name = `q_${q.id}`;
  const label = (
    <div style="margin-bottom:6px">
      <strong>{q.label}</strong>
      {q.required ? '' : <span class="muted"> (optional)</span>}
    </div>
  );
  if (q.type === 'photo')
    return (
      <div class="qcph">
        {label}
        {a?.has_photo ? <img src={`/manager/qc/answer-photo/${a.id}`} alt={q.label} data-prev={String(q.id)} /> : <div class="empty" data-prev={String(q.id)}>No photo yet</div>}
        {!locked && (
          <>
            <input type="file" accept="image/*" capture="environment" data-kind={String(q.id)} aria-label={q.label} />
            <input type="hidden" name={`photo_${q.id}`} />
          </>
        )}
      </div>
    );
  const v = a?.value ?? '';
  return (
    <fieldset style="border:0;padding:0;margin:0" disabled={locked}>
      {label}
      {q.type === 'rating' ? (
        <div class="stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <label>
              <input type="radio" name={name} value={String(n)} checked={v === String(n)} />
              <span>{n}</span>
            </label>
          ))}
        </div>
      ) : q.type === 'yesno' ? (
        <div class="stars">
          {['Yes', 'No'].map((o) => (
            <label>
              <input type="radio" name={name} value={o} checked={v === o} />
              <span style="width:64px">{o}</span>
            </label>
          ))}
        </div>
      ) : q.type === 'choice' ? (
        <select name={name} style="min-width:220px">
          <option value="">Pick…</option>
          {(q.options ?? '').split('\n').filter(Boolean).map((o) => (
            <option value={o} selected={v === o}>
              {o}
            </option>
          ))}
        </select>
      ) : q.type === 'number' ? (
        <input type="number" step="any" name={name} value={v} style="width:160px" />
      ) : (
        <textarea name={name} maxlength={2000}>
          {v}
        </textarea>
      )}
    </fieldset>
  );
}

managerRoutes.get('/qc/:mo{[0-9]+}', async (c) => {
  const user = c.get('user')!;
  if (!(await ready(c.env.DB))) return c.html(<NotReady user={user} env={c.env.APP_ENV} tab="qc" />);
  const moId = Number(c.req.param('mo'));
  const q = await c.env.DB.prepare('SELECT q.*, u.name AS checker FROM qc_checks q LEFT JOIN users u ON u.id = q.checked_by WHERE katana_mo_id = ?').bind(moId).first<QC>();
  const { orderNo, product, madeDefault, batchDefault, expiryDefault, pend, questions } = await qcContext(c.env, moId, q);
  const custom = questions.length > 0; // the item's own QC questions; otherwise the standard three photos + taste
  const photos = q && !custom ? (await c.env.DB.prepare('SELECT id, kind FROM qc_photos WHERE qc_id = ? ORDER BY id').bind(q.id).all<{ id: number; kind: string }>()).results : [];
  const latest = new Map(photos.map((p) => [p.kind, p.id])); // last upload of each kind wins
  const answers = q && custom ? await latestAnswers(c.env.DB, q.id) : new Map<number, Answer>();
  const locked = !!q && q.result !== 'draft';
  const back = `/manager/qc/${moId}`;
  const cnt = await counts(c.env.DB, user);
  const photoQs = questions.filter((x) => x.type === 'photo');
  const otherQs = questions.filter((x) => x.type !== 'photo');
  return c.html(
    <Page title={`QC ${orderNo ?? ''}`} user={user} env={c.env.APP_ENV} tab="qc" counts={cnt} msg={c.req.query('msg')} err={c.req.query('err')}>
      <p style="margin:0 0 12px">
        <a href="/manager/qc">← QC list</a>
      </p>
      <div class="card" style="margin-bottom:16px">
        <div class="card-h">
          <h2 class="h3" style="flex:1">
            {product ?? 'Make order'} <span class="muted">· {orderNo ?? `MO ${moId}`}</span>
          </h2>
          {locked && <span class={`stamp ${q!.result === 'approved' ? 'ok' : 'no'}`}>{q!.result === 'approved' ? 'Approved' : 'Rejected'}</span>}
        </div>
        <form class="card-b" method="post" action={`/manager/qc/${moId}`} id="qcform" style="display:flex;flex-direction:column;gap:18px">
          <input type="hidden" name="order_no" value={orderNo ?? ''} />
          <input type="hidden" name="product" value={product ?? ''} />
          {pend && !locked && (
            <div class="msg ok" style="margin:0">
              Sent to QC by {pend.operator_name ?? 'the kitchen'}. Approving closes this order in Katana: it adds the quantity made to stock in the batch below, with this use-by date, and uses the ingredients scaled to the quantity made.
            </div>
          )}
          {custom ? (
            <>
              {photoQs.length > 0 && (
                <div class="qcgrid">
                  {photoQs.map((x) => (
                    <QuestionField q={x} a={answers.get(x.id)} locked={locked} />
                  ))}
                </div>
              )}
            </>
          ) : (
            <div class="qcgrid">
              {PHOTO_KINDS.map((p) => {
                const pid = latest.get(p.kind);
                return (
                  <div class="qcph">
                    <strong>{p.label}</strong>
                    {pid ? <img src={`/manager/qc/photo/${pid}`} alt={p.label} data-prev={p.kind} /> : <div class="empty" data-prev={p.kind}>No photo yet</div>}
                    {!locked && (
                      <>
                        <input type="file" accept="image/*" capture="environment" data-kind={p.kind} aria-label={p.label} />
                        <input type="hidden" name={`photo_${p.kind}`} />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <fieldset style="border:0;padding:0;margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,220px));gap:12px" disabled={locked}>
            <label>
              <div class="muted" style="font-size:12.5px">Batch code</div>
              <input name="batch" maxlength={40} value={q?.batch_code ?? batchDefault} placeholder="e.g. 311226" style="width:100%" />
            </label>
            <label>
              <div class="muted" style="font-size:12.5px">Use by</div>
              <input type="date" name="expiry" value={q?.expiry_date ?? expiryDefault} style="width:100%" />
            </label>
            <label>
              <div class="muted" style="font-size:12.5px">Quantity made</div>
              <input type="number" name="made" step="any" min="0" value={q?.made_qty != null ? String(q.made_qty) : madeDefault} style="width:100%" />
            </label>
          </fieldset>
          {custom ? (
            otherQs.map((x) => <QuestionField q={x} a={answers.get(x.id)} locked={locked} />)
          ) : (
            <fieldset style="border:0;padding:0;margin:0" disabled={locked}>
              <legend style="margin-bottom:6px">Taste rating</legend>
              <div class="stars">
                {[1, 2, 3, 4, 5].map((n) => (
                  <label>
                    <input type="radio" name="taste" value={String(n)} checked={q?.taste_rating === n} />
                    <span>{n}</span>
                  </label>
                ))}
              </div>
              <div class="muted" style="font-size:12px;margin-top:4px">
                1 = not acceptable, 3 = fine, 5 = excellent
              </div>
            </fieldset>
          )}
          {locked ? (
            <div style="display:flex;gap:10px;align-items:center">
              <span class="muted">
                {q!.result === 'approved' ? 'Approved' : 'Rejected'} by {q!.checker ?? 'someone'} on {q!.checked_at ? fmtWhen(q!.checked_at) : '—'}.
              </span>
              <button class="btn ghost small" type="submit" name="action" value="unlock" style="margin-left:auto">
                Edit (unlock)
              </button>
            </div>
          ) : (
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <button class="btn" type="submit" name="action" value="approve" style="background:var(--green)">
                Approve (stamp)
              </button>
              <button class="btn" type="submit" name="action" value="reject" style="background:var(--red)">
                Reject
              </button>
              <button class="btn ghost" type="submit" name="action" value="save">
                Save for later
              </button>
              <span class="muted" style="font-size:12px;align-self:center">
                Approving needs the batch code and {custom ? 'every required question' : 'all three photos and a taste rating'}. Add a comment below when rejecting.
              </span>
            </div>
          )}
        </form>
      </div>
      {q ? <Comments entity="qc" id={q.id} back={back} list={await loadComments(c.env.DB, 'qc', q.id)} /> : <div class="muted">Comments open once the check is saved.</div>}
      <script
        dangerouslySetInnerHTML={{
          __html: `(()=>{const f=document.getElementById('qcform');if(!f)return;let busy=0;
f.querySelectorAll('input[type=file]').forEach(inp=>inp.addEventListener('change',async()=>{const file=inp.files&&inp.files[0];if(!file)return;busy++;
try{const bmp=await createImageBitmap(file,{imageOrientation:'from-image'});const s=Math.min(1,1200/Math.max(bmp.width,bmp.height));const cv=document.createElement('canvas');cv.width=Math.round(bmp.width*s);cv.height=Math.round(bmp.height*s);cv.getContext('2d').drawImage(bmp,0,0,cv.width,cv.height);
const url=cv.toDataURL('image/jpeg',0.8);f.querySelector('input[name="photo_'+inp.dataset.kind+'"]').value=url;const old=f.querySelector('[data-prev="'+inp.dataset.kind+'"]');const img=document.createElement('img');img.src=url;img.dataset.prev=inp.dataset.kind;img.alt='';old.replaceWith(img);}
catch(e){alert('That photo could not be read. Try again.');}finally{busy--;}}));
f.addEventListener('submit',e=>{if(busy){e.preventDefault();alert('Still preparing the photo, one moment.');}});})();`,
        }}
      />
    </Page>,
  );
});

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

managerRoutes.post('/qc/:mo{[0-9]+}', async (c) => {
  const user = c.get('user')!;
  const db = c.env.DB;
  const moId = Number(c.req.param('mo'));
  const back = `/manager/qc/${moId}`;
  const f = await c.req.parseBody();
  const action = String(f['action'] ?? 'save');
  let q = await db.prepare('SELECT * FROM qc_checks WHERE katana_mo_id = ?').bind(moId).first<QC>();
  if (action === 'unlock') {
    if (!q || q.result === 'draft') return c.redirect(back);
    await db.prepare("UPDATE qc_checks SET result = 'draft' WHERE id = ?").bind(q.id).run();
    await audit(db, user.id, 'qc_check', q.id, 'unlock', { was: q.result, mo: moId });
    return c.redirect(withMsg(back, 'Unlocked. Make your changes, then approve or reject again.'));
  }
  if (q && q.result !== 'draft') return c.redirect(withMsg(back, 'This check is locked. Press Edit to unlock it first.', false));
  const ctx = await qcContext(c.env, moId, q);
  const orderNo = ctx.orderNo ?? (String(f['order_no'] ?? '').slice(0, 80) || null);
  const product = ctx.product ?? (String(f['product'] ?? '').slice(0, 200) || null);
  if (!q) {
    await db.prepare('INSERT INTO qc_checks (katana_mo_id, order_no, product_name) VALUES (?, ?, ?)').bind(moId, orderNo, product).run();
    q = (await db.prepare('SELECT * FROM qc_checks WHERE katana_mo_id = ?').bind(moId).first<QC>())!;
    await audit(db, user.id, 'qc_check', q.id, 'create', { mo: moId, order_no: orderNo });
  }
  if (ctx.itemId && !q.item_id) await db.prepare('UPDATE qc_checks SET item_id = ? WHERE id = ?').bind(ctx.itemId, q.id).run().catch(() => undefined);
  // Batch code, use-by and quantity made.
  const batch = String(f['batch'] ?? '').trim().slice(0, 40) || null;
  const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(f['expiry'] ?? '')) ? String(f['expiry']) : null;
  const madeN = Number(String(f['made'] ?? '').trim() || NaN);
  const made = Number.isFinite(madeN) && madeN >= 0 ? madeN : null;
  const productName = q.product_name ?? product;
  const custom = ctx.questions.length > 0;

  // Photos arrive as data URLs already shrunk in the browser. Cap each at ~1.5 MB.
  // With Google Drive connected they go to the Drive folder, named by batch code; otherwise they stay in the database.
  let driveNote = '';
  const toDrive = async (name: string, mime: string, b64: string) => {
    try {
      return await uploadPhoto(c.env, name, mime, Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
    } catch (e) {
      driveNote = ` (${(e as Error).message} The photo was kept in the app instead.)`;
      return null;
    }
  };
  const changed: Record<string, unknown> = {};
  let rating = q.taste_rating;
  let need: string[] = [];
  if (custom) {
    const prev = await latestAnswers(db, q.id);
    for (const x of ctx.questions) {
      if (x.type === 'photo') {
        const m = DATA_URL.exec(String(f[`photo_${x.id}`] ?? ''));
        if (m) {
          if (m[2].length > 2_000_000) return c.redirect(withMsg(back, `${x.label} is too large. Try again.`, false));
          const name = photoName(batch, q.order_no ?? orderNo, productName, x.label);
          const fileId = await toDrive(name, m[1], m[2]);
          await db
            .prepare('INSERT INTO qc_answers (qc_id, question_id, mime, photo_b64, drive_file_id, file_name, answered_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(q.id, x.id, m[1], fileId ? null : m[2], fileId, name, user.id)
            .run();
          changed[x.label] = 'photo';
        } else if (x.required && !prev.get(x.id)?.has_photo) need.push(x.label);
        continue;
      }
      const v = String(f[`q_${x.id}`] ?? '').trim().slice(0, 2000);
      const before = prev.get(x.id)?.value ?? '';
      if (v !== before && (v || before)) {
        await db.prepare('INSERT INTO qc_answers (qc_id, question_id, value, answered_by) VALUES (?, ?, ?, ?)').bind(q.id, x.id, v || null, user.id).run();
        changed[x.label] = v;
      }
      if (x.required && !v) need.push(x.label);
      if (x.type === 'rating' && v && rating == null) rating = Number(v); // first rating shows in the QC list
    }
    const firstRating = ctx.questions.find((x) => x.type === 'rating');
    if (firstRating) {
      const v = Number(String(f[`q_${firstRating.id}`] ?? ''));
      rating = v >= 1 && v <= 5 ? v : rating;
    }
  } else {
    for (const p of PHOTO_KINDS) {
      const m = DATA_URL.exec(String(f[`photo_${p.kind}`] ?? ''));
      if (!m) continue;
      if (m[2].length > 2_000_000) return c.redirect(withMsg(back, `${p.label} is too large. Try again.`, false));
      const name = photoName(batch, q.order_no ?? orderNo, productName, p.kind);
      const fileId = await toDrive(name, m[1], m[2]);
      await db
        .prepare('INSERT INTO qc_photos (qc_id, kind, mime, data_b64, uploaded_by, drive_file_id, file_name) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(q.id, p.kind, m[1], fileId ? '' : m[2], user.id, fileId, name)
        .run();
      changed[p.label] = 'photo';
    }
    const taste = Number(f['taste']);
    rating = taste >= 1 && taste <= 5 ? Math.round(taste) : q.taste_rating;
    const kinds = new Set((await db.prepare('SELECT DISTINCT kind FROM qc_photos WHERE qc_id = ?').bind(q.id).all<{ kind: string }>()).results.map((r) => r.kind));
    need = [...PHOTO_KINDS.filter((p) => !kinds.has(p.kind)).map((p) => p.label.toLowerCase()), ...(rating ? [] : ['a taste rating'])];
  }
  // Batch code changed: rename the photos already in Drive so the names keep matching.
  if (batch && batch !== q.batch_code) {
    const onDrive = [
      ...(await db.prepare('SELECT id, kind AS label, drive_file_id, 0 AS ans FROM qc_photos WHERE qc_id = ? AND drive_file_id IS NOT NULL').bind(q.id).all<{ id: number; label: string; drive_file_id: string; ans: number }>()).results,
      ...(
        await db
          .prepare('SELECT a.id, k.label, a.drive_file_id, 1 AS ans FROM qc_answers a JOIN item_qc_questions k ON k.id = a.question_id WHERE a.qc_id = ? AND a.drive_file_id IS NOT NULL')
          .bind(q.id)
          .all<{ id: number; label: string; drive_file_id: string; ans: number }>()
          .catch(() => ({ results: [] as { id: number; label: string; drive_file_id: string; ans: number }[] }))
      ).results,
    ];
    for (const ph of onDrive) {
      const name = photoName(batch, q.order_no ?? orderNo, productName, ph.label);
      await renamePhoto(c.env, ph.drive_file_id, name).catch(() => undefined);
      await db.prepare(`UPDATE ${ph.ans ? 'qc_answers' : 'qc_photos'} SET file_name = ? WHERE id = ?`).bind(name, ph.id).run();
    }
  }
  await db.prepare('UPDATE qc_checks SET taste_rating = ?, batch_code = ?, expiry_date = ?, made_qty = ? WHERE id = ?').bind(rating, batch, expiry, made, q.id).run();
  if (Object.keys(changed).length || rating !== q.taste_rating || batch !== q.batch_code || expiry !== q.expiry_date || made !== q.made_qty)
    await audit(db, user.id, 'qc_check', q.id, 'update', { answers: changed, taste_rating: rating, batch_code: batch, expiry_date: expiry, made_qty: made });

  if (action === 'approve' || action === 'reject') {
    if (!batch) need.unshift('the batch code');
    if (action === 'approve' && need.length) return c.redirect(withMsg(back, `Saved, but not approved yet. Still needed: ${need.join(', ')}.${driveNote}`, false));
    const result = action === 'approve' ? 'approved' : 'rejected';
    let closedMsg = '';
    if (result === 'approved' && ctx.pend) {
      let saved: Record<string, unknown> = {};
      try {
        saved = JSON.parse(ctx.pend.form_json) as Record<string, unknown>;
      } catch {
        /* nothing saved */
      }
      const r = await closeMakeOrder(c.env, user, moId, { ...saved, made: made != null ? String(made) : '', batch: batch ?? '', expiry: expiry ?? '' });
      await audit(db, user.id, 'qc_check', q.id, 'close_in_katana', { mo: moId, ok: r.ok, message: r.message });
      if (!r.ok) return c.redirect(withMsg(back, `Saved, but not approved: ${r.message}`, false));
      await dropKatanaCache(db, 'mgr_done_mos');
      closedMsg = ` ${r.message}`;
    }
    await db.prepare('UPDATE qc_checks SET result = ?, checked_by = ?, checked_at = ? WHERE id = ?').bind(result, user.id, new Date().toISOString(), q.id).run();
    await audit(db, user.id, 'qc_check', q.id, result, { mo: moId, taste_rating: rating });
    return c.redirect(withMsg(back, result === 'approved' ? `Approved and stamped.${closedMsg}` : 'Marked as rejected. The order stays open in Katana. Please add a comment saying why.'));
  }
  return c.redirect(withMsg(back, `Saved.${driveNote}`, !driveNote));
});

async function servePhoto(c: { env: AppEnv['Bindings']; body: (d: ArrayBuffer | Uint8Array, s: 200, h: Record<string, string>) => Response; text: (t: string, s: 502) => Response; notFound: () => Response | Promise<Response> }, p: { mime: string | null; b64: string | null; drive: string | null } | null) {
  if (!p) return c.notFound();
  const mime = p.mime ?? 'image/jpeg';
  if (p.drive) {
    const res = await fetchPhoto(c.env, p.drive).catch(() => null);
    if (!res) return c.text('This photo is in Google Drive, but Drive could not be reached.', 502);
    return c.body(await res.arrayBuffer(), 200, { 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400' });
  }
  return c.body(Uint8Array.from(atob(p.b64 ?? ''), (ch) => ch.charCodeAt(0)), 200, { 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400' });
}

managerRoutes.get('/qc/photo/:id{[0-9]+}', async (c) =>
  servePhoto(c as never, await c.env.DB.prepare('SELECT mime, data_b64 AS b64, drive_file_id AS drive FROM qc_photos WHERE id = ?').bind(Number(c.req.param('id'))).first<{ mime: string; b64: string; drive: string | null }>()),
);
managerRoutes.get('/qc/answer-photo/:id{[0-9]+}', async (c) =>
  servePhoto(c as never, await c.env.DB.prepare('SELECT mime, photo_b64 AS b64, drive_file_id AS drive FROM qc_answers WHERE id = ?').bind(Number(c.req.param('id'))).first<{ mime: string; b64: string | null; drive: string | null }>()),
);

// ---------- Tasks for managers ----------

type Task = { id: number; title: string; details: string | null; assigned_to: number; created_by: number; due_date: string | null; status: 'open' | 'done'; done_at: string | null; who: string; by: string; comments?: number };

const office = (db: D1Database) => db.prepare("SELECT id, name FROM users WHERE active = 1 AND role IN ('admin', 'manager') ORDER BY name").all<{ id: number; name: string }>();

managerRoutes.get('/tasks', async (c) => {
  const user = c.get('user')!;
  if (!(await ready(c.env.DB))) return c.html(<NotReady user={user} env={c.env.APP_ENV} tab="tasks" />);
  const view = ['mine', 'everyone', 'done'].includes(c.req.query('v') ?? '') ? c.req.query('v')! : 'mine';
  const where = view === 'mine' ? "t.status = 'open' AND t.assigned_to = ?" : view === 'everyone' ? "t.status = 'open' AND ? > 0" : "t.status = 'done' AND ? > 0";
  const tasks = (
    await c.env.DB.prepare(
      `SELECT t.*, a.name AS who, b.name AS by, (SELECT COUNT(*) FROM mgr_comments c WHERE c.entity = 'task' AND c.entity_id = t.id) AS comments
       FROM mgr_tasks t JOIN users a ON a.id = t.assigned_to JOIN users b ON b.id = t.created_by
       WHERE ${where} ORDER BY ${view === 'done' ? 't.done_at DESC' : "COALESCE(t.due_date, '9999'), t.id"} LIMIT 200`,
    )
      .bind(user.id)
      .all<Task>()
  ).results;
  const people = (await office(c.env.DB)).results;
  const today = londonDay(new Date());
  const cnt = await counts(c.env.DB, user);
  return c.html(
    <Page title="Tasks" user={user} env={c.env.APP_ENV} tab="tasks" counts={cnt} msg={c.req.query('msg')} err={c.req.query('err')}>
      <div class="mtop">
        <div class="seg small">
          <a class={view === 'mine' ? 'on' : ''} href="/manager/tasks?v=mine">
            My tasks<span class="count">{cnt.mine}</span>
          </a>
          <a class={view === 'everyone' ? 'on' : ''} href="/manager/tasks?v=everyone">
            Everyone’s open tasks
          </a>
          <a class={view === 'done' ? 'on' : ''} href="/manager/tasks?v=done">
            Done
          </a>
        </div>
      </div>
      {view !== 'done' && <DiffList list={cnt.diffs} />}
      <div class="cols">
        <div class="card">
          {tasks.length === 0 ? (
            <div class="card-b muted">{view === 'mine' ? 'Nothing on your list.' : 'No tasks here.'}</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Task</th>
                  <th>For</th>
                  <th>Due</th>
                  <th>Set by</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tasks.map((t) => (
                  <tr>
                    <td>
                      <a href={`/manager/task/${t.id}`}>{t.title}</a>
                      {t.comments ? <span class="muted" style="font-size:12px"> · {t.comments} comment{t.comments === 1 ? '' : 's'}</span> : null}
                    </td>
                    <td>{t.who}</td>
                    <td>
                      {t.status === 'done' ? (
                        <span class="pill green">Done</span>
                      ) : t.due_date ? (
                        <span class={`pill ${t.due_date < today ? 'red' : t.due_date === today ? 'orange' : ''}`}>{t.due_date < today ? 'Overdue ' : ''}{new Date(`${t.due_date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                      ) : (
                        <span class="muted">—</span>
                      )}
                    </td>
                    <td>{t.by}</td>
                    <td style="text-align:right">
                      {t.status === 'open' && (
                        <form method="post" action={`/manager/task/${t.id}/reassign`} style="display:inline-flex;gap:4px;margin-right:6px">
                          <input type="hidden" name="back" value={`/manager/tasks?v=${view}`} />
                          <select name="assigned_to" aria-label={`Pass "${t.title}" to`} style="height:28px;font-size:12.5px" onchange="this.form.submit()">
                            {people.map((p) => (
                              <option value={String(p.id)} selected={p.id === t.assigned_to}>
                                {p.id === t.assigned_to ? `For ${p.name}` : `Pass to ${p.name}`}
                              </option>
                            ))}
                          </select>
                        </form>
                      )}
                      {t.status === 'open' && (
                        <form method="post" action={`/manager/task/${t.id}/done`} style="display:inline">
                          <input type="hidden" name="back" value={`/manager/tasks?v=${view}`} />
                          <button class="btn small ghost" type="submit">
                            Mark done
                          </button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <form class="card" method="post" action="/manager/tasks">
          <div class="card-h">
            <h2 class="h3">New task</h2>
          </div>
          <div class="card-b" style="display:flex;flex-direction:column;gap:10px">
            <label>
              <div class="muted" style="font-size:12.5px">What needs doing</div>
              <input name="title" required maxlength={200} style="width:100%" />
            </label>
            <label>
              <div class="muted" style="font-size:12.5px">Details (optional)</div>
              <textarea name="details" maxlength={4000} />
            </label>
            <div class="grid2">
              <label>
                <div class="muted" style="font-size:12.5px">For</div>
                <select name="assigned_to" required style="width:100%">
                  {people.map((p) => (
                    <option value={String(p.id)} selected={p.id === user.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <div class="muted" style="font-size:12.5px">Due</div>
                <input type="date" name="due_date" style="width:100%" />
              </label>
            </div>
            <div>
              <button class="btn" type="submit">
                Add task
              </button>
            </div>
          </div>
        </form>
      </div>
    </Page>,
  );
});

managerRoutes.post('/tasks', async (c) => {
  const user = c.get('user')!;
  const f = await c.req.parseBody();
  const title = String(f['title'] ?? '').trim().slice(0, 200);
  const details = String(f['details'] ?? '').trim().slice(0, 4000) || null;
  const to = Number(f['assigned_to']);
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(f['due_date'] ?? '')) ? String(f['due_date']) : null;
  if (!title) return c.redirect(withMsg('/manager/tasks', 'Give the task a title.', false));
  const person = (await office(c.env.DB)).results.find((p) => p.id === to);
  if (!person) return c.redirect(withMsg('/manager/tasks', 'Pick who the task is for.', false));
  const r = await c.env.DB.prepare('INSERT INTO mgr_tasks (title, details, assigned_to, created_by, due_date) VALUES (?, ?, ?, ?, ?)').bind(title, details, to, user.id, due).run();
  await audit(c.env.DB, user.id, 'mgr_task', r.meta.last_row_id, 'create', { title, for: person.name, due });
  return c.redirect(withMsg(`/manager/tasks?v=${to === user.id ? 'mine' : 'everyone'}`, `Task added for ${person.name}.`));
});

managerRoutes.get('/task/:id{[0-9]+}', async (c) => {
  const user = c.get('user')!;
  if (!(await ready(c.env.DB))) return c.html(<NotReady user={user} env={c.env.APP_ENV} tab="tasks" />);
  const id = Number(c.req.param('id'));
  const t = await c.env.DB.prepare('SELECT t.*, a.name AS who, b.name AS by FROM mgr_tasks t JOIN users a ON a.id = t.assigned_to JOIN users b ON b.id = t.created_by WHERE t.id = ?').bind(id).first<Task>();
  if (!t) return c.notFound();
  const back = `/manager/task/${id}`;
  return c.html(
    <Page title={t.title} user={user} env={c.env.APP_ENV} tab="tasks" counts={await counts(c.env.DB, user)} msg={c.req.query('msg')} err={c.req.query('err')}>
      <p style="margin:0 0 12px">
        <a href="/manager/tasks">← Tasks</a>
      </p>
      <div class="card" style="margin-bottom:16px">
        <div class="card-h">
          <h2 class="h3" style="flex:1">{t.title}</h2>
          {t.status === 'done' ? <span class="pill green">Done</span> : <span class="pill orange">Open</span>}
        </div>
        <div class="card-b">
          <dl class="kv" style="margin-top:0">
            <dt>For</dt>
            <dd>{t.who}</dd>
            <dt>Set by</dt>
            <dd>{t.by}</dd>
            <dt>Due</dt>
            <dd>{t.due_date ?? '—'}</dd>
            {t.status === 'done' && (
              <>
                <dt>Done</dt>
                <dd>{t.done_at ? fmtWhen(t.done_at) : '—'}</dd>
              </>
            )}
          </dl>
          {t.details && <p style="white-space:pre-wrap;margin-top:14px">{t.details}</p>}
          {t.status === 'open' && (
            <form method="post" action={`/manager/task/${id}/reassign`} style="margin-top:14px;display:flex;gap:8px;align-items:center">
              <span class="muted">Pass it to</span>
              <select name="assigned_to" aria-label="Pass it to">
                {(await office(c.env.DB)).results.map((p) => (
                  <option value={String(p.id)} selected={p.id === t.assigned_to}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button class="btn small ghost" type="submit">
                Reassign
              </button>
            </form>
          )}
          <form method="post" action={`/manager/task/${id}/${t.status === 'open' ? 'done' : 'reopen'}`} style="margin-top:14px">
            <input type="hidden" name="back" value={back} />
            <button class={`btn${t.status === 'open' ? '' : ' ghost'}`} type="submit">
              {t.status === 'open' ? 'Mark done' : 'Reopen'}
            </button>
          </form>
        </div>
      </div>
      <Comments entity="task" id={id} back={back} list={await loadComments(c.env.DB, 'task', id)} />
    </Page>,
  );
});

managerRoutes.post('/task/:id{[0-9]+}/reassign', async (c) => {
  const user = c.get('user')!;
  const id = Number(c.req.param('id'));
  const f = await c.req.parseBody();
  const backRaw = String(f['back'] ?? '');
  const back = backRaw.startsWith('/manager/') ? backRaw : `/manager/task/${id}`;
  const t = await c.env.DB.prepare("SELECT t.assigned_to, u.name FROM mgr_tasks t JOIN users u ON u.id = t.assigned_to WHERE t.id = ? AND t.status = 'open'").bind(id).first<{ assigned_to: number; name: string }>();
  if (!t) return c.redirect(withMsg(back, 'That task is closed or gone.', false));
  const person = (await office(c.env.DB)).results.find((p) => p.id === Number(f['assigned_to']));
  if (!person) return c.redirect(withMsg(back, 'Pick who to pass it to.', false));
  if (person.id === t.assigned_to) return c.redirect(back);
  await c.env.DB.prepare('UPDATE mgr_tasks SET assigned_to = ? WHERE id = ?').bind(person.id, id).run();
  await c.env.DB.prepare('INSERT INTO mgr_comments (entity, entity_id, user_id, body) VALUES (?, ?, ?, ?)').bind('task', id, user.id, `Passed from ${t.name} to ${person.name}.`).run();
  await audit(c.env.DB, user.id, 'mgr_task', id, 'reassign', { from: t.name, to: person.name });
  return c.redirect(withMsg(back, `Passed to ${person.name}.`));
});

managerRoutes.post('/task/:id{[0-9]+}/:act{done|reopen}', async (c) => {
  const user = c.get('user')!;
  const id = Number(c.req.param('id'));
  const act = c.req.param('act');
  const backRaw = String((await c.req.parseBody())['back'] ?? '');
  const back = backRaw.startsWith('/manager/') ? backRaw : '/manager/tasks';
  if (act === 'done') await c.env.DB.prepare("UPDATE mgr_tasks SET status = 'done', done_at = ?, done_by = ? WHERE id = ? AND status = 'open'").bind(new Date().toISOString(), user.id, id).run();
  else await c.env.DB.prepare("UPDATE mgr_tasks SET status = 'open', done_at = NULL, done_by = NULL WHERE id = ?").bind(id).run();
  await audit(c.env.DB, user.id, 'mgr_task', id, act);
  return c.redirect(withMsg(back, act === 'done' ? 'Marked done.' : 'Reopened.'));
});

// ---------- Comments (tasks, QC checks) ----------

managerRoutes.post('/comment', async (c) => {
  const user = c.get('user')!;
  const f = await c.req.parseBody();
  const entity = String(f['entity'] ?? '');
  const id = Number(f['id']);
  const body = String(f['body'] ?? '').trim().slice(0, 2000);
  const backRaw = String(f['back'] ?? '');
  const back = backRaw.startsWith('/manager/') ? backRaw : '/manager';
  if (!['task', 'qc', 'mo'].includes(entity) || !(id > 0)) return c.redirect(withMsg(back, 'That comment couldn’t be saved.', false));
  if (!body) return c.redirect(withMsg(back, 'Write something first.', false));
  const r = await c.env.DB.prepare('INSERT INTO mgr_comments (entity, entity_id, user_id, body) VALUES (?, ?, ?, ?)').bind(entity, id, user.id, body).run();
  await audit(c.env.DB, user.id, 'mgr_comment', r.meta.last_row_id, 'create', { on: entity, id });
  return c.redirect(withMsg(back, 'Comment added.'));
});
