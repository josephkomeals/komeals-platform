// Recipe differences (Joseph, 31 Dec 2026): any order the Kitchen app closed with different ingredient amounts shows
// in Tasks for a manager (Micky) to check. Outcomes: OK as it was, Change the recipe to match (makes a follow-up task),
// or Needs adjusting (with a note). The list comes from the Kitchen app's own close record in the audit log, so it costs
// no Katana reads. Opening one reads that order's recipe once and keeps it for a week (a closed order doesn't change).

import { Hono } from 'hono';
import type { AppEnv } from '../shared/types';
import { audit } from '../shared/auth';
import { fmtNum, fmtWhen, withMsg } from '../modules/production/common';
import { cachedKatana, katanaGet } from '../modules/production/katana';
import { Page } from './routes';

type Change = { recipe_row: number; before: number; after: number };
type CloseDetails = { order_no?: string; amounts_typed?: boolean; made?: { planned: number; made: number }; ingredient_amounts_changed?: Change[] };
export type Diff = { audit_id: number; mo_id: number; at: string; who: string | null; order_no: string; planned: number; made: number; off: (Change & { expected: number })[] };

/** Real differences only. Since 31 Dec every close sends kitchen-rounded amounts (2.083 kg → 2.1 kg) and scales them to
 *  the quantity made, so: only closes where the operator typed amounts ("Used different amounts"; older rows have no flag,
 *  counted as typed), and only gaps over 5% against the recipe scaled to what was made. */
function realChanges(d: CloseDetails) {
  if (d.amounts_typed === false) return [];
  const planned = Number(d.made?.planned) || 0;
  const made = Number(d.made?.made) || planned;
  const ratio = planned > 0 ? made / planned : 1;
  return (d.ingredient_amounts_changed ?? [])
    .map((ch) => ({ ...ch, expected: ch.before * ratio }))
    .filter((ch) => Math.abs(ch.after - ch.expected) > Math.max(1e-6, Math.abs(ch.expected) * 0.05));
}

/** Closes with real differences. `open` = not reviewed yet. Looks back 60 days. */
export async function recipeDiffs(db: D1Database, which: 'open' | 'reviewed' = 'open', limit = 100): Promise<Diff[]> {
  const rows = (
    await db
      .prepare(
        `SELECT a.id, a.entity_id, a.at, a.details, u.name AS who FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN recipe_reviews r ON r.audit_id = a.id
         WHERE a.entity = 'katana_make_order' AND a.action = 'done_as_recipe' AND a.at >= ? AND r.audit_id IS ${which === 'open' ? 'NULL' : 'NOT NULL'}
         AND a.details LIKE '%"after"%'
         ORDER BY a.id DESC LIMIT 500`,
      )
      .bind(new Date(Date.now() - 60 * 86400_000).toISOString())
      .all<{ id: number; entity_id: string; at: string; details: string; who: string | null }>()
  ).results;
  const out: Diff[] = [];
  for (const r of rows) {
    let d: CloseDetails;
    try {
      d = JSON.parse(r.details) as CloseDetails;
    } catch {
      continue;
    }
    const off = realChanges(d);
    if (!off.length) continue;
    out.push({ audit_id: r.id, mo_id: Number(r.entity_id), at: r.at, who: r.who, order_no: d.order_no ?? `MO ${r.entity_id}`, planned: Number(d.made?.planned) || 0, made: Number(d.made?.made) || 0, off });
    if (out.length >= limit) break;
  }
  return out;
}

export const OUTCOMES = {
  ok: { label: 'OK as it was', pill: 'green' },
  change_recipe: { label: 'Change the recipe to match', pill: 'blue' },
  adjust: { label: 'Needs adjusting', pill: 'orange' },
} as const;

export function DiffList(props: { list: Diff[] }) {
  if (!props.list.length) return null;
  return (
    <div class="card" style="margin-bottom:16px">
      <div class="card-h">
        <h2 class="h3" style="flex:1">
          Recipes closed with different amounts <span class="count" style="background:var(--orange-soft);color:var(--orange)">{props.list.length}</span>
        </h2>
        <span class="muted" style="font-size:12.5px">For Micky to check</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Closed</th>
            <th>Order</th>
            <th>By</th>
            <th>Differences</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {props.list.map((d) => (
            <tr>
              <td>{fmtWhen(d.at)}</td>
              <td>{d.order_no}</td>
              <td>{d.who ?? '—'}</td>
              <td>
                {d.off.length} ingredient{d.off.length === 1 ? '' : 's'}
                {d.made !== d.planned ? <span class="muted"> · made {fmtNum(d.made, 2)} of {fmtNum(d.planned, 2)}</span> : null}
              </td>
              <td style="text-align:right">
                <a class="btn small" href={`/manager/recipe-check/${d.audit_id}`}>
                  Check
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- One check ----------

type RRow = { id: number; variant_id: number };
type MOh = { variant_id: number; order_no: string };

export const recipeRoutes = new Hono<AppEnv>();

recipeRoutes.get('/recipe-check/:id{[0-9]+}', async (c) => {
  const user = c.get('user')!;
  const id = Number(c.req.param('id'));
  const a = await c.env.DB.prepare("SELECT a.id, a.entity_id, a.at, a.details, u.name AS who FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.id = ? AND a.entity = 'katana_make_order' AND a.action = 'done_as_recipe'")
    .bind(id)
    .first<{ id: number; entity_id: string; at: string; details: string; who: string | null }>();
  if (!a) return c.notFound();
  const d = JSON.parse(a.details) as CloseDetails;
  const off = realChanges(d);
  const moId = Number(a.entity_id);
  const review = await c.env.DB.prepare('SELECT r.*, u.name AS reviewer FROM recipe_reviews r JOIN users u ON u.id = r.reviewed_by WHERE r.audit_id = ?')
    .bind(id)
    .first<{ outcome: keyof typeof OUTCOMES; note: string | null; reviewer: string; reviewed_at: string; task_id: number | null }>();

  // Names and units: the order's recipe rows, read once and kept a week.
  const names = new Map<number, { name: string; uom: string | null }>();
  let product: string | null = null;
  const key = c.env.KATANA_API_KEY;
  if (key) {
    try {
      const info = await cachedKatana(c.env.DB, `mgr_recipe_${moId}`, 7 * 86400, async () => {
        const rows = (await katanaGet<RRow>(key, `/manufacturing_order_recipe_rows?manufacturing_order_id=${moId}&limit=250`)).data.map((r) => ({ id: r.id, variant_id: r.variant_id }));
        const mo = (await katanaGet<MOh>(key, `/manufacturing_orders?ids=${moId}`)).data[0];
        return { rows, variant: mo?.variant_id ?? null };
      });
      const vids = [...info.rows.map((r) => r.variant_id), ...(info.variant ? [info.variant] : [])];
      const items = vids.length
        ? (await c.env.DB.prepare(`SELECT katana_variant_id, name, uom FROM items WHERE katana_variant_id IN (${vids.map(() => '?').join(',')})`).bind(...vids).all<{ katana_variant_id: number; name: string; uom: string | null }>()).results
        : [];
      const byV = new Map(items.map((i) => [i.katana_variant_id, i]));
      for (const r of info.rows) {
        const it = byV.get(r.variant_id);
        names.set(r.id, { name: it?.name ?? `Item ${r.variant_id}`, uom: it?.uom ?? null });
      }
      if (info.variant) product = byV.get(info.variant)?.name ?? null;
    } catch {
      /* Katana busy: show row numbers instead of names */
    }
  }
  const planned = Number(d.made?.planned) || 0;
  const made = Number(d.made?.made) || planned;
  const pct = (ch: { after: number; expected: number }) => (ch.expected ? Math.round(((ch.after - ch.expected) / ch.expected) * 100) : 0);
  return c.html(
    <Page title={`Check ${d.order_no ?? ''}`} user={user} env={c.env.APP_ENV} tab="tasks" msg={c.req.query('msg')} err={c.req.query('err')}>
      <p style="margin:0 0 12px">
        <a href="/manager/tasks">← Tasks</a>
      </p>
      <div class="card" style="margin-bottom:16px">
        <div class="card-h">
          <h2 class="h3" style="flex:1">
            {product ?? 'Make order'} <span class="muted">· {d.order_no ?? `MO ${moId}`}</span>
          </h2>
          {review && <span class={`pill ${OUTCOMES[review.outcome].pill}`}>{OUTCOMES[review.outcome].label}</span>}
        </div>
        <div class="card-b">
          <p style="margin:0 0 10px" class="muted">
            Closed on the Kitchen app by {a.who ?? 'someone'} on {fmtWhen(a.at)}. Made {fmtNum(made, 2)} of {fmtNum(planned, 2)} planned
            {made !== planned ? ', so the recipe amounts are scaled to that before comparing.' : '.'}
          </p>
        </div>
        <table>
          <thead>
            <tr>
              <th>Ingredient</th>
              <th style="text-align:right">Recipe says</th>
              <th style="text-align:right">Used</th>
              <th style="text-align:right">Difference</th>
            </tr>
          </thead>
          <tbody>
            {off.map((ch) => {
              const n = names.get(ch.recipe_row);
              const p = pct(ch);
              return (
                <tr>
                  <td>{n?.name ?? `Recipe line ${ch.recipe_row}`}</td>
                  <td style="text-align:right">
                    {fmtNum(ch.expected, 3)} {n?.uom ?? ''}
                  </td>
                  <td style="text-align:right">
                    {fmtNum(ch.after, 3)} {n?.uom ?? ''}
                  </td>
                  <td style="text-align:right" class={p > 0 ? 'minus' : 'plus'}>
                    {p > 0 ? '+' : ''}
                    {p}%
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div class="card-b">
          {review ? (
            <p style="margin:0">
              Checked by {review.reviewer} on {fmtWhen(review.reviewed_at)}.{review.note ? ` “${review.note}”` : ''}
              {review.task_id ? (
                <>
                  {' '}
                  Follow-up: <a href={`/manager/task/${review.task_id}`}>update the recipe</a>.
                </>
              ) : null}
            </p>
          ) : (
            <form method="post" action={`/manager/recipe-check/${id}`} style="display:flex;flex-direction:column;gap:10px">
              <textarea name="note" maxlength={1000} placeholder="Note (needed for “Needs adjusting”, e.g. what the kitchen should do differently)" aria-label="Note" />
              <div style="display:flex;gap:10px;flex-wrap:wrap">
                <button class="btn" type="submit" name="outcome" value="ok" style="background:var(--green)">
                  OK as it was
                </button>
                <button class="btn" type="submit" name="outcome" value="change_recipe">
                  Change the recipe to match
                </button>
                <button class="btn" type="submit" name="outcome" value="adjust" style="background:var(--orange)">
                  Needs adjusting
                </button>
              </div>
              <span class="muted" style="font-size:12px">
                “Change the recipe” adds a task for you to update the recipe in Katana. Nothing in Katana changes from this page.
              </span>
            </form>
          )}
        </div>
      </div>
    </Page>,
  );
});

recipeRoutes.post('/recipe-check/:id{[0-9]+}', async (c) => {
  const user = c.get('user')!;
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const back = `/manager/recipe-check/${id}`;
  const f = await c.req.parseBody();
  const outcome = String(f['outcome'] ?? '') as keyof typeof OUTCOMES;
  const note = String(f['note'] ?? '').trim().slice(0, 1000) || null;
  if (!(outcome in OUTCOMES)) return c.redirect(back);
  if (outcome === 'adjust' && !note) return c.redirect(withMsg(back, 'Add a note saying what needs adjusting.', false));
  const a = await db.prepare("SELECT entity_id, details FROM audit_log WHERE id = ? AND entity = 'katana_make_order' AND action = 'done_as_recipe'").bind(id).first<{ entity_id: string; details: string }>();
  if (!a) return c.notFound();
  if (await db.prepare('SELECT 1 FROM recipe_reviews WHERE audit_id = ?').bind(id).first()) return c.redirect(withMsg(back, 'Someone has already checked this one.', false));
  const orderNo = (JSON.parse(a.details) as CloseDetails).order_no ?? null;
  let taskId: number | null = null;
  if (outcome === 'change_recipe') {
    const t = await db
      .prepare('INSERT INTO mgr_tasks (title, details, assigned_to, created_by, due_date) VALUES (?, ?, ?, ?, NULL)')
      .bind(`Update the recipe to match ${orderNo ?? 'the closed order'}`, `${note ? `${note}\n\n` : ''}Differences: /manager/recipe-check/${id}`, user.id, user.id)
      .run();
    taskId = Number(t.meta.last_row_id);
    await audit(db, user.id, 'mgr_task', taskId, 'create', { from_recipe_check: id });
  }
  await db.prepare('INSERT INTO recipe_reviews (audit_id, katana_mo_id, order_no, outcome, note, task_id, reviewed_by) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, Number(a.entity_id), orderNo, outcome, note, taskId, user.id).run();
  await audit(db, user.id, 'recipe_review', id, outcome, { order_no: orderNo, note, task: taskId });
  return c.redirect(withMsg('/manager/tasks', `${orderNo ?? 'Order'}: ${OUTCOMES[outcome].label.toLowerCase()}.${taskId ? ' A task to update the recipe is on your list.' : ''}`));
});
