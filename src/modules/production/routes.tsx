// Production: landing page plus Teams & machines. Items live at /items.

import { Hono } from 'hono';
import { Shell } from '../../shared/layout';
import type { AppEnv } from '../../shared/types';
import { calendarRoutes } from './calendar';
import { resourceRoutes } from './resources';

export const productionRoutes = new Hono<AppEnv>();

productionRoutes.get('/', async (c) => {
  const db = c.env.DB;
  const counts = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM prod_resources WHERE active = 1 AND kind = 'person') AS people,
              (SELECT COUNT(*) FROM prod_resources WHERE active = 1 AND kind = 'machine') AS machines,
              (SELECT COUNT(*) FROM item_production) AS items`,
    )
    .first<{ people: number; machines: number; items: number }>();
  return c.html(
    <Shell title="Production" path="/production" user={c.get('user')!} env={c.env.APP_ENV}>
      <div>
        <h1>Production</h1>
        <p class="sub">Set up who and what is in the kitchen, then add production info to each item. The calendar shows each week's make orders from Katana.</p>
      </div>
      <div class="tiles">
        <a class="card tile" href="/production/resources" style="text-decoration:none;color:inherit">
          <div class="k">Teams &amp; machines</div>
          <div class="v">
            {counts?.people ?? 0} people, {counts?.machines ?? 0} machines
          </div>
        </a>
        <a class="card tile" href="/items" style="text-decoration:none;color:inherit">
          <div class="k">Items with production info</div>
          <div class="v">{counts?.items ?? 0}</div>
        </a>
        <a class="card tile" href="/production/calendar" style="text-decoration:none;color:inherit">
          <div class="k">Production calendar</div>
          <div class="v" style="font-size:16px">This week's make orders</div>
        </a>
      </div>
    </Shell>,
  );
});

productionRoutes.route('/resources', resourceRoutes);
productionRoutes.route('/calendar', calendarRoutes);
