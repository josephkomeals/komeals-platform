// Sidebar favourites (per person) and the Ctrl K jump search.

import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { JUMP_PAGES } from './layout';
import type { AppEnv } from './types';

type Badges = NonNullable<AppEnv['Variables']['nav']>['badges'];
type BadgeSource = (db: D1Database) => Promise<Badges>;
type JumpSource = (db: D1Database, q: string) => Promise<{ label: string; hint?: string; href: string }[]>;

/** Loads favourites and module badges (e.g. stock alerts) for the sidebar. */
export const loadNav =
  (badgeSources: BadgeSource[]): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const user = c.get('user');
    if (user && c.req.method === 'GET') {
      const [favs, ...badges] = await Promise.all([
        c.env.DB.prepare('SELECT href, label FROM favourites WHERE user_id = ? ORDER BY created_at')
          .bind(user.id)
          .all<{ href: string; label: string }>(),
        ...badgeSources.map((b) => b(c.env.DB)),
      ]);
      c.set('nav', { favourites: favs.results, badges: Object.assign({}, ...badges) });
    }
    await next();
  };

// Only pin pages inside this app.
const safeHref = (h: string) => /^\/[a-z0-9/_\-?=&%.]*$/i.test(h) && !h.startsWith('//');

export const favouriteRoutes = (jumpSources: JumpSource[]) => {
  const r = new Hono<AppEnv>();

  r.post('/favourites', async (c) => {
    const f = await c.req.parseBody();
    const href = String(f.href ?? '');
    const label = String(f.label ?? '').trim().slice(0, 60);
    const back = safeHref(String(f.back ?? '')) ? String(f.back) : '/';
    if (!safeHref(href) || !label) return c.redirect(back);
    const db = c.env.DB;
    const uid = c.get('user')!.id;
    const had = await db.prepare('SELECT 1 FROM favourites WHERE user_id = ? AND href = ?').bind(uid, href).first();
    if (had) await db.prepare('DELETE FROM favourites WHERE user_id = ? AND href = ?').bind(uid, href).run();
    else await db.prepare('INSERT INTO favourites (user_id, href, label) VALUES (?, ?, ?)').bind(uid, href, label).run();
    return c.redirect(back);
  });

  r.get('/jump', async (c) => {
    const q = (c.req.query('q') ?? '').trim().toLowerCase().slice(0, 60);
    const role = c.get('user')!.role;
    const admin = role === 'admin';
    const pages = JUMP_PAGES.filter((p) => (admin || !p.adminOnly) && (!p.roles || p.roles.includes(role)) && (!q || p.label.toLowerCase().includes(q))).map((p) => ({
      label: p.label,
      href: p.href,
      hint: 'Page',
    }));
    const records = q ? (await Promise.all(jumpSources.map((s) => s(c.env.DB, q)))).flat() : [];
    return c.json([...pages, ...records].slice(0, 12));
  });

  return r;
};
