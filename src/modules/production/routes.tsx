// Production planning: a weekly capacity planner.
// Setup = staff pools, machines, dishes and how much of each a batch uses.
// A week plan = hours available that week + portions wanted → what fits, the bottleneck, spare room.

import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { Shell } from '../../shared/layout';
import { audit } from '../../shared/auth';
import type { AppEnv } from '../../shared/types';
import { planCapacity, type Dish, type Resource, type Usage } from './capacity';

type ResourceRow = Resource & { units: number; hours_per_day: number; days: string; active: number };
type DishRow = Dish & { usual_per_week: number; active: number };
type Week = { id: number; week_start: string; status: 'draft' | 'locked'; notes: string | null; locked_at: string | null; locked_by_name: string | null };

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const n = (v: unknown, min = 0) => {
  const x = Number(String(v ?? '').trim() || 0);
  return Number.isFinite(x) && x >= min ? x : NaN;
};
const num = (x: number, dp = 1) => (Number.isFinite(x) ? x.toLocaleString('en-GB', { maximumFractionDigits: dp }) : '–');
const pct = (x: number) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : 'No time');
const loadPill = (load: number) => (load > 1 ? 'red' : load > 0.9 ? 'orange' : 'green');
const fmtDate = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmt = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' });

/** Monday of the week after the given date (London calendar date is close enough at day granularity). */
function nextMonday(d = new Date()) {
  const day = d.getUTCDay() || 7; // 1 = Mon … 7 = Sun
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (8 - day)));
  return m.toISOString().slice(0, 10);
}
const isMonday = (ymd: string) => /^\d{4}-\d{2}-\d{2}$/.test(ymd) && new Date(`${ymd}T12:00:00Z`).getUTCDay() === 1;

const canEdit: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method === 'POST' && c.get('user')?.role === 'operator') return c.text('Only managers and admins can change plans.', 403);
  await next();
};

const withMsg = (path: string, msg: string, ok = true) => `${path}?${ok ? 'msg' : 'err'}=${encodeURIComponent(msg)}`;

async function loadSetup(db: D1Database, activeOnly = true) {
  const where = activeOnly ? 'WHERE active = 1' : '';
  const [r, d, u] = await db.batch([
    db.prepare(`SELECT id, name, kind, units, hours_per_day, days, active FROM plan_resources ${where} ORDER BY active DESC, kind DESC, name`),
    db.prepare(`SELECT id, name, batch_size, usual_per_week, active FROM plan_dishes ${where} ORDER BY active DESC, name`),
    db.prepare('SELECT dish_id, resource_id, minutes_per_batch FROM plan_dish_usage'),
  ]);
  return { resources: r.results as ResourceRow[], dishes: d.results as DishRow[], usage: u.results as Usage[] };
}

const defaultHours = (r: ResourceRow, day: number) => (r.days.includes(String(day)) ? r.units * r.hours_per_day : 0);

export const productionRoutes = new Hono<AppEnv>();
productionRoutes.use('*', canEdit);

// ---------- Week list

productionRoutes.get('/', async (c) => {
  const weeks = (
    await c.env.DB.prepare(
      `SELECT w.id, w.week_start, w.status, w.notes, w.locked_at, u.name AS locked_by_name
       FROM plan_weeks w LEFT JOIN users u ON u.id = w.locked_by ORDER BY w.week_start DESC LIMIT 52`,
    ).all<Week>()
  ).results;
  const counts = await c.env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM plan_resources WHERE active = 1) AS r, (SELECT COUNT(*) FROM plan_dishes WHERE active = 1) AS d",
  ).first<{ r: number; d: number }>();
  const user = c.get('user')!;
  const editor = user.role !== 'operator';
  return c.html(
    <Shell title="Production planning" path="/production" user={user} env={c.env.APP_ENV}>
      <div class="row" style="justify-content:space-between;align-items:center">
        <div>
          <h1>Production planning</h1>
          <p class="sub">What can we make next week, given our staff, machines and dishes?</p>
        </div>
        <a class="btn ghost" href="/production/setup">
          Staff, machines &amp; dishes
        </a>
      </div>
      <Flash msg={c.req.query('msg')} err={c.req.query('err')} />
      {(!counts?.r || !counts?.d) && (
        <p class="msg" style="background:var(--orange-soft);color:var(--orange)">
          First add your staff, machines and dishes under <a href="/production/setup">Staff, machines &amp; dishes</a>.
        </p>
      )}
      {editor && (
        <section class="card">
          <div class="card-h">
            <h2>Plan a week</h2>
          </div>
          <form class="card-b row" method="post" action="/production/weeks">
            <label>
              Week starting (Monday)
              <input type="date" name="week_start" value={nextMonday()} required />
            </label>
            <button class="btn" type="submit">
              Start plan
            </button>
            <span class="muted" style="font-size:13px">
              Starts with your usual hours and usual portions. Adjust them for that week.
            </span>
          </form>
        </section>
      )}
      <section class="card" style="overflow-x:auto">
        <table>
          <thead>
            <tr>
              <th>Week starting</th>
              <th>Status</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {weeks.length === 0 && (
              <tr>
                <td colspan={3} class="muted">
                  No weeks planned yet.
                </td>
              </tr>
            )}
            {weeks.map((w) => (
              <tr>
                <td>
                  <a href={`/production/weeks/${w.id}`}>{fmtDate(w.week_start)}</a>
                </td>
                <td>
                  <StatusPill w={w} />
                </td>
                <td class="muted">{w.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </Shell>,
  );
});

productionRoutes.post('/weeks', async (c) => {
  const week_start = String((await c.req.parseBody()).week_start ?? '');
  if (!isMonday(week_start)) return c.redirect(withMsg('/production', 'Pick a Monday.', false));
  const existing = await c.env.DB.prepare('SELECT id FROM plan_weeks WHERE week_start = ?').bind(week_start).first<{ id: number }>();
  if (existing) return c.redirect(`/production/weeks/${existing.id}`);
  const user = c.get('user')!;
  const { resources, dishes } = await loadSetup(c.env.DB);
  const res = await c.env.DB.prepare('INSERT INTO plan_weeks (week_start, created_by) VALUES (?, ?)').bind(week_start, user.id).run();
  const id = Number(res.meta.last_row_id);
  const stmts: D1PreparedStatement[] = [];
  for (const r of resources)
    for (let d = 1; d <= 7; d++)
      stmts.push(c.env.DB.prepare('INSERT INTO plan_week_capacity (week_id, resource_id, day, hours) VALUES (?, ?, ?, ?)').bind(id, r.id, d, defaultHours(r, d)));
  for (const d of dishes)
    stmts.push(c.env.DB.prepare('INSERT INTO plan_week_dishes (week_id, dish_id, portions) VALUES (?, ?, ?)').bind(id, d.id, d.usual_per_week));
  if (stmts.length) await c.env.DB.batch(stmts);
  await audit(c.env.DB, user.id, 'plan_week', id, 'create', { week_start });
  return c.redirect(`/production/weeks/${id}`);
});

// ---------- One week

async function loadWeek(db: D1Database, id: number) {
  return db
    .prepare(
      `SELECT w.id, w.week_start, w.status, w.notes, w.locked_at, u.name AS locked_by_name
       FROM plan_weeks w LEFT JOIN users u ON u.id = w.locked_by WHERE w.id = ?`,
    )
    .bind(id)
    .first<Week>();
}

productionRoutes.get('/weeks/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const week = await loadWeek(c.env.DB, id);
  if (!week) return c.notFound();
  const { resources, dishes, usage } = await loadSetup(c.env.DB);
  const [cap, wanted] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT resource_id, day, hours FROM plan_week_capacity WHERE week_id = ?').bind(id),
    c.env.DB.prepare('SELECT dish_id, portions FROM plan_week_dishes WHERE week_id = ?').bind(id),
  ]);
  // Resources or dishes added after the week was started fall back to their defaults.
  const hours = new Map<string, number>();
  for (const row of cap.results as { resource_id: number; day: number; hours: number }[]) hours.set(`${row.resource_id}:${row.day}`, row.hours);
  const hoursOf = (r: ResourceRow, d: number) => hours.get(`${r.id}:${d}`) ?? defaultHours(r, d);
  const portions = new Map<number, number>((wanted.results as { dish_id: number; portions: number }[]).map((w) => [w.dish_id, w.portions]));
  const available = new Map(resources.map((r) => [r.id, DAYS.reduce((s, _, i) => s + hoursOf(r, i + 1), 0)]));
  const plan = planCapacity(resources, dishes, usage, available, new Map(dishes.map((d) => [d.id, portions.get(d.id) ?? 0])));

  const user = c.get('user')!;
  const editable = week.status === 'draft' && user.role !== 'operator';
  const noUsage = dishes.filter((d) => !usage.some((u) => u.dish_id === d.id && u.minutes_per_batch > 0));
  const allFit = plan.fraction >= 1;

  return c.html(
    <Shell title={`Week of ${fmtDate(week.week_start)}`} path="/production" user={user} env={c.env.APP_ENV}>
      <div class="row" style="justify-content:space-between;align-items:center">
        <div>
          <p class="sub" style="margin:0">
            <a href="/production">Production planning</a>
          </p>
          <h1>
            Week of {fmtDate(week.week_start)} <StatusPill w={week} />
          </h1>
        </div>
        {user.role !== 'operator' && (
          <form method="post" action={`/production/weeks/${id}/${week.status === 'draft' ? 'lock' : 'unlock'}`}>
            <button class={`btn${week.status === 'draft' ? '' : ' ghost'}`} type="submit">
              {week.status === 'draft' ? 'Lock plan' : 'Edit'}
            </button>
          </form>
        )}
      </div>
      <Flash msg={c.req.query('msg')} err={c.req.query('err')} />
      {week.status === 'locked' && (
        <p class="muted" style="margin:0">
          Locked {week.locked_at && fmt(week.locked_at)}
          {week.locked_by_name && ` by ${week.locked_by_name}`}. Click Edit to unlock.
        </p>
      )}

      <div class="tiles">
        <div class="card tile">
          <div class="k">Fits this week</div>
          <div class="v">
            <span class={`pill ${allFit ? 'green' : 'red'}`} style="font-size:18px">
              {allFit ? 'All of it' : pct(plan.fraction)}
            </span>
          </div>
        </div>
        <div class="card tile">
          <div class="k">Busiest</div>
          <div class="v" style="font-size:18px">
            {plan.bottleneck ? `${plan.bottleneck.resource.name} · ${pct(plan.bottleneck.load)}` : '–'}
          </div>
        </div>
        <div class="card tile">
          <div class="k">Portions planned</div>
          <div class="v">{num(plan.dishes.reduce((s, d) => s + d.wanted, 0), 0)}</div>
        </div>
      </div>
      {noUsage.length > 0 && (
        <p class="msg" style="background:var(--orange-soft);color:var(--orange)">
          No staff or machine times set for {noUsage.map((d) => d.name).join(', ')}, so they don't count towards capacity.{' '}
          <a href="/production/setup">Set them up</a>.
        </p>
      )}

      <form method="post" action={`/production/weeks/${id}/save`} style="display:flex;flex-direction:column;gap:20px">
        <section class="card" style="overflow-x:auto">
          <div class="card-h">
            <h2 style="flex:1">Dishes</h2>
            <span class="muted" style="font-size:13px">
              “Room for extra” = more of that dish that would fit in the time left over
            </span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Dish</th>
                <th>Portions wanted</th>
                <th>Batches</th>
                <th>Can make</th>
                <th>Room for extra</th>
              </tr>
            </thead>
            <tbody>
              {plan.dishes.map((d) => (
                <tr>
                  <td>
                    {d.dish.name}
                    <div class="muted" style="font-size:12px">
                      {num(d.dish.batch_size)} per batch
                    </div>
                  </td>
                  <td>
                    {editable ? (
                      <input name={`p_${d.dish.id}`} value={String(d.wanted)} inputmode="decimal" style="width:100px" />
                    ) : (
                      num(d.wanted, 0)
                    )}
                  </td>
                  <td>{d.batches}</td>
                  <td>
                    <span class={`pill ${d.canMake >= d.wanted ? 'green' : 'red'}`}>{num(d.canMake, 0)}</span>
                  </td>
                  <td>{d.roomForExtra > 0 ? `+${num(d.roomForExtra, 0)}` : <span class="muted">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section class="card" style="overflow-x:auto">
          <div class="card-h">
            <h2 style="flex:1">Staff and machine hours this week</h2>
            <span class="muted" style="font-size:13px">
              Staff hours = people × hours on shift
            </span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Resource</th>
                {DAYS.map((d) => (
                  <th>{d}</th>
                ))}
                <th>Available</th>
                <th>Needed</th>
                <th>Load</th>
              </tr>
            </thead>
            <tbody>
              {plan.resources.map((l) => {
                const r = resources.find((x) => x.id === l.resource.id)!;
                return (
                  <tr>
                    <td>
                      {r.name}
                      <div class="muted" style="font-size:12px">
                        {r.kind === 'staff' ? 'Staff' : 'Machine'}
                      </div>
                    </td>
                    {DAYS.map((_, i) => (
                      <td style="padding-left:6px;padding-right:6px">
                        {editable ? (
                          <input name={`h_${r.id}_${i + 1}`} value={String(hoursOf(r, i + 1))} inputmode="decimal" style="width:64px;padding:0 8px" />
                        ) : (
                          num(hoursOf(r, i + 1))
                        )}
                      </td>
                    ))}
                    <td>{num(l.availableHours)} h</td>
                    <td>{num(l.neededHours)} h</td>
                    <td>
                      <span class={`pill ${loadPill(l.load)}`}>{pct(l.load)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <section class="card">
          <div class="card-b" style="display:flex;flex-direction:column;gap:12px">
            <label>
              Notes
              {editable ? (
                <input name="notes" value={week.notes ?? ''} maxlength={300} placeholder="e.g. Micky off Thursday, oven service Tuesday" />
              ) : (
                <span style="color:var(--ink)">{week.notes || '–'}</span>
              )}
            </label>
            {editable && (
              <div>
                <button class="btn" type="submit">
                  Save and recalculate
                </button>
              </div>
            )}
          </div>
        </section>
      </form>
    </Shell>,
  );
});

productionRoutes.post('/weeks/:id{[0-9]+}/save', async (c) => {
  const id = Number(c.req.param('id'));
  const week = await loadWeek(c.env.DB, id);
  if (!week) return c.notFound();
  const back = `/production/weeks/${id}`;
  if (week.status !== 'draft') return c.redirect(withMsg(back, 'This plan is locked. Click Edit to unlock it first.', false));
  const f = await c.req.parseBody();
  const { resources, dishes } = await loadSetup(c.env.DB);
  const stmts: D1PreparedStatement[] = [];
  const changes: Record<string, unknown> = {};
  for (const d of dishes) {
    const v = n(f[`p_${d.id}`]);
    if (Number.isNaN(v)) return c.redirect(withMsg(back, `Portions for ${d.name} must be a number, 0 or more.`, false));
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO plan_week_dishes (week_id, dish_id, portions) VALUES (?, ?, ?) ON CONFLICT (week_id, dish_id) DO UPDATE SET portions = excluded.portions',
      ).bind(id, d.id, v),
    );
    changes[`portions:${d.name}`] = v;
  }
  for (const r of resources)
    for (let day = 1; day <= 7; day++) {
      const v = n(f[`h_${r.id}_${day}`]);
      if (Number.isNaN(v) || v > 24 * 50) return c.redirect(withMsg(back, `Hours for ${r.name} on ${DAYS[day - 1]} must be a number, 0 or more.`, false));
      stmts.push(
        c.env.DB.prepare(
          'INSERT INTO plan_week_capacity (week_id, resource_id, day, hours) VALUES (?, ?, ?, ?) ON CONFLICT (week_id, resource_id, day) DO UPDATE SET hours = excluded.hours',
        ).bind(id, r.id, day, v),
      );
      changes[`hours:${r.name}:${DAYS[day - 1]}`] = v;
    }
  const notes = String(f.notes ?? '').trim().slice(0, 300) || null;
  stmts.push(c.env.DB.prepare('UPDATE plan_weeks SET notes = ? WHERE id = ?').bind(notes, id));
  changes.notes = notes;
  await c.env.DB.batch(stmts);
  await audit(c.env.DB, c.get('user')!.id, 'plan_week', id, 'update', changes);
  return c.redirect(withMsg(back, 'Saved.'));
});

productionRoutes.post('/weeks/:id{[0-9]+}/lock', async (c) => {
  const id = Number(c.req.param('id'));
  const user = c.get('user')!;
  const res = await c.env.DB.prepare(
    "UPDATE plan_weeks SET status = 'locked', locked_by = ?, locked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'draft'",
  )
    .bind(user.id, id)
    .run();
  if (res.meta.changes) await audit(c.env.DB, user.id, 'plan_week', id, 'lock');
  return c.redirect(withMsg(`/production/weeks/${id}`, 'Plan locked.'));
});

productionRoutes.post('/weeks/:id{[0-9]+}/unlock', async (c) => {
  const id = Number(c.req.param('id'));
  const user = c.get('user')!;
  const res = await c.env.DB.prepare("UPDATE plan_weeks SET status = 'draft', locked_by = NULL, locked_at = NULL WHERE id = ? AND status = 'locked'")
    .bind(id)
    .run();
  if (res.meta.changes) await audit(c.env.DB, user.id, 'plan_week', id, 'unlock');
  return c.redirect(withMsg(`/production/weeks/${id}`, 'Unlocked for editing.'));
});

// ---------- Setup: resources and dishes

productionRoutes.get('/setup', async (c) => {
  const { resources, dishes, usage } = await loadSetup(c.env.DB, false);
  const active = resources.filter((r) => r.active);
  const mins = new Map(usage.map((u) => [`${u.dish_id}:${u.resource_id}`, u.minutes_per_batch]));
  const user = c.get('user')!;
  const editor = user.role !== 'operator';
  return c.html(
    <Shell title="Staff, machines & dishes" path="/production" user={user} env={c.env.APP_ENV}>
      <div>
        <p class="sub" style="margin:0">
          <a href="/production">Production planning</a>
        </p>
        <h1>Staff, machines &amp; dishes</h1>
        <p class="sub">These are the usual numbers. Each week's plan starts from them and can be adjusted.</p>
      </div>
      <Flash msg={c.req.query('msg')} err={c.req.query('err')} />

      <section class="card" style="overflow-x:auto">
        <div class="card-h">
          <h2 style="flex:1">Staff and machines</h2>
          <span class="muted" style="font-size:13px">
            Hours a day = units × hours, on working days
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Units</th>
              <th>Hours per day</th>
              <th>Working days</th>
              <th>Status</th>
              {editor && <th></th>}
            </tr>
          </thead>
          <tbody>
            {resources.map((r) => (
              <tr>
                {editor ? (
                  <ResourceForm r={r} action={`/production/setup/resources/${r.id}`} />
                ) : (
                  <>
                    <td>{r.name}</td>
                    <td>{r.kind}</td>
                    <td>{num(r.units)}</td>
                    <td>{num(r.hours_per_day)}</td>
                    <td>{[...r.days].map((d) => DAYS[Number(d) - 1]).join(', ')}</td>
                    <td>{r.active ? <span class="pill green">Active</span> : <span class="pill">Inactive</span>}</td>
                  </>
                )}
              </tr>
            ))}
            {editor && (
              <tr>
                <ResourceForm action="/production/setup/resources" />
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section class="card" style="overflow-x:auto">
        <div class="card-h">
          <h2 style="flex:1">Dishes</h2>
          <span class="muted" style="font-size:13px">
            Minutes per batch on each. Staff minutes = person-minutes (2 people × 30 min = 60)
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Dish</th>
              <th>Portions per batch</th>
              <th>Usual portions a week</th>
              {active.map((r) => (
                <th>{r.name} (min)</th>
              ))}
              <th>Status</th>
              {editor && <th></th>}
            </tr>
          </thead>
          <tbody>
            {dishes.map((d) => {
              const form = `dish-${d.id}`;
              return (
                <tr>
                  <td>{editor ? <input form={form} name="name" value={d.name} required maxlength={80} style="width:180px" /> : d.name}</td>
                  <td>{editor ? <input form={form} name="batch_size" value={String(d.batch_size)} inputmode="decimal" style="width:80px" /> : num(d.batch_size)}</td>
                  <td>{editor ? <input form={form} name="usual_per_week" value={String(d.usual_per_week)} inputmode="decimal" style="width:90px" /> : num(d.usual_per_week, 0)}</td>
                  {active.map((r) => (
                    <td style="padding-left:6px;padding-right:6px">
                      {editor ? (
                        <input form={form} name={`m_${r.id}`} value={String(mins.get(`${d.id}:${r.id}`) ?? '')} inputmode="decimal" style="width:70px;padding:0 8px" />
                      ) : (
                        num(mins.get(`${d.id}:${r.id}`) ?? 0)
                      )}
                    </td>
                  ))}
                  <td>
                    {editor ? (
                      <select form={form} name="active">
                        <option value="1" selected={!!d.active}>
                          Active
                        </option>
                        <option value="0" selected={!d.active}>
                          Inactive
                        </option>
                      </select>
                    ) : d.active ? (
                      <span class="pill green">Active</span>
                    ) : (
                      <span class="pill">Inactive</span>
                    )}
                  </td>
                  {editor && (
                    <td>
                      <form id={form} method="post" action={`/production/setup/dishes/${d.id}`}>
                        <button class="btn ghost small" type="submit">
                          Save
                        </button>
                      </form>
                    </td>
                  )}
                </tr>
              );
            })}
            {editor && (
              <tr>
                <td>
                  <input form="dish-new" name="name" required maxlength={80} placeholder="New dish" style="width:180px" />
                </td>
                <td>
                  <input form="dish-new" name="batch_size" value="1" inputmode="decimal" style="width:80px" />
                </td>
                <td>
                  <input form="dish-new" name="usual_per_week" value="0" inputmode="decimal" style="width:90px" />
                </td>
                {active.map((r) => (
                  <td style="padding-left:6px;padding-right:6px">
                    <input form="dish-new" name={`m_${r.id}`} inputmode="decimal" style="width:70px;padding:0 8px" />
                  </td>
                ))}
                <td></td>
                <td>
                  <form id="dish-new" method="post" action="/production/setup/dishes">
                    <button class="btn small" type="submit">
                      Add
                    </button>
                  </form>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </Shell>,
  );
});

function ResourceForm(props: { r?: ResourceRow; action: string }) {
  const r = props.r;
  const form = r ? `res-${r.id}` : 'res-new';
  return (
    <>
      <td>
        <input form={form} name="name" value={r?.name ?? ''} required maxlength={60} placeholder={r ? '' : 'e.g. Kitchen staff'} style="width:170px" />
      </td>
      <td>
        <select form={form} name="kind">
          <option value="staff" selected={r?.kind !== 'machine'}>
            Staff
          </option>
          <option value="machine" selected={r?.kind === 'machine'}>
            Machine
          </option>
        </select>
      </td>
      <td>
        <input form={form} name="units" value={String(r?.units ?? 1)} inputmode="decimal" style="width:70px" />
      </td>
      <td>
        <input form={form} name="hours_per_day" value={String(r?.hours_per_day ?? 8)} inputmode="decimal" style="width:70px" />
      </td>
      <td style="white-space:nowrap">
        {DAYS.map((d, i) => (
          <label style="display:inline-flex;flex-direction:row;align-items:center;gap:2px;margin-right:6px;color:var(--ink)">
            <input form={form} type="checkbox" name="days" value={String(i + 1)} checked={(r?.days ?? '12345').includes(String(i + 1))} style="height:auto" />
            {d.slice(0, 2)}
          </label>
        ))}
      </td>
      <td>
        {r ? (
          <select form={form} name="active">
            <option value="1" selected={!!r.active}>
              Active
            </option>
            <option value="0" selected={!r.active}>
              Inactive
            </option>
          </select>
        ) : null}
      </td>
      <td>
        <form id={form} method="post" action={props.action}>
          <button class={`btn small${r ? ' ghost' : ''}`} type="submit">
            {r ? 'Save' : 'Add'}
          </button>
        </form>
      </td>
    </>
  );
}

const SETUP = '/production/setup';

function readResource(f: Record<string, string | File | (string | File)[]>) {
  const name = String(f.name ?? '').trim();
  const kind = f.kind === 'machine' ? 'machine' : 'staff';
  const units = n(f.units);
  const hours = n(f.hours_per_day);
  const raw = f.days ?? f['days[]'];
  const days = [...new Set((Array.isArray(raw) ? raw : raw ? [raw] : []).map(String).filter((d) => /^[1-7]$/.test(d)))].sort().join('');
  if (!name) return { error: 'Give it a name.' };
  if (Number.isNaN(units) || Number.isNaN(hours) || hours > 24) return { error: 'Units and hours must be numbers (hours 0–24).' };
  return { name, kind, units, hours_per_day: hours, days, active: f.active === '0' ? 0 : 1 };
}

productionRoutes.post('/setup/resources', async (c) => {
  const r = readResource(await c.req.parseBody({ all: true }));
  if ('error' in r) return c.redirect(withMsg(SETUP, r.error!, false));
  if (await c.env.DB.prepare('SELECT 1 FROM plan_resources WHERE name = ?').bind(r.name).first())
    return c.redirect(withMsg(SETUP, `${r.name} already exists.`, false));
  const res = await c.env.DB.prepare('INSERT INTO plan_resources (name, kind, units, hours_per_day, days) VALUES (?, ?, ?, ?, ?)')
    .bind(r.name, r.kind, r.units, r.hours_per_day, r.days)
    .run();
  await audit(c.env.DB, c.get('user')!.id, 'plan_resource', Number(res.meta.last_row_id), 'create', r);
  return c.redirect(withMsg(SETUP, `${r.name} added.`));
});

productionRoutes.post('/setup/resources/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const r = readResource(await c.req.parseBody({ all: true }));
  if ('error' in r) return c.redirect(withMsg(SETUP, r.error!, false));
  const before = await c.env.DB.prepare('SELECT name, kind, units, hours_per_day, days, active FROM plan_resources WHERE id = ?').bind(id).first();
  if (!before) return c.notFound();
  if (await c.env.DB.prepare('SELECT 1 FROM plan_resources WHERE name = ? AND id != ?').bind(r.name, id).first())
    return c.redirect(withMsg(SETUP, `${r.name} already exists.`, false));
  await c.env.DB.prepare('UPDATE plan_resources SET name = ?, kind = ?, units = ?, hours_per_day = ?, days = ?, active = ? WHERE id = ?')
    .bind(r.name, r.kind, r.units, r.hours_per_day, r.days, r.active, id)
    .run();
  await audit(c.env.DB, c.get('user')!.id, 'plan_resource', id, 'update', { from: before, to: r });
  return c.redirect(withMsg(SETUP, `${r.name} saved.`));
});

async function saveDish(c: import('hono').Context<AppEnv>, id: number | null) {
  const f = await c.req.parseBody();
  const name = String(f.name ?? '').trim();
  const batch = n(f.batch_size);
  const usual = n(f.usual_per_week);
  if (!name) return c.redirect(withMsg(SETUP, 'Give the dish a name.', false));
  if (Number.isNaN(batch) || batch <= 0 || Number.isNaN(usual)) return c.redirect(withMsg(SETUP, 'Portions per batch must be more than 0, and usual portions 0 or more.', false));
  const resources = (await c.env.DB.prepare('SELECT id, name FROM plan_resources WHERE active = 1').all<{ id: number; name: string }>()).results;
  const mins: Record<number, number> = {};
  for (const r of resources) {
    const v = n(f[`m_${r.id}`]);
    if (Number.isNaN(v)) return c.redirect(withMsg(SETUP, `Minutes on ${r.name} must be a number, 0 or more.`, false));
    mins[r.id] = v;
  }
  const clash = await c.env.DB.prepare('SELECT 1 FROM plan_dishes WHERE name = ? AND id != ?').bind(name, id ?? -1).first();
  if (clash) return c.redirect(withMsg(SETUP, `${name} already exists.`, false));
  const user = c.get('user')!;
  let dishId = id;
  let before: unknown = null;
  if (id === null) {
    const res = await c.env.DB.prepare('INSERT INTO plan_dishes (name, batch_size, usual_per_week) VALUES (?, ?, ?)').bind(name, batch, usual).run();
    dishId = Number(res.meta.last_row_id);
  } else {
    before = await c.env.DB.prepare('SELECT name, batch_size, usual_per_week, active FROM plan_dishes WHERE id = ?').bind(id).first();
    if (!before) return c.notFound();
    await c.env.DB.prepare('UPDATE plan_dishes SET name = ?, batch_size = ?, usual_per_week = ?, active = ? WHERE id = ?')
      .bind(name, batch, usual, f.active === '0' ? 0 : 1, id)
      .run();
  }
  const stmts = resources.map((r) =>
    mins[r.id] > 0
      ? c.env.DB.prepare(
          'INSERT INTO plan_dish_usage (dish_id, resource_id, minutes_per_batch) VALUES (?, ?, ?) ON CONFLICT (dish_id, resource_id) DO UPDATE SET minutes_per_batch = excluded.minutes_per_batch',
        ).bind(dishId, r.id, mins[r.id])
      : c.env.DB.prepare('DELETE FROM plan_dish_usage WHERE dish_id = ? AND resource_id = ?').bind(dishId, r.id),
  );
  if (stmts.length) await c.env.DB.batch(stmts);
  const minutes = Object.fromEntries(resources.map((r) => [r.name, mins[r.id]]));
  await audit(c.env.DB, user.id, 'plan_dish', dishId, id === null ? 'create' : 'update', {
    from: before,
    to: { name, batch_size: batch, usual_per_week: usual, active: f.active === '0' ? 0 : 1, minutes_per_batch: minutes },
  });
  return c.redirect(withMsg(SETUP, `${name} ${id === null ? 'added' : 'saved'}.`));
}

productionRoutes.post('/setup/dishes', (c) => saveDish(c, null));
productionRoutes.post('/setup/dishes/:id{[0-9]+}', (c) => saveDish(c, Number(c.req.param('id'))));

// ---------- Small pieces

function Flash(props: { msg?: string; err?: string }) {
  return (
    <>
      {props.msg && <p class="msg ok">{props.msg}</p>}
      {props.err && <p class="msg">{props.err}</p>}
    </>
  );
}

function StatusPill(props: { w: Week }) {
  return props.w.status === 'locked' ? <span class="pill green">Locked</span> : <span class="pill orange">Draft</span>;
}
