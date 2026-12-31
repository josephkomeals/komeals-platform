// Database updates (files in migrations/), bundled so the app can tell which are missing and apply them.
// Wrangler records applied files in d1_migrations; applying here records them the same way.
// Add each new migration file to this list.

import m0001 from '../../migrations/0001_foundation.sql';
import m0002 from '../../migrations/0002_google_login_and_tablets.sql';
import m0003 from '../../migrations/0003_items_and_production_info.sql';
import m0004 from '../../migrations/0004_pareve_and_meaty.sql';
import m0005 from '../../migrations/0005_kitchen_team_and_machines.sql';
import m0006 from '../../migrations/0006_item_units.sql';
import m0007 from '../../migrations/0007_item_nutrition.sql';
import m0008 from '../../migrations/0008_katana_cache.sql';
import m0009 from '../../migrations/0009_item_unit_mode.sql';
import m0010 from '../../migrations/0010_plan_moves.sql';
import m0011 from '../../migrations/0011_start_times_and_days_off.sql';
import m0012 from '../../migrations/0012_item_batch_size.sql';
import m0013 from '../../migrations/0013_plan_dishes.sql';
import m0014 from '../../migrations/0014_parallel_steps.sql';
import m0015 from '../../migrations/0015_resource_order.sql';
import m0020 from '../../migrations/0020_op_step_times.sql';
import m0021 from '../../migrations/0021_op_pause_reason.sql';
import m0022 from '../../migrations/0022_item_method.sql';
import m0023 from '../../migrations/0023_item_shelf_life.sql';
import m0024 from '../../migrations/0024_op_pending_close.sql';
import m0040 from '../../migrations/0040_manager_app.sql';
import m0041 from '../../migrations/0041_qc_drive_and_batch.sql';
import m0042 from '../../migrations/0042_recipe_reviews.sql';
import m0043 from '../../migrations/0043_item_quality_check.sql';

export const MIGRATIONS: { name: string; sql: string }[] = [
  { name: '0001_foundation.sql', sql: m0001 },
  { name: '0002_google_login_and_tablets.sql', sql: m0002 },
  { name: '0003_items_and_production_info.sql', sql: m0003 },
  { name: '0004_pareve_and_meaty.sql', sql: m0004 },
  { name: '0005_kitchen_team_and_machines.sql', sql: m0005 },
  { name: '0006_item_units.sql', sql: m0006 },
  { name: '0007_item_nutrition.sql', sql: m0007 },
  { name: '0008_katana_cache.sql', sql: m0008 },
  { name: '0009_item_unit_mode.sql', sql: m0009 },
  { name: '0010_plan_moves.sql', sql: m0010 },
  { name: '0011_start_times_and_days_off.sql', sql: m0011 },
  { name: '0012_item_batch_size.sql', sql: m0012 },
  { name: '0013_plan_dishes.sql', sql: m0013 },
  { name: '0014_parallel_steps.sql', sql: m0014 },
  { name: '0015_resource_order.sql', sql: m0015 },
  { name: '0020_op_step_times.sql', sql: m0020 },
  { name: '0021_op_pause_reason.sql', sql: m0021 },
  { name: '0022_item_method.sql', sql: m0022 },
  { name: '0023_item_shelf_life.sql', sql: m0023 },
  { name: '0024_op_pending_close.sql', sql: m0024 },
  { name: '0040_manager_app.sql', sql: m0040 },
  { name: '0041_qc_drive_and_batch.sql', sql: m0041 },
  { name: '0042_recipe_reviews.sql', sql: m0042 },
  { name: '0043_item_quality_check.sql', sql: m0043 },
];

/** Split a migration file into statements: drop -- comments, split on ; at line ends. */
export const statements = (sql: string) =>
  sql
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);

export async function appliedMigrations(db: D1Database) {
  try {
    return (await db.prepare('SELECT name FROM d1_migrations ORDER BY id').all<{ name: string }>()).results.map((r) => r.name);
  } catch {
    return [];
  }
}

export async function missingMigrations(db: D1Database) {
  const applied = await appliedMigrations(db);
  return MIGRATIONS.filter((m) => !applied.includes(m.name));
}

/** Applies each missing update in its own transaction, in order. Stops at the first failure. */
export async function applyMissing(db: D1Database) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE,
       applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
    )
    .run();
  const done: string[] = [];
  for (const m of await missingMigrations(db)) {
    try {
      await db.batch([...statements(m.sql).map((s) => db.prepare(s)), db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(m.name)]);
      done.push(m.name);
    } catch (e) {
      return { done, failed: m.name, error: (e as Error).message };
    }
  }
  return { done };
}
