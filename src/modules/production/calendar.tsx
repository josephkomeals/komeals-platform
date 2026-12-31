// Production calendar (design: design/production-planner/prototype.html, "Calendar" screen).
// Katana's open make orders for the week, grouped by dish (sub-recipe MOs under the main dish), split into
// prep, machine loads (oven / iVario / blast chiller) and plating, and laid out on one calendar with a row per
// person and per machine. Times come from each item's Production info; where none is set yet, from Katana's
// operation times. The schedule is worked out in the browser (calendar.client.js) so drag and drop is instant.
// Sandboxed: hand moves are saved here (plan_moves), nothing is written to Katana.

import { Hono } from 'hono';
import { Shell } from '../../shared/layout';
import { audit } from '../../shared/auth';
import type { AppEnv } from '../../shared/types';
import { loadDaysOff, loadResources, startMins } from './common';
import { addDays, allPages, cachedKatana, londonDay } from './katana';
import clientJs from './calendar.client.js';
import { orderedSeq } from './items';

export const calendarRoutes = new Hono<AppEnv>();

type CalMO = {
  id: number;
  status: string;
  order_no: string;
  variant_id: number;
  planned_quantity: number;
  production_deadline_date: string | null;
  created_at: string;
};
type CalOp = { mo: number; name: string; rank: number; secs: number; who: string[] };
type KOp = {
  manufacturing_order_id: number;
  operation_name: string | null;
  rank: number;
  status: string;
  planned_time_per_unit: string | number | null;
  type: string | null; // 'fixed' = time per order; otherwise per unit made
  total_remaining_time: string | number | null; // seconds still to do
  assigned_operators: { name: string }[];
};
type KRecipeRow = { manufacturing_order_id: number; variant_id: number };

// What the browser gets.
// setup = minutes once; rate = minutes per unit made. Tasks and machine steps come in one shared order (seq).
type PlanTask = { kind: 'task'; rank: number; name: string; setup: number; rate: number; who: string | null };
type PlanStep = { kind: 'step'; rank: number; type: string; unit: string | null; cap: number; min: number; note: string | null };
type PlanNode = {
  id: number;
  name: string;
  order_no: string;
  qty: number;
  uom: string;
  kosher: string | null;
  source: 'platform' | 'katana' | 'none';
  itemId: number | null;
  seq: (PlanTask | PlanStep)[];
  kids: number[];
};
type PlanDish = { id: number; name: string; colour: string; order_no: string; qty: number; uom: string; dueIdx: number; dueLabel: string; nodes: number[] };

const OPEN_MO = ['NOT_STARTED', 'IN_PROGRESS', 'BLOCKED'];
const OPEN_OP = ['NOT_STARTED', 'IN_PROGRESS', 'PAUSED', 'BLOCKED'];
const COLOURS = ['#2f6fdb', '#d9480f', '#2b8a3e', '#ae3ec9', '#c2255c', '#0c8599', '#e67700', '#5f3dc4', '#5c940d', '#1864ab', '#a61e4d', '#087f5b'];

const mondayOf = (day: string) => {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, dow === 0 ? -6 : 1 - dow);
};
const fmtDay = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const ids = (n: number) => Array.from({ length: n }, () => '?').join(',');

/** Katana's open make orders with their jobs, and which items each order's recipe uses. Shared copy, 5 minutes. */
async function loadKatana(db: D1Database, key: string) {
  return cachedKatana(db, 'cal_plan_v1', 300, async () => {
    const mos: CalMO[] = [];
    for (const st of OPEN_MO)
      for (const m of await allPages<CalMO>(key, `/manufacturing_orders?status=${st}`, 6))
        mos.push({
          id: m.id,
          status: m.status,
          order_no: m.order_no,
          variant_id: m.variant_id,
          planned_quantity: Number(m.planned_quantity) || 0,
          production_deadline_date: m.production_deadline_date,
          created_at: m.created_at,
        });
    const open = new Set(mos.map((m) => m.id));
    const qty = new Map(mos.map((m) => [m.id, m.planned_quantity]));
    const ops: CalOp[] = [];
    for (const st of OPEN_OP)
      for (const r of await allPages<KOp>(key, `/manufacturing_order_operation_rows?status=${st}`))
        if (open.has(r.manufacturing_order_id))
          ops.push({
            mo: r.manufacturing_order_id,
            name: r.operation_name ?? 'Job',
            rank: Number(r.rank) || 0,
            secs:
              r.total_remaining_time != null
                ? Number(r.total_remaining_time) || 0
                : (Number(r.planned_time_per_unit) || 0) * (r.type === 'fixed' ? 1 : qty.get(r.manufacturing_order_id) ?? 0),
            who: r.assigned_operators.map((o) => o.name),
          });
    // Recipe rows of the open orders (to link sub-recipe orders to their dish): one list read from the oldest open order on.
    const oldest = mos.reduce((a, m) => (m.created_at < a ? m.created_at : a), new Date().toISOString());
    const since = new Date(Date.parse(oldest) - 60000).toISOString();
    const rows: [number, number][] = [];
    for (const r of await allPages<KRecipeRow>(key, `/manufacturing_order_recipe_rows?created_at_min=${since}`, 16))
      if (open.has(r.manufacturing_order_id)) rows.push([r.manufacturing_order_id, r.variant_id]);
    return { mos, ops, rows };
  });
}

calendarRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  const db = c.env.DB;
  const key = c.env.KATANA_API_KEY;
  const today = londonDay(new Date());
  const q = c.req.query('week') ?? '';
  const week = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(q) ? q : today);
  const thisWeek = mondayOf(today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));

  let err = '';
  let data: Awaited<ReturnType<typeof loadKatana>> = { mos: [], ops: [], rows: [] };
  if (!key) err = 'This app can’t reach Katana yet, so there are no make orders to plan.';
  else
    try {
      data = await loadKatana(db, key);
    } catch (e) {
      err = `Couldn’t read make orders from Katana: ${(e as Error).message}`;
    }

  // ---- Link each order to the order whose recipe uses it (sub-recipe → dish). Prefer the parent due soonest on or after it.
  const moById = new Map(data.mos.map((m) => [m.id, m]));
  const usesVariant = new Map<number, Set<number>>();
  for (const [mo, v] of data.rows) {
    if (!usesVariant.has(mo)) usesVariant.set(mo, new Set());
    usesVariant.get(mo)!.add(v);
  }
  const due = (m: CalMO) => (m.production_deadline_date ? londonDay(new Date(m.production_deadline_date)) : '9999-12-31');
  const parentOf = new Map<number, number>();
  for (const m of data.mos) {
    const cands = data.mos.filter((p) => p.id !== m.id && usesVariant.get(p.id)?.has(m.variant_id));
    if (!cands.length) continue;
    const after = cands.filter((p) => due(p) >= due(m)).sort((a, b) => due(a).localeCompare(due(b)) || a.id - b.id);
    const pick = after[0] ?? cands.sort((a, b) => due(b).localeCompare(due(a)))[0];
    parentOf.set(m.id, pick.id);
  }
  const rootOf = (id: number) => {
    const seen = new Set<number>();
    let r = id;
    while (parentOf.has(r) && !seen.has(r)) {
      seen.add(r);
      r = parentOf.get(r)!;
    }
    return r;
  };
  const kidsOf = new Map<number, number[]>();
  for (const [kid, p] of parentOf) if (rootOf(kid) !== kid) kidsOf.set(p, [...(kidsOf.get(p) ?? []), kid]);

  // Dishes: top-level orders due from this Monday to next Monday (work is planned to be ready the day before).
  const roots = data.mos
    .filter((m) => rootOf(m.id) === m.id && m.production_deadline_date)
    .filter((m) => due(m) >= week && due(m) <= addDays(week, 7))
    .sort((a, b) => due(a).localeCompare(due(b)) || a.id - b.id);
  const dishNodes = new Map<number, number[]>(); // children first
  for (const r of roots) {
    const out: number[] = [];
    const walk = (id: number, seen: Set<number>) => {
      if (seen.has(id)) return;
      seen.add(id);
      for (const k of kidsOf.get(id) ?? []) walk(k, seen);
      out.push(id);
    };
    walk(r.id, new Set());
    dishNodes.set(r.id, out);
  }
  const allIds = [...dishNodes.values()].flat();
  // Open top-level orders the calendar can't place this week: no due date, or already overdue.
  const offRoots = data.mos
    .filter((m) => rootOf(m.id) === m.id && (!m.production_deadline_date || due(m) < week))
    .sort((a, b) => due(a).localeCompare(due(b)) || a.id - b.id);

  // ---- Items, their Production info, and the kitchen's people and machines.
  const vids = [...new Set([...allIds.map((id) => moById.get(id)!.variant_id), ...offRoots.map((m) => m.variant_id)])];
  type ItemRow = { id: number; katana_variant_id: number; name: string; uom: string | null; kosher: string | null };
  const items = new Map<number, ItemRow>();
  for (let i = 0; i < vids.length; i += 80) {
    const part = vids.slice(i, i + 80);
    const r = await db
      .prepare(`SELECT i.id, i.katana_variant_id, i.name, i.uom, p.kosher FROM items i LEFT JOIN item_production p ON p.item_id = i.id WHERE i.katana_variant_id IN (${ids(part.length)})`)
      .bind(...part)
      .all<ItemRow>();
    for (const it of r.results) items.set(it.katana_variant_id, it);
  }
  const itemIds = [...items.values()].map((i) => i.id);
  const resources = await loadResources(db);
  const resName = new Map(resources.map((r) => [r.id, r.name]));
  type TaskRow = { item_id: number; rank: number; name: string; resource_id: number | null; setup_min: number; minutes: number; per_qty: number };
  type StepRow = { item_id: number; rank: number; machine_type: string; resource_id: number | null; qty_per_cycle: number; minutes_per_cycle: number; load_note: string | null };
  const tasksBy = new Map<number, TaskRow[]>();
  const stepsBy = new Map<number, StepRow[]>();
  for (let i = 0; i < itemIds.length; i += 80) {
    const part = itemIds.slice(i, i + 80);
    for (const t of (await db.prepare(`SELECT * FROM item_tasks WHERE item_id IN (${ids(part.length)}) ORDER BY item_id, rank`).bind(...part).all<TaskRow>()).results)
      tasksBy.set(t.item_id, [...(tasksBy.get(t.item_id) ?? []), t]);
    for (const s of (await db.prepare(`SELECT * FROM item_steps WHERE item_id IN (${ids(part.length)}) ORDER BY item_id, rank`).bind(...part).all<StepRow>()).results)
      stepsBy.set(s.item_id, [...(stepsBy.get(s.item_id) ?? []), s]);
  }
  const people = resources.filter((r) => r.kind === 'person');
  const personFor = (katanaName: string) => {
    const n = katanaName.trim().toLowerCase();
    return people.find((p) => p.name.toLowerCase() === n || p.name.toLowerCase().split(/\s+/)[0] === n.split(/\s+/)[0])?.name ?? null;
  };
  const opsBy = new Map<number, CalOp[]>();
  for (const o of data.ops) opsBy.set(o.mo, [...(opsBy.get(o.mo) ?? []), o]);

  const nodes: Record<number, PlanNode> = {};
  for (const id of allIds) {
    const m = moById.get(id)!;
    const it = items.get(m.variant_id);
    const qty = m.planned_quantity;
    const pTasks = it ? tasksBy.get(it.id) ?? [] : [];
    const pSteps = it ? stepsBy.get(it.id) ?? [] : [];
    const kOps = (opsBy.get(id) ?? []).sort((a, b) => a.rank - b.rank);
    const platform = pTasks.length + pSteps.length > 0;
    nodes[id] = {
      id,
      name: it?.name ?? `Katana item ${m.variant_id}`,
      order_no: m.order_no,
      qty,
      uom: it?.uom ?? '',
      kosher: it?.kosher ?? null,
      source: platform ? 'platform' : kOps.length ? 'katana' : 'none',
      itemId: it?.id ?? null,
      seq: platform
        ? orderedSeq(pTasks, pSteps).map((x): PlanTask | PlanStep =>
            x.kind === 'task'
              ? {
                  kind: 'task',
                  rank: x.rank,
                  name: x.t.name,
                  setup: Number(x.t.setup_min) || 0,
                  rate: (Number(x.t.minutes) || 0) / (Number(x.t.per_qty) || 1),
                  who: x.t.resource_id ? resName.get(x.t.resource_id) ?? null : null,
                }
              : {
                  kind: 'step',
                  rank: x.rank,
                  type: x.st.machine_type,
                  unit: x.st.resource_id ? resName.get(x.st.resource_id) ?? null : null,
                  cap: Number(x.st.qty_per_cycle) || 1,
                  min: Number(x.st.minutes_per_cycle) || 0,
                  note: x.st.load_note,
                },
          )
        : kOps.map((o, i): PlanTask => ({
            kind: 'task',
            rank: i + 1,
            name: o.name,
            setup: qty > 0 ? 0 : o.secs / 60,
            rate: qty > 0 ? o.secs / 60 / qty : 0,
            who: o.who.map(personFor).find(Boolean) ?? null,
          })),
      kids: kidsOf.get(id) ?? [],
    };
  }
  // A dish's kosher setting carries down to sub-recipes that have none, so they go on the right machines.
  const dishes: PlanDish[] = roots.map((r, i) => {
    const n = nodes[r.id];
    for (const id of dishNodes.get(r.id)!) if (!nodes[id].kosher) nodes[id].kosher = n.kosher;
    const d = due(r);
    return {
      id: r.id,
      name: n.name,
      colour: COLOURS[i % COLOURS.length],
      order_no: r.order_no,
      qty: r.planned_quantity,
      uom: n.uom,
      dueIdx: daysBetween(week, d),
      dueLabel: fmtDay(d, { weekday: 'short', day: 'numeric', month: 'short' }),
      nodes: dishNodes.get(r.id)!,
    };
  });

  // Hand moves saved for this week (none until database update 0010 is applied).
  let moves: Record<string, { row: string; start: number }> = {};
  let movesReady = true;
  try {
    const r = await db.prepare('SELECT block_key, row_name, start_min FROM plan_moves WHERE week = ?').bind(week).all<{ block_key: string; row_name: string; start_min: number }>();
    moves = Object.fromEntries(r.results.map((m) => [m.block_key, { row: m.row_name, start: m.start_min }]));
  } catch {
    movesReady = false;
  }

  // Per-dish controls: locks, Make on, Not before (none until database update 0013 is applied).
  type DishRow = { mo_id: number; dish_name: string | null; locked: number; lock_week: string | null; locked_qty: number | null; locked_blocks: string | null; make_on: string | null; not_before: string | null };
  const plans: Record<number, { locked: boolean; changed: string | null; shift: number; blocks: { k: string; r: string; s: number; e: number }[]; makeOn: string | null; notBefore: string | null }> = {};
  const gone: { id: number; name: string }[] = [];
  let dishesReady = true;
  try {
    const open = new Set(data.mos.map((m) => m.id));
    const r = await db.prepare('SELECT * FROM plan_dishes').all<DishRow>();
    for (const p of r.results) {
      const d = dishes.find((x) => x.id === p.mo_id);
      if (!d) {
        if (p.locked && !open.has(p.mo_id) && p.lock_week === week) gone.push({ id: p.mo_id, name: p.dish_name ?? `Order ${p.mo_id}` });
        continue;
      }
      let blocks: { k: string; r: string; s: number; e: number }[] = [];
      try {
        blocks = p.locked_blocks ? JSON.parse(p.locked_blocks) : [];
      } catch {}
      const changed = p.locked && p.locked_qty != null && Math.abs(Number(p.locked_qty) - d.qty) > 1e-6 ? `Quantity changed in Katana from ${p.locked_qty} to ${d.qty} ${d.uom} since it was locked.` : null;
      plans[p.mo_id] = { locked: !!p.locked, changed, shift: p.lock_week ? daysBetween(p.lock_week, week) : 0, blocks, makeOn: p.make_on, notBefore: p.not_before };
    }
  } catch {
    dishesReady = false;
  }
  const offPlan = offRoots.map((m) => ({
    id: m.id,
    name: items.get(m.variant_id)?.name ?? `Katana item ${m.variant_id}`,
    order_no: m.order_no,
    qty: m.planned_quantity,
    uom: items.get(m.variant_id)?.uom ?? '',
    itemId: items.get(m.variant_id)?.id ?? null,
    why: m.production_deadline_date ? `Overdue: was due ${fmtDay(due(m), { weekday: 'short', day: 'numeric', month: 'short' })}` : 'No due date in Katana',
  }));

  // Dated days off in this week, per person / machine (day index 0 = Monday).
  const offs = (await loadDaysOff(db, days[0], days[6])) ?? [];
  const offDays = (rid: number) =>
    offs
      .filter((o) => o.resource_id === rid)
      .flatMap((o) => days.map((d, i) => (d >= o.from_date && d <= o.to_date ? [i, o.note ?? 'Day off'] : null)).filter((x) => x !== null));

  const payload = {
    week,
    days: days.map((d) => ({ date: d, short: fmtDay(d, { weekday: 'short' }), label: fmtDay(d, { weekday: 'short', day: 'numeric' }) })),
    todayIdx: daysBetween(week, today),
    resources: resources.map((r) => ({ name: r.name, kind: r.kind, type: r.machine_type, kosher: r.kosher, hours: Number(r.hours_per_day) || 0, start: startMins(r.start_time), days: r.days, auto: !!r.auto_book, off: offDays(r.id) })),
    dishes,
    nodes,
    moves,
    movesReady,
    plans,
    gone,
    offPlan,
    dishesReady,
    canEdit: user.role !== 'operator',
  };

  return c.html(
    <Shell title="Production calendar" path="/production" user={user} env={c.env.APP_ENV} flush>
      <div class="list-h">
        <h1 style="margin:0;font-size:18px;font-weight:500">
          Production calendar · week of {fmtDay(week, { day: 'numeric', month: 'short', year: 'numeric' })}
        </h1>
        <span class="grow" />
        <a class="btn ghost small" href={`/production/calendar?week=${addDays(week, -7)}`}>
          ‹ Previous
        </a>
        {week !== thisWeek && (
          <a class="btn ghost small" href="/production/calendar">
            This week
          </a>
        )}
        <a class="btn ghost small" href={`/production/calendar?week=${addDays(week, 7)}`}>
          Next ›
        </a>
      </div>
      {err ? (
        <p class="msg" style="margin:16px 20px">
          {err}
        </p>
      ) : (
        <>
          <div id="cal-app" />
          <script id="cal-data" type="application/json" dangerouslySetInnerHTML={{ __html: JSON.stringify(payload).replace(/</g, '\\u003c') }} />
          <script dangerouslySetInnerHTML={{ __html: clientJs }} />
        </>
      )}
    </Shell>,
  );
});

// Save or undo hand moves for one week. Sandboxed: only this table changes, never Katana.
calendarRoutes.post('/moves', async (c) => {
  const user = c.get('user')!;
  if (user.role === 'operator') return c.json({ ok: false, error: 'Only office staff can change the plan.' }, 403);
  const body = (await c.req.json().catch(() => ({}))) as { week?: string; reset?: boolean; key?: string; row?: string; start?: number };
  const week = String(body.week ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) return c.json({ ok: false, error: 'Missing week.' }, 400);
  try {
    if (body.reset) {
      const n = await c.env.DB.prepare('DELETE FROM plan_moves WHERE week = ?').bind(week).run();
      await audit(c.env.DB, user.id, 'plan_week', week, 'undo_moves', { removed: n.meta.changes });
      return c.json({ ok: true });
    }
    const keyStr = String(body.key ?? '');
    const row = String(body.row ?? '');
    const start = Number(body.start);
    if (!keyStr || !row || !Number.isFinite(start) || start < 0) return c.json({ ok: false, error: 'Bad move.' }, 400);
    await c.env.DB.prepare(
      `INSERT INTO plan_moves (week, block_key, row_name, start_min, moved_by, moved_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(week, block_key) DO UPDATE SET row_name = excluded.row_name, start_min = excluded.start_min, moved_by = excluded.moved_by, moved_at = excluded.moved_at`,
    )
      .bind(week, keyStr, row, start, user.id, new Date().toISOString())
      .run();
    await audit(c.env.DB, user.id, 'plan_week', week, 'move', { block: keyStr, row, start });
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false, error: 'Moves can’t be saved until database update 0010 is applied (Settings → Database).' }, 409);
  }
});

// Per-dish controls: lock / unlock (with a copy of its blocks), Make on, Not before. Sandboxed: never Katana.
type DishPost = { id?: number; action?: 'lock' | 'unlock' | 'days'; name?: string; qty?: number; blocks?: { k: string; r: string; s: number; e: number }[]; makeOn?: string | null; notBefore?: string | null };
calendarRoutes.post('/dishes', async (c) => {
  const user = c.get('user')!;
  if (user.role === 'operator') return c.json({ ok: false, error: 'Only office staff can change the plan.' }, 403);
  const body = (await c.req.json().catch(() => ({}))) as { week?: string; items?: DishPost[] };
  const week = String(body.week ?? '');
  const list = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || !list.length) return c.json({ ok: false, error: 'Nothing to save.' }, 400);
  const day = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  const now = new Date().toISOString();
  const db = c.env.DB;
  try {
    for (const it of list) {
      const id = Number(it.id);
      if (!Number.isInteger(id) || id <= 0) continue;
      const name = String(it.name ?? '').slice(0, 200) || null;
      await db
        .prepare('INSERT INTO plan_dishes (mo_id, dish_name, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(mo_id) DO NOTHING')
        .bind(id, name, user.id, now)
        .run();
      const before = await db.prepare('SELECT locked, make_on, not_before FROM plan_dishes WHERE mo_id = ?').bind(id).first();
      if (it.action === 'lock') {
        const blocks = (Array.isArray(it.blocks) ? it.blocks : [])
          .filter((b) => b && typeof b.k === 'string' && typeof b.r === 'string' && Number.isFinite(b.s) && Number.isFinite(b.e))
          .map((b) => ({ k: b.k.slice(0, 120), r: b.r.slice(0, 120), s: b.s, e: b.e }));
        await db
          .prepare('UPDATE plan_dishes SET dish_name = COALESCE(?, dish_name), locked = 1, lock_week = ?, locked_qty = ?, locked_blocks = ?, locked_by = ?, locked_at = ?, updated_by = ?, updated_at = ? WHERE mo_id = ?')
          .bind(name, week, Number(it.qty) || 0, JSON.stringify(blocks), user.id, now, user.id, now, id)
          .run();
        await audit(db, user.id, 'plan_dish', String(id), 'lock', { week, dish: name, qty: it.qty, blocks: blocks.length });
      } else if (it.action === 'unlock') {
        await db.prepare('UPDATE plan_dishes SET locked = 0, locked_blocks = NULL, updated_by = ?, updated_at = ? WHERE mo_id = ?').bind(user.id, now, id).run();
        await audit(db, user.id, 'plan_dish', String(id), 'unlock', { week, dish: name });
      } else if (it.action === 'days') {
        const makeOn = day(it.makeOn), notBefore = day(it.notBefore);
        await db.prepare('UPDATE plan_dishes SET make_on = ?, not_before = ?, updated_by = ?, updated_at = ? WHERE mo_id = ?').bind(makeOn, notBefore, user.id, now, id).run();
        await audit(db, user.id, 'plan_dish', String(id), 'set_days', { dish: name, before, make_on: makeOn, not_before: notBefore });
      }
    }
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false, error: 'Locks and days can’t be saved until database update 0013 is applied (Settings → Database).' }, 409);
  }
});
