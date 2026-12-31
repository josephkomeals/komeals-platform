// Kitchen app: print labels for a make order (from Joseph's mockup: product, date/batch, kosher, case).
// Printing goes through the tablet's own print dialog, one label per page at the label's size, so any label
// printer with a driver (e.g. Zebra) works. Sizes and contents are first guesses, to confirm with Joseph.

import { Hono } from 'hono';
import type { AppEnv } from '../shared/types';
import { audit } from '../shared/auth';
import { katanaGet } from '../modules/production/katana';
import { todayBatchCode } from './batches';

// Only the date / batch sticker for now (12 Dec 2026). The others are kept for later.
export const ALL_LABELS = [
  { key: 'product', name: 'Product label', size: '7.5 × 3.5 in · name, ingredients, allergens', w: '7.5in', h: '3.5in' },
  { key: 'date', name: 'Date / batch sticker', size: 'Small roll · made date, use-by, batch', w: '2in', h: '1in' },
  { key: 'kosher', name: 'Kosher certification', size: 'Small roll · Pareve / Meaty', w: '2in', h: '1in' },
  { key: 'case', name: 'Case label', size: '4 × 6 in · for the outer box', w: '6in', h: '4in' },
] as const;
export const LABELS = ALL_LABELS.filter((l) => l.key === 'date');

type MO = { id: number; order_no: string; variant_id: number; planned_quantity: number | string };
type RecipeRow = { variant_id: number; planned_quantity_per_unit: number | string };

export const labelRoutes = new Hono<AppEnv>();

const ukDate = (d: Date) => d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: '2-digit', month: '2-digit', year: 'numeric' });

labelRoutes.get('/mo/:id{[0-9]+}/labels', async (c) => {
  const user = c.get('user')!;
  const key = c.env.KATANA_API_KEY;
  const id = c.req.param('id');
  if (!key) return c.text('This app can’t reach Katana yet.', 503);
  const counts = LABELS.map((l) => ({ ...l, n: Math.min(500, Math.max(0, Math.round(Number(c.req.query(`n_${l.key}`)) || 0))) })).filter((l) => l.n > 0);
  if (!counts.length) return c.text('No labels picked.', 400);

  const res = await fetch(`https://api.katanamrp.com/v1/manufacturing_orders/${id}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
  if (!res.ok) return c.text(`Couldn't read the order from Katana (${res.status}).`, 502);
  const mo = (await res.json()) as MO;
  const rows = (await katanaGet<RecipeRow>(key, `/manufacturing_order_recipe_rows?manufacturing_order_id=${id}&limit=250`)).data;
  const db = c.env.DB;
  const ids = [mo.variant_id, ...rows.map((r) => r.variant_id)];
  const items = new Map<number, { id: number; name: string; uom: string | null }>();
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    for (const r of (await db.prepare(`SELECT id, katana_variant_id, name, uom FROM items WHERE katana_variant_id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all<{ id: number; katana_variant_id: number; name: string; uom: string | null }>()).results)
      items.set(r.katana_variant_id, r);
  }
  const product = items.get(mo.variant_id);
  let allergens: string[] = [];
  let mayContain: string[] = [];
  let kosher: string | null = null;
  if (product) {
    try {
      const n = await db.prepare('SELECT allergens, may_contain FROM item_nutrition WHERE item_id = ?').bind(product.id).first<{ allergens: string | null; may_contain: string | null }>();
      allergens = (n?.allergens ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      mayContain = (n?.may_contain ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    } catch {
      /* no nutrition table */
    }
    kosher = (await db.prepare('SELECT kosher FROM item_production WHERE item_id = ?').bind(product.id).first<{ kosher: string | null }>())?.kosher ?? null;
  }
  // Ingredients in descending order of amount, as UK labelling asks.
  const ingredients = [...rows]
    .sort((a, b) => (Number(b.planned_quantity_per_unit) || 0) - (Number(a.planned_quantity_per_unit) || 0))
    .map((r) => items.get(r.variant_id)?.name ?? '')
    .filter(Boolean);
  const name = product?.name ?? `Katana item ${mo.variant_id}`;
  const made = ukDate(new Date());
  const by = user.name.trim().split(/\s+/)[0] || user.name; // first name of whoever prints, e.g. "Ali"
  const batch = (c.req.query('batch') ?? '').trim().slice(0, 40) || todayBatchCode();
  // Use-by: the date entered on the job screen, else today + the item's shelf life (Units section on the item page).
  let useBy = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('expiry') ?? '') ? ukDate(new Date(`${c.req.query('expiry')}T12:00:00Z`)) : '________';
  if (useBy.startsWith('_') && product) {
    try {
      const life = (await db.prepare('SELECT shelf_life_days FROM items WHERE id = ?').bind(product.id).first<{ shelf_life_days: number | null }>())?.shelf_life_days;
      if (life != null) useBy = ukDate(new Date(Date.now() + life * 86400000));
    } catch {
      /* update 0023 not applied */
    }
  }
  const kosherText = kosher === 'pareve' ? 'PAREVE' : kosher === 'meaty' ? 'MEATY' : 'KOSHER';

  await audit(db, user.id, 'katana_make_order', mo.id, 'print_labels', { order_no: mo.order_no, labels: Object.fromEntries(counts.map((l) => [l.key, l.n])) });

  const bold = new Set(allergens.map((a) => a.toLowerCase()));
  const label = (k: string) => {
    if (k === 'product')
      return `<div class="name">${esc(name)}</div>
<div class="ing"><b>Ingredients:</b> ${ingredients.map((i) => (bold.has(i.toLowerCase()) ? `<b>${esc(i)}</b>` : esc(i))).join(', ') || '—'}</div>
<div class="ing"><b>Allergens:</b> ${allergens.length ? allergens.map((a) => `<b>${esc(a)}</b>`).join(', ') : 'None of the 14 allergens'}${mayContain.length ? ` · May contain ${mayContain.map(esc).join(', ')}` : ''}</div>
<div class="foot"><span>${kosherText}</span><span>Made ${made}</span><span>Batch ${esc(mo.order_no)}</span><span>Keep refrigerated</span></div>`;
    if (k === 'date')
      return `<div class="s1">${esc(name)}</div><div class="s2">Made ${made}</div><div class="s2">Use by ${useBy}</div><div class="s1">Batch ${esc(batch)}</div><div class="s3">By ${esc(by)}</div>`;
    if (k === 'kosher') return `<div class="kos">${kosherText}</div><div class="s3">${esc(name)}</div>`;
    return `<div class="name" style="font-size:28pt">${esc(name)}</div><div class="big">Qty ________</div><div class="s2">Made ${made} · Batch ${esc(mo.order_no)}</div><div class="s2">KoMeals · ${kosherText}</div>`;
  };
  const pages = counts.flatMap((l) => Array.from({ length: l.n }, () => `<section class="lab ${l.key}">${label(l.key)}</section>`)).join('\n');
  const pageRules = counts.map((l) => `@page ${l.key}{size:${l.w} ${l.h};margin:0} .lab.${l.key}{page:${l.key};width:${l.w};height:calc(${l.h} - 0.02in)} @media print{.lab.${l.key}{width:100vw;height:calc(100vh - 1px)}}`).join('\n');
  return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Labels · ${esc(mo.order_no)}</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#000}
.lab{padding:0.12in;overflow:hidden;display:flex;flex-direction:column;gap:4pt}
.lab+.lab{break-before:page}
.name{font-size:18pt;font-weight:700;line-height:1.1}.ing{font-size:8.5pt;line-height:1.25}
.foot{margin-top:auto;display:flex;gap:10pt;font-size:9pt;font-weight:700;border-top:1px solid #000;padding-top:3pt}
.s1{font-size:9pt;font-weight:700;line-height:1.1}.s2{font-size:8pt}.s3{font-size:7pt}.big{font-size:22pt;font-weight:700}
.kos{font-size:20pt;font-weight:700;letter-spacing:.04em}
.date,.kosher{gap:1pt;padding:0.06in}
${pageRules}
@media screen{body{background:#ddd;padding:16px;display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}.lab{background:#fff;box-shadow:0 1px 4px #0003}.bar{width:100%;font:15px Inter,system-ui,sans-serif}}
@media print{.bar{display:none}}
</style></head><body>
<div class="bar">${counts.map((l) => `${l.n} × ${l.name}`).join(' · ')} — the print dialog opens by itself. <button onclick="print()">Print again</button></div>
${pages}
<script>addEventListener('load',()=>setTimeout(()=>print(),300))</script>
</body></html>`);
});

function esc(s: string) {
  return s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
}
