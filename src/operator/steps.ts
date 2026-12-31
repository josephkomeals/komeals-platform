// Kitchen app: Start / Pause / Done on a make order step, and "Done as recipe" to close the whole order.
// Agreed with Joseph on 12 Dec 2026. What each button writes to Katana:
//   Start          step status In progress (and assign the operator if nobody is assigned). No stock change.
//   Pause          step status Paused, actual time = time worked so far. No stock change.
//   Done           step status Completed, actual time = time worked, completed by = operator. No stock change.
//   Done as recipe Done on the last open step, then the make order status Done: Katana adds the planned quantity
//                  to stock and uses the ingredients as the recipe says. Only offered when every other step is done.
// Our own clock (op_step_time) is the record of who worked when; every press goes in the audit log.

import { Hono } from 'hono';
import type { AppEnv, User } from '../shared/types';
import { withMsg } from '../modules/production/common';
import { audit } from '../shared/auth';
import { cachedKatana, dropKatanaCache, katanaGet } from '../modules/production/katana';
import { batchesInStock, batchTracked, kroundBase, notAvailable, NOT_AVAILABLE_MSG, qcOn, todayBatchCode, variantUoms } from './batches';

const BASE = 'https://api.katanamrp.com/v1';

export type StepRow = {
  id: number;
  manufacturing_order_id: number;
  operation_name: string | null;
  status: string;
  rank: number;
  type?: string | null;
  total_actual_time: string | number | null;
  assigned_operators: { operator_id: number; name: string }[];
  completed_by_operators?: { operator_id: number; name: string }[];
};
type Operator = { id: number; operator_name: string };

export type StepTime = {
  id: number;
  katana_row_id: number;
  katana_mo_id: number;
  operation_name: string | null;
  user_id: number;
  operator_name: string;
  started_at: string;
  ended_at: string | null;
  end_reason: string | null;
  base_seconds: number;
  note?: string | null;
};

/** A change to one Katana record. Throws with Katana's own explanation when it refuses. */
async function katanaPatch(key: string, path: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.ok) return;
  if (res.status === 429) throw new Error('Katana is busy (too many requests this minute). Wait a minute and try again.');
  let why = '';
  const text = await res.text().catch(() => '');
  try {
    const j = JSON.parse(text) as { message?: string; details?: { path?: string; message?: string }[] };
    why = [j.message, ...(j.details ?? []).map((d) => [d.path, d.message].filter(Boolean).join(' '))].filter(Boolean).join(' · ');
  } catch {
    why = text.slice(0, 300);
  }
  throw new Error(`Katana answered ${res.status}${why ? `: ${why}` : '.'}`);
}

/** Katana's operator list changes rarely: keep it 10 minutes, shared by every tablet. */
export const operatorsCached = (db: D1Database, key: string) =>
  cachedKatana(db, 'op_operators', 600, async () => (await katanaGet<Operator>(key, '/operators?limit=250')).data.map((o) => ({ id: o.id, operator_name: o.operator_name })));

const readRow = async (key: string, id: string | number) => (await katanaGet<StepRow>(key, `/manufacturing_order_operation_rows?ids=${id}`)).data[0];

/** The Katana operator for this app user: matched by full name, then first name. */
function operatorFor(ops: Operator[], userName: string) {
  const full = userName.trim().toLowerCase();
  const first = full.split(/\s+/)[0];
  return ops.find((o) => o.operator_name.trim().toLowerCase() === full) ?? ops.find((o) => o.operator_name.trim().toLowerCase() === first) ?? null;
}

/** All clock rows for one make order (empty if the database update isn't applied yet). */
export async function stepTimesForMo(db: D1Database, moId: number | string): Promise<StepTime[] | null> {
  try {
    return (await db.prepare('SELECT * FROM op_step_time WHERE katana_mo_id = ? ORDER BY started_at').bind(Number(moId)).all<StepTime>()).results;
  } catch {
    return null;
  }
}

/** Seconds worked on a step: Katana's time before our first stretch, plus every stretch (open ones up to now). */
export function workedSeconds(times: StepTime[], rowId: number, now = Date.now()) {
  const mine = times.filter((t) => t.katana_row_id === rowId);
  if (!mine.length) return 0;
  const base = Number(mine[0].base_seconds) || 0;
  return base + mine.reduce((s, t) => s + Math.max(0, ((t.ended_at ? Date.parse(t.ended_at) : now) - Date.parse(t.started_at)) / 1000), 0);
}

export const fmtDuration = (sec: number) => {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export const stepRoutes = new Hono<AppEnv>();

type Ctx = { user: User; key: string; db: D1Database; rowId: string; back: string; form: Record<string, unknown> };

async function setup(c: { get: (k: 'user') => User | undefined; env: AppEnv['Bindings']; req: { param: (k: string) => string; parseBody: () => Promise<Record<string, unknown>> } }): Promise<Ctx | string> {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const rowId = c.req.param('id');
  const form = await c.req.parseBody();
  const moId = String(form['mo'] ?? '');
  const back = /^[0-9]+$/.test(moId) ? `/op/mo/${moId}?step=${rowId}` : '/op';
  if (!key) return withMsg(back, 'This app can’t reach Katana yet.', false);
  return { user, key, db: c.env.DB, rowId, back, form };
}

/** Close the open stretches on a step (all of them, or one person's), stamped now. */
async function closeStretches(db: D1Database, rowId: number, reason: 'pause' | 'done' | 'close', userId?: number, note?: string) {
  const now = new Date().toISOString();
  if (userId == null) await db.prepare('UPDATE op_step_time SET ended_at = ?, end_reason = ? WHERE katana_row_id = ? AND ended_at IS NULL').bind(now, reason, rowId).run();
  else await db.prepare('UPDATE op_step_time SET ended_at = ?, end_reason = ? WHERE katana_row_id = ? AND user_id = ? AND ended_at IS NULL').bind(now, reason, rowId, userId).run();
  if (note) {
    // The reason column arrives with database update 0021; without it the pause still works.
    try {
      await db.prepare('UPDATE op_step_time SET note = ? WHERE katana_row_id = ? AND ended_at = ?').bind(note, rowId, now).run();
    } catch {
      /* update 0021 not applied yet */
    }
  }
}

export const PAUSE_REASONS = ['Break', 'Waiting on ingredients', 'Kashrut check', 'Equipment issue', 'Helping another job'];

const canFinish = (user: User, row: StepRow, me: Operator | null, times: StepTime[]) =>
  user.role !== 'operator' ||
  times.some((t) => t.katana_row_id === row.id && t.user_id === user.id) ||
  (!!me && row.assigned_operators.some((o) => o.operator_id === me.id));

/** Close our clock on steps that were finished outside the app (in Katana, or the order was closed there). */
export async function dropFinished(db: D1Database, key: string, running: StepTime[]) {
  if (!running.length) return running;
  const q = running.map((r) => `ids[]=${r.katana_row_id}`).join('&');
  let rows: StepRow[] = [];
  try {
    rows = (await katanaGet<StepRow>(key, `/manufacturing_order_operation_rows?${q}&limit=50`)).data;
  } catch {
    return running; // Katana busy: leave things as they are
  }
  const keep: StepTime[] = [];
  for (const r of running) {
    const k = rows.find((x) => x.id === r.katana_row_id);
    if (!k || k.status === 'COMPLETED') await db.prepare("UPDATE op_step_time SET ended_at = ?, end_reason = 'done', note = COALESCE(note, 'Finished outside the Kitchen app') WHERE id = ?").bind(new Date().toISOString(), r.id).run().catch(async () => {
      await db.prepare("UPDATE op_step_time SET ended_at = ?, end_reason = 'done' WHERE id = ?").bind(new Date().toISOString(), r.id).run();
    });
    else keep.push(r);
  }
  return keep;
}

/** Jobs that may run at the same time: on the same make order, and matching tasks or machine steps (by name)
 *  in the item's Production section that share an Order number. */
export async function sameTimeRanks(db: D1Database, variantId: number) {
  const ranks = new Map<string, number>();
  const it = await db.prepare('SELECT id FROM items WHERE katana_variant_id = ?').bind(variantId).first<{ id: number }>();
  if (!it) return ranks;
  const tasks = (await db.prepare('SELECT name, rank FROM item_tasks WHERE item_id = ?').bind(it.id).all<{ name: string; rank: number }>()).results;
  const steps = (await db.prepare('SELECT machine_type AS name, rank FROM item_steps WHERE item_id = ?').bind(it.id).all<{ name: string; rank: number }>()).results;
  for (const t of [...tasks, ...steps]) if (t.name) ranks.set(t.name.trim().toLowerCase(), Number(t.rank));
  return ranks;
}

async function canRunTogether(db: D1Database, key: string, row: StepRow, running: StepTime[]) {
  if (running.some((r) => r.katana_mo_id !== row.manufacturing_order_id)) return false;
  const res = await fetch(`${BASE}/manufacturing_orders/${row.manufacturing_order_id}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
  if (!res.ok) return false;
  const ranks = await sameTimeRanks(db, ((await res.json()) as { variant_id: number }).variant_id);
  const mine = ranks.get((row.operation_name ?? '').trim().toLowerCase());
  return mine != null && running.every((r) => ranks.get((r.operation_name ?? '').trim().toLowerCase()) === mine);
}

// ---------- Start ----------

stepRoutes.post('/step/:id{[0-9]+}/start', async (c) => {
  const s = await setup(c);
  if (typeof s === 'string') return c.redirect(s);
  const { user, key, db, rowId, back } = s;
  try {
    const me = operatorFor(await operatorsCached(db, key), user.name);
    if (!me) return c.redirect(withMsg(back, `“${user.name}” isn’t an operator in Katana yet. Ask the office to add you there.`, false));
    const row = await readRow(key, rowId);
    if (!row) return c.redirect(withMsg(back, 'That job no longer exists in Katana.', false));
    if (row.status === 'COMPLETED') return c.redirect(withMsg(back, `${row.operation_name ?? 'This job'} is already done.`, false));
    if (row.status === 'BLOCKED') return c.redirect(withMsg(back, `${row.operation_name ?? 'This job'} is blocked in Katana, so it can’t start yet.`, false));
    const others = row.assigned_operators.filter((o) => o.operator_id !== me.id);
    if (row.assigned_operators.length && others.length === row.assigned_operators.length)
      return c.redirect(withMsg(back, `This job is assigned to ${others.map((o) => o.name).join(', ')}.`, false));
    let running: StepTime[];
    try {
      running = (await db.prepare('SELECT * FROM op_step_time WHERE user_id = ? AND ended_at IS NULL').bind(user.id).all<StepTime>()).results;
    } catch {
      return c.redirect(withMsg(back, 'The office needs to apply the latest database update (Settings → Database) before jobs can be started.', false));
    }
    if (running.some((r) => r.katana_row_id === row.id)) return c.redirect(withMsg(back, 'You’ve already started this job.'));
    running = await dropFinished(db, key, running);
    if (running.length && !(await canRunTogether(db, key, row, running))) {
      const r0 = running[0];
      const mo = await fetch(`${BASE}/manufacturing_orders/${r0.katana_mo_id}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } })
        .then((x) => (x.ok ? (x.json() as Promise<{ order_no: string }>) : null))
        .catch(() => null);
      return c.redirect(
        withMsg(
          back,
          `You still have ${r0.operation_name ?? 'a job'}${mo ? ` on ${mo.order_no}` : ''} running (started ${new Date(r0.started_at).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}). Open it from the banner on the jobs list and pause or finish it first.`,
          false,
        ),
      );
    }

    const earlier = await db.prepare('SELECT COUNT(*) AS n FROM op_step_time WHERE katana_row_id = ?').bind(row.id).first<{ n: number }>();
    const base = earlier?.n ? 0 : Math.round(Number(row.total_actual_time) || 0);
    await db
      .prepare('INSERT INTO op_step_time (katana_row_id, katana_mo_id, operation_name, user_id, operator_name, started_at, base_seconds) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(row.id, row.manufacturing_order_id, row.operation_name, user.id, me.operator_name, new Date().toISOString(), base)
      .run();

    const body: Record<string, unknown> = {};
    if (row.status !== 'IN_PROGRESS') body.status = 'IN_PROGRESS';
    if (!row.assigned_operators.length) body.assigned_operators = [{ operator_id: me.id }];
    let ok = true;
    if (Object.keys(body).length) {
      await katanaPatch(key, `/manufacturing_order_operation_rows/${row.id}`, body);
      const after = await readRow(key, row.id);
      ok = after?.status === 'IN_PROGRESS';
    }
    await dropKatanaCache(db, 'op_jobs');
    await audit(db, user.id, 'katana_operation', row.id, 'start', { mo: row.manufacturing_order_id, operation: row.operation_name, operator: me.operator_name, katana: body, verified: ok });
    return c.redirect(ok ? withMsg(back, `${row.operation_name ?? 'Job'} started. The clock is running.`) : withMsg(back, 'Started here, but Katana doesn’t show it as in progress yet. Check again in a minute.', false));
  } catch (e) {
    return c.redirect(withMsg(back, `Couldn't start in Katana: ${(e as Error).message}`, false));
  }
});

// ---------- Pause ----------

stepRoutes.post('/step/:id{[0-9]+}/pause', async (c) => {
  const s = await setup(c);
  if (typeof s === 'string') return c.redirect(s);
  const { user, key, db, rowId, back, form } = s;
  const reason = PAUSE_REASONS.find((r) => r === String(form['reason'] ?? '')) ?? null;
  try {
    const me = operatorFor(await operatorsCached(db, key), user.name);
    const row = await readRow(key, rowId);
    if (!row) return c.redirect(withMsg(back, 'That job no longer exists in Katana.', false));
    const times = (await stepTimesForMo(db, row.manufacturing_order_id)) ?? [];
    if (!canFinish(user, row, me, times)) return c.redirect(withMsg(back, 'Only the person working on this job, or the office, can pause it.', false));
    // An operator pauses their own clock; an office user pauses everyone's on this step.
    await closeStretches(db, row.id, 'pause', user.role === 'operator' ? user.id : undefined, reason ?? undefined);
    const stillOpen = (await stepTimesForMo(db, row.manufacturing_order_id))!.filter((t) => t.katana_row_id === row.id && !t.ended_at);
    const secs = Math.round(workedSeconds((await stepTimesForMo(db, row.manufacturing_order_id))!, row.id));
    // Katana refuses an actual time on a step that isn't completed (422), so Pause only changes the status.
    // Our clock keeps the time; Done writes the total to Katana.
    const body: Record<string, unknown> = {};
    if (!stillOpen.length && row.status !== 'COMPLETED' && row.status !== 'PAUSED') body.status = 'PAUSED';
    if (body.status) await katanaPatch(key, `/manufacturing_order_operation_rows/${row.id}`, body);
    const after = body.status ? await readRow(key, row.id) : row;
    const ok = !!after && (body.status ? after.status === 'PAUSED' : true);
    await dropKatanaCache(db, 'op_jobs');
    await audit(db, user.id, 'katana_operation', row.id, 'pause', { mo: row.manufacturing_order_id, operation: row.operation_name, reason, katana: body, verified: ok });
    return c.redirect(
      ok
        ? withMsg(back, `${row.operation_name ?? 'Job'} paused after ${fmtDuration(secs)}.${stillOpen.length ? ' Someone else is still working on it.' : ''}`)
        : withMsg(back, 'Paused here, but Katana doesn’t show it yet. Check again in a minute.', false),
    );
  } catch (e) {
    return c.redirect(withMsg(back, `Couldn't pause in Katana: ${(e as Error).message}`, false));
  }
});

// ---------- Done (one step), and Done as recipe (last step + close the order) ----------

async function finishStep(db: D1Database, key: string, user: User, me: Operator | null, row: StepRow, reason: 'done' | 'close') {
  await closeStretches(db, row.id, reason);
  const times = (await stepTimesForMo(db, row.manufacturing_order_id)) ?? [];
  const secs = Math.round(workedSeconds(times, row.id));
  const names = [...new Set(times.filter((t) => t.katana_row_id === row.id).map((t) => t.operator_name))];
  const completedBy = names.length ? names.map((name) => ({ name })) : me ? [{ operator_id: me.id }] : [];
  const body: Record<string, unknown> = { status: 'COMPLETED' };
  if (completedBy.length) body.completed_by_operators = completedBy;
  await katanaPatch(key, `/manufacturing_order_operation_rows/${row.id}`, body);
  // The actual time goes in a second change, once the step is completed (Katana refuses it on an open step).
  // Only for time-based steps (process, setup): fixed-cost and per-unit steps have no time in Katana.
  let timeNote: string | null = null;
  if (times.some((t) => t.katana_row_id === row.id) && (row.type === 'process' || row.type === 'setup')) {
    body.total_actual_time = secs; // only our clock's time; never invent one
    try {
      await katanaPatch(key, `/manufacturing_order_operation_rows/${row.id}`, { total_actual_time: secs });
    } catch (e) {
      // Not worth stopping the job for: the time stays in our clock and the audit log.
      timeNote = (e as Error).message;
      delete body.total_actual_time;
    }
  }
  if (timeNote) body.time_not_saved = timeNote;
  const after = await readRow(key, row.id);
  const ok = after?.status === 'COMPLETED' && (body.total_actual_time == null || Math.abs(Number(after.total_actual_time) - secs) < 2);
  return { ok, secs, body };
}

stepRoutes.post('/step/:id{[0-9]+}/done', async (c) => {
  const s = await setup(c);
  if (typeof s === 'string') return c.redirect(s);
  const { user, key, db, rowId, back } = s;
  try {
    const me = operatorFor(await operatorsCached(db, key), user.name);
    const row = await readRow(key, rowId);
    if (!row) return c.redirect(withMsg(back, 'That job no longer exists in Katana.', false));
    if (row.status === 'COMPLETED') return c.redirect(withMsg(back, `${row.operation_name ?? 'This job'} is already done.`));
    const times = (await stepTimesForMo(db, row.manufacturing_order_id)) ?? [];
    if (!canFinish(user, row, me, times)) return c.redirect(withMsg(back, 'Only the person working on this job, or the office, can finish it.', false));
    const r = await finishStep(db, key, user, me, row, 'done');
    await dropKatanaCache(db, 'op_jobs');
    await audit(db, user.id, 'katana_operation', row.id, 'done', { mo: row.manufacturing_order_id, operation: row.operation_name, katana: r.body, verified: r.ok });
    return c.redirect(r.ok ? withMsg(back, `${row.operation_name ?? 'Job'} done (${fmtDuration(r.secs)}).`) : withMsg(back, 'Marked done here, but Katana doesn’t show it yet. Check again in a minute.', false));
  } catch (e) {
    return c.redirect(withMsg(back, `Couldn't finish in Katana: ${(e as Error).message}`, false));
  }
});

stepRoutes.post('/step/:id{[0-9]+}/close', async (c) => {
  const s = await setup(c);
  if (typeof s === 'string') return c.redirect(s);
  const r = await closeImpl(s.db, s.key, s.user, Number(s.rowId), s.form, 'kitchen');
  return c.redirect(withMsg(r.to === 'list' ? '/op' : s.back, r.message, r.ok));
});

export type CloseResult = { ok: boolean; message: string; to: 'list' | 'back'; sentToQc?: boolean };

/** For the managers app's QC: close a final dish's order in Katana with QC's made / batch / expiry on top of
 *  what the operator saved (op_pending_close.form_json). Same checks and writes as the Kitchen close. */
export async function closeMakeOrder(env: { DB: D1Database; KATANA_API_KEY?: string }, user: User, moId: number, form: Record<string, unknown>): Promise<CloseResult> {
  const key = env.KATANA_API_KEY;
  if (!key) return { ok: false, message: 'This app can’t reach Katana yet.', to: 'back' };
  let rowId: number | null = null;
  try {
    rowId = (await env.DB.prepare('SELECT row_id FROM op_pending_close WHERE katana_mo_id = ?').bind(moId).first<{ row_id: number }>())?.row_id ?? null;
  } catch {
    /* update 0024 not applied */
  }
  if (!rowId) {
    const rows = (await katanaGet<StepRow>(key, `/manufacturing_order_operation_rows?manufacturing_order_id=${moId}&limit=100`)).data;
    const open = rows.filter((r) => r.status !== 'COMPLETED');
    rowId = (open.length === 1 ? open[0] : rows[rows.length - 1])?.id ?? null;
  }
  if (!rowId) return { ok: false, message: 'This order has no steps in Katana.', to: 'back' };
  return closeImpl(env.DB, key, user, rowId, form, 'qc');
}

async function closeImpl(db: D1Database, key: string, user: User, rowId: number, form: Record<string, unknown>, via: 'kitchen' | 'qc'): Promise<CloseResult> {
  const fail = (message: string): CloseResult => ({ ok: false, message, to: 'back' });
  try {
    const me = operatorFor(await operatorsCached(db, key), user.name);
    const row = await readRow(key, rowId);
    if (!row) return fail('That job no longer exists in Katana.');
    const moId = row.manufacturing_order_id;
    const all = (await katanaGet<StepRow>(key, `/manufacturing_order_operation_rows?manufacturing_order_id=${moId}&limit=100`)).data;
    const open = all.filter((r) => r.id !== row.id && r.status !== 'COMPLETED');
    if (open.length) return fail(`Finish ${open.map((r) => r.operation_name ?? 'the other jobs').join(', ')} first.`);
    const moRes = await fetch(`${BASE}/manufacturing_orders/${moId}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
    if (!moRes.ok) throw new Error(`Katana answered ${moRes.status}.`);
    const mo = (await moRes.json()) as { status: string; order_no: string; variant_id: number; planned_quantity: number | string; location_id?: number; additional_info?: string | null; is_linked_to_sales_order?: boolean };
    if (mo.status === 'DONE') return fail(`${mo.order_no} is already done.`);
    const times = (await stepTimesForMo(db, moId)) ?? [];
    if (!canFinish(user, row, me, times)) return fail('Only the person working on this job, or the office, can finish it.');

    // Checks before anything is written: every ingredient in stock, and a batch for every batch-tracked one.
    type RRow = { id: number; variant_id: number; planned_quantity_per_unit: number | string; total_actual_quantity: number | string | null; ingredient_availability?: string | null };
    const recipe = (await katanaGet<RRow>(key, `/manufacturing_order_recipe_rows?manufacturing_order_id=${moId}&limit=250`)).data;
    if (recipe.some((r) => notAvailable(r.ingredient_availability))) return fail(NOT_AVAILABLE_MSG);
    const tracked = await batchTracked(key, [mo.variant_id, ...recipe.map((r) => r.variant_id)]);
    // Quantities: how much was made, and what each ingredient really used. Missing ingredient amounts follow
    // the made quantity (e.g. 80 of 100 kg made → 80% of each ingredient).
    const planned = Number(mo.planned_quantity) || 0;
    const madeRaw = String(form['made'] ?? '').trim();
    const made = madeRaw === '' ? planned : Number(madeRaw);
    if (!(made > 0) || made > planned * 20) return fail('Enter how much was made (more than 0).');
    const current = (r: RRow) => (r.total_actual_quantity != null ? Number(r.total_actual_quantity) : (Number(r.planned_quantity_per_unit) || 0) * planned);
    const uoms = via === 'qc' ? await variantUoms(key, recipe.map((r) => r.variant_id)) : new Map<number, string>();
    const amounts = new Map<number, number>();
    for (const r of recipe) {
      const typed = String(form[`ia_${r.id}`] ?? '').trim();
      const v = typed !== '' ? Number(typed) : planned > 0 ? current(r) * (made / planned) : current(r);
      if (!(v >= 0) || !Number.isFinite(v)) return fail('One of the ingredient amounts isn’t a number.');
      amounts.set(r.id, typed === '' && via === 'qc' ? kroundBase(v, uoms.get(r.variant_id)) : Math.round(v * 100000) / 100000);
    }
    const ingBatches: { row: RRow; batchId: number; qty: number }[] = [];
    for (const r of recipe.filter((x) => tracked.has(x.variant_id) && (amounts.get(x.id) ?? 0) > 0)) {
      const picked = Number(form[`ib_${r.id}`]);
      if (!picked) return fail('Pick the batch used for every batch-tracked ingredient (the orange boxes).');
      const inStock = await batchesInStock(key, r.variant_id, mo.location_id);
      if (!inStock.some((b) => b.batch_id === picked)) return fail('One of the picked batches has no stock left in Katana. Pick again.');
      ingBatches.push({ row: r, batchId: picked, qty: amounts.get(r.id)! });
    }
    // Items with Quality check on (or, before that setting exists, final dishes) are closed by a manager's QC: save what the operator entered and stop here.
    if (via === 'kitchen' && ((await qcOn(db, mo.variant_id)) ?? !!mo.is_linked_to_sales_order)) return await sendToQc(db, key, user, me, row, mo.order_no, form);

    const outTracked = tracked.has(mo.variant_id);
    const batchCode = String(form['batch'] ?? '').trim().slice(0, 40) || (via === 'qc' ? todayBatchCode() : '');
    if (outTracked && !batchCode) return fail('Enter the batch code for what you made.');
    const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(form['expiry'] ?? '')) ? String(form['expiry']) : null;

    // Ingredients: real amounts (only where they differ) and the batch each batch-tracked one came from.
    const changedIng: { recipe_row: number; before: number; after: number }[] = [];
    for (const r of recipe) {
      const after = amounts.get(r.id)!;
      const body: Record<string, unknown> = {};
      if (Math.abs(after - current(r)) > 1e-6) {
        body.total_actual_quantity = after;
        changedIng.push({ recipe_row: r.id, before: current(r), after });
      }
      const b = ingBatches.find((x) => x.row.id === r.id);
      if (b) body.traceability = [{ batch_id: b.batchId, quantity: String(b.qty) }];
      if (Object.keys(body).length) await katanaPatch(key, `/manufacturing_order_recipe_rows/${r.id}`, body);
    }
    // Output batch: use the item's batch with this code if it exists, otherwise create it.
    let outBatchId: number | null = null;
    if (outTracked) {
      const existing = (await katanaGet<{ batch_id: number | null; batch_number: string | null }>(key, `/batch_stocks?variant_id=${mo.variant_id}&batch_number=${encodeURIComponent(batchCode)}&include_empty=true&limit=5`)).data.find(
        (b) => b.batch_id != null && b.batch_number === batchCode,
      );
      if (existing) outBatchId = existing.batch_id;
      else {
        const res = await fetch(`${BASE}/batches`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            batch_number: batchCode,
            variant_id: mo.variant_id,
            batch_created_date: new Date().toISOString(),
            ...(expiry ? { expiration_date: `${expiry}T10:00:00.000Z` } : {}),
          }),
        });
        if (!res.ok) throw new Error(`Katana wouldn't create batch ${batchCode} (${res.status}).`);
        outBatchId = ((await res.json()) as { id: number }).id;
      }
      if (existing && expiry) await katanaPatch(key, `/batch_stocks/${outBatchId}`, { expiration_date: `${expiry}T10:00:00.000Z` });
    }
    // The order: how much was made (if not the plan), its batch, and a note of who closed it on which app —
    // Katana's own activity log always shows the API key's owner, so the note says who really did it.
    // This all goes in BEFORE the last step is completed: completing it can make Katana record the output
    // in its own default batch (e.g. "MO-1613 Shabbos Box") instead of ours.
    const who = me?.operator_name ?? user.name;
    const stamp = new Date().toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const stepNames = [...new Set(times.map((t) => `${t.operation_name ?? 'Job'}: ${t.operator_name}`))];
    const note = `${stamp} - ${via === 'qc' ? `Approved in QC by ${user.name} (made by ${stepNames.length ? [...new Set(times.map((t) => t.operator_name))].join(', ') : 'the kitchen'}; ` : `Done as recipe by ${who} on the Kitchen app (`}${made} made${outTracked ? `, batch ${batchCode}` : ''}${expiry ? `, use by ${expiry}` : ''}${stepNames.length ? `; ${stepNames.join(', ')}` : ''})`;
    const moBody: Record<string, unknown> = { additional_info: mo.additional_info ? `${mo.additional_info}\n${note}` : note };
    if (Math.abs(made - planned) > 1e-9) moBody.actual_quantity = made;
    if (outBatchId) moBody.traceability = [{ batch_id: outBatchId, quantity: String(made) }];
    await katanaPatch(key, `/manufacturing_orders/${moId}`, moBody);

    let step = { ok: true, secs: 0, body: {} as Record<string, unknown> };
    if (row.status !== 'COMPLETED') step = await finishStep(db, key, user, me, row, 'close');
    if (!step.ok) {
      await audit(db, user.id, 'katana_operation', row.id, 'done', { mo: moId, operation: row.operation_name, katana: step.body, verified: false });
      return fail('The last job didn’t show as done in Katana, so the order wasn’t closed. Check again in a minute.');
    }
    const mid = (await (await fetch(`${BASE}/manufacturing_orders/${moId}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } })).json()) as { status: string };
    if (mid.status !== 'DONE') await katanaPatch(key, `/manufacturing_orders/${moId}`, { status: 'DONE' });
    const after = await fetch(`${BASE}/manufacturing_orders/${moId}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
    const fin = after.ok ? ((await after.json()) as { status: string; batch_transactions?: { batch_id: number | null }[] }) : null;
    const ok = fin?.status === 'DONE';
    const batchOk = !outBatchId || !!fin?.batch_transactions?.some((b) => b.batch_id === outBatchId);
    await dropKatanaCache(db, 'op_jobs');
    await audit(db, user.id, 'katana_make_order', moId, 'done_as_recipe', {
      order_no: mo.order_no,
      last_step: row.operation_name,
      step: step.body,
      batch: outTracked ? { code: batchCode, batch_id: outBatchId, expiry } : null,
      made: { planned, made },
      ingredient_amounts_changed: changedIng,
      // true only when the operator typed amounts ("Used different amounts"); otherwise changes are just kitchen rounding or the Made scale
      amounts_typed: String(form.amounts_typed ?? '') === '1',
      ingredient_batches: ingBatches.map((b) => ({ recipe_row: b.row.id, batch_id: b.batchId, qty: b.qty })),
      verified: ok,
      batch_verified: batchOk,
      via,
    });
    if (ok && via === 'qc') {
      try {
        await db.prepare('UPDATE op_pending_close SET closed_at = ?, closed_by = ? WHERE katana_mo_id = ? AND closed_at IS NULL').bind(new Date().toISOString(), user.id, moId).run();
      } catch {
        /* update 0024 not applied */
      }
    }
    if (ok && !batchOk) return { ok: false, to: 'list', message: `${mo.order_no} is done, but Katana put it in a different batch, not ${batchCode}. Please tell the office.` };
    return ok
      ? {
          ok: true,
          to: 'list',
          message: `${mo.order_no} is done${outTracked ? `, batch ${batchCode}` : ''}. Katana has added ${made} to stock and used the ingredients${changedIng.length ? ' with the amounts entered' : ' as the recipe says'}.`,
        }
      : fail('Katana accepted it but doesn’t show the order as done yet. Check again in a minute.');
  } catch (e) {
    return fail(`Couldn't close the order in Katana: ${(e as Error).message}`);
  }
}

/** Operator's "Done" on a final dish: stop the clock, pause the step in Katana (completing the last step can make
 *  Katana finish the order on its own), and save their entries for QC. */
async function sendToQc(db: D1Database, key: string, user: User, me: Operator | null, row: StepRow, orderNo: string, form: Record<string, unknown>): Promise<CloseResult> {
  const typed = String(form.amounts_typed ?? '') === '1';
  const keep: Record<string, string> = {};
  for (const [k, v] of Object.entries(form)) {
    if (typeof v !== 'string') continue;
    if (/^ib_\d+$/.test(k) || (typed && /^ia_\d+$/.test(k))) keep[k] = v;
  }
  if (typed) keep.amounts_typed = '1';
  // made / batch / use-by are QC's to enter, so the operator's (hidden) defaults aren't kept
  try {
    await db
      .prepare(
        `INSERT INTO op_pending_close (katana_mo_id, row_id, order_no, form_json, user_id, operator_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(katana_mo_id) DO UPDATE SET row_id = excluded.row_id, form_json = excluded.form_json, user_id = excluded.user_id, operator_name = excluded.operator_name, created_at = excluded.created_at, closed_at = NULL, closed_by = NULL`,
      )
      .bind(row.manufacturing_order_id, row.id, orderNo, JSON.stringify(keep), user.id, me?.operator_name ?? user.name, new Date().toISOString())
      .run();
  } catch {
    return { ok: false, to: 'back', message: 'Apply the latest database update (Settings → Database) first.' };
  }
  await closeStretches(db, row.id, 'done');
  let paused = true;
  if (row.status === 'IN_PROGRESS') {
    try {
      await katanaPatch(key, `/manufacturing_order_operation_rows/${row.id}`, { status: 'PAUSED' });
    } catch {
      paused = false; // not worth stopping for: our clock is stopped and QC completes it
    }
  }
  await dropKatanaCache(db, 'op_jobs');
  await audit(db, user.id, 'katana_make_order', row.manufacturing_order_id, 'sent_to_qc', { order_no: orderNo, last_step: row.operation_name, row_id: row.id, form: keep, katana_paused: paused });
  return { ok: true, to: 'list', sentToQc: true, message: `${orderNo} sent to QC. A manager will check it and close it in Katana.` };
}
