// Pure capacity maths for the production planner. No database access here, so it is easy to check.

export type Resource = { id: number; name: string; kind: 'staff' | 'machine' };
export type Dish = { id: number; name: string; batch_size: number };
export type Usage = { dish_id: number; resource_id: number; minutes_per_batch: number };

export type ResourceLoad = {
  resource: Resource;
  availableHours: number;
  neededHours: number;
  load: number; // needed ÷ available (Infinity if needed > 0 and nothing available)
};

export type DishResult = {
  dish: Dish;
  wanted: number;
  batches: number;
  canMake: number; // portions that fit after trimming batches from dishes that use an overloaded resource
  roomForExtra: number; // extra portions that fit in what's left, if only this dish got the spare time
};

export type PlanResult = {
  resources: ResourceLoad[];
  dishes: DishResult[];
  fraction: number; // portions that fit ÷ portions wanted (0–1)
  bottleneck: ResourceLoad | null;
};

export const batchesFor = (portions: number, batchSize: number) =>
  portions > 0 ? Math.ceil(portions / Math.max(batchSize, 1e-9) - 1e-9) : 0;

export function planCapacity(
  resources: Resource[],
  dishes: Dish[],
  usage: Usage[],
  hoursAvailable: Map<number, number>,
  wanted: Map<number, number>,
): PlanResult {
  const minutes = new Map<string, number>();
  for (const u of usage) minutes.set(`${u.dish_id}:${u.resource_id}`, u.minutes_per_batch);
  const per = (d: number, r: number) => minutes.get(`${d}:${r}`) ?? 0;

  const batches = new Map(dishes.map((d) => [d.id, batchesFor(wanted.get(d.id) ?? 0, d.batch_size)]));

  const loads: ResourceLoad[] = resources.map((r) => {
    const neededMin = dishes.reduce((s, d) => s + (batches.get(d.id) ?? 0) * per(d.id, r.id), 0);
    const availableHours = hoursAvailable.get(r.id) ?? 0;
    const neededHours = neededMin / 60;
    const load = neededHours === 0 ? 0 : availableHours <= 0 ? Infinity : neededHours / availableHours;
    return { resource: r, availableHours, neededHours, load };
  });

  const worst = loads.reduce<ResourceLoad | null>((w, l) => (l.load > (w?.load ?? 0) ? l : w), null);

  // Trim whole batches until everything fits: always from the resource that is most over, taking
  // from the dish that uses it and has been cut least so far. Dishes that don't use it are untouched.
  const fitBatches = new Map(batches);
  const usedMin = new Map(loads.map((l) => [l.resource.id, l.neededHours * 60]));
  for (let guard = 0; guard < 100_000; guard++) {
    const over = loads
      .filter((l) => (usedMin.get(l.resource.id) ?? 0) > l.availableHours * 60 + 1e-6)
      .sort((a, b) => (usedMin.get(b.resource.id)! / b.availableHours) - (usedMin.get(a.resource.id)! / a.availableHours))[0];
    if (!over) break;
    const r = over.resource.id;
    const share = (d: Dish) => (fitBatches.get(d.id) ?? 0) / Math.max(1, batches.get(d.id) ?? 0);
    const pick = dishes
      .filter((d) => (fitBatches.get(d.id) ?? 0) > 0 && per(d.id, r) > 0)
      .sort((a, b) => share(b) - share(a) || per(b.id, r) - per(a.id, r))[0];
    if (!pick) break;
    fitBatches.set(pick.id, (fitBatches.get(pick.id) ?? 0) - 1);
    for (const l of loads) usedMin.set(l.resource.id, (usedMin.get(l.resource.id) ?? 0) - per(pick.id, l.resource.id));
  }
  const leftMin = new Map(
    loads.map((l) => {
      const used = dishes.reduce((s, d) => s + (fitBatches.get(d.id) ?? 0) * per(d.id, l.resource.id), 0);
      return [l.resource.id, Math.max(0, l.availableHours * 60 - used)];
    }),
  );

  const dishResults: DishResult[] = dishes.map((d) => {
    const w = wanted.get(d.id) ?? 0;
    const b = batches.get(d.id) ?? 0;
    const fit = fitBatches.get(d.id) ?? 0;
    const canMake = fit >= b ? w : fit * d.batch_size;
    let extra = Infinity;
    for (const r of resources) {
      const m = per(d.id, r.id);
      if (m > 0) extra = Math.min(extra, Math.floor((leftMin.get(r.id) ?? 0) / m + 1e-9));
    }
    if (!Number.isFinite(extra)) extra = 0; // dish has no usage set up: we can't say
    return { dish: d, wanted: w, batches: b, canMake, roomForExtra: extra * d.batch_size };
  });

  const wantedTotal = dishResults.reduce((t, d) => t + d.wanted, 0);
  const fraction = wantedTotal > 0 ? dishResults.reduce((t, d) => t + d.canMake, 0) / wantedTotal : 1;
  return { resources: loads, dishes: dishResults, fraction, bottleneck: worst && worst.load > 0 ? worst : null };
}
