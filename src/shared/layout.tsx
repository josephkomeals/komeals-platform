// "Command" shell (chosen Dec 2026): light collapsible sidebar with Ctrl K jump and favourites,
// white top bar, light grey page. Status colours as agreed: green done, orange draft / due, red problem.
// Design reference: https://claude.ai/artifact/HwyRnqVoLUnNZ3tCeCF48e

import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import type { User } from './types';

const css = `
:root{--bg:#f6f7fb;--ink:#1c2230;--muted:#5b6475;--line:#e3e6ee;--field:#d5d9e3;--blue:#2f6fdb;--blue-dark:#1f55b3;--blue-soft:#e4ecfb;
--green:#1f7a4a;--green-soft:#e3f4ea;--orange:#8a4b00;--orange-soft:#fdf0dc;--red:#b42318;--red-soft:#fde8e7;--side:#1d2433;--side-hover:#2b3447}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);font-family:Inter,system-ui,sans-serif;color:var(--ink);font-size:14px}
a{color:var(--blue)}a:hover{color:var(--blue-dark)}
.app{display:flex;min-height:100vh}
.side{flex:0 0 236px;background:#fff;border-right:1px solid var(--line);padding:14px 12px;display:flex;flex-direction:column;gap:2px}
.side-head{display:flex;align-items:center;justify-content:space-between;padding:2px 4px 12px}
.brand{display:flex;align-items:center;gap:8px;font-weight:600;font-size:15px;color:var(--ink);text-decoration:none}
.logo{width:28px;height:28px;border-radius:7px;background:var(--blue);color:#fff;font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;flex:0 0 auto}
.icon-btn{width:30px;height:30px;border:1px solid var(--line);border-radius:7px;background:#fff;color:var(--muted);display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:pointer}
.icon-btn:hover{background:#f3f4f7;color:var(--ink)}
.jump{display:flex;align-items:center;gap:8px;height:36px;padding:0 10px;border:1px solid var(--field);border-radius:8px;background:var(--bg);color:var(--muted);font:inherit;font-size:13px;margin-bottom:10px;cursor:pointer;text-align:left}
.jump:hover{border-color:#b9c0ce;color:var(--ink)}
kbd{margin-left:auto;font:inherit;font-size:11px;border:1px solid var(--field);border-radius:4px;padding:1px 5px;background:#fff}
.nav{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:7px;color:#2b3240;text-decoration:none}
.nav svg{flex:0 0 auto;color:var(--muted)}
.nav:hover{background:#f3f4f7;color:var(--ink)}
.nav.on,.nav.on:hover{background:#e8f0fd;color:var(--blue-dark);font-weight:600}.nav.on svg{color:var(--blue-dark)}
.nav.sub{padding:7px 10px 7px 38px}
.nav.soon{color:#8a92a3;cursor:default}.nav.soon:hover{background:transparent}
.nav small{font-size:11px;margin-left:auto}
.badge{margin-left:auto;font-size:11px;font-weight:600;border-radius:999px;padding:1px 7px;background:var(--orange-soft);color:var(--orange)}
.badge.red{background:var(--red-soft);color:var(--red)}
.section{color:var(--muted);font-size:12px;font-weight:600;padding:16px 10px 4px}
.side-foot{margin-top:auto;padding:14px 4px 0;display:flex;align-items:center;gap:10px;font-size:13px}
.app.slim .side{flex-basis:64px;padding:14px 10px;align-items:center}
.app.slim .lbl,.app.slim .nav.sub,.app.slim .section,.app.slim .badge,.app.slim .nav small,.app.slim kbd,.app.slim .brand span{display:none}
.app.slim .side-head{flex-direction:column;gap:8px;padding:2px 0 8px}
.app.slim .nav,.app.slim .jump{width:40px;height:40px;padding:0;justify-content:center}
.app.slim .side-foot{padding:14px 0 0}
.app.slim .collapse svg{transform:rotate(180deg)}
.star{border:0;background:none;padding:0;cursor:pointer;color:#c4cad6;display:inline-flex}.star:hover{color:#e08a00}.star.on{color:#e08a00}.star.on svg{fill:currentColor}
dialog.jumper{border:0;border-radius:12px;padding:0;width:min(560px,92vw);box-shadow:0 20px 60px rgba(20,30,60,.25);margin-top:12vh}
dialog.jumper::backdrop{background:rgba(20,30,60,.35)}
.jumper input{width:100%;height:52px;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:0 18px;font-size:16px}
.jumper input:focus{outline:none}
.jumper ul{list-style:none;margin:0;padding:6px;max-height:50vh;overflow:auto}
.jumper li a{display:flex;justify-content:space-between;gap:12px;padding:10px 12px;border-radius:7px;color:var(--ink);text-decoration:none}
.jumper li a span{color:var(--muted);font-size:12px}
.jumper li a.sel,.jumper li a:hover{background:#e8f0fd}
.jumper .empty{padding:14px 18px;color:var(--muted)}
main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}
.top{background:#fff;border-bottom:1px solid var(--line);padding:12px 28px;display:flex;align-items:center;gap:12px}
.top .grow{flex:1}
.env{font-size:12px;padding:3px 9px;border-radius:999px;background:var(--orange-soft);color:var(--orange)}
.avatar{width:34px;height:34px;border-radius:50%;background:var(--blue-soft);color:var(--blue-dark);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600}
.page{padding:24px 28px 40px;display:flex;flex-direction:column;gap:20px}
h1{margin:0;font-size:24px;font-weight:600}h2{margin:0;font-size:16px;font-weight:600}
.sub{margin:4px 0 0;color:var(--muted)}
.card{background:#fff;border:1px solid var(--line);border-radius:10px}
.card-h{padding:14px 18px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:8px}
.card-b{padding:16px 18px}
table{width:100%;border-collapse:collapse}
th{text-align:left;font-weight:500;color:var(--muted);font-size:13px;padding:10px 18px;border-bottom:1px solid var(--line)}
td{padding:10px 18px;border-bottom:1px solid #eef0f5}
tr:last-child td{border-bottom:0}
.pill{font-size:12px;padding:3px 9px;border-radius:999px;white-space:nowrap;display:inline-block;background:#eef0f5;color:#3d4556}
.pill.green{background:var(--green-soft);color:var(--green)}.pill.orange{background:var(--orange-soft);color:var(--orange)}.pill.red{background:var(--red-soft);color:var(--red)}
.btn{height:36px;padding:0 14px;border:0;border-radius:6px;background:var(--blue);color:#fff;font:inherit;font-weight:500;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.btn:hover{background:var(--blue-dark);color:#fff}
.btn.ghost{background:#fff;color:var(--ink);border:1px solid var(--field)}.btn.ghost:hover{background:#f3f4f7}
.btn.small{height:30px;padding:0 10px;font-size:13px}
input,select{height:36px;border:1px solid var(--field);border-radius:6px;padding:0 12px;font:inherit;background:#fff}
label{display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--muted)}
.row{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.tile{padding:14px 16px}.tile .k{font-size:13px;color:var(--muted)}.tile .v{font-size:22px;font-weight:600;margin-top:4px}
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
@media (max-width:760px){.app,.app.slim{flex-direction:column}.side,.app.slim .side{flex:none;flex-direction:row;flex-wrap:wrap;align-items:center;padding:10px;border-right:0;border-bottom:1px solid var(--line)}.section,.side-foot,.collapse,.nav.sub,.nav.soon,kbd{display:none}.top,.page{padding-left:16px;padding-right:16px}}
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

type Icon = keyof typeof ICONS;
type NavItem = { href: string; label: string; icon?: Icon; soon?: boolean; adminOnly?: boolean; roles?: User['role'][]; children?: NavItem[] };
export type NavData = { favourites: { href: string; label: string }[]; badges: Record<string, { n: number; red?: boolean }> };

const ICONS = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  inventory: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
  production: '<path d="M4 10h16v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z"/><path d="M2 10h20M9 6V4M15 6V4"/>',
  planner: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  sales: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>',
  purchases: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.5 12h12l2-8H6"/>',
  reports: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2.5.5 4 2.8 4 6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  star: '<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4 6.5 20.3l1-6.2L3 9.7l6.2-.9z"/>',
  left: '<path d="M15 6l-6 6 6 6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
} as const;

export function Svg(props: { name: Icon; size?: number }) {
  const s = props.size ?? 18;
  return raw(
    `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[props.name]}</svg>`,
  );
}

// Agreed sidebar (CLAUDE.md). Items marked soon are placeholders until their module is built.
const MAIN: NavItem[] = [
  { href: '/', label: 'Home', icon: 'home' },
  {
    href: '/inventory/items',
    label: 'Inventory',
    icon: 'inventory',
    soon: true,
    children: [
      { href: '/inventory/items', label: 'Items', soon: true },
      { href: '/inventory/stock', label: 'Stock', soon: true },
      { href: '/inventory/counts', label: 'Counts', soon: true },
    ],
  },
  { href: '/production', label: 'Production', icon: 'production', soon: true },
  { href: '/planner', label: 'Planner', icon: 'planner', soon: true },
  { href: '/sales', label: 'Sales', icon: 'sales', roles: ['admin', 'manager'] },
  { href: '/purchases', label: 'Purchases', icon: 'purchases', soon: true },
  { href: '/reports', label: 'Reports', icon: 'reports', soon: true },
];
const TEAM: NavItem[] = [
  { href: '/team/my-day', label: 'My day', icon: 'team', soon: true },
  { href: '/team/overview', label: 'Team overview', soon: true },
  { href: '/team/responsibilities', label: 'Responsibilities', soon: true },
  { href: '/team/checks', label: 'Daily checks', soon: true },
];
const SETTINGS: NavItem[] = [
  { href: '/settings/users', label: 'Users', icon: 'settings', adminOnly: true },
  { href: '/settings/audit', label: 'Audit log', adminOnly: true },
];

/** Pages Ctrl K can jump to, besides records. */
export const JUMP_PAGES = [...MAIN, ...MAIN.flatMap((i) => i.children ?? []), ...TEAM, ...SETTINGS]
  .filter((i) => !i.soon && !i.children)
  .map((i) => ({ label: i.label, href: i.href, adminOnly: !!i.adminOnly, roles: i.roles }));

function Link(props: { item: NavItem; path: string; sub?: boolean; nav?: NavData }) {
  const i = props.item;
  const cls = `nav${props.sub || !i.icon ? ' sub' : ''}`;
  if (i.soon)
    return (
      <span class={`${cls} soon`} title={`${i.label}: coming soon`}>
        {i.icon && <Svg name={i.icon} />}
        <span class="lbl">{i.label}</span>
        <small>soon</small>
      </span>
    );
  const on = props.path === i.href || (!i.children && props.path.startsWith(i.href + '/'));
  const badge = props.nav?.badges[i.href];
  return (
    <a class={`${cls}${on ? ' on' : ''}`} href={i.href} title={i.label} aria-current={on ? 'page' : undefined}>
      {i.icon && <Svg name={i.icon} />}
      <span class="lbl">{i.label}</span>
      {badge && badge.n > 0 && <span class={`badge${badge.red ? ' red' : ''}`}>{badge.n}</span>}
    </a>
  );
}

function Nav(props: { items: NavItem[]; path: string; user: User; nav?: NavData }) {
  return (
    <>
      {props.items
        .filter((i) => (!i.adminOnly || props.user.role === 'admin') && (!i.roles || i.roles.includes(props.user.role)))
        .map((i) => (
          <>
            <Link item={i} path={props.path} nav={props.nav} />
            {i.children?.map((ch) => <Link item={ch} path={props.path} sub nav={props.nav} />)}
          </>
        ))}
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

// Sidebar collapse (remembered per browser) and the Ctrl K jump dialog.
const script = `
(function(){
var app=document.querySelector('.app');
if(localStorage.getItem('km_slim')==='1')app.classList.add('slim');
var col=document.querySelector('.collapse');
function syncCol(){var s=app.classList.contains('slim');col.setAttribute('aria-label',s?'Expand sidebar':'Collapse sidebar');col.setAttribute('aria-expanded',String(!s));}
syncCol();
col.addEventListener('click',function(){app.classList.toggle('slim');localStorage.setItem('km_slim',app.classList.contains('slim')?'1':'0');syncCol();});
var dlg=document.getElementById('jumper'),inp=dlg.querySelector('input'),ul=dlg.querySelector('ul'),sel=0,t;
function open(){dlg.showModal();inp.value='';load('');}
document.querySelectorAll('[data-jump]').forEach(function(b){b.addEventListener('click',open);});
document.addEventListener('keydown',function(e){if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();dlg.open?dlg.close():open();}});
function render(list){ul.textContent='';sel=0;
 if(!list.length){var li=document.createElement('li');li.className='empty';li.textContent='Nothing matches';ul.appendChild(li);return;}
 list.forEach(function(r,i){var li=document.createElement('li'),a=document.createElement('a');a.href=r.href;a.textContent=r.label;
  if(r.hint){var s=document.createElement('span');s.textContent=r.hint;a.appendChild(s);}if(i===0)a.className='sel';li.appendChild(a);ul.appendChild(li);});}
function load(q){fetch('/jump?q='+encodeURIComponent(q)).then(function(r){return r.json();}).then(render);}
inp.addEventListener('input',function(){clearTimeout(t);t=setTimeout(function(){load(inp.value);},120);});
inp.addEventListener('keydown',function(e){var as=ul.querySelectorAll('a');if(!as.length)return;
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();as[sel].className='';sel=(sel+(e.key==='ArrowDown'?1:as.length-1))%as.length;as[sel].className='sel';as[sel].scrollIntoView({block:'nearest'});}
 if(e.key==='Enter'){e.preventDefault();location.href=as[sel].href;}});
})();`;

export function Shell(props: { title: string; path: string; user: User; env: string; nav?: NavData; children: Child }) {
  const favs = props.nav?.favourites ?? [];
  const isFav = favs.some((f) => f.href === props.path);
  return (
    <Doc title={props.title}>
      <div class="app">
        <nav class="side" aria-label="Main">
          <div class="side-head">
            <a class="brand" href="/" title="KoMeals home">
              <span class="logo" aria-hidden="true">K</span>
              <span>KoMeals</span>
            </a>
            <button class="icon-btn collapse" type="button" aria-label="Collapse sidebar">
              <Svg name="left" size={16} />
            </button>
          </div>
          <button class="jump" type="button" data-jump title="Jump to anything (Ctrl K)">
            <Svg name="search" size={16} />
            <span class="lbl">Jump to anything</span>
            <kbd>Ctrl K</kbd>
          </button>
          <Nav items={MAIN} path={props.path} user={props.user} nav={props.nav} />
          {favs.length > 0 && <div class="section">Favourites</div>}
          {favs.map((f) => (
            <a class={`nav${props.path === f.href ? ' on' : ''}`} href={f.href} title={f.label}>
              <span style="color:#e08a00;display:flex">
                <Svg name="star" size={16} />
              </span>
              <span class="lbl">{f.label}</span>
            </a>
          ))}
          <div class="section">Team</div>
          <Nav items={TEAM} path={props.path} user={props.user} />
          {props.user.role === 'admin' && <div class="section">Settings</div>}
          <Nav items={SETTINGS} path={props.path} user={props.user} />
          <div class="side-foot">
            <div class="avatar" aria-hidden="true">
              {initials(props.user.name)}
            </div>
            <span class="lbl">{props.user.name}</span>
          </div>
        </nav>
        <main>
          <div class="top">
            <form method="post" action="/favourites">
              <input type="hidden" name="href" value={props.path} />
              <input type="hidden" name="label" value={props.title} />
              <input type="hidden" name="back" value={props.path} />
              <button
                class={`star${isFav ? ' on' : ''}`}
                type="submit"
                aria-label={isFav ? `Remove ${props.title} from favourites` : `Add ${props.title} to favourites`}
                aria-pressed={isFav ? 'true' : 'false'}
                title={isFav ? 'Remove from favourites' : 'Add to favourites'}
              >
                <Svg name="star" size={18} />
              </button>
            </form>
            <div class="grow" />
            {props.env !== 'live' && <span class="env">Test database</span>}
            <form method="post" action="/logout">
              <button class="btn ghost small" type="submit">
                Log out
              </button>
            </form>
          </div>
          <div class="page">{props.children}</div>
        </main>
      </div>
      <dialog class="jumper" id="jumper" aria-label="Jump to">
        <input type="search" aria-label="Jump to a page or item" placeholder="Jump to a page or item…" autocomplete="off" />
        <ul></ul>
      </dialog>
      <script dangerouslySetInnerHTML={{ __html: script }} />
    </Doc>
  );
}
