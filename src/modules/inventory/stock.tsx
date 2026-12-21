// Stock: leads with what needs action (short, then low), then everything on track.

import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { Shell } from '../../shared/layout';
import type { AppEnv } from '../../shared/types';
import { available, byStatusThenName, loadItems, money, qty, status, when, type Item } from './data';
import { Pill, Style, Tabs } from './ui';

function StockTable(props: { rows: Item[] }) {
  return (
    <section class="card scroll">
      <table class="t" style="min-width:860px">
        <thead>
          <tr>
            <th scope="col" style="width:28%">Item</th>
            <th scope="col" class="num">In stock</th>
            <th scope="col" class="num">Committed</th>
            <th scope="col" class="num">Expected</th>
            <th scope="col" class="num">Available</th>
            <th scope="col" class="num">Reorder at</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((i) => {
            const a = available(i);
            const s = status(i);
            return (
              <tr>
                <td>
                  <div class="name">
                    <a href={`/inventory/items?peek=${i.id}`}>{i.name}</a>
                    <small>{i.sku}</small>
                  </div>
                </td>
                <td class="num">{qty(i.in_stock, i.base_unit)}</td>
                <td class="num">{i.committed ? qty(i.committed, i.base_unit) : '—'}</td>
                <td class="num">{i.expected ? qty(i.expected, i.base_unit) : '—'}</td>
                <td class={`num ${s === 'short' ? 'neg' : s === 'ok' ? 'pos' : ''}`} style={s === 'low' ? 'font-weight:600' : ''}>
                  {qty(a, i.base_unit)}
                </td>
                <td class="num muted">{i.reorder_at === null ? '—' : qty(i.reorder_at, i.base_unit)}</td>
                <td>
                  <Pill s={s} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function Kpi(props: { label: string; value: Child; sub: string; tone?: 'red' | 'orange'; href?: string }) {
  const dot = props.tone === 'red' ? '#d43c30' : props.tone === 'orange' ? '#e08a00' : '#2f6fdb';
  return (
    <a class="kpi" href={props.href ?? '#'}>
      <span class="k">
        <span class="dot" style={`background:${dot}`} aria-hidden="true" />
        {props.label}
      </span>
      <span class={`v ${props.tone ?? ''}`}>{props.value}</span>
      <span class="s">{props.sub}</span>
    </a>
  );
}

export const stockRoutes = new Hono<AppEnv>();

stockRoutes.get('/', async (c) => {
  const items = (await loadItems(c.env.DB)).sort(byStatusThenName);
  const all = c.req.query('view') === 'all';
  const short = items.filter((i) => status(i) === 'short');
  const low = items.filter((i) => status(i) === 'low');
  const ok = items.filter((i) => status(i) === 'ok');
  const value = items.reduce((t, i) => t + Math.max(i.in_stock, 0) * (i.cost_pence ?? 0), 0);
  const latest = items.map((i) => i.stock_updated).filter((x): x is string => !!x).sort().pop();
  const lowOnOrder = low.filter((i) => i.expected > 0).length;

  return c.html(
    <Shell title="Stock" path="/inventory/stock" user={c.get('user')!} env={c.env.APP_ENV} nav={c.get('nav')}>
      <Style />
      <div class="head">
        <div>
          <div class="crumb">Inventory{latest ? ` · stock as of ${when(latest)}` : ''}</div>
          <h1>Stock</h1>
        </div>
      </div>
      <div class="kpis">
        <Kpi label="Short" value={short.length} sub="Orders need more than we have or expect" tone="red" href="/inventory/stock" />
        <Kpi label="Below reorder point" value={low.length} sub={`${lowOnOrder} already have stock on the way`} tone="orange" href="/inventory/stock" />
        <Kpi label="Items tracked" value={items.length} sub={`${ok.length} on track`} href="/inventory/stock?view=all" />
        <Kpi label="Stock value" value={money(value)} sub="In stock × current cost" />
      </div>
      <Tabs
        items={[
          { href: '/inventory/stock', label: 'Needs action', n: short.length + low.length, on: !all, dot: short.length ? 'red' : 'orange' },
          { href: '/inventory/stock?view=all', label: 'All stock', n: items.length, on: all },
        ]}
      />
      {all ? (
        <StockTable rows={items} />
      ) : (
        <>
          <h2>
            Needs action <span class="muted" style="font-weight:400">· short first, then low</span>
          </h2>
          {short.length + low.length === 0 ? <p class="card empty">Nothing needs action. Everything is above its reorder point.</p> : <StockTable rows={[...short, ...low]} />}
          {ok.length > 0 && (
            <>
              <h2>
                On track <span class="muted" style="font-weight:400">· {ok.length} items</span>
              </h2>
              <StockTable rows={ok} />
            </>
          )}
        </>
      )}
      {items.length === 0 && <p class="card empty">No stock yet. It will appear once the Katana sync runs.</p>}
      <p class="muted" style="font-size:13px;margin:0">
        Available = in stock − committed to make and sales orders + expected on purchase and make orders.
      </p>
    </Shell>,
  );
});
