// Zoho Inventory style shell: dark top bar with search, light sidebar with icons, white page, Zoho blue.

import type { Child } from 'hono/jsx';
import type { User } from './types';

const css = `
:root{--bg:#fff;--page:#f9f9fb;--ink:#21263c;--muted:#6c718a;--line:#ebeaf2;--field:#d7d5e2;--blue:#408dfb;--blue-dark:#1d6ef3;--blue-soft:#eaf2fe;
--green:#1a8a4a;--green-soft:#e3f5ea;--orange:#b25c00;--orange-soft:#fff1de;--red:#d1372e;--red-soft:#fde8e7;--top:#21263c;--side:#f7f7fa;--side-hover:#ececf3}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:var(--bg);font-family:Inter,"Segoe UI",system-ui,sans-serif;color:var(--ink);font-size:13.5px}
a{color:var(--blue);text-decoration:none}a:hover{color:var(--blue-dark);text-decoration:underline}
.topbar{height:48px;background:var(--top);display:flex;align-items:center;gap:14px;padding:0 16px;color:#fff;position:sticky;top:0;z-index:10}
.topbar .logo{width:190px;display:flex;align-items:center;gap:10px;font-size:17px;font-weight:500;color:#fff}
.topbar .logo svg{opacity:.9}
.topbar form{flex:0 1 300px}
.topbar input{width:100%;height:32px;background:#2e3450;border:1px solid #444b6a;color:#fff;border-radius:6px;padding:0 12px}
.topbar input::placeholder{color:#a3a9c2}
.topbar .grow{flex:1}
.topbar .who{color:#d6d9e6;font-size:13px}
.topbar .btn.ghost{background:transparent;color:#fff;border-color:#4b5272}.topbar .btn.ghost:hover{background:#2e3450}
.env{font-size:12px;padding:3px 9px;border-radius:4px;background:#fdf0dc;color:#8a4b00}
.avatar{width:30px;height:30px;border-radius:50%;background:#d9e7fe;color:#1d4fa8;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600}
.app{display:flex;min-height:calc(100vh - 48px)}
.side{flex:0 0 220px;background:var(--side);border-right:1px solid var(--line);padding:12px 10px;display:flex;flex-direction:column;gap:2px}
.nav{display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:6px;color:var(--ink);text-decoration:none}
.nav svg{flex:0 0 18px;color:#4d5370}
.nav:hover{background:var(--side-hover);color:var(--ink);text-decoration:none}
.nav.on,.nav.on:hover{background:var(--blue);color:#fff}.nav.on svg{color:#fff}
.nav.soon{color:#a0a4b8}.nav.soon svg{color:#c3c6d4}.nav.soon:hover{background:transparent;color:#a0a4b8;cursor:default}
.nav small{font-size:11px;margin-left:auto}
.section{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.04em;padding:16px 12px 6px}
main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;background:var(--bg)}
.page{padding:20px 28px 40px;display:flex;flex-direction:column;gap:18px}
.page.flush{padding:0;gap:0;flex:1}
h1{margin:0;font-size:20px;font-weight:500}h2{margin:0;font-size:15px;font-weight:500}
.sub{margin:4px 0 0;color:var(--muted)}
.card{background:#fff;border:1px solid var(--line);border-radius:6px}
.card-h{padding:12px 16px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:8px}
.card-b{padding:14px 16px}
table{width:100%;border-collapse:collapse}
th{text-align:left;font-weight:500;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.03em;padding:10px 16px;border-bottom:1px solid var(--line);background:#fafafc}
td{padding:11px 16px;border-bottom:1px solid #f0eff5}
tr:last-child td{border-bottom:0}
tbody tr:hover td{background:#f8f9fd}
.pill{font-size:11.5px;padding:2px 8px;border-radius:4px;white-space:nowrap;display:inline-block;background:#eef0f5;color:#3d4556;text-transform:uppercase;letter-spacing:.02em}
.pill.green{background:var(--green-soft);color:var(--green)}.pill.orange{background:var(--orange-soft);color:var(--orange)}.pill.red{background:var(--red-soft);color:var(--red)}.pill.blue{background:var(--blue-soft);color:var(--blue-dark)}
.btn{height:32px;padding:0 14px;border:0;border-radius:6px;background:var(--blue);color:#fff;font:inherit;font-weight:500;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.btn:hover{background:var(--blue-dark);color:#fff;text-decoration:none}
.btn.ghost{background:#fff;color:var(--ink);border:1px solid var(--field)}.btn.ghost:hover{background:#f5f5f8;color:var(--ink)}
.btn.small{height:28px;padding:0 10px;font-size:12.5px}
input,select,textarea{height:32px;border:1px solid var(--field);border-radius:6px;padding:0 10px;font:inherit;background:#fff;color:var(--ink)}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--blue);box-shadow:0 0 0 3px #408dfb22}
label{display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--muted)}
.row{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.tile{padding:14px 16px}.tile .k{font-size:12.5px;color:var(--muted)}.tile .v{font-size:20px;font-weight:500;margin-top:4px}
.msg{padding:10px 14px;border-radius:6px;background:var(--red-soft);color:var(--red)}
.msg.ok{background:var(--green-soft);color:var(--green)}
.muted{color:var(--muted)}
.names{border:0;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}
.names legend{font-size:13px;color:var(--muted);margin-bottom:6px;padding:0}
.name-tile{display:block;cursor:pointer}
.name-tile input{position:absolute;opacity:0;pointer-events:none}
.name-tile span{display:flex;align-items:center;justify-content:center;min-height:52px;padding:8px;border:1px solid var(--field);border-radius:8px;background:#fff;color:var(--ink);font-size:15px;font-weight:500;text-align:center}
.name-tile:hover span{background:#f3f4f7}
.name-tile input:checked+span{border-color:var(--blue);background:var(--blue-soft);color:var(--blue-dark)}
.name-tile input:focus-visible+span{outline:2px solid var(--blue);outline-offset:2px}
.list-h{display:flex;align-items:center;gap:10px;padding:14px 20px;border-bottom:1px solid var(--line)}
.list-h .title-select{field-sizing:content;border:0;font-size:18px;font-weight:500;padding:0 22px 0 0;height:30px;background-color:transparent;cursor:pointer;box-shadow:none}
.list-h .grow{flex:1}
.list-h form.search{display:flex;gap:6px}
.split{display:grid;grid-template-columns:330px minmax(0,1fr);flex:1;min-height:0}
.ilist{border-right:1px solid var(--line);display:flex;flex-direction:column;min-height:0;height:calc(100vh - 48px);position:sticky;top:48px}
.ilist-h{padding:12px 14px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:8px}
.ilist-h form{display:flex;gap:6px;align-items:center}.ilist-h input{flex:1;min-width:0}
.ilist-h .title-select{border:0;font-size:16px;font-weight:500;padding:0 20px 0 0;background-color:transparent;cursor:pointer;flex:1;min-width:0}
.ilist-b{overflow-y:auto;flex:1}
.ilist-b a{display:block;padding:11px 14px;border-bottom:1px solid #f0eff5;color:var(--ink);text-decoration:none}
.ilist-b a:hover{background:#f8f9fd}.ilist-b a.on{background:#eef4fe}
.ilist-b .n{font-size:13.5px}.ilist-b .s{font-size:12px;color:var(--muted);margin-top:3px;display:flex;justify-content:space-between;gap:8px}
.ilist-b .s .t{text-transform:uppercase;font-size:11px}
.detail{min-width:0;display:flex;flex-direction:column}
.detail-h{padding:18px 24px 0;display:flex;align-items:flex-start;gap:8px}
.detail-h h1{font-size:21px;font-weight:400}
.icon-btn{width:32px;height:32px;border:1px solid var(--field);border-radius:6px;background:#fff;display:inline-flex;align-items:center;justify-content:center;color:var(--ink);text-decoration:none}
.icon-btn:hover{background:#f5f5f8;color:var(--ink);text-decoration:none}
.icon-btn.plain{border-color:transparent}
.tabs{display:flex;gap:28px;padding:0 24px;border-bottom:1px solid var(--line);margin-top:12px}
.tabs a{padding:10px 0;color:var(--ink);text-decoration:none;border-bottom:2px solid transparent;margin-bottom:-1px}
.tabs a:hover{color:var(--blue);text-decoration:none}.tabs a.on{font-weight:600;border-bottom-color:var(--blue)}
.tab-b{padding:22px 24px 36px;display:flex;flex-direction:column;gap:20px}
.cols{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:32px;align-items:start}
.kv{display:grid;grid-template-columns:160px minmax(0,1fr);row-gap:14px;column-gap:16px;margin-top:14px}
.kv dt{color:var(--muted)}.kv dd{margin:0}
.h3{font-size:15px;font-weight:500;margin:0}
.panel{background:var(--page);border-radius:6px;padding:18px 20px}
.boxes{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px}
.box{background:#fff;border-radius:6px;padding:12px;box-shadow:0 1px 2px #0000000d}.box .v{font-size:20px}.box .k{font-size:12px;color:var(--muted);margin-top:2px}
.imgbox{border:1px dashed var(--field);border-radius:6px;height:150px;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:13px;text-align:center;padding:12px}
.plus{color:var(--green)}.minus{color:var(--red)}
@media (max-width:1100px){.split{grid-template-columns:1fr}.ilist{display:none}.cols{grid-template-columns:1fr}}
@media (max-width:760px){.app{flex-direction:column}.side{flex:none;flex-direction:row;flex-wrap:wrap;padding:8px}.section{display:none}.topbar .logo{width:auto}.topbar form{display:none}.page{padding-left:16px;padding-right:16px}}
`;

export function Doc(props: { title: string; children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title} · KoMeals</title>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" />
        <style dangerouslySetInnerHTML={{ __html: css }} />
      </head>
      <body>{props.children}</body>
    </html>
  );
}

type NavItem = { href: string; label: string; icon: string; soon?: boolean; adminOnly?: boolean };

// Outline icons (24×24 paths), drawn like Zoho's sidebar icons.
const ICONS: Record<string, string> = {
  home: 'M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10',
  items: 'M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10',
  production: 'M4 21V10l5 3V10l5 3V6h6v15zM8 17h2M13 17h2',
  planner: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  sales: 'M3 4h3l2 11h11l2-8H7M10 20a1 1 0 100-2 1 1 0 000 2zM18 20a1 1 0 100-2 1 1 0 000 2z',
  purchases: 'M6 7h12l-1 13H7zM9 7a3 3 0 016 0',
  reports: 'M5 20V10M12 20V4M19 20v-7',
  person: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0',
  team: 'M9 11a3 3 0 100-6 3 3 0 000 6zM3 20a6 6 0 0112 0M17 11a3 3 0 100-6M21 20a6 6 0 00-4-5.6',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  check: 'M4 12l5 5L20 6',
  users: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0',
  audit: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7',
  db: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
};
export function Icon(props: { name: string; size?: number }) {
  const sz = props.size ?? 18;
  return (
    <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={ICONS[props.name] ?? ''} />
    </svg>
  );
}

// Agreed sidebar (CLAUDE.md). Items marked soon are placeholders until their module is built.
const MAIN: NavItem[] = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/items', label: 'Items', icon: 'items' },
  { href: '/production', label: 'Production', icon: 'production' },
  { href: '/planner', label: 'Planner', icon: 'planner', soon: true },
  { href: '/sales', label: 'Sales', icon: 'sales', soon: true },
  { href: '/purchases', label: 'Purchases', icon: 'purchases', soon: true },
  { href: '/reports', label: 'Reports', icon: 'reports', soon: true },
];
const TEAM: NavItem[] = [
  { href: '/team/my-day', label: 'My day', icon: 'person', soon: true },
  { href: '/team/overview', label: 'Team overview', icon: 'team', soon: true },
  { href: '/team/responsibilities', label: 'Responsibilities', icon: 'list', soon: true },
  { href: '/team/checks', label: 'Daily checks', icon: 'check', soon: true },
];
// Managers app (src/manager): office users only.
const MANAGERS: NavItem[] = [
  { href: '/manager/jobs', label: 'Jobs', icon: 'list' },
  { href: '/manager/qc', label: 'QC', icon: 'check' },
  { href: '/manager/tasks', label: 'Manager tasks', icon: 'person' },
];
const SETTINGS: NavItem[] = [
  { href: '/settings/users', label: 'Users', icon: 'users', adminOnly: true },
  { href: '/settings/audit', label: 'Audit log', icon: 'audit', adminOnly: true },
  { href: '/settings/database', label: 'Database', icon: 'db', adminOnly: true },
];

function Nav(props: { items: NavItem[]; path: string; user: User }) {
  return (
    <>
      {props.items
        .filter((i) => !i.adminOnly || props.user.role === 'admin')
        .map((i) =>
          i.soon ? (
            <span class="nav soon" title="Coming soon">
              <Icon name={i.icon} />
              {i.label} <small>soon</small>
            </span>
          ) : (
            <a class={`nav${props.path === i.href ? ' on' : ''}`} href={i.href}>
              <Icon name={i.icon} />
              {i.label}
            </a>
          ),
        )}
    </>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

/** Zoho-style shell: dark top bar with search, light sidebar, white page. `flush` drops the page padding (list + detail screens). */
export function Shell(props: { title: string; path: string; user: User; env: string; flush?: boolean; children: Child }) {
  return (
    <Doc title={props.title}>
      <header class="topbar">
        <div class="logo">
          <Icon name="items" size={20} />
          KoMeals
        </div>
        <form method="get" action="/items" role="search">
          <input name="q" placeholder="Search in Items" aria-label="Search in items" />
        </form>
        <div class="grow" />
        <a href="/op" style="color:#d6d9e6">
          Kitchen app
        </a>
        {props.env !== 'live' && <span class="env">Test database</span>}
        <span class="who">{props.user.name}</span>
        <div class="avatar" aria-hidden="true">
          {initials(props.user.name)}
        </div>
        <form method="post" action="/logout">
          <button class="btn ghost small" type="submit">
            Log out
          </button>
        </form>
      </header>
      <div class="app">
        <nav class="side" aria-label="Main">
          <Nav items={MAIN} path={props.path} user={props.user} />
          {props.user.role !== 'operator' && (
            <>
              <div class="section">Managers</div>
              <Nav items={MANAGERS} path={props.path} user={props.user} />
            </>
          )}
          <div class="section">Team</div>
          <Nav items={TEAM} path={props.path} user={props.user} />
          {props.user.role === 'admin' && <div class="section">Settings</div>}
          <Nav items={SETTINGS} path={props.path} user={props.user} />
        </nav>
        <main>
          <div class={`page${props.flush ? ' flush' : ''}`}>{props.children}</div>
        </main>
      </div>
    </Doc>
  );
}
