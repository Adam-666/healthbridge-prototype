import { useState } from 'react';
import { displayStatus, plainStatus } from '../client.js';
import { L, isAr } from '../i18n.js';

export function Modal({ title, onClose, children, narrow = true }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className={`modal${narrow ? ' narrow' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="mh"><h2 style={{ fontSize: 18 }}>{title}</h2><div style={{ flex: 1 }} /><button className="btn sm" aria-label={L('Close', 'إغلاق')} onClick={onClose}>×</button></div>
        <div className="mb">{children}</div>
      </div>
    </div>
  );
}

const ACTIONS = () => [
  ['accept', L('Accept the alert', 'قبول التنبيه'), L('Agree with what the agent found', 'أوافق على ما وجده المساعد')],
  ['dismiss', L('Reject the alert', 'رفض التنبيه'), L('Closed, kept in the history', 'يُغلق ويبقى في التاريخ')],
  ['review_later', L('Review later', 'المراجعة لاحقاً'), L('Stays open', 'يبقى مفتوحاً')],
  ['need_info', L('Need more information', 'أحتاج معلومات إضافية'), L('The agent asks the parent first', 'يسأل المساعد الأهل أولاً')],
];
const REASONS = () => ({ accept: L('Consistent with evidence.', 'متّسق مع الأدلة.'), dismiss: L('Contradicted by newer evidence.', 'تعارضه أدلة أحدث.'), review_later: L('Awaiting lab results.', 'في انتظار نتائج التحاليل.'), need_info: L('Missing information decides the next step.', 'المعلومة الناقصة تحدد الخطوة التالية.') });
const E_REASON = () => L('Write a review reason first.', 'اكتب سبب القرار أولاً.');
const E_EVID = () => L('Write the evidence.', 'اكتب الدليل.');
const E_MISS = () => L('Write what is missing.', 'اكتب ما الناقص.');

export function ReviewDialog({ m, fid, preset = {}, onSubmit, onClose, busy }) {
  const f = m.findings[fid];
  const v = f.latest.data;
  const [action, setAction] = useState(preset.action || 'accept');
  const [reason, setReason] = useState(preset.reason || '');
  // a ready, plain question the doctor can edit: for a missing repeat test, ask whether it was done and for the report
  const [question, setQuestion] = useState(preset.question || (v.type === 'follow_up_missing' && v.test
    ? L(`Has Youssef had a new ${v.test} test? If yes, please upload the report.`, `هل أجرى يوسف تحليل ${v.test} جديداً؟ إن كان نعم، فارفعوا التقرير من فضلكم.`) : ''));
  const [ask, setAsk] = useState('parent');
  const [fact, setFact] = useState(preset.record_fact ?? false);
  const [err, setErr] = useState(null);
  const canFact = v.type === 'allergy_conflict' && v.status === 'Strengthened';
  // a records-disagree alert about an allergy: the doctor may remove the allergy, with written evidence
  const rmCls = v.type === 'inconsistency' && /^allergy:[^:]+$/.test(v.key || '') ? v.key.split(':')[1] : null;
  const rmAllergy = rmCls ? m.allergies.find((a) => a.data.cls === rmCls) : null;
  const [remove, setRemove] = useState(false);
  const [evidence, setEvidence] = useState('');
  const factObj = { title: 'Allergy: amoxicillin-clavulanate · serious reaction in 2022', substance: 'amoxicillin-clavulanate', cls: 'penicillin', severity: 'severe' };
  function submit() {
    if (!reason.trim()) { setErr(E_REASON()); return; }
    if (action === 'accept' && remove && !evidence.trim()) { setErr(E_EVID()); document.getElementById('ev')?.focus(); return; }
    if (action === 'need_info' && !question.trim()) { setErr(E_MISS()); document.getElementById('q')?.focus(); return; }
    onSubmit({ finding: fid, action, reason: reason.trim(), reviewer: 'Demo Clinician', ...(action === 'need_info' ? { question: question.trim(), ask } : {}), ...(action === 'accept' && canFact && fact ? { record_fact: factObj } : {}), ...(action === 'accept' && rmAllergy && remove ? { remove_allergy: { cls: rmCls, evidence: evidence.trim() } } : {}), ...(action === 'review_later' && preset.awaiting ? { awaiting: preset.awaiting } : {}) });
  }
  return (
    <Modal title={L("Doctor's review of this alert", 'مراجعة الطبيب لهذا التنبيه')} onClose={onClose}>
      <div className="small muted"><span dir="auto">{v.statement}</span>. {L('Current status:', 'الحالة الآن:')} <b>{plainStatus(displayStatus(m, fid))}</b>.</div>
      <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
        <legend className="small b" style={{ marginBottom: 7 }}>{L('1 · What do you decide?', '1 · ما قرارك؟')}</legend>
        <div className="radio-grid">
          {ACTIONS().map(([k, t, s]) => (
            <label key={k} className={`ropt${action === k ? ' on' : ''}`}>
              <span style={{ display: 'flex', gap: 7, alignItems: 'center', fontWeight: 600 }}><input type="radio" name="act" checked={action === k} onChange={() => { setAction(k); setErr(null); }} /> {t}</span>
              <span className="xs muted">{s}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {action === 'need_info' && (
        <div className="panel" style={{ background: '#F2FAF8', borderColor: 'var(--teal-b)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="field"><label htmlFor="q">{L('What is missing?', 'ما الناقص؟')}</label><input id="q" type="text" value={question} style={err === E_MISS() ? { borderColor: '#c0392b' } : undefined} onChange={(e) => { setQuestion(e.target.value); setErr(null); }} />{err === E_MISS() && <div className="err" role="alert">{err}</div>}</div>
          <div className="chips"><span className="small b">{L('Ask', 'اسأل')}</span>{['parent', 'lab', 'another clinician'].map((a) => <button key={a} className={`chipbtn${ask === a ? ' on' : ''}`} onClick={() => setAsk(a)}>{L(a, { parent: 'الأهل', lab: 'المختبر', 'another clinician': 'طبيباً آخر' }[a])}</button>)}</div>
          <div className="xs" style={{ color: 'var(--teal-d)' }}>{L('The agent sends the question and waits. It updates the alert when the answer arrives.', 'يرسل المساعد السؤال وينتظر، ثم يحدّث التنبيه عند وصول الإجابة.')}</div>
        </div>
      )}
      {action === 'accept' && rmAllergy && (
        <div className="field">
          <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={remove} onChange={(e) => { setRemove(e.target.checked); setErr(null); }} style={{ marginTop: 3 }} />
            <span>{L(<>The record is wrong: remove <b>{rmAllergy.data.title}</b> from the active record</>, <>السجل خاطئ: أزِل <b>{rmAllergy.data.title}</b> من السجل الحالي</>)}<br /><span className="xs muted">{L('It leaves the allergy list and the emergency card, and alerts based on it close. It stays in the history with your name, the date and the evidence. Only the doctor can do this.', 'تخرج من قائمة الحساسية ومن بطاقة الطوارئ، وتُغلق التنبيهات المبنية عليها. وتبقى في التاريخ مع اسمك والتاريخ والدليل. الطبيب وحده يستطيع ذلك.')}</span></span>
          </label>
          {remove && <>
            <label htmlFor="ev">{L('Evidence · required', 'الدليل · مطلوب')} <span className="xs muted">{L('(for example: penicillin test negative, which clinic, which date)', '(مثلاً: اختبار البنسلين سلبي، في أي عيادة، وبأي تاريخ)')}</span></label>
            <input id="ev" type="text" value={evidence} style={err === E_EVID() ? { borderColor: '#c0392b' } : undefined} onChange={(e) => { setEvidence(e.target.value); setErr(null); }} />
            {err === E_EVID() && <div className="err" role="alert">{err}</div>}
          </>}
        </div>
      )}
      {action === 'accept' && canFact && (
        <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={fact} onChange={(e) => setFact(e.target.checked)} style={{ marginTop: 3 }} />
          <span>{L('Also record as a clinical fact:', 'سجّلها أيضاً كحقيقة طبية:')} <b>{factObj.title}</b><br /><span className="xs muted">{L('Creates a separate FACT with the badge Clinician-recorded. Accepting the finding alone does not change the facts.', 'تُنشأ حقيقة منفصلة بعلامة «سجّلها الطبيب». قبول التنبيه وحده لا يغيّر الحقائق.')}</span></span>
        </label>
      )}
      <div className="field">
        <label htmlFor="why">{L('2 · Review reason', '2 · سبب القرار')} <span style={{ color: '#B42318' }}>{L('· required', '· مطلوب')}</span></label>
        <div className="chips">{Object.values(REASONS()).map((r) => <button key={r} className={`chipbtn${reason === r ? ' on' : ''}`} onClick={() => { setReason(r); setErr(null); }}>{r}</button>)}</div>
        <textarea id="why" rows="2" value={reason} style={err === E_REASON() ? { borderColor: '#c0392b' } : undefined} onChange={(e) => { setReason(e.target.value); setErr(null); }} />{err === E_REASON() && <div className="err" role="alert">{err}</div>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 10 }} className="small">
        <div><div className="b" style={{ marginBottom: 3 }}>{L('3 · Reviewer', '3 · المراجِع')}</div><div style={{ background: '#F4F6F5', borderRadius: 7, padding: '7px 9px' }}>{L('Demo Clinician · Paediatrics', 'طبيب تجريبي · طب الأطفال')}</div></div>
        <div style={{ display: 'none' }}><div className="b" style={{ marginBottom: 3 }}>4 · Timestamp</div><div className="mono xs" style={{ background: '#F4F6F5', borderRadius: 7, padding: '8px 9px' }}>server time on submit</div></div>
      </div>
      {err && err !== E_MISS() && err !== E_REASON() && <div className="err">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn" onClick={onClose}>{L('Cancel', 'إلغاء')}</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{action === 'need_info' ? L(`Submit and ask the ${ask}`, 'أرسل واسأل') : L('Submit review', 'أرسل القرار')}</button>
      </div>
    </Modal>
  );
}

export function ParentAnswerDialog({ question, asker = L('THE DOCTOR ASKED', 'سؤال الطبيب'), title = null, preset, choices = [], onSubmit, onUpload, onClose, busy }) {
  const [text, setText] = useState(preset || '');
  const [err, setErr] = useState(null);
  return (
    <Modal title={title || L('Answer from the parent', 'إجابة الأهل')} onClose={onClose}>
      <div className="panel" style={{ background: 'var(--teal-l)', borderColor: 'var(--teal-b)' }}><div className="xs b" style={{ color: 'var(--teal-d)' }}>{asker}</div><div className="small" dir="auto">“{question}”</div></div>
      {choices.length > 0 && <div className="field" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{choices.map((c, i) => <button key={i} className="btn sm" disabled={busy} onClick={() => { setText(L(c.en, c.ar)); setErr(null); }}>{L(c.en, c.ar)}</button>)}</div>}
      <div className="field"><label htmlFor="ans">{L('Your answer', 'إجابتك')} <span className="xs muted">{L('· you can edit it', '· يمكنك تعديلها')}</span></label><textarea dir="auto" id="ans" rows="3" value={text} onChange={(e) => { setText(e.target.value); setErr(null); }} /></div>
      {/* a prescription or a report is easier to photograph than to copy: the paper answers the question too */}
      {onUpload && (
        <div className="field">
          <label>{L('Or send a photo of the prescription, the medicine box or a report', 'أو أرسل صورة الروشتة أو علبة الدواء أو التقرير')}</label>
          <div><button className="btn upload" disabled={busy} onClick={onUpload}>{L('📷 Upload a photo or document', '📷 ارفع صورة أو مستنداً')}</button></div>
        </div>
      )}
      {err && <div className="err">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn" onClick={onClose}>{L('Cancel', 'إلغاء')}</button>
        <button className="btn primary" disabled={busy} onClick={() => (text.trim() ? onSubmit(text.trim()) : setErr(L('Write an answer first.', 'اكتب إجابتك أولاً.')))}>{L('Send answer', 'أرسل الإجابة')}</button>
      </div>
    </Modal>
  );
}

// The agent needs the parent's help (which medicine? what happened?): a clear pop-up with three ways to answer.
const YES_WORDS = /^(yes|y|ok|yeah|نعم|ايوه|أيوه|اي|أي|ايوا|صح|تمام)$/i;
export function ParentHelpDialog({ question, suggest, onSend, onUpload, onClose, busy }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  return (
    <Modal title={L('The agent needs your help', 'المساعد يحتاج مساعدتك')} onClose={onClose}>
      <div className="panel" style={{ background: '#fff7e6', borderColor: '#f0b429' }}>
        <div className="xs b" style={{ color: '#8a5a00' }}>{L('THE AGENT COULD NOT UNDERSTAND THE NOTE', 'لم يفهم المساعد الملاحظة تماماً')}</div>
        <div className="small" style={{ marginTop: 4 }} dir="auto">“{question}”</div>
      </div>
      <div className="small b" style={{ marginTop: 10 }}>{L('Choose one way to answer', 'اختر طريقة واحدة للرد')}</div>
      <div className="field">
        <label htmlFor="helpname">{L('1 · Type what happened, or the medicine’s name in English letters', '1 · اكتب ماذا حدث، أو اسم الدواء')}</label>
        <input id="helpname" dir="auto" value={text} placeholder={L('for example: Depakine', 'مثلاً: ديباكين')} onChange={(e) => { setText(e.target.value); setErr(null); }} />
        <div style={{ marginTop: 6 }}><button className="btn primary" disabled={busy} onClick={() => { const t = text.trim(); if (!t) return setErr(L('Write the name or what happened first.', 'اكتب الاسم أو ماذا حدث أولاً.')); const yes = suggest && YES_WORDS.test(t); onSend(yes ? suggest : t, yes ? t : null); }}>{L('Send', 'أرسل')}</button></div>
      </div>
      <div className="field">
        <label>{L('2 · Send a photo of the medicine box, the prescription, or a lab or imaging report', '2 · أرسل صورة علبة الدواء أو الوصفة أو تقرير تحليل أو أشعة')}</label>
        <div><button className="btn upload" disabled={busy} onClick={onUpload}>{L('Upload a photo or document', 'ارفع صورة أو مستنداً')}</button></div>
      </div>
      {err && <div className="err">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>{L('Answer later', 'سأجيب لاحقاً')}</button></div>
    </Modal>
  );
}

export function AddEventDialog({ kind, onSubmit, onClose, busy }) {
  const [text, setText] = useState('');
  const [lab, setLab] = useState({ test: 'ALT', value: '', low: '5', high: '35' });
  const [err, setErr] = useState(null);
  const titles = { prescription: L('New prescription', 'وصفة جديدة'), lab_result: L('New lab result', 'نتيجة تحليل جديدة'), observation: L('New parent observation', 'ملاحظة جديدة من الأهل'), diagnosis: L('New medical report', 'تقرير طبي جديد') };
  function submit() {
    if (kind === 'lab_result') {
      const v = Number(lab.value), lo = Number(lab.low), hi = Number(lab.high);
      if (!lab.value || Number.isNaN(v) || Number.isNaN(lo) || Number.isNaN(hi) || lo >= hi) { setErr(L('Enter a value and a valid range from the report.', 'اكتب القيمة والمدى الصحيح من التقرير.')); return; }
      onSubmit({ test: lab.test, value: v, unit: 'U/L', range_low: lo, range_high: hi, range_source: 'printed on the lab report' });
      return;
    }
    if (!text.trim()) { setErr(L('Write something first.', 'اكتب شيئاً أولاً.')); return; }
    if (text.length > 600) { setErr(L('Keep it under 600 characters.', 'لا تزد عن 600 حرف.')); return; }
    onSubmit(kind === 'diagnosis' ? { title: text.trim(), acute: true } : { text: text.trim() });
  }
  return (
    <Modal title={titles[kind]} onClose={onClose}>
      {kind === 'lab_result' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 8 }}>
          <div className="field"><label htmlFor="t">{L('Test', 'التحليل')}</label><select id="t" value={lab.test} onChange={(e) => setLab({ ...lab, test: e.target.value })}><option>ALT</option></select></div>
          <div className="field"><label htmlFor="v">{L('Value (U/L)', 'القيمة (U/L)')}</label><input id="v" type="number" value={lab.value} onChange={(e) => { setLab({ ...lab, value: e.target.value }); setErr(null); }} /></div>
          <div className="field"><label htmlFor="lo">{L('Report range low', 'الحد الأدنى في التقرير')}</label><input id="lo" type="number" value={lab.low} onChange={(e) => setLab({ ...lab, low: e.target.value })} /></div>
          <div className="field"><label htmlFor="hi">{L('Report range high', 'الحد الأعلى في التقرير')}</label><input id="hi" type="number" value={lab.high} onChange={(e) => setLab({ ...lab, high: e.target.value })} /></div>
        </div>
      ) : (
        <div className="field">
          <label htmlFor="tx">{kind === 'observation' ? L('What did you notice?', 'ماذا لاحظت؟') : kind === 'diagnosis' ? L('Diagnosis', 'التشخيص') : L('Prescription text', 'نص الوصفة')}</label>
          <textarea id="tx" dir="auto" rows="3" value={text} placeholder={kind === 'observation' ? L('e.g. Coughing at night for three days.', 'مثلاً: كحة بالليل منذ ثلاثة أيام.') : ''} onChange={(e) => { setText(e.target.value); setErr(null); }} />
          {kind === 'observation' && <span className="xs muted">{L('The agent reads your words with AI, then runs a real review cycle. Synthetic demo: do not enter real personal data.', 'يقرأ المساعد كلامك بالذكاء الاصطناعي ثم يراجع قصته الصحية. نسخة تجريبية: لا تكتب بيانات شخصية حقيقية.')}</span>}
        </div>
      )}
      {err && <div className="err">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn" onClick={onClose}>{L('Cancel', 'إلغاء')}</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{L('Add and run the agent', 'أضف وشغّل المساعد')}</button>
      </div>
    </Modal>
  );
}

const CONCEPT_NOTE = () => ({
  Plan: L('The plan appeared before the agent acted, with a reason for each check.', 'ظهرت الخطة قبل أن يعمل المساعد، مع سبب لكل فحص.'),
  'Observation memory': L('A parent note from 2022 changed today’s finding.', 'ملاحظة من الأهل عام 2022 غيّرت تنبيه اليوم.'),
  Provenance: L('Every fact shows where it came from; AI findings look different from facts.', 'كل معلومة تُظهر مصدرها، وتنبيهات الذكاء الاصطناعي تبدو مختلفة عن الحقائق.'),
  Reassessment: L('New information changed earlier findings, in both directions.', 'المعلومة الجديدة غيّرت تنبيهات سابقة، في الاتجاهين.'),
  Adaptation: L('The agent’s next actions changed with each reassessment.', 'تغيّرت خطوات المساعد التالية مع كل إعادة تقييم.'),
});
const CONCEPT_AR = { Plan: 'التخطيط', 'Observation memory': 'ذاكرة الملاحظات', Provenance: 'المصدر', Reassessment: 'إعادة التقييم', Adaptation: 'التكيّف' };
export function Recap({ concepts, onClose, onTry, onRecovery, recoveryDone }) {
  return (
    <Modal title={L('What you just saw', 'ما الذي رأيته')} onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {Object.entries(CONCEPT_NOTE()).map(([k, t]) => (
          <div key={k} className="small" style={{ display: 'flex', gap: 8 }}><span className={`concept${concepts.has(k) ? ' on' : ''}`} style={{ minWidth: 150, textAlign: 'center' }}>{concepts.has(k) ? '✓ ' : ''}{isAr() ? CONCEPT_AR[k] : k}</span><span>{t}</span></div>
        ))}
      </div>
      <div className="banner" style={{ background: 'var(--dark)', color: 'var(--dark-t)' }}>{L('HealthBridge remembers information, connects it across time, understands its relevance, reassesses previous conclusions when new information arrives, and explains why its understanding changed.', 'يتذكر HealthBridge المعلومات، ويربطها عبر الزمن، ويفهم أهميتها، ويعيد تقييم استنتاجاته عند وصول معلومة جديدة، ويشرح لماذا تغيّر فهمه.')}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={onTry}>{L('Try your own note about Youssef', 'جرّب ملاحظتك أنت عن يوسف')}</button>
        {!recoveryDone && <button className="btn" onClick={onRecovery}>{L('Optional: jump to 20 Dec · parent reports recovery', 'اختياري: انتقل إلى 20 ديسمبر · الأهل يبلغون بتحسّنه')}</button>}
        <button className="btn" onClick={onClose}>{L('Keep exploring', 'تابع الاستكشاف')}</button>
      </div>
    </Modal>
  );
}
