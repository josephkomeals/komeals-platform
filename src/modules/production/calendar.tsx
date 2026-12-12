// Production calendar: one week, Monday to Sunday. Make orders come from Katana (read-only), placed on the day
// they are due. Each day shows the hands-on hours the orders need (Katana's planned operation times) against the
// hours the kitchen team has that day (Teams & machines). Dragging orders and machine loads come in later steps.

import { Hono } from 'hono';
import { Shell } from '../../shared/layout';
import type { AppEnv } from '../../shared/types';
import { DAYS, fmtNum, loadResources } from './common';
import { addDays, allPages, cachedKatana, londonDay } from './katana';

export const calendarRoutes = new Hono<AppEnv>();

type CalMO = {
  id: number;
  status: string;
  order_no: string;
  variant_id: number;
  planned_quantity: number;
  production_deadline_date: string | null;
  total_planned_time: number | null; // seconds
};
type CalOp = { mo: number; name: string; status: string; secs: number; who: string[] };
type KOp = {
  manufacturing_order_id: number;
  operation_name: string | null;
  status: string;
  planned_time_per_unit: string | number | null;
  type: string | null; // 'fixed' = time per order; 'process' / 'perUnit' = time per unit made
  total_remaining_time: string | number | null; // seconds still to do
  assigned_operators: { name: string }[];
};

const OPEN_MO = ['NOT_STARTED', 'IN_PROGRESS', 'BLOCKED'];
const OPEN_OP = ['NOT_STARTED', 'IN_PROGRESS', 'PAUSED', 'BLOCKED'];
const slim = (m: CalMO): CalMO => ({
  id: m.id,
  status: m.status,
  order_no: m.order_no,
  variant_id: m.variant_id,
  planned_quantity: Number(m.planned_quantity) || 0,
  production_deadline_date: m.production_deadline_date,
  total_planned_time: Number(m.total_planned_time) || 0,
});

/** Monday (YYYY-MM-DD) of the week holding `day`. */
const mondayOf = (day: string) => {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, dow === 0 ? -6 : 1 - dow);
};
const fmtDay = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
const hrs = (secs: number) => (secs <= 0 ? '0 h' : secs < 3600 ? `${Math.round(secs / 60)} min` : `${fmtNum(secs / 3600, 1)} h`);
const tone = (load: number) => (load > 1 ? 'red' : load > 0.9 ? 'orange' : 'green');
const STATUS: Record<string, [string, string]> = {
  NOT_STARTED: ['Not started', 'orange'],
  IN_PROGRESS: ['In progress', 'blue'],
  BLOCKED: ['Blocked', 'red'],
  DONE: ['Done', 'green'],
};

const css = `
.cal-wrap{overflow-x:auto;padding:0 20px 20px}
.cal{display:grid;grid-template-columns:repeat(7,minmax(160px,1fr));gap:10px;min-width:1150px}
.cal .day{background:#f7f8fb;border:1px solid var(--line);border-radius:6px;display:flex;flex-direction:column;min-height:260px}
.cal .day.today{border-color:var(--blue);box-shadow:0 0 0 1px var(--blue)}
.cal .dh{padding:10px 12px;border-bottom:1px solid var(--line);background:#fff;border-radius:6px 6px 0 0}
.cal .dh b{font-weight:500}.cal .dh .small{font-size:12px;color:var(--muted);margin-top:2px}
.meter{height:6px;background:#e6e9f0;border-radius:3px;margin-top:6px;overflow:hidden}
.meter i{display:block;height:100%}
.meter i.green{background:var(--green)}.meter i.orange{background:var(--orange)}.meter i.red{background:var(--red)}
.cal .mos{padding:8px;display:flex;flex-direction:column;gap:8px}
.mo{display:block;background:#fff;border:1px solid var(--line);border-left:3px solid var(--orange);border-radius:4px;padding:8px 10px;color:var(--ink);text-decoration:none;font-size:13px}
.mo:hover{border-color:var(--blue);text-decoration:none;color:var(--ink)}
.mo.IN_PROGRESS{border-left-color:var(--blue)}.mo.BLOCKED{border-left-color:var(--red)}.mo.DONE{border-left-color:var(--green);opacity:.75}
.mo .n{font-weight:500;line-height:1.3}.mo .m{color:var(--muted);font-size:12px;margin-top:3px}
.strip{margin:0 20px 14px}
.strip .mos{display:flex;flex-wrap:wrap;gap:8px;padding:10px 12px}
.strip .mo{width:220px}
.wk-nav{display:flex;gap:6px;align-items:center}
.cal-sub{padding:10px 20px 14px;color:var(--muted);font-size:13px}
table.byop{margin:0 20px 24px;width:calc(100% - 40px);background:#fff;border:1px solid var(--line)}
table.byop .n{text-align:right;white-space:nowrap}
`;

calendarRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const today = londonDay(new Date());
  const q = c.req.query('week') ?? '';
  const week = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(q) ? q : today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const end = days[6];

  let mos: CalMO[] = [];
  let ops: CalOp[] = [];
  let err = '';
  if (!key) err = 'This app can’t reach Katana yet, so there are no make orders to show.';
  else
    try {
      // Open orders and their jobs: one shared copy for everyone, refreshed every 5 minutes (Katana allows ~60 requests a minute).
      const open = await cachedKatana(c.env.DB, 'cal_open_v2', 300, async () => {
        const all: CalMO[] = [];
        for (const st of OPEN_MO) all.push(...(await allPages<CalMO>(key, `/manufacturing_orders?status=${st}`, 6)).map(slim));
        const ids = new Set(all.map((m) => m.id));
        const qty = new Map(all.map((m) => [m.id, m.planned_quantity]));
        const rows: CalOp[] = [];
        for (const st of OPEN_OP)
          for (const r of await allPages<KOp>(key, `/manufacturing_order_operation_rows?status=${st}`))
            if (ids.has(r.manufacturing_order_id))
              rows.push({
                mo: r.manufacturing_order_id,
                name: r.operation_name ?? 'Other',
                status: r.status,
                secs:
                  r.total_remaining_time != null
                    ? Number(r.total_remaining_time) || 0
                    : (Number(r.planned_time_per_unit) || 0) * (r.type === 'fixed' ? 1 : qty.get(r.manufacturing_order_id) ?? 0),
                who: r.assigned_operators.map((o) => o.name),
              });
        return { mos: all, ops: rows };
      });
      mos = open.mos;
      ops = open.ops;
      // Finished orders for this week (changed in or after the week before), so past days still show what was made.
      if (week <= today) {
        const done = await cachedKatana(c.env.DB, `cal_done:${week}`, 600, async () =>
          (await allPages<CalMO>(key, `/manufacturing_orders?status=DONE&updated_at_min=${addDays(week, -7)}T00:00:00Z`, 4)).map(slim),
        );
        mos = [...mos, ...done];
      }
    } catch (e) {
      err = `Couldn’t read make orders from Katana: ${(e as Error).message}`;
    }

  const dayOf = (m: CalMO) => (m.production_deadline_date ? londonDay(new Date(m.production_deadline_date)) : null);
  const inWeek = mos.filter((m) => {
    const d = dayOf(m);
    return d !== null && d >= week && d <= end;
  });
  const overdue = week === mondayOf(today) ? mos.filter((m) => m.status !== 'DONE' && (dayOf(m) ?? '9') < week) : [];
  const noDate = mos.filter((m) => m.status !== 'DONE' && !m.production_deadline_date);

  // Item names, by Katana variant id.
  const vids = [...new Set([...inWeek, ...overdue, ...noDate].map((m) => m.variant_id))];
  const names = new Map<number, { name: string; uom: string | null }>();
  for (let i = 0; i < vids.length; i += 80) {
    const part = vids.slice(i, i + 80);
    const r = await c.env.DB.prepare(`SELECT katana_variant_id, name, uom FROM items WHERE katana_variant_id IN (${part.map(() => '?').join(',')})`)
      .bind(...part)
      .all<{ katana_variant_id: number; name: string; uom: string | null }>();
    for (const it of r.results) names.set(it.katana_variant_id, { name: it.name, uom: it.uom });
  }

  // Hours the team has each day: people booked on the calendar, on shift that weekday.
  const people = (await loadResources(c.env.DB)).filter((r) => r.kind === 'person' && r.auto_book);
  const availSecs = days.map((_, i) => people.filter((p) => p.days.includes(String(i + 1))).reduce((t, p) => t + p.hours_per_day * 3600, 0));
  // Hands-on time still to do (open jobs), else Katana's planned total (finished orders).
  const opsByMo = new Map<number, CalOp[]>();
  for (const o of ops) opsByMo.set(o.mo, [...(opsByMo.get(o.mo) ?? []), o]);
  const needOf = (m: CalMO) => (opsByMo.has(m.id) ? opsByMo.get(m.id)!.reduce((t, o) => t + o.secs, 0) : m.total_planned_time ?? 0);
  const byDay = days.map((d) =>
    inWeek.filter((m) => dayOf(m) === d).sort((a, b) => (a.production_deadline_date ?? '').localeCompare(b.production_deadline_date ?? '') || a.id - b.id),
  );
  const needSecs = byDay.map((list) => list.reduce((t, m) => t + needOf(m), 0));
  const weekNeed = needSecs.reduce((a, b) => a + b, 0);
  const weekAvail = availSecs.reduce((a, b) => a + b, 0);

  // Hands-on hours by job type (Prep, Plate, Packaging …) per day, open jobs only.
  const opNames = [...new Set(inWeek.flatMap((m) => (opsByMo.get(m.id) ?? []).map((o) => o.name)))].sort();
  const opGrid = opNames.map((n) => ({
    name: n,
    perDay: byDay.map((list) => list.reduce((t, m) => t + (opsByMo.get(m.id) ?? []).filter((o) => o.name === n).reduce((s, o) => s + o.secs, 0), 0)),
  }));

  const Card = (props: { m: CalMO; showDate?: boolean }) => {
    const m = props.m;
    const it = names.get(m.variant_id);
    const st = STATUS[m.status] ?? [m.status, ''];
    const jobs = opsByMo.get(m.id) ?? [];
    const unassigned = jobs.filter((j) => j.who.length === 0).length;
    return (
      <a class={`mo ${m.status}`} href={`/op/mo/${m.id}`} title={`${m.order_no} · ${st[0]}`}>
        <div class="n">{it?.name ?? `Katana item ${m.variant_id}`}</div>
        <div class="m">
          {fmtNum(m.planned_quantity, 2)} {it?.uom ?? ''} · {hrs(needOf(m))}
          {props.showDate && m.production_deadline_date ? ` · due ${fmtDay(dayOf(m)!, { day: 'numeric', month: 'short' })}` : ''}
        </div>
        <div class="m">
          {m.order_no}
          {unassigned > 0 && m.status !== 'DONE' ? ` · ${unassigned} job${unassigned > 1 ? 's' : ''} not assigned` : ''}
        </div>
      </a>
    );
  };

  const thisWeek = mondayOf(today);
  return c.html(
    <Shell title="Production calendar" path="/production" user={user} env={c.env.APP_ENV} flush>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <div class="list-h">
        <h1 style="margin:0;font-size:18px;font-weight:500">
          Production calendar · {fmtDay(week, { day: 'numeric', month: 'short' })} – {fmtDay(end, { day: 'numeric', month: 'short', year: 'numeric' })}
        </h1>
        <span class="grow" />
        <div class="wk-nav">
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
      </div>
      <div class="cal-sub">
        {err ? (
          <span class="pill red">{err}</span>
        ) : (
          <>
            {inWeek.length} make orders due this week · hands-on time {hrs(weekNeed)} of {hrs(weekAvail)} the team has. Orders sit on the day they are
            due in Katana; times are Katana’s planned operation times. Click an order to open it.
          </>
        )}
      </div>
      {overdue.length > 0 && (
        <section class="card strip">
          <div class="card-h">
            <b style="font-weight:500">Overdue and still open</b>
            <span class="pill red">{overdue.length}</span>
          </div>
          <div class="mos">
            {overdue.map((m) => (
              <Card m={m} showDate />
            ))}
          </div>
        </section>
      )}
      <div class="cal-wrap">
        <div class="cal">
          {days.map((d, i) => {
            const load = availSecs[i] > 0 ? needSecs[i] / availSecs[i] : needSecs[i] > 0 ? Infinity : 0;
            return (
              <div class={`day${d === today ? ' today' : ''}`}>
                <div class="dh">
                  <b>
                    {DAYS[i]} {fmtDay(d, { day: 'numeric', month: 'short' })}
                  </b>
                  <div class="small">
                    {hrs(needSecs[i])} of {hrs(availSecs[i])}
                    {load > 1 && availSecs[i] > 0 ? ` · ${hrs(needSecs[i] - availSecs[i])} over` : ''}
                    {availSecs[i] === 0 && needSecs[i] > 0 ? ' · no one on shift' : ''}
                  </div>
                  <div class="meter">
                    <i class={tone(load)} style={`width:${Math.min(100, isFinite(load) ? load * 100 : 100)}%`} />
                  </div>
                </div>
                <div class="mos">
                  {byDay[i].map((m) => (
                    <Card m={m} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {opGrid.length > 0 && (
        <table class="byop">
          <thead>
            <tr>
              <th>Hands-on time by job (still to do)</th>
              {days.map((d, i) => (
                <th class="n">
                  {DAYS[i]} {fmtDay(d, { day: 'numeric' })}
                </th>
              ))}
              <th class="n">Week</th>
            </tr>
          </thead>
          <tbody>
            {opGrid.map((r) => (
              <tr>
                <td>{r.name}</td>
                {r.perDay.map((s) => (
                  <td class="n">{s > 0 ? hrs(s) : '–'}</td>
                ))}
                <td class="n">{hrs(r.perDay.reduce((a, b) => a + b, 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {noDate.length > 0 && (
        <section class="card strip">
          <div class="card-h">
            <b style="font-weight:500">Open orders with no due date</b>
            <span class="pill">{noDate.length}</span>
          </div>
          <div class="mos">
            {noDate.map((m) => (
              <Card m={m} />
            ))}
          </div>
        </section>
      )}
    </Shell>,
  );
});
