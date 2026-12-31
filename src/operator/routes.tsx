// Operator app: a separate, tablet-first app for the kitchen floor. Own look (no office sidebar), big touch targets.
// Lives in this repo and shares the database and PIN login. Reads make orders from Katana and units from this platform.
// Reference design: design/operator-app/Operator.dc.html. Writes to Katana: Assign to me (below) and Start / Pause / Done (steps.ts).

import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import type { AppEnv } from '../shared/types';
import { fmtNum, fmtWhen, withMsg } from '../modules/production/common';
import { audit } from '../shared/auth';
import { addDays, allPages, cachedKatanaMeta, dropKatanaCache, katanaGet, londonDay } from '../modules/production/katana';
import type { Item } from '../modules/production/items';
import { bestUnit, loadUnits, withSmallMetric, type Unit } from '../modules/production/units';
import { dropFinished, operatorsCached, fmtDuration, PAUSE_REASONS, sameTimeRanks, stepRoutes, stepTimesForMo, workedSeconds, type StepTime } from './steps';
import { KFlash, KShell, stepChip, Tick } from './ui';
import { labelRoutes, LABELS } from './labels';
import { batchesInStock, batchTracked, notAvailable, NOT_AVAILABLE_MSG, todayBatchCode, kround, qcOn, SMALL_UNITS, type BatchStock } from './batches';

export const operatorRoutes = new Hono<AppEnv>();
operatorRoutes.route('/', stepRoutes);
operatorRoutes.route('/', labelRoutes);

type MO = {
  id: number;
  status: string;
  order_no: string;
  variant_id: number;
  planned_quantity: number;
  production_deadline_date: string | null;
  additional_info: string | null;
  location_id?: number;
  is_linked_to_sales_order?: boolean;
};
type RecipeRow = {
  id: number;
  variant_id: number;
  notes: string | null;
  planned_quantity_per_unit: number;
  total_actual_quantity: number | null;
  ingredient_availability?: string | null;
  traceability?: { batch_id: number | null }[];
};

const KROUND_JS = `const SMALL=${SMALL_UNITS.toString()};const kr=(n,u)=>{const a=Math.abs(n);if(!(a>0))return 0;const dp=SMALL.test(String(u||'').trim())?(a>=1?0:1):a>=100?0:a>=0.1?1:2;const r=Math.round(n*10**dp)/10**dp;return r===0?Number(n.toPrecision(1)):r};const krs=(n,u)=>kr(n,u).toLocaleString('en-GB',{maximumFractionDigits:2});`;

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

// ---------- Jobs: open make order operations from Katana ----------
// A job is one operation on a make order (for example "Plate" or "Packaging"); Katana assigns operators per operation.

type OpRow = {
  id: number;
  manufacturing_order_id: number;
  operation_name: string | null;
  status: string;
  rank: number;
  assigned_operators: { operator_id: number; name: string }[];
  total_actual_time?: string | number | null;
  planned_time_parameter?: string | number | null;
  type?: string | null;
};
type Operator = { id: number; operator_name: string };

const OPEN_OP = ['NOT_STARTED', 'IN_PROGRESS', 'PAUSED', 'BLOCKED'];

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
      <KShell title="Jobs" heading="Jobs" name={user.name} office={user.role !== 'operator'}>
        <div class="kmsg err">This app can’t reach Katana yet, so there are no jobs to show.</div>
      </KShell>,
    );
  let mos: MO[] = [];
  let rows: OpRow[] = [];
  let ops: Operator[] = [];
  let staleAt: string | null = null;
  try {
    // One shared snapshot for every tablet, refreshed at most every 45 seconds (Katana allows about 60 requests a minute).
    const got = await cachedKatanaMeta(c.env.DB, 'op_jobs', 45, async () => {
      const mosAll: MO[] = [];
      for (const st of ['IN_PROGRESS', 'NOT_STARTED']) mosAll.push(...(await allPages<MO>(key, `/manufacturing_orders?status=${st}`, 4)));
      const opsList = await operatorsCached(c.env.DB, key);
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
    ({ mos, ops, rows } = got.value);
    staleAt = got.stale ? got.fetchedAt : null;
  } catch (e) {
    return c.html(
      <KShell title="Jobs" heading="Jobs" name={user.name} office={user.role !== 'operator'}>
        <div class="kmsg err">Couldn't read jobs from Katana: {(e as Error).message}</div>
      </KShell>,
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
  // My running jobs (our clock), so a forgotten timer is easy to find
  let myRunning: StepTime[] = [];
  try {
    myRunning = (await c.env.DB.prepare('SELECT * FROM op_step_time WHERE user_id = ? AND ended_at IS NULL ORDER BY started_at').bind(user.id).all<StepTime>()).results;
    myRunning = await dropFinished(c.env.DB, key, myRunning);
  } catch {
    /* update not applied */
  }
  const heading = who === 'unassigned' ? 'Not assigned' : who === 'everyone' ? 'Everyone’s jobs' : 'My jobs';
  const myCount = me ? rows.filter((r) => moById.has(r.manufacturing_order_id) && r.assigned_operators.some((o) => o.operator_id === me.id) && dueOk(moById.get(r.manufacturing_order_id)!)).length : 0;
  return c.html(
    <KShell title="Jobs" heading={heading} meta={`KoMeals · Kitchen · ${WHEN.find((w) => w.key === when)!.label}`} name={user.name} sub={me ? `${myCount} job${myCount === 1 ? '' : 's'} ${WHEN.find((w) => w.key === when)!.label.toLowerCase()}` : undefined} office={user.role !== 'operator'}>
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <div class="ktabs" style="flex:none">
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
        <span style="flex:1" />
        <form method="get" action="/op" style="margin:0">
          <input type="hidden" name="who" value={who} />
          <select class="ksel" name="when" onchange="this.form.submit()" aria-label="Which days">
            {WHEN.map((w) => (
              <option value={w.key} selected={w.key === when}>
                {w.label}
              </option>
            ))}
          </select>
        </form>
      </div>
      <KFlash msg={c.req.query('msg')} err={c.req.query('err')} />
      {staleAt && <div class="kmsg" style="background:var(--k-orange-soft);color:var(--k-orange-ink)">Katana is busy right now, so this list is from {fmtWhen(staleAt)}. It updates by itself in a minute.</div>}
      {staleAt && <script dangerouslySetInnerHTML={{ __html: 'setTimeout(()=>location.reload(),60000)' }} />}
      {myRunning.map((t) => (
        <a class="kmsg" style="display:block;background:var(--k-blue-soft);color:var(--k-blue-ink);text-decoration:none" href={`/op/mo/${t.katana_mo_id}?step=${t.katana_row_id}`}>
          Running now: {t.operation_name ?? 'Job'} on {moById.get(t.katana_mo_id)?.order_no ?? 'an order'}, started {fmtWhen(t.started_at)}. Tap to open it →
        </a>
      ))}
      {who === 'me' && !me && (
        <div class="kmsg err">
          “{user.name}” isn’t an operator in Katana, so no jobs can be assigned to you. Ask the office to add you in Katana under Settings → Operators, using the
          same name.
        </div>
      )}
      {jobs.length ? (
        <div class="kjobs">
          {jobs.map((j) => {
            const m = moById.get(j.manufacturing_order_id)!;
            const it = items.get(m.variant_id);
            const overdue = !!m.production_deadline_date && londonDay(new Date(m.production_deadline_date)) < today;
            return (
              <a class="kjob" href={`/op/mo/${m.id}?step=${j.id}`}>
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
                  <span class="op">{j.operation_name ?? 'Job'}</span>
                  {stepChip(j.status, overdue)}
                </div>
                <div class="n">{it?.name ?? 'Item not copied yet'}</div>
                <div class="q">
                  <b>{fmtNum(Number(m.planned_quantity) || 0, 2)}</b> {it?.uom ?? ''} · {j.assigned_operators.length ? j.assigned_operators.map((o) => o.name).join(', ') : 'Not assigned'}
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
        <p class="kmuted" style="font-size:16px">
          No {who === 'unassigned' ? 'unassigned ' : ''}jobs {WHEN.find((w) => w.key === when)!.label.toLowerCase()}.
        </p>
      )}
    </KShell>,
  );
});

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
    const me = operatorFor(await operatorsCached(c.env.DB, key), user.name);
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

// ---------- One job: timer, labels and the recipe (layout from Joseph's mockup, Operator.dc.html) ----------
// /op/mo/:id shows one step of a make order. ?step= picks it; without it: my running step, else mine, else the first open one.

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
const clockText = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/** Planned seconds for a step: per unit × quantity, or once for setup / fixed steps. */
const plannedSecs = (r: OpRow, qty: number) => (Number(r.planned_time_parameter) || 0) * (r.type === 'setup' || r.type === 'fixed' ? 1 : qty);

/** Paused time on a step: the gaps between one stretch ending and the next starting. */
function pausedSecs(times: StepTime[], now = Date.now()) {
  const sorted = [...times].sort((a, b) => a.started_at.localeCompare(b.started_at));
  let paused = 0;
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    if (!t.ended_at || t.end_reason !== 'pause') continue;
    const next = sorted[i + 1];
    paused += ((next ? Date.parse(next.started_at) : now) - Date.parse(t.ended_at)) / 1000;
  }
  return Math.max(0, paused);
}

operatorRoutes.get('/mo/:id{[0-9]+}', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const id = c.req.param('id');
  if (!key) return c.redirect('/op');
  const office = user.role !== 'operator';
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
      operatorsCached(c.env.DB, key),
    ]);
  } catch (e) {
    return c.html(
      <KShell title="Job" heading="Job" back="/op" name={user.name} office={office}>
        <div class="kmsg err">Couldn't read this job from Katana: {(e as Error).message}</div>
      </KShell>,
    );
  }
  const me = operatorFor(operators, user.name);
  // Items with Quality check on (managers app) are closed by a manager's QC, not here.
  const finalDish = (await qcOn(c.env.DB, mo.variant_id)) ?? !!mo.is_linked_to_sales_order;
  let pendingQc: { operator_name: string | null; created_at: string } | null = null;
  try {
    pendingQc = await c.env.DB.prepare('SELECT operator_name, created_at FROM op_pending_close WHERE katana_mo_id = ? AND closed_at IS NULL').bind(mo.id).first();
  } catch {
    /* update 0024 not applied */
  }
  const times = await stepTimesForMo(c.env.DB, mo.id);
  opRows.sort((a, b) => a.rank - b.rank);
  const openSteps = opRows.filter((r) => r.status !== 'COMPLETED');
  const lastOpen = mo.status !== 'DONE' && openSteps.length === 1 ? openSteps[0].id : null;
  const wanted = Number(c.req.query('step'));
  const mineAssigned = (r: OpRow) => !!me && r.assigned_operators.some((o) => o.operator_id === me.id);
  const step =
    opRows.find((r) => r.id === wanted) ??
    opRows.find((r) => (times ?? []).some((t) => t.katana_row_id === r.id && t.user_id === user.id && !t.ended_at)) ??
    openSteps.find(mineAssigned) ??
    openSteps[0] ??
    opRows[0] ??
    null;

  const items = await itemsByVariant(c.env.DB, [mo.variant_id, ...rows.map((r) => r.variant_id)]);
  const product = items.get(mo.variant_id);
  const qty = Number(mo.planned_quantity) || 0; // Katana sends some numbers as strings
  const pu = product?.uom || 'pcs';
  let method: { method: string; updated_at: string } | null = null;
  let methodReady = true;
  if (product) {
    try {
      method = await c.env.DB.prepare('SELECT method, updated_at FROM item_method WHERE item_id = ?').bind(product.id).first<{ method: string; updated_at: string }>();
    } catch {
      methodReady = false; // database update 0022 not applied yet
    }
  }
  let tracked = new Set<number>();
  try {
    tracked = await batchTracked(key, [mo.variant_id, ...rows.map((r) => r.variant_id)]);
  } catch {
    /* Katana busy: batch fields just won't show */
  }
  const lines: {
    rowId: number;
    name: string;
    base: string;
    perUnit: number;
    total: number;
    units: Unit[];
    mode: string;
    notes: string | null;
    missing: boolean;
    tracked: boolean;
    batches: BatchStock[];
    picked: number | null;
  }[] = [];
  for (const r of rows) {
    const it = items.get(r.variant_id);
    const base = it?.uom || '';
    const units = it ? withSmallMetric(await loadUnits(c.env.DB, it), base).filter((u) => u.show_operators || u.is_default).map((u) => ({ ...u, factor: Number(u.factor) || 1 })) : [];
    const per = Number(r.planned_quantity_per_unit) || 0;
    lines.push({
      rowId: r.id,
      name: it?.name ?? `Katana item ${r.variant_id}`,
      base,
      perUnit: per,
      total: per * qty,
      units,
      mode: it?.unit_mode ?? 'auto',
      notes: r.notes,
      missing: notAvailable(r.ingredient_availability),
      tracked: tracked.has(r.variant_id),
      batches: [],
      picked: r.traceability?.find((t) => t.batch_id != null)?.batch_id ?? null,
    });
  }

  // Timer for the chosen step
  const st = (times ?? []).filter((t) => step && t.katana_row_id === step.id);
  const running = st.filter((t) => !t.ended_at);
  const myRun = running.find((t) => t.user_id === user.id);
  const worked = step ? (st.length ? workedSeconds(st, step.id) : Number(step.total_actual_time) || 0) : 0;
  const planned = step ? plannedSecs(step, qty) : 0;
  const paused = pausedSecs(st);
  const lastPause = [...st].reverse().find((t) => t.end_reason === 'pause');
  const assignedToMe = !!step && mineAssigned(step);
  const canStart = !!step && !!me && times !== null && step.status !== 'COMPLETED' && step.status !== 'BLOCKED' && !myRun && (assignedToMe || !step.assigned_operators.length);
  const canFinish = !!step && step.status !== 'COMPLETED' && (office || st.some((t) => t.user_id === user.id) || assignedToMe);
  const started = step && (step.status === 'IN_PROGRESS' || step.status === 'PAUSED' || st.length > 0);
  const isLast = !!step && step.id === lastOpen;
  const closing = isLast && canFinish && !!started && mo.status !== 'DONE' && !pendingQc;
  if (closing)
    for (const l of lines.filter((x) => x.tracked)) {
      try {
        l.batches = await batchesInStock(key, rows.find((r) => r.id === l.rowId)!.variant_id, mo.location_id);
      } catch {
        /* leave empty: the operator gets told on closing */
      }
    }
  const missingNames = lines.filter((l) => l.missing).map((l) => l.name);
  const ranks = await sameTimeRanks(c.env.DB, mo.variant_id).catch(() => new Map<string, number>());
  const rankOf = (r: OpRow) => ranks.get((r.operation_name ?? '').trim().toLowerCase());
  const together = step && rankOf(step) != null ? opRows.filter((r) => r.id !== step.id && r.status !== 'COMPLETED' && rankOf(r) === rankOf(step)) : [];
  const productTracked = tracked.has(mo.variant_id);
  const lifeDays = product?.shelf_life_days ?? null;
  const expiryDefault = lifeDays != null ? addDays(londonDay(new Date()), lifeDays) : '';
  const late = !!mo.production_deadline_date && londonDay(new Date(mo.production_deadline_date)) < londonDay(new Date());
  const pct = planned > 0 ? Math.min(100, Math.round((worked / planned) * 100)) : 0;
  const chip = !step ? (
    <span class="chip">No steps</span>
  ) : running.length ? (
    <span class="chip run">Running</span>
  ) : step.status === 'PAUSED' ? (
    <span class="chip pause">Paused{lastPause?.note ? ` · ${lastPause.note}` : ''}</span>
  ) : (
    stepChip(step.status)
  );
  const hidden = (
    <>
      <input type="hidden" name="mo" value={String(mo.id)} />
    </>
  );
  const kindLabel = /^(pcs|ea|each|portion|portions|pack|packs)$/i.test(pu) ? 'Made per each' : 'Batch';

  // Labels: copies default to the order quantity for product labels, 1 for the rest.
  const defaultCopies = (k: string) => (k === 'product' && /^(pcs|ea|each|portion|portions|pack|packs)$/i.test(pu) ? Math.max(1, Math.round(qty)) : 1);

  return c.html(
    <KShell
      title={product?.name ?? 'Job'}
      heading={product?.name ?? 'Item not copied yet'}
      meta={`${mo.order_no} · ${fmtNum(qty, 2)} ${pu}${mo.production_deadline_date ? ` · due ${fmtWhen(mo.production_deadline_date)}` : ''}`}
      back="/op"
      name={user.name}
      sub={step && opRows.length > 1 ? `Step ${opRows.indexOf(step) + 1} of ${opRows.length}` : undefined}
      office={office}
    >
      <KFlash msg={c.req.query('msg')} err={c.req.query('err')} />
      {mo.status === 'DONE' && <div class="kmsg ok">This order is done in Katana.</div>}
      {pendingQc && mo.status !== 'DONE' && (
        <div class="kmsg ok">
          Sent to QC{pendingQc.operator_name ? ` by ${pendingQc.operator_name}` : ''} {fmtWhen(pendingQc.created_at)}. A manager will check it and close it in Katana.
        </div>
      )}
      <div class="kjobgrid">
        <div class="kleft">
          <section class="kcard ktimer" aria-label="Timer">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <span class="kh">{step?.operation_name ?? 'Job'}</span>
              {late && step?.status !== 'COMPLETED' ? <span class="chip late">Overdue</span> : chip}
            </div>
            <div class="kclock" data-secs={String(Math.round(worked))} data-run={running.length ? String(running.length) : undefined}>
              {clockText(worked)}
            </div>
            <div class="kstats">
              <span>
                Planned <strong>{planned ? fmtDuration(planned) : '–'}</strong>
              </span>
              <span>
                Paused <strong>{fmtDuration(paused)}</strong>
              </span>
              <span>
                Started <strong>{st.length ? hhmm(st[0].started_at) : '–'}</strong>
              </span>
            </div>
            <div class="kbarbg">
              <div class="kbarfg" style={`width:${pct}%;${pct >= 100 ? 'background:var(--k-orange)' : ''}`} />
            </div>
            <div style="font-size:13px;color:var(--k-ink2);margin-top:10px">
              {step ? (step.assigned_operators.length ? step.assigned_operators.map((o) => o.name).join(', ') : 'Not assigned') : ''}
              {running.length ? ` · working now: ${running.map((t) => t.operator_name).join(', ')}` : ''}
            </div>

            {step && step.status !== 'COMPLETED' && (
              <div style="margin-top:14px;display:flex;flex-direction:column;gap:8px">
                {!step.assigned_operators.length && me && !canStart && (
                  <form method="post" action={`/op/op-row/${step.id}/assign`} style="margin:0">
                    {hidden}
                    <button class="kbtn big" type="submit">
                      Assign to me
                    </button>
                  </form>
                )}
                {canStart && (
                  <form method="post" action={`/op/step/${step.id}/start`} style="margin:0">
                    {hidden}
                    <button class="kbtn big teal" type="submit">
                      {started ? 'Resume' : 'Start'}
                    </button>
                  </form>
                )}
                {canFinish && (myRun || (office && running.length > 0)) && (
                  <>
                    <button class="kbtn big orange" type="button" data-ask-reason>
                      Pause
                    </button>
                    <form method="post" action={`/op/step/${step.id}/pause`} class="kreasons" data-reasons hidden>
                      {hidden}
                      <div style="font-size:14px;font-weight:700;margin-bottom:8px">Why are you pausing?</div>
                      {PAUSE_REASONS.map((r) => (
                        <button type="submit" name="reason" value={r}>
                          {r}
                        </button>
                      ))}
                    </form>
                  </>
                )}
              </div>
            )}
            {together.length > 0 && (
              <p class="kmuted" style="margin:12px 0 0">
                Can run at the same time as {together.map((r) => r.operation_name ?? 'Job').join(', ')} (same Order number).
              </p>
            )}
            {!me && <p class="kmuted" style="margin:12px 0 0">“{user.name}” isn’t an operator in Katana, so you can’t start jobs.</p>}
            {times === null && <p class="kmuted" style="margin:12px 0 0">Start / Pause appear once the office applies the latest database update (Settings → Database).</p>}
            {opRows.length > 1 && (
              <div class="ksteps" aria-label="Steps on this order">
                {opRows.map((r) => (
                  <a class={r.id === step?.id ? 'on' : ''} href={`/op/mo/${mo.id}?step=${r.id}`}>
                    {r.operation_name ?? 'Job'}
                    {r.status === 'COMPLETED' ? ' ✓' : ''}
                  </a>
                ))}
              </div>
            )}
          </section>

          <section class="kcard" aria-label="Print labels" style="display:flex;flex-direction:column">
            <div style="padding:14px 18px 8px;display:flex;align-items:center;gap:8px">
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16181D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 9V2h12v7" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
              <h2 style="margin:0;font-size:15px;font-weight:700">Print labels</h2>
            </div>
            <form method="get" action={`/op/mo/${mo.id}/labels`} target="_blank" data-labels style="margin:0">
              <input type="hidden" name="batch" value={todayBatchCode()} data-label-batch />
              <input type="hidden" name="expiry" value={expiryDefault} data-label-expiry />
              {LABELS.map((l) => (
                <div class="klab">
                  <input type="hidden" name={`n_${l.key}`} value="0" data-n />
                  <button type="button" class="kbox" aria-pressed="false" aria-label={`Select ${l.name}`} data-box>
                    <Tick />
                  </button>
                  <div style="flex:1;min-width:0">
                    <div style="font-size:14px;font-weight:600">{l.name}</div>
                    <div style="font-size:12px;color:var(--k-muted)">{l.size}</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:4px">
                    <button type="button" class="kstep" aria-label={`Fewer ${l.name}`} data-minus>
                      −
                    </button>
                    <span class="num" style="min-width:32px;text-align:center;font-size:15px;font-weight:700" data-q>
                      {defaultCopies(l.key)}
                    </span>
                    <button type="button" class="kstep" aria-label={`More ${l.name}`} data-plus>
                      +
                    </button>
                  </div>
                </div>
              ))}
              <div style="padding:12px 18px 16px;border-top:1px solid var(--k-line2)">
                <button type="submit" class="kbtn dark" style="width:100%;height:50px" data-print disabled>
                  Print 0 labels
                </button>
              </div>
            </form>
          </section>
        </div>

        <section class="kcard kright krecipe" aria-label="Recipe">
          <div class="krh">
            <div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap">
              <h2 style="margin:0;font-size:17px;font-weight:700">
                Recipe for {fmtNum(qty, 2)} {pu}
              </h2>
              <span class="chip">{kindLabel}</span>
            </div>
            <div style="font-size:13px;color:var(--k-muted);margin-top:2px">Tick each ingredient as it goes in · tap a unit to switch</div>
            <div class="kcols">
              <span style="width:32px;flex:none" />
              <span style="flex:1">Ingredient</span>
              <span style="width:90px;text-align:right">Per {pu}</span>
              <span style="width:130px;text-align:right">Total</span>
            </div>
          </div>
          {mo.additional_info && <div style="padding:10px 18px;border-bottom:1px solid var(--k-line2);white-space:pre-wrap;font-size:13px">{mo.additional_info}</div>}
          <div>
            {lines.length ? (
              lines.map((l, i) => {
                const pu1 = bestUnit(l.perUnit, l.units, l.mode);
                const tu = bestUnit(l.total, l.units, l.mode);
                const fp = pu1?.factor || 1;
                const ft = tu?.factor || 1;
                return (
                  <div
                    class={`king${l.missing ? ' missing' : ''}`}
                    data-row={String(i)}
                    data-per={String(l.perUnit)}
                    data-total={String(l.total)}
                    data-f={String(ft)}
                    data-u={tu?.name ?? l.base}
                  >
                    <button type="button" class="kbox tealbox" aria-label={`Mark ${l.name} added`} data-tick>
                      <Tick />
                    </button>
                    <div style="flex:1;min-width:0">
                      <div class="iname">
                        {l.name}
                        {l.missing && <span class="chip late" style="margin-left:8px;font-size:11px;padding:2px 8px">Not in stock</span>}
                      </div>
                      {l.notes && <div class="ksmall">{l.notes}</div>}
                      {l.tracked && closing && (
                        <label class="kbatch">
                          Batch{' '}
                          <select name={`ib_${l.rowId}`} form="closeform" required>
                            <option value="">Pick the batch used…</option>
                            {l.batches.map((b) => (
                              <option value={String(b.batch_id)} selected={b.batch_id === l.picked}>
                                {b.batch_number} · {fmtAmt(Number(b.quantity_in_stock) || 0)} {l.base} in stock
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {l.tracked && !closing && <div class="ksmall">Batch tracked: pick the batch when closing the order</div>}
                      {l.units.length > 1 && (
                        <div class="ubtns">
                          {l.units.map((u) => (
                            <button type="button" class={u === tu ? 'on' : ''} data-f={String(u.factor)} data-u={u.name}>
                              {u.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div class="kper">
                      <div class="v" data-per-out>
                        {fmtAmt(l.perUnit / fp)}
                      </div>
                      <div class="ksmall" data-per-unit>
                        {pu1?.name ?? l.base} per {pu}
                      </div>
                    </div>
                    <div class="ktot">
                      <div class="v">
                        <span data-total-out>{kround(l.total / ft, tu?.name ?? l.base).toLocaleString('en-GB', { maximumFractionDigits: 2 })}</span> <span style="font-size:15px;color:var(--k-ink2)" data-total-unit>{tu?.name ?? l.base}</span>
                      </div>
                      <div class="ksmall">
                        Katana: {fmtAmt(l.total)} {l.base}
                      </div>
                      {closing && (
                        <>
                          <input type="hidden" name={`ia_${l.rowId}`} form="closeform" value={String(kround(l.total / ft, tu?.name ?? l.base) * ft)} data-adj-base />
                          <label class="kadj" data-adj hidden>
                            <input inputmode="decimal" value={String(kround(l.total / ft, tu?.name ?? l.base))} aria-label={`Actual ${l.name} used`} data-adj-in />{' '}
                            <span data-adj-unit>{tu?.name ?? l.base}</span>
                          </label>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <p class="kmuted" style="padding:14px 18px;margin:0">This make order has no recipe rows in Katana.</p>
            )}
          </div>
          {product && (method || (office && methodReady)) && (
            <div class="kmethod">
              <div style="display:flex;align-items:center;gap:8px">
                <h2 style="margin:0;font-size:17px;font-weight:700;flex:1">Method</h2>
                {office && method && (
                  <button type="button" class="kbtn" style="height:36px;font-size:13px" data-edit-method>
                    Edit
                  </button>
                )}
              </div>
              {method && (
                <ol data-method-view>
                  {method.method
                    .split(/\n+/)
                    .map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim())
                    .filter(Boolean)
                    .map((l) => (
                      <li>{l}</li>
                    ))}
                </ol>
              )}
              {office && (
                <form method="post" action={`/op/item/${product.id}/method`} data-method-form hidden={!!method} style="margin:8px 0 0">
                  <input type="hidden" name="back" value={`/op/mo/${mo.id}${step ? `?step=${step.id}` : ''}`} />
                  <textarea name="method" placeholder={'One step per line, e.g.\nPreheat the iCombi to 180°C\nToss the carrots in honey and oil\nRoast 25 minutes, turning once'}>
                    {method?.method ?? ''}
                  </textarea>
                  <button class="kbtn teal" type="submit" style="margin-top:8px;height:44px">
                    Save method
                  </button>
                </form>
              )}
            </div>
          )}
          {step && step.status !== 'COMPLETED' && mo.status !== 'DONE' && (
            <div class="kfoot">
              {canFinish && started ? (
                isLast ? (
                  missingNames.length ? (
                    <div class="kmsg err" style="flex:1">
                      {NOT_AVAILABLE_MSG} ({missingNames.join(', ')})
                    </div>
                  ) : (
                    <form
                      id="closeform"
                      method="post"
                      action={`/op/step/${step.id}/close`}
                      style="display:flex;gap:10px;align-items:center"
                      onsubmit={
                        finalDish
                          ? `return confirm('Send ${mo.order_no.replace(/['\\]/g, '')} to QC? A manager will enter how many were made and close it.')`
                          : `return confirm('Close ${mo.order_no.replace(/['\\]/g, '')}? Katana will add '+this.made.value+' ${pu.replace(/['\\]/g, '')} to stock and use the ingredient amounts shown.')`
                      }
                    >
                      {hidden}
                      <div class="kclose" hidden={finalDish}>
                        <label class="kbatch">
                          Made
                          <input name="made" value={String(qty)} inputmode="decimal" required style="width:90px" data-made data-planned={String(qty)} /> {pu}
                        </label>
                        {productTracked && (
                          <label class="kbatch">
                            Batch code
                            <input name="batch" value={todayBatchCode()} required maxlength={40} style="width:100px" />
                          </label>
                        )}
                        {productTracked && (
                          <label class="kbatch">
                            Use by
                            <input type="date" name="expiry" value={expiryDefault} style="width:150px" />
                          </label>
                        )}
                      </div>
                      <button class="kbtn teal" type="submit" style="flex:1;min-width:220px;height:60px;font-size:18px;display:flex;align-items:center;justify-content:center;gap:10px" data-done>
                        <Tick /> <span data-done-label data-qc={finalDish ? '1' : undefined}>{finalDish ? 'Done, send to QC' : 'Done as recipe'}</span>
                      </button>
                    </form>
                  )
                ) : (
                  <form method="post" action={`/op/step/${step.id}/done`}>
                    {hidden}
                    <button class="kbtn teal" type="submit" style="width:100%;height:60px;font-size:18px;display:flex;align-items:center;justify-content:center;gap:10px">
                      <Tick /> {step.operation_name ?? 'Job'} done
                    </button>
                  </form>
                )
              ) : (
                <span class="kmuted" style="flex:1">{canStart ? 'Press Start to begin. You can finish the job here when it’s done.' : 'Only the person on this job can finish it.'}</span>
              )}
              {closing && !missingNames.length && (
                <button type="button" class="kbtn" style="height:60px" data-adjust>
                  Used different amounts
                </button>
              )}
            </div>
          )}
        </section>
      </div>
      <script
        dangerouslySetInnerHTML={{
          __html: `
${KROUND_JS}
const ratio=()=>{const md=document.querySelector('[data-made]');return md&&Number(md.dataset.planned)>0&&Number(md.value)>0?Number(md.value)/Number(md.dataset.planned):1};
const showRow=tr=>{const f=Number(tr.dataset.f)||1,u=tr.dataset.u,t=Number(tr.dataset.total)*ratio()/f;
  tr.querySelector('[data-total-out]').textContent=krs(t,u);
  const i=tr.querySelector('[data-adj-in]');if(i){if(!i.dataset.touched)i.value=String(kr(t,u));tr.querySelector('[data-adj-unit]').textContent=u}};
const fmt=n=>{const a=Math.abs(n);return a>=10?n.toLocaleString('en-GB',{maximumFractionDigits:1}):a>=1?n.toLocaleString('en-GB',{maximumFractionDigits:2}):String(Number(n.toPrecision(3)))};
// unit buttons
document.querySelectorAll('.king').forEach(tr=>{tr.querySelectorAll('.ubtns button').forEach(b=>b.addEventListener('click',()=>{
  const f=Number(b.dataset.f)||1,u=b.dataset.u,of=Number(tr.dataset.f)||1;
  tr.querySelector('[data-per-out]').textContent=fmt(Number(tr.dataset.per)/f);
  tr.querySelector('[data-per-unit]').textContent=u+' per ${pu.replace(/[^\w ]/g, '')}';
  const i=tr.querySelector('[data-adj-in]');if(i&&i.dataset.touched)i.value=String(kr(Number(i.value)*of/f,u));
  tr.dataset.f=String(f);tr.dataset.u=u;showRow(tr);
  tr.querySelector('[data-total-unit]').textContent=u;
  tr.querySelectorAll('.ubtns button').forEach(x=>x.classList.toggle('on',x===b));
}))});
// ingredient ticks, remembered on this tablet for this order
const tk='op-ticks-${mo.id}';let ticks={};try{ticks=JSON.parse(localStorage.getItem(tk)||'{}')}catch(e){}
document.querySelectorAll('.king').forEach(tr=>{const b=tr.querySelector('[data-tick]'),i=tr.dataset.row;
  const set=on=>{b.classList.toggle('on',on);tr.classList.toggle('ticked',on);b.setAttribute('aria-pressed',on?'true':'false')};set(!!ticks[i]);
  b.addEventListener('click',()=>{ticks[i]=!ticks[i];localStorage.setItem(tk,JSON.stringify(ticks));set(ticks[i])})});
// live clock
const ck=document.querySelector('.kclock[data-run]');if(ck){const s0=Number(ck.dataset.secs)||0,n=Number(ck.dataset.run)||1,t0=Date.now();
  const p=x=>String(x).padStart(2,'0');setInterval(()=>{const s=Math.round(s0+n*(Date.now()-t0)/1000);ck.textContent=Math.floor(s/3600)+':'+p(Math.floor(s%3600/60))+':'+p(s%60)},1000)}
const em=document.querySelector('[data-edit-method]');if(em)em.addEventListener('click',()=>{const f=document.querySelector('[data-method-form]');f.hidden=!f.hidden});
// made quantity scales ingredient amounts; "Used different amounts" lets the operator type them
const mdl=document.querySelector('[data-made]'),adjB=document.querySelector('[data-adjust]');let adjusting=false;
const scale=()=>{document.querySelectorAll('.king').forEach(showRow);updLabel()};
// what goes to Katana: the rounded amount shown (or typed), in Katana's unit
const cf=document.getElementById('closeform');if(cf)cf.addEventListener('submit',()=>{document.querySelectorAll('.king').forEach(tr=>{const h=tr.querySelector('[data-adj-base]');if(!h)return;
  const f=Number(tr.dataset.f)||1,u=tr.dataset.u,i=tr.querySelector('[data-adj-in]');
  const shown=adjusting&&i&&i.value.trim()!==''?Number(i.value):kr(Number(tr.dataset.total)*ratio()/f,u);
  h.value=String(Math.round(shown*f*1e6)/1e6)});let t=cf.querySelector('[name=amounts_typed]');if(!t){t=document.createElement('input');t.type='hidden';t.name='amounts_typed';cf.appendChild(t)}t.value=adjusting?'1':''},true);
const updLabel=()=>{const l=document.querySelector('[data-done-label]');if(!l||l.dataset.qc)return;const p=Number(mdl&&mdl.dataset.planned),m=Number(mdl&&mdl.value);
  l.textContent=adjusting?'Done with these amounts':(mdl&&m!==p?'Done: '+fmt(m)+' made':'Done as recipe')};
if(mdl){mdl.addEventListener('input',scale)}
document.querySelectorAll('[data-adj-in]').forEach(i=>i.addEventListener('input',()=>{i.dataset.touched='1'}));
if(adjB)adjB.addEventListener('click',()=>{adjusting=!adjusting;adjB.textContent=adjusting?'Cancel':'Used different amounts';
  document.querySelectorAll('[data-adj]').forEach(l=>{l.hidden=!adjusting});updLabel()});
// pause asks for a reason
const ask=document.querySelector('[data-ask-reason]');if(ask)ask.addEventListener('click',()=>{const f=document.querySelector('[data-reasons]');f.hidden=!f.hidden});
// labels: tick a type, set copies, print
const lf=document.querySelector('[data-labels]');if(lf){lf.addEventListener('submit',()=>{const b=document.querySelector('#closeform [name=batch]');if(b)lf.querySelector('[data-label-batch]').value=b.value;const x=document.querySelector('#closeform [name=expiry]');if(x)lf.querySelector('[data-label-expiry]').value=x.value});const pb=lf.querySelector('[data-print]');
  const sum=()=>{let t=0;lf.querySelectorAll('.klab').forEach(r=>{const on=r.querySelector('[data-box]').classList.contains('on'),q=Number(r.querySelector('[data-q]').textContent)||0;r.querySelector('[data-n]').value=on?q:0;if(on)t+=q});pb.textContent='Print '+t+' label'+(t===1?'':'s');pb.disabled=!t};
  lf.querySelectorAll('.klab').forEach(r=>{const b=r.querySelector('[data-box]'),q=r.querySelector('[data-q]');
    b.addEventListener('click',()=>{b.classList.toggle('on');b.setAttribute('aria-pressed',b.classList.contains('on'));sum()});
    r.querySelector('[data-minus]').addEventListener('click',()=>{q.textContent=Math.max(1,(Number(q.textContent)||1)-1);sum()});
    r.querySelector('[data-plus]').addEventListener('click',()=>{q.textContent=(Number(q.textContent)||0)+1;sum()})});sum()}
`,
        }}
      />
    </KShell>,
  );
});

// ---------- Method: office edits it from the job screen ----------

operatorRoutes.post('/item/:id{[0-9]+}/method', async (c) => {
  const user = c.get('user')!;
  const f = await c.req.parseBody();
  const backRaw = String(f['back'] ?? '/op');
  const back = /^\/op(\/mo\/[0-9]+(\?step=[0-9]+)?)?$/.test(backRaw) ? backRaw : '/op';
  if (user.role === 'operator') return c.redirect(withMsg(back, 'Only the office can change the method.', false));
  const itemId = Number(c.req.param('id'));
  const text = String(f['method'] ?? '').replace(/\r/g, '').trim().slice(0, 8000);
  try {
    const before = await c.env.DB.prepare('SELECT method FROM item_method WHERE item_id = ?').bind(itemId).first<{ method: string }>();
    if (text)
      await c.env.DB.prepare(
        `INSERT INTO item_method (item_id, method, updated_by, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET method = excluded.method, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      )
        .bind(itemId, text, user.id, new Date().toISOString())
        .run();
    else await c.env.DB.prepare('DELETE FROM item_method WHERE item_id = ?').bind(itemId).run();
    await audit(c.env.DB, user.id, 'item', itemId, 'method', { before: before?.method ?? null, after: text || null });
    return c.redirect(withMsg(back, 'Method saved.'));
  } catch {
    return c.redirect(withMsg(back, 'Apply the latest database update (Settings → Database) first.', false));
  }
});
