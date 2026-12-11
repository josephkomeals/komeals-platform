// KoMeals Platform – one Worker, separate modules.
// shared/ = login, users, audit log, layout. Modules (planner/, sales/, team/ …) mount below.

import { Hono } from 'hono';
import { loadUser, requireLogin, sameOrigin } from './shared/auth';
import { Shell } from './shared/layout';
import { googleRoutes } from './shared/google';
import { loginRoutes } from './shared/login';
import { settingsRoutes } from './shared/settings';
import { itemRoutes } from './modules/production/items';
import { productionRoutes } from './modules/production/routes';
import type { AppEnv } from './shared/types';

// Database updates this code needs. Add each new file in migrations/ here.
const EXPECTED_MIGRATIONS = [
  '0001_foundation.sql',
  '0002_google_login_and_tablets.sql',
  '0003_items_and_production_info.sql',
  '0004_pareve_and_meaty.sql',
];

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  await next();
  c.header('X-Frame-Options', 'DENY');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  if (c.res.headers.get('Content-Type')?.includes('text/html')) c.header('Cache-Control', 'no-store');
});
app.use('*', sameOrigin);
app.use('*', loadUser);

// Public health check. `db` says whether the database has every update (migration) this code needs.
app.get('/health', async (c) => {
  const applied = (
    await c.env.DB.prepare("SELECT name FROM d1_migrations ORDER BY id").all<{ name: string }>().catch(() => ({ results: [] }))
  ).results.map((r) => r.name);
  const missing = EXPECTED_MIGRATIONS.filter((m) => !applied.includes(m));
  return c.json({ ok: missing.length === 0, env: c.env.APP_ENV, db: missing.length ? { missing } : 'up to date' }, missing.length ? 503 : 200);
});

app.route('/', loginRoutes);
app.route('/', googleRoutes);

app.use('*', requireLogin);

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

export default app;
