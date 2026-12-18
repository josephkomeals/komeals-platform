// Production calendar, browser side. Bundled as text and inlined by calendar.tsx.
// Ported from design/production-planner/prototype.html (viewCalendar / schedule), fed with real data.
// Time scale: minutes from Monday at the earliest start time; one day = earliest start to latest finish of anyone.
(function () {
  const D = JSON.parse(document.getElementById('cal-data').textContent);
  const app = document.getElementById('cal-app');
  const NDAYS = 7, MAXPART = 240; // a hands-on job longer than 4 h is split into parts
  const START = D.resources.length ? Math.floor(Math.min(...D.resources.map((r) => r.start)) / 60) : 7;
  const END = D.resources.length ? Math.max(START + 1, Math.ceil(Math.max(...D.resources.map((r) => r.start + r.hours * 60)) / 60)) : 16;
  const DAYLEN = (END - START) * 60;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const num = (x, dp = 1) => (isFinite(x) ? Number(x).toLocaleString('en-GB', { maximumFractionDigits: dp }) : '–');
  const hm = (m) => { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
  const pct = (x) => Math.round(x * 100) + '%';
  const clock = (t) => {
    const d = Math.floor(t / DAYLEN + 1e-9), m = Math.round(t - d * DAYLEN) + START * 60;
    const day = D.days[d] ? D.days[d].short : 'After ' + D.days[NDAYS - 1].short;
    return `${day} ${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  };
  const short = (no) => String(no).replace(/^MO-/, '').split(' ')[0];
  const nodes = D.nodes, dishes = D.dishes;
  const dishOf = {};
  for (const d of dishes) for (const id of d.nodes) dishOf[id] = d;
  const people = D.resources.filter((r) => r.kind === 'person');
  const machines = D.resources.filter((r) => r.kind === 'machine');
  const TYPES = [...new Set(machines.map((m) => m.type))];
  const isChill = (type) => /chill/i.test(type || '');
  const moves = D.moves || {};
  const plans = D.plans || {};
  const planOf = (id) => (plans[id] = plans[id] || { locked: false, changed: null, shift: 0, blocks: [], makeOn: null, notBefore: null });
  const isLocked = (id) => !!(plans[id] && plans[id].locked);
  // Day index of a YYYY-MM-DD date on this week (0 = Monday; negative = an earlier week).
  const dayIdx = (date) => Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(D.days[0].date + 'T12:00:00Z')) / 864e5);
  // Days shown: Monday to Friday, plus Saturday / Sunday when anyone works them.
  const shown = D.days.map((d, i) => i).filter((i) => i < 5 || D.resources.some((r) => r.days.includes(String(i + 1))));

  function schedule() {
    const busyOf = {};
    for (const r of D.resources) busyOf[r.name] = [];
    const blocks = [], byKey = {}, result = [], warnings = [];
    const slot = (r, ready, dur) => { let t = ready; for (const [a, b] of busyOf[r]) { if (t + dur <= a + 1e-6) break; if (b > t) t = b; } return t; };
    // Take back blocks booked after `mark` (used to re-plan steps that must start together).
    const unbook = (mark) => { for (const b of blocks.splice(mark)) { const a = busyOf[b.row], j = a.indexOf(b._iv); if (j >= 0) a.splice(j, 1); if (b.key && byKey[b.key] === b) delete byKey[b.key]; } };
    let syncFloor = null; // per batch: the earliest start, so steps with the same Order number start together
    const book = (r, start, dur, info) => {
      const iv = [start, start + dur]; busyOf[r].push(iv); busyOf[r].sort((x, y) => x[0] - y[0]);
      const b = { row: r, start, end: start + dur, ...info, _iv: iv }; blocks.push(b); if (b.key) byKey[b.key] = b; return b;
    };
    // Shift hours: each person / machine works from their start time for their hours, on their working days, except dated days off.
    for (const x of D.resources) for (let d = 0; d < NDAYS; d++) {
      const dayOff = (x.off || []).find((o) => o[0] === d);
      if (!x.days.includes(String(d + 1)) || dayOff) { book(x.name, d * DAYLEN, DAYLEN, { off: true, label: dayOff ? dayOff[1] : 'Day off' }); continue; }
      const a = Math.max(0, Math.min(DAYLEN, x.start - START * 60)), b = Math.max(a, Math.min(DAYLEN, a + x.hours * 60));
      if (a > 0) book(x.name, d * DAYLEN, a, { off: true, label: 'Starts later' });
      if (b < DAYLEN) book(x.name, d * DAYLEN + b, DAYLEN - b, { off: true, label: 'Finished' });
    }
    // Nothing is planned in the past on the current week.
    if (D.todayIdx > 0 && D.todayIdx < NDAYS) for (const x of D.resources) book(x.name, 0, D.todayIdx * DAYLEN, { off: true, past: true, label: 'Past' });
    const autoStaff = people.filter((p) => p.auto).map((p) => p.name);
    const load = (r) => busyOf[r].reduce((x, [a, b]) => x + b - a, 0);
    const best = (pool, ready, dur) => pool.reduce((a, r) => { const t = slot(r, ready, dur); return t < a.t - 1e-6 || (Math.abs(t - a.t) < 1e-6 && load(r) < load(a.r)) ? { r, t } : a; }, { r: null, t: Infinity });
    let pins = null, floor = 0; // per dish: its locked blocks, and its earliest start (Make on / Not before)
    const place = (pool, dur, info, prev) => {
      const pin = pins && pins[info.key];
      if (pin && busyOf[pin.r]) return book(pin.r, pin.s, dur, { ...info, locked: true, prev: prev.map((p) => p.key) });
      const ready = Math.max(floor, info.minStart || 0, ...prev.map((p) => p.end)); const mv = moves[info.key]; let r, t;
      if (mv && pool.includes(mv.row)) { r = mv.row; t = slot(r, Math.max(ready, mv.start), dur); info.moved = true; info.snapped = t > mv.start + 1; }
      else ({ r, t } = best(pool, ready, dur));
      return book(r, t, dur, { ...info, prev: prev.map((p) => p.key) });
    };
    const machinePool = (n, st) => {
      if (st.unit && busyOf[st.unit]) return [st.unit];
      return machines.filter((m) => m.type === st.type && (!n.kosher || !m.kosher || m.kosher === n.kosher)).map((m) => m.name);
    };
    // Each node (a Katana order) runs its steps in their shared order, batch by batch:
    // a batch moves on to the next step as soon as it is done, so the oven starts once the first batch is prepped,
    // and plating starts once the first batch of every part (rice, sauce…) is ready.
    const finished = {}; // node id → its batches: [{ deps: [blocks], frac: share of the order done once this batch is out }]
    const EPS = 1e-6;
    // Locked dishes go first, exactly where they were locked; the rest are planned around them, due soonest first.
    for (const d of [...dishes].sort((a, b) => isLocked(b.id) - isLocked(a.id) || a.dueIdx - b.dueIdx || a.id - b.id)) {
      const pl = plans[d.id] || {};
      pins = null; floor = 0;
      if (pl.locked) { pins = {}; for (const b of pl.blocks || []) pins[b.k] = { r: b.r, s: b.s - (pl.shift || 0) * DAYLEN }; }
      const fd = pl.makeOn || pl.notBefore;
      if (fd) floor = Math.max(0, Math.min(NDAYS, dayIdx(fd))) * DAYLEN;
      for (const id of d.nodes) {
        const n = nodes[id], isRoot = id === d.id, Q = n.qty > 0 ? n.qty : 1;
        const kidB = n.kids.map((k) => finished[k]).filter((x) => x && x.length);
        // Incoming batches: sized by the first machine's loads when tasks come before it, else by the parts' batches.
        const firstStep = n.seq.find((x) => x.kind === 'step');
        let cums;
        if (firstStep && n.seq[0].kind === 'task') { const c = Math.max(1, Math.ceil(Q / firstStep.cap - EPS)); cums = Array.from({ length: c }, (_, i) => Math.min((i + 1) * firstStep.cap, Q)); }
        else { const nb = Math.max(1, ...kidB.map((x) => x.length)); cums = Array.from({ length: nb }, (_, i) => ((i + 1) / nb) * Q); }
        let prev = cums.map((cum) => ({ cum, deps: kidB.map((x) => (x.find((o) => o.frac >= cum / Q - EPS) || x[x.length - 1]).deps).flat() }));
        const runStep = (x, ei) => {
          if (x.kind === 'task') {
            const pool = x.who && busyOf[x.who] ? [x.who] : autoStaff;
            if (!pool.length) { warnings.push(`No one is booked on the calendar for ${x.name} (${n.name}).`); return; }
            let before = 0;
            prev = prev.map((o, i) => {
              const q = o.cum - before; before = o.cum;
              const dur = (i === 0 ? x.setup : 0) + x.rate * (n.qty > 0 ? q : 0);
              if (!(dur > 0.5)) return o;
              const parts = Math.max(1, Math.ceil(dur / MAXPART - EPS));
              let deps = o.deps;
              for (let p = 0; p < parts; p++) {
                const lab = prev.length > 1 ? `${i + 1}/${prev.length}` : parts > 1 ? `part ${p + 1}/${parts}` : '';
                deps = [place(pool, dur / parts, { key: `${id}|e${ei}|${i}|${p}`, d, n, label: x.name, kind: isRoot ? 'final' : 'prep', qty: q, batch: lab, bi: p === 0 ? i : null, minStart: p === 0 && syncFloor ? syncFloor[i] : 0 }, deps)];
              }
              return { cum: o.cum, deps };
            });
          } else {
            const pool = machinePool(n, x);
            if (!pool.length) { warnings.push(`No ${x.type}${n.kosher ? ' (' + n.kosher + ')' : ''} in Teams & machines for ${n.name}.`); return; }
            if (!(n.qty > 0)) return;
            const cyc = Math.ceil(n.qty / x.cap - EPS), out = [], lab = isChill(x.type) ? 'Chill' : 'Cook';
            for (let c = 0; c < cyc; c++) {
              const need = Math.min((c + 1) * x.cap, n.qty), qty = Math.min(x.cap, n.qty - c * x.cap);
              const src = prev.find((o) => o.cum >= need - EPS) || prev[prev.length - 1];
              out.push({ cum: need, deps: [place(pool, x.min, { key: `${id}|e${ei}|${c}`, d, n, label: lab, kind: 'cook', qty, batch: `${c + 1}/${cyc}`, fill: qty / x.cap, mach: x.type, bi: c, minStart: syncFloor ? syncFloor[c] : 0 }, src.deps)] });
            }
            prev = out;
          }
        };
        // Steps with the same Order number run at the same time: each starts from the same batches,
        // and the next step waits for all of them (batch by batch).
        const merge = (outs) => {
          const cs = [...new Set(outs.flatMap((o) => o.map((b) => b.cum)))].sort((a, b) => a - b);
          return cs.map((cm) => ({ cum: cm, deps: outs.flatMap((o) => (o.find((b) => b.cum >= cm - EPS) || o[o.length - 1]).deps) }));
        };
        const groups = [];
        n.seq.forEach((x, ei) => { const g = groups[groups.length - 1]; if (g && x.rank != null && g[0][0].rank === x.rank) g.push([x, ei]); else groups.push([[x, ei]]); });
        for (const g of groups) {
          if (g.length === 1) { runStep(...g[0]); continue; }
          // Same Order number: each batch of every step starts at the same time. Plan them, and if their starts differ,
          // take them back and plan again from the latest start, until they line up.
          const gIn = prev; let floors = null, outs = [], mark = blocks.length;
          for (let it = 0; it < 8; it++) {
            mark = blocks.length; outs = []; const starts = [];
            for (const [x, ei] of g) { prev = gIn; const m0 = blocks.length; syncFloor = floors; runStep(x, ei); syncFloor = null; outs.push(prev);
              const st = []; for (const b of blocks.slice(m0)) if (b.bi != null) st[b.bi] = b.start; starts.push(st); }
            const nb = Math.max(0, ...starts.map((x) => x.length)); let ok = true; const nf = [];
            for (let i = 0; i < nb; i++) { const ss = starts.map((x) => x[i]).filter((v) => v != null); nf[i] = Math.max(...ss, 0); if (ss.some((v) => Math.abs(v - nf[i]) > 0.5)) ok = false; }
            if (ok || it === 7) break;
            unbook(mark); floors = nf;
          }
          for (const b of blocks.slice(mark)) if (b.bi != null) b.grp = `${id}|g${g[0][1]}|${b.bi}`;
          prev = merge(outs);
        }
        finished[id] = prev.map((o) => ({ frac: o.cum / Q, deps: o.deps }));
      }
      const mine = blocks.filter((b) => b.d === d);
      const finish = Math.max(0, ...mine.map((b) => b.end));
      const spill = !pl.locked && pl.makeOn && mine.length > 0 && finish > (dayIdx(pl.makeOn) + 1) * DAYLEN + 1e-6;
      if (spill) warnings.push(`${d.name} doesn’t all fit on ${D.days[dayIdx(pl.makeOn)] ? D.days[dayIdx(pl.makeOn)].short : pl.makeOn}, its Make on day. It runs on to ${clock(finish)}.`);
      result.push({ d, finish, hasWork: mine.length > 0, late: mine.length > 0 && finish > d.dueIdx * DAYLEN + 1e-6 });
    }
    return { blocks, byKey, result, warnings };
  }

  // ---- view state
  let zoom = 2, sel = null, focusDish = null, lines = true, toast = '', filter = 'all', lastTap = null;
  const FILTERS = [['all', 'All dishes'], ['open', 'Not locked'], ['locked', 'Locked'], ['off', 'Not on the planner']];
  const NEED13 = 'Locks and days can’t be saved until database update 0013 is applied (Settings → Database).';
  const itemLink = (n) => (n.itemId ? `<a href="/items/${n.itemId}#production" data-item="${n.itemId}" data-name="${esc(n.name)}">${esc(n.name)}</a>` : esc(n.name));
  const dayOpts = (cur) => {
    const opts = D.days.map((x) => [x.date, x.label]);
    if (cur && !opts.some((o) => o[0] === cur)) opts.unshift([cur, cur]);
    return `<option value="">Any day</option>` + opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  };
  let showOrders = (() => { try { return localStorage.getItem('cal_orders') === '1'; } catch { return false; } })();
  const ZOOMS = [1, 2, 4];

  function stepSummary(n) {
    const parts = n.seq
      .map((x) => {
        if (x.kind === 'task') { const m = x.setup + x.rate * n.qty; return m > 0.5 ? `${esc(x.name)} ${hm(m)}${x.who ? ' (' + esc(x.who) + ')' : ''}` : ''; }
        const c = n.qty > 0 ? Math.ceil(n.qty / x.cap - 1e-9) : 0, lastFill = c ? (n.qty - (c - 1) * x.cap) / x.cap : 0;
        return `${esc(x.unit || x.type)} ${c}× ${x.min} min${c && lastFill < 0.6 ? ` <span class="warn">last ${pct(lastFill)} full</span>` : ''}`;
      })
      ;
    let out = '';
    parts.forEach((p, i) => { if (!p) return; out += out ? (i > 0 && n.seq[i - 1].rank === n.seq[i].rank && n.seq[i].rank != null ? ' + ' : ' → ') + p : p; });
    return out;
  }

  function render() {
    const oldSc = app.querySelector('.calscroll'), frac = oldSc ? (oldSc.scrollLeft + oldSc.clientWidth / 2) / oldSc.scrollWidth : 0;
    const { blocks, byKey, result, warnings } = schedule();
    const dayW = 200 * zoom, W = dayW * shown.length;
    const col = (t) => { const d = Math.floor(t / DAYLEN + 1e-9); const i = shown.indexOf(d); return i < 0 ? null : i * dayW + ((t - d * DAYLEN) / DAYLEN) * dayW; };
    const typeOrder = (t) => { const i = ['iVario', 'iCombi', 'Blast chiller'].indexOf(t); return i < 0 ? 9 : i; };
    const rows = [
      { h: 'People' }, ...people.map((p) => ({ r: p.name, kind: 'staff', auto: p.auto })),
      { h: 'Machines' }, ...[...machines].sort((a, b) => typeOrder(a.type) - typeOrder(b.type) || a.name.localeCompare(b.name)).map((m) => ({ r: m.name, kind: 'm:' + m.type })),
    ];
    const busy = (r) => blocks.filter((b) => b.row === r && !b.off).reduce((t, b) => t + b.end - b.start, 0);
    const late = result.filter((r) => r.late);
    // split a block where it crosses into another day
    const seg = (b) => { const out = []; let s = b.start; while (s < b.end - 1e-6) { const e = Math.min(b.end, (Math.floor(s / DAYLEN + 1e-9) + 1) * DAYLEN); out.push([s, e]); s = e; } return out; };
    const sb = sel && byKey[sel];
    const focus = sb ? sb.d.id : focusDish;
    const nMoved = Object.keys(moves).length;
    const staffBusy = people.filter((p) => p.auto).map((p) => [p.name, busy(p.name)]).sort((a, b) => b[1] - a[1])[0];
    const overflow = blocks.filter((b) => !b.off && b.end > NDAYS * DAYLEN + 1e-6).length;
    const shows = (r) => filter === 'all' || (filter === 'open' ? !isLocked(r.d.id) : filter === 'locked' ? isLocked(r.d.id) : !r.hasWork);
    const hidden = (id) => (filter === 'open' && isLocked(id)) || (filter === 'locked' && !isLocked(id));
    const changed = dishes.filter((d) => plans[d.id] && plans[d.id].locked && plans[d.id].changed);
    const ordHtml = ({ d, finish, late, hasWork }) => {
      const pl = plans[d.id] || {}, lk = !!pl.locked;
      return `<div class="ord ${focusDish === d.id ? 'on' : ''} ${lk ? 'locked' : ''}" style="--c:${d.colour}">
            <div class="ord-h" data-dish="${d.id}" title="Click to pick out this dish on the calendar">
              <div class="ord-t"><b>${esc(d.name)}</b>${D.canEdit ? `<button class="lockb ${lk ? 'on' : ''}" data-lock="${d.id}" title="${lk ? 'Locked: click to unlock' : 'Lock this dish where it is'}">${lk ? '🔒 Locked' : '🔓 Lock'}</button>` : lk ? '<span class="lockb on">🔒 Locked</span>' : ''}</div>
              <span class="small">${esc(d.order_no)} · ${num(d.qty, 2)} ${esc(d.uom)} · due ${esc(d.dueLabel)}</span>
              ${hasWork ? `<span class="pill ${late ? 'red' : 'green'}">${late ? 'Late: ready ' + clock(finish) : 'Ready ' + clock(finish)}</span>` : '<span class="pill">No times yet</span>'}
              ${pl.changed ? `<span class="pill red">Changed since locked</span><span class="small">${esc(pl.changed)}</span>` : ''}
              ${D.canEdit && !lk ? `<div class="pdays"><label>Make on <select data-days="${d.id}" data-f="makeOn">${dayOpts(pl.makeOn)}</select></label><label>Not before <select data-days="${d.id}" data-f="notBefore">${dayOpts(pl.notBefore)}</select></label></div>`
                : pl.makeOn || pl.notBefore ? `<span class="small">${pl.makeOn ? 'Make on ' + esc(pl.makeOn) : ''}${pl.notBefore ? ' Not before ' + esc(pl.notBefore) : ''}</span>` : ''}
            </div>
            <ol class="seq">${d.nodes.map((id) => { const n = nodes[id]; const sum = stepSummary(n);
              return `<li class="mo ${id === d.id ? 'fin' : ''}"><span class="no">${esc(short(n.order_no))}</span><div><div>${itemLink(n)}</div><div class="small">${num(n.qty, 2)} ${esc(n.uom)} · ${sum || '<span class="warn">no times yet</span>'}${n.source === 'katana' ? ' · <span title="No Production info on this item yet, so Katana\'s job times are used">Katana times</span>' : ''}</div></div></li>`; }).join('')}</ol>
          </div>`;
    };
    const offHtml = (D.offPlan || []).map((o) => `<div class="ord" style="--c:#9aa3b5"><div class="ord-h"><b style="color:var(--ink)">${itemLink(o)}</b><span class="small">${esc(o.order_no)} · ${num(o.qty, 2)} ${esc(o.uom)}</span><span class="pill orange">${esc(o.why)}</span></div></div>`).join('');

    app.innerHTML = `
    <div class="pc">
      <div class="tiles">
        <div class="card tile"><div class="k">Dishes due ${esc(D.days[0].label)} – ${esc(D.days[6].label)} and next Monday</div><div class="v">${dishes.length}</div><div class="d">${dishes.reduce((t, d) => t + d.nodes.length - 1, 0)} sub-recipe orders from Katana</div></div>
        <div class="card tile"><div class="k">Deliveries</div><div class="v"><span class="pill ${late.length ? 'red' : 'green'}" style="font-size:16px">${late.length ? late.length + ' late' : 'All on time'}</span></div><div class="d">${late.length ? late.map((r) => esc(r.d.name)).join(', ') : 'Everything ready by the end of the day before'}</div></div>
        <div class="card tile"><div class="k">Busiest person</div><div class="v">${staffBusy ? esc(staffBusy[0]) + ' <span style="font-size:14px;color:var(--muted)">' + hm(staffBusy[1]) + '</span>' : '–'}</div><div class="d">booked this week</div></div>
      </div>
      <div class="calbar">
        <span class="segb">${ZOOMS.map((z) => `<button class="${zoom === z ? 'on' : ''}" data-zoom="${z}">${z === 1 ? 'Small' : z === 2 ? 'Medium' : 'Large'}</button>`).join('')}</span>
        <button class="btn ghost small ${showOrders ? 'pressed' : ''}" id="orders">${showOrders ? 'Hide orders list' : 'Show orders list'}</button>
        <button class="btn ghost small ${lines ? 'pressed' : ''}" id="lines">${lines ? 'Order lines on' : 'Order lines off'}</button>
        ${nMoved && D.canEdit ? `<button class="btn ghost small" id="resetMoves">Undo ${nMoved} hand move${nMoved > 1 ? 's' : ''}</button>` : ''}
        ${dishes.map((d) => `<button class="chip ${focusDish === d.id ? 'on' : ''}" data-dish="${d.id}" style="--c:${d.colour}"><i></i>${esc(d.name)}</button>`).join('')}
      </div>
      ${toast ? `<p class="msg">${esc(toast)}</p>` : ''}
      ${!D.movesReady && D.canEdit ? '<p class="msg">Hand moves won’t be saved until database update 0010 is applied (Settings → Database).</p>' : ''}
      ${(D.gone || []).map((g) => `<p class="msg">🔒 ${esc(g.name)} is locked but no longer open in Katana (finished or cancelled). ${D.canEdit ? `<button class="link" data-gone="${g.id}">Remove the lock</button>` : ''}</p>`).join('')}
      ${changed.length ? `<p class="msg">Changed in Katana since locked: ${changed.map((d) => esc(d.name)).join(', ')}. They stay where they were locked; unlock to re-plan.</p>` : ''}
      ${warnings.length ? `<p class="msg">${[...new Set(warnings)].map(esc).join('<br>')}</p>` : ''}
      ${overflow ? `<p class="msg">${overflow} block${overflow > 1 ? 's don’t' : ' doesn’t'} fit in this week. They’re listed as late.</p>` : ''}
      ${!dishes.length ? '<p class="msg">No open make orders are due this week.</p>' : ''}
      <div class="calwrap ${showOrders ? '' : 'noorders'}">
        ${!showOrders ? '' : `<aside class="card orders">
          <div class="card-h"><b style="font-weight:500;flex:1">Orders from Katana</b><select id="filt" class="filt">${FILTERS.map(([v, l]) => `<option value="${v}" ${filter === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          ${!D.dishesReady && D.canEdit ? `<p class="note">${NEED13}</p>` : ''}
          ${result.filter(shows).map(ordHtml).join('') || (filter === 'off' ? '' : '<p class="note">No dishes match.</p>')}
          ${filter === 'off' || filter === 'all' ? (offHtml ? `<div class="offh">Not on the planner: no due date or overdue (${D.offPlan.length})</div>${offHtml}` : filter === 'off' && !result.some((r) => !r.hasWork) ? '<p class="note">Every open order is on the planner.</p>' : '') : ''}
          <p class="note">Click a dish to pick it out on the calendar. Click an item name, or double-click a block, to open its Production settings. Locked dishes stay exactly where they are and everything else is planned around them.</p>
        </aside>`}
        <section class="card cal">
          ${sb ? `<div class="calinfo" style="--c:${sb.d.colour}"><b>${esc(sb.d.name)}</b> · ${esc(sb.n.name)} (${esc(sb.n.order_no)}) · ${esc(sb.label)}${sb.batch ? ' ' + sb.batch : ''} · ${num(sb.qty, 2)} ${esc(sb.n.uom)}${sb.fill != null && sb.fill < 0.999 ? ` <span class="warn">${pct(sb.fill)} full</span>` : ''} · ${esc(sb.row)} · ${clock(sb.start)} to ${clock(sb.end)}${sb.moved ? ' · moved by hand' : ''}${sb.locked ? ' · locked' : ''}${sb.grp ? ' · starts with ' + blocks.filter((x) => x.grp === sb.grp && x !== sb).map((x) => esc(x.label) + ' (' + esc(x.row) + ')').join(', ') : ''}${sb.n.itemId ? ` · <button class="link" data-item="${sb.n.itemId}" data-name="${esc(sb.n.name)}">Production settings</button>` : ''} <button class="link" id="closeSel">Close</button></div>`
            : `<div class="calinfo muted">Tap a block to see its order of work, double-tap it to open its Production settings. Tap a dish above to pick it out.${D.canEdit ? ' Drag a block to another time, person or machine.' : ''}</div>`}
          <div class="calscroll"><div class="calgrid" style="width:${W + 150}px">
            <div class="calhead"><div class="lab0">Week of ${esc(D.days[0].label)}</div>${shown.map((i) => { const due = dishes.filter((d) => d.dueIdx === i); return `<div class="dayh ${due.length ? 'due' : ''} ${i === D.todayIdx ? 'today' : ''}" style="width:${dayW}px"><b>${esc(D.days[i].label)}${due.length ? ' · ' + due.length + ' due' : ''}</b>${due.length ? (() => { const nl = due.filter((d) => isLocked(d.id)).length; return D.canEdit ? `<button class="daylock ${nl === due.length ? 'on' : ''}" data-lockday="${i}" title="${nl === due.length ? 'Unlock every dish due this day' : 'Lock every dish due this day'}">🔒 ${nl}/${due.length}</button>` : `<span class="daylock ${nl === due.length ? 'on' : ''}">🔒 ${nl}/${due.length}</span>`; })() : ''}<div class="ticks">${Array.from({ length: END - START }, (_, k) => START + k).filter((h) => zoom > 1 || (h - START) % 2 === 0).map((h) => `<span style="left:${((h - START) / (END - START)) * 100}%">${h > 12 ? h - 12 : h}</span>`).join('')}</div></div>`; }).join('')}</div>
            ${rows.map((r) => r.h ? `<div class="calsec">${r.h}</div>` : `<div class="calrow" data-row="${esc(r.r)}" data-kind="${esc(r.kind)}"><div class="lab0"><b>${esc(r.r)}</b><span class="small">${r.kind === 'staff' && !r.auto && !busy(r.r) ? 'not auto-booked' : busy(r.r) ? hm(busy(r.r)) + ' booked' : 'free'}</span></div>
              <div class="lane" style="width:${W}px;--dw:${dayW}px">${blocks.map((b) => {
                if (b.row !== r.r) return '';
                if (b.off) return seg(b).map(([s, e]) => { const x = col(s); return x === null ? '' : `<div class="offblk" style="left:${x}px;width:${((e - s) / DAYLEN) * dayW}px">${((e - s) / DAYLEN) * dayW > 70 && !b.past ? esc(b.label) : ''}</div>`; }).join('');
                return seg(b).map(([s, e], si) => { const x = col(s); if (x === null) return ''; const w = Math.max(6, ((e - s) / DAYLEN) * dayW - 2);
                  const t1 = (b.locked ? '🔒 ' : '') + b.label + (b.batch ? ' ' + b.batch : ''), t2 = b.kind === 'final' ? b.d.name : b.n.name;
                  return `<div class="blk ${b.kind} ${sel === b.key ? 'sel' : ''} ${(focus && focus !== b.d.id) || hidden(b.d.id) ? 'dim' : ''} ${b.moved ? 'moved' : ''} ${b.locked ? 'locked' : ''}" data-k="${esc(b.key)}" data-seg="${si}" style="left:${x + 1}px;width:${w}px;--c:${b.d.colour}" title="${esc(b.d.name + ' · ' + b.n.name + ' · ' + t1 + ' · ' + clock(b.start) + '–' + clock(b.end))}">
                    ${w > 120 || (w > 26 && w <= 46) ? `<span class="no">${esc(short(b.n.order_no))}</span>` : ''}${w > 46 ? `<span class="tx"><b>${esc(t1)}</b><span>${esc(t2)}</span></span>` : ''}</div>`; }).join('');
              }).join('')}</div></div>`).join('')}
            <svg class="links" id="links" width="${W + 150}" height="10"></svg>
          </div></div>
        </section>
      </div>
      <p class="note">Rules: each person and machine works from their start time for their hours, and nothing is booked on their days off (Teams &amp; machines). Dishes due soonest are planned first, and everything aims to be ready by the end of the day before delivery. A step can’t start before the step it depends on has finished, so a block dragged too early snaps to the first time it can start. This plan is a sandbox: it doesn’t change Katana.</p>
    </div>`;

    const sc = app.querySelector('.calscroll'); if (sc && oldSc) sc.scrollLeft = frac * sc.scrollWidth - sc.clientWidth / 2;
    const grid = app.querySelector('.calgrid'), svg = document.getElementById('links');
    if (!grid) return;
    // order lines from each step to the next
    svg.setAttribute('height', grid.scrollHeight);
    if (lines) {
      const g = grid.getBoundingClientRect();
      const pos = (k, end) => { const els = [...grid.querySelectorAll(`.blk[data-k="${CSS.escape(k)}"]`)]; if (!els.length) return null; const r = (end ? els[els.length - 1] : els[0]).getBoundingClientRect(); return { x: (end ? r.right : r.left) - g.left, y: r.top + r.height / 2 - g.top }; };
      const chain = new Set();
      if (sb) {
        const up = (k) => { if (chain.has(k)) return; chain.add(k); (byKey[k]?.prev || []).forEach(up); }; up(sb.key);
        const kids = {}; blocks.forEach((x) => (x.prev || []).forEach((pk) => (kids[pk] = kids[pk] || []).push(x.key)));
        const down = (k) => (kids[k] || []).forEach((c) => { if (!chain.has(c)) { chain.add(c); down(c); } }); down(sb.key);
        if (sb.grp) blocks.forEach((x) => { if (x.grp === sb.grp) chain.add(x.key); });
      }
      let out = '';
      for (const b of blocks) {
        if (b.off || !b.prev || !b.prev.length) continue;
        if (sb ? !chain.has(b.key) : !focusDish || b.d.id !== focusDish) continue;
        for (const pk of b.prev) {
          if (sb && !chain.has(pk)) continue;
          const a = pos(pk, true), z = pos(b.key, false); if (!a || !z) continue; const mx = Math.max(24, Math.abs(z.x - a.x) / 2);
          out += `<path d="M${a.x} ${a.y} C${a.x + mx} ${a.y},${z.x - mx} ${z.y},${z.x} ${z.y}" stroke="${b.d.colour}" marker-end="url(#ah)"/>`;
        }
      }
      // Steps with the same Order number: a solid line joins the batches that start together.
      const grps = {};
      for (const b of blocks) if (b.grp && (sb ? chain.has(b.key) : focusDish && b.d.id === focusDish)) (grps[b.grp] = grps[b.grp] || []).push(b);
      for (const k in grps) {
        const ps = grps[k].map((b) => pos(b.key, false)).filter(Boolean).sort((a, z) => a.y - z.y);
        for (let i = 1; i < ps.length; i++) out += `<path class="sync" d="M${ps[i - 1].x + 4} ${ps[i - 1].y} L${ps[i].x + 4} ${ps[i].y}" stroke="${grps[k][0].d.colour}"/><circle cx="${ps[i - 1].x + 4}" cy="${ps[i - 1].y}" r="3.5" fill="${grps[k][0].d.colour}"/><circle cx="${ps[i].x + 4}" cy="${ps[i].y}" r="3.5" fill="${grps[k][0].d.colour}"/>`;
      }
      svg.innerHTML = `<defs><marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="context-stroke"/></marker></defs>${out}`;
    } else svg.innerHTML = '';

    // drag and drop (office staff only)
    let drag = null;
    grid.onpointerdown = (e) => {
      const el = e.target.closest('.blk'); if (!el || e.button > 0) return;
      const b = byKey[el.dataset.k];
      drag = { b, x0: e.clientX, y0: e.clientY, moved: false, segs: [...grid.querySelectorAll(`.blk[data-k="${CSS.escape(b.key)}"]`)] };
      el.setPointerCapture(e.pointerId);
    };
    grid.onpointermove = (e) => {
      if (!drag || !D.canEdit || drag.b.locked) return; const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return; drag.moved = true;
      drag.segs.forEach((s) => { s.classList.add('dragging'); s.style.transform = `translate(${dx}px,${dy}px)`; });
    };
    grid.onpointerup = async (e) => {
      if (!drag) return; const { b, moved, segs } = drag; drag = null;
      if (!moved) {
        const now = Date.now();
        if (lastTap && lastTap.k === b.key && now - lastTap.t < 450) { lastTap = null; sel = b.key; render(); openItem(b.n.itemId, b.n.name); return; }
        lastTap = { k: b.key, t: now };
        sel = sel === b.key ? null : b.key; toast = b.locked && D.canEdit ? `${b.d.name} is locked. Unlock it in the orders list to move its blocks.` : ''; render(); return;
      }
      segs.forEach((s) => (s.style.visibility = 'hidden')); const under = document.elementFromPoint(e.clientX, e.clientY); segs.forEach((s) => (s.style.visibility = ''));
      const row = under && under.closest('.calrow'); if (!row) { render(); return; }
      const lane = row.querySelector('.lane').getBoundingClientRect(), left = segs[0].getBoundingClientRect().left - lane.left;
      const di = Math.max(0, Math.min(shown.length - 1, Math.floor(left / dayW))), within = Math.max(0, left - di * dayW) / dayW;
      const t = Math.round((shown[di] * DAYLEN + within * DAYLEN) / 5) * 5;
      const need = b.kind === 'cook' ? 'm:' + b.mach : 'staff';
      if (row.dataset.kind !== need) { toast = b.kind === 'cook' ? `${b.label} for ${b.n.name} can only go on a ${b.mach} row.` : 'People’s jobs can only go on a person’s row.'; render(); return; }
      moves[b.key] = { row: row.dataset.row, start: t }; sel = b.key;
      const after = schedule().byKey[b.key];
      toast = after && after.snapped ? `${b.label}${b.batch ? ' ' + b.batch : ''} can’t start before the step before it is done, so it starts at ${clock(after.start)}.` : '';
      render();
      if (D.movesReady) {
        const r = await fetch('/production/calendar/moves', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ week: D.week, key: b.key, row: row.dataset.row, start: t }) }).then((x) => x.json()).catch(() => ({ ok: false, error: 'Couldn’t save the move. Check your connection.' }));
        if (!r.ok) { toast = r.error; render(); }
      }
    };
  }

  async function saveDishes(items) {
    const r = await fetch('/production/calendar/dishes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ week: D.week, items }) })
      .then((x) => x.json()).catch(() => ({ ok: false, error: 'Couldn’t save. Check your connection.' }));
    if (!r.ok) { toast = r.error; render(); }
    return r.ok;
  }
  function lockDishes(ids, lock) {
    if (!D.dishesReady) { toast = NEED13; render(); return; }
    const { blocks } = schedule();
    const items = ids.map((id) => {
      const d = dishes.find((x) => x.id === id), pl = planOf(id);
      if (lock) {
        pl.blocks = blocks.filter((b) => !b.off && b.d.id === id).map((b) => ({ k: b.key, r: b.row, s: b.start, e: b.end }));
        Object.assign(pl, { locked: true, shift: 0, changed: null });
        return { id, action: 'lock', name: d.name, qty: d.qty, blocks: pl.blocks };
      }
      Object.assign(pl, { locked: false, blocks: [], changed: null });
      return { id, action: 'unlock', name: d.name };
    });
    toast = ''; render(); saveDishes(items);
  }
  function openItem(itemId, name) {
    if (!itemId) { toast = `${name} isn’t in Items yet, so it has no Production settings to open.`; render(); return; }
    const ov = document.createElement('div'); ov.className = 'pop';
    ov.innerHTML = `<div class="pop-box"><div class="pop-h"><b>${esc(name)}</b><span style="flex:1"></span><a class="link" href="/items/${itemId}" target="_blank">Open full item page</a><button class="btn ghost small" data-close>Close</button></div><iframe src="/items/${itemId}?edit=production"></iframe></div>`;
    document.body.appendChild(ov);
    const fr = ov.querySelector('iframe'); let saved = false;
    const close = () => { ov.remove(); document.removeEventListener('keydown', esc_); if (saved) location.reload(); };
    const esc_ = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc_);
    ov.onclick = (e) => { if (e.target === ov || e.target.closest('[data-close]')) close(); };
    fr.onload = () => {
      let doc, url; try { doc = fr.contentDocument; url = new URL(fr.contentWindow.location.href); } catch { return; }
      // Saved: the item page comes back with a message and no form, so close and re-plan with the new settings.
      if (url.searchParams.get('msg') && !url.searchParams.get('edit')) { saved = true; close(); return; }
      const sec = doc.getElementById('production') && doc.getElementById('production').closest('section'); if (!sec) return;
      const wrap = doc.createElement('div'); wrap.style.padding = '14px';
      wrap.append(...doc.querySelectorAll('p.msg:not(.ok)'), sec);
      doc.body.replaceChildren(wrap); doc.body.style.display = 'block'; doc.body.style.background = '#fff';
      doc.querySelectorAll('a[href]').forEach((a) => { if (!/#production$/.test(a.getAttribute('href')) && !a.getAttribute('href').startsWith('?')) a.target = '_blank'; });
    };
  }

  app.onclick = async (e) => {
    const t = e.target;
    const it = t.closest('[data-item]'), lk = t.closest('[data-lock]'), ld = t.closest('[data-lockday]'), gone = t.closest('[data-gone]');
    if (it) { e.preventDefault(); openItem(+it.dataset.item, it.dataset.name); return; }
    if (lk) { const id = +lk.dataset.lock; lockDishes([id], !isLocked(id)); return; }
    if (ld) {
      const due = dishes.filter((d) => d.dueIdx === +ld.dataset.lockday), all = due.every((d) => isLocked(d.id));
      if (all && !confirm(`Unlock all ${due.length} dish${due.length > 1 ? 'es' : ''} due ${D.days[+ld.dataset.lockday].label}? They’ll be re-planned.`)) return;
      lockDishes(due.filter((d) => isLocked(d.id) === all).map((d) => d.id), !all); return;
    }
    if (gone) { const id = +gone.dataset.gone; if (await saveDishes([{ id, action: 'unlock' }])) { D.gone = D.gone.filter((g) => g.id !== id); render(); } return; }
    if (t.closest('select')) return;
    const c = t.closest('[data-dish]'), z = t.closest('[data-zoom]');
    if (c) { focusDish = focusDish === +c.dataset.dish ? null : +c.dataset.dish; sel = null; render(); }
    else if (z) { zoom = +z.dataset.zoom; render(); }
    else if (t.id === 'lines') { lines = !lines; render(); }
    else if (t.id === 'orders') { showOrders = !showOrders; try { localStorage.setItem('cal_orders', showOrders ? '1' : '0'); } catch {} render(); }
    else if (t.id === 'closeSel') { sel = null; render(); }
    else if (t.id === 'resetMoves') {
      if (!confirm('Put every hand-moved block back where the plan puts it? Locked dishes stay where they are.')) return;
      for (const k in moves) delete moves[k]; toast = ''; render();
      if (D.movesReady) await fetch('/production/calendar/moves', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ week: D.week, reset: true }) });
    }
  };
  app.onchange = async (e) => {
    const t = e.target;
    if (t.id === 'filt') { filter = t.value; render(); return; }
    if (t.dataset.days) {
      if (!D.dishesReady) { toast = NEED13; render(); return; }
      const id = +t.dataset.days, pl = planOf(id), d = dishes.find((x) => x.id === id);
      pl[t.dataset.f] = t.value || null;
      toast = ''; render();
      await saveDishes([{ id, action: 'days', name: d.name, makeOn: pl.makeOn, notBefore: pl.notBefore }]);
    }
  };

  const css = document.createElement('style');
  css.textContent = `
.pc{padding:16px 20px 24px;display:flex;flex-direction:column;gap:12px}
.pc .tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.pc .tile{padding:12px 16px}.pc .tile .k{color:var(--muted);font-size:12.5px}.pc .tile .v{font-size:20px;font-weight:500;margin-top:4px}.pc .tile .d{color:var(--muted);font-size:12.5px;margin-top:4px}
.calbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.segb{display:inline-flex;border:1px solid var(--field);border-radius:6px;overflow:hidden}
.segb button{height:28px;padding:0 10px;border:0;background:#fff;color:var(--ink);font:inherit;font-size:12.5px;cursor:pointer}
.segb button.on{background:var(--blue);color:#fff}
.btn.pressed{background:var(--blue-soft);color:var(--blue-dark);border-color:var(--blue)}
.chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--field);background:#fff;color:var(--ink);font:inherit;font-size:12.5px;cursor:pointer}
.chip i{width:10px;height:10px;border-radius:3px;background:var(--c)}
.chip.on{border-color:var(--c);box-shadow:inset 0 0 0 1px var(--c);font-weight:600}
.pc .msg{margin:0}
.calwrap{display:grid;grid-template-columns:300px minmax(0,1fr);gap:12px;align-items:start}
.calwrap.noorders{grid-template-columns:minmax(0,1fr)}
.orders{max-height:calc(100vh - 140px);overflow:auto;position:sticky;top:60px}
.ord{border-top:1px solid var(--line);padding:10px 14px;border-left:4px solid var(--c)}
.ord-h{display:flex;flex-direction:column;gap:3px;margin-bottom:6px}
.ord-h b{color:var(--c);font-size:14px;font-weight:600}.ord-h .pill{align-self:flex-start}
.seq{list-style:none;margin:0;padding:0}
.seq .mo{display:flex;gap:8px;align-items:flex-start;padding:6px 8px;border:1px solid color-mix(in srgb,var(--c) 45%,var(--line));border-radius:6px;margin-top:5px;background:color-mix(in srgb,var(--c) 6%,#fff);font-size:12.5px}
.seq .mo.fin{background:color-mix(in srgb,var(--c) 20%,#fff)}
.seq .mo .no{font-size:11px;font-weight:600;background:#fff;border:1px solid var(--line);border-radius:4px;padding:1px 5px;white-space:nowrap}
.small{font-size:12px;color:var(--muted)}
.warn{color:var(--orange);font-weight:600}
.note{color:var(--muted);font-size:12.5px;padding:10px 14px;margin:0}
.cal{overflow:hidden}
.calinfo{padding:9px 14px;border-bottom:1px solid var(--line);font-size:12.5px;border-left:4px solid var(--c,transparent);min-height:38px}
.calinfo.muted{color:var(--muted)}
.link{background:none;border:0;padding:0;color:var(--blue);font:inherit;font-size:12.5px;cursor:pointer;text-decoration:underline}
.calscroll{overflow-x:auto}
.calgrid{position:relative}
.calhead,.calrow{display:flex}
.lab0{flex:0 0 150px;width:150px;padding:6px 12px;position:sticky;left:0;background:#fff;z-index:2;border-right:1px solid var(--line);display:flex;flex-direction:column;justify-content:center}
.calhead .lab0{color:var(--muted);font-size:12.5px}
.dayh{border-right:1px solid var(--line);padding:6px 0 0 6px;font-size:12.5px}
.dayh.due b{color:var(--red)}.dayh.today{background:var(--blue-soft)}
.ticks{position:relative;height:18px;font-size:11px;color:var(--muted)}
.ticks span{position:absolute;top:2px}
.calsec{padding:5px 12px;background:#f3f4f8;font-size:12px;font-weight:600;color:var(--muted);position:sticky;left:0;text-transform:uppercase;letter-spacing:.03em}
.calrow{border-top:1px solid #eef0f5;height:56px}
.lane{position:relative;background-image:repeating-linear-gradient(90deg,transparent 0 calc(var(--dw) - 1px),var(--line) calc(var(--dw) - 1px) var(--dw))}
.blk{position:absolute;top:6px;height:44px;border-radius:5px;border:2px solid var(--c);background:color-mix(in srgb,var(--c) 14%,#fff);color:var(--ink);font-size:12px;display:flex;align-items:center;gap:5px;padding:0 5px;overflow:hidden;white-space:nowrap;cursor:grab;touch-action:none;user-select:none}
.blk.cook{background:color-mix(in srgb,var(--c) 32%,#fff)}
.blk.final{background:var(--c);color:#fff}
.blk .no{flex:none;font-size:11px;font-weight:700;background:#fff;color:var(--ink);border-radius:3px;padding:0 4px}
.blk .tx{display:flex;flex-direction:column;line-height:1.15;min-width:0;overflow:hidden}
.blk .tx b,.blk .tx span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.blk .tx span{font-size:11px;opacity:.85}
.blk.moved::after{content:"";position:absolute;right:3px;top:3px;width:6px;height:6px;border-radius:50%;background:var(--ink)}
.blk.final.moved::after{background:#fff}
.blk.dragging{opacity:.85;z-index:5;cursor:grabbing;box-shadow:0 6px 16px rgba(0,0,0,.25)}
.blk.sel{outline:3px solid var(--ink);outline-offset:1px;z-index:1}
.blk.dim{opacity:.18}
.offblk{position:absolute;top:0;bottom:0;background:repeating-linear-gradient(135deg,#eef0f5 0 6px,transparent 6px 12px);color:var(--muted);font-size:11.5px;display:flex;align-items:center;justify-content:center}
.ord.on{background:color-mix(in srgb,var(--c) 8%,#fff)}
.ord-h[data-dish]{cursor:pointer}
.ord-t{display:flex;align-items:center;gap:8px}.ord-t b{flex:1}
.lockb{flex:none;height:24px;padding:0 8px;border:1px solid var(--field);border-radius:5px;background:#fff;font:inherit;font-size:12px;cursor:pointer;color:var(--ink)}
.lockb.on{background:var(--green-soft,#e7f6ec);border-color:var(--green,#2e9d57);color:var(--green-dark,#1f6f3d);font-weight:600}
.pdays{display:flex;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--muted)}
.pdays select,.filt{height:26px;font:inherit;font-size:12px;border:1px solid var(--field);border-radius:5px;background:#fff;margin-left:4px}
.offh{padding:8px 14px;background:#f3f4f8;font-size:12px;font-weight:600;color:var(--muted);border-top:1px solid var(--line)}
.daylock{margin-left:6px;height:20px;padding:0 6px;border:1px solid var(--field);border-radius:4px;background:#fff;font:inherit;font-size:11px;cursor:pointer;color:var(--ink)}
.daylock.on{background:var(--green-soft,#e7f6ec);border-color:var(--green,#2e9d57)}
.blk.locked{cursor:default;border-style:double;border-width:3px}
.pop{position:fixed;inset:0;background:rgba(20,25,40,.45);z-index:100;display:flex;align-items:center;justify-content:center;padding:24px}
.pop-box{background:#fff;border-radius:8px;width:min(1000px,100%);height:min(86vh,900px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.3)}
.pop-h{display:flex;align-items:center;gap:12px;padding:10px 14px;border-bottom:1px solid var(--line)}
.pop iframe{flex:1;border:0;width:100%}
.links{position:absolute;left:0;top:0;pointer-events:none;overflow:visible}
.links path{fill:none;stroke-width:1.6;stroke-dasharray:5 4;opacity:.9}
.links path.sync{stroke-width:2.5;stroke-dasharray:none;opacity:1}
@media (max-width:1100px){.calwrap{grid-template-columns:minmax(0,1fr)}.calwrap.noorders{grid-template-columns:minmax(0,1fr)}
.orders{max-height:none;position:static}.pc .tiles{grid-template-columns:1fr}}
`;
  document.head.appendChild(css);
  render();
})();
