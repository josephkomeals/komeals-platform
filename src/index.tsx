// KoMeals Platform – one Worker, separate modules.
// shared/ = login, users, audit log, layout. Modules (planner/, sales/, team/ …) mount below.

import { Hono } from 'hono';
import { loadUser, requireLogin, sameOrigin } from './shared/auth';
import { Shell } from './shared/layout';
import { googleRoutes } from './shared/google';
import { loginRoutes } from './shared/login';
import { settingsRoutes } from './shared/settings';
import { missingMigrations } from './shared/migrations';
import { itemRoutes } from './modules/production/items';
import { productionRoutes } from './modules/production/routes';
import { operatorRoutes } from './operator/routes';
import { managerRoutes } from './manager/routes';
import type { AppEnv } from './shared/types';

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  await next();
  c.header('X-Frame-Options', 'SAMEORIGIN'); // only our own pages can frame ours (the calendar's item popup)
  c.header('Content-Security-Policy', "frame-ancestors 'self'");
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  if (c.res.headers.get('Content-Type')?.includes('text/html')) c.header('Cache-Control', 'no-store');
});
app.use('*', sameOrigin);
app.use('*', loadUser);

// Public health check. `db` says whether the database has every update (migration) this code needs.
app.get('/health', async (c) => {
  const missing = (await missingMigrations(c.env.DB)).map((m) => m.name);
  return c.json({ ok: missing.length === 0, env: c.env.APP_ENV, db: missing.length ? { missing } : 'up to date' }, missing.length ? 503 : 200);
});

app.route('/', loginRoutes);
app.route('/', googleRoutes);

app.use('*', requireLogin);

// Kitchen staff (operators) get the separate operator app, not the office pages.
app.use('/', async (c, next) => (c.get('user')?.role === 'operator' && c.req.method === 'GET' ? c.redirect('/op') : next()));
app.route('/op', operatorRoutes);

app.get('/', (c) =>
  c.html(
    <Shell title="Home" path="/" user={c.get('user')!} env={c.env.APP_ENV}>
      <div>
        <h1>Welcome, {c.get('user')!.name.split(' ')[0]}</h1>
        <p class="sub">KoMeals Platform. Modules are switched on here as they are built.</p>
      </div>
      <div class="tiles">
        <a class="card tile" href="/production" style="text-decoration:none;color:inherit">
          <div class="k">Production</div>
          <div class="v" style="font-size:16px">
            <span class="pill green">Items and Teams &amp; machines</span>
          </div>
        </a>
        <div class="card tile">
          <div class="k">Planner</div>
          <div class="v" style="font-size:16px">
            <span class="pill orange">Moving in next</span>
          </div>
        </div>
        <div class="card tile">
          <div class="k">Sales dashboard</div>
          <div class="v" style="font-size:16px">
            <span class="pill orange">After the Planner</span>
          </div>
        </div>
        <div class="card tile">
          <div class="k">Team pages</div>
          <div class="v" style="font-size:16px">
            <span class="pill">Later</span>
          </div>
        </div>
      </div>
    </Shell>,
  ),
);

app.route('/settings', settingsRoutes);
app.route('/items', itemRoutes);
app.route('/production', productionRoutes);
app.route('/manager', managerRoutes);

export default app;
