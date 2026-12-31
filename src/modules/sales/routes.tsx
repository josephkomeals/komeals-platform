// Sales module: Leo's monthly sales dashboard, rebuilt in the Command look.
// Views: Dashboard, Budgets & goals, Expenses. Budgets are locked once saved ("click Edit to unlock"), and every
// change goes to the audit log. Live figures come read-only from Xero (sales, expenses) and Katana (stock).

import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { audit, toB64 } from '../../shared/auth';
import { Shell } from '../../shared/layout';
import type { AppContext, AppEnv } from '../../shared/types';
import {
  BUDGET_FIELDS, GROUPS, GROUP_LABEL, canSeeSales, groupOf, loadBudgets, loadExpenses, loadSales, loadSettings, loadStock,
  monthLabel, range, saveSetting, shiftMonth, thisMonth, validMonth,
  type Budgets, type Group, type Live,
} from './data';
import { STOCK_GROUPS, STOCK_LABEL, clearCache, xeroAuthorizeUrl, xeroConfigured, xeroConnect, xeroConnection, xeroRedirect, type StockTotals } from './sources';

export const salesRoutes = new Hono<AppEnv>();

salesRoutes.use('*', async (c, next) => {
  if (!canSeeSales(c.get('user'))) return c.text('The sales dashboard is for admins and managers.', 403);
  await next();
});
const isAdmin = (c: AppContext) => c.get('user')!.role === 'admin';

// ---------- formatting ----------

const gbp = (n: number) => (n < 0 ? '−£' : '£') + Math.abs(Math.round(n)).toLocaleString('en-GB');
const num = (n: number) => Math.round(n).toLocaleString('en-GB');
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const money = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, ''));
  return isFinite(n) ? Math.round(n * 100) / 100 : 0;
};
const words = (v: unknown) => String(v ?? '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean).slice(0, 20);

type Tone = 'green' | 'orange' | 'red' | '';
/** Status against how far through the month we are. */
function paceTone(got: number, budget: number, pace: number): Tone {
  if (!budget) return '';
  const p = pct(got, budget);
  if (p >= 100 || p >= pace - 5) return 'green';
  return p >= pace - 20 ? 'orange' : 'red';
}

const css = `
.tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin-top:-6px}
.tabs a{padding:10px 14px;color:var(--muted);text-decoration:none;font-weight:500;border-bottom:2px solid transparent;margin-bottom:-1px}
.tabs a:hover{color:var(--ink)}.tabs a.on{color:var(--blue-dark);border-bottom-color:var(--blue)}
.head{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap}.head .grow{flex:1}
.mpick{display:flex;align-items:center;gap:6px}.mpick select{min-width:150px}
.status{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 16px;border-radius:12px;background:#fff;border:1px solid var(--line)}
.status.green{border-color:#bfe3cd}.status.orange{border-color:#f1d29b}.status.red{border-color:#f3c0bb}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.kpi{padding:14px 16px}.kpi .k{font-size:13px;color:var(--muted)}.kpi .v{font-size:24px;font-weight:600;margin-top:4px;font-variant-numeric:tabular-nums}.kpi .s{font-size:12px;color:var(--muted);margin-top:2px}
.bar{position:relative;height:10px;border-radius:5px;background:#e9ecf2;overflow:visible}
.bar>i{display:block;height:100%;border-radius:5px;background:var(--blue)}
.bar>i.green{background:#2e9e64}.bar>i.orange{background:#e08a00}.bar>i.red{background:#d43c30}.bar>i.grey{background:#8a92a3}.bar>i.ink{background:#3d4556}
.bar.big{height:18px;border-radius:9px}.bar.big>i{border-radius:9px}
.bar>b{position:absolute;top:-4px;bottom:-4px;width:2px;background:var(--ink);border-radius:1px}
.legend{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:6px;gap:8px;flex-wrap:wrap}
.grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px;align-items:start}
.cust{padding:16px 18px;display:flex;flex-direction:column;gap:10px}
.cust .n{font-size:24px;font-weight:600;font-variant-numeric:tabular-nums}
.line{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap}
.split{display:flex;height:12px;border-radius:6px;overflow:hidden;background:#e9ecf2}.split>i{height:100%}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
tr.total td{font-weight:600;border-top:1px solid var(--ink)}
.note{font-size:12px;color:var(--muted)}
.warn{padding:12px 16px;border-radius:10px;background:var(--orange-soft);color:var(--orange)}
.goal{padding:16px 18px;display:flex;gap:14px;align-items:center;flex-wrap:wrap;border-left:4px solid var(--blue)}
.form{display:grid;grid-template-columns:1fr 160px;gap:10px 14px;align-items:center}
.form label{flex-direction:row;color:var(--ink);font-size:14px}
.form input{text-align:right;font-variant-numeric:tabular-nums}
.locked{display:inline-flex;align-items:center;gap:6px}
textarea{border:1px solid var(--field);border-radius:6px;padding:8px 12px;font:inherit;min-height:90px;width:100%}
`;

// ---------- page frame ----------

type View = 'dash' | 'budgets' | 'expenses';
const VIEWS: [View, string, string][] = [
  ['dash', 'Dashboard', '/sales'],
  ['budgets', 'Budgets & goals', '/sales/budgets'],
  ['expenses', 'Expenses', '/sales/expenses'],
];

function Page(props: { c: AppContext; view: View; month: string; children: Child }) {
  const { c, view, month } = props;
  const base = VIEWS.find((v) => v[0] === view)![2];
  const months = Array.from({ length: 16 }, (_, i) => shiftMonth(thisMonth(), i - 12));
  if (!months.includes(month)) months.unshift(month);
  const flash = c.req.query('msg');
  return (
    <Shell title="Sales" path={base} user={c.get('user')!} env={c.env.APP_ENV} nav={c.get('nav')}>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <div class="head">
        <div>
          <h1>Sales · {monthLabel(month)}</h1>
          <p class="sub">Monthly budgets against sales invoiced in Xero, with expenses and Katana stock.</p>
        </div>
        <div class="grow" />
        <form class="mpick" method="get" action={base}>
          <a class="btn ghost small" href={`${base}?m=${shiftMonth(month, -1)}`} aria-label="Previous month">‹</a>
          <select name="m" aria-label="Month" onchange="this.form.submit()">
            {months.map((m) => (
              <option value={m} selected={m === month}>{monthLabel(m)}</option>
            ))}
          </select>
          <a class="btn ghost small" href={`${base}?m=${shiftMonth(month, 1)}`} aria-label="Next month">›</a>
          <noscript><button class="btn ghost small" type="submit">Go</button></noscript>
        </form>
        <form method="post" action={`/sales/refresh?m=${month}&back=${view}`}>
          <button class="btn ghost small" type="submit" title="Read Xero and Katana again">Refresh figures</button>
        </form>
      </div>
      <nav class="tabs" aria-label="Sales views">
        {VIEWS.map(([v, label, href]) => (
          <a class={v === view ? 'on' : ''} href={`${href}?m=${month}`} aria-current={v === view ? 'page' : undefined}>{label}</a>
        ))}
      </nav>
      {flash && <div class={`msg${c.req.query('ok') ? ' ok' : ''}`} role="status">{flash}</div>}
      {props.children}
    </Shell>
  );
}

/** Explains why a live figure is missing, with the next step. */
function Missing(props: { live: Live<unknown>; source: 'Xero' | 'Katana'; admin: boolean }) {
  const l = props.live;
  if (l.ok) return l.stale ? <div class="note">Showing figures from {when(l.fetchedAt)}: {props.source} didn't answer just now ({l.stale}).</div> : null;
  if (l.why === 'future') return <div class="note">This month hasn't started yet.</div>;
  if (l.why === 'not_connected')
    return (
      <div class="warn">
        Xero isn't connected yet. {props.admin ? <a href="/sales/xero">Connect Xero</a> : 'Ask an admin to connect it.'}
      </div>
    );
  if (l.why === 'not_set_up')
    return (
      <div class="warn">
        {props.source === 'Xero' ? 'Xero access hasn’t been set up for this app yet.' : 'The Katana API key hasn’t been added to this app yet.'}{' '}
        {props.admin && props.source === 'Xero' && <a href="/sales/xero">How to set it up</a>}
      </div>
    );
  return <div class="warn">{props.source} couldn't be read: {l.message}</div>;
}

const Bar = (p: { value: number; tone?: string; big?: boolean; pace?: number; label: string }) => (
  <div class={`bar${p.big ? ' big' : ''}`} role="img" aria-label={p.label}>
    <i class={p.tone || ''} style={`width:${Math.max(0, Math.min(100, p.value))}%`} />
    {p.pace !== undefined && p.pace > 0 && p.pace < 100 && <b style={`left:${p.pace}%`} title={`Where you'd be on an even pace: ${p.pace}%`} />}
  </div>
);

const TONE_WORD: Record<Exclude<Tone, ''>, string> = { green: 'On pace', orange: 'Behind pace', red: 'Well behind' };

// ---------- dashboard ----------

salesRoutes.get('/', async (c) => {
  const month = validMonth(c.req.query('m'));
  const settings = await loadSettings(c.env.DB);
  const [b, sales, exp, stock] = await Promise.all([loadBudgets(c.env.DB, month), loadSales(c, month, settings), loadExpenses(c, month, settings), loadStock(c, month)]);
  const r = range(month);
  const admin = isAdmin(c);
  const budget = b ? b.menorah + b.hkms + b.rest : 0;
  const reached = sales.ok ? sales.data.total : 0;
  const tone = sales.ok ? paceTone(reached, budget, r.pace) : '';
  const expTotal = exp.ok ? exp.data.totals.total : 0;
  const daysLeft = r.last - r.endDay;
  const leftText = daysLeft === 0 ? 'last day of the month' : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`;

  let statusText = '';
  if (!b) statusText = 'No budget set for this month yet.';
  else if (!sales.ok) statusText = 'Sales figures aren’t available yet.';
  else if (pct(reached, budget) >= 100) statusText = `Budget reached: ${gbp(reached)} invoiced against ${gbp(budget)}.`;
  else
    statusText = `${pct(reached, budget)}% of the budget invoiced${r.isCurrent ? ` with ${r.pace}% of the month gone, ${leftText}` : ''}. ${gbp(Math.max(0, budget - reached))} to go.`;

  const cust: [keyof Budgets & ('menorah' | 'hkms' | 'rest'), string][] = [['menorah', 'Menorah'], ['hkms', 'HKMS'], ['rest', 'Everyone else']];

  return c.html(
    <Page c={c} view="dash" month={month}>
      <div class={`status ${tone}`}>
        {tone ? <span class={`pill ${tone}`}>{TONE_WORD[tone]}</span> : <span class="pill">No status</span>}
        <span style="flex:1 1 320px">{statusText}</span>
        {!b && admin && <a class="btn small" href={`/sales/budgets?m=${month}&edit=1`}>Set budgets</a>}
      </div>
      <Missing live={sales} source="Xero" admin={admin} />

      <section class="card card-b" aria-labelledby="total-h">
        <div class="line" style="margin-bottom:10px">
          <h2 id="total-h">Total monthly budget</h2>
          <span class="muted">{r.isCurrent ? daysLeft === 0 ? 'Last day of the month' : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left in the month` : r.isFuture ? 'Not started' : 'Full month'}</span>
        </div>
        <Bar big value={pct(reached, budget)} tone={tone || 'grey'} pace={r.isCurrent ? r.pace : undefined} label={`${pct(reached, budget)}% of the monthly budget reached`} />
        <div class="legend">
          <span>{budget ? `${pct(reached, budget)}% reached` : 'No budget set'}</span>
          {r.isCurrent && <span>Black line: even pace ({r.pace}%)</span>}
        </div>
      </section>

      <div class="kpis">
        <div class="card kpi"><div class="k">Budget</div><div class="v">{budget ? gbp(budget) : 'Not set'}</div><div class="s">Sales, £ excl. VAT</div></div>
        <div class="card kpi"><div class="k">Invoiced</div><div class="v" style="color:var(--green)">{sales.ok ? gbp(reached) : '—'}</div><div class="s">{sales.ok ? `${sales.data.count} invoices in Xero` : 'From Xero'}</div></div>
        <div class="card kpi"><div class="k">To go</div><div class="v">{budget && sales.ok ? gbp(Math.max(0, budget - reached)) : '—'}</div><div class="s">{b?.stretch ? `Stretch target ${gbp(b.stretch)}` : ' '}</div></div>
        <div class="card kpi"><div class="k">Left over</div><div class="v" style={sales.ok && exp.ok && reached - expTotal < 0 ? 'color:var(--red)' : ''}>{sales.ok && exp.ok ? gbp(reached - expTotal) : '—'}</div><div class="s">{sales.ok && exp.ok && reached > 0 ? `${pct(reached - expTotal, reached)}% of sales after expenses` : 'Sales minus expenses'}</div></div>
      </div>

      <section aria-labelledby="cust-h" style="display:flex;flex-direction:column;gap:10px">
        <div class="line"><h2 id="cust-h">Budgets by customer</h2>{admin && <a href={`/sales/budgets?m=${month}`}>Budgets &amp; goals</a>}</div>
        <div class="grid3">
          {cust.map(([k, label]) => {
            const bud = b?.[k] ?? 0;
            const got = sales.ok ? sales.data[k] : 0;
            const t = sales.ok ? paceTone(got, bud, r.pace) : '';
            return (
              <div class="card cust">
                <div class="line"><strong style="font-size:15px">{label}</strong>{t && <span class={`pill ${t}`}>{pct(got, bud) >= 100 ? 'Reached' : TONE_WORD[t]}</span>}</div>
                <div class="line"><span class="n">{sales.ok ? gbp(got) : '—'}</span><span class="muted">{bud ? `of ${gbp(bud)}` : 'no budget set'}</span></div>
                <Bar value={pct(got, bud)} tone={t || 'grey'} pace={r.isCurrent && bud ? r.pace : undefined} label={`${label}: ${pct(got, bud)}% of budget`} />
                <div class="line note"><span>{bud ? `${pct(got, bud)}% reached` : ''}</span><span>{bud && sales.ok ? `${gbp(Math.max(0, bud - got))} to go` : ''}</span></div>
              </div>
            );
          })}
        </div>
      </section>

      <section class="card" aria-labelledby="pnl-h">
        <div class="card-h"><h2 id="pnl-h">Sales − expenses</h2><span class="grow" style="flex:1" /><a href={`/sales/expenses?m=${month}`}>Breakdown</a></div>
        <div class="card-b" style="display:flex;flex-direction:column;gap:12px">
          <Missing live={exp} source="Xero" admin={admin} />
          {exp.ok && (
            <>
              <div class="split" role="img" aria-label="Expenses by group">
                {GROUPS.map((g) => <i style={`width:${pct(exp.data.totals[g], expTotal)}%;background:${GROUP_COLOUR[g]}`} />)}
              </div>
              <div class="legend">
                {GROUPS.map((g) => (
                  <span><span style={`display:inline-block;width:9px;height:9px;border-radius:2px;background:${GROUP_COLOUR[g]};margin-right:5px`} />{GROUP_LABEL[g]} {gbp(exp.data.totals[g])} ({pct(exp.data.totals[g], expTotal)}%)</span>
                ))}
              </div>
              <div class="note">Expenses {r.start} to {r.end} from Xero's Profit and Loss, read {when(exp.fetchedAt)}.</div>
            </>
          )}
        </div>
      </section>

      <section aria-labelledby="stock-h" style="display:flex;flex-direction:column;gap:10px">
        <div class="line"><h2 id="stock-h">Stock</h2><span class="muted">Units and value by product group, from Katana</span></div>
        <Missing live={stock} source="Katana" admin={admin} />
        <div class="grid2">
          <StockTable title="Stock on hand today" valueLabel="Value" data={stock.ok ? stock.data.onHand : null} />
          <StockTable title="Built this month" valueLabel="Cost value" data={stock.ok ? stock.data.built : null} />
        </div>
        {stock.ok && <div class="note">Built = {stock.data.moCount} make orders finished this month, valued at cost. Read {when(stock.fetchedAt)}. Groups follow Katana categories: School Meals → Menorah, Soup → Soups, Main/Plated → Main meals, the rest → Extras.</div>}
      </section>

      <section class="card goal" aria-labelledby="goal-h">
        <div style="flex:1 1 400px">
          <div class="note" id="goal-h">This month's goal</div>
          <div style="font-size:16px;margin-top:4px">{b?.goal_text ? <>{b.goal_text}{b.set_by && <span class="muted"> · {b.set_by}</span>}</> : 'No goal set for this month yet.'}</div>
        </div>
        {admin && <a class="btn ghost" href={`/sales/budgets?m=${month}`}>Budgets &amp; goals</a>}
      </section>

      {sales.ok && <div class="note">Sales = {sales.data.count} invoices issued {r.start} to {r.end} (approved or paid, not drafts), net of VAT, read from Xero {when(sales.fetchedAt)}.</div>}
    </Page>,
  );
});

const GROUP_COLOUR: Record<Group, string> = { labour: '#3d4556', overheads: '#8a92a3', cogs: '#e08a00', other: '#c4cad6' };

function StockTable(props: { title: string; valueLabel: string; data: StockTotals | null }) {
  const d = props.data;
  const sum = (k: 'units' | 'value') => (d ? STOCK_GROUPS.reduce((a, g) => a + d[g][k], 0) : 0);
  return (
    <div class="card">
      <div class="card-h"><h2>{props.title}</h2></div>
      <table>
        <thead><tr><th>Group</th><th class="num">Units</th><th class="num">{props.valueLabel}</th></tr></thead>
        <tbody>
          {STOCK_GROUPS.map((g) => (
            <tr><td>{STOCK_LABEL[g]}</td><td class="num">{d ? num(d[g].units) : '—'}</td><td class="num">{d ? gbp(d[g].value) : '—'}</td></tr>
          ))}
          <tr class="total"><td>Total</td><td class="num">{d ? num(sum('units')) : '—'}</td><td class="num">{d ? gbp(sum('value')) : '—'}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

// ---------- budgets & goals ----------

salesRoutes.get('/budgets', async (c) => {
  const month = validMonth(c.req.query('m'));
  const [b, settings] = await Promise.all([loadBudgets(c.env.DB, month), loadSettings(c.env.DB)]);
  const admin = isAdmin(c);
  const editing = admin && (c.req.query('edit') === '1' || !b);
  const v = (k: (typeof BUDGET_FIELDS)[number]) => (b?.[k] ? String(Math.round(b[k])) : '');
  const salesTotal = b ? b.menorah + b.hkms + b.rest : 0;
  const expTotal = b ? b.labour + b.overheads + b.cogs + b.other : 0;

  const Field = (p: { k: (typeof BUDGET_FIELDS)[number]; label: string }) => (
    <>
      <label for={`f-${p.k}`}>{p.label}</label>
      {editing ? <input id={`f-${p.k}`} name={p.k} inputmode="decimal" placeholder="0" value={v(p.k)} /> : <span class="num" style="text-align:right">{b?.[p.k] ? gbp(b[p.k]) : '—'}</span>}
    </>
  );

  const body = (
    <>
      <div class="line">
        {b ? (
          <span class="muted locked">
            {editing ? 'Editing. Save to lock again.' : <>🔒 Locked. {admin ? 'Click Edit to unlock.' : 'Only admins can change budgets.'}</>}
            {b.updated_at && <> Last saved {when(b.updated_at)}{b.updated_by_name ? ` by ${b.updated_by_name}` : ''}.</>}
          </span>
        ) : (
          <span class="muted">{admin ? 'No budgets for this month yet. Fill them in and save.' : 'No budgets set for this month yet.'}</span>
        )}
        {admin && b && !editing && <a class="btn" href={`/sales/budgets?m=${month}&edit=1`}>Edit</a>}
      </div>
      <div class="grid2">
        <div style="display:flex;flex-direction:column;gap:12px">
          <section class="card">
            <div class="card-h"><h2>Sales budgets</h2><span class="muted" style="margin-left:auto">£ excl. VAT</span></div>
            <div class="card-b form">
              <Field k="menorah" label="Menorah" />
              <Field k="hkms" label="HKMS" />
              <Field k="rest" label="Everyone else" />
              {!editing && <><strong>Total sales budget</strong><strong style="text-align:right">{gbp(salesTotal)}</strong></>}
            </div>
          </section>
          <section class="card">
            <div class="card-h"><h2>Expense budgets</h2><span class="muted" style="margin-left:auto">Ceiling for the month, £</span></div>
            <div class="card-b form">
              <Field k="labour" label="Labour" />
              <Field k="overheads" label="Overheads" />
              <Field k="cogs" label="COGS" />
              <Field k="other" label="Other expenses" />
              {!editing && (
                <>
                  <strong>Total expense budget</strong><strong style="text-align:right">{gbp(expTotal)}</strong>
                  <span class="muted">Target left over</span><strong style="text-align:right;color:var(--green)">{gbp(salesTotal - expTotal)}{salesTotal ? ` · ${pct(salesTotal - expTotal, salesTotal)}%` : ''}</strong>
                </>
              )}
            </div>
          </section>
        </div>
        <div style="display:flex;flex-direction:column;gap:12px">
          <section class="card">
            <div class="card-h"><h2>Goal for the month</h2></div>
            <div class="card-b" style="display:flex;flex-direction:column;gap:12px">
              {editing ? (
                <>
                  <label>What is the goal?<textarea name="goal_text" maxlength={600} placeholder="e.g. Hit the total budget and grow Menorah without a second bake day.">{b?.goal_text ?? ''}</textarea></label>
                  <div class="row">
                    <label>Stretch target (optional, £)<input name="stretch" inputmode="decimal" value={v('stretch')} /></label>
                    <label>Set by<input name="set_by" maxlength={60} value={b?.set_by ?? c.get('user')!.name} /></label>
                  </div>
                </>
              ) : (
                <>
                  <div style="font-size:15px">{b?.goal_text || <span class="muted">No goal set.</span>}</div>
                  <div class="muted">{b?.stretch ? `Stretch target ${gbp(b.stretch)}` : ''}{b?.set_by ? ` · Set by ${b.set_by}` : ''}</div>
                </>
              )}
            </div>
          </section>
          <section class="card">
            <div class="card-h"><h2>Which Xero customers count where</h2></div>
            <div class="card-b" style="display:flex;flex-direction:column;gap:12px">
              <div class="note">Invoices whose customer name contains any of these words count under that budget. Everything else counts as Everyone else. This applies to every month.</div>
              {editing ? (
                <>
                  <label>Menorah<input name="menorah_words" value={settings.menorahWords.join(', ')} /></label>
                  <label>HKMS<input name="hkms_words" value={settings.hkmsWords.join(', ')} /></label>
                </>
              ) : (
                <>
                  <div><strong>Menorah:</strong> <span class="muted">{settings.menorahWords.join(', ')}</span></div>
                  <div><strong>HKMS:</strong> <span class="muted">{settings.hkmsWords.join(', ')}</span></div>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
      {editing && (
        <div class="row" style="justify-content:flex-end">
          <a class="btn ghost" href={`/sales/budgets?m=${month}`}>Cancel</a>
          <button class="btn" type="submit">Save and lock</button>
        </div>
      )}
    </>
  );

  return c.html(
    <Page c={c} view="budgets" month={month}>
      {editing ? <form method="post" action={`/sales/budgets?m=${month}`} style="display:flex;flex-direction:column;gap:16px">{body}</form> : body}
    </Page>,
  );
});

salesRoutes.post('/budgets', async (c) => {
  if (!isAdmin(c)) return c.text('Only admins can change budgets.', 403);
  const month = validMonth(c.req.query('m'));
  const f = await c.req.parseBody();
  const before = await loadBudgets(c.env.DB, month);
  const vals = Object.fromEntries(BUDGET_FIELDS.map((k) => [k, money(f[k])])) as Record<(typeof BUDGET_FIELDS)[number], number>;
  const goal = String(f.goal_text ?? '').trim().slice(0, 600) || null;
  const setBy = String(f.set_by ?? '').trim().slice(0, 60) || null;
  const uid = c.get('user')!.id;
  await c.env.DB.prepare(
    `INSERT INTO sales_budgets (month, menorah, hkms, rest, labour, overheads, cogs, other, stretch, goal_text, set_by, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(month) DO UPDATE SET menorah = excluded.menorah, hkms = excluded.hkms, rest = excluded.rest, labour = excluded.labour,
       overheads = excluded.overheads, cogs = excluded.cogs, other = excluded.other, stretch = excluded.stretch, goal_text = excluded.goal_text,
       set_by = excluded.set_by, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  )
    .bind(month, vals.menorah, vals.hkms, vals.rest, vals.labour, vals.overheads, vals.cogs, vals.other, vals.stretch, goal, setBy, uid)
    .run();
  // Audit only what changed.
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of BUDGET_FIELDS) if ((before?.[k] ?? 0) !== vals[k]) changes[k] = { from: before?.[k] ?? null, to: vals[k] };
  if ((before?.goal_text ?? null) !== goal) changes.goal_text = { from: before?.goal_text ?? null, to: goal };
  if ((before?.set_by ?? null) !== setBy) changes.set_by = { from: before?.set_by ?? null, to: setBy };
  if (Object.keys(changes).length) await audit(c.env.DB, uid, 'sales_budget', month, before ? 'update' : 'create', changes);

  const settings = await loadSettings(c.env.DB);
  const mw = words(f.menorah_words);
  const hw = words(f.hkms_words);
  if (mw.length && hw.length && (mw.join() !== settings.menorahWords.join() || hw.join() !== settings.hkmsWords.join())) {
    await saveSetting(c.env.DB, 'customer_words', { menorah: mw, hkms: hw }, uid);
    await audit(c.env.DB, uid, 'sales_setting', 'customer_words', 'update', { from: { menorah: settings.menorahWords, hkms: settings.hkmsWords }, to: { menorah: mw, hkms: hw } });
  }
  return c.redirect(`/sales/budgets?m=${month}&ok=1&msg=${encodeURIComponent('Saved and locked.')}`);
});

// ---------- expenses ----------

salesRoutes.get('/expenses', async (c) => {
  const month = validMonth(c.req.query('m'));
  const settings = await loadSettings(c.env.DB);
  const [b, sales, exp] = await Promise.all([loadBudgets(c.env.DB, month), loadSales(c, month, settings), loadExpenses(c, month, settings)]);
  const admin = isAdmin(c);
  const editMap = admin && c.req.query('edit') === 'map' && exp.ok;
  const t = exp.ok ? exp.data.totals : null;
  const s = sales.ok ? sales.data.total : 0;
  const eb = b ? b.labour + b.overheads + b.cogs + b.other : 0;

  return c.html(
    <Page c={c} view="expenses" month={month}>
      <Missing live={exp} source="Xero" admin={admin} />
      <div class="kpis">
        {GROUPS.map((g) => {
          const bud = b?.[g] ?? 0;
          const got = t ? t[g] : 0;
          const over = bud > 0 && got > bud;
          return (
            <div class="card kpi">
              <div class="line"><span class="k">{GROUP_LABEL[g]}</span>{over && <span class="pill red">Over budget</span>}</div>
              <div class="v">{t ? gbp(got) : '—'}</div>
              <div class="s">{bud ? `${pct(got, bud)}% of ${gbp(bud)} budget` : 'No budget set'}{s ? ` · ${pct(got, s)}% of sales` : ''}</div>
              <div style="margin-top:8px"><Bar value={bud ? pct(got, bud) : 0} tone={over ? 'red' : pct(got, bud) > 90 ? 'orange' : 'green'} label={`${GROUP_LABEL[g]}: ${pct(got, bud)}% of budget`} /></div>
            </div>
          );
        })}
      </div>
      <div class="grid2">
        <section class="card">
          <div class="card-h"><h2>Month so far</h2><span class="muted" style="margin-left:auto">{exp.ok ? `Xero, read ${when(exp.fetchedAt)}` : 'From Xero'}</span></div>
          <table>
            <tbody>
              <tr><td>Sales invoiced</td><td class="num" style="color:var(--green);font-weight:600">{sales.ok ? gbp(s) : '—'}</td></tr>
              {GROUPS.map((g) => <tr><td>{GROUP_LABEL[g]}</td><td class="num">{t ? gbp(-t[g]) : '—'}</td></tr>)}
              <tr class="total"><td>Left over</td><td class="num">{t && sales.ok ? `${gbp(s - t.total)}${s ? ` · ${pct(s - t.total, s)}%` : ''}` : '—'}</td></tr>
              {eb > 0 && <tr><td class="muted">Expense budget for the month</td><td class="num muted">{gbp(eb)}{t ? ` · ${pct(t.total, eb)}% used` : ''}</td></tr>}
            </tbody>
          </table>
        </section>
        <section class="card">
          <div class="card-h">
            <h2>Xero account mapping</h2>
            <span style="flex:1" />
            {admin && exp.ok && !editMap && <a class="btn ghost small" href={`/sales/expenses?m=${month}&edit=map`}>Edit</a>}
          </div>
          <div class="card-b" style="display:flex;flex-direction:column;gap:10px">
            <div class="note">Every Xero account with spending this month, and the group it counts under. Accounts nobody has mapped get a best guess.</div>
            {!exp.ok ? (
              <span class="muted">Nothing loaded yet.</span>
            ) : editMap ? (
              <form method="post" action={`/sales/mapping?m=${month}`} style="display:flex;flex-direction:column;gap:8px">
                {exp.data.accounts.map((a, i) => (
                  <div class="line">
                    <label for={`map-${i}`} style="flex-direction:row;color:var(--ink)">{a.name} <span class="note">{gbp(a.amount)}</span></label>
                    <input type="hidden" name={`name_${i}`} value={a.name} />
                    <select id={`map-${i}`} name={`group_${i}`}>
                      {GROUPS.map((g) => <option value={g} selected={groupOf(a, settings) === g}>{GROUP_LABEL[g]}</option>)}
                    </select>
                  </div>
                ))}
                <div class="row" style="justify-content:flex-end">
                  <a class="btn ghost" href={`/sales/expenses?m=${month}`}>Cancel</a>
                  <button class="btn" type="submit">Save mapping</button>
                </div>
              </form>
            ) : (
              GROUPS.map((g) => {
                const list = exp.data.accounts.filter((a) => groupOf(a, settings) === g);
                return <div><strong>{GROUP_LABEL[g]}</strong> <span class="muted">{list.length ? list.map((a) => a.name).join(', ') : 'nothing this month'}</span></div>;
              })
            )}
          </div>
        </section>
      </div>
    </Page>,
  );
});

salesRoutes.post('/mapping', async (c) => {
  if (!isAdmin(c)) return c.text('Only admins can change the mapping.', 403);
  const month = validMonth(c.req.query('m'));
  const f = await c.req.parseBody();
  const settings = await loadSettings(c.env.DB);
  const map = { ...settings.accountMap };
  const changed: Record<string, { from: string | null; to: string }> = {};
  for (let i = 0; i < 300 && f[`name_${i}`] !== undefined; i++) {
    const name = String(f[`name_${i}`]).slice(0, 150);
    const g = String(f[`group_${i}`]) as Group;
    if (!GROUPS.includes(g)) continue;
    if (map[name] !== g) changed[name] = { from: map[name] ?? null, to: g };
    map[name] = g;
  }
  if (Object.keys(changed).length) {
    await saveSetting(c.env.DB, 'account_map', map, c.get('user')!.id);
    await audit(c.env.DB, c.get('user')!.id, 'sales_setting', 'account_map', 'update', changed);
  }
  return c.redirect(`/sales/expenses?m=${month}&ok=1&msg=${encodeURIComponent('Mapping saved.')}`);
});

salesRoutes.post('/refresh', async (c) => {
  const month = validMonth(c.req.query('m'));
  await clearCache(c.env.DB, month);
  const back = VIEWS.find((v) => v[0] === c.req.query('back'))?.[2] ?? '/sales';
  return c.redirect(`${back}?m=${month}`);
});

// ---------- Xero connection (admins) ----------

const STATE_COOKIE = 'km_xero_state';

salesRoutes.get('/xero', async (c) => {
  const conn = await xeroConnection(c.env.DB);
  const admin = isAdmin(c);
  return c.html(
    <Shell title="Connect Xero" path="/sales" user={c.get('user')!} env={c.env.APP_ENV} nav={c.get('nav')}>
      <div>
        <h1>Xero connection</h1>
        <p class="sub">The sales dashboard reads invoices and the Profit and Loss from Xero. It never changes anything in Xero.</p>
      </div>
      {c.req.query('msg') && <div class={`msg${c.req.query('ok') ? ' ok' : ''}`} role="status">{c.req.query('msg')}</div>}
      <section class="card card-b" style="display:flex;flex-direction:column;gap:12px;max-width:720px">
        {conn ? (
          <>
            <div><span class="pill green">Connected</span> to <strong>{conn.tenant_name ?? 'your Xero organisation'}</strong> since {when(conn.connected_at)}.</div>
            {admin && (
              <form method="post" action="/sales/xero/disconnect">
                <button class="btn ghost" type="submit">Disconnect</button>
              </form>
            )}
          </>
        ) : !xeroConfigured(c) ? (
          <>
            <div><span class="pill orange">Not set up</span></div>
            <p style="margin:0">This needs a one-off Xero app, about five minutes, done by an admin:</p>
            <ol style="margin:0;padding-left:20px;line-height:1.7">
              <li>Go to <a href="https://developer.xero.com/app/manage" rel="noreferrer">developer.xero.com → My Apps</a> and click <strong>New app</strong>. Choose <strong>Web app</strong>.</li>
              <li>Name it "KoMeals Platform". Company URL: this site's address.</li>
              <li>Redirect URI: <code>{xeroRedirect(c)}</code></li>
              <li>Copy the <strong>Client ID</strong>, then generate a <strong>Client secret</strong>.</li>
              <li>In Cloudflare, open this Worker → Settings → Variables and Secrets, and add two secrets: <code>XERO_CLIENT_ID</code> and <code>XERO_CLIENT_SECRET</code>.</li>
              <li>Come back here and click Connect Xero.</li>
            </ol>
          </>
        ) : admin ? (
          <>
            <div><span class="pill orange">Not connected</span></div>
            <p style="margin:0">You'll sign in to Xero and pick the KoMeals organisation. The app asks only to read invoices and the Profit and Loss.</p>
            <div><a class="btn" href="/sales/xero/connect">Connect Xero</a></div>
          </>
        ) : (
          <div><span class="pill orange">Not connected</span> Ask an admin to connect Xero.</div>
        )}
      </section>
      <div><a href="/sales">Back to the sales dashboard</a></div>
    </Shell>,
  );
});

salesRoutes.get('/xero/connect', async (c) => {
  if (!isAdmin(c)) return c.text('Only admins can connect Xero.', 403);
  if (!xeroConfigured(c)) return c.redirect('/sales/xero');
  const state = toB64(crypto.getRandomValues(new Uint8Array(24))).replace(/[^a-z0-9]/gi, '');
  setCookie(c, STATE_COOKIE, state, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Lax', path: '/sales/xero', maxAge: 600 });
  return c.redirect(xeroAuthorizeUrl(c, state));
});

salesRoutes.get('/xero/callback', async (c) => {
  if (!isAdmin(c)) return c.text('Only admins can connect Xero.', 403);
  const expected = getCookie(c, STATE_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: '/sales/xero' });
  const code = c.req.query('code');
  const fail = (m: string) => c.redirect(`/sales/xero?msg=${encodeURIComponent(m)}`);
  if (c.req.query('error')) return fail('Xero sign-in was cancelled.');
  if (!code || !expected || c.req.query('state') !== expected) return fail('That sign-in link had expired. Try again.');
  try {
    const name = await xeroConnect(c, code, c.get('user')!.id);
    await audit(c.env.DB, c.get('user')!.id, 'xero_connection', 1, 'connect', { organisation: name });
    return c.redirect(`/sales/xero?ok=1&msg=${encodeURIComponent(`Connected to ${name}.`)}`);
  } catch (e) {
    return fail(`Couldn't connect: ${e instanceof Error ? e.message : String(e)}`);
  }
});

salesRoutes.post('/xero/disconnect', async (c) => {
  if (!isAdmin(c)) return c.text('Only admins can disconnect Xero.', 403);
  const conn = await xeroConnection(c.env.DB);
  if (conn) {
    // Best effort: tell Xero to forget the token too.
    const s = c.env as unknown as { XERO_CLIENT_ID?: string; XERO_CLIENT_SECRET?: string };
    if (s.XERO_CLIENT_ID && s.XERO_CLIENT_SECRET)
      await fetch('https://identity.xero.com/connect/revocation', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + btoa(`${s.XERO_CLIENT_ID}:${s.XERO_CLIENT_SECRET}`), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: conn.refresh_token }),
      }).catch(() => undefined);
    await c.env.DB.prepare('DELETE FROM xero_connection WHERE id = 1').run();
    await c.env.DB.prepare("DELETE FROM sales_cache WHERE key LIKE 'xero_%'").run();
    await audit(c.env.DB, c.get('user')!.id, 'xero_connection', 1, 'disconnect', { organisation: conn.tenant_name });
  }
  return c.redirect(`/sales/xero?ok=1&msg=${encodeURIComponent('Disconnected from Xero.')}`);
});

// ---------- Home page card ----------

/** Small sales summary for the Home page. Uses the same cached figures as the dashboard. */
export async function SalesHomeCard(props: { c: AppContext }) {
  const c = props.c;
  if (!canSeeSales(c.get('user'))) return null;
  const month = thisMonth();
  const settings = await loadSettings(c.env.DB).catch(() => null);
  if (!settings) return null; // migration not applied yet
  const [b, sales] = await Promise.all([loadBudgets(c.env.DB, month), loadSales(c, month, settings)]);
  const r = range(month);
  const budget = b ? b.menorah + b.hkms + b.rest : 0;
  const got = sales.ok ? sales.data.total : 0;
  const tone = sales.ok ? paceTone(got, budget, r.pace) : '';
  return (
    <a class="card" href="/sales" style="display:flex;flex-direction:column;gap:10px;padding:16px 18px;color:inherit;text-decoration:none">
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <div class="line" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <strong>Sales · {monthLabel(month)}</strong>
        {tone ? <span class={`pill ${tone}`}>{TONE_WORD[tone]}</span> : <span class="pill">{sales.ok ? 'No budget' : 'Set up'}</span>}
      </div>
      <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
        <span style="font-size:24px;font-weight:600">{sales.ok ? gbp(got) : '—'}</span>
        <span class="muted">{budget ? `of ${gbp(budget)} budget` : sales.ok ? 'invoiced so far' : 'Connect Xero to see sales'}</span>
      </div>
      {budget > 0 && <Bar value={pct(got, budget)} tone={tone || 'grey'} pace={r.pace} label={`${pct(got, budget)}% of budget`} />}
      <span class="muted" style="font-size:12px">{budget ? `${pct(got, budget)}% reached, ${r.pace}% of the month gone` : 'Open the sales dashboard'}</span>
    </a>
  );
}
