// Kitchen app look, taken from Joseph's mockup (design/operator-app/Operator.dc.html):
// charcoal top bar, light grey page, white rounded cards, deep teal for "go/done", Space Grotesk for big numbers.

import type { Child } from 'hono/jsx';
import { Doc } from '../shared/layout';

export const opCss = `
:root{--k-ink:#16181D;--k-ink2:#3D424C;--k-muted:#5B616E;--k-bg:#F3F4F6;--k-line:#E2E4E8;--k-line2:#EEF0F3;--k-field:#D3D6DC;
--k-teal:#0F5C55;--k-teal-dark:#0A3F3A;--k-teal-soft:#E3F1EF;--k-orange:#C2410C;--k-orange-soft:#FDE7D9;--k-orange-ink:#8A3A0E;
--k-blue-soft:#DDEBFB;--k-blue-ink:#1D4E89;--k-red:#B42318;--k-red-soft:#FDE3E1}
body.k{background:var(--k-bg);color:var(--k-ink);font-family:Inter,system-ui,sans-serif;font-size:14px}
body.k a{color:var(--k-teal)}body.k a:hover{color:var(--k-teal-dark)}
.num{font-family:'Space Grotesk',Inter,sans-serif;font-variant-numeric:tabular-nums}
.kbar{height:64px;background:var(--k-ink);color:#fff;display:flex;align-items:center;gap:16px;padding:0 20px;position:sticky;top:0;z-index:5}
.kbar .backbtn{width:44px;height:44px;border-radius:10px;background:#2B2F37;display:flex;align-items:center;justify-content:center;flex:none}
.kbar .ttl{flex:1;min-width:0}.kbar .meta{font-size:12px;color:#C9CDD4;font-weight:600}
.kbar .title{font-family:'Space Grotesk',sans-serif;font-size:20px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kbar .who{display:flex;align-items:center;gap:10px}.kbar .who .n{font-size:14px;font-weight:700;text-align:right}.kbar .who .s{font-size:12px;color:#C9CDD4;text-align:right}
.kbar .av{width:40px;height:40px;border-radius:50%;background:#5EC2B7;color:#0A3F3A;display:flex;align-items:center;justify-content:center;font-weight:700}
.kbar .lnk{color:#C9CDD4!important;font-size:13px}
.kbar form{margin:0}.kbar .out{height:36px;padding:0 12px;border-radius:8px;border:1px solid #3a3f4a;background:transparent;color:#fff;font:inherit;font-size:13px;cursor:pointer}
.kpage{padding:16px;display:flex;flex-direction:column;gap:16px;max-width:1280px;margin:0 auto}
.kcard{background:#fff;border:1px solid var(--k-line);border-radius:14px}
.kh{font-size:13px;font-weight:700;color:var(--k-muted);text-transform:uppercase;letter-spacing:.06em}
.chip{display:inline-block;font-size:12px;font-weight:700;padding:4px 10px;border-radius:99px;background:var(--k-line2);color:var(--k-ink2)}
.chip.run{background:var(--k-blue-soft);color:var(--k-blue-ink)}.chip.pause{background:var(--k-orange-soft);color:var(--k-orange-ink)}
.chip.done{background:var(--k-teal-soft);color:var(--k-teal)}.chip.late{background:var(--k-red-soft);color:var(--k-red)}
.kbtn{height:52px;padding:0 18px;border-radius:12px;border:1px solid var(--k-field);background:#fff;color:var(--k-ink2);font:inherit;font-size:15px;font-weight:600;cursor:pointer}
.kbtn.teal{background:var(--k-teal);border-color:var(--k-teal);color:#fff;font-weight:700}
.kbtn.orange{background:var(--k-orange);border-color:var(--k-orange);color:#fff;font-weight:700}
.kbtn.dark{border:2px solid var(--k-ink);color:var(--k-ink);font-weight:700}
.kbtn.big{height:61px;font-size:18px;width:100%}
.kbtn:disabled{opacity:.45;cursor:default}
.kmsg{padding:12px 16px;border-radius:12px;font-size:14px;font-weight:600}
.kmsg.ok{background:var(--k-teal-soft);color:var(--k-teal-dark)}.kmsg.err{background:var(--k-red-soft);color:var(--k-red)}
.kmuted{color:var(--k-muted)}
/* job list */
.ktabs{display:flex;gap:6px;background:#fff;border:1px solid var(--k-line);border-radius:12px;padding:4px;width:max-content;max-width:100%}
.ktabs a{padding:10px 16px;border-radius:9px;font-size:15px;font-weight:600;color:var(--k-ink2)!important;text-decoration:none}
.ktabs a.on{background:var(--k-ink);color:#fff!important}
.kjobs{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.kjob{display:block;background:#fff;border:1px solid var(--k-line);border-radius:14px;padding:16px 18px;color:var(--k-ink)!important;text-decoration:none}
.kjob:hover{border-color:var(--k-teal);text-decoration:none}
.kjob .op{font-size:12px;font-weight:700;color:var(--k-muted);text-transform:uppercase;letter-spacing:.06em}
.kjob .n{font-family:'Space Grotesk',sans-serif;font-size:19px;font-weight:700;margin-top:4px}
.kjob .q{font-size:14px;color:var(--k-ink2);margin-top:6px}.kjob .m{font-size:12.5px;color:var(--k-muted);margin-top:4px}
.ksel{height:44px;font-size:15px;border:1px solid var(--k-field);border-radius:10px;padding:0 10px;background:#fff}
/* job screen */
.kjobgrid{display:flex;gap:16px;align-items:flex-start}
.kleft{width:380px;flex:none;display:flex;flex-direction:column;gap:16px}
.kright{flex:1;min-width:0}
@media (max-width:900px){.kjobgrid{flex-direction:column}.kleft{width:100%}}
.ktimer{padding:18px}
.kclock{font-family:'Space Grotesk',sans-serif;font-size:60px;font-weight:700;letter-spacing:-.02em;margin:6px 0 2px;font-variant-numeric:tabular-nums}
.kstats{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;color:var(--k-ink2)}
.kbarbg{height:8px;background:var(--k-line2);border-radius:99px;overflow:hidden;margin-top:12px}.kbarfg{height:100%;background:var(--k-teal)}
.kreasons{margin-top:14px;border-top:1px solid var(--k-line);padding-top:12px}
.kreasons button{height:44px;padding:0 14px;border-radius:10px;border:1px solid var(--k-field);background:#fff;font:inherit;font-size:14px;font-weight:600;color:var(--k-ink);cursor:pointer;margin:0 8px 8px 0}
.ksteps{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}
.ksteps a{font-size:12.5px;padding:5px 10px;border-radius:99px;border:1px solid var(--k-line);color:var(--k-ink2)!important;text-decoration:none}
.ksteps a.on{background:var(--k-ink);border-color:var(--k-ink);color:#fff!important}
.klab{display:flex;align-items:center;gap:10px;padding:8px 18px}
.kbox{width:30px;height:30px;flex:none;border-radius:8px;cursor:pointer;display:flex;align-items:center;justify-content:center;border:2px solid #C3C7CE;background:#fff;padding:0}
.kbox svg{visibility:hidden}.kbox.on{border-color:var(--k-ink);background:var(--k-ink)}.kbox.on svg{visibility:visible}
.kbox.tealbox.on{border-color:var(--k-teal);background:var(--k-teal)}
.kstep{width:36px;height:36px;border-radius:8px;border:1px solid var(--k-field);background:#fff;font-size:18px;font-weight:700;cursor:pointer;color:var(--k-ink)}
.krecipe{display:flex;flex-direction:column;overflow:hidden}
.krh{padding:14px 18px 10px;border-bottom:1px solid var(--k-line)}
.kcols{display:flex;gap:12px;margin-top:10px;font-size:11px;font-weight:700;color:var(--k-muted);text-transform:uppercase;letter-spacing:.05em}
.king{display:flex;align-items:center;gap:10px;padding:5px 18px;border-bottom:1px solid var(--k-line2)}
.king.missing{background:var(--k-red-soft)}.king.missing .iname{color:var(--k-red)}
.kbatch{display:flex;align-items:center;gap:6px;margin-top:4px;font-size:12px;font-weight:700;color:var(--k-ink2)}
.kbatch select,.kbatch input{height:34px;border:2px solid var(--k-orange);border-radius:8px;padding:0 8px;font:inherit;font-size:14px;background:#fff}
.kclose{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.kclose .kbatch{margin:0;font-size:14px}
.kadj{display:flex;align-items:center;justify-content:flex-end;gap:6px;font-size:13px;font-weight:600;color:var(--k-ink2);margin-top:4px}
.kadj input{width:84px;height:36px;border:2px solid var(--k-orange);border-radius:8px;padding:0 8px;font-size:16px;font-weight:700;text-align:right}
.kfoot{flex-wrap:wrap}
.king.ticked .iname{text-decoration:line-through;color:var(--k-muted)}
.iname{font-size:13px;line-height:1.2;font-weight:600;color:var(--k-ink2)}
.ubtns{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px}
.ubtns button{height:26px;min-width:36px;padding:0 8px;border:1px solid var(--k-field);border-radius:7px;background:#fff;font:inherit;font-size:12px;font-weight:700;color:var(--k-ink2);cursor:pointer}
.ubtns button.on{background:var(--k-ink);border-color:var(--k-ink);color:#fff}
.kper{width:90px;flex:none;text-align:right;background:var(--k-bg);border-radius:8px;padding:4px 8px}
.kper .v{font-family:'Space Grotesk',sans-serif;font-size:15px;font-weight:700;color:var(--k-ink2);line-height:1.1;font-variant-numeric:tabular-nums}
.ktot{width:130px;flex:none;text-align:right}
.ktot .v{font-family:'Space Grotesk',sans-serif;font-size:19px;font-weight:700;line-height:1.1;font-variant-numeric:tabular-nums}
.ksmall{font-size:11px;color:var(--k-muted)}
.kfoot{padding:12px 18px;border-top:1px solid var(--k-line);background:#FBFBFC;display:flex;gap:10px;align-items:center}
.kfoot form{flex:1;margin:0;flex-wrap:wrap}
.kmethod{padding:14px 18px;border-top:1px solid var(--k-line)}
.kmethod ol{margin:8px 0 0;padding-left:22px;font-size:15px;line-height:1.45}.kmethod li{margin-bottom:6px}
.kmethod textarea{width:100%;min-height:160px;font:inherit;font-size:14px;border:1px solid var(--k-field);border-radius:10px;padding:10px}
`;

export function KShell(props: { title: string; meta?: string; heading: string; back?: string; name: string; sub?: string; office?: boolean; children: Child }) {
  const initials = props.name
    .split(/\s+/)
    .map((p) => p[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <Doc title={props.title}>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap" />
      <style dangerouslySetInnerHTML={{ __html: opCss }} />
      <script dangerouslySetInnerHTML={{ __html: "document.body.classList.add('k')" }} />
      <header class="kbar">
        {props.back && (
          <a href={props.back} class="backbtn" aria-label="Back to job list">
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </a>
        )}
        <div class="ttl">
          <div class="meta">{props.meta ?? 'KoMeals · Kitchen'}</div>
          <div class="title">{props.heading}</div>
        </div>
        {props.office && (
          <a href="/" class="lnk">
            Main app
          </a>
        )}
        <div class="who">
          <div>
            <div class="n">{props.name}</div>
            {props.sub && <div class="s">{props.sub}</div>}
          </div>
          <div class="av">{initials}</div>
        </div>
        <form method="post" action="/logout">
          <button class="out" type="submit">
            Log out
          </button>
        </form>
      </header>
      <div class="kpage">{props.children}</div>
    </Doc>
  );
}

export function KFlash(props: { msg?: string; err?: string }) {
  return (
    <>
      {props.msg && <div class="kmsg ok">{props.msg}</div>}
      {props.err && <div class="kmsg err">{props.err}</div>}
    </>
  );
}

export const Tick = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 12l5 5L20 7" />
  </svg>
);

export const stepChip = (s: string, late?: boolean) =>
  late && s !== 'COMPLETED' ? (
    <span class="chip late">Overdue</span>
  ) : s === 'IN_PROGRESS' ? (
    <span class="chip run">Running</span>
  ) : s === 'PAUSED' ? (
    <span class="chip pause">Paused</span>
  ) : s === 'BLOCKED' ? (
    <span class="chip late">Blocked</span>
  ) : s === 'COMPLETED' ? (
    <span class="chip done">Done</span>
  ) : (
    <span class="chip">Not started</span>
  );
