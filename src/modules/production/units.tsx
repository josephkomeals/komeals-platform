// Units section on each item page: as many units as the kitchen needs, beyond Katana's two.
// Every unit converts to the item's Katana stock unit, so amounts can always go back to Katana in its own unit.
// Reference design: design/operator-app/Units.dc.html (screen 4 of the operator app mockup).

import { Hono } from 'hono';
import { audit } from '../../shared/auth';
import type { AppEnv } from '../../shared/types';
import { fmtNum, numField, withMsg } from './common';
import type { Item } from './items';
import { katanaGet } from './katana';

export const unitRoutes = new Hono<AppEnv>();

type Dim = 'weight' | 'volume' | 'count';
// Standard conversions, in grams / millilitres / pieces. Cups and spoons are US kitchen measures.
const STD: Record<Dim, Record<string, number>> = {
  weight: { g: 1, kg: 1000, lb: 453.592, oz: 28.3495 },
  volume: { ml: 1, l: 1000, gal: 3785.41, qt: 946.353, pt: 473.176, cup: 236.588, 'fl oz': 29.5735, tbsp: 14.7868, tsp: 4.92892 },
  count: { pcs: 1, ea: 1, dozen: 12 },
};
const ALIASES: Record<string, string> = {
  gram: 'g', grams: 'g', gr: 'g', kgs: 'kg', kilo: 'kg', lbs: 'lb', ltr: 'l', litre: 'l', liter: 'l', litres: 'l', liters: 'l',
  each: 'ea', pc: 'pcs', piece: 'pcs', pieces: 'pcs', floz: 'fl oz', gallon: 'gal', quart: 'qt', pint: 'pt', cups: 'cup',
};
const norm = (u: string) => {
  const k = u.trim().toLowerCase();
  return ALIASES[k] ?? k;
};
const dimOf = (u: string): Dim | null => {
  const k = norm(u);
  for (const d of Object.keys(STD) as Dim[]) if (k in STD[d]) return d;
  return null;
};
/** How many stock units one standard unit is, when both are standard units of the same kind. */
const stdFactor = (unit: string, base: string) => {
  const d = dimOf(unit);
  if (!d || d !== dimOf(base)) return null;
  return STD[d][norm(unit)] / STD[d][norm(base)];
};

export type Unit = {
  id?: number;
  name: string;
  source: 'katana' | 'standard' | 'custom';
  eq_qty: number;
  eq_unit: string;
  factor: number;
  show_operators: number;
  is_default: number;
};

const baseOf = (it: Item) => it.uom || 'pcs';

/**
 * The unit to show an amount in (amount is in the Katana stock unit).
 * auto: the biggest unit that gives a clean number from 1 up to 999 (whole, or a quarter: 10 kg → 1 case, 2.5 kg stays 2.5 kg);
 * otherwise the default unit if that gives at least 1 (12.3 kg); otherwise a smaller unit that gives at least 1 (0.1 kg → 100 g);
 * otherwise the smallest unit. fixed: always the default unit.
 */
export function bestUnit(amount: number, units: Unit[], mode: string | null | undefined): Unit | undefined {
  const def = units.find((u) => u.is_default) ?? units[0];
  if (mode === 'fixed' || units.length < 2 || !(amount > 0)) return def;
  const bySize = [...units].sort((a, b) => b.factor - a.factor);
  const q = (u: Unit) => amount / u.factor;
  const clean = (x: number) => Math.abs(x * 4 - Math.round(x * 4)) < 0.02;
  return (
    bySize.find((u) => q(u) >= 1 - 1e-9 && q(u) < 1000 && clean(q(u))) ??
    (def && q(def) >= 1 - 1e-9 ? def : undefined) ??
    bySize.find((u) => q(u) >= 1 - 1e-9) ??
    bySize[bySize.length - 1]
  );
}

/**
 * Kitchen app: when the stock unit is kg or L and the item has no g / ml unit at all, add it,
 * so small amounts read as 80 g rather than 0.08 Kg. A g / ml unit saved as Hidden stays hidden.
 */
export function withSmallMetric(all: Unit[], base: string): Unit[] {
  const small = norm(base) === 'kg' ? 'g' : norm(base) === 'l' ? 'ml' : null;
  if (!small || all.some((u) => norm(u.name) === small)) return all;
  const f = stdFactor(small, base)!;
  return [...all, { name: small, source: 'standard', eq_qty: f, eq_unit: base, factor: f, show_operators: 1, is_default: 0 }];
}

/** Units for an item: Katana's own two first (always present, values from Katana), then the saved ones. */
export async function loadUnits(db: D1Database, it: Item): Promise<Unit[]> {
  const saved = (await db.prepare('SELECT * FROM item_units WHERE item_id = ? ORDER BY rank').bind(it.id).all<Unit>()).results;
  const base = baseOf(it);
  const find = (n: string) => saved.find((u) => u.name.toLowerCase() === n.toLowerCase());
  const katana: Unit[] = [
    { name: base, source: 'katana', eq_qty: 1, eq_unit: base, factor: 1, show_operators: find(base)?.show_operators ?? 1, is_default: find(base)?.is_default ?? 0 },
  ];
  if (it.purchase_uom && it.purchase_uom_rate && it.purchase_uom.toLowerCase() !== base.toLowerCase())
    katana.push({
      name: it.purchase_uom,
      source: 'katana',
      eq_qty: it.purchase_uom_rate,
      eq_unit: base,
      factor: it.purchase_uom_rate,
      show_operators: find(it.purchase_uom)?.show_operators ?? 0,
      is_default: find(it.purchase_uom)?.is_default ?? 0,
    });
  const rest = saved.filter((u) => u.source !== 'katana' && !katana.some((k) => k.name.toLowerCase() === u.name.toLowerCase()));
  const all = [...katana, ...rest];
  if (!all.some((u) => u.is_default)) all[0].is_default = 1;
  return all;
}

const fmtSmall = (n: number) => (n >= 1 ? fmtNum(n, 2) : Number(n.toPrecision(3)).toString());
const kindLabel = (u: Unit, base: string) => {
  const d = dimOf(u.name);
  const bd = dimOf(base);
  if (u.source === 'katana') return u.name.toLowerCase() === base.toLowerCase() ? 'Katana stock unit' : 'Katana purchase unit';
  if (d && bd && d !== bd) return 'Uses this item’s density';
  return u.source === 'standard' ? 'Standard' : 'Custom';
};

export async function UnitsSection(props: { db: D1Database; item: Item; canEdit: boolean; editing: boolean; check?: string; katanaKey?: string }) {
  const { item: it } = props;
  const base = baseOf(it);
  const units = await loadUnits(props.db, it);
  const missingStd = Object.keys(STD[dimOf(base) ?? 'count'] ?? {}).filter(
    (n) => dimOf(base) && stdFactor(n, base) !== null && !units.some((u) => norm(u.name) === n),
  );
  const check = numField(props.check, 0) || 0;
  // Batch tracking lives in Katana; ask it once for this item so the use-by setting only shows where it matters.
  let tracked = false;
  if (props.katanaKey && it.shelf_life_days !== undefined) {
    try {
      const r = await katanaGet<{ id: number; product_or_material?: { batch_tracked?: boolean } }>(props.katanaKey, `/variants?ids[]=${it.katana_variant_id}&extend=product_or_material`);
      tracked = !!r.data[0]?.product_or_material?.batch_tracked;
    } catch {
      tracked = it.shelf_life_days != null; // Katana busy: still show a saved setting
    }
  }
  return (
    <>
    <section class="card" style="overflow:hidden" id="units">
      <div class="card-h">
        <h2 style="flex:1">Units</h2>
        {!props.editing && (
          <span class="muted" style="font-size:12.5px">
            Kitchen app: {it.unit_mode === 'fixed' ? 'always the default unit' : 'best-fit unit'}
          </span>
        )}
        {props.canEdit && !props.editing && (
          <a class="icon-btn" href={`/items/${it.id}?edit=units#units`} title="Edit units" aria-label="Edit units">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />
            </svg>
          </a>
        )}
      </div>
      {props.editing ? (
        <UnitsForm item={it} base={base} units={units} missingStd={missingStd} />
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Unit</th>
                <th>Equals</th>
                <th>Operators</th>
              </tr>
            </thead>
            <tbody>
              {units.map((u) => (
                <tr>
                  <td>
                    <b>{u.name}</b>
                  </td>
                  <td>
                    {u.source === 'katana' && u.factor === 1
                      ? '—'
                      : `${fmtSmall(u.eq_qty)} ${u.eq_unit}${norm(u.eq_unit) !== norm(base) ? ` (${fmtSmall(u.factor)} ${base})` : ''}`}
                    <div class="muted" style="font-size:12px">{kindLabel(u, base)}</div>
                  </td>
                  <td>
                    {u.show_operators ? <span class="pill green">Shown</span> : <span class="pill">Hidden</span>} {u.is_default ? <span class="pill blue">Default</span> : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {units.length > 1 && (
            <div class="card-b" style="border-top:1px solid var(--line)">
              <form class="row" method="get" action={`/items/${it.id}#units`} style="align-items:center">
                <span>Check it:</span>
                <input name="check" value={check ? String(check) : ''} inputmode="decimal" placeholder="e.g. 10" style="width:100px" />
                <span>{base} in every unit</span>
                <button class="btn ghost small" type="submit">
                  Convert
                </button>
              </form>
              {check > 0 && (
                <div class="tiles" style="margin-top:12px;grid-template-columns:repeat(auto-fit,minmax(90px,1fr))">
                  {units.map((u) => (
                    <div class="card tile">
                      <div class="v">{fmtSmall(check / u.factor)}</div>
                      <div class="k">{u.name}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
    {tracked && (
      <section class="card" id="use-by">
        <div class="card-h">
          <h2 style="flex:1">Batch and use-by</h2>
          <span class="muted" style="font-size:12.5px">Batch tracked in Katana</span>
        </div>
        <form class="card-b" method="post" action={`/items/${it.id}/shelf-life`} style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0">
          <span>Default use-by:</span>
          <input name="shelf_life_days" value={it.shelf_life_days != null ? String(it.shelf_life_days) : ''} inputmode="numeric" placeholder="e.g. 3" style="width:70px" disabled={!props.canEdit} />
          <span>days after it’s made or received</span>
          {props.canEdit && (
            <button class="btn" type="submit">
              Save
            </button>
          )}
          <span class="muted" style="font-size:12.5px;flex-basis:100%">The Kitchen app fills in the expiry date from this when an order is closed (operators can change it). It goes on the Katana batch and the label.</span>
        </form>
      </section>
    )}
    </>
  );
}

const BLANK = 3;

function UnitsForm(props: { item: Item; base: string; units: Unit[]; missingStd: string[] }) {
  const { base } = props;
  const rows: (Unit | null)[] = [...props.units, ...Array(BLANK).fill(null)];
  const ofOptions = [...new Set([base, ...Object.keys(STD[dimOf(base) ?? 'count']).filter((n) => stdFactor(n, base) !== null), ...props.units.map((u) => u.name)])];
  const otherDim = (dimOf(base) === 'weight' ? STD.volume : dimOf(base) === 'volume' ? STD.weight : {}) as Record<string, number>;
  return (
    <form method="post" action={`/items/${props.item.id}/units`}>
      <table>
        <thead>
          <tr>
            <th>Unit</th>
            <th>1 unit equals</th>
            <th>Of</th>
            <th>Operators see it</th>
            <th>Operator default</th>
            <th>Remove</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((u, i) => {
            const fixed = u?.source === 'katana';
            return (
              <tr>
                <td>
                  {fixed ? (
                    <>
                      <b>{u!.name}</b> <span class="muted">(Katana)</span>
                      <input type="hidden" name={`u${i}_name`} value={u!.name} />
                    </>
                  ) : (
                    <input name={`u${i}_name`} value={u?.name ?? ''} maxlength={20} placeholder={u ? '' : 'e.g. scoop'} style="width:120px" />
                  )}
                </td>
                <td>
                  {fixed ? (
                    <span class="muted">{u!.factor === 1 ? '—' : fmtSmall(u!.eq_qty)}</span>
                  ) : (
                    <input name={`u${i}_qty`} value={u ? String(u.eq_qty) : ''} inputmode="decimal" style="width:100px" />
                  )}
                </td>
                <td>
                  {fixed ? (
                    <span class="muted">{u!.factor === 1 ? '' : base}</span>
                  ) : (
                    <select name={`u${i}_of`}>
                      {ofOptions
                        .filter((o) => o !== u?.name)
                        .map((o) => (
                          <option selected={u ? u.eq_unit === o : o === base}>{o}</option>
                        ))}
                    </select>
                  )}
                </td>
                <td>
                  <input type="checkbox" name={`u${i}_show`} value="1" checked={u ? !!u.show_operators : true} style="height:auto" />
                </td>
                <td>
                  <input type="radio" name="default" value={String(i)} checked={!!u?.is_default} style="height:auto" />
                </td>
                <td>{u && !fixed && <input type="checkbox" name={`u${i}_del`} value="1" style="height:auto" />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div class="card-b" style="border-top:1px solid var(--line)">
        <p class="muted" style="font-size:13px;margin:0 0 10px">
          Same-kind units convert by themselves: pick one from "Of" (for example 1 tray equals 2.5 kg). For a {dimOf(base) === 'weight' ? 'volume' : 'weight'} unit
          on a {dimOf(base) ?? base} item{Object.keys(otherDim).length ? ` (like ${Object.keys(otherDim).slice(0, 3).join(', ')})` : ''}, say what one weighs or holds once,
          for example 1 cup equals 200 g. That's this item's density.
        </p>
        <fieldset style="border:0;padding:0;margin:0 0 12px;display:flex;flex-direction:column;gap:6px">
          <legend class="muted" style="font-size:13px;margin-bottom:6px;padding:0">How the Kitchen app shows amounts</legend>
          <label style="flex-direction:row;align-items:center;gap:6px;color:var(--ink)">
            <input type="radio" name="unit_mode" value="auto" checked={props.item.unit_mode !== 'fixed'} style="height:auto" />
            Best fit: picks the unit that reads best for each amount, from the units operators see (10 kg shows as 1 case when a case is 10 kg; 0.1 kg shows as 100 g)
          </label>
          <label style="flex-direction:row;align-items:center;gap:6px;color:var(--ink)">
            <input type="radio" name="unit_mode" value="fixed" checked={props.item.unit_mode === 'fixed'} style="height:auto" />
            Always the operator default unit
          </label>
        </fieldset>
        {props.missingStd.length > 0 && (
          <label style="flex-direction:row;align-items:center;gap:6px;margin-bottom:12px">
            <input type="checkbox" name="add_std" value="1" style="height:auto" />
            Also add the standard units: {props.missingStd.join(', ')}
          </label>
        )}
        <div class="row">
          <button class="btn" type="submit">
            Save
          </button>
          <a class="btn ghost" href={`/items/${props.item.id}#units`}>
            Cancel
          </a>
        </div>
      </div>
    </form>
  );
}

unitRoutes.post('/:id{[0-9]+}/units', async (c) => {
  const id = Number(c.req.param('id'));
  const back = `/items/${id}?edit=units`;
  const it = await c.env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(id).first<Item>();
  if (!it) return c.redirect(withMsg('/items', 'That item no longer exists.', false));
  const base = baseOf(it);
  const before = await loadUnits(c.env.DB, it);
  const f = await c.req.parseBody();
  const s = (k: string) => String(f[k] ?? '').trim();
  const defIdx = s('default');

  // Katana's own units keep their values; only "show" and "default" change.
  const out: Unit[] = before
    .filter((u) => u.source === 'katana')
    .map((u, i) => ({ ...u, show_operators: f[`u${i}_show`] ? 1 : 0, is_default: defIdx === String(i) ? 1 : 0 }));
  const factorOf = (name: string): number | null => {
    const known = out.find((u) => norm(u.name) === norm(name));
    if (known) return known.factor;
    return stdFactor(name, base);
  };
  // Rows can refer to each other ("1 scoop = 0.75 cup"), so resolve in a few passes.
  const pending: { i: number; name: string; qty: number; of: string; show: number; def: number }[] = [];
  const nRows = before.length + BLANK;
  for (let i = out.length; i < nRows; i++) {
    const name = s(`u${i}_name`);
    if (!name || f[`u${i}_del`]) continue;
    const qty = numField(f[`u${i}_qty`], NaN);
    if (!(qty > 0)) return c.redirect(withMsg(back, `${name}: say what one ${name} equals (a number above 0).`, false) + '#units');
    if (out.some((u) => u.name.toLowerCase() === name.toLowerCase()) || pending.some((p) => p.name.toLowerCase() === name.toLowerCase()))
      return c.redirect(withMsg(back, `${name} is listed twice.`, false) + '#units');
    pending.push({ i, name, qty, of: s(`u${i}_of`) || base, show: f[`u${i}_show`] ? 1 : 0, def: defIdx === String(i) ? 1 : 0 });
  }
  for (let pass = 0; pass < 5 && pending.length; pass++) {
    for (const p of [...pending]) {
      const fo = factorOf(p.of);
      if (fo === null) continue;
      out.push({
        name: p.name,
        source: stdFactor(p.name, base) !== null && Math.abs(stdFactor(p.name, base)! - p.qty * fo) < 1e-9 ? 'standard' : 'custom',
        eq_qty: p.qty,
        eq_unit: p.of,
        factor: p.qty * fo,
        show_operators: p.show,
        is_default: p.def,
      });
      pending.splice(pending.indexOf(p), 1);
    }
  }
  if (pending.length) return c.redirect(withMsg(back, `${pending[0].name}: can't work out what "${pending[0].of}" is for this item.`, false) + '#units');
  if (f.add_std) {
    for (const n of Object.keys(STD[dimOf(base) ?? 'count'])) {
      const fac = stdFactor(n, base);
      if (fac === null || out.some((u) => norm(u.name) === n)) continue;
      out.push({ name: n, source: 'standard', eq_qty: fac, eq_unit: base, factor: fac, show_operators: 1, is_default: 0 });
    }
  }
  if (!out.some((u) => u.is_default)) out[0].is_default = 1;

  const db = c.env.DB;
  const mode = s('unit_mode') === 'fixed' ? 'fixed' : 'auto';
  const hasMode = it.unit_mode !== undefined; // column exists once database update 0009 is applied
  await db.batch([
    ...(hasMode ? [db.prepare('UPDATE items SET unit_mode = ? WHERE id = ?').bind(mode, id)] : []),
    db.prepare('DELETE FROM item_units WHERE item_id = ?').bind(id),
    ...out.map((u, i) =>
      db
        .prepare(
          'INSERT INTO item_units (item_id, rank, name, source, eq_qty, eq_unit, factor, show_operators, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(id, i + 1, u.name, u.source, u.eq_qty, u.eq_unit, u.factor, u.show_operators, u.is_default),
    ),
  ]);
  const slim = (us: Unit[]) => us.map(({ name, eq_qty, eq_unit, factor, show_operators, is_default }) => ({ name, eq_qty, eq_unit, factor, show_operators, is_default }));
  await audit(db, c.get('user')!.id, 'item_units', id, 'update', { item: it.name, before: slim(before), after: slim(out), ...(hasMode && mode !== it.unit_mode ? { kitchen_units: { before: it.unit_mode, after: mode } } : {}) });
  return c.redirect(withMsg(`/items/${id}`, 'Units saved.') + '#units');
});

// ---------- Default use-by (batch-tracked items) ----------

unitRoutes.post('/:id{[0-9]+}/shelf-life', async (c) => {
  const user = c.get('user')!;
  const id = Number(c.req.param('id'));
  if (user.role === 'operator') return c.text('Only managers and admins can change this.', 403);
  const f = await c.req.parseBody();
  const raw = String(f['shelf_life_days'] ?? '').trim();
  const life = raw === '' ? null : Math.min(3650, Math.max(0, Math.round(Number(raw)) || 0));
  const it = await c.env.DB.prepare('SELECT * FROM items WHERE id = ?').bind(id).first<Item>();
  if (!it) return c.notFound();
  try {
    await c.env.DB.prepare('UPDATE items SET shelf_life_days = ? WHERE id = ?').bind(life, id).run();
  } catch {
    return c.redirect(withMsg(`/items/${id}`, 'Apply the latest database update (Settings → Database) first.', false));
  }
  await audit(c.env.DB, user.id, 'item', id, 'shelf_life', { item: it.name, before: it.shelf_life_days ?? null, after: life });
  return c.redirect(withMsg(`/items/${id}`, life == null ? 'Default use-by cleared.' : `Default use-by set to ${life} day${life === 1 ? '' : 's'}.`) + '#use-by');
});
