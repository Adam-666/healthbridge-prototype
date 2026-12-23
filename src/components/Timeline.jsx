import { L } from '../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { fmtDate, relTime, titleOf, provText } from '../client.js';
import { gapText } from '../../lib/agent/memory.js';

const LANES = [
  { key: 'rec', get label() { return L('Medical records', 'السجلات الطبية'); }, color: 'var(--ink2)' },
  { key: 'obs', get label() { return L('Parent observations', 'ملاحظات الأهل'); }, color: 'var(--coral-m)' },
  { key: 'find', get label() { return L('Agent findings + decisions', 'تنبيهات المساعد وقرارات الطبيب'); }, color: 'var(--violet-d)' },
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

const SHORT = {
  lab_result: (d) => `${d.test} ${d.value_text ?? d.value}`,
  prescription: (d) => `Rx ${d.extracted?.generic || d.extracted?.medicine || ''}`.trim(),
  observation: (d) => (d.answers ? 'parent answer' : `“${d.text.split(/\s+/).slice(0, 3).join(' ')}…”`),
  allergy: (d) => d.title,
  clinical_fact: () => 'allergy confirmed',
  condition: (d) => d.title.split(' ').slice(-1)[0],
  medication_start: (d) => `${d.drug} start`,
  dose_change: (d) => `${d.drug} dose ↑`,
  diagnosis: (d) => d.title.split(' (')[0],
  imaging: (d) => d.title,
  birth: () => 'birth',
  finding_version: (d) => `${d.finding} v${d.version}`,
  review: (d) => `${d.finding} ${d.action.replace('_', ' ')}`,
};
export const shortOf = (e) => (SHORT[e.kind] ? SHORT[e.kind](e.data) : e.kind);

export default function Timeline({ m, now, zoom, setZoom, highlight, fresh, links, connection, onPick }) {
  const [picked, setPicked] = useState(null);
  const pick = (list) => { if (list.length === 1 && list[0].kind === 'finding_version') { onPick(list[0]); return; } setPicked(list); };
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
        <span className="small muted">{L('Every item sits where it happened in time', 'كل عنصر في مكانه من الزمن')}</span>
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
              <Lane key={lane.key} lane={lane} r={rendered[lane.key]} highlight={highlight} fresh={fresh} now={now} onPick={pick} labels={zoom !== '8y'} />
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
      <div className="tlhint xs muted"><span className="lg rec" /> medical record <span className="lg obs" /> parent note <span className="lg find" /> AI finding <span className="lg dec" /> clinician decision · numbers are several items close together · <b>click any mark to see it</b>{zoom === '8y' ? ' · zoom in to read labels' : ''}</div>
      {picked && (
        <div className="picked">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b className="small">{picked.length > 1 ? `${picked.length} items close together` : 'Selected item'}</b><div style={{ flex: 1 }} /><button className="btn sm" aria-label="Close" onClick={() => setPicked(null)}>×</button></div>
          {picked.map((e) => (
            <div key={e.id} className="pitem">
              <span className={`prov ${e.provenance?.source}`}>{e.kind === 'finding_version' ? 'AI finding' : e.kind === 'review' ? 'Clinician decision' : e.kind === 'observation' ? 'Parent note' : 'Record'}</span>{' '}
              <span className="small">{titleOf(e)}</span>
              <div className="xs muted">{fmtDate(e.t)} · {relTime(e.t, now)} · {provText(e) || e.provenance?.label}{e.provenance?.label && provText(e) !== e.provenance?.label ? ` · ${e.provenance.label}` : ''}</div>
              {e.kind === 'finding_version' && <button className="btn ghost sm" onClick={() => onPick(e)}>{L('Open the alert →', 'افتح التنبيه ←')}</button>}
            </div>
          ))}
        </div>
      )}
      {connection && (
        <div className="connect-note"><b>Connected across time:</b> {connection.text}{connection.gap ? <> · <b>{connection.gap} apart</b></> : null}. The information already existed. The agent connected it.</div>
      )}
    </div>
  );
}

function Lane({ lane, r, highlight, fresh, now, onPick, labels }) {
  const cls = lane.key;
  return (
    <>
      <div className="lane-label" style={{ color: lane.color }}>{lane.label}</div>
      <div className="lane">
        {r.groups.map((g, i) => {
          if (g.length === 1) return <Dot key={g[0].e.id} it={g[0]} cls={cls} now={now} onPick={onPick} small={labels} up={i % 2 === 1} />;
          const x = g.reduce((s, it) => s + it.x, 0) / g.length;
          return <button key={i} className={`cluster ${cls}`} style={{ left: `${x}%` }} title={g.map((it) => `${fmtDate(it.e.t)} · ${titleOf(it.e)}`).join('\n')} onClick={() => onPick(g.map((it) => it.e))}>{g.length}</button>;
        })}
        {r.solo.map((it, i) => <Dot key={it.e.id} it={it} cls={cls} now={now} onPick={onPick} hit={highlight.has(it.e.id)} isNew={fresh.has(it.e.id)} label={!r.solo.slice(0, i).some((o) => Math.abs(o.x - it.x) < 6)} />)}
      </div>
    </>
  );
}

function Dot({ it, cls, now, onPick, hit, isNew, label, small, up }) {
  const e = it.e;
  const shape = e.kind === 'review' ? 'dec' : cls;
  const tip = `${fmtDate(e.t)} · ${relTime(e.t, now)}\n${titleOf(e)}\n${provText(e)}`;
  const short = cls === 'find' ? (e.kind === 'review' ? 'decision' : `${e.data.finding} v${e.data.version}`) : `${fmtDate(e.t).replace(/^\d+ /, '')} · ${e.provenance?.label?.toLowerCase() || ''}`;
  return (
    <>
      <button className={`dot ${shape}${hit ? ' hit' : ''}${isNew ? ' new' : ''}`} style={{ left: `${it.x}%` }} title={tip} aria-label={tip} onClick={() => onPick([e])} />
      {small && !(label && (hit || isNew)) && it.x < 94 && <span className={`slabel${up ? ' up' : ''}`} style={{ left: `${it.x}%`, transform: it.x > 88 ? 'translateX(-100%)' : it.x < 8 ? 'none' : 'translateX(-50%)' }}>{shortOf(e)}</span>}
      {label && (hit || isNew) && <span className="dlabel" style={{ left: `${it.x}%`, top: cls === 'obs' ? 42 : 2, transform: it.x > 82 ? 'translateX(-100%)' : it.x < 12 ? 'none' : 'translateX(-50%)' }}>{short}</span>}
    </>
  );
}

export { gapText };
