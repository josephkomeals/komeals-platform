// Google Drive for QC photos. An admin connects Drive once (scope drive.file: the app only sees files it made itself).
// The app makes a "KoMeals QC photos" folder and saves each photo there, named by the dish's batch code.
// The OAuth round trip reuses the sign-in callback (/auth/google/callback), so no extra redirect address is needed:
// a state starting with "drive." is handed on to /manager/drive/finish.

import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { AppEnv } from '../shared/types';
import { audit, toB64 } from '../shared/auth';
import { googleConfigured } from '../shared/google';
import { withMsg } from '../modules/production/common';

const COOKIE = 'km_drive';
const FOLDER_NAME = 'KoMeals QC photos';
const b64url = (s: string) => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const redirectUri = (url: string) => `${new URL(url).origin}/auth/google/callback`;

type Conn = { refresh_token: string; email: string | null; folder_id: string | null };

export async function driveConnection(db: D1Database): Promise<Conn | null> {
  try {
    return await db.prepare('SELECT refresh_token, email, folder_id FROM google_drive WHERE id = 1').first<Conn>();
  } catch {
    return null; // database update not applied yet
  }
}

let tokenMemo: { token: string; until: number; refresh: string } | null = null;

async function accessToken(env: AppEnv['Bindings'], conn: Conn) {
  if (tokenMemo && tokenMemo.refresh === conn.refresh_token && tokenMemo.until > Date.now() + 60_000) return tokenMemo.token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, refresh_token: conn.refresh_token, grant_type: 'refresh_token' }),
  });
  if (!res.ok) throw new Error(`Google Drive refused the saved connection (${res.status}). An admin should connect Drive again.`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  tokenMemo = { token: j.access_token, until: Date.now() + j.expires_in * 1000, refresh: conn.refresh_token };
  return j.access_token;
}

async function ensureFolder(env: AppEnv['Bindings'], conn: Conn, token: string) {
  if (conn.folder_id) return conn.folder_id;
  const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
  });
  if (!res.ok) throw new Error(`Couldn't make the Drive folder (${res.status}).`);
  const id = ((await res.json()) as { id: string }).id;
  await env.DB.prepare('UPDATE google_drive SET folder_id = ? WHERE id = 1').bind(id).run();
  conn.folder_id = id;
  return id;
}

/** File name for a QC photo: batch code first, so the folder sorts by batch. */
export const photoName = (batch: string | null, orderNo: string | null, product: string | null, kind: string) =>
  `${[batch || orderNo || 'no batch', product].filter(Boolean).join(' ')} - ${kind}.jpg`.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 180);

/** Upload one photo. Returns the Drive file id, or null when Drive isn't connected (the photo then stays in the database). */
export async function uploadPhoto(env: AppEnv['Bindings'], name: string, mime: string, bytes: Uint8Array): Promise<string | null> {
  const conn = await driveConnection(env.DB);
  if (!conn || !googleConfigured(env)) return null;
  const token = await accessToken(env, conn);
  const folder = await ensureFolder(env, conn, token);
  const boundary = `km${crypto.randomUUID()}`;
  const head = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folder] })}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  if (res.status === 404 && conn.folder_id) {
    // Folder deleted in Drive: make a new one next time.
    await env.DB.prepare('UPDATE google_drive SET folder_id = NULL WHERE id = 1').run();
  }
  if (!res.ok) throw new Error(`Google Drive didn't take the photo (${res.status}).`);
  return ((await res.json()) as { id: string }).id;
}

export async function renamePhoto(env: AppEnv['Bindings'], fileId: string, name: string) {
  const conn = await driveConnection(env.DB);
  if (!conn) return;
  const token = await accessToken(env, conn);
  await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export async function fetchPhoto(env: AppEnv['Bindings'], fileId: string): Promise<Response | null> {
  const conn = await driveConnection(env.DB);
  if (!conn) return null;
  const token = await accessToken(env, conn);
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
  return res.ok ? res : null;
}

export const folderLink = (conn: Conn | null) => (conn?.folder_id ? `https://drive.google.com/drive/folders/${conn.folder_id}` : null);

// ---------- Connect / disconnect (admins) ----------

export const driveRoutes = new Hono<AppEnv>();

driveRoutes.post('/drive/connect', async (c) => {
  if (c.get('user')?.role !== 'admin') return c.text('Only admins can connect Google Drive.', 403);
  if (!googleConfigured(c.env)) return c.redirect(withMsg('/manager/qc', 'Google sign-in isn’t set up on this site yet, so Drive can’t be connected.', false));
  const state = `drive.${b64url(toB64(crypto.getRandomValues(new Uint8Array(24))))}`;
  setCookie(c, COOKIE, state, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Lax', path: '/', maxAge: 600 });
  const q = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(c.req.url),
    response_type: 'code',
    scope: 'openid email https://www.googleapis.com/auth/drive.file',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
    hd: c.env.ALLOWED_EMAIL_DOMAIN,
  });
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
});

driveRoutes.get('/drive/finish', async (c) => {
  const user = c.get('user')!;
  const saved = getCookie(c, COOKIE) ?? '';
  deleteCookie(c, COOKIE, { path: '/' });
  const code = c.req.query('code');
  if (user.role !== 'admin' || !saved || c.req.query('state') !== saved || !code) return c.redirect(withMsg('/manager/qc', 'Google Drive wasn’t connected. Try again.', false));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: c.env.GOOGLE_CLIENT_ID!, client_secret: c.env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri(c.req.url), grant_type: 'authorization_code' }),
  });
  if (!res.ok) return c.redirect(withMsg('/manager/qc', `Google said no (${res.status}). Check the Google Drive API is switched on for this app in Google Cloud.`, false));
  const j = (await res.json()) as { refresh_token?: string; id_token?: string; scope?: string };
  if (!j.refresh_token || !(j.scope ?? '').includes('drive.file')) return c.redirect(withMsg('/manager/qc', 'Google didn’t give Drive access. Tick the Drive box on Google’s screen and try again.', false));
  const email = j.id_token ? (JSON.parse(atob(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { email?: string }).email ?? null : null;
  await c.env.DB.prepare(
    'INSERT INTO google_drive (id, refresh_token, email, folder_id, connected_by) VALUES (1, ?, ?, NULL, ?) ON CONFLICT(id) DO UPDATE SET refresh_token = excluded.refresh_token, email = excluded.email, folder_id = NULL, connected_by = excluded.connected_by, connected_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\', \'now\')',
  )
    .bind(j.refresh_token, email, user.id)
    .run();
  tokenMemo = null;
  await audit(c.env.DB, user.id, 'google_drive', 1, 'connect', { email });
  return c.redirect(withMsg('/manager/qc', `Google Drive connected${email ? ` (${email})` : ''}. QC photos now go to the “${FOLDER_NAME}” folder.`));
});

driveRoutes.post('/drive/disconnect', async (c) => {
  const user = c.get('user')!;
  if (user.role !== 'admin') return c.text('Only admins can do this.', 403);
  await c.env.DB.prepare('DELETE FROM google_drive WHERE id = 1').run();
  tokenMemo = null;
  await audit(c.env.DB, user.id, 'google_drive', 1, 'disconnect');
  return c.redirect(withMsg('/manager/qc', 'Google Drive disconnected. New QC photos are kept in the app.'));
});
