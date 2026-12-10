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

export async function loadResources(db: D1Database, activeOnly = true) {
  return (
    await db
      .prepare(`SELECT * FROM prod_resources ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY kind DESC, machine_type, name`)
      .all<Resource>()
  ).results;
}
