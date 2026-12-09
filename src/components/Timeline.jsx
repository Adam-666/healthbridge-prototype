import { useEffect, useRef } from 'react';
import { fmtDate, relTime, titleOf, provText } from '../client.js';
import { gapText } from '../../lib/agent/memory.js';

const LANES = [
  { key: 'rec', label: 'Medical records', color: 'var(--ink2)' },
  { key: 'obs', label: 'Parent observations', color: 'var(--coral-m)' },
  { key: 'find', label: 'Agent findings + decisions', color: 'var(--violet-d)' },
];
const Y = { rec: 29, obs: 87, find: 145 };
const ms = (t) => new Date(t.length <= 16 ? t + ':00Z' : t).getTime();

function windowFor(zoom, now) {
  const end = ms(now);
  const start = zoom === '8y' ? ms('2019-01-01T00:00') : zoom === '1y' ? end - 365 * 864e5 : end - 30 * 864e5;
  return { start, end: end + (end - start) * 0.025 };
}

function ticks(zoom, w) {
  const out = [];
  if (zoom === '8y') for (let y = 2019; y <= 2026; y++) out.push({ x: ms(`${y}-01-01T00:00`), label: String(y) });
  else if (zoom === '1y') { const d = new Date(w.start); d.setUTCDate(1); for (let i = 0; i < 13; i++) { d.setUTCMonth(d.getUTCMonth() + 1); out.push({ x: d.getTime(), label: d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }) }); } }
  else for (let i = 0; i <= 4; i++) { const x = w.start + i * 7 * 864e5; out.push({ x, label: fmtDate(new Date(x).toISOString()).replace(/ \d{4}$/, '') }); }
  return out.filter((t) => t.x >= w.start && t.x <= w.end);
}

export default function Timeline({ m, now, zoom, setZoom, highlight, fresh, links, connection, onPick }) {
  const w = windowFor(zoom, now);
  const pct = (t) => ((ms(t) - w.start) / (w.end - w.start)) * 100;
  const lanes = {
    rec: m.records,
    obs: m.observations,
    find: [...m.events.filter((e) => e.kind === 'finding_version'), ...m.reviews],
  };
  const pos = {};
  const rendered = {};
  for (const lane of LANES) {
    const items = lanes[lane.key].filter((e) => { const p = pct(e.t); return p >= 0 && p <= 100; }).map((e) => ({ e, x: pct(e.t) })).sort((a, b) => a.x - b.x);
    const solo = items.filter((i) => highlight.has(i.e.id) || fresh.has(i.e.id));
    const rest = items.filter((i) => !solo.includes(i));
    const groups = [];
    for (const it of rest) { const g = groups[groups.length - 1]; if (g && it.x - g[g.length - 1].x < 2.6) g.push(it); else groups.push([it]); }
    rendered[lane.key] = { solo, groups };
    for (const it of solo) pos[it.e.id] = { x: it.x, y: Y[lane.key] };
    for (const g of groups) { const gx = g.reduce((s, i) => s + i.x, 0) / g.length; for (const it of g) pos[it.e.id] = { x: g.length > 1 ? gx : it.x, y: Y[lane.key] }; }
  }
  const lines = (links || []).map(([a, b]) => (pos[a] && pos[b] ? { a: pos[a], b: pos[b] } : null)).filter(Boolean);
  const tk = ticks(zoom, w);
  const nowX = pct(now);
  const scroller = useRef(null);
  useEffect(() => { const el = scroller.current; if (el) el.scrollLeft = el.scrollWidth; }, [now, zoom, links.length]);

  return (
    <div className="panel">
      <div className="ph">
        <span className="b" style={{ fontSize: 14 }}>Health memory · {zoom === '8y' ? 'since birth' : zoom === '1y' ? 'last 12 months' : 'last 30 days'}</span>
        <span className="small muted">Every item sits where it happened in time</span>
        <div style={{ flex: 1 }} />
        <div className="seg" role="group" aria-label="Zoom">
          {[['8y', '8 years'], ['1y', '1 year'], ['30d', '30 days']].map(([k, l]) => <button key={k} className={zoom === k ? 'on' : ''} onClick={() => setZoom(k)}>{l}</button>)}
        </div>
      </div>
      <div className="tl-wrap" ref={scroller}>
        <div className="tl">
          <div className="tl-grid">
            <svg aria-hidden="true" style={{ position: 'absolute', left: 'var(--lw)', top: 0, width: 'calc(100% - var(--lw))', height: 174, overflow: 'visible', pointerEvents: 'none' }}>
              <line x1={`${nowX}%`} y1="0" x2={`${nowX}%`} y2="174" stroke="#0F766E" strokeWidth="1" strokeDasharray="2 3" opacity=".5" />
              {lines.map((l, i) => <line key={i} x1={`${l.a.x}%`} y1={l.a.y} x2={`${l.b.x}%`} y2={l.b.y} stroke="#C2410C" strokeWidth="2" strokeDasharray="5 4" />)}
            </svg>
            {LANES.map((lane) => (
              <Lane key={lane.key} lane={lane} r={rendered[lane.key]} highlight={highlight} fresh={fresh} now={now} onPick={onPick} />
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'var(--lw) minmax(0,1fr)' }}>
            <div />
            <div style={{ position: 'relative', height: 18 }}>
              {tk.map((t) => <span key={t.x} className="mono xs muted" style={{ position: 'absolute', left: `${((t.x - w.start) / (w.end - w.start)) * 100}%`, transform: 'translateX(-50%)' }}>{t.label}</span>)}
              <span className="mono xs" style={{ position: 'absolute', left: `${nowX}%`, transform: 'translateX(-70%)', top: 0, color: 'var(--teal)', fontWeight: 600, background: '#fff', paddingLeft: 4 }}>TODAY</span>
            </div>
          </div>
        </div>
      </div>
      {connection && (
        <div className="connect-note"><b>Connected across time:</b> {connection.text} · <b>{connection.gap} apart</b>. The information already existed. The agent connected it.</div>
      )}
    </div>
  );
}

function Lane({ lane, r, highlight, fresh, now, onPick }) {
  const cls = lane.key;
  return (
    <>
      <div className="lane-label" style={{ color: lane.color }}>{lane.label}</div>
      <div className="lane">
        {r.groups.map((g, i) => {
          if (g.length === 1) return <Dot key={g[0].e.id} it={g[0]} cls={cls} now={now} onPick={onPick} />;
          const x = g.reduce((s, it) => s + it.x, 0) / g.length;
          return <button key={i} className={`cluster ${cls}`} style={{ left: `${x}%` }} title={g.map((it) => `${fmtDate(it.e.t)} · ${titleOf(it.e)}`).join('\n')} onClick={() => onPick(g[g.length - 1].e)}>{g.length}</button>;
        })}
        {r.solo.map((it) => <Dot key={it.e.id} it={it} cls={cls} now={now} onPick={onPick} hit={highlight.has(it.e.id)} isNew={fresh.has(it.e.id)} label />)}
      </div>
    </>
  );
}

function Dot({ it, cls, now, onPick, hit, isNew, label }) {
  const e = it.e;
  const shape = e.kind === 'review' ? 'dec' : cls;
  const tip = `${fmtDate(e.t)} · ${relTime(e.t, now)}\n${titleOf(e)}\n${provText(e)}`;
  const short = cls === 'find' ? (e.kind === 'review' ? 'decision' : `${e.data.finding} v${e.data.version}`) : `${fmtDate(e.t).replace(/^\d+ /, '')} · ${e.provenance?.label?.toLowerCase() || ''}`;
  return (
    <>
      <button className={`dot ${shape}${hit ? ' hit' : ''}${isNew ? ' new' : ''}`} style={{ left: `${it.x}%` }} title={tip} aria-label={tip} onClick={() => onPick(e)} />
      {label && (hit || isNew) && <span className="dlabel" style={{ left: `${it.x}%`, top: cls === 'obs' ? 42 : 2, transform: it.x > 82 ? 'translateX(-100%)' : it.x < 12 ? 'none' : 'translateX(-50%)' }}>{short}</span>}
    </>
  );
}

export { gapText };
