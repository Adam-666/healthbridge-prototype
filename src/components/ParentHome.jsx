// The family's home screen: warm, simple, and reassuring the way a good doctor is: plain words, never vague.
// Every card is built from the agent's memory by fixed code (the level of worry comes from the code rules, never
// from the AI). Nothing here adds a fact: drug names, dates and statuses come from the records.
import { useEffect, useRef, useState } from 'react';
import { fmtDate } from '../client.js';
import { L, dateL, isAr, setLang, term, doseL } from '../i18n.js';

const ATTENTION = new Set(['allergy_conflict', 'allergy_exposure', 'warning']);
const OPEN = (st) => !/^(Accepted|Dismissed|Closed)/.test(st);

export function Mascot({ size = 60 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={L('The HealthBridge companion, smiling', 'رفيق HealthBridge مبتسماً')} style={{ flex: 'none' }}>
      <path d="M32 8c13 0 24 9 24 24 0 13-9 24-24 24S8 45 8 32C8 17 19 8 32 8z" fill="#BFE3DA" />
      <path d="M32 9c1-5 5-8 10-8-1 5-5 8-10 8z" fill="#7CC4A8" />
      <circle cx="24" cy="30" r="3.2" fill="#1F3B38" /><circle cx="40" cy="30" r="3.2" fill="#1F3B38" />
      <path d="M25 38c4 4 10 4 14 0" stroke="#1F3B38" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <circle cx="19" cy="37" r="3" fill="#F7C8AE" /><circle cx="45" cy="37" r="3" fill="#F7C8AE" />
    </svg>
  );
}

// How worried to be, from the finding's status (set by the code rules).
export function worryChip(status) {
  if (/Needs clinician review now/.test(status)) return { cls: 'now', text: L('Contact his doctor now', 'تواصل مع طبيبه الآن') };
  if (/Awaiting/.test(status)) return { cls: 'wait', text: L('Waiting for an answer', 'في انتظار إجابة') };
  if (/Review later/.test(status)) return { cls: 'wait', text: L('His doctor will look at it later', 'سينظر فيه طبيبه لاحقاً') };
  return { cls: 'today', text: L('Ask his doctor today · not an emergency', 'اسأل طبيبه اليوم · ليست حالة طارئة') };
}

export function byId(m) { return Object.fromEntries(m.events.map((e) => [e.id, e])); }

// The plain card for one open finding: headline, one sentence, and where it came from.
export function cardFor(f, m, ids) {
  const d = f.latest.data;
  const ev = (d.evidence || []).map((id) => ids[id]).filter(Boolean);
  const rx = ev.filter((e) => e.kind === 'prescription').pop();
  const allergy = ev.find((e) => e.kind === 'allergy' || e.kind === 'clinical_fact');
  const drug = rx?.data?.extracted?.medicine || rx?.data?.extracted?.generic || d.drug || '';
  const year = allergy ? allergy.t.slice(0, 4) : '';
  const fromHospital = /hospital/i.test(allergy?.provenance?.label || '');
  const where = allergy ? (fromHospital ? L(`his ${year} hospital report`, `تقرير المستشفى لعام ${year}`) : L('his record', 'سجلّه')) : L('his record', 'سجلّه');
  switch (d.type) {
    case 'allergy_conflict':
      return {
        kind: 'attention', allergyLine: true,
        title: L('Check with his doctor before the next dose', 'راجِع طبيبه قبل إعطائه الجرعة التالية'),
        body: d.reaction
          ? L(`New symptoms began after ${drug}. It may be a reaction; the cause is not confirmed.`, `ظهرت أعراض جديدة بعد دواء ${drug}. قد يكون ذلك تفاعلاً، والسبب غير مؤكد.`)
          : L(`Today’s ${drug} is in the same family as the allergy in ${where}.`, `دواء اليوم (${drug}) من نفس عائلة الدواء المسجّل كحساسية في ${where}.`),
        source: L(`Safety rule · ${where} + today’s prescription`, `قاعدة سلامة · ${where} + وصفة اليوم`),
      };
    case 'allergy_exposure':
      return {
        kind: 'attention', allergyLine: true,
        title: L('Tell his doctor about the medicine you gave', 'أخبِر طبيبه بالدواء الذي أعطيته'),
        body: L(`The medicine in your note is in the same family as his recorded allergy.`, `الدواء المذكور في ملاحظتك من نفس عائلة الدواء المسجّل كحساسية لديه.`),
        source: L(`Safety rule · ${where} + your note`, `قاعدة سلامة · ${where} + ملاحظتك`),
      };
    case 'possible_reaction':
      return {
        kind: /Needs clinician review now/.test(f.status) ? 'attention' : 'changed', allergyLine: /Needs clinician review now/.test(f.status),
        title: L('New symptoms after a medicine', 'أعراض جديدة بعد دواء'),
        body: L(`They began after ${d.drug}. It may be a reaction; the cause is not confirmed. No allergy to this medicine is on record.`, `بدأت بعد دواء ${d.drug}. قد يكون ذلك تفاعلاً، والسبب غير مؤكد. ولا توجد حساسية مسجّلة لهذا الدواء.`),
        source: L('Timing rule · your note + his medicines', 'قاعدة التوقيت · ملاحظتك + أدويته'),
      };
    case 'med_effect_pattern': {
      const val = m.meds.valproate;
      const ch = val?.changes?.[val.changes.length - 1];
      const resolved = /Resolved/.test(f.status);
      return {
        kind: 'changed',
        title: resolved ? L('He is back to his usual self', 'عاد إلى طبيعته') : L('Some changes since his medicine dose went up', 'تغيّرات منذ رفع جرعة دوائه'),
        body: resolved
          ? L('He is better on the same dose. This stays in his story for his doctor.', 'تحسّن على نفس الجرعة. ويبقى ذلك في قصته الصحية ليراه طبيبه.')
          : L(`You noticed changes after the valproate dose went up${ch ? ` on ${dateL(ch.t)}` : ''}. We added them gently to his doctor’s note. The cause is not confirmed.`, `لاحظتم تغيّرات بعد رفع جرعة الفالبروات${ch ? ` في ${dateL(ch.t)}` : ''}. أضفناها بهدوء إلى ملاحظة الطبيب، والسبب غير مؤكد.`),
      };
    }
    case 'lab_out_of_range':
      return {
        kind: 'changed',
        title: L('A test result to look at', 'نتيجة تحليل تستحق المتابعة'),
        body: L(`${d.test} was outside the range printed on its report. His doctor will read it with the rest of his story.`, `نتيجة ${d.test} خارج المدى المطبوع على التقرير. سيقرؤها طبيبه مع بقية قصته.`),
      };
    default:
      return { kind: 'attention', title: L('Something to check with his doctor', 'أمر يحتاج مراجعته مع طبيبه'), body: d.statement };
  }
}

// The text of an open task, in the interface language when an Arabic version was stored.
function taskText(n, m) {
  if (n.id.startsWith('info:')) { const r = m.infoRequests[n.id.slice(5)]; if (r) return isAr() ? r.question_ar || r.question : r.question; }
  if (n.id === 'weight') return L('What is his weight now? Children’s doses depend on weight.', 'ما وزنه الآن؟ جرعات الأطفال تعتمد على الوزن.');
  if (!isAr()) return n.text;
  if (n.id.startsWith('identity:')) return 'هل المستند المرفوع يخص يوسف؟';
  if (n.id.startsWith('identify:')) return `ما المادة الفعّالة في «${n.id.slice(9).replace('unlisted:', '')}»؟ فحص الحساسية لم يكتمل بعد.`;
  return n.text;
}

// ---------- section 3: what HealthBridge is doing now, in plain steps built from the real run events ----------
const PLAN_PLAIN = {
  allergies: ['Comparing it with his recorded allergies', 'نقارنه بالحساسية المسجّلة في ملفه'],
  meds: ['Comparing it with his current medicines', 'نقارنه بأدويته الحالية'],
  obs_meds: ['Looking through your earlier notes', 'نبحث في ملاحظاتكم السابقة'],
  dose: ['Checking the dose', 'نتحقق من الجرعة'],
  consistency: ['Making sure his records agree', 'نتأكد أن سجلاته لا تتعارض'],
  lab_range: ['Comparing the result with the range on the report', 'نقارن النتيجة بالمدى المطبوع على التقرير'],
  link_awaiting: ['Linking it to an alert that was waiting for this test', 'نربطها بتنبيه كان ينتظر هذا التحليل'],
  reaction_screen: ['Looking for a medicine started or changed before these signs', 'نبحث عن دواء بدأ أو تغيّرت جرعته قبل هذه العلامات'],
  label: ['Reading the official medicine label (FDA)', 'نقرأ النشرة الرسمية للدواء (FDA)'],
  warning: ['Checking for danger signs', 'نفحص علامات الخطر'],
  findings: ['Re-checking earlier alerts', 'نعيد فحص التنبيهات السابقة'],
  answer: ['Reading your answer', 'نقرأ إجابتكم'],
  mention_meds: ['Identifying the medicine you named', 'نتعرف على الدواء الذي ذكرتموه'],
  clarify: ['Preparing a question for you', 'نجهّز سؤالاً لكم'],
};
const ICON = { done: '✅', running: '⏳', blocked: '⚠️', pending: '·' };

function stepsFromRun(lr, m) {
  const d = lr.data;
  const trig = m.events.find((e) => e.id === d.trigger);
  const created = trig ? m.events.filter((e) => e.seq > trig.seq && e.seq < lr.seq) : [];
  const out = [];
  if (trig?.kind === 'document') out.push(['✅', L(`We read the ${({ prescription: 'prescription', lab_report: 'lab report', imaging_report: 'imaging report' })[trig.data.document?.document_type] || 'document'}.`, `قرأنا ${({ prescription: 'الوصفة الطبية', lab_report: 'تقرير التحليل', imaging_report: 'تقرير الأشعة' })[trig.data.document?.document_type] || 'المستند'}.`)]);
  else if (trig?.kind === 'prescription') { out.push(['✅', L('We read the prescription.', 'قرأنا الوصفة الطبية.')]); if (trig.data.extracted) out.push(['✅', L(`We identified the medicine: ${trig.data.extracted.medicine || trig.data.extracted.generic}.`, `تعرّفنا على الدواء: ${trig.data.extracted.medicine || trig.data.extracted.generic}.`)]); }
  else if (trig?.kind === 'lab_result') out.push(['✅', L(`We read ${trig.data.test}: ${trig.data.value} ${trig.data.unit} (range on the report ${trig.data.range_low}–${trig.data.range_high}).`, `قرأنا نتيجة ${trig.data.test}: ${trig.data.value} ${trig.data.unit} (المدى في التقرير ${trig.data.range_low}–${trig.data.range_high}).`)]);
  else if (trig?.data?.checkin) out.push(['✅', L('We saved today’s check-in.', 'حفظنا متابعة اليوم.')]);
  else if (trig?.data?.weight) out.push(['✅', L(`We saved his weight: ${trig.data.weight.value} kg.`, `حفظنا وزنه: ${trig.data.weight.value} كجم.`)]);
  else if (trig?.kind === 'observation') out.push(['✅', L('We read your note.', 'قرأنا ملاحظتكم.')]);
  else if (trig?.kind === 'review') out.push(['✅', L('We saved the doctor’s decision.', 'حفظنا قرار الطبيب.')]);
  for (const e of created) {
    if (e.kind === 'prescription') out.push(['✅', L(`We identified the medicine: ${e.data.extracted?.medicine || e.data.extracted?.generic}.`, `تعرّفنا على الدواء: ${e.data.extracted?.medicine || e.data.extracted?.generic}.`)]);
    if (e.kind === 'lab_result') out.push(['✅', L(`We read ${e.data.test}: ${e.data.value_text ?? e.data.value} ${e.data.unit} (range on the report ${e.data.range_low}–${e.data.range_high}).`, `قرأنا نتيجة ${e.data.test}: ${e.data.value_text ?? e.data.value} ${e.data.unit} (المدى في التقرير ${e.data.range_low}–${e.data.range_high}).`)]);
  }
  const allergy = m.allergies[0] || m.removedAllergies?.[0]?.allergies?.[0];
  for (const fid of d.findings) {
    const f = m.findings[fid]; if (!f) continue;
    const v = f.versions.find((x) => x.data.trigger === d.trigger) || f.latest;
    const isNew = f.versions[0] === v;
    const t = v.data.type;
    if (t === 'allergy_conflict' && isNew) {
      out.push(['⚠️', L(`His file has a recorded penicillin allergy (${allergy?.provenance.label || 'record'}, ${dateL(allergy?.t)}).`, `ملف يوسف فيه حساسية مسجّلة من البنسلين (${/hospital/i.test(allergy?.provenance.label || '') ? 'تقرير المستشفى' : 'سجله'}، ${dateL(allergy?.t)}).`)]);
      out.push(['🔍', L('The new medicine is in the penicillin family, so it may not suit him until his doctor checks the allergy.', 'الدواء الجديد من عائلة البنسلين، لذلك قد لا يناسبه حتى يراجع الطبيب نوع الحساسية وخطورتها.')]);
    } else if (t === 'med_effect_pattern') {
      out.push(['🔍', /Resolved|Weakened/.test(v.data.status) || v.data.balance?.against > (f.versions[f.versions.indexOf(v) - 1]?.data.balance?.against || 0)
        ? L('The new information points the other way: we lowered the concern on the medicine-change alert.', 'المعلومة الجديدة تشير للاتجاه المعاكس: خفّضنا درجة القلق في تنبيه تغيير الجرعة.')
        : L('We linked this to the earlier valproate dose change, your notes and the liver test.', 'ربطنا هذا بتغيير جرعة الفالبروات السابق، وبملاحظاتكم، وبتحليل الكبد.')]);
    } else if (isNew) out.push(['⚠️', cardFor(f, m, byId(m)).title]);
    else out.push(['🔍', L('We re-checked an earlier alert with this new information.', 'أعدنا فحص تنبيه سابق بهذه المعلومة الجديدة.')]);
  }
  const lab = (d.external || []).find((r) => r.ok && r.found);
  if (lab) out.push(['🔍', L(`The official label of ${lab.drug} (FDA) lists ${[...new Set(lab.matches.map((q) => q.term))].slice(0, 3).join(', ')} among possible effects. This does not prove the cause.`, `النشرة الرسمية لدواء ${lab.drug} (FDA) تذكر ${[...new Set(lab.matches.map((q) => q.term))].slice(0, 3).join('، ')} ضمن الآثار المحتملة. وهذا لا يثبت السبب.`)]);
  if (d.findings.length) out.push(['✅', L('We added it to the doctor’s review list.', 'أضفنا ذلك إلى قائمة مراجعة الطبيب.')]);
  else if (!d.stats?.degraded) out.push(['✅', L('Nothing worrying. It is saved in his file.', 'لا شيء مقلق. حُفظ في ملفه.')]);
  if (d.findings.length) out.push(['💚', L('See “What we understood” below, and talk it over with his doctor.', 'التفاصيل في «ماذا فهمنا» بالأسفل، ويمكنك مناقشتها مع الطبيب.')]);
  return out;
}

function NowPanel({ live, lastRun, m, error, onRetry }) {
  const lr = lastRun?.data?.mode === 'live' ? lastRun : null;
  let rows; let title;
  if (live) {
    title = live.running ? L('HealthBridge is working on it…', 'HealthBridge يعمل الآن…') : L('HealthBridge stopped', 'توقّف HealthBridge');
    rows = live.plan.filter((p) => p.status !== 'skipped').map((p) => [ICON[p.status] || '·', L(...(PLAN_PLAIN[p.id] || [p.label, p.label]))]);
    if (!rows.length) rows = [['⏳', L('Reading what you sent and making a plan…', 'نقرأ ما أرسلتموه ونضع خطة…')]];
  } else if (lr) {
    title = L('What HealthBridge just did', 'ماذا فعل HealthBridge الآن');
    rows = stepsFromRun(lr, m);
  } else {
    title = L('What is HealthBridge doing now?', 'ماذا يفعل HealthBridge الآن؟');
    rows = [['💚', L('Waiting for something new. Add a prescription, a test or a note, and you will see each step here.', 'ينتظر شيئاً جديداً. أضِف وصفة أو تحليلاً أو ملاحظة، وسترى كل خطوة هنا.')]];
  }
  return (
    <section className={`ph-now${live ? ' working' : ''}`} aria-live="polite">
      <h2>🔍 {title}</h2>
      <ol>{rows.map(([ic, tx], i) => <li key={i} style={{ animationDelay: `${i * 0.25}s` }}><span className="ic">{ic}</span><span>{tx}</span></li>)}</ol>
      {lr?.data.stats?.degraded && <div className="ph-busy">⏳ {L('The AI service is busy, so HealthBridge used its basic rules. Every safety check still ran.', 'خدمة الذكاء الاصطناعي مزدحمة، فعمل HealthBridge بقواعده الأساسية. وكل فحوص السلامة اكتملت.')}</div>}
      {error && <div className="ph-err">{error} <button className="ph-btn sm" onClick={onRetry}>{L('Try again', 'حاول مرة أخرى')}</button></div>}
    </section>
  );
}

// ---------- section 4: what we understood about his health (built from the record, never invented) ----------
function storyPoints(m, ids) {
  const pts = [];
  const open = Object.values(m.findings).filter((f) => !/^(Dismissed|Closed)/.test(f.latest.data.status));
  const conflict = open.find((f) => f.latest.data.type === 'allergy_conflict');
  const allergy = m.allergies[0];
  if (conflict) {
    const c = cardFor(conflict, m, ids);
    const rx = (conflict.latest.data.evidence || []).map((id) => ids[id]).filter((e) => e?.kind === 'prescription').pop();
    const drug = rx?.data?.extracted?.medicine || rx?.data?.extracted?.generic || '';
    pts.push({ kind: 'danger', wow: true,
      title: L(`Do not give the next dose of ${drug} before you talk to his doctor or pharmacist.`, `لا تعطِه الجرعة التالية من ${drug} قبل أن تكلّم طبيبه أو الصيدلي.`),
      body: L(`Youssef has a severe penicillin allergy on record, and today’s prescription has ${drug}, which is in the penicillin family.`, `يوسف لديه حساسية شديدة مسجّلة من البنسلين، والوصفة الجديدة فيها ${drug}، وهو من عائلة البنسلين.`) + (/Accepted/.test(conflict.latest.data.status) ? L(' His doctor has confirmed this alert.', ' وقد أكّد الطبيب هذا التنبيه.') : ''),
      line998: true,
      source: L(`Sources: ${allergy?.provenance.label || 'record'}, ${dateL(allergy?.t)} · new prescription, ${dateL(rx?.t)}`, `المصدر: ${/hospital/i.test(allergy?.provenance.label || '') ? 'تقرير المستشفى' : 'سجله'}، ${dateL(allergy?.t)} · الوصفة الجديدة، ${dateL(rx?.t)}`) });
    void c;
  } else if (allergy) {
    pts.push({ kind: 'info', title: L('Important allergy information', 'معلومة مهمة عن الحساسية'), body: L(`Youssef has a recorded penicillin allergy. Always mention it before any new medicine.`, `يوسف لديه حساسية مسجّلة من البنسلين. اذكرها دائماً قبل أي دواء جديد.`), source: L(`Source: ${allergy.provenance.label}, ${dateL(allergy.t)}`, `المصدر: ${/hospital/i.test(allergy.provenance.label) ? 'تقرير المستشفى' : 'سجله'}، ${dateL(allergy.t)}`) });
  } else if (m.removedAllergies?.length) {
    const r = m.removedAllergies[0]; const title = r.allergies.map((a) => a.data.title).join(', ');
    pts.push({ kind: 'info', title: L('Allergy removed by his doctor', 'أزال الطبيب الحساسية'), body: L(`${title} was removed from his active record by his doctor on ${dateL(r.event.t)}. It stays in his history.`, `أزال الطبيب ${term(title)} من سجله الحالي في ${dateL(r.event.t)}، وتبقى في تاريخه الصحي.`) });
  }
  const pat = open.find((f) => f.latest.data.type === 'med_effect_pattern') || Object.values(m.findings).find((f) => f.latest.data.type === 'med_effect_pattern');
  if (pat) {
    const val = m.meds.valproate; const ch = val?.changes?.[val.changes.length - 1];
    const since = ch?.t || '0';
    const notes = m.observations.filter((o) => o.t > since && (o.data.extracted?.symptoms || []).some((x) => x === 'drowsiness' || x === 'reduced_appetite'));
    const alts = m.events.filter((e) => e.kind === 'lab_result' && e.data.test === 'ALT').sort((a, b) => (a.t < b.t ? -1 : 1));
    const before = [...alts].reverse().find((e) => e.t < since); const high = alts.find((e) => e.t >= since && e.data.value > e.data.range_high);
    const last = alts[alts.length - 1];
    const normalAgain = high && last && last.t > high.t && last.data.value <= last.data.range_high;
    const label = (m.runs || []).flatMap((r) => r.data.external || []).reverse().find((r) => r.ok && r.found && r.drug === 'valproate');
    pts.push({ kind: normalAgain ? 'calm' : 'watch', wow: true,
      title: normalAgain ? L('The new liver test is normal, so we lowered the concern', 'تحليل الكبد الجديد طبيعي، فخفّضنا درجة القلق') : L('Changes worth reviewing', 'تغيّرات تستحق المراجعة'),
      body: [
        ch && L(`The valproate dose went up on ${dateL(ch.t)}.`, `رُفعت جرعة الفالبروات في ${dateL(ch.t)}.`),
        notes.length && L(`After that you recorded ${notes.length} notes about sleepiness or eating less (latest ${dateL(notes[notes.length - 1].t)}).`, `بعدها سجّلتم ${notes.length} ملاحظات عن النعاس أو قلة الأكل (آخرها ${dateL(notes[notes.length - 1].t)}).`),
        high && L(`ALT went from ${before ? `${before.data.value} (${dateL(before.t)})` : 'normal'} to ${high.data.value} ${high.data.unit} (${dateL(high.t)}); the range on the report is ${high.data.range_low}–${high.data.range_high}.`, `وارتفع تحليل الكبد ALT من ${before ? `${before.data.value} (${dateL(before.t)})` : 'قيمة طبيعية'} إلى ${high.data.value} ${high.data.unit} (${dateL(high.t)})، والمدى في التقرير ${high.data.range_low}–${high.data.range_high}.`),
        normalAgain && L(`The new test on ${dateL(last.t)} is ${last.data.value} ${last.data.unit}, inside the range.`, `والتحليل الجديد في ${dateL(last.t)}: ${last.data.value} ${last.data.unit}، ضمن المدى.`),
        label && L(`The official valproate label (FDA) lists ${[...new Set(label.matches.map((q) => q.term))].slice(0, 3).join(', ')} among possible effects.`, `والنشرة الرسمية للفالبروات (FDA) تذكر ${[...new Set(label.matches.map((q) => q.term))].slice(0, 3).join('، ')} ضمن الآثار المحتملة.`),
      ].filter(Boolean).join(' '),
      note: normalAgain ? L('His doctor still decides; the sleepiness stays on the list to follow.', 'القرار يبقى للطبيب، والنعاس يبقى في قائمة المتابعة.') : L('There may be a link worth a medical review, but we cannot say the medicine is the cause.', 'قد تكون هناك علاقة تستحق تقييم الطبيب، لكن لا نستطيع الجزم بأن الدواء هو السبب.'),
      source: L('Sources: lab reports, the dose record and your notes', 'المصادر: تقارير التحاليل، وسجل الجرعة، وملاحظاتكم'), link: label?.label?.dailymed });
  }
  for (const f of open) {
    if (['allergy_conflict', 'med_effect_pattern'].includes(f.latest.data.type)) continue;
    const c = cardFor(f, m, ids);
    pts.push({ kind: c.kind === 'attention' ? 'danger' : 'watch', title: c.title, body: c.body, source: c.source, line998: c.allergyLine });
  }
  return pts;
}

// ---------- section 7: questions for the next visit (fixed templates from what is on record) ----------
function visitQuestions(m) {
  const q = [];
  const open = Object.values(m.findings).filter((f) => !/^(Dismissed|Closed)/.test(f.latest.data.status));
  if (open.some((f) => f.latest.data.type === 'allergy_conflict')) q.push(L('Is the new prescription suitable with his recorded penicillin allergy? If not, what should replace it?', 'هل الوصفة الجديدة مناسبة مع حساسية البنسلين المسجّلة؟ وإن لم تكن، فما البديل؟'));
  const pat = open.find((f) => f.latest.data.type === 'med_effect_pattern');
  if (pat) {
    const alts = m.events.filter((e) => e.kind === 'lab_result' && e.data.test === 'ALT').sort((a, b) => (a.t < b.t ? -1 : 1));
    const last = alts[alts.length - 1];
    if (last && last.data.value > last.data.range_high) q.push(L('Does the raised ALT need a repeat test or other checks?', 'هل يحتاج ارتفاع ALT إلى إعادة التحليل أو فحوص أخرى؟'));
    else q.push(L('The liver test is back in range: do we keep the same dose and the same follow-up?', 'تحليل الكبد عاد ضمن المدى: هل نستمر على نفس الجرعة ونفس المتابعة؟'));
    q.push(L('Could the sleepiness and eating less be related to the valproate dose change?', 'هل يمكن أن يرتبط النعاس وقلة الأكل بتغيير جرعة الفالبروات؟'));
    q.push(L('Are there instructions for following his sleep and appetite at home?', 'هل توجد تعليمات لمتابعة نومه وشهيته في البيت؟'));
  }
  if (!m.weight && Object.values(m.meds).some((x) => x.prescribed)) q.push(L('Which weight are his doses based on?', 'على أي وزن تُحسب جرعاته؟'));
  for (const f of open) if (f.latest.data.type === 'possible_reaction') q.push(L(`Do the new symptoms after ${f.latest.data.drug} mean the medicine should change?`, `هل الأعراض الجديدة بعد ${f.latest.data.drug} تعني أن الدواء يجب أن يتغيّر؟`));
  return q;
}

const CHECKS = [
  { k: 'mood', e: '😊', en: 'Mood', ar: 'المزاج', bg: '#F3EFFB', opts: [['good', '😊', 'Good', 'جيد'], ['usual', '😐', 'As usual', 'عادي'], ['upset', '😟', 'Upset', 'متضايق']] },
  { k: 'sleep', e: '🌙', en: 'Sleep', ar: 'النوم', bg: '#EAF6F3', opts: [['good', '😴', 'Slept well', 'نام جيداً'], ['less', '🌗', 'Slept less', 'نام أقل'], ['sleepy', '🥱', 'Sleepier than usual', 'نعسان أكثر من المعتاد']] },
  { k: 'energy', e: '⚡', en: 'Energy', ar: 'النشاط', bg: '#FFF6DD', opts: [['active', '⚡', 'Active', 'نشيط'], ['usual', '🙂', 'As usual', 'عادي'], ['tired', '😮‍💨', 'Tired', 'متعب']] },
  { k: 'eating', e: '🍎', en: 'Eating', ar: 'الأكل', bg: '#FFF1E6', opts: [['good', '🍽️', 'Ate well', 'أكل جيداً'], ['less', '🥄', 'Ate less', 'أكل أقل من العادة'], ['none', '🚫', 'Hardly ate', 'لم يأكل تقريباً']] },
];

// first-use help bubbles, shown once per browser
const TOUR_KEY = 'healthbridge.tour.v1';
const TOUR = [
  ['try', () => L('Start here: tap one of these three to see what HealthBridge does.', 'ابدأ من هنا: اضغط واحداً من هذه الثلاثة لترى ماذا يفعل HealthBridge.')],
  ['now', () => L('Each step HealthBridge takes appears here, in plain words.', 'كل خطوة يقوم بها HealthBridge تظهر هنا بكلام بسيط.')],
  ['story', () => L('What it understood from his whole file, with the source of each point.', 'ما فهمه من ملفه كله، ومع كل نقطة مصدرها.')],
];
function Bubble({ id, tour, setTour }) {
  if (tour < 0 || TOUR[tour]?.[0] !== id) return null;
  const next = () => { const n = tour + 1 >= TOUR.length ? -1 : tour + 1; setTour(n); if (n < 0) try { localStorage.setItem(TOUR_KEY, 'done'); } catch { /* ignore */ } };
  return (
    <div className="ph-bubble" role="note">
      <span>{TOUR[tour][1]()}</span>
      <button onClick={next}>{tour + 1 >= TOUR.length ? L('Got it', 'فهمت') : L('Next', 'التالي')} ({tour + 1}/{TOUR.length})</button>
    </div>
  );
}

export default function ParentHome({ s, m, now, lastRun, live, error, onRetry, onUpload, onTryRx, onTryNote, onTryLab, onSendInput, onSendNote, onDoctor, onEmergency, onAnswer, busy }) {
  const [note, setNote] = useState('');
  const [pick, setPick] = useState(null);
  const [weight, setWeight] = useState('');
  const [tour, setTour] = useState(() => { try { return localStorage.getItem(TOUR_KEY) ? -1 : 0; } catch { return -1; } });
  const nowRef = useRef(null);
  const ids = byId(m);
  const story = storyPoints(m, ids);
  const questions = visitQuestions(m);
  const tasks = s.needs.filter((n) => n.kind === 'task');
  const name = L('Youssef', 'يوسف');
  const hour = Number(now.slice(11, 13));
  const send = () => { const t = note.trim(); if (!t || busy) return; onSendNote(t); setNote(''); };
  const tried = (k) => m.events.some((e) => k(e));
  const rxDone = tried((e) => e.kind === 'prescription' && /amoxicillin-clavulanate/.test(e.data.extracted?.generic || ''));
  const labDone = tried((e) => e.kind === 'lab_result' && e.data.test === 'ALT' && e.t > '2026-12-01');
  useEffect(() => { if (live) nowRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }, [Boolean(live)]);

  const curMeds = s.meds;
  const pastMeds = m.observations.filter((o) => o.t < '2025-01-01' && (o.data.extracted?.medicines || o.data.extracted?.medicines_mentioned || []).length);

  return (
    <div className="fam">
      {/* 1 · welcome */}
      <div className="ph-hero">
        <Mascot />
        <div>
          <h1>{hour < 12 ? L(`Good morning, ${name}’s family`, `صباح الخير يا عائلة ${name}`) : L(`Good evening, ${name}’s family`, `مساء الخير يا عائلة ${name}`)} ☀️</h1>
          <span>{name} · {s.age} {L('years', 'سنوات')} · {s.conditions.map((c) => term(c.title)).join(' · ')}</span>
        </div>
      </div>

      {/* 2 · add */}
      <section className="ph-card">
        <button className="ph-btn primary ph-big" onClick={onUpload} disabled={busy}>📷 {L('Add a prescription, test or report', 'أضِف وصفة أو تحليلاً أو تقريراً')}</button>
        <div className="ph-try-h">{L('Or try one of these (made-up papers for Youssef):', 'أو جرّب واحداً من هذه (أوراق تجريبية ليوسف):')}</div>
        <div className="ph-try">
          <button onClick={onTryRx} disabled={busy || rxDone}><b>①</b><span>{L('Today’s prescription', 'وصفة اليوم')}</span><small>{rxDone ? L('done ✓', 'تمّت ✓') : L('a new antibiotic', 'مضاد حيوي جديد')}</small></button>
          <button onClick={onTryNote} disabled={busy}><b>②</b><span>{L('A note: sleepy, eating less', 'ملاحظة: نعسان ولا يأكل')}</span><small>{L('from home', 'من البيت')}</small></button>
          <button onClick={onTryLab} disabled={busy || labDone}><b>③</b><span>{L('The new liver test', 'تحليل الكبد الجديد')}</span><small>{labDone ? L('done ✓', 'تمّ ✓') : 'PDF'}</small></button>
        </div>
        <Bubble id="try" tour={tour} setTour={setTour} />
      </section>

      {/* 3 · now */}
      <div ref={nowRef}><NowPanel live={live} lastRun={lastRun} m={m} error={error} onRetry={onRetry} /></div>
      <Bubble id="now" tour={tour} setTour={setTour} />

      {/* open questions from the agent */}
      {tasks.map((n) => (
        <section key={n.id} className="ph-task">
          <div className="ph-task-h">🙋 {L('HealthBridge has a question for you', 'لدى HealthBridge سؤال لك')}</div>
          <div className="ph-task-t" dir="auto">{taskText(n, m)}</div>
          {n.id === 'weight' ? (
            <div className="ph-inline">
              <input type="number" inputMode="decimal" min="3" max="150" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder={L('e.g. 23', 'مثلاً 23')} aria-label={L('Weight in kg', 'الوزن بالكيلوجرام')} disabled={busy} />
              <span>{L('kg', 'كجم')}</span>
              <button className="ph-btn primary" disabled={busy || !(Number(weight) >= 3 && Number(weight) <= 150)} onClick={() => { const v = Math.round(Number(weight) * 10) / 10; setWeight(''); onSendInput({ text: `Weight: ${v} kg`, weight: { value: v } }); }}>{L('Save weight', 'احفظ الوزن')}</button>
            </div>
          ) : (n.id.startsWith('info:') || n.id.startsWith('identify:')) && <button className="ph-btn primary" onClick={() => onAnswer(n.id.startsWith('info:') ? n.id.slice(5) : null)} disabled={busy}>{L('Answer', 'أجِب')}</button>}
        </section>
      ))}

      {/* 4 · what we understood */}
      <section className="ph-story">
        <h2>💚 {L(`What we understood about ${name}’s health`, `ماذا فهمنا عن صحة ${name}؟`)}</h2>
        <Bubble id="story" tour={tour} setTour={setTour} />
        {story.map((p, i) => (
          <div key={i} className={`ph-pt ${p.kind}${p.wow ? ' wow' : ''}`}>
            <h3>{p.title}</h3>
            <p>{p.body}</p>
            {p.note && <p className="note">{p.note}</p>}
            {p.line998 && <div className="ph-998"><span className="ph-reddot" /><span>{L(<>If his lips or face swell, or he struggles to breathe: <b>call 998 now</b>.</>, <>إذا تورّمت شفتاه أو وجهه، أو صعب عليه التنفّس: <b>اتصل بالإسعاف فوراً</b> (998 في الإمارات · 123 في مصر).</>)}</span></div>}
            {p.source && <span className="ph-src">{p.source}{p.link && <> · <a href={p.link} target="_blank" rel="noreferrer">DailyMed</a></>}</span>}
          </div>
        ))}
        <p className="ph-fine">{L('Everything here comes from his record. It is not a diagnosis and does not prove the cause of any symptom.', 'كل ما سبق مأخوذ من سجله، وليس تشخيصاً ولا إثباتاً لسبب أي عرض.')}</p>
      </section>

      {/* 5 · doctor's instructions and treatment plan */}
      <section className="ph-card">
        <h2>💊 {L('Doctor’s instructions and treatment plan', 'تعليمات الطبيب وخطة العلاج')}</h2>
        <div className="ph-sub">{L('Medicines now', 'الأدوية الحالية')}</div>
        {curMeds.map((x) => {
          const rx = (m.meds[x.name] || m.meds[`unlisted:${x.name}`])?.start;
          const ai = rx?.kind === 'prescription' && (rx.provenance.chain || []).includes('AI-extracted');
          const xr = rx?.data?.extracted || {};
          return (
            <div key={x.name} className={`ph-med${x.conflict ? ' bad' : ''}`}>
              <div><b dir="ltr">{x.name}</b> <span dir="auto">{doseL(x.dose) || L('dose not recorded', 'الجرعة غير مسجّلة')}</span>{x.conflict && <span className="ph-warn"> · {L('same family as his allergy', 'من عائلة دواء الحساسية')}</span>}</div>
              {ai ? (
                <div className="ph-asw">
                  <span className="tag-ai">{L('Read by AI from the photo · confirmed by you', 'قرأه الذكاء الاصطناعي من الصورة · وأكّدتموه')}</span>
                  <span className="ph-asw-t" dir="ltr">{[xr.medicine, xr.dose, xr.frequency, xr.duration].filter(Boolean).join(' · ')}</span>
                </div>
              ) : rx?.kind === 'prescription' ? <span className="tag-doc">{L(`From the prescription · ${dateL(rx.t)}`, `من الوصفة · ${dateL(rx.t)}`)}</span>
                : <span className="tag-doc">{L(`From his record${rx ? ` · since ${dateL(rx.t)}` : ''}`, `من سجله${rx ? ` · منذ ${dateL(rx.t)}` : ''}`)}</span>}
            </div>
          );
        })}
        {pastMeds.length > 0 && <div className="ph-sub">{L('Earlier medicines', 'أدوية سابقة')}</div>}
        {pastMeds.map((o) => <div key={o.id} className="ph-line ph-mute" dir="auto">{(o.data.extracted.medicines || []).map((x) => x.as_written || x.generic).join('، ') || (o.data.extracted.medicines_mentioned || []).join('، ')} · {dateL(o.t)} · {L('stopped after a reaction (your note)', 'أُوقف بعد تفاعل (ملاحظتكم)')}</div>)}
      </section>

      {/* 6 · how is he today */}
      <section className="ph-card">
        <div className="ph-row"><h2>{L(`How is ${name} today?`, `كيف حال ${name} اليوم؟`)}</h2><span className="ph-mute">{L('1 tap', 'لمسة واحدة')}</span></div>
        <div className="ph-checks">
          {CHECKS.map((c) => (
            <button key={c.k} className={pick === c.k ? 'on' : ''} style={{ background: c.bg }} onClick={() => setPick(pick === c.k ? null : c.k)} disabled={busy} aria-expanded={pick === c.k}>
              <span aria-hidden="true">{c.e}</span>{L(c.en, c.ar)}
            </button>
          ))}
        </div>
        {pick && (() => { const c = CHECKS.find((x) => x.k === pick); return (
          <div className="ph-opts">
            <span className="ph-mute">{L(`${c.en} today: tap one`, `${c.ar} اليوم: اختر واحداً`)}</span>
            <div>{c.opts.map(([v, em, en, ar]) => (
              <button key={v} disabled={busy} onClick={() => { setPick(null); onSendInput({ text: `${c.en}: ${en}`, checkin: { kind: c.k, value: v, label_ar: ar } }); }}><span aria-hidden="true">{em}</span>{L(en, ar)}</button>
            ))}</div>
          </div>
        ); })()}
        <div className="ph-compose">
          <input aria-label={L(`Write a note about ${name}`, `اكتب ملاحظة عن ${name}`)} placeholder={L('Or write what you noticed…', 'أو اكتب ما لاحظته…')} value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send(); }} disabled={busy} dir="auto" />
          <button className="ph-round send" aria-label={L('Send the note', 'أرسل الملاحظة')} onClick={send} disabled={busy || !note.trim()}>➤</button>
        </div>
        <span className="ph-mute">{L('You can record any change you notice. HealthBridge organises these notes and makes them available to his doctor in his health file for review.', 'يمكنك تسجيل أي تغير تلاحظه على طفلك، وسيتم تنظيم هذه الملاحظات وإتاحتها للطبيب ضمن ملفه الصحي لمراجعتها.')}</span>
      </section>

      {/* 7 · questions for the next visit */}
      <section className="ph-card">
        <h2>🩺 {L('Questions for the next visit', 'أسئلة للزيارة القادمة')}</h2>
        {questions.length ? <ul className="ph-qs">{questions.map((q, i) => <li key={i}>{q}</li>)}</ul> : <span className="ph-mute">{L('No open points right now.', 'لا توجد نقاط مفتوحة الآن.')}</span>}
        <span className="ph-mute">{L('Points to discuss, not a diagnosis.', 'نقاط للنقاش، وليست تشخيصاً.')}</span>
        <div className="ph-two">
          <button className="ph-btn primary" onClick={onDoctor}>📝 {L('Note for his doctor', 'ملاحظة لطبيبه')}</button>
          <button className="ph-btn line" onClick={onEmergency}>🪪 {L('Emergency card', 'بطاقة الطوارئ')}</button>
        </div>
      </section>

      <p className="ph-care">{L('And you? Take care of yourself too 💚', 'وأنت؟ اعتنِ بنفسك أيضاً 💚')}</p>
      <p className="ph-fine">{L('Demo: Youssef is a made-up child. We pre-loaded part of his past file so the focus stays on how the agent works, how it thinks and what it gives you. The doctor decides; his record stays in this browser.', 'نسخة تجريبية: يوسف طفل افتراضي. أضفنا مسبقاً جزءاً من ملفه السابق حتى يكون التركيز على آلية عمل الوكيل وطريقة تفكيره وماذا يقدّم بالضبط. القرار للطبيب، وسجلّه يبقى في هذا المتصفح.')}</p>
    </div>
  );
}
