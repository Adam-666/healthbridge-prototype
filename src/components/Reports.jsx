import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { fmtDate } from '../client.js';
import { emergencyData, emergencyUrl } from '../outputs.js';
import { L, isAr } from '../i18n.js';
// In Arabic, labels on the emergency card are shown in both languages: the card is read by ER staff as well as by family.
const B = (en, ar) => (isAr() ? `${en} · ${ar}` : en);

function Sheet({ title, onClose, children, actions }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal report" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="mh no-print"><h2 style={{ fontSize: 18 }}>{title}</h2><div style={{ flex: 1 }} />{actions}<button className="btn sm" aria-label={L('Close', 'إغلاق')} onClick={onClose}>×</button></div>
        <div className="mb print-area">{children}</div>
      </div>
    </div>
  );
}

const PR = { urgent: 'Urgent', high: 'Discuss', normal: 'Note', info: 'Resolved / reviewed' };

export function DoctorReport({ s, onClose }) {
  const brief = s.findings.filter((f) => f.brief).map((f) => ({ ...f.brief, f })).sort((a, b) => ['urgent', 'high', 'normal', 'info'].indexOf(a.priority) - ['urgent', 'high', 'normal', 'info'].indexOf(b.priority));
  return (
    <Sheet title={L('Doctor visit report', 'ملاحظة لطبيبه قبل الزيارة')} onClose={onClose} actions={<button className="btn sm primary" onClick={() => window.print()}>{L('Print / save as PDF', 'اطبع أو احفظ PDF')}</button>}>
      {isAr() && <div className="banner no-print" style={{ background: 'var(--teal-l)', color: 'var(--teal-d)' }}>هذه الملاحظة مكتوبة بالإنجليزية لأنها موجّهة للطبيب، وهي لغة التقارير الطبية عادةً. اطبعها أو احفظها PDF وأعطها له في الزيارة.</div>}
      <div className="rep" dir="ltr" lang="en">
        <div className="rhead">
          <div><div className="rtitle">Pre-visit report · {s.patient.name}</div><div className="small muted">{s.age} years · born {fmtDate(s.patient.born)} · {s.patient.sex} · prepared {fmtDate(s.now)} {s.now.slice(11, 16)} by HealthBridge AI</div></div>
          <div className="rlogo"><img src="/favicon-32.png" alt="" /> HealthBridge AI</div>
        </div>
        <div className="rnote">Synthetic patient · prototype. Items marked <b>AI finding</b> are suggestions for the clinician to review, not diagnoses. Every line shows where it came from.</div>

        <h4>1 · For discussion today</h4>
        {!brief.length && <div className="small muted">No open findings.</div>}
        {brief.map((b) => (
          <div key={b.f.id} className={`ritem p-${b.priority}`}>
            <span className="rp">{PR[b.priority]}</span>
            <div><div>{b.text}</div><div className="xs muted">AI finding {b.f.id}, version {b.f.version} · status: {b.f.status}{b.f.review ? ` · clinician: ${b.f.review.data.action.replace('_', ' ')} “${b.f.review.data.reason}” (${b.f.review.data.reviewer}, ${fmtDate(b.f.review.t)})` : ' · not yet reviewed'}</div></div>
          </div>
        ))}

        <h4>2 · Allergies</h4>
        {s.allergies.map((a) => <div key={a.id} className="rrow"><b>{a.title}</b> · {a.confirmed ? 'confirmed by clinician' : a.detail} <span className="xs muted">· {a.source}, {fmtDate(a.t)}</span></div>)}

        <h4>3 · Conditions and current illness</h4>
        {s.conditions.map((c) => <div key={c.id} className="rrow">{c.title} <span className="xs muted">· since {fmtDate(c.since)} · {c.source}</span></div>)}
        {s.acute && <div className="rrow">{s.acute.title} <span className="xs muted">· diagnosed {fmtDate(s.acute.since)}{s.acute.resolved ? ` · parent reports recovery ${fmtDate(s.acute.resolved)}` : ' · active'}</span></div>}

        <h4>4 · Medicines</h4>
        <table className="rtbl"><thead><tr><th>Medicine</th><th>Dose</th><th>Since</th><th>Changes / source</th></tr></thead>
          <tbody>{s.meds.map((x) => <tr key={x.name}><td>{x.name}{x.unlisted ? ' (active ingredient not confirmed)' : ''}{x.conflict ? <div style={{ color: '#8C1D18', fontWeight: 600 }}>⚠ {x.conflict}</div> : null}</td><td>{x.dose || '—'}</td><td>{fmtDate(x.since)}</td><td>{x.change || (x.prescribed ? `new prescription · ${x.source}` : '—')}</td></tr>)}</tbody></table>

        <h4>5 · Test results</h4>
        <table className="rtbl"><thead><tr><th>Test</th><th>Latest</th><th>Range on its report</th><th>Comparison</th><th>Earlier</th></tr></thead>
          <tbody>{s.labs.map((l) => <tr key={l.test}><td>{l.last.data.test_as_written || l.test}</td><td>{l.last.data.value_text ?? l.last.data.value} {l.last.data.unit} · {fmtDate(l.last.t)}</td><td>{l.range}</td><td>{l.state}</td><td>{l.history.slice(0, -1).map((h) => `${h.data.value} (${fmtDate(h.t).replace(/^\d+ /, '')})`).join(' · ') || '—'}</td></tr>)}</tbody></table>
        {s.imaging.length > 0 && <><h4>Imaging</h4>{s.imaging.map((i) => <div key={i.id} className="rrow"><b>{i.data.title}</b> · {fmtDate(i.t)}<div className="small">Impression (as written): “{i.data.impression || i.data.findings}”</div></div>)}</>}

        <h4>6 · What the parents noticed (last 30 days)</h4>
        {!s.notes30.length && <div className="small muted">No notes.</div>}
        {s.notes30.map((o) => { const sy = [...(o.data.extracted?.symptoms || []).filter((x) => x !== 'other'), ...(o.data.extracted?.other_symptoms || [])].map((x) => x.replace(/_/g, ' ')); return <div key={o.id} className="rrow">{fmtDate(o.t)} · <span dir="auto">“{o.data.text}”</span>{o.data.checkin ? ' · daily check-in' : ''}{o.data.answers_request ? ' · answer to the agent’s question about an earlier note' : ''}{sy.length ? <span className="muted"> · read as: {sy.join(', ')}</span> : ''}</div>; })}

        <h4>7 · Questions to settle at this visit</h4>
        {!s.questions.length && <div className="small muted">None open.</div>}
        <ol className="rq">{s.questions.map((q, i) => <li key={i}>{q.q} <span className="xs muted">({q.why})</span></li>)}</ol>
        <div className="rfoot">Prototype rules are not clinically validated. Lab values are compared only with the range printed on their own report. Generated from the family’s HealthBridge memory.</div>
      </div>
    </Sheet>
  );
}

export function EmergencyCard({ s, onClose }) {
  const e = emergencyData(s);
  const url = emergencyUrl(e);
  const [qr, setQr] = useState(null);
  useEffect(() => { QRCode.toDataURL(url, { margin: 2, width: 560, errorCorrectionLevel: 'L' }).then(setQr).catch(() => setQr(null)); }, [url]);
  return (
    <Sheet title={L('Emergency card', 'بطاقة الطوارئ')} onClose={onClose} actions={<button className="btn sm primary" onClick={() => window.print()}>{L('Print card', 'اطبع البطاقة')}</button>}>
      {isAr() && <div className="banner no-print" style={{ background: 'var(--teal-l)', color: 'var(--teal-d)' }}>اطبعها وضعها في حقيبة المدرسة أو مع الجدة. رمز QR يفتح البطاقة على أي هاتف دون تطبيق. لا يظهر عليها إلا ما هو موثّق أو أكّده الطبيب.</div>}
      <div className="ecard" dir="ltr">
        <div className="ehead"><span>🆘 EMERGENCY · MEDICAL INFORMATION</span><span>HealthBridge AI</span></div>
        <div className="ebody">
          <div className="emain">
            <div className="ename">{e.name}</div>
            <div className="small">Born {fmtDate(e.dob)} · {e.age} years · {e.sex} · weight {e.weight}</div>
            <div className="elabel">{B('Allergies', 'الحساسية')}</div>
            {e.allergies.map((a) => <div key={a} className="eallergy">⚠ {a}</div>)}
            {e.allergyNote && <div className="small">{e.allergyNote}</div>}
            {e.held.map((h) => <div key={h} className="eheld">⏸ {h}</div>)}
            <div className="elabel">{B('Conditions', 'الأمراض')}</div>
            <div className="small">{e.conditions.join(' · ')}</div>
            <div className="elabel">{B('Long-term medicines', 'أدوية دائمة')}</div>
            <div className="small">{e.meds.join(' · ')}</div>
            <div className="elabel">{B('Emergency contact', 'للتواصل في الطوارئ')}</div>
            <div className="small">{e.contact}</div>
          </div>
          <div className="eqr">
            {qr ? <img src={qr} alt="QR code with this emergency information" /> : <div className="ph" />}
            <div className="xs">Scan to open this card on any phone. The data is inside the link; nothing is stored on a server.</div>
          </div>
        </div>
        <div className="efoot">Only documented or clinician-confirmed information appears here. AI findings are held until a clinician reviews them. Updated {fmtDate(e.updated)} · synthetic patient</div>
      </div>
    </Sheet>
  );
}

export function EmergencyView({ e }) {
  return (
    <div className="eview">
      <div className="ecard">
        <div className="ehead"><span>🆘 EMERGENCY · MEDICAL INFORMATION</span><span>HealthBridge AI</span></div>
        <div className="ebody"><div className="emain">
          <div className="ename">{e.name}</div>
          <div className="small">Born {e.dob ? fmtDate(e.dob) : '—'} · {e.sex || ''} · weight {e.weight || '—'}</div>
          <div className="elabel">Allergies</div>
          {e.allergies.map((a) => <div key={a} className="eallergy">⚠ {a}</div>)}
            {e.allergyNote && <div className="small">{e.allergyNote}</div>}
          {e.held.map((h) => <div key={h} className="eheld">⏸ {h}</div>)}
          <div className="elabel">Conditions</div><div className="small">{e.conditions.join(' · ') || '—'}</div>
          <div className="elabel">Long-term medicines</div><div className="small">{e.meds.join(' · ') || '—'}</div>
          <div className="elabel">Emergency contact</div><div className="small">{e.contact}</div>
        </div></div>
        <div className="efoot">Snapshot from {e.updated ? fmtDate(e.updated) : '—'} · read-only · synthetic demo patient · not for clinical use</div>
      </div>
      <a className="btn" href="/">Open HealthBridge AI</a>
    </div>
  );
}
