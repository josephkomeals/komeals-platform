// Inventory module: Items and Stock. Mounted at /inventory.

import { Hono } from 'hono';
import type { AppEnv } from '../../shared/types';
import { itemRoutes } from './items';
import { stockRoutes } from './stock';

export { stockBadge, jumpItems } from './data';

export const inventoryRoutes = new Hono<AppEnv>();
inventoryRoutes.route('/items', itemRoutes);
inventoryRoutes.route('/stock', stockRoutes);
inventoryRoutes.get('/', (c) => c.redirect('/inventory/items'));
