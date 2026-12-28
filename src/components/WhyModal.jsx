// "Why was this flagged?": one compact window for the doctor (and judges) with the patient context, the rule and its
// source, what the agent knows and does not know, and the boundary of what it may do. Built from the record by code.
import { RULES, RULE_STATUS } from '../../lib/agent/knowledge.js';
import { titleOf } from '../client.js';
import { L, dateL, term, doseL } from '../i18n.js';
import { IxEvidence } from './DoctorScreen.jsx';

export default function WhyModal({ m, s, fid, onClose, onEvidence }) {
  const f = m.findings[fid]; if (!f) return null;
  const v = f.latest.data;
  const ids = Object.fromEntries(m.events.map((e) => [e.id, e]));
  const ev = (v.evidence || []).map((id) => ids[id]).filter(Boolean);
  const label = m.runs.flatMap((r) => r.data.external || []).reverse().find((r) => r.ok && r.found && Array.isArray(r.matches) && (v.drug ? r.drug === v.drug : true));
  const alt = [...m.labs].filter((l) => l.data.test === 'ALT').sort((a, b) => (a.t < b.t ? 1 : -1))[0];
  const rows = [
    [L('Age', 'العمر'), `${s.age} ${L('years', 'سنوات')}`],
    [L('Weight', 'الوزن'), m.weight ? `${m.weight.data.value} kg` : L('not recorded', 'غير مسجّل')],
    [L('Allergies', 'الحساسية'), s.allergies.map((a) => term(a.title)).join(' · ') || L('none active', 'لا توجد')],
    [L('Current and newly prescribed medicines', 'الأدوية الحالية والموصوفة حديثاً'), s.meds.map((x) => `${x.name} ${doseL(x.dose) || ''}`).join(' · ')],
    ...(alt ? [[L('Latest ALT', 'آخر ALT'), `${alt.data.value} ${alt.data.unit} · ${dateL(alt.t)} (${alt.data.range_low}–${alt.data.range_high})`]] : []),
  ];
  return (
    <div className="scrim" onClick={onClose}>
      <div className="whym" role="dialog" aria-label={L('Why was this flagged?', 'لماذا ظهر هذا التنبيه؟')} onClick={(e) => e.stopPropagation()}>
        <div className="whyh"><span className="xs">{L('EXPLAINABLE AI · WHY THIS WAS FLAGGED', 'ذكاء اصطناعي قابل للتفسير · لماذا ظهر التنبيه')}</span><b dir="auto">{v.statement}</b><button aria-label={L('Close', 'إغلاق')} onClick={onClose}>×</button></div>
        <div className="whyb">
          <section><h4>👤 {L('Patient context', 'سياق المريض')}</h4>{rows.map(([k, x]) => <div key={k} className="kv"><span>{k}</span><b dir="auto">{x}</b></div>)}</section>
          <section className="rule"><h4>📘 {L('Rule and evidence', 'القاعدة والدليل')}</h4>
            {v.rules.map((r) => <div key={r} className="small"><span className="mono xs pill">{r}</span> {RULES[r]?.title}{RULES[r]?.reference && <div className="xs muted">{RULES[r].reference}</div>}</div>)}
            <div className="small" dir="auto" style={{ marginTop: 6 }}>{v.reason}</div>
            {label && <div className="xs" style={{ marginTop: 6 }}>{L('Official label (FDA): ', 'النشرة الرسمية (FDA): ')}{[...new Set(label.matches.map((q) => q.term))].join(', ')} · <a href={label.label?.dailymed} target="_blank" rel="noreferrer">DailyMed</a></div>}
            {v.type === 'drug_interaction' && <IxEvidence m={m} d={v} />}
            <div className="xs muted" style={{ marginTop: 4 }}>{RULE_STATUS}</div>
          </section>
          <section className="kn"><h4>✓ {L('What the agent knows', 'ما يعرفه المساعد')}</h4>
            <ul>{ev.slice(0, 6).map((e) => <li key={e.id}><span dir="auto">{titleOf(e)}</span> <span className="muted">· {dateL(e.t)}</span></li>)}{ev.length > 6 && <li className="muted">+{ev.length - 6}</li>}</ul>
          </section>
          <section className="dk"><h4>✕ {L('What the agent does not know', 'ما لا يعرفه المساعد')}</h4>
            {(v.missing || []).length ? <ul>{v.missing.map((x, i) => <li key={i} dir="auto">{x}</li>)}</ul> : <div className="small muted">{L('Nothing listed as missing for this alert.', 'لا شيء مسجّل كناقص لهذا التنبيه.')}</div>}
          </section>
          <section className="act"><h4>🩺 {L('Required action', 'المطلوب')}</h4><div className="small">{L('The treating doctor reviews and decides. The agent suggests and asks; it does not diagnose and it cannot change the record by itself.', 'الطبيب المعالج يراجع ويقرر. المساعد يقترح ويسأل، ولا يشخّص، ولا يستطيع تغيير السجل وحده.')}</div></section>
        </div>
        <div className="whyf"><button className="btn sm" onClick={() => { onClose(); onEvidence(fid); }}>{L('Full evidence and history', 'كل الأدلة والتاريخ')}</button><button className="btn sm primary" onClick={onClose}>{L('Close', 'إغلاق')}</button></div>
      </div>
    </div>
  );
}
