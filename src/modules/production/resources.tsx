// Teams & machines: every person and every machine by name, with the hours they're available.
// The calendar (next step) books work onto these rows.

import { Hono } from 'hono';
import { Shell } from '../../shared/layout';
import { audit } from '../../shared/auth';
import type { AppEnv } from '../../shared/types';
import { DAYS, Flash, KOSHER, KosherPill, isKosher, kosherLabel, MACHINE_TYPES, editorsOnlyForPosts, fmtNum, loadResources, numField, withMsg, type Resource } from './common';

export const resourceRoutes = new Hono<AppEnv>();
resourceRoutes.use('*', editorsOnlyForPosts);

const PATH = '/production/resources';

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
      <tr>
        <td>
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
        <td>{fmtNum(r.hours_per_day)} h</td>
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
  const table = (rows: Resource[], empty: string) =>
    rows.length ? (
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Type</th>
            <th>Hours a day</th>
            <th>Days</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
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
        <p class="sub">Each person and each machine by name. Every machine is Pareve or Meaty, and an item only goes in machines of its own kind. Item pages pick from these when you say who does a task.</p>
      </div>
      <Flash msg={c.req.query('msg')} err={c.req.query('err')} />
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
  await audit(c.env.DB, c.get('user')!.id, 'prod_resource', res.meta.last_row_id, 'create', { name, machineType, kosher: isMachine ? kosher : null, hours, days });
  return c.redirect(withMsg(PATH, `Added ${name}.`));
});

resourceRoutes.post('/:id', async (c) => {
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
  const after = {
    name,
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
  const { id: _id, kind: _k, created_at: _c, ...was } = before as Resource & { created_at: string };
  await audit(c.env.DB, c.get('user')!.id, 'prod_resource', id, 'update', { before: was, after });
  return c.redirect(withMsg(PATH, `Saved ${name}.`));
});
