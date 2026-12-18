// Small pieces shared by the production pages.

import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../shared/types';

export const MACHINE_TYPES = ['iCombi', 'iVario', 'Blast chiller'] as const;
export const KOSHER = ['pareve', 'meaty'] as const;
export type Kosher = (typeof KOSHER)[number];
export const kosherLabel = (k: string | null | undefined) => (k === 'pareve' ? 'Pareve' : k === 'meaty' ? 'Meaty' : 'Not set');
export const isKosher = (k: string): k is Kosher => (KOSHER as readonly string[]).includes(k);
export function KosherPill(props: { k: string | null | undefined }) {
  return <span class={`pill ${props.k === 'pareve' ? 'blue' : props.k === 'meaty' ? 'red' : 'orange'}`}>{kosherLabel(props.k)}</span>;
}
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export type Resource = {
  id: number;
  name: string;
  kind: 'person' | 'machine';
  machine_type: string | null;
  kosher: string | null;
  hours_per_day: number;
  days: string;
  auto_book: number;
  active: number;
  start_time?: string; // HH:MM; missing until database update 0011
};

/** A number from a form field, 0 or more; NaN if it isn't one. Empty counts as `empty`. */
export const numField = (v: unknown, empty = 0) => {
  const s = String(v ?? '').trim();
  if (!s) return empty;
  const x = Number(s);
  return Number.isFinite(x) && x >= 0 ? x : NaN;
};

export const fmtNum = (x: number, dp = 1) => x.toLocaleString('en-GB', { maximumFractionDigits: dp });
export const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' });
export const withMsg = (path: string, msg: string, ok = true) => `${path}${path.includes('?') ? '&' : '?'}${ok ? 'msg' : 'err'}=${encodeURIComponent(msg)}`;

/** Operators can look; managers and admins change things. */
export const editorsOnlyForPosts: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method === 'POST' && c.get('user')?.role === 'operator') return c.text('Only managers and admins can change this.', 403);
  await next();
};

export function Flash(props: { msg?: string; err?: string }) {
  return (
    <>
      {props.msg && <p class="msg ok">{props.msg}</p>}
      {props.err && <p class="msg">{props.err}</p>}
    </>
  );
}

const TYPE_ORDER = "CASE machine_type WHEN 'iVario' THEN 1 WHEN 'iCombi' THEN 2 WHEN 'Blast chiller' THEN 3 ELSE 9 END";
/** People first, then machines, each in the order set by drag and drop on Teams & machines (database update 0015). */
export async function loadResources(db: D1Database, activeOnly = true) {
  const where = activeOnly ? 'WHERE active = 1' : '';
  try {
    return (await db.prepare(`SELECT * FROM prod_resources ${where} ORDER BY kind DESC, COALESCE(sort_order, 1000000), ${TYPE_ORDER}, name`).all<Resource>()).results;
  } catch {
    return (await db.prepare(`SELECT * FROM prod_resources ${where} ORDER BY kind DESC, ${TYPE_ORDER}, name`).all<Resource>()).results;
  }
}

/** Start time as minutes after midnight ("07:30" → 450). */
export const startMins = (t: string | null | undefined) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? '');
  return m ? Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2])) : 7 * 60;
};
export const hhmm = (mins: number) => `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(Math.round(mins % 60)).padStart(2, '0')}`;

export type DayOff = { id: number; resource_id: number; from_date: string; to_date: string; note: string | null };
/** Dated days off that overlap from..to. Empty until database update 0011 is applied. */
export async function loadDaysOff(db: D1Database, from: string, to: string): Promise<DayOff[] | null> {
  try {
    return (
      await db
        .prepare('SELECT id, resource_id, from_date, to_date, note FROM resource_days_off WHERE to_date >= ? AND from_date <= ? ORDER BY from_date, id')
        .bind(from, to)
        .all<DayOff>()
    ).results;
  } catch {
    return null;
  }
}
