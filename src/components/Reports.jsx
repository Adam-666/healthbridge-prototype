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
// a newer record that arrived is not the same as a doctor's review: it keeps its own label until a clinician confirms it
const awaiting = (b) => b.priority === 'info' && /^Updated/.test(b.f.status || '');
const rank = (b) => (awaiting(b) ? 2.5 : ['urgent', 'high', 'normal', 'info'].indexOf(b.priority));

// the first thing the doctor reads: what arrived since the last visit and why it matters
const SYM = (x) => x.replace(/_/g, ' ');
function WhatsNew({ s }) {
  const DAY = 864e5, nowMs = new Date(s.now).getTime(), within = (t, d) => nowMs - new Date(t).getTime() <= d * DAY;
  const rows = [];
  for (const d of (s.documents || []).filter((x) => within(x.t, 21))) {
    const doc = d.data.document || {};
    const kind = { prescription: 'Prescription', lab_report: 'Lab report', imaging_report: 'Imaging report' }[doc.document_type] || 'Visit / discharge note';
    rows.push([`${kind}${doc.department ? ` · ${doc.department}` : ''} (${doc.document_date || fmtDate(d.t)})`, `Read: ${(doc.medicines || []).length} medicine(s), ${(doc.lab_tests || []).length} result(s), ${(doc.follow_up || []).length} follow-up(s)`, 'Compared with his record; differences are listed under “Needs your review”']);
  }
  for (const x of s.meds.filter((y) => within(y.since, 30))) rows.push([`New prescription (${fmtDate(x.since)})`, `${x.name}${x.dose ? ` · ${x.dose}` : ''}`, 'Checked against his allergies, current medicines and official drug labels']);
  for (const x of s.meds.filter((y) => y.change && !within(y.since, 30))) rows.push(['Medicine change', `${x.name}: ${x.change}`, 'Context for the symptoms below']);
  const notes = s.notes30.filter((o) => (o.data.extracted?.symptoms || []).some((y) => y !== 'other'));
  if (notes.length) {
    const count = {}; notes.forEach((o) => o.data.extracted.symptoms.filter((y) => y !== 'other').forEach((y) => { count[y] = (count[y] || 0) + 1; }));
    rows.push([`Parent notes (${fmtDate(notes[0].t)} – ${fmtDate(notes[notes.length - 1].t)})`, Object.entries(count).map(([k, v]) => `${SYM(k)} ×${v}`).join(', '), 'Reported by the family, in their words below; not a diagnosis']);
  }
  for (const l of s.labs.filter((y) => within(y.last.t, 21))) rows.push([`Lab result (${fmtDate(l.last.t)})`, `${l.last.data.test_as_written || l.test} ${l.last.data.value_text ?? l.last.data.value} ${l.last.data.unit || ''}`, l.last.data.range_high != null && l.last.data.value > l.last.data.range_high ? 'Above the range on its report' : 'Within the range on its report']);
  if (!rows.length) return null;
  return (<>
    <h4>What is new since the last visit</h4>
    <table className="rtbl"><thead><tr><th>Source</th><th>New information</th><th>Why it matters</th></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}><td>{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td></tr>)}</tbody></table>
  </>);
}

export function DoctorReport({ s, onClose }) {
  const brief = s.findings.filter((f) => f.brief).map((f) => ({ ...f.brief, f })).sort((a, b) => rank(a) - rank(b));
  return (
    <Sheet title={L('Doctor visit report', 'ملاحظة لطبيبه قبل الزيارة')} onClose={onClose} actions={<button className="btn sm primary" onClick={() => window.print()}>{L('Print / save as PDF', 'اطبع أو احفظ PDF')}</button>}>
      {isAr() && <div className="banner no-print" style={{ background: 'var(--teal-l)', color: 'var(--teal-d)' }}>هذه الملاحظة مكتوبة بالإنجليزية لأنها موجّهة للطبيب، وهي لغة التقارير الطبية عادةً. اطبعها أو احفظها PDF وأعطها له في الزيارة.</div>}
      <div className="rep" dir="ltr" lang="en">
        <div className="rhead">
          <div><div className="rtitle">Pre-visit report · {s.patient.name}</div><div className="small muted">{s.age} years · born {fmtDate(s.patient.born)} · {s.patient.sex} · prepared {fmtDate(s.now)} {s.now.slice(11, 16)} by HealthBridge AI</div></div>
          <div className="rlogo"><img src="/favicon-32.png" alt="" /> HealthBridge AI</div>
        </div>
        <div className="rnote">Items under <b>Needs your review</b> are suggestions from HealthBridge for you to decide on, not diagnoses. Every line shows where it came from. Synthetic patient · prototype.</div>

        <WhatsNew s={s} />

        <h4>1 · Needs your review</h4>
        {!brief.length && <div className="small muted">No open findings.</div>}
        {brief.map((b) => (
          <div key={b.f.id} className={`ritem p-${awaiting(b) ? 'normal' : b.priority}`}>
            <span className="rp">{awaiting(b) ? 'Received · awaiting confirmation' : PR[b.priority]}</span>
            <div><div>{b.text}</div><div className="xs muted">Suggested by HealthBridge ({b.f.id}) · {b.f.status}{b.f.review ? ` · clinician: ${b.f.review.data.action.replace('_', ' ')} “${b.f.review.data.reason}” (${b.f.review.data.reviewer}, ${fmtDate(b.f.review.t)})` : ' · not yet reviewed'}</div></div>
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
            <div className="small">{e.meds.length ? e.meds.join(' · ') : 'Current medicine list needs checking with his doctor'}</div>
            <div className="elabel">{B('Emergency contact', 'للتواصل في الطوارئ')}</div>
            <div className="small">{e.contact}</div>
          </div>
          <div className="eqr">
            {qr ? <img src={qr} alt="QR code with this emergency information" /> : <div className="ph" />}
            <div className="xs">{L('Scan to open this card on any phone. The details are written into the link itself (not saved on our server), so anyone who scans the code or gets the link can read them. Share it only with people you trust.', 'امسح الرمز لفتح البطاقة على أي هاتف. البيانات مكتوبة داخل الرابط نفسه (ولا تُحفظ على خادمنا)، لذا يستطيع قراءتها كل من يمسح الرمز أو يصله الرابط. شاركوه مع من تثقون به فقط.')}</div>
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
