import { L } from '../i18n.js';
import { fmtDate, relTime, titleOf, provText, factStatus, displayStatus, statusClass, plainStatus } from '../client.js';
import { allergyNote } from '../outputs.js';

function FactCard({ e, now, hit, m }) {
  const obs = e.kind === 'observation';
  return (
    <div className={`fcard${hit ? ' hit' : ''}${obs ? ' obs' : ''}`}>
      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
        <span className="tag fact">{L('FACT', 'معلومة')}</span>
        <span className={`prov ${e.provenance?.source}`}>{provText(e)}</span>
      </div>
      <div className="title">{titleOf(e)}</div>
      <div className="meta">{e.provenance?.label} · {fmtDate(e.t)} · {relTime(e.t, now)}<br />Status: <b style={{ color: 'var(--ink)' }}>{factStatus(e)}</b>{e.kind === 'allergy' && !e.data.reaction_details ? (() => { const o = m && allergyNote(m, e); return o ? L(` · family note, ${fmtDate(o.t)}: “${o.data.text}”`, ` · ملاحظة الأهل، ${fmtDate(o.t)}: «${o.data.text}»`) : L(' · no reaction described in this report', ' · لم يصف هذا التقرير التفاعل'); })() : ''}</div>
    </div>
  );
}

function FindingCard({ m, fid, now, onOpen }) {
  const f = m.findings[fid];
  const v = f.latest;
  const st = displayStatus(m, fid);
  return (
    <button className="fcard finding" onClick={() => onOpen(fid)}>
      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
        <span className="tag find">{L('AI FINDING', 'تنبيه من الذكاء الاصطناعي')}</span>
        <span className="prov ai" title="Finding number and version: a new version is created each time the agent reassesses it">AI-generated alert · version {v.data.version}</span>
        <span className={`status ${statusClass(st)}`}>{plainStatus(st)}</span>
      </div>
      <div className="title">{v.data.statement}</div>
      <div className="meta">{v.data.kind === 'contextual' ? 'Contextual pattern' : 'Rule-based'} · {fmtDate(v.t)} · {relTime(v.t, now)}<br />Evidence: {v.data.evidence.length} records · {f.versions.length > 1 ? `${f.versions.length} versions` : 'first version'}</div>
      <span className="small b" style={{ color: 'var(--teal)' }}>{L('Open the alert →', 'افتح التنبيه ←')}</span>
    </button>
  );
}

export default function Focus({ m, now, ids, hit, findingIds, onOpen }) {
  const byId = Object.fromEntries(m.events.map((e) => [e.id, e]));
  const pick = (layer) => ids.map((id) => byId[id]).filter((e) => e && e.layer === layer);
  const recs = pick('record'), obs = pick('observation');
  const cols = [
    { k: 'MEDICAL RECORDS', c: 'var(--ink2)', b: '#8A989C', items: recs },
    { k: 'PARENT OBSERVATIONS', c: 'var(--coral-m)', b: 'var(--coral-dot)', items: obs },
  ];
  return (
    <div className="focus">
      {cols.map((col) => (
        <div key={col.k}>
          <div className="fcol-h" style={{ color: col.c, borderColor: col.b }}><span>{col.k}</span><span>{col.items.length ? `${col.items.length} in focus` : ''}</span></div>
          {col.items.slice(0, 2).map((e) => <FactCard key={e.id} e={e} now={now} m={m} hit={hit.has(e.id)} />)}
          {col.items.length > 2 && <div className="xs muted">+{col.items.length - 2} more on the timeline</div>}
          {!col.items.length && <div className="xs muted">{L('Nothing in focus.', 'لا شيء هنا.')}</div>}
        </div>
      ))}
      <div>
        <div className="fcol-h" style={{ color: 'var(--violet-d)', borderColor: 'var(--violet)' }}><span>{L('AGENT FINDINGS', 'تنبيهات المساعد')}</span><span>{findingIds.length || ''}</span></div>
        {findingIds.map((fid) => <FindingCard key={fid} m={m} fid={fid} now={now} onOpen={onOpen} />)}
        {!findingIds.length && <div className="xs muted">{L('No findings in focus.', 'لا تنبيهات هنا.')}</div>}
      </div>
    </div>
  );
}
