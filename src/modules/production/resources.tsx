// Teams & machines: every person and every machine by name, with the hours they're available.
// The production calendar books work onto these rows, from each one's start time, skipping dated days off.

import { Hono } from 'hono';
import { Shell } from '../../shared/layout';
import { audit } from '../../shared/auth';
import type { AppEnv } from '../../shared/types';
import { DAYS, Flash, KOSHER, KosherPill, isKosher, kosherLabel, MACHINE_TYPES, editorsOnlyForPosts, fmtNum, hhmm, loadDaysOff, loadResources, numField, startMins, withMsg, type Resource } from './common';
import { londonDay } from './katana';

export const resourceRoutes = new Hono<AppEnv>();
resourceRoutes.use('*', editorsOnlyForPosts);

const PATH = '/production/resources';

// Drag a row to reorder; the new order of that table is saved straight away.
const SORT_JS = `
document.addEventListener('DOMContentLoaded', () => {
  const st = document.createElement('style');
  st.textContent = '.grip{cursor:grab;color:var(--muted);margin-right:8px;user-select:none}tr.dragging{opacity:.4}tbody.sortable tr[data-id]{cursor:grab}';
  document.head.appendChild(st);
  for (const tb of document.querySelectorAll('tbody.sortable')) {
    let drag = null;
    tb.addEventListener('dragstart', (e) => { drag = e.target.closest('tr[data-id]'); if (!drag) return; drag.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
    tb.addEventListener('dragover', (e) => {
      if (!drag) return; e.preventDefault();
      const over = e.target.closest('tr[data-id]'); if (!over || over === drag) return;
      const r = over.getBoundingClientRect();
      over.parentNode.insertBefore(drag, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    });
    tb.addEventListener('dragend', async () => {
      if (!drag) return; drag.classList.remove('dragging'); drag = null;
      const ids = [...tb.querySelectorAll('tr[data-id]')].map((x) => Number(x.dataset.id));
      const r = await fetch('${PATH}/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) }).then((x) => x.json()).catch(() => ({ ok: false, error: 'Couldn’t save the order. Check your connection.' }));
      if (!r.ok) alert(r.error);
    });
  }
});`;

const daysText = (days: string) => {
  const on = DAYS.filter((_, i) => days.includes(String(i + 1)));
  if (days === '12345') return 'Mon to Fri';
  if (days === '1234567') return 'Every day';
  return on.join(', ') || 'No days';
};

function DayBoxes(props: { days: string; prefix?: string }) {
  return (
    <span class="row" style="gap:6px">
      {DAYS.map((d, i) => (
        <label style="flex-direction:row;align-items:center;gap:3px">
          <input type="checkbox" name={`day${i + 1}`} value="1" checked={props.days.includes(String(i + 1))} style="height:auto" />
          {d}
        </label>
      ))}
    </span>
  );
}

function ResourceRow(props: { r: Resource; canEdit: boolean; editing: boolean }) {
  const { r } = props;
  if (!props.editing)
    return (
      <tr data-id={String(r.id)} draggable={props.canEdit ? 'true' : undefined}>
        <td>
          {props.canEdit && (
            <span class="grip" title="Drag to change the order">
              ⠿
            </span>
          )}
          <b>{r.name}</b>
        </td>
        <td>
          {r.kind === 'person' ? (
            'Person'
          ) : (
            <>
              {r.machine_type} <KosherPill k={r.kosher} />
            </>
          )}
        </td>
        <td>
          {r.start_time !== undefined ? `${hhmm(startMins(r.start_time))} – ${hhmm(startMins(r.start_time) + r.hours_per_day * 60)} · ` : ''}
          {fmtNum(r.hours_per_day)} h
        </td>
        <td>{daysText(r.days)}</td>
        <td>
          {!r.active ? (
            <span class="pill">Inactive</span>
          ) : r.kind === 'person' && !r.auto_book ? (
            <span class="pill orange">Not auto-booked</span>
          ) : (
            <span class="pill green">Active</span>
          )}
        </td>
        <td style="text-align:right">
          {props.canEdit && (
            <a class="btn ghost small" href={`${PATH}?edit=${r.id}`}>
              Edit
            </a>
          )}
        </td>
      </tr>
    );
  return (
    <tr>
      <td colspan={6} style="background:#fafbfd">
        <form method="post" action={`${PATH}/${r.id}`} class="row">
          <label>
            Name
            <input name="name" value={r.name} required maxlength={60} />
          </label>
          {r.kind === 'machine' && (
            <label>
              Machine type
              <select name="machine_type">
                {MACHINE_TYPES.map((t) => (
                  <option selected={t === r.machine_type}>{t}</option>
                ))}
              </select>
            </label>
          )}
          {r.kind === 'machine' && (
            <label>
              Pareve or Meaty
              <select name="kosher">
                {KOSHER.map((k) => (
                  <option value={k} selected={k === r.kosher}>
                    {kosherLabel(k)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {r.start_time !== undefined && (
            <label>
              Starts at
              <input type="time" name="start_time" value={hhmm(startMins(r.start_time))} step={300} style="width:110px" />
            </label>
          )}
          <label>
            Hours a day
            <input name="hours_per_day" value={String(r.hours_per_day)} inputmode="decimal" style="width:90px" />
          </label>
          <label>
            Working days
            <DayBoxes days={r.days} />
          </label>
          {r.kind === 'person' && (
            <label style="flex-direction:row;align-items:center;gap:6px">
              <input type="checkbox" name="auto_book" value="1" checked={!!r.auto_book} style="height:auto" />
              Book automatically
            </label>
          )}
          <label style="flex-direction:row;align-items:center;gap:6px">
            <input type="checkbox" name="active" value="1" checked={!!r.active} style="height:auto" />
            Active
          </label>
          <button class="btn" type="submit">
            Save
          </button>
          <a class="btn ghost" href={PATH}>
            Cancel
          </a>
        </form>
      </td>
    </tr>
  );
}

resourceRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  const canEdit = user.role !== 'operator';
  const all = await loadResources(c.env.DB, false);
  const editId = Number(c.req.query('edit') ?? 0);
  const people = all.filter((r) => r.kind === 'person');
  const machines = all.filter((r) => r.kind === 'machine');
  const hasStart = all.length === 0 || all[0].start_time !== undefined;
  const today = londonDay(new Date());
  const daysOff = await loadDaysOff(c.env.DB, today, '9999-12-31');
  const nameOf = new Map(all.map((r) => [r.id, r.name]));
  const fmtD = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const table = (rows: Resource[], empty: string) =>
    rows.length ? (
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Type</th>
            <th>Hours</th>
            <th>Days</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody class={canEdit ? 'sortable' : undefined}>
          {rows.map((r) => (
            <ResourceRow r={r} canEdit={canEdit} editing={canEdit && r.id === editId} />
          ))}
        </tbody>
      </table>
    ) : (
      <p class="card-b muted">{empty}</p>
    );

  return c.html(
    <Shell title="Teams & machines" path="/production" user={user} env={c.env.APP_ENV}>
      <div>
        <p class="sub">
          <a href="/production">Production</a> /
        </p>
        <h1>Teams &amp; machines</h1>
        <p class="sub">{canEdit ? 'Drag the ⠿ handle to change the order people and machines are listed in, here and on the production calendar. ' : ''}Each person and each machine by name. Every machine is Pareve or Meaty, and an item only goes in machines of its own kind. Item pages pick from these when you say who does a task.</p>
      </div>
      <Flash msg={c.req.query('msg')} err={c.req.query('err')} />
      {canEdit && <script dangerouslySetInnerHTML={{ __html: SORT_JS }} />}
      <section class="card" style="overflow:hidden">
        <div class="card-h">
          <h2>People</h2>
        </div>
        {table(people, 'No one added yet.')}
      </section>
      <section class="card" style="overflow:hidden">
        <div class="card-h">
          <h2>Machines</h2>
        </div>
        {table(machines, 'No machines added yet.')}
      </section>
      <section class="card" style="overflow:hidden">
        <div class="card-h">
          <h2>Days off</h2>
          <span class="muted" style="font-size:12.5px">Holidays, sick days, a machine being serviced. The calendar books nothing on them.</span>
        </div>
        {daysOff === null ? (
          <p class="card-b muted">Apply database update 0011 (Settings → Database) to add days off.</p>
        ) : (
          <>
            {daysOff.length ? (
              <table>
                <thead>
                  <tr>
                    <th>Who or what</th>
                    <th>From</th>
                    <th>To</th>
                    <th>Note</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {daysOff.map((d) => (
                    <tr>
                      <td>
                        <b>{nameOf.get(d.resource_id) ?? '?'}</b>
                      </td>
                      <td>{fmtD(d.from_date)}</td>
                      <td>{d.to_date === d.from_date ? '–' : fmtD(d.to_date)}</td>
                      <td>{d.note ?? ''}</td>
                      <td style="text-align:right">
                        {canEdit && (
                          <form method="post" action={`${PATH}/days-off/${d.id}/delete`} onsubmit="return confirm('Remove this day off?')">
                            <button class="btn ghost small" type="submit">
                              Remove
                            </button>
                          </form>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p class="card-b muted">No days off coming up.</p>
            )}
            {canEdit && (
              <form class="card-b row" method="post" action={`${PATH}/days-off`} style="border-top:1px solid var(--line)">
                <label>
                  Who or what
                  <select name="resource_id" required>
                    {all
                      .filter((r) => r.active)
                      .map((r) => (
                        <option value={String(r.id)}>{r.name}</option>
                      ))}
                  </select>
                </label>
                <label>
                  From
                  <input type="date" name="from_date" required value={today} />
                </label>
                <label>
                  To (leave empty for one day)
                  <input type="date" name="to_date" />
                </label>
                <label>
                  Note
                  <input name="note" maxlength={80} placeholder="e.g. Holiday" />
                </label>
                <button class="btn" type="submit">
                  Add day off
                </button>
              </form>
            )}
          </>
        )}
      </section>
      {canEdit && (
        <section class="card">
          <div class="card-h">
            <h2>Add a person or machine</h2>
          </div>
          <form class="card-b row" method="post" action={PATH}>
            <label>
              Name
              <input name="name" required maxlength={60} placeholder="e.g. Jorgina or iCombi 110" />
            </label>
            <label>
              Kind
              <select name="kind">
                <option value="person">Person</option>
                {MACHINE_TYPES.map((t) => (
                  <option value={`machine:${t}`}>Machine: {t}</option>
                ))}
              </select>
            </label>
            <label>
              Machines: Pareve or Meaty
              <select name="kosher">
                <option value="">Not a machine</option>
                {KOSHER.map((k) => (
                  <option value={k}>{kosherLabel(k)}</option>
                ))}
              </select>
            </label>
            {hasStart && (
              <label>
                Starts at
                <input type="time" name="start_time" value="07:00" step={300} style="width:110px" />
              </label>
            )}
            <label>
              Hours a day
              <input name="hours_per_day" value="9" inputmode="decimal" style="width:90px" />
            </label>
            <label>
              Working days
              <DayBoxes days="12345" />
            </label>
            <button class="btn" type="submit">
              Add
            </button>
          </form>
        </section>
      )}
    </Shell>,
  );
});

const readDays = (f: Record<string, unknown>) =>
  DAYS.map((_, i) => (f[`day${i + 1}`] ? String(i + 1) : '')).join('');

resourceRoutes.post('/', async (c) => {
  const f = await c.req.parseBody();
  const name = String(f.name ?? '').trim();
  const kindRaw = String(f.kind ?? 'person');
  const hours = numField(f.hours_per_day, 9);
  const days = readDays(f);
  const isMachine = kindRaw.startsWith('machine:');
  const machineType = isMachine ? kindRaw.slice(8) : null;
  if (!name) return c.redirect(withMsg(PATH, 'Enter a name.', false));
  if (isMachine && !MACHINE_TYPES.includes(machineType as (typeof MACHINE_TYPES)[number]))
    return c.redirect(withMsg(PATH, 'Pick a machine type.', false));
  if (Number.isNaN(hours) || hours > 24) return c.redirect(withMsg(PATH, 'Hours a day is a number from 0 to 24.', false));
  const kosher = String(f.kosher ?? '');
  if (isMachine && !isKosher(kosher)) return c.redirect(withMsg(PATH, 'Say whether the machine is Pareve or Meaty.', false));
  if (await c.env.DB.prepare('SELECT 1 FROM prod_resources WHERE name = ?').bind(name).first())
    return c.redirect(withMsg(PATH, `There's already one called ${name}.`, false));
  const res = await c.env.DB.prepare(
    'INSERT INTO prod_resources (name, kind, machine_type, kosher, hours_per_day, days) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(name, isMachine ? 'machine' : 'person', machineType, isMachine ? kosher : null, hours, days)
    .run();
  const start = String(f.start_time ?? '').trim();
  if (/^\d{2}:\d{2}$/.test(start))
    await c.env.DB.prepare('UPDATE prod_resources SET start_time = ? WHERE id = ?').bind(start, res.meta.last_row_id).run().catch(() => undefined);
  await audit(c.env.DB, c.get('user')!.id, 'prod_resource', res.meta.last_row_id, 'create', { name, machineType, kosher: isMachine ? kosher : null, hours, days, start_time: start || null });
  return c.redirect(withMsg(PATH, `Added ${name}.`));
});

resourceRoutes.post('/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const before = await c.env.DB.prepare('SELECT * FROM prod_resources WHERE id = ?').bind(id).first<Resource>();
  if (!before) return c.redirect(withMsg(PATH, 'That row no longer exists.', false));
  const f = await c.req.parseBody();
  const back = `${PATH}?edit=${id}`;
  const name = String(f.name ?? '').trim();
  const hours = numField(f.hours_per_day, 9);
  const machineType = before.kind === 'machine' ? String(f.machine_type ?? before.machine_type) : null;
  if (!name) return c.redirect(withMsg(back, 'Enter a name.', false));
  if (Number.isNaN(hours) || hours > 24) return c.redirect(withMsg(back, 'Hours a day is a number from 0 to 24.', false));
  if (machineType && !MACHINE_TYPES.includes(machineType as (typeof MACHINE_TYPES)[number]))
    return c.redirect(withMsg(back, 'Pick a machine type.', false));
  const kosher = before.kind === 'machine' ? String(f.kosher ?? '') : null;
  if (kosher !== null && !isKosher(kosher)) return c.redirect(withMsg(back, 'Say whether the machine is Pareve or Meaty.', false));
  if (await c.env.DB.prepare('SELECT 1 FROM prod_resources WHERE name = ? AND id != ?').bind(name, id).first())
    return c.redirect(withMsg(back, `There's already one called ${name}.`, false));
  const startRaw = String(f.start_time ?? '').trim();
  if (before.start_time !== undefined && startRaw && !/^\d{2}:\d{2}$/.test(startRaw)) return c.redirect(withMsg(back, 'Start time looks like 07:30.', false));
  const after = {
    name,
    ...(before.start_time !== undefined ? { start_time: startRaw || before.start_time } : {}),
    machine_type: machineType,
    kosher,
    hours_per_day: hours,
    days: readDays(f),
    auto_book: before.kind === 'person' ? (f.auto_book ? 1 : 0) : 0,
    active: f.active ? 1 : 0,
  };
  await c.env.DB.prepare(
    'UPDATE prod_resources SET name = ?, machine_type = ?, kosher = ?, hours_per_day = ?, days = ?, auto_book = ?, active = ? WHERE id = ?',
  )
    .bind(after.name, after.machine_type, after.kosher, after.hours_per_day, after.days, after.auto_book, after.active, id)
    .run();
  if ('start_time' in after) await c.env.DB.prepare('UPDATE prod_resources SET start_time = ? WHERE id = ?').bind(after.start_time, id).run();
  const { id: _id, kind: _k, created_at: _c, ...was } = before as Resource & { created_at: string };
  await audit(c.env.DB, c.get('user')!.id, 'prod_resource', id, 'update', { before: was, after });
  return c.redirect(withMsg(PATH, `Saved ${name}.`));
});

resourceRoutes.post('/days-off', async (c) => {
  const f = await c.req.parseBody();
  const rid = Number(f.resource_id);
  const from = String(f.from_date ?? '');
  const to = String(f.to_date ?? '') || from;
  const note = String(f.note ?? '').trim().slice(0, 80) || null;
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(from) || !iso.test(to)) return c.redirect(withMsg(PATH, 'Pick the dates.', false));
  if (to < from) return c.redirect(withMsg(PATH, '“To” is before “From”.', false));
  const r = await c.env.DB.prepare('SELECT name FROM prod_resources WHERE id = ?').bind(rid).first<{ name: string }>();
  if (!r) return c.redirect(withMsg(PATH, 'Pick who or what.', false));
  const res = await c.env.DB.prepare('INSERT INTO resource_days_off (resource_id, from_date, to_date, note, created_by) VALUES (?, ?, ?, ?, ?)')
    .bind(rid, from, to, note, c.get('user')!.id)
    .run();
  await audit(c.env.DB, c.get('user')!.id, 'resource_day_off', res.meta.last_row_id, 'create', { resource: r.name, from, to, note });
  return c.redirect(withMsg(PATH, `Added a day off for ${r.name}.`));
});

resourceRoutes.post('/days-off/:id/delete', async (c) => {
  const id = Number(c.req.param('id'));
  const before = await c.env.DB.prepare('SELECT * FROM resource_days_off WHERE id = ?').bind(id).first();
  if (!before) return c.redirect(withMsg(PATH, 'That day off was already removed.', false));
  await c.env.DB.prepare('DELETE FROM resource_days_off WHERE id = ?').bind(id).run();
  await audit(c.env.DB, c.get('user')!.id, 'resource_day_off', id, 'delete', before);
  return c.redirect(withMsg(PATH, 'Day off removed.'));
});

// Save the order of one table (people or machines) after a drag.
resourceRoutes.post('/order', async (c) => {
  const user = c.get('user')!;
  if (user.role === 'operator') return c.json({ ok: false, error: 'Only office staff can change this.' }, 403);
  const body = (await c.req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
  if (!ids.length) return c.json({ ok: false, error: 'Nothing to save.' }, 400);
  try {
    await c.env.DB.batch(ids.map((id, i) => c.env.DB.prepare('UPDATE prod_resources SET sort_order = ? WHERE id = ?').bind(i + 1, id)));
    await audit(c.env.DB, user.id, 'prod_resource', 'order', 'reorder', { ids });
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false, error: 'The order can’t be saved until database update 0015 is applied (Settings → Database).' }, 409);
  }
});
