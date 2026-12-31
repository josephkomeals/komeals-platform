// Month figures for the sales dashboard: budgets and settings from D1, live figures from Xero and Katana.

import type { Context } from 'hono';
import type { AppEnv, User } from '../../shared/types';
import { cached, katanaStock, secrets, xeroConnection, xeroExpenses, xeroInvoices, type Account, type StockTotals } from './sources';

/** Who can see sales figures. Only admins change budgets, goals and the Xero connection. */
export const SALES_ROLES: User['role'][] = ['admin', 'manager'];
export const canSeeSales = (u?: User) => !!u && SALES_ROLES.includes(u.role);

export type Budgets = {
  menorah: number; hkms: number; rest: number;
  labour: number; overheads: number; cogs: number; other: number;
  goal_text: string | null; stretch: number; set_by: string | null; updated_at?: string; updated_by_name?: string | null;
};
export const BUDGET_FIELDS = ['menorah', 'hkms', 'rest', 'labour', 'overheads', 'cogs', 'other', 'stretch'] as const;

export const GROUPS = ['labour', 'overheads', 'cogs', 'other'] as const;
export type Group = (typeof GROUPS)[number];
export const GROUP_LABEL: Record<Group, string> = { labour: 'Labour', overheads: 'Overheads', cogs: 'COGS', other: 'Other' };

export type Settings = { menorahWords: string[]; hkmsWords: string[]; accountMap: Record<string, Group> };
const DEFAULT_SETTINGS: Settings = { menorahWords: ['menorah'], hkmsWords: ['hospital kosher', 'hkms'], accountMap: {} };

// ---------- months ----------

const pad = (n: number) => String(n).padStart(2, '0');
export const monthKey = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
export const thisMonth = () => monthKey(new Date());
export const validMonth = (m?: string) => (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : thisMonth());
export const shiftMonth = (m: string, delta: number) => {
  const [y, mo] = m.split('-').map(Number);
  return monthKey(new Date(Date.UTC(y, mo - 1 + delta, 1)));
};
export const monthLabel = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
/** Date range to read: the whole month, or up to today for the current month. */
export function range(m: string) {
  const [y, mo] = m.split('-').map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const isCurrent = m === thisMonth();
  const isFuture = m > thisMonth();
  const endDay = isCurrent ? new Date().getUTCDate() : last;
  return { start: `${m}-01`, end: `${m}-${pad(endDay)}`, isCurrent, isFuture, last, endDay, pace: isFuture ? 0 : Math.round((endDay / last) * 100) };
}

// ---------- D1 ----------

export async function loadBudgets(db: D1Database, month: string): Promise<Budgets | null> {
  return db
    .prepare('SELECT b.*, u.name AS updated_by_name FROM sales_budgets b LEFT JOIN users u ON u.id = b.updated_by WHERE b.month = ?')
    .bind(month)
    .first<Budgets>();
}

export async function loadSettings(db: D1Database): Promise<Settings> {
  const rows = (await db.prepare('SELECT key, value FROM sales_settings').all<{ key: string; value: string }>()).results;
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    const v = JSON.parse(r.value);
    if (r.key === 'customer_words') {
      if (v.menorah?.length) s.menorahWords = v.menorah;
      if (v.hkms?.length) s.hkmsWords = v.hkms;
    }
    if (r.key === 'account_map') s.accountMap = v;
  }
  return s;
}

export async function saveSetting(db: D1Database, key: string, value: unknown, userId: number) {
  await db
    .prepare(
      `INSERT INTO sales_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(key, JSON.stringify(value), userId)
    .run();
}

// ---------- figures ----------

export type Live<T> = { ok: true; data: T; fetchedAt: string; stale?: string } | { ok: false; why: 'not_set_up' | 'not_connected' | 'future' | 'error'; message?: string };

export type Sales = { menorah: number; hkms: number; rest: number; total: number; count: number };

function wrap<T>(r: Awaited<ReturnType<typeof cached<T>>>): Live<T> {
  if ('data' in r) return { ok: true, data: r.data, fetchedAt: r.fetchedAt, stale: 'stale' in r && r.stale ? r.error : undefined };
  return { ok: false, why: 'error', message: r.error };
}

/** Current month refreshes every 10 minutes; past months every 6 hours. */
const maxAge = (m: string) => (m === thisMonth() ? 600 : 6 * 3600);

async function xeroReady(c: Context<AppEnv>): Promise<Live<never> | null> {
  if (!secrets(c).XERO_CLIENT_ID || !secrets(c).XERO_CLIENT_SECRET) return { ok: false, why: 'not_set_up' };
  if (!(await xeroConnection(c.env.DB))) return { ok: false, why: 'not_connected' };
  return null;
}

export async function loadSales(c: Context<AppEnv>, month: string, settings: Settings): Promise<Live<Sales>> {
  const r = range(month);
  if (r.isFuture) return { ok: false, why: 'future' };
  const notReady = await xeroReady(c);
  if (notReady) return notReady;
  const inv = wrap(await cached(c.env.DB, `xero_invoices:${month}`, maxAge(month), () => xeroInvoices(c, r.start, r.end)));
  if (!inv.ok) return inv;
  const has = (name: string, words: string[]) => words.some((w) => w && name.toLowerCase().includes(w));
  const s: Sales = { menorah: 0, hkms: 0, rest: 0, total: 0, count: inv.data.length };
  for (const i of inv.data) {
    if (has(i.customer, settings.menorahWords)) s.menorah += i.net;
    else if (has(i.customer, settings.hkmsWords)) s.hkms += i.net;
    else s.rest += i.net;
    s.total += i.net;
  }
  return { ...inv, data: s };
}

function guessGroup(name: string, section: Account['section']): Group {
  const n = name.toLowerCase();
  if (/wage|salar|national insurance|pension|director|labour|recruit|staff training|hr software/.test(n)) return 'labour';
  if (section === 'cost_of_sales') return /light|power|heat|electric|gas/.test(n) ? 'overheads' : 'cogs';
  if (/rent|rates|insurance|telephone|internet|subscription|software|kosher|audit|accountancy|bank fee|cleaning|repair|maintenance|licen|membership|utilit|water|lease/.test(n)) return 'overheads';
  return 'other';
}
export const groupOf = (a: Account, s: Settings): Group => s.accountMap[a.name] ?? guessGroup(a.name, a.section);

export type Expenses = { accounts: Account[]; totals: Record<Group | 'total', number> };

export async function loadExpenses(c: Context<AppEnv>, month: string, settings: Settings): Promise<Live<Expenses>> {
  const r = range(month);
  if (r.isFuture) return { ok: false, why: 'future' };
  const notReady = await xeroReady(c);
  if (notReady) return notReady;
  const acc = wrap(await cached(c.env.DB, `xero_pnl:${month}`, maxAge(month), () => xeroExpenses(c, r.start, r.end)));
  if (!acc.ok) return acc;
  const totals = { labour: 0, overheads: 0, cogs: 0, other: 0, total: 0 };
  for (const a of acc.data) {
    totals[groupOf(a, settings)] += a.amount;
    totals.total += a.amount;
  }
  return { ...acc, data: { accounts: acc.data, totals } };
}

export async function loadStock(c: Context<AppEnv>, month: string): Promise<Live<{ onHand: StockTotals; built: StockTotals; moCount: number }>> {
  const key = secrets(c).KATANA_API_KEY;
  if (!key) return { ok: false, why: 'not_set_up' };
  // Katana allows about 60 requests a minute for the whole app, so stock is kept for 15 minutes.
  return wrap(await cached(c.env.DB, `katana_stock:${month}`, 900, () => katanaStock(key, month)));
}
