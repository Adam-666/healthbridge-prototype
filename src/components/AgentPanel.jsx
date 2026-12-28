import { L, isAr } from '../i18n.js';
import { useState } from 'react';
import { fmtDate } from '../client.js';

const ICON = { pending: '○', running: '◐', done: '✓', blocked: '⚠', skipped: '–', deferred: '⏸' };
export const ORIGIN = { mandatory: ['Safety check', 'req'], ai: ['Chosen by AI', 'ai'], triggered: ['Added: information was missing', 'trig'], fallback: ['Backup rule', 'fb'] };
export function OriginTag({ o }) { const x = ORIGIN[o]; return x ? <span className={`tag ${x[1]}`}>{x[0]}</span> : null; }
import { runTime as sec } from '../client.js';

export default function AgentPanel({ run, running, watch, lastChanges, error, onRetry }) {
  const [tech, setTech] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);
  if (!run) {
    return (
      <div className="panel">
        <div className="ph"><span className="t">{L('Agent', 'المساعد')}</span></div>
        <div className="small muted">{L('Waiting for new information. Every new event starts a review cycle automatically.', 'في انتظار معلومة جديدة. كل معلومة جديدة تبدأ دورة مراجعة تلقائياً.')}</div>
        <Watch watch={watch} lastChanges={lastChanges} />
      </div>
    );
  }
  const plan = run.plan || [];
  const skipped = plan.filter((p) => p.status === 'skipped');
  const shown = plan.filter((p) => p.status !== 'skipped');
  const done = plan.filter((p) => p.status === 'done').length;
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 15 }}>Agent · review cycle #{run.cycle}</b>
        <span className="mono xs muted">{running ? <><span className="spin" /> running</> : 'auto-started'} · story time (demo) {run.storyTime?.slice(11, 16)}</span>
      </div>
      {error && <div className="banner err">{error} <button className="btn sm" onClick={onRetry}>{L('Retry', 'حاول مرة أخرى')}</button></div>}

      <div className="panel" style={{ border: '1.5px solid var(--teal)' }}>
        <div className="ph" style={{ marginBottom: 4 }}><span className="t" style={{ color: 'var(--teal-d)' }}>{L('Review plan · shown before acting', 'خطة المراجعة · تظهر قبل التنفيذ')}</span><div style={{ flex: 1 }} /><span className="xs muted">{done} / {plan.length - skipped.length}</span></div>
        {run.understood && <div className="small" style={{ borderBottom: '1px solid #EEF2F1', paddingBottom: 6, marginBottom: 4, color: 'var(--ink2)' }}><b style={{ color: 'var(--ink)' }}>Understood{run.understood_by === 'ai' ? ' (AI)' : run.understood_by === 'parser' ? ' (rule parser)' : ''}:</b> {run.understood}</div>}
        {run.planner && <Planner p={run.planner} plan={plan} />}
        {!plan.length && <div className="small muted">{running ? L('Planning…', 'يضع الخطة…') : L('No checks needed for this event.', 'لا يحتاج هذا الحدث فحوصاً.')}</div>}
        {shown.map((p) => (
          <div key={p.id} className={`plan-i ${p.status}${p.added_at_ms != null ? ' added' : ''}`}>
            <span className="ic">{ICON[p.status]}</span>
            <span>
              {p.added_at_ms != null && <b style={{ color: 'var(--teal-d)' }}>+ added at {sec(p.added_at_ms)} </b>}
              <OriginTag o={p.origin || (p.source === 'ai' ? 'ai' : null)} /> {p.label} <span className="why">— {p.status === 'blocked' || (p.status === 'done' && p.result) ? p.result : p.reason}</span>
              {p.origin === 'ai' && p.reason && (p.status === 'done' || p.status === 'blocked') && <div className="xs" style={{ color: 'var(--violet-d)' }}>Why the planner chose it: {p.reason}</div>}
            </span>
          </div>
        ))}
        {plan.some((p) => p.origin) && <div className="xs muted" style={{ marginTop: 5 }}><OriginTag o="mandatory" /> safety check fixed by code, always runs · <OriginTag o="ai" /> selected by the AI planner, with its reason · <OriginTag o="triggered" /> added because information was missing</div>}
        {skipped.length > 0 && (
          <div className="xs muted" style={{ marginTop: 3 }}>
            {skipped.length} check skipped, with its reason · <button className="btn ghost xs" onClick={() => setShowSkipped(!showSkipped)}>{showSkipped ? 'hide' : 'show'}</button>
            {showSkipped && skipped.map((p) => <div key={p.id}>– {p.label}: {p.reason}</div>)}
          </div>
        )}
      </div>

      <div className="panel">
        <div className="ph" style={{ marginBottom: 6 }}><span className="t">{L('Agent activity · real events · run time', 'ما فعله المساعد · خطوات فعلية · وقت التنفيذ')}</span><div style={{ flex: 1 }} /><button className="btn ghost xs" onClick={() => setTech(!tech)}>{tech ? 'Hide' : 'Technical details'}</button></div>
        <div className="act">
          {(run.activity || []).map((a, i) => (
            <Line key={i} a={a} tech={tech} />
          ))}
          {running && <><span className="tm" /><span className="muted"><span className="spin" /></span></>}
        </div>
      </div>
      {(run.external || []).length > 0 && <Links items={run.external} />}
      <div className="panel"><Watch watch={watch} lastChanges={lastChanges} /></div>
    </>
  );
}

function Line({ a, tech }) {
  return (
    <>
      <span className="tm">{sec(a.t_ms)}</span>
      <span className={a.highlight ? 'hl' : ''}>{(a.origin === 'ai' || a.origin === 'triggered') && <><OriginTag o={a.origin} /> </>}<span dir="auto">{isAr() && a.ar ? a.ar : a.text}</span></span>
      {tech && a.tool && <span className="tech">{a.tool}{a.detail ? `\n${JSON.stringify(a.detail)}` : ''}</span>}
    </>
  );
}

function Watch({ watch, lastChanges }) {
  const opened = new Set((lastChanges || []).filter((c) => c.op === 'open').map((c) => c.id));
  const closed = (lastChanges || []).filter((c) => c.op === 'close');
  return (
    <div>
      <div className="ph" style={{ marginBottom: 4 }}><span className="t">{L('Watching now · next actions', 'يتابع الآن · الخطوات التالية')}</span></div>
      {!watch.length && !closed.length && <div className="small muted">{L('Nothing pending.', 'لا شيء معلّق.')}</div>}
      {watch.map((w) => (
        <div key={w.id} className="watch-i">
          {opened.has(w.id) && <span className="new">NEW</span>}
          {w.priority === 'urgent' && <span className="urgent-dot">!</span>}
          {w.text}{w.opened && !opened.has(w.id) && !/since/.test(w.text) ? <span className="xs muted"> · since {fmtDate(w.opened)}</span> : null}
        </div>
      ))}
      {closed.map((w) => <div key={`c-${w.id}`} className="watch-i closed">✓ {w.text}</div>)}
    </div>
  );
}

function Planner({ p, plan }) {
  const ai = plan.filter((x) => x.origin === 'ai').length;
  const req = plan.filter((x) => x.origin === 'mandatory').length;
  if (p.by !== 'ai') return <div className="xs muted" style={{ paddingBottom: 4 }}>{L(`Planner: ${p.reason}. The ${req} required safety checks ran as always.`, `المخطِّط: المخطِّط الذكي مشغول أو لم يجب، فاستُخدمت خطة السلامة الثابتة. وفحوص السلامة الإلزامية (${req}) اكتملت كالمعتاد.`)}</div>;
  return (
    <div className="xs" style={{ paddingBottom: 5, marginBottom: 4, borderBottom: '1px solid #EEF2F1', color: 'var(--ink2)' }}>
      <b>Planner (AI, {p.model}{p.ms ? `, ${(p.ms / 1000).toFixed(1)} s` : ''}):</b> {req} required checks fixed by code, then {ai} step{ai === 1 ? '' : 's'} chosen from {p.offered.length} available tools.
      {p.summary && <div style={{ fontStyle: 'italic' }}>“{p.summary}”</div>}
      {p.not_chosen?.length > 0 && <div className="muted">Not chosen for this event: {p.not_chosen.join(' · ')}</div>}
      {p.rejected?.length > 0 && <div className="muted">Rejected by validation: {p.rejected.map((r) => `${r.tool} (${r.why})`).join(' · ')}</div>}
    </div>
  );
}

function Links({ items }) {
  return (
    <div className="panel" style={{ border: '1.5px solid var(--violet-l)' }}>
      <div className="ph" style={{ marginBottom: 4 }}><span className="t">{L('Possible links to review · retrieved evidence', 'روابط محتملة للمراجعة · أدلة من المصادر')}</span></div>
      <div className="xs muted" style={{ marginBottom: 6 }}>Text below is quoted from official drug labels, not written by the AI. A label listing a reaction does not show that the medicine caused this one. The clinician decides.</div>
      {items.map((r, i) => (
        <div key={i} style={{ borderTop: i ? '1px solid #EEF2F1' : 'none', paddingTop: i ? 6 : 0, marginTop: i ? 6 : 0 }}>
          <div className="small"><b>{r.drug}</b> · searched for: {r.terms.join(', ')}</div>
          {r.relation && <div className="xs"><span className="tag req">Patient history</span> {r.relation}</div>}
          {!r.ok && <div className="xs" style={{ color: '#8C1D18' }}>Source unavailable: {r.error}. Nothing can be concluded from this search.</div>}
          {r.ok && !r.found && <div className="xs"><b>No relevant information was found in the sources searched.</b> This does not mean the medicine is safe or unrelated.{r.label ? ` Searched: ${r.searched_sections.join(', ')} of the label “${r.label.title}”.` : ` ${r.error || ''}`}</div>}
          {r.ok && r.found && r.matches.map((q, j) => (
            <div key={j} className="xs" style={{ margin: '3px 0 3px 8px', borderLeft: '3px solid var(--violet-l)', paddingLeft: 6 }}>
              <span className="muted">{q.section}:</span> “{q.text}”
            </div>
          ))}
          {r.label && <div className="xs muted">Source: {r.source} · {r.label.title}{r.label.manufacturer ? ` (${r.label.manufacturer})` : ''}{r.label.effective ? ` · label date ${r.label.effective}` : ''}{r.links?.dailymed && <> · <a href={r.links.dailymed} target="_blank" rel="noreferrer">open on DailyMed</a></>}</div>}
        </div>
      ))}
      <div className="xs muted" style={{ marginTop: 6 }}>Limits: US labels submitted by manufacturers (openFDA, updated weekly); UAE-approved labels may differ. Only the listed sections are searched, for the listed words.</div>
    </div>
  );
}
