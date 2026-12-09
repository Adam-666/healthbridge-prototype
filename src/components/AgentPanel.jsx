import { useState } from 'react';
import { fmtDate } from '../client.js';

const ICON = { pending: '○', running: '◐', done: '✓', blocked: '⚠', skipped: '–' };
const sec = (ms) => `+${(ms / 1000).toFixed(1)} s`;

export default function AgentPanel({ run, running, watch, lastChanges, error, onRetry }) {
  const [tech, setTech] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);
  if (!run) {
    return (
      <div className="panel">
        <div className="ph"><span className="t">Agent</span></div>
        <div className="small muted">Waiting for new information. Every new event starts a review cycle automatically.</div>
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
        <span className="mono xs muted">{running ? <><span className="spin" /> running</> : 'auto-started'} · story time {run.storyTime?.slice(11, 16)}</span>
      </div>
      {error && <div className="banner err">{error} <button className="btn sm" onClick={onRetry}>Retry</button></div>}

      <div className="panel" style={{ border: '1.5px solid var(--teal)' }}>
        <div className="ph" style={{ marginBottom: 4 }}><span className="t" style={{ color: 'var(--teal-d)' }}>Review plan · shown before acting</span><div style={{ flex: 1 }} /><span className="xs muted">{done} / {plan.length - skipped.length}</span></div>
        {run.understood && <div className="small" style={{ borderBottom: '1px solid #EEF2F1', paddingBottom: 6, marginBottom: 4, color: 'var(--ink2)' }}><b style={{ color: 'var(--ink)' }}>Understood{run.understood_by === 'ai' ? ' (AI)' : run.understood_by === 'parser' ? ' (rule parser)' : ''}:</b> {run.understood}</div>}
        {!plan.length && <div className="small muted">{running ? 'Planning…' : 'No checks needed for this event.'}</div>}
        {shown.map((p) => (
          <div key={p.id} className={`plan-i ${p.status}${p.added_at_ms != null ? ' added' : ''}`}>
            <span className="ic">{ICON[p.status]}</span>
            <span>
              {p.added_at_ms != null && <b style={{ color: 'var(--teal-d)' }}>+ added at {sec(p.added_at_ms)} </b>}
              {p.label} {p.source === 'ai' && <span className="tag ai">AI</span>} <span className="why">— {p.status === 'blocked' || (p.status === 'done' && p.result) ? p.result : p.reason}</span>
            </span>
          </div>
        ))}
        {skipped.length > 0 && (
          <div className="xs muted" style={{ marginTop: 3 }}>
            {skipped.length} check skipped, with its reason · <button className="btn ghost xs" onClick={() => setShowSkipped(!showSkipped)}>{showSkipped ? 'hide' : 'show'}</button>
            {showSkipped && skipped.map((p) => <div key={p.id}>– {p.label}: {p.reason}</div>)}
          </div>
        )}
      </div>

      <div className="panel">
        <div className="ph" style={{ marginBottom: 6 }}><span className="t">Agent activity · real events · run time</span><div style={{ flex: 1 }} /><button className="btn ghost xs" onClick={() => setTech(!tech)}>{tech ? 'Hide' : 'Technical details'}</button></div>
        <div className="act">
          {(run.activity || []).map((a, i) => (
            <Line key={i} a={a} tech={tech} />
          ))}
          {running && <><span className="tm" /><span className="muted"><span className="spin" /></span></>}
        </div>
        {run.stats && (
          <div className="xs muted" style={{ marginTop: 8, borderTop: '1px solid #EEF2F1', paddingTop: 6 }}>
            Measured: {(run.stats.duration_ms / 1000).toFixed(1)} s · LLM calls {run.stats.llm_calls}{run.stats.llm_failed ? ` (${run.stats.llm_failed} fell back to rules/templates)` : ''} · tokens {run.stats.tokens}
          </div>
        )}
      </div>
      <div className="panel"><Watch watch={watch} lastChanges={lastChanges} /></div>
    </>
  );
}

function Line({ a, tech }) {
  return (
    <>
      <span className="tm">{sec(a.t_ms)}</span>
      <span className={a.highlight ? 'hl' : ''}>{a.text}</span>
      {tech && a.tool && <span className="tech">{a.tool}{a.detail ? `\n${JSON.stringify(a.detail)}` : ''}</span>}
    </>
  );
}

function Watch({ watch, lastChanges }) {
  const opened = new Set((lastChanges || []).filter((c) => c.op === 'open').map((c) => c.id));
  const closed = (lastChanges || []).filter((c) => c.op === 'close');
  return (
    <div>
      <div className="ph" style={{ marginBottom: 4 }}><span className="t">Watching now · next actions</span></div>
      {!watch.length && !closed.length && <div className="small muted">Nothing pending.</div>}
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
