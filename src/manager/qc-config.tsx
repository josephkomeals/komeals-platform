// Quality check settings on the item page (Joseph, 31 Dec 2026): switch QC on for an item and set its questions
// (photo, 1–5 rating, yes/no, number, text, or a pick from options). Only items with QC on go to the managers app's QC
// list, and the Kitchen app sends only those to QC instead of closing them. The item page also lists recent QC results.
// Settings are a locked record: "Edit" unlocks them; every save is in the audit log.

import { Hono } from 'hono';
import type { AppEnv, User } from '../shared/types';
import { audit } from '../shared/auth';
import { fmtWhen, withMsg } from '../modules/production/common';

export const Q_TYPES = [
  { key: 'photo', label: 'Photo' },
  { key: 'rating', label: 'Rating 1–5' },
  { key: 'yesno', label: 'Yes / No' },
  { key: 'number', label: 'Number' },
  { key: 'text', label: 'Text' },
  { key: 'choice', label: 'Pick from options' },
] as const;
export type QType = (typeof Q_TYPES)[number]['key'];
export type Question = { id: number; item_id: number; rank: number; label: string; type: QType; options: string | null; required: number };

/** Starting questions when QC is first switched on (the ones Joseph listed). */
const DEFAULTS: { label: string; type: QType }[] = [
  { label: 'Photo of the dish', type: 'photo' },
  { label: 'Photo on the scale', type: 'photo' },
  { label: 'Photo of the label', type: 'photo' },
  { label: 'Taste rating', type: 'rating' },
];

export async function loadQuestions(db: D1Database, itemId: number): Promise<Question[]> {
  try {
    return (await db.prepare('SELECT id, item_id, rank, label, type, options, required FROM item_qc_questions WHERE item_id = ? AND active = 1 ORDER BY rank, id').bind(itemId).all<Question>()).results;
  } catch {
    return [];
  }
}

/** Is QC switched on for this Katana variant? (Used by the QC list and the Kitchen app.) Null = update not applied. */
export async function qcOnForVariant(db: D1Database, variantId: number): Promise<boolean | null> {
  try {
    const r = await db.prepare('SELECT q.enabled FROM item_qc q JOIN items i ON i.id = q.item_id WHERE i.katana_variant_id = ?').bind(variantId).first<{ enabled: number }>();
    return !!r?.enabled;
  } catch {
    return null;
  }
}

/** Variant ids with QC on. Null = update not applied yet. */
export async function qcVariants(db: D1Database): Promise<Set<number> | null> {
  try {
    return new Set((await db.prepare('SELECT i.katana_variant_id AS v FROM item_qc q JOIN items i ON i.id = q.item_id WHERE q.enabled = 1').all<{ v: number }>()).results.map((r) => r.v));
  } catch {
    return null;
  }
}

export async function itemByVariant(db: D1Database, variantId: number) {
  return db.prepare('SELECT id, name, shelf_life_days FROM items WHERE katana_variant_id = ?').bind(variantId).first<{ id: number; name: string; shelf_life_days: number | null }>().catch(() => null);
}

const typeLabel = (t: string) => Q_TYPES.find((x) => x.key === t)?.label ?? t;

/** The "Quality check" card on the item page (Item info tab, under Production). */
export async function QcSection(props: { db: D1Database; itemId: number; user: User; editing: boolean }) {
  let on = false;
  let ready = true;
  try {
    on = !!(await props.db.prepare('SELECT enabled FROM item_qc WHERE item_id = ?').bind(props.itemId).first<{ enabled: number }>())?.enabled;
  } catch {
    ready = false;
  }
  const canEdit = props.user.role !== 'operator';
  const head = (
    <div class="card-h">
      <h2 style="flex:1" id="qc">
        Quality check
      </h2>
      {ready && (on ? <span class="pill green">On</span> : <span class="pill">Off</span>)}
      {ready && canEdit && !props.editing && (
        <a class="btn small ghost" href={`/items/${props.itemId}?edit=qc#qc`}>
          Edit
        </a>
      )}
    </div>
  );
  if (!ready)
    return (
      <section class="card" style="margin-top:28px">
        {head}
        <p class="card-b muted">Needs a database update first (Settings → Database).</p>
      </section>
    );
  const qs = await loadQuestions(props.db, props.itemId);
  if (props.editing && canEdit) {
    const rows = [...qs.map((q) => ({ ...q })), ...(qs.length ? [] : DEFAULTS.map((d) => ({ id: 0, item_id: props.itemId, rank: 0, label: d.label, type: d.type, options: null, required: 1 })))];
    const blanks = 3;
    return (
      <section class="card" style="margin-top:28px">
        {head}
        <form class="card-b" method="post" action={`/manager/item-qc/${props.itemId}`} style="display:flex;flex-direction:column;gap:14px">
          <label style="display:flex;gap:8px;align-items:center">
            <input type="checkbox" name="enabled" value="1" checked={on} style="width:18px;height:18px" />
            <span>
              <strong>Quality check on</strong> for this item. When it's on, the kitchen sends each finished order to QC in the managers app, and a manager approves it before it's closed in Katana.
            </span>
          </label>
          <table>
            <thead>
              <tr>
                <th style="width:60px">Order</th>
                <th>Question</th>
                <th style="width:170px">Answer type</th>
                <th>Options (one per line, for "Pick from options")</th>
                <th style="width:80px">Required</th>
                <th style="width:70px">Remove</th>
              </tr>
            </thead>
            <tbody>
              {[...rows, ...Array.from({ length: blanks }, () => null)].map((q, i) => (
                <tr>
                  <td>
                    <input type="hidden" name={`qid_${i}`} value={q?.id ? String(q.id) : ''} />
                    <input type="number" name={`rank_${i}`} value={String(i + 1)} min="1" style="width:56px" aria-label="Order" />
                  </td>
                  <td>
                    <input name={`label_${i}`} value={q?.label ?? ''} maxlength={200} placeholder={q ? '' : 'New question'} style="width:100%" aria-label="Question" />
                  </td>
                  <td>
                    <select name={`type_${i}`} style="width:100%" aria-label="Answer type">
                      {Q_TYPES.map((t) => (
                        <option value={t.key} selected={(q?.type ?? 'yesno') === t.key}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <textarea name={`options_${i}`} maxlength={1000} style="min-height:34px;height:34px" aria-label="Options">
                      {q?.options ?? ''}
                    </textarea>
                  </td>
                  <td style="text-align:center">
                    <input type="checkbox" name={`req_${i}`} value="1" checked={q ? !!q.required : true} aria-label="Required" />
                  </td>
                  <td style="text-align:center">{q?.id ? <input type="checkbox" name={`del_${i}`} value="1" aria-label="Remove" /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <input type="hidden" name="n" value={String(rows.length + blanks)} />
          <p class="muted" style="margin:0;font-size:12.5px">
            Batch code, use-by date and quantity made are always asked, because they go to Katana when the check is approved. Save with empty rows to add more.
          </p>
          <div style="display:flex;gap:8px">
            <button class="btn" type="submit">
              Save
            </button>
            <a class="btn ghost" href={`/items/${props.itemId}#qc`}>
              Cancel
            </a>
          </div>
        </form>
      </section>
    );
  }
  const recent = (
    await props.db
      .prepare(
        `SELECT q.katana_mo_id, q.order_no, q.result, q.taste_rating, q.batch_code, q.checked_at, u.name AS checker FROM qc_checks q
         LEFT JOIN users u ON u.id = q.checked_by
         WHERE q.item_id = ? AND q.result != 'draft' ORDER BY q.checked_at DESC LIMIT 10`,
      )
      .bind(props.itemId)
      .all<{ katana_mo_id: number; order_no: string | null; result: string; taste_rating: number | null; batch_code: string | null; checked_at: string | null; checker: string | null }>()
      .catch(() => ({ results: [] as never[] }))
  ).results;
  return (
    <section class="card" style="margin-top:28px">
      {head}
      <div class="card-b">
        {!on ? (
          <p class="muted" style="margin:0">Off. Orders for this item are closed by the kitchen without a QC check. Press Edit to switch it on and set the questions.</p>
        ) : (
          <>
            <p class="muted" style="margin:0 0 8px">Each finished order goes to QC in the managers app. Questions asked, besides batch code, use-by and quantity made:</p>
            <ol style="margin:0;padding-left:20px">
              {qs.map((q) => (
                <li>
                  {q.label} <span class="muted">· {typeLabel(q.type)}{q.type === 'choice' && q.options ? ` (${q.options.split('\n').filter(Boolean).join(', ')})` : ''}{q.required ? '' : ' · optional'}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
      {recent.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Checked</th>
              <th>Order</th>
              <th>Batch</th>
              <th>Result</th>
              <th>By</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((r) => (
              <tr>
                <td>{r.checked_at ? fmtWhen(r.checked_at) : '—'}</td>
                <td>
                  <a href={`/manager/qc/${r.katana_mo_id}`}>{r.order_no ?? `MO ${r.katana_mo_id}`}</a>
                </td>
                <td>{r.batch_code ?? '—'}</td>
                <td>{r.result === 'approved' ? <span class="pill green">Approved</span> : <span class="pill red">Rejected</span>}</td>
                <td>{r.checker ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export const qcConfigRoutes = new Hono<AppEnv>();

/** withMsg, then jump to the Quality check card (the #qc must come after the query). */
const hashMsg = (path: string, msg: string, ok = true) => `${withMsg(path, msg, ok)}#qc`;

qcConfigRoutes.post('/item-qc/:id{[0-9]+}', async (c) => {
  const user = c.get('user')!;
  const db = c.env.DB;
  const itemId = Number(c.req.param('id'));
  const back = `/items/${itemId}`;
  if (!(await db.prepare('SELECT 1 FROM items WHERE id = ?').bind(itemId).first())) return c.notFound();
  const f = await c.req.parseBody();
  const enabled = f['enabled'] === '1' ? 1 : 0;
  const n = Math.min(100, Number(f['n']) || 0);
  const existing = new Map((await loadQuestions(db, itemId)).map((q) => [q.id, q]));
  const keep: { id: number; rank: number; label: string; type: QType; options: string | null; required: number }[] = [];
  const removed: number[] = [];
  for (let i = 0; i < n; i++) {
    const id = Number(f[`qid_${i}`]) || 0;
    const label = String(f[`label_${i}`] ?? '').trim().slice(0, 200);
    const type = String(f[`type_${i}`] ?? '') as QType;
    const options = String(f[`options_${i}`] ?? '').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 30).join('\n') || null;
    if (id && (f[`del_${i}`] === '1' || !label)) {
      if (existing.has(id)) removed.push(id);
      continue;
    }
    if (!label) continue;
    if (!Q_TYPES.some((t) => t.key === type)) return c.redirect(hashMsg(`${back}?edit=qc`, `Pick an answer type for "${label}".`, false));
    if (type === 'choice' && !options) return c.redirect(hashMsg(`${back}?edit=qc`, `Add the options for "${label}", one per line.`, false));
    keep.push({ id: existing.has(id) ? id : 0, rank: Number(f[`rank_${i}`]) || i + 1, label, type, options: type === 'choice' ? options : null, required: f[`req_${i}`] === '1' ? 1 : 0 });
  }
  if (enabled && !keep.length) return c.redirect(hashMsg(`${back}?edit=qc`, 'Add at least one question, or switch QC off.', false));
  keep.sort((a, b) => a.rank - b.rank);
  const stmts: D1PreparedStatement[] = [
    db.prepare("INSERT INTO item_qc (item_id, enabled, updated_by) VALUES (?, ?, ?) ON CONFLICT(item_id) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").bind(itemId, enabled, user.id),
    ...removed.map((id) => db.prepare('UPDATE item_qc_questions SET active = 0 WHERE id = ? AND item_id = ?').bind(id, itemId)),
    ...keep.map((q, i) =>
      q.id
        ? db.prepare('UPDATE item_qc_questions SET rank = ?, label = ?, type = ?, options = ?, required = ? WHERE id = ? AND item_id = ?').bind(i + 1, q.label, q.type, q.options, q.required, q.id, itemId)
        : db.prepare('INSERT INTO item_qc_questions (item_id, rank, label, type, options, required) VALUES (?, ?, ?, ?, ?, ?)').bind(itemId, i + 1, q.label, q.type, q.options, q.required),
    ),
  ];
  await db.batch(stmts);
  await audit(db, user.id, 'item_qc', itemId, 'update', { enabled: !!enabled, questions: keep.map((q) => ({ label: q.label, type: q.type, required: !!q.required })), removed });
  return c.redirect(hashMsg(back, enabled ? 'Quality check saved and on.' : 'Quality check saved (off).'));
});
