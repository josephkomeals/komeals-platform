// Live figures for the sales dashboard: Xero (sales invoiced, expenses) and Katana (stock).
// Read-only. Results are cached in D1 so the page is quick and stays well inside both APIs' limits.

import type { Context } from 'hono';
import type { AppEnv } from '../../shared/types';

/** Secrets this module reads. Set with `wrangler secret put` (or Cloudflare → Settings → Variables and Secrets). */
export type SalesSecrets = { XERO_CLIENT_ID?: string; XERO_CLIENT_SECRET?: string; KATANA_API_KEY?: string };
export const secrets = (c: Context<AppEnv>) => c.env as unknown as SalesSecrets;

// ---------- cache ----------

type Cached<T> = { data: T; fetchedAt: string; stale?: boolean; error?: string };

/** Returns cached data younger than maxAgeSec, otherwise loads it fresh. If loading fails, falls back to the last copy. */
export async function cached<T>(db: D1Database, key: string, maxAgeSec: number, load: () => Promise<T>): Promise<Cached<T> | { error: string }> {
  const row = await db.prepare('SELECT data, fetched_at FROM sales_cache WHERE key = ?').bind(key).first<{ data: string; fetched_at: string }>();
  if (row && Date.now() - Date.parse(row.fetched_at) < maxAgeSec * 1000) return { data: JSON.parse(row.data) as T, fetchedAt: row.fetched_at };
  try {
    const data = await load();
    const at = new Date().toISOString();
    await db
      .prepare('INSERT INTO sales_cache (key, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at')
      .bind(key, JSON.stringify(data), at)
      .run();
    return { data, fetchedAt: at };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (row) return { data: JSON.parse(row.data) as T, fetchedAt: row.fetched_at, stale: true, error };
    return { error };
  }
}

/** Forgets cached figures for a month (the Refresh button). */
export async function clearCache(db: D1Database, month: string) {
  await db.prepare("DELETE FROM sales_cache WHERE key LIKE ? AND fetched_at < ?").bind(`%:${month}`, new Date(Date.now() - 60_000).toISOString()).run();
}

// ---------- Xero ----------

const XERO_AUTH = 'https://login.xero.com/identity/connect/authorize';
const XERO_TOKEN = 'https://identity.xero.com/connect/token';
const XERO_API = 'https://api.xero.com/api.xro/2.0';
// Read-only, granular scopes (required for Xero apps created after March 2026).
export const XERO_SCOPES = 'openid offline_access accounting.invoices.read accounting.reports.profitandloss.read';

export type XeroConnection = { tenant_id: string; tenant_name: string | null; refresh_token: string; access_token: string | null; access_expires: string | null; connected_at: string };

export const xeroConfigured = (c: Context<AppEnv>) => Boolean(secrets(c).XERO_CLIENT_ID && secrets(c).XERO_CLIENT_SECRET);
export const xeroRedirect = (c: Context<AppEnv>) => new URL('/sales/xero/callback', c.req.url).toString();

export function xeroAuthorizeUrl(c: Context<AppEnv>, state: string) {
  const u = new URL(XERO_AUTH);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', secrets(c).XERO_CLIENT_ID!);
  u.searchParams.set('redirect_uri', xeroRedirect(c));
  u.searchParams.set('scope', XERO_SCOPES);
  u.searchParams.set('state', state);
  return u.toString();
}

async function tokenRequest(c: Context<AppEnv>, body: Record<string, string>) {
  const s = secrets(c);
  const res = await fetch(XERO_TOKEN, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + btoa(`${s.XERO_CLIENT_ID}:${s.XERO_CLIENT_SECRET}`), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  if (!res.ok) throw new Error(`Xero sign-in failed (${res.status})`);
  return (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
}

/** Finishes "Connect Xero": swaps the code for tokens and remembers the organisation. */
export async function xeroConnect(c: Context<AppEnv>, code: string, userId: number) {
  const t = await tokenRequest(c, { grant_type: 'authorization_code', code, redirect_uri: xeroRedirect(c) });
  const conns = (await (await fetch('https://api.xero.com/connections', { headers: { Authorization: `Bearer ${t.access_token}` } })).json()) as { tenantId: string; tenantName: string; tenantType: string }[];
  const org = conns.find((x) => x.tenantType === 'ORGANISATION') ?? conns[0];
  if (!org) throw new Error('No Xero organisation was shared with the app');
  await c.env.DB.prepare(
    `INSERT INTO xero_connection (id, tenant_id, tenant_name, refresh_token, access_token, access_expires, connected_by, connected_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET tenant_id = excluded.tenant_id, tenant_name = excluded.tenant_name, refresh_token = excluded.refresh_token,
       access_token = excluded.access_token, access_expires = excluded.access_expires, connected_by = excluded.connected_by, connected_at = excluded.connected_at`,
  )
    .bind(org.tenantId, org.tenantName, t.refresh_token, t.access_token, new Date(Date.now() + (t.expires_in - 60) * 1000).toISOString(), userId, new Date().toISOString())
    .run();
  return org.tenantName;
}

export const xeroConnection = (db: D1Database) =>
  db.prepare('SELECT tenant_id, tenant_name, refresh_token, access_token, access_expires, connected_at FROM xero_connection WHERE id = 1').first<XeroConnection>();

async function xeroAccess(c: Context<AppEnv>): Promise<{ token: string; tenant: string }> {
  const conn = await xeroConnection(c.env.DB);
  if (!conn) throw new Error('Xero is not connected yet');
  if (conn.access_token && conn.access_expires && Date.parse(conn.access_expires) > Date.now()) return { token: conn.access_token, tenant: conn.tenant_id };
  // Xero rotates the refresh token on every use, so save the new one straight away.
  const t = await tokenRequest(c, { grant_type: 'refresh_token', refresh_token: conn.refresh_token });
  await c.env.DB.prepare('UPDATE xero_connection SET refresh_token = ?, access_token = ?, access_expires = ? WHERE id = 1')
    .bind(t.refresh_token, t.access_token, new Date(Date.now() + (t.expires_in - 60) * 1000).toISOString())
    .run();
  return { token: t.access_token, tenant: conn.tenant_id };
}

async function xeroGet<T>(c: Context<AppEnv>, path: string): Promise<T> {
  const { token, tenant } = await xeroAccess(c);
  const res = await fetch(XERO_API + path, { headers: { Authorization: `Bearer ${token}`, 'xero-tenant-id': tenant, Accept: 'application/json' } });
  if (res.status === 429) throw new Error('Xero is busy (too many requests). Try again in a minute');
  if (!res.ok) throw new Error(`Xero answered ${res.status}`);
  return (await res.json()) as T;
}

export type Invoice = { customer: string; net: number };

/** Sales invoices (not drafts or voided) issued in the month, up to `end`, net of VAT. */
export async function xeroInvoices(c: Context<AppEnv>, start: string, end: string): Promise<Invoice[]> {
  const d = (s: string) => s.split('-').map(Number).join(',');
  const where = `Type=="ACCREC" AND Date>=DateTime(${d(start)}) AND Date<=DateTime(${d(end)})`;
  const out: Invoice[] = [];
  for (let page = 1; page <= 30; page++) {
    const r = await xeroGet<{ Invoices: { Contact?: { Name?: string }; SubTotal?: number; Status?: string }[] }>(
      c,
      `/Invoices?where=${encodeURIComponent(where)}&Statuses=AUTHORISED,PAID&summaryOnly=true&page=${page}`,
    );
    for (const i of r.Invoices) out.push({ customer: i.Contact?.Name ?? '', net: Number(i.SubTotal) || 0 });
    if (r.Invoices.length < 100) break;
  }
  return out;
}

export type Account = { name: string; section: 'cost_of_sales' | 'expense'; amount: number };

/** Cost of sales and operating expense accounts from Xero's Profit and Loss for the dates given. */
export async function xeroExpenses(c: Context<AppEnv>, start: string, end: string): Promise<Account[]> {
  type Cell = { Value?: string };
  type Row = { RowType: string; Title?: string; Cells?: Cell[]; Rows?: Row[] };
  const r = await xeroGet<{ Reports: { Rows: Row[] }[] }>(c, `/Reports/ProfitAndLoss?fromDate=${start}&toDate=${end}`);
  const out: Account[] = [];
  for (const sec of r.Reports[0]?.Rows ?? []) {
    if (sec.RowType !== 'Section') continue;
    const title = (sec.Title ?? '').toLowerCase();
    const section = title.includes('cost of sales') || title.includes('direct cost') ? 'cost_of_sales' : title.includes('expense') ? 'expense' : null;
    if (!section) continue;
    for (const row of sec.Rows ?? []) {
      if (row.RowType !== 'Row') continue;
      const amount = Number(row.Cells?.[1]?.Value) || 0;
      if (amount) out.push({ name: row.Cells?.[0]?.Value ?? '?', section, amount });
    }
  }
  return out;
}

// ---------- Katana ----------

const KATANA = 'https://api.katanamrp.com/v1';

async function katanaPages<T>(key: string, path: string, maxPages = 20): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const url = `${KATANA}${path}${path.includes('?') ? '&' : '?'}limit=250&page=${page}`;
    let res = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 2000));
      res = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
    }
    if (!res.ok) throw new Error(`Katana answered ${res.status}`);
    const rows = ((await res.json()) as { data: T[] }).data ?? [];
    out.push(...rows);
    if (rows.length < 250) break;
  }
  return out;
}

export const STOCK_GROUPS = ['main', 'soups', 'menorah', 'extras'] as const;
export type StockGroup = (typeof STOCK_GROUPS)[number];
export const STOCK_LABEL: Record<StockGroup, string> = { main: 'Main meals', soups: 'Soups', menorah: 'Menorah meals', extras: 'Extras' };
export type StockTotals = Record<StockGroup, { units: number; value: number }>;

/** Groups follow Katana product categories: School Meals → Menorah, Soup → Soups, Main/Plated → Main meals, the rest → Extras. */
function stockGroup(category: string | null | undefined): StockGroup {
  const c = (category ?? '').toLowerCase().trim();
  if (c === 'school meals') return 'menorah';
  if (c.includes('soup')) return 'soups';
  if (c.startsWith('main ') || c.startsWith('plated ')) return 'main';
  return 'extras';
}

/** Sellable stock on hand today, and what was built (finished make orders) in the month, by product group. */
export async function katanaStock(key: string, month: string): Promise<{ onHand: StockTotals; built: StockTotals; moCount: number }> {
  const products = await katanaPages<{ category_name?: string; variants?: { id: number }[] }>(key, '/products?is_sellable=true');
  const groupOf = new Map<number, StockGroup>();
  for (const p of products) for (const v of p.variants ?? []) groupOf.set(v.id, stockGroup(p.category_name));
  const empty = () => Object.fromEntries(STOCK_GROUPS.map((g) => [g, { units: 0, value: 0 }])) as StockTotals;
  const onHand = empty();
  const built = empty();
  for (const row of await katanaPages<{ variant_id: number; quantity_in_stock?: string; value_in_stock?: string }>(key, '/inventory')) {
    const g = groupOf.get(row.variant_id);
    const q = Number(row.quantity_in_stock) || 0;
    if (!g || q <= 0) continue;
    onHand[g].units += q;
    onHand[g].value += Number(row.value_in_stock) || 0;
  }
  const [y, m] = month.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1)).toISOString();
  const end = new Date(Date.UTC(y, m, 1)).toISOString();
  const mos = await katanaPages<{ variant_id: number; done_date?: string; actual_quantity?: number; total_cost?: number }>(
    key,
    `/manufacturing_orders?status=DONE&done_date_min=${encodeURIComponent(start)}&done_date_max=${encodeURIComponent(end)}`,
  );
  for (const mo of mos) {
    const g = groupOf.get(mo.variant_id);
    if (!g || !mo.done_date || mo.done_date < start || mo.done_date >= end) continue;
    built[g].units += Number(mo.actual_quantity) || 0;
    built[g].value += Number(mo.total_cost) || 0;
  }
  return { onHand, built, moCount: mos.length };
}
