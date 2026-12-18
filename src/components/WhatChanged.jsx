import { L } from '../i18n.js';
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
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={L('What changed', 'ما الذي تغيّر')}>
        <div className="mh">
          <h2>{L('What changed', 'ما الذي تغيّر')}</h2>
          <span className="mono xs muted">{L('demo date', 'تاريخ التجربة')} {when(trigger.t, today)}</span>
          <div style={{ flex: 1 }} />
          <div className="seg">
            {all.map((v) => <button key={v.id} className={v.id === next.id ? 'on' : ''} onClick={() => onSelect(v.id)}>{L('Update', 'تحديث')} {v.data.version}</button>)}
          </div>
          <button className="btn" aria-label={L('Close', 'إغلاق')} onClick={onClose}>×</button>
        </div>

        <div className="ribbon">
          <span className="b muted">{L('TIME', 'الزمن')}</span>
          {ribbon.map((e, i) => {
            const [bg, c] = LAYER_BG[e.layer] || LAYER_BG.record;
            return <span key={e.id} style={{ display: 'contents' }}>{i > 0 && <span className="muted">→</span>}<span className="rb" style={{ background: bg, color: c, fontWeight: e.id === trigger.id ? 700 : 400 }}>{e.group ? `${fmtDate(e.group[0].t).replace(/ \d{4}$/, '')} – ${fmtDate(e.group[e.group.length - 1].t)} · ${e.group.length} ${L('parent notes', 'ملاحظات من الأهل')}` : `${when(e.t, today)} · ${e.kind === 'lab_result' ? `${e.data.test} ${e.data.value} ${e.data.unit}` : (e.provenance?.label || '').toLowerCase()}`}</span></span>;
          })}
          <span className="muted">→</span><span className="rb" style={{ background: 'var(--violet)', color: '#fff', fontWeight: 700 }}>{L('Updated alert', 'التنبيه بعد التحديث')}</span>
        </div>

        <div className="mb">
          <div className="story4">
            <div className="s4" style={{ border: '1.5px dashed #9A93CF', background: '#FAFAFD' }}>
              <span className="k muted">{L('1 · PREVIOUS ALERT', '1 · التنبيه السابق')} · {prev ? when(prev.t, today).toUpperCase() : ''}</span>
              <span className="v" dir="auto">{prev?.data.statement}</span>
              <span className="xs muted">{L('Update', 'تحديث')} {prev?.data.version} · {plainStatus(prev?.data.status)}</span>
            </div>
            <div className="arrow">→</div>
            <div className="s4" style={{ border: `1.5px solid ${trigger.layer === 'observation' ? 'var(--coral)' : '#8A989C'}`, background: trigger.layer === 'observation' ? 'var(--coral-l)' : '#F6F8F7' }}>
              <span className="k" style={{ color: trigger.layer === 'observation' ? 'var(--coral-m)' : 'var(--ink2)' }}>{L('2 · NEW INFORMATION', '2 · المعلومة الجديدة')} · {when(trigger.t, today).toUpperCase()}</span>
              <span className="v" dir="auto">{titleOf(trigger)}</span>
              <span className="xs muted">{provText(trigger)}</span>
            </div>
            <div className="arrow">→</div>
            <div className="s4" style={{ border: '1px solid var(--line2)' }}>
              <span className="k muted">{L('3 · RE-CHECK', '3 · إعادة الفحص')}</span>
              <span className="v">{/^Closed/.test(next.data.status) ? L('Closed by the doctor’s decision', 'أُغلق بقرار الطبيب') : next.data.balance.against > (prev?.data.balance.against || 0) ? L('Evidence against it grew', 'زادت الأدلة ضده') : next.data.balance.support > (prev?.data.balance.support || 0) || next.data.balance.missing < (prev?.data.balance.missing || 0) ? L('Evidence for it got stronger', 'قويت الأدلة المؤيدة له') : L('The same evidence, read again', 'الأدلة نفسها، قُرئت من جديد')}</span>
              <span className="xs muted" dir="auto">{next.data.reason}</span>
            </div>
            <div className="arrow">→</div>
            <div className="s4" style={{ border: '2px dashed var(--violet)', background: '#F4F2FD' }}>
              <span className="k" style={{ color: 'var(--violet-d)' }}>{L('4 · UPDATED ALERT', '4 · التنبيه بعد التحديث')} · {when(next.t, today).toUpperCase()}</span>
              <span className="v" dir="auto">{next.data.statement}</span>
              <span className="xs" style={{ color: 'var(--violet-d)' }}>{L('Update', 'تحديث')} {next.data.version} · <b>{plainStatus(next.data.status)}</b></span>
            </div>
          </div>

          <div className="tracks">
            <div className="track">
              <div className="track-h" style={{ background: '#F4F2FD', color: 'var(--violet-d)' }}>{L('HOW THE ALERT CHANGED', 'كيف تغيّر التنبيه')}{next.data.rows ? L(' · EACH POSSIBLE CAUSE WEIGHED SEPARATELY', ' · كل سبب محتمل يُوزن وحده') : ''}</div>
              {next.data.rows ? (
                <table className="tbl">
                  <thead><tr><th>{L('Explanation', 'التفسير')}</th><th>{L('Supports it', 'يؤيده')}</th><th>{L('Against it', 'يعارضه')}</th><th>{L('Before', 'قبل')}</th><th>{L('After', 'بعد')}</th></tr></thead>
                  <tbody>
                    {next.data.rows.map((r) => {
                      const pr = prev?.data.rows?.find((x) => x.key === r.key);
                      const changed = pr && pr.status !== r.status;
                      return (
                        <tr key={r.key}>
                          <td className="b">{r.label}</td>
                          <td>{r.supports}</td>
                          <td>{pr && pr.against !== r.against ? <span className="mark add">{L('new', 'جديد')}</span> : null} {r.against}</td>
                          <td className="muted">{pr ? plainStatus(pr.status) : L('Not present', 'لم يكن موجوداً')}</td>
                          <td>{changed || !pr ? <span className="mark">{plainStatus(r.status)}</span> : plainStatus(r.status)}{r.note && <div className="xs muted">{r.note}</div>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <table className="tbl">
                  <thead><tr><th /><th>{L('Before', 'قبل')} · {prev && hhmm(prev.t)}</th><th>{L('After', 'بعد')} · {hhmm(next.t)}</th></tr></thead>
                  <tbody>
                    {next.data.fields.map((f, i) => {
                      const pv = prev?.data.fields?.[i]?.value;
                      return <tr key={f.label}><td className="muted">{f.label}</td><td>{f.label === 'Status' ? plainStatus(pv) : pv}</td><td>{pv !== f.value ? <span className="mark">{f.label === 'Status' ? plainStatus(f.value) : f.value}</span> : (f.label === 'Status' ? plainStatus(f.value) : f.value)}</td></tr>;
                    })}
                    <tr><td className="muted">{L('Evidence so far', 'الأدلة حتى الآن')}</td><td>{prev && <Boxes b={prev.data.balance} />}</td><td><Boxes b={next.data.balance} /></td></tr>
                  </tbody>
                </table>
              )}
              {newEv.length > 0 && <div className="xs" style={{ padding: '7px 10px', borderTop: '1px solid var(--line)' }}><span className="mark add">{L('new evidence', 'دليل جديد')}</span> {newEv.map((id) => byId[id] && `${titleOf(byId[id])} (${provText(byId[id])})`).join(' · ')}</div>}
            </div>

            <div className="track">
              <div className="track-h" style={{ background: 'var(--teal-l)', color: 'var(--teal-d)' }}>{L('HOW THE NEXT STEPS CHANGED', 'كيف تغيّرت الخطوات التالية')}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
                <div style={{ padding: '10px 12px', borderRight: '1px solid #EEF2F1', display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <div className="xs b muted">{L('BEFORE', 'قبل')} · {hhmm(trigger.t)}</div>
                  {wBefore.map((w) => <div key={w.id} className="small">{w.text}</div>)}
                  {briefPrev && <div className="small">{L('Doctor brief:', 'ملخص الطبيب:')} “{briefPrev.text}”</div>}
                </div>
                <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <div className="xs b muted">{L('AFTER', 'بعد')} · {hhmm(next.t)}</div>
                  {wBefore.filter((w) => !afterIds.has(w.id)).map((w) => <div key={w.id} className="small muted"><span style={{ color: 'var(--teal)' }}>✓ {L('closed', 'أُغلق')}</span> <span style={{ textDecoration: 'line-through' }}>{w.text}</span></div>)}
                  {wAfter.map((w) => {
                    const b = beforeMap[w.id];
                    if (!b) return <div key={w.id} className="small mark add" style={{ display: 'block' }}>+ {w.text}</div>;
                    if (b.text !== w.text || b.priority !== w.priority) return <div key={w.id} className="small mark" style={{ display: 'block' }}>↕ {w.text}</div>;
                    return null;
                  })}
                  {(() => { const same = wAfter.filter((w) => beforeMap[w.id] && beforeMap[w.id].text === w.text && beforeMap[w.id].priority === w.priority); return same.length ? <div className="xs muted" title={same.map((w) => w.text).join('\n')}>= {same.length} {L('unchanged', 'بلا تغيير')}</div> : null; })()}
                  {briefNext && briefNext.text !== briefPrev?.text && <div className="small mark" style={{ display: 'block' }}>{L('Doctor brief rewritten:', 'أُعيدت كتابة ملخص الطبيب:')} “{briefNext.text}”</div>}
                </div>
              </div>
            </div>
          </div>

          {xp && (
            <div className="panel" style={{ borderColor: 'var(--line2)' }}>
              <div className="ph">{xp.method === 'template' ? <span className="tag" style={{ background: 'var(--amber-l)', color: 'var(--amber-d)' }}>{L('BACKUP EXPLANATION · the AI explanation was unavailable', 'شرح احتياطي · شرح الذكاء الاصطناعي لم يكن متاحاً')}</span> : <span className="tag find">{L('WHY IT CHANGED', 'لماذا تغيّر')}</span>}<span className="xs muted">{L('every claim is linked to its source records', 'كل جملة مربوطة بمصادرها')}</span></div>
              <div className="xp">
                {[[L('What changed', 'ما الذي تغيّر'), xp.what_changed], [L('Why it changed', 'لماذا تغيّر'), xp.why_it_changed], [L('Which evidence changed', 'أي الأدلة تغيّرت'), xp.evidence_changed], [L('Which records were affected', 'أي السجلات تأثرت'), xp.method === 'decision' ? xp.records_affected : (xp.cited_ids || []).map((id) => byId[id] && titleOf(byId[id])).filter(Boolean).join(' · ') || xp.records_affected], [L('How the next action changed', 'كيف تغيّرت الخطوة التالية'), xp.next_action_changed]].map(([k, v]) => (
                  <div key={k}><div className="small b">{k}</div><div className="small" style={{ color: 'var(--ink2)' }} dir="auto">{noCodes(v)}</div></div>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => onReview(fid)}>{L('Review this alert', 'راجِع هذا التنبيه')}</button>
            <button className="btn" onClick={onClose}>{L('Back to workspace', 'رجوع')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
