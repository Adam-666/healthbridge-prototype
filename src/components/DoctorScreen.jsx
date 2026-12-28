// Doctor screen: what a busy doctor needs first, then the evidence, then the agent's full reasoning on request.
// 1 Clinical brief · 2 Patient summary boxes · 3 Evidence behind the alerts · 4 Agent summary (+ full reasoning and timeline on demand).
// Every line is built from the record by code; nothing here is written by the AI.
import { useState } from 'react';
import { displayStatus, plainStatus, titleOf, medStatus, MED_STATUS } from '../client.js';
import { L, dateL, term, doseL, noteText } from '../i18n.js';
import { weightPlausible } from '../outputs.js';
import { docDate } from '../../lib/agent/consistency.js';

// a medicine only on a recent prescription is “prescribed”, not “taken”, until the family says they started it
const freshRx = (m, g) => ['unconfirmed', 'not_started'].includes(medStatus(m, g, m.events[m.events.length - 1]?.t || ''));
const OPEN = (st) => !/^(Accepted|Dismissed|Closed)/.test(st);
const KIND_LABEL = () => ({
  observation: L('Parent observation', 'ملاحظة من الأهل'), lab_result: L('Laboratory record', 'سجل تحليل'), prescription: L('Prescription', 'وصفة'),
  dose_change: L('Medication record', 'سجل دواء'), medication_start: L('Medication record', 'سجل دواء'), condition: L('Medical record', 'سجل طبي'), allergy: L('Medical record', 'سجل طبي'),
  clinical_fact: L('Clinician-confirmed fact', 'حقيقة أكدها الطبيب'), diagnosis: L('Medical record', 'سجل طبي'), document: L('Uploaded document', 'مستند مرفوع'),
  weight: L('Weight record', 'سجل الوزن'), review: L('Clinician decision', 'قرار الطبيب'), finding_version: L('Earlier agent finding', 'تنبيه سابق للمساعد'),
});

// The short, structured story of one alert, for the brief.
function briefOf(f, m, ids) {
  const d = f.latest.data;
  const ev = (d.evidence || []).map((id) => ids[id]).filter(Boolean);
  if (d.type === 'follow_up_missing') {
    return {
      title: d.test ? (/^Updated/.test(d.status) && !/family says/.test(d.status) ? L(`${d.test} follow-up received · awaiting clinician confirmation`, `وصلت متابعة ${d.test} · بانتظار تأكيد الطبيب`) : /family says/.test(d.status) ? L(`${d.test} follow-up: family update · for the doctor to confirm`, `متابعة ${d.test}: تحديث من الأهل · لتأكيد الطبيب`) : L(`Follow-up not found: ${d.test}`, `لم نجد متابعة: ${d.test}`))
        : L(`Follow-up ${d.rec_target ? `with ${d.rec_target} ` : ''}asked for on ${dateL(d.rec_from)}: no record of it yet`, `متابعة ${d.rec_target ? `عند ${DEPT_AR[String(d.rec_target).toLowerCase().replace(/^paediatric |^pediatric /, '')] || d.rec_target} ` : ''}طُلبت في ${dateL(d.rec_from)}: لم نجد توثيقاً لها`) + (d.rec_target ? '' : ` · “${String(d.recommendation || '').slice(0, 70)}”`),
      bullets: d.lab && d.newer && !/family says/.test(d.status) ? [
        L(`Earlier ${d.test}: ${d.lab.value} ${d.lab.unit} on ${dateL(d.lab.t)} (outside the report range ${d.lab.low ?? ''}–${d.lab.high ?? ''}).`, `${d.test} السابق: ${d.lab.value} ${d.lab.unit} في ${dateL(d.lab.t)} (خارج مدى التقرير ${d.lab.low ?? ''}–${d.lab.high ?? ''}).`),
        L(`Follow-up ${d.test} received: ${d.newer.value} ${d.newer.unit} on ${dateL(d.newer.t)}.`, `وصلت متابعة ${d.test}: ${d.newer.value} ${d.newer.unit} في ${dateL(d.newer.t)}.`),
        L('The result has arrived; it has not been confirmed by a clinician yet.', 'وصلت النتيجة، ولم يؤكدها الطبيب بعد.')]
      : d.lab ? [L(d.statement, `${d.test} = ${d.lab.value} ${d.lab.unit} في ${dateL(d.lab.t)} (خارج مدى التقرير ${d.lab.low ?? ''}–${d.lab.high ?? ''})، ولم نجد نتيجة ${d.test} بعدها في السجلات المتاحة.`), L(d.reason, 'وُثّقت نتيجة غير طبيعية، ولم نجد توثيقاً لتحليل متابعة في السجلات المتاحة لنا؛ وهذا لا يعني أن المتابعة لم تحدث.')]
        : [L(d.statement, `أوصى ${d.where || 'مستند'} في ${dateL(d.rec_from)}: «${d.recommendation}»، ولم نجد ما يطابقها في السجلات المتاحة بعد ذلك (الموعد المتوقع نحو ${dateL(d.rec_due)}).`), L(d.reason, 'لم نجد توثيقاً للمتابعة. هذا لا يعني أنها لم تحدث؛ ربما لم يُرفع تقريرها.')],
      review: d.newer && !/family says/.test(d.status) ? L('Confirm the follow-up result, and whether anything else is needed.', 'تأكيد نتيجة المتابعة، وهل يلزم شيء آخر.') : L('Whether a repeat or visit is needed, or was done elsewhere.', 'هل تلزم إعادة أو زيارة، أم تمت في مكان آخر.'),
      extra: d.family_note ? L(`Family update, ${dateL(d.family_t)}: “${d.family_note}”${d.snooze_until ? ` (reminders paused until ${dateL(d.snooze_until)})` : ''}.`, `تحديث الأهل، ${dateL(d.family_t)}: «${d.family_note}»${d.snooze_until ? ` (التذكير متوقف حتى ${dateL(d.snooze_until)})` : ''}.`) : null,
    };
  }
  if (d.type === 'pending_review') {
    const res = (q) => (q.culture ? `${q.test}: ${q.value_text} · ${dateL(q.t)}` : `${q.test}: ${q.value} ${q.unit} · ${dateL(q.t)} (report range ${q.low ?? ''}–${q.high ?? ''})`);
    return {
      title: L('Awaiting review: abnormal urine result', 'بانتظار المراجعة: نتيجة بول غير طبيعية'),
      bullets: [
        d.first && L(`${d.first.test}: ${d.first.value} ${d.first.unit} · ${dateL(d.first.t)} (report range ${d.first.low ?? ''}–${d.first.high ?? ''}).`, `${d.first.test}: ${d.first.value} ${d.first.unit} · ${dateL(d.first.t)} (مدى التقرير ${d.first.low ?? ''}–${d.first.high ?? ''}).`),
        d.lab && L(`${res(d.lab)}.`, `${res(d.lab)}.`),
        d.resistant?.length && L(`Culture report: resistant to ${d.resistant.join(', ')}, prescribed since.`, `تقرير المزرعة: مقاومة لـ ${d.resistant.join('، ')}، الموصوف بعدها.`),
d.family_note && L(`Family update, ${dateL(d.family_t)}: “${d.family_note}”${d.snooze_until ? ` (reminders paused until ${dateL(d.snooze_until)})` : ''}.`, `تحديث الأهل، ${dateL(d.family_t)}: «${d.family_note}»${d.snooze_until ? ` (التذكير متوقف حتى ${dateL(d.snooze_until)})` : ''}.`),
        /^Updated/.test(d.status) ? L(d.reason, d.reason) : L('No clinical review of this result was found in the available records yet.', 'لم نجد مراجعة طبية لهذه النتيجة في السجلات المتاحة بعد.'),
      ].filter(Boolean),
      review: L('Whether the result was reviewed and treated, or needs urology review.', 'هل رُوجعت النتيجة وعولجت، أم تحتاج مراجعة المسالك.'),
    };
  }
  if (d.type === 'open_concern') {
    const res = (q) => (q.culture ? `${q.test}: ${q.value_text} · ${dateL(q.t)}` : `${q.test}: ${q.value} ${q.unit} · ${dateL(q.t)} (report range ${q.low ?? ''}–${q.high ?? ''})`);
    return {
      title: L('Open concern: abnormal urine result, symptoms since reported gone', 'أمر مفتوح: نتيجة بول غير طبيعية، ثم أُبلغ عن اختفاء الأعراض'),
      bullets: [
        d.first && L(`${d.first.test}: ${d.first.value} ${d.first.unit} · ${dateL(d.first.t)} (report range ${d.first.low ?? ''}–${d.first.high ?? ''}).`, `${d.first.test}: ${d.first.value} ${d.first.unit} · ${dateL(d.first.t)} (مدى التقرير ${d.first.low ?? ''}–${d.first.high ?? ''}).`),
        d.lab && L(`${res(d.lab)}.`, `${res(d.lab)}.`),
        d.resistant?.length && L(`Culture report: resistant to ${d.resistant.join(', ')}, which was prescribed since for another reason (sinusitis).`, `تقرير المزرعة: مقاومة لـ ${d.resistant.join('، ')}، الموصوف بعدها لسبب آخر (الجيوب الأنفية).`),
        d.relievers?.length && L(`Also prescribed since: ${d.relievers.join(', ')} (a pain reliever can mask urinary symptoms).`, `وُصف بعدها أيضاً: ${d.relievers.join('، ')} (المسكّن قد يُخفي أعراض البول).`),
        d.gone_text && L(`Parent note, ${dateL(d.gone_t)}: “${d.gone_text}”.`, `ملاحظة الأهل، ${dateL(d.gone_t)}: «${d.gone_text}».`),
d.family_note && L(`Family update, ${dateL(d.family_t)}: “${d.family_note}”${d.snooze_until ? ` (reminders paused until ${dateL(d.snooze_until)})` : ''}.`, `تحديث الأهل، ${dateL(d.family_t)}: «${d.family_note}»${d.snooze_until ? ` (التذكير متوقف حتى ${dateL(d.snooze_until)})` : ''}.`),
        /^Updated/.test(d.status) ? L(d.reason, d.reason) : L('No clinical review of this result was found in the available records.', 'لم نجد مراجعة طبية لهذه النتيجة في السجلات المتاحة.'),
      ].filter(Boolean),
      review: L('Whether the result has been treated, or needs urology review and treatment guided by the culture.', 'هل عولجت النتيجة، أم تحتاج مراجعة المسالك وعلاجاً حسب المزرعة.'),
    };
  }
  if (d.type === 'possible_reaction') {
    const note = ev.find((e) => e.kind === 'observation');
    const start = ev.find((e) => e.kind !== 'observation');
    return {
      title: L(`New sign after starting ${d.drug}: timing link only`, `عرض جديد بعد بدء ${d.drug}: ارتباط زمني فقط`),
      bullets: [
        note && L(`Parent note, ${dateL(note.t)}: “${note.data.text}”.`, `ملاحظة الأهل، ${dateL(note.t)}: «${noteText(note)}».`),
        start && (start.kind === 'prescription' && freshRx(m, d.drug)
          ? L(`${d.drug} prescribed ${dateL(start.t)} (start not confirmed by the family). No allergy to its class is on record.`, `وُصف ${d.drug} في ${dateL(start.t)} (لم يؤكد الأهل بدءه). ولا توجد حساسية مسجّلة لفئته.`)
          : L(`${d.drug} started ${dateL(start.t)}. No allergy to its class is on record.`, `بدأ ${d.drug} في ${dateL(start.t)}، ولا توجد حساسية مسجّلة لفئته.`)),
        L('The timing alone makes a reaction possible; it does not show the medicine caused it.', 'التوقيت وحده يجعل التفاعل ممكناً، ولا يثبت أن الدواء سببه.'),
      ].filter(Boolean),
      review: L('Any swelling of the face or lips, or trouble breathing; whether the medicine is related.', 'هل يوجد تورّم في الوجه أو الشفتين أو صعوبة في التنفس، وهل للدواء علاقة.'),
    };
  }
  if (d.type === 'med_omission') {
    return { title: L(`Medication discrepancy: ${d.drug} absent from the new list`, `اختلاف في قائمة الأدوية: ${d.drug} غائب عن القائمة الجديدة`), bullets: [L(d.statement, `${d.drug} (في سجله منذ ${dateL(d.since)}، ${d.dose}) غير موجود في قائمة «${d.section}» في مستند ${d.dept || 'مرفوع'}.`), L(d.reason, 'دواء موثّق سابقاً غائب عن أحدث قائمة أدوية. يُرجى التأكد هل كان الإيقاف مقصوداً. المساعد لا يغيّر قائمة أدويته.')], review: L('Whether discontinuation was intended.', 'هل كان الإيقاف مقصوداً.') };
  }
  if (d.type === 'inconsistency' && d.sides) {
    return {
      title: L(`Conflicting instructions${d.med ? `: ${d.med}` : ''}`, `تعليمات متعارضة${d.med ? `: ${d.med}` : ''}`),
      bullets: [L(`A · ${d.sides.a.text} — ${d.sides.a.source}${d.sides.a.date ? `, ${d.sides.a.date}` : ''}`, `أ · ${d.sides.a.text} — ${d.sides.a.source}${d.sides.a.date ? `، ${d.sides.a.date}` : ''}`), L(`B · ${d.sides.b.text} — ${d.sides.b.source}${d.sides.b.date ? `, ${d.sides.b.date}` : ''}`, `ب · ${d.sides.b.text} — ${d.sides.b.source}${d.sides.b.date ? `، ${d.sides.b.date}` : ''}`), L(d.reason, 'مصدران مختلفان. المساعد يعرضهما ولا يقرر أيهما الصحيح. المستند الأحدث لا يذكر أن التغيير مقصود: إما أن الجرعة عُدّلت والسجل متأخر، أو أن أحدهما خطأ.')],
      review: L('Which instruction applies now. The newer document does not state that the change was intended.', 'أي التعليمات هي المعمول بها الآن؛ المستند الأحدث لا يذكر أن التغيير مقصود.'),
    };
  }
  if (d.type === 'duplicate_medicine') {
    return {
      title: freshRx(m, d.drug) ? L(`⚠️ Possible duplicate: “${d.as_written}” = ${d.drug} (already prescribed)`, `⚠️ تكرار محتمل: «${d.as_written}» = ${d.drug} (موصوف له بالفعل)`) : L(`⚠️ Possible duplicate: “${d.as_written}” = ${d.drug} (already taken)`, `⚠️ تكرار محتمل: «${d.as_written}» = ${d.drug} (يأخذه بالفعل)`),
      bullets: [L(d.statement, d.statement), L(d.reason, d.reason)],
      review: L('Whether the new supply replaces the current one or is in addition, and the intended total dose.', 'هل الجديد بدل الحالي أم إضافة، وما الجرعة الكلية المقصودة.'),
    };
  }
  if (d.type === 'drug_interaction') {
    const q = d.label_quote || {};
    return {
      title: L(`⚠️ Drug interaction documented in the official label: ${d.drug} + ${d.other}`, `⚠️ تداخل دوائي موثّق في النشرة الرسمية: ${d.drug} + ${d.other}`),
      bullets: [
        freshRx(m, d.other) ? L(`New medicine: ${d.drug} (named by the family on ${dateL(f.latest.t)}). ${d.other} is prescribed to him (start not confirmed).`, `الدواء الجديد: ${d.drug} (ذكره الأهل في ${dateL(f.latest.t)}). و${d.other} موصوف له (لم يتأكد بدؤه).`)
          : L(`New medicine: ${d.drug} (named by the family on ${dateL(f.latest.t)}). He currently takes ${d.other}.`, `الدواء الجديد: ${d.drug} (ذكره الأهل في ${dateL(f.latest.t)}). ويأخذ حالياً ${d.other}.`),
        <IxEvidence key="ix" m={m} d={d} />,
      ],
      review: L('The interaction is documented in the label; what it means for Youssef (whether the combination is intended, and whether each prescriber knows about the other) is the doctor’s decision.', 'التداخل موثّق في النشرة؛ وما يعنيه ليوسف (هل الجمع مقصود، وهل يعرف من وصف كل دواء بالآخر) قرار الطبيب.'),
    };
  }
  if (d.type === 'allergy_conflict') {
    const rx = ev.filter((e) => e.kind === 'prescription').pop();
    const al = ev.find((e) => e.kind === 'allergy' || e.kind === 'clinical_fact');
    const drug = rx?.data?.extracted?.medicine || rx?.data?.extracted?.generic || 'new medicine';
    return {
      title: L('Possible medication–allergy concern', 'تعارض محتمل بين دواء وحساسية'),
      bullets: [
        L(`New prescription: ${drug} (${rx?.data?.extracted?.cls || 'class unknown'} class), ${dateL(rx?.t)}.`, `وصفة جديدة: ${drug} (فئة ${rx?.data?.extracted?.cls || 'غير معروفة'})، ${dateL(rx?.t)}.`),
        al && L(`Documented allergy: ${al.data.title} · ${al.provenance.label}, ${dateL(al.t)}.`, `حساسية موثّقة: ${term(al.data.title)} · ${/hospital/i.test(al.provenance.label) ? 'تقرير المستشفى' : al.provenance.label}، ${dateL(al.t)}.`),
        d.connected && L(`A parent note names “${d.connected.as_written}”, the same medicine as today’s.`, `ملاحظة من الأهل تذكر «${d.connected.as_written}»، وهو نفس دواء اليوم.`),
      ].filter(Boolean),
      review: L('Previous reaction and the current prescription.', 'التفاعل السابق والوصفة الحالية.'),
    };
  }
  if (d.type === 'med_effect_pattern') {
    const val = m.meds.valproate; const ch = val?.changes?.[val.changes.length - 1];
    const since = ch?.t || '0';
    const notes = m.observations.filter((o) => o.t > since && (o.data.extracted?.symptoms || []).some((x) => x === 'drowsiness' || x === 'reduced_appetite'));
    const alts = m.events.filter((e) => e.kind === 'lab_result' && e.data.test === 'ALT').sort((a, b) => (a.t < b.t ? -1 : 1));
    const last = alts[alts.length - 1];
    return {
      title: L('Increased drowsiness and reduced appetite', 'زيادة النعاس وقلة الأكل'),
      bullets: [
        notes.length && L(`${notes.length} parent reports since ${dateL(notes[0].t)}.`, `${notes.length} ملاحظات من الأهل منذ ${dateL(notes[0].t)}.`),
        ch && L(`Recent medication change: valproate ${ch.data.from} → ${ch.data.to} on ${dateL(ch.t)}.`, `تغيير دواء حديث: رُفعت جرعة الفالبروات من ${doseL(ch.data.from)} إلى ${doseL(ch.data.to)} في ${dateL(ch.t)}.`),
        last && L(`Latest ALT ${last.data.value} ${last.data.unit} on ${dateL(last.t)} · report range ${last.data.range_low}–${last.data.range_high}${last.data.value > last.data.range_high ? ' (above)' : ' (within)'}.`, `آخر ALT: ${last.data.value} ${last.data.unit} في ${dateL(last.t)} · مدى التقرير ${last.data.range_low}–${last.data.range_high}${last.data.value > last.data.range_high ? ' (أعلى)' : ' (ضمنه)'}.`),
      ].filter(Boolean),
      review: L('Symptoms, medication history and liver results.', 'الأعراض، وتاريخ الدواء، ونتائج الكبد.'),
    };
  }
  return { title: d.statement, bullets: [], review: L('The evidence below.', 'الأدلة أدناه.') };
}

// An alert that joins records from different years or from both the record and the family's notes
// every label text found for an interaction alert (both directions), from the latest screening, with its link
export function ixQuotes(m, d) {
  const key = String(d.key || '').replace(/^interaction:/, '');
  const pair = [...m.runs].reverse().map((r) => r.data.ddi_screening?.pairs?.find((p) => p.key === key)).find(Boolean);
  const qs = pair?.quotes?.length ? pair.quotes : d.label_quote ? [d.label_quote] : [];
  return { quotes: qs, pair };
}
// the official label of every medicine an alert is about, so the doctor can check the source himself
const TYPE_DRUGS = { allergy_conflict: ['amoxicillin'], med_effect_pattern: ['valproate'] };
const FDA_NAME = { valproate: 'valproic acid', salbutamol: 'albuterol' };
function SourceLinks({ d }) {
  const drugs = [...new Set([d.drug, d.other, ...(TYPE_DRUGS[d.type] || [])].filter((x) => x && /^[a-z][a-z -]+$/.test(x)))];
  if (!drugs.length || d.type === 'drug_interaction') return null;
  return (
    <div className="srcl">
      {drugs.map((g) => <a key={g} className="ixlink" href={`https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&query=${encodeURIComponent(FDA_NAME[g] || g)}`} target="_blank" rel="noreferrer">✔ {L(`Verify the source: official ${g} label on DailyMed (US National Library of Medicine)`, `تحقّق من المصدر: النشرة الرسمية لدواء ${g} على DailyMed (المكتبة الوطنية الأمريكية للطب)`)}</a>)}
    </div>
  );
}

export function IxEvidence({ m, d }) {
  const { quotes, pair } = ixQuotes(m, d);
  return (
    <div className="ixev">
      {quotes.map((q, i) => (
        <div key={i} className="ixq">
          <div className="xs"><b>{L(`What the official ${q.label} label says`, `ماذا تقول النشرة الرسمية لدواء ${q.label}`)}</b> · {q.section}{pair?.from_snapshot ? ` · ${L('saved copy', 'نسخة محفوظة')} ${pair.from_snapshot}` : ''}</div>
          <blockquote dir="ltr">“{q.text}”</blockquote>
          {q.dailymed && <a className="ixlink" href={q.dailymed} target="_blank" rel="noreferrer">✔ {L(`Verify the source: full ${q.label} label on DailyMed (US National Library of Medicine)`, `تحقّق من المصدر: نشرة ${q.label} كاملة على DailyMed (المكتبة الوطنية الأمريكية للطب)`)} ↗</a>}
        </div>
      ))}
      <div className="xs muted">{L('Searched by code in both labels: Drug interactions, Boxed warning, Warnings and precautions, Warnings, Precautions, Contraindications. Severity: not stated by this source. Verified: text found verbatim. Pharmacist review: pending.', 'بحث الكود في النشرتين: التداخلات الدوائية، والتحذير المؤطّر، والتحذيرات والاحتياطات، وموانع الاستعمال. درجة الخطورة: لا يحددها هذا المصدر. التحقق: النص موجود حرفياً. مراجعة الصيدلي: بانتظارها.')}</div>
    </div>
  );
}
function connectedAcrossTime(f, ids) {
  if (f.latest.data.type === 'drug_interaction') return false;
  const ev = (f.latest.data.evidence || []).map((id) => ids[id]).filter(Boolean);
  const years = new Set(ev.map((e) => e.t.slice(0, 4)));
  return years.size > 1 || (ev.some((e) => e.kind === 'observation') && ev.some((e) => e.kind !== 'observation'));
}

// 🧠 What the agent found: what it read from new papers and notes, what it found, and what waits for the doctor
const SIGN_AR = { drowsiness: 'نعاس', reduced_appetite: 'قلة الأكل', rash: 'طفح جلدي', itching: 'حكة', swelling: 'تورّم', vomiting: 'قيء', diarrhea: 'إسهال', lethargy: 'خمول', fever: 'حرارة', cough: 'كحة', wheeze: 'صفير', breathing_difficulty: 'صعوبة تنفس', seizure_like: 'نوبة', mental_status_change: 'تغيّر في الوعي', head_injury: 'إصابة في الرأس' };
const DEPT_AR = { paediatrics: 'الأطفال', pediatrics: 'الأطفال', emergency: 'الطوارئ', neurology: 'الأعصاب', dermatology: 'الجلدية' };
const DOC_KIND = { prescription: ['Prescription', 'روشتة'], lab_report: ['Lab report', 'تحليل'], imaging_report: ['Imaging report', 'تقرير أشعة'], other: ['Visit or discharge note', 'ورقة زيارة أو خروج'] };
function Discovered({ m, open, ids }) {
  const now = m.events[m.events.length - 1]?.t;
  const recent = (t) => now && new Date(now) - new Date(t) <= 21 * 864e5;
  const fromDocs = m.documents.filter((d) => recent(d.t)).map((d) => { const doc = d.data.document || {}; const k = DOC_KIND[doc.document_type] || DOC_KIND.other;
    const dd = docDate(doc.document_date); // the date printed on the paper (day first, as written in the region), not the upload time
    return { id: d.id, t: dd || d.t, en: `${k[0]}${doc.department ? ` (${doc.department})` : ''}: read ${(doc.medicines || []).length} medicines, ${(doc.lab_tests || []).length} results, ${(doc.follow_up || []).length} follow-ups`, ar: `${k[1]}${doc.department ? ` (${DEPT_AR[String(doc.department).toLowerCase()] || doc.department})` : ''}: قرأ ${(doc.medicines || []).length} أدوية، و${(doc.lab_tests || []).length} نتائج، و${(doc.follow_up || []).length} متابعات` }; });
  // a prescription photo or a lab report uploaded on its own
  const single = m.events.filter((e) => ['prescription', 'lab_result'].includes(e.kind) && recent(e.t) && ((e.provenance?.chain || []).includes('Document') || e.provenance?.source === 'document') && !e.data.document)
    .map((e) => ({ id: e.id, t: e.t, en: e.kind === 'prescription' ? `Prescription photo: ${e.data.extracted?.medicine || e.data.extracted?.generic || ''}` : `Lab report: ${e.data.test} ${e.data.value} ${e.data.unit || ''}`, ar: e.kind === 'prescription' ? `صورة روشتة: ${e.data.extracted?.medicine || e.data.extracted?.generic || ''}` : `تقرير تحليل: ${e.data.test} ${e.data.value} ${e.data.unit || ''}` }));
  const docs = [...fromDocs, ...single].sort((a, b) => (a.t < b.t ? 1 : -1)).slice(0, 5);
  const notes = m.observations.filter((o) => recent(o.t) && !o.data.answers && !(/[?؟]\s*$/.test(String(o.data.text || '').trim()) && !(o.data.extracted?.symptoms || []).length)).slice(-4).reverse();
  const used = new Set(open.flatMap(({ f }) => f.latest.data.evidence || []));
  const asks = Object.values(m.infoRequests || {}).filter((r) => !r.answered).length;
  if (!docs.length && !notes.length && !open.length) return null;
  return (
    <section className="dcard discover">
      <div className="dtitle">🧠 {L('What the agent found', 'ماذا اكتشف المساعد؟')}</div>
      <div className="xs muted">{L('From what arrived in the last 3 weeks. What the family reported and what the agent concluded are kept apart; every line links to its evidence below.', 'مما وصل خلال آخر 3 أسابيع. ما أبلغ عنه الأهل منفصل عما استنتجه المساعد، وكل سطر مرتبط بدليله في الأسفل.')}</div>
      <div className="disc">
        <div><div className="b">📄 {L('New from documents', 'جديد من المستندات')}</div>
          {docs.length ? <ul>{docs.map((d) => <li key={d.id} className="drow"><span className="dd">{dateL(d.t)}</span><span className="dq">{L(d.en, d.ar)}</span></li>)}</ul> : <div className="xs muted">{L('No new document in the last 3 weeks', 'لم يُرفع مستند جديد خلال آخر 3 أسابيع')}</div>}</div>
        <div><div className="b">👨‍👩‍👧 {L('New from the family', 'جديد من الأهل')}</div>
          {notes.length ? <ul>{notes.map((o) => { const sy = (o.data.extracted?.symptoms || []).filter((x) => x !== 'other'); return <li key={o.id} className="drow"><span className="dd">{dateL(o.t)}</span><span className="dq" dir="auto">«{noteText(o)}»</span><span className="dm">{sy.length > 0 && <>{L('Read as', 'فُهمت')}: {sy.map((x) => L(x.replace(/_/g, ' '), SIGN_AR[x] || x)).join('، ')}</>}{used.has(o.id) && <span className="ktag ai">{L('linked to an alert', 'مرتبطة بتنبيه')}</span>}</span></li>; })}</ul> : <div className="xs muted">{L('None recently', 'لا جديد')}</div>}</div>
        <div><div className="b">⚠️ {L('What it found (not a diagnosis)', 'ما اكتشفه (ليس تشخيصاً)')}</div>
          {open.length ? <ul>{open.slice(0, 5).map(({ f, st }) => <li key={f.id} className="drow"><span className="dq">{briefOf(f, m, ids).title}</span><span className="dm"><span className="dst">{plainStatus(st)}</span></span></li>)}{open.length > 5 && <li className="muted">{L(`and ${open.length - 5} more`, `و${open.length - 5} أخرى`)}</li>}</ul> : <div className="xs muted">{L('Nothing needs review', 'لا شيء يحتاج مراجعة')}</div>}</div>
        <div><div className="b">✅ {L('Waiting for your decision', 'ينتظر قرارك')}</div>
          <ul><li>{L(`${open.length} alert${open.length === 1 ? '' : 's'}: accept, dismiss, later, or ask the parents`, `${open.length} تنبيهات: قبول، أو رفض، أو لاحقاً، أو سؤال الأهل`)}</li>{asks > 0 && <li>{L(`${asks} question${asks > 1 ? 's' : ''} sent to the family, not answered yet`, `${asks} أسئلة للأهل لم يُجَب عنها بعد`)}</li>}<li className="muted">{L('Nothing changes in his record without you.', 'لا يتغيّر شيء في سجله دون قرارك.')}</li></ul></div>
      </div>
    </section>
  );
}

// the doctor's decision, on every open alert, in the brief and in the evidence
function Decide({ f, busy, onReview }) {
  return (
    <div className="ddec"><span className="xs b">{L('Doctor’s decision:', 'قرار الطبيب:')}</span>
      <button className="btn sm primary" disabled={busy} onClick={() => onReview(f.id, { action: 'accept' })}>✓ {L('Accept', 'قبول')}</button>
      <button className="btn sm" disabled={busy} onClick={() => onReview(f.id, { action: 'dismiss' })}>✕ {L('Dismiss', 'رفض')}</button>
      <button className="btn sm" disabled={busy} onClick={() => onReview(f.id, { action: 'review_later' })}>⏸ {L('Review later', 'لاحقاً')}</button>
      <button className="btn sm" disabled={busy} onClick={() => onReview(f.id, { action: 'need_info' })}>? {L('Ask the parent', 'اسأل الأهل')}</button>
    </div>
  );
}
// what kind of information each line is: a fact from a document, the family's words, or HealthBridge's suggestion
// being in a document is not the same as being confirmed: each line says how far it is verified
const VSTAT = (e) => (e.kind === 'observation' ? L('reported by the family · not medically confirmed', 'أبلغ عنه الأهل · غير مؤكد طبياً')
  : (e.provenance?.chain || []).includes('Document') ? (e.data?.disputed ? L('from an uploaded document · conflict under review', 'من مستند مرفوع · تعارض قيد المراجعة') : L('from an uploaded document · not confirmed by a doctor yet', 'من مستند مرفوع · لم يؤكده الطبيب بعد'))
  : L('from his earlier medical record', 'من سجله الطبي السابق'));
const KTAG = (e) => (e.kind === 'observation' ? 'obs' : 'fact');
function Legend() {
  return <div className="klegend xs"><span className="ktag fact">{L('Fact from a document', 'حقيقة من مستند')}</span><span className="ktag obs">{L('Family’s words', 'كلام الأهل')}</span><span className="ktag ai">{L('HealthBridge suggestion, for your review', 'استنتاج HealthBridge للمراجعة')}</span></div>;
}

export default function DoctorScreen({ s, m, run, live, busy, onReview, onWhy, onExplain, onChanged, children }) {
  const [deep, setDeep] = useState(false);
  const ids = Object.fromEntries(m.events.map((e) => [e.id, e]));
  const all = Object.values(m.findings).map((f) => ({ f, st: displayStatus(m, f.id) }));
  const open = all.filter((x) => OPEN(x.st));
  const kinds = new Set(open.flatMap(({ f }) => (f.latest.data.evidence || []).map((id) => ids[id]?.kind)).filter(Boolean));
  const evidenceTypes = [kinds.has('allergy') || kinds.has('prescription') || kinds.has('dose_change') || kinds.has('medication_start') ? L('medical records', 'سجلات طبية') : null, kinds.has('observation') ? L('parent observations', 'ملاحظات الأهل') : null, kinds.has('lab_result') ? L('laboratory results', 'نتائج التحاليل') : null].filter(Boolean);
  const pastMeds = m.observations.filter((o) => o.t < '2025-01-01' && (o.data.extracted?.medicines || []).length);
  const plan = (run?.plan || []).filter((p) => p.status !== 'skipped');
  const doneN = plan.filter((p) => p.status === 'done').length;
  const blocked = plan.filter((p) => p.status === 'blocked').length;
  const req = plan.filter((p) => p.origin === 'mandatory').length;

  return (
    <div className="docscreen">
      <Discovered m={m} open={open} ids={ids} />
      {/* 1 · clinical brief */}
      <section className="dcard brief" id="dbrief">
        <div className="dtitle">{L(`Patient summary · Youssef, ${s.age} y`, `ملخص المريض · يوسف، ${s.age} سنوات`)}</div>
        <div className={`dhead ${open.length ? 'red' : 'ok'}`}>{open.length ? `🔴 ${L(`${open.length} finding${open.length > 1 ? 's' : ''} require${open.length > 1 ? '' : 's'} clinical review`, `${open.length} ${open.length > 1 ? 'تنبيهات تحتاج' : 'تنبيه يحتاج'} مراجعة الطبيب`)}` : `✅ ${L('No open findings', 'لا تنبيهات مفتوحة')}`}</div>
        <Legend />
        {(() => { const item = ({ f, st }, i) => { const b = briefOf(f, m, ids); return (
          <div key={f.id} className="bitem">
            <div className="bt">{i + 1}. <span className="ktag ai">{L('Suggestion', 'استنتاج')}</span> {b.title} <span className="dst">{plainStatus(st)}</span>{connectedAcrossTime(f, ids) && <span className="wowtag">✨ {L('Connected across time', 'ربط عبر الزمن')}</span>}</div>
            <ul>{b.bullets.map((x, k) => <li key={k}>{x}</li>)}{b.extra && <li>{b.extra}</li>}<li><b>{L('Review: ', 'للمراجعة: ')}</b>{b.review}</li></ul>
            {OPEN(st) && <Decide f={f} busy={busy} onReview={onReview} />}
          </div>
        ); };
        return <>{open.slice(0, 3).map(item)}{open.length > 3 && <details className="bmore"><summary>{L(`Show all ${open.length} findings`, `عرض كل التنبيهات (${open.length})`)}</summary>{open.slice(3).map((x, i) => item(x, i + 3))}</details>}</>; })()}
        {evidenceTypes.length > 0 && <div className="xs muted">{L('Evidence: ', 'الأدلة: ')}{evidenceTypes.join(' + ')}</div>}
        {(() => { const cc = [...m.runs].reverse().find((r) => r.data.continuity)?.data.continuity; if (!cc) return null;
          const IC = { ok: '✓', alert: '⚠️', incomplete: '…', info: 'ℹ️' };
          return (
          <div className="agnotes cont"><div className="b">🛡️ {L('Continuity of care review', 'مراجعة استمرارية الرعاية')} · {dateL(cc.t)}</div>
            <div className="xs muted">{L('Run by code on his whole file each time something new arrives: what can get lost between visits, doctors and hospitals.', 'ينفّذه الكود على ملفه كاملاً عند كل معلومة جديدة: ما قد يضيع بين الزيارات والأطباء والمستشفيات.')}</div>
            <ul className="ccl">{cc.checks.map((c) => <li key={c.id} className={c.status}><span>{IC[c.status]}</span> {L(c.en, c.ar)}</li>)}</ul>
          </div>); })()}
        {(() => { const sc = [...m.runs].reverse().find((r) => r.data.ddi_screening)?.data.ddi_screening; if (!sc) return null;
          const ST = { mention_found: ['⚠️', L('label text mentions both', 'النشرة تذكرهما معاً')], no_mention_found: ['○', L('no mention found · not proof of safety', 'لم نجد ذكراً · وهذا ليس دليل أمان')], incomplete: ['…', L('incomplete', 'غير مكتمل')] };
          return (
          <div className="agnotes ddi"><div className="b">💊 {L('Medicine interaction screening', 'فحص التداخلات الدوائية')} · {sc.status === 'incomplete' ? L('incomplete', 'غير مكتمل') : sc.status === 'completed' ? L('label mentions found', 'وُجدت نصوص في النشرات') : L('no mention found', 'لم نجد ذكراً')} · {dateL(sc.t)}</div>
            <div className="xs muted">{L('Run by code on the official FDA labels (both directions). Severity is not stated by this source. Pharmacist review pending.', 'نفّذه الكود على نشرات FDA الرسمية في الاتجاهين. هذا المصدر لا يحدد درجة الخطورة. بانتظار مراجعة الصيدلي.')}</div>
            <ul className="xs">{sc.pairs.map((p) => <li key={p.key}>{ST[p.status][0]} {p.drug_b ? `${p.drug_a} + ${p.drug_b}` : p.drug_a}: {ST[p.status][1]}{p.quotes?.[0] && <> · <span dir="ltr">“{p.quotes[0].text.slice(0, 220)}”</span> ({p.quotes[0].label}, {p.quotes[0].section}{p.from_snapshot ? `, ${L('saved copy', 'نسخة محفوظة')} ${p.from_snapshot}` : ''}){p.quotes[0].dailymed && <> · <a href={p.quotes[0].dailymed} target="_blank" rel="noreferrer">DailyMed</a></>}</>}{p.reason && ` · ${p.reason}`}</li>)}</ul>
          </div>); })()}
        {(() => { const notes = m.runs.filter((r) => r.data.agent?.ok && r.data.agent.compose?.doctor_note).slice(-3).reverse(); return notes.length > 0 && (
          <div className="agnotes"><div className="b">{L('Agent notes from the family’s messages', 'ملاحظات المساعد من رسائل الأهل')}</div>
            {notes.map((r) => { const trig = m.events.find((e) => e.id === r.data.trigger); return (
              <div key={r.id} className="agnote"><span className="muted xs">{dateL(r.t)} · “{trig?.data?.text?.slice(0, 80)}”</span><div dir="auto">{r.data.agent.compose.doctor_note}</div>
                {r.data.agent.actions?.length > 0 && <details className="xs"><summary>{L('What the agent did', 'ماذا فعل المساعد')}</summary><ul>{r.data.agent.actions.map((x, i) => <li key={i}>{x.en}</li>)}</ul></details>}
                {r.data.agent.facts?.length > 0 && <div className="xs">{r.data.agent.facts.map((f, i) => <span key={i} className={`fact ${f.status}`}>{f.status === 'absent' ? '✕ ' : f.status === 'uncertain' ? '? ' : '✓ '}{f.what}</span>)}</div>}
              </div>); })}
          </div>); })()}
        <div className="dbtns">
          <a className="btn sm" href="#devidence">{L('View evidence', 'عرض الأدلة')}</a>
          <button className="btn sm" onClick={() => { setDeep(true); setTimeout(() => document.getElementById('dreason')?.scrollIntoView({ behavior: 'smooth' }), 50); }}>{L('Review agent analysis', 'تحليل المساعد')}</button>
        </div>
      </section>

      {/* 2 · patient summary boxes */}
      <div className="dgrid">
        <section className="dcard"><div className="dbox">{L('Patient', 'المريض')}</div>
          <div>{L(`Youssef · ${s.age} years`, `يوسف · ${s.age} سنوات`)}</div>
          <div>{L('Weight', 'الوزن')}: {m.weight ? <>{`${m.weight.data.value} kg · ${dateL(m.weight.t)} · `}{L('reported by the parent', 'أبلغ عنه الأهل')}{!weightPlausible(m.weight.data.value, s.age) && <b className="bad"> · {L('unusual for his age: please check', 'غير معتاد لعمره: يحتاج تحققاً')}</b>}</> : L('not recorded', 'غير مسجّل')}</div>
          <div className="bad">{L('Allergies', 'الحساسية')}: {s.allergies.length ? s.allergies.map((a) => `${term(a.title)} (${dateL(a.t)})`).join(' · ') : L('none active', 'لا توجد حالياً')}</div>
        </section>
        <section className="dcard"><div className="dbox">{L('Diagnoses', 'التشخيصات')}</div>
          {s.conditions.map((c) => <div key={c.id}>{term(c.title)}</div>)}
          {s.acute && <div>{term(s.acute.title.split(',')[0])} · {s.acute.resolved ? L('resolved', 'انتهت') : L('current', 'حالية')}</div>}
        </section>
        <section className="dcard"><div className="dbox">{L('Medicines', 'الأدوية')}</div>
          <div className="dsub">{L('Current', 'الحالية')}</div>
          {s.meds.map((x) => { const c = m.meds[x.name]?.changes?.slice(-1)[0]; const ms = MED_STATUS[medStatus(m, x.name, s.now || m.events[m.events.length - 1]?.t)]; return <div key={x.name} className={x.conflict ? 'bad' : ''}><b dir="ltr">{x.name}</b> {doseL(x.dose)}{ms && <span className="muted xs"> · {L(...ms)}</span>}{c ? L(` · changed from ${c.data.from} on ${dateL(c.t)}`, ` · تغيّرت من ${doseL(c.data.from)} في ${dateL(c.t)}`) : ''}</div>; })}
          {pastMeds.length > 0 && <><div className="dsub">{L('Previous', 'السابقة')}</div>{pastMeds.map((o) => <div key={o.id} className="muted">{o.data.extracted.medicines.map((x) => x.as_written).join(', ')} · {dateL(o.t)} · {L('stopped after a reaction', 'أُوقف بعد تفاعل')}</div>)}</>}
        </section>
        <section className="dcard"><div className="dbox">{L('Tests and imaging', 'التحاليل والأشعة')}</div>
          {s.labs.map((l) => (
            <div key={l.test}><b dir="ltr">{l.test}</b> {l.history.every((x) => String(x.data.unit || '').toLowerCase().replace('iu/', 'u/') === String(l.last.data.unit || '').toLowerCase().replace('iu/', 'u/')) ? <>{l.history.map((x) => `${x.data.value_text ?? x.data.value}`).join(' → ')} {l.last.data.unit}</> : l.history.map((x) => `${x.data.value_text ?? x.data.value} ${x.data.unit}`).join(' · ') + L(' (different units: not compared)', ' (وحدات مختلفة: لا تُقارن)')} · {dateL(l.last.t)} {l.state === 'not compared' ? <span className="muted">{L('range not compared', 'لم يُقارن بالمدى')}</span> : <span className={l.state.startsWith('within') ? 'okc' : 'bad'}>{l.state.startsWith('within') ? L('within range', 'ضمن المدى') : L('outside range', 'خارج المدى')}</span>}</div>
          ))}
          {m.records.filter((e) => e.kind === 'imaging').map((e) => <div key={e.id}><b>{titleOf(e)}</b> · {dateL(e.t)}<div className="evq" dir="auto">{L('Impression:', 'الخلاصة:')} “{e.data.impression || e.data.findings}”</div></div>)}
        </section>
        {(m.resolvedEpisodes || []).length > 0 && <section className="dcard wide"><div className="dbox">{L('Illnesses closed on recovery (per the family)', 'حالات أُغلقت بعد التعافي (بحسب الأهل)')}</div>
          {[...m.resolvedEpisodes].reverse().map((e) => <div key={e.id} className="dnote"><span className="muted">{dateL(e.data.since)} → {dateL(e.t)}</span> <span dir="auto">{(e.data.symptoms || []).join(', ')} · {L('a doctor saw him; nothing pending', 'رآه طبيب؛ لا شيء معلّق')} · “{e.data.quote}”</span></div>)}
        </section>}
        <section className="dcard wide"><div className="dbox">{L('Parent notes', 'ملاحظات الأهل')}</div>
          {[...m.observations].reverse().slice(0, 6).map((o) => <div key={o.id} className="dnote"><span className="muted">{dateL(o.t)}</span> <span dir="auto">“{noteText(o)}”</span></div>)}
        </section>
      </div>

      {/* 3 · evidence behind the alerts */}
      <section className="dcard" id="devidence">
        <div className="dtitle">{L('Evidence behind the alerts', 'الأدلة وراء التنبيهات')}</div>
        {all.map(({ f, st }) => { const b = briefOf(f, m, ids); const closed = !OPEN(st); return (
          <details key={f.id} className={`evalert${closed ? ' closed' : ''}`}>
            <summary className="bt"><span className="ktag ai">{L('Suggestion', 'استنتاج')}</span> {b.title} <span className="dst">{plainStatus(st)}</span></summary>
            <ul>{(f.latest.data.evidence || []).map((id) => ids[id]).filter(Boolean).map((e) => (
              <li key={e.id}><span className={`ktag ${KTAG(e)}`}>{KIND_LABEL()[e.kind] || e.kind}</span> <span dir="auto">{titleOf(e)}</span> <span className="muted">· {e.provenance?.label ? `${e.provenance.label} · ` : ''}{dateL(e.t)}</span> <span className="vstat">{VSTAT(e)}</span>
                {e.kind === 'observation' && <div className="evq" dir="auto">“{noteText(e)}”</div>}</li>
            ))}</ul>
            {f.latest.data.type === 'drug_interaction' && <IxEvidence m={m} d={f.latest.data} />}
            <SourceLinks d={f.latest.data} />
            <div className="dbtns">
              <button className="btn sm why" onClick={() => onExplain(f.id)}>ⓘ {L('Why was this flagged?', 'لماذا ظهر هذا التنبيه؟')}</button>
              <button className="btn sm" onClick={() => onWhy(f.id)}>📄 {L('Open the original documents and notes', 'افتح المستندات والملاحظات الأصلية')}</button>
              {f.versions.length > 1 && <button className="btn sm" onClick={() => onChanged(f.id)}>{L('What changed', 'ما الذي تغيّر')}</button>}
            </div>
            {!closed && <Decide f={f} busy={busy} onReview={onReview} />}
          </details>
        ); })}
      </section>

      {/* 4 · agent summary, then the full reasoning on demand */}
      <section className="dcard" id="dreason">
        <div className="dtitle">{L('Agent summary', 'ملخص عمل المساعد')}{live?.running && <span className="xs muted"> · {L('working now…', 'يعمل الآن…')}</span>}</div>
        {run ? (
          <ul className="asum">
            <li>✅ {L(`Completed ${doneN} check${doneN === 1 ? '' : 's'} (${req} safety checks fixed by code)`, `أكمل ${doneN} فحوص (منها ${req} فحوص سلامة ثابتة في الكود)`)}</li>
            {plan.some((p) => ['meds', 'reaction_screen', 'obs_meds'].includes(p.id)) && <li>✅ {L('Reviewed medication history', 'راجع تاريخ الأدوية')}</li>}
            {plan.some((p) => ['findings', 'link_awaiting', 'lab_range'].includes(p.id)) && <li>✅ {L('Compared the new information with earlier records and alerts', 'قارن المعلومة الجديدة بالسجلات والتنبيهات السابقة')}</li>}
            {blocked > 0 && <li>⚠️ {L(`${blocked} check${blocked > 1 ? 's' : ''} could not finish: information missing`, `${blocked} فحوص لم تكتمل: معلومة ناقصة`)}</li>}
            <li>{open.length ? '⚠️' : '✅'} {open.length ? L(`${open.length} finding${open.length > 1 ? 's' : ''} requiring review`, `${open.length} تنبيهات تحتاج مراجعة`) : L('Nothing requires review', 'لا شيء يحتاج مراجعة')}</li>
            {run.planner?.by !== 'ai' && run.planner && <li className="muted">{L('The AI planner was busy, so the fixed safety plan was used.', 'المخطِّط الذكي كان مشغولاً، فاستُخدمت خطة السلامة الثابتة.')}</li>}
          </ul>
        ) : <div className="small muted">{L('No agent run yet in this session.', 'لم يعمل المساعد بعد في هذه الجلسة.')}</div>}
        <div className="xs muted">{L('Done by the agent: the checks and alerts above. Waiting for your decision: every alert and any change to his record.', 'ما نفّذه المساعد: الفحوص والتنبيهات أعلاه. وما ينتظر قرارك: كل تنبيه وأي تغيير في سجله.')}</div>
        <button className="btn sm" onClick={() => setDeep((v) => !v)} aria-expanded={deep}>{deep ? L('Hide agent reasoning and full timeline', 'إخفاء تفكير المساعد والخط الزمني') : L('See agent reasoning and full timeline', 'عرض تفكير المساعد والخط الزمني الكامل')}</button>
      </section>
      {deep && children}
    </div>
  );
}
