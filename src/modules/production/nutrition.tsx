// Nutrition tab: per 100 g (or 100 ml) values and the 14 UK allergens, kept in our own database.
// Locked once saved; "Edit" unlocks it. Every save goes in the audit log.

import { Hono } from 'hono';
import { audit } from '../../shared/auth';
import type { AppEnv } from '../../shared/types';
import { fmtNum, fmtWhen, withMsg } from './common';

export const nutritionRoutes = new Hono<AppEnv>();

export const ALLERGENS = [
  'Celery',
  'Cereals containing gluten',
  'Crustaceans',
  'Eggs',
  'Fish',
  'Lupin',
  'Milk',
  'Molluscs',
  'Mustard',
  'Tree nuts',
  'Peanuts',
  'Sesame',
  'Soya',
  'Sulphites',
] as const;

const FIELDS = [
  { key: 'energy_kj', label: 'Energy', unit: 'kJ' },
  { key: 'energy_kcal', label: 'Energy', unit: 'kcal' },
  { key: 'fat', label: 'Fat', unit: 'g' },
  { key: 'saturates', label: 'of which saturates', unit: 'g', sub: true },
  { key: 'carbs', label: 'Carbohydrate', unit: 'g' },
  { key: 'sugars', label: 'of which sugars', unit: 'g', sub: true },
  { key: 'fibre', label: 'Fibre', unit: 'g' },
  { key: 'protein', label: 'Protein', unit: 'g' },
  { key: 'salt', label: 'Salt', unit: 'g' },
] as const;
type FieldKey = (typeof FIELDS)[number]['key'];

type Nutrition = Record<FieldKey, number | null> & {
  per: string;
  allergens: string | null;
  may_contain: string | null;
  notes: string | null;
  updated_at: string;
  by_name: string | null;
};

const list = (s: string | null) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);
const perLabel = (p: string) => (p === '100ml' ? '100 ml' : '100 g');

export async function loadNutrition(db: D1Database, itemId: number) {
  return db
    .prepare('SELECT n.*, u.name AS by_name FROM item_nutrition n LEFT JOIN users u ON u.id = n.updated_by WHERE n.item_id = ?')
    .bind(itemId)
    .first<Nutrition>();
}

export async function NutritionTab(props: { db: D1Database; itemId: number; canEdit: boolean; editing: boolean }) {
  const n = await loadNutrition(props.db, props.itemId);
  const editHref = `/items/${props.itemId}?tab=nutrition&edit=1`;
  return (
    <section class="card" style="overflow:hidden">
      <div class="card-h">
        <h2 style="flex:1">Nutrition and allergens</h2>
        {n && !props.editing && (
          <span class="muted" style="font-size:13px">
            Saved {fmtWhen(n.updated_at)}
            {n.by_name ? ` by ${n.by_name}` : ''}
          </span>
        )}
        {props.canEdit && !props.editing && (
          <a class="btn ghost small" href={editHref}>
            {n ? 'Edit' : 'Add nutrition'}
          </a>
        )}
      </div>
      {props.editing ? <NutritionForm itemId={props.itemId} n={n} /> : n ? <NutritionView n={n} /> : (
        <p class="card-b muted">No nutrition yet.{props.canEdit ? ' Click "Add nutrition" to enter the values per 100 g and the allergens.' : ''}</p>
      )}
    </section>
  );
}

function NutritionView(props: { n: Nutrition }) {
  const { n } = props;
  const has = list(n.allergens);
  const may = list(n.may_contain);
  return (
    <div class="card-b cols" style="grid-template-columns:minmax(0,420px) minmax(0,1fr)">
      <table style="border:1px solid var(--line)">
        <thead>
          <tr>
            <th>Typical values</th>
            <th style="text-align:right">Per {perLabel(n.per)}</th>
          </tr>
        </thead>
        <tbody>
          {FIELDS.map((f) => (
            <tr>
              <td style={'sub' in f ? 'padding-left:32px' : ''}>{f.label}</td>
              <td style="text-align:right">{n[f.key] == null ? <span class="muted">Not given</span> : `${fmtNum(n[f.key]!, 2)} ${f.unit}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <h3 class="h3">Contains</h3>
        <p>{has.length ? has.map((a) => <span class="pill red" style="margin:0 6px 6px 0">{a}</span>) : <span class="pill green">None of the 14 allergens</span>}</p>
        <h3 class="h3" style="margin-top:18px">May contain</h3>
        <p>{may.length ? may.map((a) => <span class="pill orange" style="margin:0 6px 6px 0">{a}</span>) : <span class="muted">Nothing noted</span>}</p>
        {n.notes && (
          <>
            <h3 class="h3" style="margin-top:18px">Notes</h3>
            <p style="white-space:pre-wrap">{n.notes}</p>
          </>
        )}
      </div>
    </div>
  );
}

function NutritionForm(props: { itemId: number; n: Nutrition | null }) {
  const n = props.n;
  const has = new Set(list(n?.allergens ?? null));
  const may = new Set(list(n?.may_contain ?? null));
  return (
    <form method="post" action={`/items/${props.itemId}/nutrition`} class="card-b" style="display:flex;flex-direction:column;gap:18px">
      <label style="max-width:200px">
        Values are per
        <select name="per">
          <option value="100g">100 g</option>
          <option value="100ml" selected={n?.per === '100ml'}>
            100 ml
          </option>
        </select>
      </label>
      <div class="row">
        {FIELDS.map((f) => (
          <label>
            {f.label} ({f.unit})
            <input name={f.key} value={n?.[f.key] == null ? '' : String(n[f.key])} inputmode="decimal" style="width:120px" />
          </label>
        ))}
      </div>
      <table style="border:1px solid var(--line);max-width:620px">
        <thead>
          <tr>
            <th>Allergen</th>
            <th>Contains</th>
            <th>May contain</th>
          </tr>
        </thead>
        <tbody>
          {ALLERGENS.map((a, i) => (
            <tr>
              <td>{a}</td>
              <td>
                <input type="checkbox" name={`has_${i}`} value="1" checked={has.has(a)} style="height:auto" aria-label={`Contains ${a}`} />
              </td>
              <td>
                <input type="checkbox" name={`may_${i}`} value="1" checked={may.has(a)} style="height:auto" aria-label={`May contain ${a}`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <label>
        Notes
        <textarea name="notes" rows={3} style="font:inherit;border:1px solid var(--field);border-radius:6px;padding:8px 12px;max-width:620px">
          {n?.notes ?? ''}
        </textarea>
      </label>
      <div class="row">
        <button class="btn" type="submit">
          Save
        </button>
        <a class="btn ghost" href={`/items/${props.itemId}?tab=nutrition`}>
          Cancel
        </a>
      </div>
    </form>
  );
}

nutritionRoutes.post('/:id{[0-9]+}/nutrition', async (c) => {
  const id = Number(c.req.param('id'));
  const back = `/items/${id}?tab=nutrition&edit=1`;
  const item = await c.env.DB.prepare('SELECT id, name FROM items WHERE id = ?').bind(id).first<{ id: number; name: string }>();
  if (!item) return c.redirect(withMsg('/items', 'That item no longer exists.', false));
  const f = await c.req.parseBody();
  const s = (k: string) => String(f[k] ?? '').trim();
  const per = s('per') === '100ml' ? '100ml' : '100g';
  const vals: Record<string, number | null> = {};
  for (const fd of FIELDS) {
    const raw = s(fd.key).replace(',', '.');
    if (!raw) {
      vals[fd.key] = null;
      continue;
    }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) return c.redirect(withMsg(back, `${fd.label} (${fd.unit}) must be a number of 0 or more.`, false));
    vals[fd.key] = v;
  }
  if (vals.saturates != null && vals.fat != null && vals.saturates > vals.fat)
    return c.redirect(withMsg(back, 'Saturates can’t be more than fat.', false));
  if (vals.sugars != null && vals.carbs != null && vals.sugars > vals.carbs)
    return c.redirect(withMsg(back, 'Sugars can’t be more than carbohydrate.', false));
  const allergens = ALLERGENS.filter((_, i) => f[`has_${i}`]).join(', ') || null;
  const may = ALLERGENS.filter((_, i) => f[`may_${i}`] && !f[`has_${i}`]).join(', ') || null;
  const notes = s('notes') || null;
  const before = await loadNutrition(c.env.DB, id);
  const userId = c.get('user')!.id;
  const cols = FIELDS.map((fd) => fd.key);
  await c.env.DB.prepare(
    `INSERT INTO item_nutrition (item_id, per, ${cols.join(', ')}, allergens, may_contain, notes, updated_by, updated_at)
     VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(item_id) DO UPDATE SET per = excluded.per, ${cols.map((k) => `${k} = excluded.${k}`).join(', ')},
       allergens = excluded.allergens, may_contain = excluded.may_contain, notes = excluded.notes,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  )
    .bind(id, per, ...cols.map((k) => vals[k]), allergens, may, notes, userId)
    .run();
  const slim = (x: Nutrition | null) =>
    x ? { per: x.per, ...Object.fromEntries(cols.map((k) => [k, x[k]])), allergens: x.allergens, may_contain: x.may_contain, notes: x.notes } : null;
  await audit(c.env.DB, userId, 'item_nutrition', id, before ? 'update' : 'create', {
    item: item.name,
    before: slim(before),
    after: { per, ...vals, allergens, may_contain: may, notes },
  });
  return c.redirect(withMsg(`/items/${id}?tab=nutrition`, 'Nutrition saved.'));
});
