import { project, openWatch, fmtDate, titleOf, provText, plainStatus } from '../client.js';

const LAYER_BG = { record: ['#E6EBEA', 'var(--ink2)'], observation: ['#FDE7D8', 'var(--coral-m)'], finding: ['var(--violet-l)', 'var(--violet-d)'], decision: ['#E0ECF8', '#1D4E89'] };
const hhmm = (t) => t.slice(11, 16);
const when = (t, today) => (t.slice(0, 10) === today ? `today ${hhmm(t)}` : fmtDate(t));

// record ids and alert codes stay in the internal log, not in the text a person reads
const noCodes = (t) => String(t || '').replace(/\s*\((?:[EF]-?\d+(?:,\s*|\s+and\s+)?)+\)/g, '').replace(/\b(?:see\s+)?[EF]-?\d+\b,?\s*/gi, '').replace(/\s+([.,;])/g, '$1');

export function reassessments(log) {
  return log.filter((e) => e.kind === 'finding_version' && e.data.version > 1).sort((a, b) => a.seq - b.seq);
}

function Boxes({ b }) {
  return (
    <div>
      <div className="boxes">
        {Array.from({ length: b.support }).map((_, i) => <span key={`s${i}`} style={{ background: 'var(--teal)' }} />)}
        {Array.from({ length: b.against }).map((_, i) => <span key={`a${i}`} style={{ background: 'var(--coral)' }} />)}
        {Array.from({ length: b.missing }).map((_, i) => <span key={`m${i}`} style={{ border: '1px dashed var(--faint)' }} />)}
      </div>
      <span className="xs muted">{b.support} support · {b.against} against · {b.missing} missing</span>
    </div>
  );
}

export default function WhatChanged({ log, versionId, onSelect, onClose, onReview, today }) {
  const all = reassessments(log);
  const next = log.find((e) => e.id === versionId) || all[all.length - 1];
  if (!next) return null;
  const fid = next.data.finding;
  const prev = log.filter((e) => e.kind === 'finding_version' && e.data.finding === fid && e.data.version === next.data.version - 1)[0];
  const trigger = log.find((e) => e.id === next.data.trigger);
  const run = log.find((e) => e.kind === 'run' && e.data.cycle === next.data.cycle);
  const before = project(log.filter((e) => e.seq < trigger.seq));
  const after = project(log.filter((e) => e.seq <= run.seq));
  const wBefore = openWatch(before), wAfter = openWatch(after);
  const afterIds = new Set(wAfter.map((w) => w.id)), beforeMap = Object.fromEntries(wBefore.map((w) => [w.id, w]));
  const briefPrev = before.brief[fid], briefNext = after.brief[fid];
  const byId = Object.fromEntries(log.map((e) => [e.id, e]));
  const newEv = next.data.evidence.filter((id) => !prev?.data.evidence.includes(id));
  const raw = [...new Set([...(prev?.data.evidence || []), ...next.data.evidence])].map((id) => byId[id]).filter(Boolean).sort((a, b) => (a.t < b.t ? -1 : 1));
  const ribbon = [];
  for (const e of raw) {
    const last = ribbon[ribbon.length - 1];
    if (last && e.layer === 'observation' && last.layer === 'observation' && e.id !== trigger.id && last.id !== trigger.id) { last.group = [...(last.group || [last]), e]; }
    else ribbon.push({ ...e });
  }
  const xp = next.data.explanation;

  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="What changed">
        <div className="mh">
          <h2>What changed</h2>
          <span className="mono xs muted">demo date {when(trigger.t, today)}</span>
          <div style={{ flex: 1 }} />
          <div className="seg">
            {all.map((v) => <button key={v.id} className={v.id === next.id ? 'on' : ''} onClick={() => onSelect(v.id)}>Update {v.data.version}</button>)}
          </div>
          <button className="btn" aria-label="Close" onClick={onClose}>×</button>
        </div>

        <div className="ribbon">
          <span className="b muted">TIME</span>
          {ribbon.map((e, i) => {
            const [bg, c] = LAYER_BG[e.layer] || LAYER_BG.record;
            return <span key={e.id} style={{ display: 'contents' }}>{i > 0 && <span className="muted">→</span>}<span className="rb" style={{ background: bg, color: c, fontWeight: e.id === trigger.id ? 700 : 400 }}>{e.group ? `${fmtDate(e.group[0].t).replace(/ \d{4}$/, '')} – ${fmtDate(e.group[e.group.length - 1].t)} · ${e.group.length} parent notes` : `${when(e.t, today)} · ${e.kind === 'lab_result' ? `${e.data.test} ${e.data.value} ${e.data.unit}` : (e.provenance?.label || '').toLowerCase()}`}</span></span>;
          })}
          <span className="muted">→</span><span className="rb" style={{ background: 'var(--violet)', color: '#fff', fontWeight: 700 }}>Updated alert</span>
        </div>

        <div className="mb">
          <div className="story4">
            <div className="s4" style={{ border: '1.5px dashed #9A93CF', background: '#FAFAFD' }}>
              <span className="k muted">1 · PREVIOUS ALERT · {prev ? when(prev.t, today).toUpperCase() : ''}</span>
              <span className="v">{prev?.data.statement}</span>
              <span className="xs muted">Update {prev?.data.version} · {plainStatus(prev?.data.status)}</span>
            </div>
            <div className="arrow">→</div>
            <div className="s4" style={{ border: `1.5px solid ${trigger.layer === 'observation' ? 'var(--coral)' : '#8A989C'}`, background: trigger.layer === 'observation' ? 'var(--coral-l)' : '#F6F8F7' }}>
              <span className="k" style={{ color: trigger.layer === 'observation' ? 'var(--coral-m)' : 'var(--ink2)' }}>2 · NEW INFORMATION · {when(trigger.t, today).toUpperCase()}</span>
              <span className="v">{titleOf(trigger)}</span>
              <span className="xs muted">{provText(trigger)}</span>
            </div>
            <div className="arrow">→</div>
            <div className="s4" style={{ border: '1px solid var(--line2)' }}>
              <span className="k muted">3 · RE-CHECK</span>
              <span className="v">{/^Closed/.test(next.data.status) ? 'Closed by the doctor’s decision' : next.data.balance.against > (prev?.data.balance.against || 0) ? 'Evidence against it grew' : next.data.balance.support > (prev?.data.balance.support || 0) || next.data.balance.missing < (prev?.data.balance.missing || 0) ? 'Evidence for it got stronger' : 'The same evidence, read again'}</span>
              <span className="xs muted">{next.data.reason}</span>
            </div>
            <div className="arrow">→</div>
            <div className="s4" style={{ border: '2px dashed var(--violet)', background: '#F4F2FD' }}>
              <span className="k" style={{ color: 'var(--violet-d)' }}>4 · UPDATED ALERT · {when(next.t, today).toUpperCase()}</span>
              <span className="v">{next.data.statement}</span>
              <span className="xs" style={{ color: 'var(--violet-d)' }}>Update {next.data.version} · <b>{plainStatus(next.data.status)}</b></span>
            </div>
          </div>

          <div className="tracks">
            <div className="track">
              <div className="track-h" style={{ background: '#F4F2FD', color: 'var(--violet-d)' }}>HOW THE ALERT CHANGED{next.data.rows ? ' · EACH POSSIBLE CAUSE WEIGHED SEPARATELY' : ''}</div>
              {next.data.rows ? (
                <table className="tbl">
                  <thead><tr><th>Explanation</th><th>Supports it</th><th>Against it</th><th>Before</th><th>After</th></tr></thead>
                  <tbody>
                    {next.data.rows.map((r) => {
                      const pr = prev?.data.rows?.find((x) => x.key === r.key);
                      const changed = pr && pr.status !== r.status;
                      return (
                        <tr key={r.key}>
                          <td className="b">{r.label}</td>
                          <td>{r.supports}</td>
                          <td>{pr && pr.against !== r.against ? <span className="mark add">new</span> : null} {r.against}</td>
                          <td className="muted">{pr ? plainStatus(pr.status) : 'Not present'}</td>
                          <td>{changed || !pr ? <span className="mark">{plainStatus(r.status)}</span> : plainStatus(r.status)}{r.note && <div className="xs muted">{r.note}</div>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <table className="tbl">
                  <thead><tr><th /><th>Before · {prev && hhmm(prev.t)}</th><th>After · {hhmm(next.t)}</th></tr></thead>
                  <tbody>
                    {next.data.fields.map((f, i) => {
                      const pv = prev?.data.fields?.[i]?.value;
                      return <tr key={f.label}><td className="muted">{f.label}</td><td>{f.label === 'Status' ? plainStatus(pv) : pv}</td><td>{pv !== f.value ? <span className="mark">{f.label === 'Status' ? plainStatus(f.value) : f.value}</span> : (f.label === 'Status' ? plainStatus(f.value) : f.value)}</td></tr>;
                    })}
                    <tr><td className="muted">Evidence so far</td><td>{prev && <Boxes b={prev.data.balance} />}</td><td><Boxes b={next.data.balance} /></td></tr>
                  </tbody>
                </table>
              )}
              {newEv.length > 0 && <div className="xs" style={{ padding: '7px 10px', borderTop: '1px solid var(--line)' }}><span className="mark add">new evidence</span> {newEv.map((id) => byId[id] && `${titleOf(byId[id])} (${provText(byId[id])})`).join(' · ')}</div>}
            </div>

            <div className="track">
              <div className="track-h" style={{ background: 'var(--teal-l)', color: 'var(--teal-d)' }}>HOW THE NEXT STEPS CHANGED</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
                <div style={{ padding: '10px 12px', borderRight: '1px solid #EEF2F1', display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <div className="xs b muted">BEFORE · {hhmm(trigger.t)}</div>
                  {wBefore.map((w) => <div key={w.id} className="small">{w.text}</div>)}
                  {briefPrev && <div className="small">Doctor brief: “{briefPrev.text}”</div>}
                </div>
                <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <div className="xs b muted">AFTER · {hhmm(next.t)}</div>
                  {wBefore.filter((w) => !afterIds.has(w.id)).map((w) => <div key={w.id} className="small muted"><span style={{ color: 'var(--teal)' }}>✓ closed</span> <span style={{ textDecoration: 'line-through' }}>{w.text}</span></div>)}
                  {wAfter.map((w) => {
                    const b = beforeMap[w.id];
                    if (!b) return <div key={w.id} className="small mark add" style={{ display: 'block' }}>+ {w.text}</div>;
                    if (b.text !== w.text || b.priority !== w.priority) return <div key={w.id} className="small mark" style={{ display: 'block' }}>↕ {w.text}</div>;
                    return null;
                  })}
                  {(() => { const same = wAfter.filter((w) => beforeMap[w.id] && beforeMap[w.id].text === w.text && beforeMap[w.id].priority === w.priority); return same.length ? <div className="xs muted" title={same.map((w) => w.text).join('\n')}>= {same.length} unchanged</div> : null; })()}
                  {briefNext && briefNext.text !== briefPrev?.text && <div className="small mark" style={{ display: 'block' }}>Doctor brief rewritten:“{briefNext.text}”</div>}
                </div>
              </div>
            </div>
          </div>

          {xp && (
            <div className="panel" style={{ borderColor: 'var(--line2)' }}>
              <div className="ph">{xp.method === 'template' ? <span className="tag" style={{ background: 'var(--amber-l)', color: 'var(--amber-d)' }}>BACKUP EXPLANATION · the AI explanation was unavailable</span> : <span className="tag find">WHY IT CHANGED</span>}<span className="xs muted">every claim is linked to its source records</span></div>
              <div className="xp">
                {[['What changed', xp.what_changed], ['Why it changed', xp.why_it_changed], ['Which evidence changed', xp.evidence_changed], ['Which records were affected', xp.method === 'decision' ? xp.records_affected : (xp.cited_ids || []).map((id) => byId[id] && titleOf(byId[id])).filter(Boolean).join(' · ') || xp.records_affected], ['How the next action changed', xp.next_action_changed]].map(([k, v]) => (
                  <div key={k}><div className="small b">{k}</div><div className="small" style={{ color: 'var(--ink2)' }}>{noCodes(v)}</div></div>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => onReview(fid)}>Review this alert</button>
            <button className="btn" onClick={onClose}>Back to workspace</button>
          </div>
        </div>
      </div>
    </div>
  );
}
