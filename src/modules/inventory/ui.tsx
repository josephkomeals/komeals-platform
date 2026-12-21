// Bits shared by the Items and Stock pages: view tabs, status pill, page styles.

import { STATUS, type Status } from './data';

export const invCss = `
.head{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.head .grow{flex:1}
.crumb{font-size:13px;color:var(--muted)}
.tabs{display:flex;gap:18px;flex-wrap:wrap;border-bottom:1px solid var(--line)}
.tabs a{display:flex;align-items:center;gap:6px;padding:10px 2px;text-decoration:none;color:#3d4556;border-bottom:2px solid transparent}
.tabs a.on{border-bottom-color:var(--blue);color:var(--blue-dark);font-weight:600}
.tabs .n{font-size:12px;color:var(--muted);background:#eef0f5;border-radius:999px;padding:1px 7px;font-weight:400}
.dot{width:7px;height:7px;border-radius:50%}.dot.orange{background:#e08a00}.dot.red{background:#d43c30}
.filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.filters select,.filters input{height:32px;font-size:13px}
.filters .hint{margin-left:auto;font-size:13px;color:var(--muted)}
.split{display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start}
.split .list{flex:999 1 560px;min-width:0;display:flex;flex-direction:column;gap:14px}
.scroll{overflow-x:auto}
table.t th,table.t td{padding:9px 12px}
table.t td.num,table.t th.num{text-align:right;white-space:nowrap}
table.t td.nw{white-space:nowrap}
table.t tr.sel td{background:#eef4ff}
.name{display:flex;flex-direction:column;gap:2px}.name a{color:var(--ink);font-weight:500;text-decoration:none}.name a:hover{color:var(--blue)}
.name small{font-size:12px;color:var(--muted)}
.neg{color:var(--red);font-weight:600}.pos{color:var(--green);font-weight:600}
.peek{flex:1 1 300px;max-width:350px;background:#fff;border:1px solid var(--line);border-radius:12px;padding:18px;display:flex;flex-direction:column;gap:14px}
.peek h2{font-size:19px}
.counts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.count{border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
.count .k{font-size:12px;color:var(--muted)}.count .v{font-size:18px;font-weight:600}.count .s{font-size:11px;color:var(--muted)}
.kv{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid #eef0f5;font-size:13px}.kv span:first-child{color:var(--muted)}.kv span:last-child{text-align:right}
.tags{display:flex;gap:6px;flex-wrap:wrap}
.star{border:0;background:none;padding:0;cursor:pointer;color:#c4cad6}.star.on{color:#e08a00}.star.on svg{fill:currentColor}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}
.kpi{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:4px;text-decoration:none;color:var(--ink)}
.kpi .k{display:flex;align-items:center;gap:7px;font-size:13px;color:var(--muted)}.kpi .v{font-size:26px;font-weight:600}.kpi .s{font-size:12px;color:var(--muted)}
.kpi .v.red{color:var(--red)}.kpi .v.orange{color:var(--orange)}
.empty{padding:28px;text-align:center;color:var(--muted)}
`;

export function Pill(props: { s: Status }) {
  return <span class={`pill ${STATUS[props.s].cls}`}>{STATUS[props.s].label}</span>;
}

export function Tabs(props: { items: { href: string; label: string; n?: number; on: boolean; dot?: 'orange' | 'red' }[] }) {
  return (
    <nav class="tabs" aria-label="Views">
      {props.items.map((t) => (
        <a href={t.href} class={t.on ? 'on' : ''} aria-current={t.on ? 'page' : undefined}>
          {t.dot && <span class={`dot ${t.dot}`} aria-hidden="true" />}
          {t.label}
          {t.n !== undefined && <span class="n">{t.n}</span>}
        </a>
      ))}
    </nav>
  );
}

export const Style = () => <style dangerouslySetInnerHTML={{ __html: invCss }} />;
