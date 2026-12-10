import { fmtDate, relTime, titleOf, provText, factStatus, displayStatus, statusClass } from '../client.js';
import { RULES, RULE_STATUS } from '../../lib/agent/knowledge.js';

function Step({ n, k, children, last, color }) {
  return (
    <div className="chain">
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}><div className="n" style={color ? { background: color } : null}>{n}</div>{!last && <div className="line" />}</div>
      <div style={{ paddingBottom: 16, flex: 1, minWidth: 0 }}><div className="k">{k}</div>{children}</div>
    </div>
  );
}

export default function FindingDrawer({ m, fid, now, onClose, onReview, onWhatChanged, role }) {
  const f = m.findings[fid];
  if (!f) return null;
  const v = f.latest.data;
  const st = displayStatus(m, fid);
  const byId = Object.fromEntries(m.events.map((e) => [e.id, e]));
  const prevEv = f.versions.length > 1 ? new Set(f.versions[f.versions.length - 2].data.evidence) : null;
  const reviews = m.reviews.filter((r) => r.data.finding === fid);
  return (
    <>
      <div className="scrim" style={{ background: 'rgba(19,35,43,.25)' }} onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={`Finding ${fid}`}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="tag find">AI FINDING</span>
            <span className={`status ${statusClass(st)}`}>{st.toUpperCase()}</span>
            <span className="xs muted">{fid} · {v.kind === 'contextual' ? 'contextual pattern' : 'rule-based'} · created {fmtDate(f.versions[0].t)}</span>
            <span className="xs muted">How to read it: <b>{fid}</b> is finding number {fid.slice(1)}; <b>v{v.version}</b> is its version. When new evidence arrives the agent reassesses the finding and creates a new version, keeping every earlier one.</span>
            <div style={{ flex: 1 }} />
            <button className="btn sm" onClick={onClose} aria-label="Close">×</button>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {f.versions.map((x, i) => (
              <button key={x.id} className="btn sm" style={i === f.versions.length - 1 ? { background: 'var(--violet)', color: '#fff', borderColor: 'var(--violet)' } : { borderStyle: 'dashed', color: 'var(--violet-d)' }} onClick={() => (i > 0 ? onWhatChanged(x.id) : null)} title={i > 0 ? 'See what changed' : 'First version'}>
                v{x.data.version} · {x.t.slice(5, 10)} {x.t.slice(11, 16)}{i === f.versions.length - 1 ? ' · current' : ''}
              </button>
            ))}
          </div>
        </div>
        <div style={{ padding: '16px 18px' }}>
          <Step n="1" k="FINDING"><div style={{ fontSize: 15, fontWeight: 500, marginTop: 3 }}>{v.statement}.</div></Step>
          <Step n="2" k="REASON · PLAIN WORDS"><div style={{ fontSize: 14, color: 'var(--ink2)', marginTop: 3 }}>{v.reason}</div></Step>
          <Step n="3" k={`EVIDENCE · ${v.evidence.length} FACTS`}>
            <div style={{ marginTop: 6 }}>
              {v.evidence.map((id) => byId[id]).filter(Boolean).sort((a, b) => (a.t < b.t ? -1 : 1)).map((e) => (
                <div key={e.id} className={`ev${e.layer === 'observation' ? ' obs' : ''}`}>
                  <span className="mono xs" style={{ color: e.layer === 'observation' ? 'var(--coral-m)' : 'var(--muted)' }}>{fmtDate(e.t)}<br />{relTime(e.t, now)}</span>
                  <span><span className="tag fact">FACT</span> <b>{titleOf(e)}</b><br /><span className={`prov ${e.provenance?.source}`}>{provText(e)}</span> <span className="xs muted">· {e.provenance?.label} · {factStatus(e)}</span>{prevEv && !prevEv.has(e.id) && <span className="xs b" style={{ color: 'var(--teal-d)' }}> · new in v{v.version}</span>}</span>
                </div>
              ))}
              {v.rows && (
                <table className="tbl" style={{ marginTop: 6 }}>
                  <thead><tr><th>Explanation</th><th>Current reading</th></tr></thead>
                  <tbody>{v.rows.map((r) => <tr key={r.key}><td className="b">{r.label}</td><td>{r.status}{r.note && <div className="xs muted">{r.note}</div>}</td></tr>)}</tbody>
                </table>
              )}
              <div className="xs muted" style={{ marginTop: 4 }}>No confidence percentage is shown. The count of supporting, opposing and missing items is the honest signal: {v.balance.support} support · {v.balance.against} against · {v.balance.missing} missing.</div>
            </div>
          </Step>
          <Step n="4" k="REFERENCE">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 5 }}>
              {v.rules.map((r) => (
                <div key={r} className="small"><span className="mono xs" style={{ background: '#F1F4F3', borderRadius: 5, padding: '2px 6px' }}>{r}</span> {RULES[r]?.title}{RULES[r]?.reference && <div className="xs muted">{RULES[r].reference}</div>}</div>
              ))}
              <span className="xs b" style={{ background: 'var(--amber-l)', color: 'var(--amber-d)', borderRadius: 5, padding: '2px 7px', alignSelf: 'flex-start' }}>{RULE_STATUS.toUpperCase()}</span>
            </div>
          </Step>
          <Step n="5" k="HUMAN REVIEW">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 5 }}>
              {reviews.map((r) => <div key={r.id} className="small" style={{ background: '#F4F6F5', borderRadius: 7, padding: '6px 9px' }}>{fmtDate(r.t)} {r.t.slice(11, 16)} · <b>{r.data.action.replace('_', ' ')}</b> · {r.data.reviewer} · “{r.data.reason}”</div>)}
              {!reviews.length && <div className="small muted">Not reviewed yet.</div>}
              <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={() => onReview(fid)}>{role === 'clinician' ? 'Review this finding' : 'Switch to clinician and review'}</button>
            </div>
          </Step>
          <Step n="6" k="REASSESSMENT" last color="var(--teal)">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 5 }}>
              {f.versions.slice(1).map((x) => <div key={x.id} className="small">{fmtDate(x.t)} {x.t.slice(11, 16)} · cycle #{x.data.cycle} · v{x.data.version}: <b>{x.data.status}</b> · <button className="btn ghost small" onClick={() => onWhatChanged(x.id)}>What changed →</button></div>)}
              {f.versions.length === 1 && <div className="small muted">Not reassessed yet. Any new information that touches this finding starts a reassessment.</div>}
            </div>
          </Step>
        </div>
      </aside>
    </>
  );
}
