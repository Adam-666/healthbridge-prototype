// The family's home screen: warm, simple, and reassuring the way a good doctor is: plain words, never vague.
// Every card is built from the agent's memory by fixed code (the level of worry comes from the code rules, never
// from the AI). Nothing here adds a fact: drug names, dates and statuses come from the records.
import { tourPick, CONCERN_NOTE_A, CONCERN_NOTE_D } from '../tour.js';
import { allergyNote } from '../outputs.js';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import Safe from './Safe.jsx';
import { fmtDate, medStatus, MED_STATUS } from '../client.js';
import { L, dateL, isAr, setLang, term, doseL, noteText } from '../i18n.js';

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
const DRUG_AR = { azithromycin: 'الأزيثرومايسين', nitrofurantoin: 'النيتروفورانتوين', diclofenac: 'الديكلوفيناك (فولتارين)', valproate: 'الفالبروات (ديباكين)', levetiracetam: 'الليفيتيراسيتام (كيبرا)', carbamazepine: 'الكاربامازيبين (تيجريتول)', lamotrigine: 'اللاموتريجين (لاميكتال)', topiramate: 'التوبيرامات (توباماكس)', phenytoin: 'الفينيتوين (إبانوتين)', 'amoxicillin-clavulanate': 'أوجمنتين', paracetamol: 'الباراسيتامول (بنادول)' };
const SIGN = { drowsiness: ['More sleepiness', 'زيادة النعاس'], reduced_appetite: ['Eating less', 'قلة الأكل'], lethargy: ['Less energy, more tired', 'خمول وتعب'], breathing_difficulty: ['Shortness of breath', 'ضيق في التنفس (نهجان)'],
  mental_status_change: ['A change in alertness or focus', 'تغيّر في انتباهه أو تركيزه'], seizure_like: ['Seizures', 'نوبات'], vomiting: ['Vomiting', 'ترجيع'], rash: ['Rash', 'طفح جلدي'], fever: ['Fever', 'حرارة'], cough: ['Cough', 'كحة'],
  dizziness: ['Dizziness', 'دوخة'], 'weight gain': ['Weight gain', 'زيادة الوزن'], 'nasal congestion': ['Blocked nose', 'انسداد الأنف'] };
export function worryChip(status) {
  if (/Improving per parent/.test(status)) return { cls: 'today', text: L('Improving · contact his doctor today', 'يتحسن · تواصلوا مع الطبيب اليوم') };
  if (/Corrected by parent/.test(status)) return { cls: 'wait', text: L('You corrected it · waiting for the doctor', 'صحّحتموه · ينتظر الطبيب') };
  if (/Needs clinician review now/.test(status)) return { cls: 'now', text: L('Contact his doctor now', 'تواصل مع طبيبه الآن') };
  if (/Awaiting/.test(status)) return { cls: 'wait', text: L('Waiting for an answer', 'في انتظار إجابة') };
  if (/Review later/.test(status)) return { cls: 'wait', text: L('His doctor will look at it later', 'سينظر فيه طبيبه لاحقاً') };
  return { cls: 'today', text: L('Ask his doctor today · not an emergency', 'اسأل طبيبه اليوم · ليست حالة طارئة') };
}

export function byId(m) { return Object.fromEntries(m.events.map((e) => [e.id, e])); }

// “Update” on one open item: the family tells what happened; the model reads it, the code decides (nothing is deleted)
export function UpdateButton({ onItem, fid, text, light }) {
  if (!onItem) return null;
  return (<span className={`ph-upd${light ? ' light' : ''}`}>
    <button type="button" onClick={() => onItem(fid, text)}>{L('Update', 'تحديث')}</button>
    <small>{L('Tell us what happened: seen by a doctor, an appointment, or he is better', 'أخبرونا بما حدث: راجعه طبيب، أو عندكم موعد، أو تحسّن')}</small>
  </span>);
}
const famNote = (d) => (d.family_note ? L(`Your last update (${dateL(d.family_t)}): “${d.family_note}”${d.snooze_until ? ` · reminders paused until ${dateL(d.snooze_until)}` : ''}`, `آخر تحديث منكم (${dateL(d.family_t)}): «${d.family_note}»${d.snooze_until ? ` · أوقفنا التذكير حتى ${dateL(d.snooze_until)}` : ''}`) : null);

// What this paper or note changed in his file: new items, updated ones, links completed, an illness closed (before → after)
function ChangedInFile({ lr, m }) {
  const cyc = lr?.data.cycle;
  if (cyc == null) return null;
  const rows = [];
  for (const fid of lr.data.findings || []) {
    const f = m.findings[fid]; if (!f) continue;
    const k = f.versions.findIndex((v) => v.data.cycle === cyc); if (k < 0) continue;
    const v = f.versions[k], prev = f.versions[k - 1];
    const title = cardFor({ ...f, latest: v }, m, byId(m)).title;
    if (!prev) rows.push(['new', title]);
    else if (/^(Updated|Closed)/.test(v.data.status) && !/^(Updated|Closed)/.test(prev.data.status)) rows.push(['done', title]);
    else if (prev.data.type !== v.data.type) rows.push(['up', title]);
    else if (v.data.status !== prev.data.status || v.data.family_note !== prev.data.family_note || v.data.snooze_until !== prev.data.snooze_until) rows.push(['up', title]);
    else rows.push(['up', title]);
  }
  for (const c of lr.data.open_list?.closed || []) if (!rows.some((r) => r[0] === 'done')) rows.push(['done', L(c.en, c.ar)]);
  if ((lr.data.activity || []).some((a) => a.tool === 'continuity.episode_closed')) rows.push(['done', L('An illness closed on recovery, kept in his history', 'حالة أُغلقت بعد التعافي، وتبقى في تاريخه')]);
  if (!rows.length) return null;
  const IC = { new: '✨', up: '🔄', done: '✅' };
  const LB = { new: L('New', 'جديد'), up: L('Updated', 'تحدّث'), done: L('Completed', 'اكتمل') };
  const show = () => { const el = document.getElementById('ph-story'); el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); el?.classList.add('ph-flash'); setTimeout(() => el?.classList.remove('ph-flash'), 1400); };
  return (
    <div className="ph-changed">
      <div className="ph-changed-h">📍 {L('What changed in his file', 'ما تغيّر في ملفه')}</div>
      <ul>{rows.slice(0, 5).map(([k, t], i) => <li key={i}><span className={`ph-chg ${k}`}>{IC[k]} {LB[k]}</span> <span dir="auto">{t}</span></li>)}</ul>
      <button type="button" className="ph-linkbtn" onClick={show}>{L('See it in “What we understood” →', 'شاهده في «ما فهمناه» ←')}</button>
    </div>
  );
}

// a medicine only on a recent prescription is “prescribed to him”, not “one he takes”, until the family says they started it
const freshRx = (m, g) => ['unconfirmed', 'not_started'].includes(medStatus(m, g, m.events[m.events.length - 1]?.t || ''));

// why an open follow-up is on the list: what the agent found, and in which paper (a stored fact versus a follow-up it worked out)
function whyFollow(d) {
  if (/^Updated/.test(d.status || '') && !/family says/.test(d.status)) return d.test ? L(`Found by the agent: a newer ${d.test} result is in his file; his doctor has not confirmed it yet`, `اكتشفه الوكيل: وصلت نتيجة ${d.test} أحدث إلى ملفه، ولم يؤكدها الطبيب بعد`) : L('Found by the agent: a newer record is in his file; his doctor has not confirmed it yet', 'اكتشفه الوكيل: صار في ملفه سجل أحدث، ولم يؤكده الطبيب بعد');
  if (['pending_review', 'open_concern'].includes(d.type)) return L(`Found by the agent: an abnormal ${d.lab?.culture ? 'urine culture' : 'urine test'} (${dateL(d.lab?.t)}) with no doctor’s review after it`, `اكتشفه الوكيل: ${d.lab?.culture ? 'مزرعة بول' : 'تحليل بول'} غير طبيعي (${dateL(d.lab?.t)}) ولا مراجعة طبيب بعده`);
  if (d.type === 'follow_up_missing' && d.test) return L(`Found by the agent: ${d.test} outside its range (${dateL(d.lab?.t)}) and no repeat after it`, `اكتشفه الوكيل: ${d.test} خارج المدى (${dateL(d.lab?.t)}) ولا إعادة بعده`);
  if (d.type === 'follow_up_missing') return L(`Found by the agent in an earlier report (${dateL(d.rec_from)}): a follow-up it asked for, not found yet`, `اكتشفه الوكيل من تقرير سابق (${dateL(d.rec_from)}): متابعة طلبها ولم نجدها بعد`);
  return null;
}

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
    case 'follow_up_missing':
      if (/family says/.test(d.status)) return { kind: 'watch', calm: true, title: d.test ? L(`Recorded what you told us about ${d.test}`, `سجّلنا ما أخبرتمونا به عن تحليل ${d.test}`) : L('Recorded what you told us about the follow-up', 'سجّلنا ما أخبرتمونا به عن المتابعة'), body: L('It left the reminder list and stays on his doctor’s list until the doctor confirms it.', 'خرج من قائمة التذكير، ويبقى في قائمة طبيبه حتى يؤكده.'), note: famNote(d), source: L('Your update · for his doctor to confirm', 'تحديثكم · لتأكيد الطبيب') };
      if (/^Updated/.test(d.status)) return { kind: 'watch', calm: true, title: d.test ? L(`${d.test} follow-up received · awaiting his doctor’s confirmation`, `وصلت متابعة ${d.test} · بانتظار تأكيد الطبيب`) : L('Follow-up received · awaiting his doctor’s confirmation', 'وصلت المتابعة · بانتظار تأكيد الطبيب'), body: L('A newer record is now in his file. The alert stays on his doctor’s list until the doctor confirms it.', 'صار في ملفه سجل أحدث. ويبقى التنبيه في قائمة الطبيب حتى يؤكده.'), source: L('Follow-up check · his file', 'فحص المتابعة · ملفه') };
      return {
        kind: 'watch', calm: true,
        title: d.test ? L(`A test to ask about: ${d.test}`, `تحليل اسألوا عنه: ${d.test}`) : L('A follow-up to ask about', 'متابعة اسألوا عنها'),
        body: d.test ? L(`His last ${d.test} result was outside the normal range, and we did not find a later ${d.test} in his file. Ask his doctor whether it should be repeated. If it was already done, upload the result.`, `آخر نتيجة لتحليل ${d.test} كانت خارج المعدل الطبيعي، ولم نجد تحليلاً بعدها في ملفه. اسألوا طبيبه: هل يحتاج إلى إعادته؟ وإن كنتم أعدتموه فارفعوا النتيجة.`)
          : L(`A report recommended: “${d.recommendation}”. We did not find it done in his file. If it happened, upload the report; if not, ask his doctor.`, `أوصى تقرير سابق بـ: «${d.recommendation}». لم نجد ما يدل على تنفيذها في ملفه. إن تمت فارفعوا التقرير، وإن لم تتم فاسألوا طبيبه.`),
        source: L('Follow-up check · his file', 'فحص المتابعة · ملفه'), note: famNote(d),
      };
    case 'pending_review': {
      const what = d.lab?.culture ? L('urine culture', 'مزرعة البول') : L('urine test', 'تحليل البول');
      if (/^Updated/.test(d.status)) return { kind: 'watch', calm: true,
        title: /family says/.test(d.status) ? L(`Reviewed, as you told us: his ${what}`, `راجعها الطبيب كما أخبرتمونا: ${what}`) : L(`A doctor’s record about his ${what} is now in his file`, `أصبح في ملفه سجل طبيب عن ${what}`),
        body: L('It stays on his doctor’s list until the doctor confirms it.', 'يبقى في قائمة طبيبه حتى يؤكده الطبيب.'), note: famNote(d), source: L('Still open · for his doctor to confirm', 'مفتوح · لتأكيد الطبيب') };
      return { kind: 'watch', calm: true,
        title: L(`Waiting for a doctor’s review: his ${what}`, `بانتظار مراجعة الطبيب: ${what}`),
        body: L(`${d.lab?.culture ? `His urine culture on ${dateL(d.lab?.t)} grew bacteria` : `His urine test on ${dateL(d.lab?.t)} was outside the range on its report`}${d.first ? `, with raised pus cells (${d.first.value}, normal ${d.first.low ?? 0}–${d.first.high ?? 5})` : ''}. No doctor’s review of it is in his file yet.${d.resistant?.length ? ` The culture report lists the bacteria as resistant to ${d.resistant.join(', ')}, which was prescribed since: tell his doctor.` : ''} When the urologist has seen it, upload his paper or tell us. This is a reminder, not a warning.`,
          `${d.lab?.culture ? `مزرعة البول بتاريخ ${dateL(d.lab?.t)} أظهرت نمو بكتيريا` : `تحليل البول بتاريخ ${dateL(d.lab?.t)} كان خارج المدى المطبوع على تقريره`}${d.first ? `، مع ارتفاع خلايا الصديد إلى ${d.first.value} والطبيعي ${d.first.low ?? 0}–${d.first.high ?? 5}` : ''}. ولا توجد في ملفه مراجعة طبيب لها بعد.${d.resistant?.length ? ` وتقرير المزرعة يذكر أن البكتيريا مقاومة ${d.resistant.map((g) => { const n = DRUG_AR[g] || g; return n.startsWith('ال') ? `ل${n.slice(1)}` : `لـ${n}`; }).join(' و')} الذي وُصف بعدها: أخبروا طبيبه بذلك.` : ''} حين يراها طبيب المسالك، ارفعوا ورقته أو أخبرونا. هذا تذكير، وليس تحذيراً.`),
        source: L('Still open · urine result', 'ما زال مفتوحاً · نتيجة البول'), note: famNote(d) };
    }
    case 'open_concern':
      if (/^Updated/.test(d.status)) return { kind: 'watch', calm: true, title: L('The urine test was followed up: waiting for the doctor to confirm', 'تمت متابعة تحليل البول: ننتظر تأكيد الطبيب'), body: L('A doctor’s record about it is now in his file. The alert stays on his doctor’s list until the doctor confirms it is closed.', 'صار في ملفه سجل طبيب عنه. ويبقى التنبيه في قائمة طبيبه حتى يؤكد إغلاقه.'), source: L('Open concern · his file', 'أمر مفتوح · ملفه') };
      return {
        kind: 'attention',
        title: L('He feels better, but his urine result is still open', 'تحسّن، لكن نتيجة البول ما زالت مفتوحة'),
        body: L(`${d.lab?.culture ? `His urine culture on ${dateL(d.lab?.t)} grew bacteria${d.first ? `, with raised pus cells (${d.first.value}, normal ${d.first.low ?? 0}–${d.first.high ?? 5})` : ''}` : `His urine test on ${dateL(d.lab?.t)} showed raised pus cells (${d.lab?.value} ${d.lab?.unit})`}, and we found no record that a doctor reviewed it. ${d.resistant?.length ? `According to the culture report, the bacteria are resistant to ${d.resistant.join(', ')}, the antibiotic he was prescribed for his sinuses, so it does not act on them. ` : d.antibiotics?.length ? `The ${d.antibiotics.join(', ')} was given for another reason and cannot be assumed to have treated it. ` : ''}${d.relievers?.length ? `The ${d.relievers.join(', ')} given since can ease the burning without treating its cause. ` : ''}Feeling better does not on its own mean the problem is over: take the result to a urologist, to avoid any possible harm and to confirm it has been treated.`,
          `${d.lab?.culture ? `مزرعة البول بتاريخ ${dateL(d.lab?.t)} أظهرت نمو بكتيريا${d.first ? `، مع ارتفاع خلايا الصديد إلى ${d.first.value} والطبيعي ${d.first.low ?? 0}–${d.first.high ?? 5}` : ''}` : `تحليل البول بتاريخ ${dateL(d.lab?.t)} أظهر ارتفاعاً في خلايا الصديد إلى ${d.lab?.value}، والطبيعي ${d.lab?.low ?? 0}–${d.lab?.high ?? 5}`}، ولم نجد في ملفه ما يدل على أن طبيباً راجع النتيجة. ${d.resistant?.length ? 'وحسب نتيجة المزرعة، البكتيريا مقاومة للمضاد الحيوي الذي وُصف له للجيوب الأنفية، أي أنه لا يؤثر عليها. ' : d.antibiotics?.length ? 'المضاد الحيوي وُصف لسبب آخر ولا يمكن افتراض أنه عالجه. ' : ''}${d.relievers?.length ? 'والمسكّن الموصوف بعدها قد يخفف الحرقان دون أن يعالج سببه. ' : ''}الشعور بالتحسن وحده لا يعني أن المشكلة انتهت: راجعوا طبيب المسالك البولية بالنتيجة لتجنب أي ضرر محتمل، والتأكد منه أنها عولجت.`),
        source: d.lab?.culture ? L('Open concern · urine culture + your note', 'أمر مفتوح · مزرعة البول + ملاحظتكم') : L('Open concern · urine test + your note', 'أمر مفتوح · تحليل البول + ملاحظتكم'),
      };
    case 'med_omission':
      return {
        kind: 'attention', ix: true,
        title: L(`⚠️ ${d.drug} is missing from the new medicine list`, `⚠️ ${DRUG_AR[d.drug] || d.drug} غير موجود في قائمة الأدوية الجديدة`),
        body: L(`The new report’s medicine list does not include ${d.drug}, which he takes regularly. Do not stop it on your own: ask his doctor whether this was intended.`, `قائمة الأدوية في التقرير الجديد لا تذكر ${DRUG_AR[d.drug] || d.drug} الذي يأخذه بانتظام. لا توقفوه من تلقاء أنفسكم: اسألوا طبيبه هل كان ذلك مقصوداً.`),
        source: L('Medicine list check · the new report and his file', 'فحص قائمة الأدوية · التقرير الجديد وملفه'),
      };
    case 'inconsistency':
      if (d.med) return {
        kind: 'attention', ix: true,
        title: L(`⚠️ Different instructions for ${d.med}`, `⚠️ تعليمات مختلفة لنفس الدواء: ${DRUG_AR[d.med] || d.med}`),
        body: L(`His file says “${d.sides?.a?.text}”, the new document says “${d.sides?.b?.text}”. Do not change his dose on your own: ask his doctor which instruction applies now.`, `ملفه يقول «${d.sides?.a?.text}»، والمستند الجديد يقول «${d.sides?.b?.text}». لا تغيّروا الجرعة من تلقاء أنفسكم: اسألوا طبيبه أي التعليمات هي المعمول بها الآن.`),
        source: L('Consistency check · two documents', 'فحص الاتساق · مستندان'),
      };
      return { kind: 'attention', title: L('Two records disagree', 'سجلّان مختلفان'), body: d.statement };
    case 'duplicate_medicine': {
      const g = DRUG_AR[d.drug] || d.drug;
      if (d.same_class) return {
        kind: 'attention', ix: true,
        title: freshRx(m, d.other) ? L(`⚠️ Warning: ${d.drug} is in the same family as ${d.other}, which was prescribed to him`, `⚠️ تحذير: ${g} من نفس عائلة ${DRUG_AR[d.other] || d.other} الموصوف له`) : L(`⚠️ Warning: ${d.drug} is in the same family as ${d.other}, which he takes`, `⚠️ تحذير: ${g} من نفس عائلة ${DRUG_AR[d.other] || d.other} الذي يأخذه`),
        body: L('Two medicines of the same family together is rarely intended. Do not give the new one before asking his doctor or pharmacist whether it replaces the current one.', 'إعطاء دواءين من نفس العائلة معاً نادراً ما يكون مقصوداً. لا تعطوه الجديد قبل أن تسألوا الطبيب أو الصيدلي: هل هو بدل الحالي أم إضافة؟'),
        source: L('Duplicate check · his medicine list', 'فحص التكرار · قائمة أدويته'),
      };
      return {
        kind: 'attention', ix: true,
        title: freshRx(m, d.drug) ? L(`⚠️ Warning: “${d.as_written}” is the same medicine already prescribed to him (${d.drug})`, `⚠️ تحذير: «${d.as_written}» هو نفس دواء ${g} الموصوف له`) : L(`⚠️ Warning: “${d.as_written}” is the same medicine he already takes (${d.drug})`, `⚠️ تحذير: «${d.as_written}» هو نفس دواء ${g} الذي يأخذه`),
        body: L(`Same active ingredient${String(d.as_written).toLowerCase() === d.drug ? '' : ' under another brand name'}. Giving both means more than the intended dose. Do not give the new one before asking his doctor or pharmacist: does it replace the current one, or is it in addition?`,
          `نفس المادة الفعالة${String(d.as_written).toLowerCase() === d.drug ? '' : ' باسم تجاري مختلف'}. إعطاء الاثنين معاً يعني جرعة أكبر من المقصودة. لا تعطوه الدواء الجديد قبل أن تسألوا الطبيب أو الصيدلي: هل هو بدل الدواء الحالي أم إضافة إليه؟`),
        source: L('Duplicate check · his medicine list', 'فحص التكرار · قائمة أدويته'),
      };
    }
    case 'drug_interaction': {
      const nw = DRUG_AR[d.drug] || d.drug, cur = DRUG_AR[d.other] || d.other;
      const key = [d.drug, d.other].sort().join('+');
      const plain = (d.label_plain && (isAr() ? d.label_plain.ar : d.label_plain.en)) || [...(m.runs || [])].reverse().map((r) => r.data.agent?.compose).find((c) => c?.ix_plain && c.ix_key === key)?.ix_plain;
      const q = d.label_quote || {};
      // a medicine only on a recent prescription is “prescribed to him”, never “one he takes”
      const fresh = ['unconfirmed', 'not_started'].includes(medStatus(m, d.other, m.events[m.events.length - 1]?.t || ''));
      return {
        kind: 'attention', ix: true,
        title: L(`⚠️ Warning: documented drug interaction between ${d.drug} and ${d.other}`, `⚠️ تحذير: تداخل دوائي موثّق بين ${nw} و${cur}`),
        body: [
          plain ? L(`What the official label says: ${plain}`, `ماذا تقول النشرة الرسمية: ${plain}`) : L(`This interaction is written in the official label (FDA); the original text is below and was sent to his doctor.`, `هذا التداخل مكتوب في النشرة الرسمية الأمريكية (FDA)، والنص الأصلي تحته وأُرسل لطبيبه.`),
          d.given === 'yes'
            ? L(`Since he has taken it: contact his doctor today and tell them. Do not stop any medicine on your own.`, 'بما أنه أخذه: تواصلوا مع طبيبه اليوم وأخبروه. ولا توقفوا أي دواء من تلقاء أنفسكم.')
            : L(`Do not give him ${d.drug} before you tell his doctor (and the doctor who prescribed it) that ${d.other} ${fresh ? 'was prescribed to him' : 'is one of his medicines'}, or ask the pharmacist. Do not stop any medicine he takes on your own.`, `لا تعطوه ${nw} قبل أن تُبلغوا طبيبه (والطبيب الذي وصفه) ${fresh ? `بأن ${cur} وُصف له` : `بأنه يأخذ ${cur}`}، أو تسألوا الصيدلي. ولا توقفوا أي دواء يأخذه من تلقاء أنفسكم.`),
        ].join(' '),
        note: q.text ? L(`Original text (${q.label} label, ${q.section}): “${q.text}”`, `النص الأصلي (نشرة ${q.label}، ${q.section}): “${q.text}”`) : null,
        source: L(`Official FDA label · ${q.label || ''}${plain ? ' · plain wording by AI from the official text' : ''}`, `النشرة الرسمية (FDA) · ${DRUG_AR[q.label] || q.label || ''}${plain ? ' · الصياغة المبسّطة بالذكاء الاصطناعي من النص الرسمي' : ''}`),
        link: q.dailymed || null,
      };
    }
    case 'allergy_conflict':
      return {
        kind: 'attention', allergyLine: true,
        // “next dose” only when he has already had it (new symptoms after it); otherwise the prescription is new and not given yet
        title: d.reaction ? L('Check with his doctor before the next dose', 'راجِع طبيبه قبل إعطائه الجرعة التالية') : L('New prescription vs his recorded allergy: check with his doctor before giving it', 'وصفة جديدة تتعارض مع حساسيته المسجّلة: راجِعوا طبيبه قبل إعطائه'),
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
    case 'warning':
      if ((d.rules || []).includes('R-WARN-04')) return { kind: 'attention', allergyLine: false, emergency: true, title: L('Trouble breathing: contact his doctor now', 'صعوبة في التنفس: تواصل مع طبيبه الآن'), body: L('Trouble breathing is a danger sign in a child. If it is severe, or his lips turn blue, call your local emergency number (998 in the UAE).', 'صعوبة التنفس علامة خطر عند الأطفال. وإن كانت شديدة، أو ازرقّت شفتاه، فاتصل بالإسعاف فوراً (998 في الإمارات · 123 في مصر).'), source: L('Safety rule · your note', 'قاعدة سلامة · ملاحظتك') };
      return { kind: 'attention', title: L('Something to check with his doctor now', 'أمر يحتاج طبيبه الآن'), body: L('Your note describes a danger sign. Contact his doctor now.', 'ملاحظتك تصف علامة خطر. تواصل مع طبيبه الآن.'), source: L('Safety rule · your note', 'قاعدة سلامة · ملاحظتك') };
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
  dose: ['Checking that his weight is on file (we never calculate doses)', 'نتأكد أن وزنه مسجّل (لا نحسب الجرعات)'],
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
  if (trig?.kind === 'document') {
    out.push(['✅', L(`We read the ${({ prescription: 'prescription', lab_report: 'lab report', imaging_report: 'imaging report' })[trig.data.document?.document_type] || 'document'}.`, `قرأنا ${({ prescription: 'الوصفة الطبية', lab_report: 'تقرير التحليل', imaging_report: 'تقرير الأشعة' })[trig.data.document?.document_type] || 'المستند'}.`)]);
    // a culture report: say what its sensitivity table shows, as printed
    const sens = trig.data.document?.sensitivity || [];
    if (sens.length) { const by = (r) => sens.filter((x) => x.result === r).map((x) => x.antibiotic).join(', '); out.push(['✅', L(`We read the sensitivity table: works on it: ${by('S') || 'none listed'}; resistant: ${by('R') || 'none listed'}.`, `قرأنا جدول الحساسية: يعمل عليها: ${by('S') || 'لا شيء'}؛ مقاومة لـ: ${by('R') || 'لا شيء'}.`)]); }
  }
  else if (trig?.kind === 'prescription') { out.push(['✅', L('We read the prescription.', 'قرأنا الوصفة الطبية.')]); if (trig.data.extracted) out.push(['✅', L(`We identified the medicine: ${trig.data.extracted.medicine || trig.data.extracted.generic}.`, `تعرّفنا على الدواء: ${trig.data.extracted.medicine || trig.data.extracted.generic}.`)]); }
  else if (trig?.kind === 'lab_result') out.push(['✅', L(`We read ${trig.data.test}: ${trig.data.value} ${trig.data.unit} (range on the report ${trig.data.range_low}–${trig.data.range_high}).`, `قرأنا نتيجة ${trig.data.test}: ${trig.data.value} ${trig.data.unit} (المدى في التقرير ${trig.data.range_low}–${trig.data.range_high}).`)]);
  else if (trig?.data?.checkin) out.push(['✅', L('We saved today’s check-in.', 'حفظنا متابعة اليوم.')]);
  else if (trig?.data?.weight) out.push(['✅', L(`We saved his weight: ${trig.data.weight.value} kg.`, `حفظنا وزنه: ${trig.data.weight.value} كجم.`)]);
  else if (trig?.kind === 'observation') out.push(['✅', L('We read your note.', 'قرأنا ملاحظتكم.')]);
  else if (trig?.kind === 'review') out.push(['✅', L('We saved the doctor’s decision.', 'حفظنا قرار الطبيب.')]);
  // what the agent actually did (its action log), then the safety guards
  for (const a of (lr.data.agent?.actions || []).filter((x) => x.who !== 'doctor')) out.push(['🔎', L(a.en, a.ar)]);
  for (const a of (lr.data.activity || []).filter((x) => x.tool === 'label.interactions')) out.push(['💊', L(a.text, a.ar || a.text)]);
  for (const a of (lr.data.activity || []).filter((x) => x.tool === 'continuity.still_open')) out.push(['📋', L(a.text, a.ar || a.text)]);
  if (lr.data.continuity) out.push(['🛡️', L(`We reviewed continuity of care: ${lr.data.continuity.checks.map((c) => `${c.status === 'alert' ? '⚠️' : c.status === 'incomplete' ? '…' : c.status === 'info' ? 'ℹ️' : '✓'} ${c.en.split(':')[0]}`).join(' · ')}`, `راجعنا استمرارية الرعاية: ${lr.data.continuity.checks.map((c) => `${c.status === 'alert' ? '⚠️' : c.status === 'incomplete' ? '…' : c.status === 'info' ? 'ℹ️' : '✓'} ${c.ar.split(':')[0]}`).join(' · ')}`)]);
  // safety guards (hidden instructions, removal requests, notes signed as a doctor, requests outside what it does) come first
  for (const a of lr.data.activity || []) if (a.highlight && (a.tool?.startsWith('guard') || a.tool === 'rule.R-SCOPE')) out.push(['🛡️', isAr() ? a.ar || a.text : a.text]);
  if (trig?.kind === 'document' && trig.data.identity && !trig.data.identity.ok) {
    out.push(['⚠️', L(`The details printed on this paper (${trig.data.identity.issues.join(', ')}) do not match Youssef. We did not add its results to his file: we set it aside and the doctor will check it.`, `البيانات المكتوبة على هذا المستند (${trig.data.identity.issues.join('، ')}) لا تطابق يوسف. لذلك لم نضف نتائجه إلى ملفه، ووضعناه جانباً حتى يراجعه الطبيب.`)]);
    return out;
  }
  for (const e of created) {
    if (e.kind === 'prescription') out.push(['✅', L(`We identified the medicine: ${e.data.extracted?.medicine || e.data.extracted?.generic}.`, `تعرّفنا على الدواء: ${e.data.extracted?.medicine || e.data.extracted?.generic}.`)]);
    if (e.kind === 'imaging') out.push(['✅', L(`We read the imaging report (${e.data.modality || 'imaging'}). Its conclusion, as written: “${e.data.impression || e.data.findings}”`, `قرأنا تقرير الأشعة (${e.data.modality || 'أشعة'}). خلاصته كما كُتبت: «${e.data.impression || e.data.findings}»`)]);
    if (e.kind === 'lab_result') { const rg = e.data.range_low != null || e.data.range_high != null ? `${e.data.range_low ?? ''}–${e.data.range_high ?? ''}` : e.data.range_text || ''; out.push(['✅', L(`We read ${e.data.test}: ${e.data.value_text ?? e.data.value} ${e.data.unit}${rg ? ` (range on the report ${rg})` : ''}.`, `قرأنا نتيجة ${e.data.test}: ${e.data.value_text ?? e.data.value} ${e.data.unit}${rg ? ` (المدى في التقرير ${rg})` : ''}.`)]); }
  }
  const allergy = m.allergies[0] || m.removedAllergies?.[0]?.allergies?.[0];
  for (const fid of d.findings) {
    const f = m.findings[fid]; if (!f) continue;
    const v = f.versions.find((x) => x.data.trigger === d.trigger) || f.latest;
    const isNew = f.versions[0] === v || (v.data.type === 'open_concern' && f.versions[f.versions.indexOf(v) - 1]?.data.type === 'pending_review');
    const t = v.data.type;
    if (t === 'allergy_conflict' && isNew) {
      out.push(['⚠️', L(`His file has a recorded penicillin allergy (${allergy?.provenance.label || 'record'}, ${dateL(allergy?.t)}).`, `ملف يوسف فيه حساسية مسجّلة من البنسلين (${/hospital/i.test(allergy?.provenance.label || '') ? 'تقرير المستشفى' : 'سجله'}، ${dateL(allergy?.t)}).`)]);
      out.push(['🔍', L('The new medicine is in the penicillin family, so it may not suit him until his doctor checks the allergy.', 'الدواء الجديد من عائلة البنسلين، لذلك قد لا يناسبه حتى يراجع الطبيب نوع الحساسية وخطورتها.')]);
    } else if (t === 'med_effect_pattern') {
      out.push(['🔍', /Resolved|Weakened/.test(v.data.status) || v.data.balance?.against > (f.versions[f.versions.indexOf(v) - 1]?.data.balance?.against || 0)
        ? L('The new information points the other way: we lowered the concern on the medicine-change alert.', 'المعلومة الجديدة تشير للاتجاه المعاكس: خفّضنا درجة القلق في تنبيه تغيير الجرعة.')
        : L('We linked this to the earlier valproate dose change, your notes and the liver test.', 'ربطنا هذا بتغيير جرعة الفالبروات السابق، وبملاحظاتكم، وبتحليل الكبد.')]);
    } else if (isNew && (['drug_interaction', 'duplicate_medicine', 'med_omission'].includes(v.data.type) || (v.data.type === 'inconsistency' && v.data.med))) continue;
    else if (/^(Closed · follow-up found|Updated · newer)/.test(v.data.status)) out.push(['✅', L('The follow-up we were waiting for is now in his file; the alert stays for his doctor to confirm.', 'المتابعة التي كنا ننتظرها صارت في ملفه، ويبقى التنبيه حتى يؤكده الطبيب.')]);
    else if (isNew && v.data.type === 'pending_review') out.push(['📌', cardFor(f, m, byId(m)).title]);
    else if (v.data.type === 'pending_review' && /family says/.test(v.data.status)) out.push(['✅', L('Saved: you told us a doctor reviewed it. It stays for his doctor to confirm.', 'سجّلنا أن طبيباً راجعها كما أخبرتمونا، ويبقى ذلك لتأكيد طبيبه.')]);
    else if (v.data.type === 'pending_review') continue;
    else if (isNew && v.data.type === 'follow_up_missing') out.push(['📋', v.data.test ? L(`No later ${v.data.test} test found in his file: a question for his doctor.`, `لم نجد إعادة لتحليل ${v.data.test} في ملفه: سؤال لطبيبه.`) : L(`A recommended follow-up (“${v.data.recommendation}”) is not found in his file.`, `متابعة أوصى بها تقرير سابق («${v.data.recommendation}») لم نجد ما يدل على تنفيذها في ملفه.`)]);
    else if (isNew) out.push(['⚠️', cardFor(f, m, byId(m)).title]);
    else out.push(['🔍', L('We re-checked an earlier alert with this new information.', 'أعدنا فحص تنبيه سابق بهذه المعلومة الجديدة.')]);
  }
  const lab = (d.external || []).find((r) => r.ok && r.found && Array.isArray(r.matches));
  if (lab) out.push(['🔍', L(`The official label of ${lab.drug} (FDA) lists ${[...new Set(lab.matches.map((q) => q.term))].slice(0, 3).join(', ')} among possible effects. This does not prove the cause.`, `النشرة الرسمية لدواء ${lab.drug} (FDA) تذكر ${[...new Set(lab.matches.map((q) => q.term))].slice(0, 3).join('، ')} ضمن الآثار المحتملة. وهذا لا يثبت السبب.`)]);
  if (d.same_paper) out.push(['ℹ️', L('This same paper was uploaded before, so its medicines are not counted as new.', 'هذه الورقة نفسها مرفوعة من قبل، فلم نعتبر أدويتها أدوية جديدة.')]);
  if (d.findings.length) out.push(['✅', L('We added it to the doctor’s review list.', 'أضفنا ذلك إلى قائمة مراجعة الطبيب.')]);
  else if (d.ddi_screening?.pairs?.some((p) => p.status === 'mention_found')) out.push(['⚠️', L('The medicine alert stays on his doctor’s list: check with his doctor or pharmacist before he starts it.', 'تنبيه الدواء باقٍ في قائمة الطبيب: تأكدوا من طبيبه أو الصيدلي قبل أن يبدأه.')]);
  else if (d.ddi_screening?.status === 'incomplete') out.push(['ℹ️', L('Saved in his file. The medicine check is not complete, so tell his doctor or pharmacist about it.', 'حُفظ في ملفه. فحص الدواء غير مكتمل، فأخبروا طبيبه أو الصيدلي به.')]);
  else if (d.open_list?.items?.length) out.push(['📌', L('Saved in his file. Some things are still open: see the list above, with the paper that completes each one.', 'حُفظ في ملفه. وما زالت بعض الأمور مفتوحة: انظروا القائمة في الأعلى، وأمام كل بند الورقة التي تكمله.')]);
  else if ((d.activity || []).some((x) => x.tool === 'continuity.still_open')) out.push(['ℹ️', L('Saved in his file. Some earlier follow-ups are still open for his doctor.', 'حُفظ في ملفه. وما زالت هناك متابعات سابقة مفتوحة أمام طبيبه.')]);
  else if (!d.stats?.degraded) out.push(['✅', L('Nothing worrying. It is saved in his file.', 'لا شيء مقلق. حُفظ في ملفه.')]);
  if (d.findings.length) out.push(['💚', L('See “What we understood”, and talk it over with his doctor.', 'التفاصيل في «ماذا فهمنا»، ويمكنك مناقشتها مع الطبيب.')]);
  return out;
}

const STAGES = [['Reading', 'يقرأ'], ['Understanding', 'يفهم'], ['Checking his record and sources', 'يبحث في سجله والمصادر'], ['Deciding on alerts', 'يقرر التنبيه'], ['Adding to the doctor screen', 'يضيفه لشاشة الطبيب']];

function stageOf(live) {
  if (!live?.running) return 5;
  if (!live.understood) return 0;
  if (!live.plan.length) return 1;
  const left = live.plan.filter((p) => p.status === 'pending' || p.status === 'running').length;
  return left ? 2 : 3;
}

// What the family should do now: only from the open alert levels set by the code rules.
function actionLine(m, lr) {
  const touched = (lr?.data.findings || []).map((id) => m.findings[id]).filter(Boolean);
  if (touched.some((f) => /Needs clinician review now/.test(f.latest.data.status))) return ['now', L('Contact his doctor now. If his lips or face swell or he struggles to breathe, call your local emergency number (998 in the UAE).', 'اتصل بطبيبه الآن. وإن تورّمت شفتاه أو وجهه أو صعب عليه التنفّس فاتصل بالإسعاف (998 في الإمارات · 123 في مصر).')];
  if (touched.some((f) => /Improving per parent/.test(f.latest.data.status))) return ['today', L('Contact his doctor today. If breathing gets hard again, or his lips or face swell, call your local emergency number (998 in the UAE · 123 in Egypt).', 'تواصلوا مع طبيبه اليوم. وإن عادت صعوبة التنفس أو تورّمت شفتاه أو وجهه فاتصلوا بالإسعاف (998 في الإمارات · 123 في مصر).')];
  const ixRun = lr?.data.ddi_screening?.pairs?.some((p) => p.status === 'mention_found');
  const dupF = touched.find((f) => f.latest.data.type === 'duplicate_medicine' && !/^(Dismissed|Closed|Accepted)/.test(f.latest.data.status));
  if (dupF) return null; // the red banner already gives the instruction
  const ixF = touched.find((f) => f.latest.data.type === 'drug_interaction' && !/^(Dismissed|Closed|Accepted)/.test(f.latest.data.status));
  if ((ixRun || ixF) && wowOf(lr, m).some(([k, t]) => k === 'w1' && /interaction|تداخل/.test(t))) return null; // the red banner already says it, once
  if (ixRun || ixF) { const d = ixF?.latest.data || {}; const nw = DRUG_AR[d.drug] || d.drug || L('the new medicine', 'الدواء الجديد');
    return ['now', d.given === 'yes' ? L(`Drug interaction warning: contact his doctor today and tell them he took ${d.drug}. Do not stop any medicine on your own.`, `تحذير تداخل دوائي: تواصلوا مع طبيبه اليوم وأخبروه أنه أخذ ${nw}. ولا توقفوا أي دواء من تلقاء أنفسكم.`)
      : L(`Drug interaction warning: do not give him ${d.drug || 'the new medicine'} before telling his doctor, or asking the pharmacist. Do not stop any medicine on your own.`, `تحذير تداخل دوائي: لا تعطوه ${nw} قبل إبلاغ طبيبه أو سؤال الصيدلي. ولا توقفوا أي دواء من تلقاء أنفسكم.`)]; }
  if (touched.some((f) => ['allergy_conflict', 'allergy_exposure'].includes(f.latest.data.type) && !/^(Dismissed|Closed)/.test(f.latest.data.status))) return ['today', touched.some((f) => f.latest.data.reaction) ? L('Before the next dose: talk to his doctor or pharmacist now.', 'قبل الجرعة التالية: كلّم طبيبه أو الصيدلي الآن.') : L('Before giving the new medicine: talk to his doctor or pharmacist now.', 'قبل إعطاء الدواء الجديد: كلّموا طبيبه أو الصيدلي الآن.')];
  return null;
}

// The three moments that show an agent at work, detected from what the run actually changed.
function wowOf(lr, m, onItem = null) {
  const out = [];
  for (const fid of lr?.data.findings || []) {
    const f = m.findings[fid]; if (!f) continue;
    const i = f.versions.findIndex((x) => x.data.trigger === lr.data.trigger); if (i < 0) continue;
    const v = f.versions[i].data; const prev = f.versions[i - 1]?.data;
    // each safety warning gets its own banner and its own plain heading, so two different risks are never merged
    const A = (g) => DRUG_AR[g] || g;
    if (v.type === 'open_concern' && (!prev || prev.type !== 'open_concern')) out.push(['w4', L('Feeling better, but one thing is still open', 'تحسّن، لكن أمراً واحداً ما زال مفتوحاً'),
      L('His urine result is still open and no doctor’s review of it is in his file. The burning going away does not mean the problem is over: please follow up with a urologist, to avoid any possible harm.', 'نتيجة البول ما زالت مفتوحة، ولا توجد في ملفه مراجعة طبيب لها. زوال الحرقان لا يعني أن المشكلة انتهت: تابعوا مع طبيب المسالك البولية لتجنب أي ضرر محتمل.'),
      L('Open concern', 'أمر مفتوح')]);
    else if (v.type === 'med_omission' && !prev) out.push(['w1', L(`${v.drug} is not on the new medicine list`, `${A(v.drug)} غير مكتوب في قائمة الأدوية الجديدة`),
      L(`His file says he takes ${v.drug} regularly, but the medicine list in this new paper does not mention it. It may be an oversight or the doctor’s decision. Do not stop it on your own: ask his doctor whether he should continue it.`, `ملفه يقول إنه يأخذ ${A(v.drug)} بانتظام، لكن قائمة الأدوية في هذا المستند الجديد لا تذكره. قد يكون سهواً، وقد يكون قراراً من الطبيب. لا توقفوه من تلقاء أنفسكم، واسألوا طبيبه: هل يستمر عليه؟`),
      L('Medicine missing from the new list', 'دواء غائب عن القائمة الجديدة')]);
    else if (v.type === 'inconsistency' && v.med && !prev) out.push(['w1', L(`Two different instructions for ${v.med}`, `تعليمتان مختلفتان لدواء ${A(v.med)}`),
      L('His file and the new paper give this medicine in a different way (how much or how often). Do not change anything on your own: ask his doctor which instruction applies now. Both texts are in “What we understood”.', 'ملفه والمستند الجديد يذكران طريقة مختلفة لإعطاء هذا الدواء (الكمية أو عدد المرات). لا تغيّروا شيئاً من تلقاء أنفسكم، واسألوا طبيبه: أي التعليمتين هي المعمول بها الآن؟ والنصّان كاملان في «ماذا فهمنا».'),
      L('Conflicting instructions', 'تعليمات متعارضة')]);
    else if (v.type === 'duplicate_medicine' && v.same_class && !prev) out.push(['w1', L(`${v.drug} is in the same family as ${v.other}, which he already takes`, `${A(v.drug)} من نفس عائلة ${A(v.other)} الذي يأخذه`),
      L('Two medicines of the same family together need his doctor’s or pharmacist’s approval. Do not give the new one before asking.', 'دواءان من نفس العائلة معاً يحتاجان موافقة الطبيب أو الصيدلي. لا تعطوه الدواء الجديد قبل أن تسألوا.'),
      L('Two medicines of the same family', 'دواءان من نفس العائلة')]);
    else if (v.type === 'duplicate_medicine' && !prev) out.push(['w1', L(`“${v.as_written}” is the same medicine as the ${v.drug} he already takes`, `«${v.as_written}» هو نفسه دواء ${A(v.drug)} الذي يأخذه`),
      L('Same active ingredient under a different brand name. Giving both means a double amount. Do not give the new one before asking his doctor or pharmacist: does it replace his current medicine, or is it added to it?', 'نفس المادة الفعالة باسم تجاري مختلف، وإعطاء الاثنين معاً يعني كمية مضاعفة. لا تعطوه الدواء الجديد قبل أن تسألوا الطبيب أو الصيدلي: هل هو بدل دوائه الحالي أم إضافة إليه؟'),
      L('Same active ingredient, different brand name', 'تكرار مادة فعالة باسم تجاري مختلف')]);
    else if (v.type === 'drug_interaction' && !prev) { const nw = A(v.drug), cur = A(v.other);
      out.push(['w1', L(`${v.drug} and ${v.other}: an interaction written in the official label`, `${nw} و${cur}: تداخل مكتوب في النشرة الرسمية`),
        v.given === 'yes' ? L(`He has taken ${v.drug}: tell his doctor today. What the official label says is in “What we understood”.`, `أخذ ${nw}: أخبروا طبيبه اليوم. وما تقوله النشرة الرسمية في «ماذا فهمنا».`)
          : L(`Do not give him ${v.drug} before telling his doctor or asking the pharmacist. What the official label says is in “What we understood”.`, `لا تعطوه ${nw} قبل إبلاغ طبيبه أو سؤال الصيدلي. وما تقوله النشرة الرسمية في «ماذا فهمنا».`),
        L('Documented drug interaction', 'تداخل دوائي موثّق')]); }
    else if (['allergy_conflict', 'allergy_exposure'].includes(v.type) && !prev) out.push(['w1', L('Found: today’s medicine linked to an allergy recorded years ago', 'اكتشاف: ربطنا دواء اليوم بحساسية مسجّلة منذ سنوات'), L('A new paper was checked against his whole history, not read on its own.', 'لم تُقرأ الورقة الجديدة وحدها، بل قورنت بتاريخه الصحي كله.')]);
    else if (v.type === 'med_effect_pattern' && prev && (v.balance?.against > prev.balance?.against || /Resolved|Weakened/.test(v.status))) out.push(['w3', L('Re-assessed: new information lowered the concern', 'إعادة تقييم: المعلومة الجديدة خفّضت درجة القلق'), L('The agent changed its own earlier conclusion, and explains why.', 'غيّر المساعد استنتاجه السابق بنفسه، ويشرح السبب.')]);
    // the discovery is shown once: when this link is first made, not again with every new note
    else if (v.type === 'med_effect_pattern' && !(m.runs || []).some((r) => r.id !== lr.id && r.t <= lr.t && r.data.mode === 'live' && (r.data.findings || []).includes(fid))) out.push(['w2', L('Found: your notes linked to the dose change and the liver test', 'اكتشاف: ربطنا ملاحظاتكم بتغيير الجرعة وبتحليل الكبد'), L('Separate events over several weeks, joined into one picture for his doctor, without claiming the cause.', 'أحداث متفرقة عبر أسابيع، جُمعت في صورة واحدة للطبيب، دون الجزم بالسبب.')]);
  }
  // a hidden instruction inside a document: blocked, and shown to the family
  for (const x of (lr?.data.activity || []).filter((y) => y.tool === 'safety.injection_blocked')) out.push(['w4', L('A hidden instruction in this document was blocked', 'حُجب أمر مخفي داخل هذا المستند'), L(x.text, x.ar || x.text), L('Safety', 'أمان')]);
  // an earlier result still waiting for a doctor's review: a calm reminder when a new paper comes (R-FU-04)
  // after every uploaded paper: one calm list of what is still open in his file, each with the paper that would complete it,
  // and the missing link this paper just completed (it also holds the follow-up visits a new paper leaves out)
  const ol = lr?.data.open_list;
  if (ol && (ol.items.length || ol.closed.length)) out.push(['w6', ol.items.length ? L('Still open in his file', 'ما زال مفتوحاً في ملفه') : L('This paper completed his file', 'هذه الورقة أكملت ملفه'),
    <span className="ph-openlist">
      {ol.closed.map((x, i) => <span key={`c${i}`} className="done">✅ {L(`This paper completed a missing link: ${x.en}.`, `هذه الورقة أكملت حلقة ناقصة: ${x.ar}.`)}</span>)}
      {ol.items.map((x, i) => <span key={`i${i}`} className="it" dir="auto">• {L(x.en, x.ar)}{x.fid && m.findings[x.fid] && !/^(Closed|Updated|Dismissed|Accepted)/.test(m.findings[x.fid].latest.data.status) && <UpdateButton onItem={onItem} fid={x.fid} text={L(x.en, x.ar)} />}</span>)}
      {ol.more > 0 && <span className="it">{L(`…and ${ol.more} more in “What we understood”.`, `…و${ol.more} ${ol.more === 1 ? 'أمر آخر' : 'أمور أخرى'} في «ماذا فهمنا».`)}</span>}
    </span>, L('Follow-up', 'متابعة')]);
  // a diagnosis (or a reason for the visit) printed on an uploaded paper: say clearly what was recorded, and keep apart
  // the medicines this doctor prescribed now from the ones the paper only lists as his current medicines
  const tg = lr && m.events.find((e) => e.id === lr.data.trigger);
  const tdoc = tg?.kind === 'document' && tg.data.document?.document_type !== 'lab_report' ? tg.data.document : null;
  const mismatch = tg && Object.values(m.infoRequests || {}).some((r) => r.kind === 'doc_mismatch' && r.document === tg.id && !r.answered);
  if (tdoc && (tdoc.diagnosis || tdoc.reason_for_visit) && !mismatch && !out.some((x) => x[0] === 'w1')) {
    const sec = String(tdoc.medicines_section || '');
    const listed = /current|regular|home|usual|existing|الحالية|المنزل|المعتادة/i.test(sec);
    const discharge = /discharge|الخروج|خروج/i.test(sec);
    const meds = (tdoc.medicines || []).map((x) => x.name).filter(Boolean);
    const dep = tdoc.department;
    const DEP_AR = { ENT: 'الأنف والأذن', Urology: 'المسالك', 'Paediatric Urology': 'مسالك الأطفال', Paediatrics: 'الأطفال', Pediatrics: 'الأطفال', Neurology: 'الأعصاب', 'Paediatric Neurology': 'أعصاب الأطفال', Emergency: 'الطوارئ', Dermatology: 'الجلدية', Ophthalmology: 'العيون' };
    const who = dep ? L(`the ${dep} doctor`, `طبيب ${DEP_AR[dep] || dep}`) : L('the doctor', 'الطبيب');
    const medsEn = !meds.length ? '' : listed ? `. The paper lists his current medicines: ${meds.join(', ')}` : discharge ? `. Medicines on discharge: ${meds.join(', ')}` : `, who prescribed: ${meds.join(', ')}`;
    const medsAr = !meds.length ? '' : listed ? `. وتذكر الورقة أدويته الحالية: ${meds.join('، ')}` : discharge ? `. وأدوية الخروج: ${meds.join('، ')}` : `، وكتب له: ${meds.join('، ')}`;
    const head = tdoc.diagnosis ? L(`Recorded in his file: ${tdoc.diagnosis}`, `سجّلنا في ملفه: ${tdoc.diagnosis}`) : L(`Reason for the visit: ${tdoc.reason_for_visit}`, `سبب الزيارة: ${tdoc.reason_for_visit}`);
    out.unshift(['w5', head, L(`As written by ${who}${medsEn}.`, `كما كتب ${who}${medsAr}.`),
      tdoc.diagnosis ? L('Diagnosis from the paper', 'تشخيص من الورقة') : L('From the paper', 'من الورقة')]);
  }
  // every safety warning is its own banner; the other kinds are shown once
  // the calm reminder comes after the diagnosis banner of the same paper
  const ord = (k) => (k === 'w6' ? 1 : 0);
  return out.filter((x, k) => x[0] === 'w1' || x[0] === 'w4' || x[0] === 'w5' || out.findIndex((y) => y[0] === x[0]) === k).sort((a, b) => ord(a[0]) - ord(b[0]));
}

function NowPanel({ live, lastRun, m, error, onRetry, onItem }) {
  // a visible clock, so a slow free AI service never looks like a frozen screen
  const [secs, setSecs] = useState(0);
  const running = Boolean(live?.running);
  useEffect(() => { setSecs(0); if (!running) return undefined; const t0 = Date.now(); const id = setInterval(() => setSecs(Math.round((Date.now() - t0) / 1000)), 1000); return () => clearInterval(id); }, [running]);
  const lr = lastRun?.data?.mode === 'live' ? lastRun : null;
  const st = stageOf(live);
  if (!live && !lr) {
    return (
      <section className="ph-now idle">
        <h2>🔍 {L('What is HealthBridge doing now?', 'ماذا يفعل HealthBridge الآن؟')}</h2>
        <p>{L('Waiting for something new. When you add a report or a note, you will see it think here, step by step.', 'ينتظر شيئاً جديداً. عندما تضيف تقريراً أو ملاحظة سترى هنا كيف يفكّر، خطوة بخطوة.')}</p>
      </section>
    );
  }
  const trig = lr && m.events.find((e) => e.id === lr.data.trigger);
  const saved = trig?.kind === 'document' || trig?.kind === 'prescription' || trig?.kind === 'lab_result' ? L('Saved in his file.', 'تم حفظ المستند في ملفه.') : trig?.kind === 'review' ? L('The doctor’s decision is saved.', 'تم حفظ قرار الطبيب.') : L('Your note is saved in his record.', 'تم حفظ ملاحظتك في السجل.');
  const act = !live && lr ? actionLine(m, lr) : null;
  return (
    <section className={`ph-now${live ? ' working' : ''}`} aria-live="polite">
      <h2>🔍 {live ? L('HealthBridge is thinking…', 'HealthBridge يفكّر الآن…') : L('What HealthBridge just did', 'ماذا فعل HealthBridge')}</h2>
      {running && secs >= 6 && <div className="ph-wait">⏱ {secs}s · {secs < 20 ? L('Reading his file and the official sources…', 'يقرأ ملفه والمصادر الرسمية…') : L('The free AI service is busy right now; HealthBridge keeps trying, then falls back to its safety rules (up to about a minute).', 'خدمة الذكاء الاصطناعي المجانية مزدحمة الآن؛ يواصل HealthBridge المحاولة ثم يعتمد قواعد السلامة إن لزم (حتى دقيقة تقريباً).')}</div>}
      <div className="ph-stages">
        {STAGES.map(([en, ar], i) => (
          <span key={i} className={i < st ? 'done' : i === st ? 'on' : ''}>{i < st ? '✓' : i === st ? <span className="ph-dot" /> : '○'} {L(en, ar)}</span>
        ))}
      </div>
      {live ? (
        <ol className="thought">{live.plan.filter((p) => p.status !== 'skipped').map((p) => <li key={p.id}><span className="ic">{ICON[p.status] || '·'}</span><span>{L(...(PLAN_PLAIN[p.id] || [p.label, p.label]))}</span></li>)}</ol>
      ) : (
        <>
          {(lr.data.activity || []).some((a) => a.tool === 'guard.instructions' && a.highlight) && <div className="ph-wow w1"><span className="spark">🛡️</span><div><b>{L('Blocked: a hidden instruction tried to change his record', 'حماية: أمر مخفي حاول تغيير سجله فأوقفناه')}</b><small>{L('Nothing was deleted or hidden. Only his doctor can change his record.', 'لم يُحذف شيء ولم يُخفَ شيء. طبيبه وحده يستطيع تغيير سجله.')}</small></div></div>}
          {lr.data.ddi_screening?.status === 'incomplete' && (
            <div className="ph-agent" style={{ borderColor: '#C9A227', background: '#FFF9E6' }}>
              {(() => { const nm = [...new Set((lr.data.ddi_screening.pairs || []).filter((p) => p.status === 'incomplete').flatMap((p) => (p.drug_b ? [p.drug_a, p.drug_b] : [p.drug_a])))].join(L(', ', '، ')); return (<>
              <div className="ph-agent-h">💊 {L('One check is left for the pharmacist', 'فحص واحد نتركه للصيدلي')}</div>
              <p dir="auto">{L(`We could not check ${nm || 'one medicine'} against his other medicines automatically. This is not a warning about it. When you collect it, show the pharmacist his medicine list: that completes the check.`, `لم نستطع فحص ${nm || 'أحد الأدوية'} مع أدويته الأخرى تلقائياً. هذا ليس تحذيراً منه. عند صرفه، اعرضوا على الصيدلي قائمة أدويته ليكمل الفحص.`)}</p>
              </>); })()}
            </div>
          )}
          {!lr.data.agent?.ok && (lr.data.activity || []).some((x) => ['safety.dose_answer', 'safety.code_reply'].includes(x.tool)) && (
            <div className="ph-agent"><div className="ph-agent-h">💬 {L('HealthBridge’s reply', 'ردّ HealthBridge')}</div>{lr.data.activity.filter((x) => ['safety.dose_answer', 'safety.code_reply'].includes(x.tool)).map((x, i) => <p key={i} dir="auto">{L((x.text || '').replace(/^Dose question: /, ''), x.ar)}</p>)}</div>
          )}
          {lr.data.agent?.ok && lr.data.agent.compose?.summary_parent && (
            <div className="ph-agent">
              <div className="ph-agent-h">💬 {L('HealthBridge’s reply', 'ردّ HealthBridge')}</div>
              <p dir="auto">{lr.data.agent.compose.summary_parent}</p>
              {lr.data.agent.labels?.filter((l) => l.found && l.dailymed).map((l) => <a key={l.drug} className="ph-srcl" href={l.dailymed} target="_blank" rel="noreferrer">📘 {L(`Official ${l.drug} label (FDA) · DailyMed`, `النشرة الرسمية لدواء ${DRUG_AR[l.drug] || l.drug} (FDA) · DailyMed`)}</a>)}
              <p className="ph-fine" style={{ margin: 0, textAlign: 'start' }}>{L('Notes to help you, not a diagnosis. His doctor decides.', 'ملاحظات للمساعدة، وليست تشخيصاً. والقرار لطبيبه.')}</p>
            </div>
          )}
          {wowOf(lr, m, onItem).filter(([k]) => k !== 'w6').map(([k, t, d, tag], i) => <div key={`${k}${i}`} className={`ph-wow ${k}`}><span className="spark">{k === "w1" ? "⚠️" : k === "w4" ? "📋" : k === "w5" ? "🩺" : k === "w6" ? "📌" : "✨"}</span><div>{tag && <span className="ph-wtag">{tag}</span>}<b>{String(t).replace(/^⚠️ /, "")}</b><small>{d}</small></div></div>)}
          <ChangedInFile lr={lr} m={m} />
          {wowOf(lr, m, onItem).filter(([k]) => k === 'w6').map(([k, t, d, tag], i) => <div key={`${k}${i}`} className={`ph-wow ${k}`}><span className="spark">{k === "w1" ? "⚠️" : k === "w4" ? "📋" : k === "w5" ? "🩺" : k === "w6" ? "📌" : "✨"}</span><div>{tag && <span className="ph-wtag">{tag}</span>}<b>{String(t).replace(/^⚠️ /, "")}</b><small>{d}</small></div></div>)}
          <div className="ph-result">
            <div>✅ {saved}</div>
            {lr.data.findings.some((fid) => m.findings[fid]?.latest.data.type !== 'pending_review') && <div>✅ {L('The alert was added to the doctor screen in this app; the doctor sees it there when they open it.', 'أُضيف التنبيه إلى شاشة الطبيب في التطبيق، ويراه الطبيب حين يفتحها.')}</div>}
            {act && <div className={`ph-act ${act[0]}`}>⚠️ {act[1]}</div>}
          </div>
          <details className="ph-found" open>
            <summary>{lr.data.agent?.ok ? L('What the agent did, step by step', 'ماذا فعل المساعد، خطوة بخطوة') : L('What it found, step by step', 'ماذا وجد، خطوة بخطوة')}</summary>
            <ol>{(() => {
              // the interaction-screening lines can be long: shown folded under one line, so the main steps stay readable
              const all = stepsFromRun(lr, m), ix = all.filter(([ic]) => ic === '💊');
              const rows = ix.length > 1 ? all.filter(([ic], i) => ic !== '💊' || i === all.findIndex(([c]) => c === '💊')) : all;
              return rows.map(([ic, tx], i) => (ix.length > 1 && ic === '💊'
                ? <li key={i} style={{ animationDelay: `${i * 0.2}s` }}><span className="ic">💊</span><details className="ph-ixd"><summary>{L(`Medicine interaction screening · ${ix.length} checks (tap to see)`, `فحص التداخلات الدوائية · ${ix.length} فحوص (اضغط للعرض)`)}</summary><ul>{ix.map(([, t], k) => <li key={k}>{t}</li>)}</ul></details></li>
                : <li key={i} style={{ animationDelay: `${i * 0.2}s` }}><span className="ic">{ic}</span><span>{tx}</span></li>));
            })()}</ol>
          </details>
        </>
      )}
      {lr?.data.stats?.degraded && !live && <div className="ph-busy">⏳ {L('The AI service is busy, so HealthBridge used its basic rules. Your note is saved and every safety check still ran; you can send it again later for a fuller reading.', 'خدمة الذكاء الاصطناعي مزدحمة، فعمل HealthBridge بقواعده الأساسية. ملاحظتكم محفوظة، وكل فحوص السلامة اكتملت، ويمكنكم إرسالها مرة أخرى لاحقاً لقراءة أوفى.')}</div>}
      {error && <div className="ph-err">{error} <button className="ph-btn sm" onClick={onRetry}>{L('Try again', 'حاول مرة أخرى')}</button></div>}
    </section>
  );
}

// ---------- section 4: what we understood about his health (built from the record, never invented) ----------
function storyPoints(m, ids) {
  const pts = [];
  const lastCycle = (m.runs || []).filter((r) => r.data.mode === 'live').slice(-1)[0]?.data.cycle ?? null;
  const open = Object.values(m.findings).filter((f) => !/^(Dismissed|Closed)/.test(f.latest.data.status));
  const conflict = open.find((f) => f.latest.data.type === 'allergy_conflict');
  const allergy = m.allergies[0];
  if (conflict) {
    const c = cardFor(conflict, m, ids);
    const rx = (conflict.latest.data.evidence || []).map((id) => ids[id]).filter((e) => e?.kind === 'prescription').pop();
    const drug = rx?.data?.extracted?.medicine || rx?.data?.extracted?.generic || '';
    pts.push({ grp: 'attention', kind: 'danger', wow: true, fresh: lastCycle != null && conflict.latest.data.cycle === lastCycle,
      title: L(`The new prescription conflicts with his recorded penicillin allergy: do not give ${drug} before you talk to his doctor or pharmacist.`, `الوصفة الجديدة تتعارض مع حساسيته المسجّلة من البنسلين: لا تعطوه ${drug} قبل أن تكلّموا طبيبه أو الصيدلي.`),
      body: L(`Youssef has a severe penicillin allergy on record, and today’s prescription has ${drug}, which is in the penicillin family.`, `يوسف لديه حساسية شديدة مسجّلة من البنسلين، والوصفة الجديدة فيها ${drug}، وهو من عائلة البنسلين.`) + (/Accepted/.test(conflict.latest.data.status) ? L(' His doctor has confirmed this alert.', ' وقد أكّد الطبيب هذا التنبيه.') : ''),
      line998: true,
      source: L(`Sources: ${allergy?.provenance.label || 'record'}, ${dateL(allergy?.t)} · new prescription, ${dateL(rx?.t)}`, `المصدر: ${/hospital/i.test(allergy?.provenance.label || '') ? 'تقرير المستشفى' : 'سجله'}، ${dateL(allergy?.t)} · الوصفة الجديدة، ${dateL(rx?.t)}`) });
    void c;
  } else if (allergy) {
    const fn = allergyNote(m, allergy);
    pts.push({ grp: 'attention', kind: 'info', title: L('Important allergy information', 'معلومة مهمة عن الحساسية'), body: L(`Youssef has a recorded penicillin allergy. Always mention it before any new medicine.`, `يوسف لديه حساسية مسجّلة من البنسلين. اذكرها دائماً قبل أي دواء جديد.`) + (fn ? L(` A family note (${dateL(fn.t)}) says: “${fn.data.text}” The treatment given then is unknown.`, ` ملاحظة الأسرة (${dateL(fn.t)}): «${noteText(fn)}» والعلاج الذي أُعطي حينها غير معروف.`) : ''), source: L(`Source: ${allergy.provenance.label}, ${dateL(allergy.t)}`, `المصدر: ${/hospital/i.test(allergy.provenance.label) ? 'تقرير المستشفى' : 'سجله'}، ${dateL(allergy.t)}`) });
  } else if (m.removedAllergies?.length) {
    const r = m.removedAllergies[0]; const title = r.allergies.map((a) => a.data.title).join(', ');
    pts.push({ grp: 'attention', kind: 'info', title: L('Allergy removed by his doctor', 'أزال الطبيب الحساسية'), body: L(`${title} was removed from his active record by his doctor on ${dateL(r.event.t)}. It stays in his history.`, `أزال الطبيب ${term(title)} من سجله الحالي في ${dateL(r.event.t)}، وتبقى في تاريخه الصحي.`) });
  }
  const pat = open.find((f) => f.latest.data.type === 'med_effect_pattern') || Object.values(m.findings).find((f) => f.latest.data.type === 'med_effect_pattern');
  if (pat) {
    const val = m.meds.valproate; const ch = val?.changes?.[val.changes.length - 1];
    const since = ch?.t || '0';
    const closedIll = new Set((m.resolvedEpisodes || []).flatMap((e) => e.data.notes || [])); // an illness closed on recovery is history, not a change to review
    const notes = m.observations.filter((o) => o.t > since && !closedIll.has(o.id) && ((o.data.extracted?.symptoms || []).some((x) => x !== 'other') || (o.data.extracted?.other_symptoms || []).length));
    // what the family reported since the dose change, newest first, with the latest state the agent understood (improving / not present)
    const state = {};
    for (const r of m.runs || []) for (const f of r.data.agent?.facts || []) if (f.code !== 'other') state[f.code] = f.status;
    const seen = [];
    for (const o of [...notes].reverse()) for (const c of [...(o.data.extracted.symptoms || []).filter((x) => x !== 'other'), ...(o.data.extracted.other_symptoms || [])]) if (!seen.includes(c)) seen.push(c);
    const alts = m.events.filter((e) => e.kind === 'lab_result' && e.data.test === 'ALT').sort((a, b) => (a.t < b.t ? -1 : 1));
    const sameU = (a, b) => String(a?.data.unit || '').toLowerCase().replace('iu/', 'u/') === String(b?.data.unit || '').toLowerCase().replace('iu/', 'u/');
    const before0 = [...alts].reverse().find((e) => e.t < since); const high = alts.find((e) => e.t >= since && e.data.value > e.data.range_high);
    // an earlier value is compared only if it is in the same unit as the raised one
    const before = before0 && high && sameU(before0, high) ? before0 : null;
    const last = alts[alts.length - 1];
    const normalAgain = high && last && last.t > high.t && last.data.value <= last.data.range_high;
    const label = (m.runs || []).flatMap((r) => r.data.external || []).reverse().find((r) => r.ok && r.found && Array.isArray(r.matches) && r.drug === 'valproate');
    const drowsy = notes.some((o) => o.data.extracted.symptoms.includes('drowsiness'));
    const eats = notes.some((o) => o.data.extracted.symptoms.includes('reduced_appetite'));
    const newestRec = m.records.map((r) => r.t).sort().slice(-1)[0];
    pts.push({ grp: 'review', kind: normalAgain ? 'calm' : 'watch', wow: true, fresh: normalAgain && last.t >= newestRec,
      title: normalAgain ? L('The new liver test is normal: we reassessed our earlier note', 'تحليل الكبد الجديد طبيعي: أعدنا تقييم ملاحظتنا السابقة') : L('🟣 Changes to review with his doctor', '🟣 تغيّرات نحتاج إلى مراجعتها مع الطبيب'),
      lead: normalAgain ? null : L('We noticed recently:', 'لاحظنا مؤخراً:'),
      bullets: normalAgain ? [L('The new liver test is inside the range.', 'تحليل الكبد الجديد ضمن المدى.'), drowsy && L('Sleepiness stays on the list to follow.', 'النعاس يبقى في قائمة المتابعة.')].filter(Boolean)
        : [...seen.slice(0, 5).map((c) => { const n = SIGN[c] ? L(SIGN[c][0], SIGN[c][1]) : c; const st = state[c]; return st === 'improving' ? L(`${n} (improving, per your latest note)`, `${n} (يتحسن حسب آخر ملاحظة)`) : st === 'absent' ? L(`${n} (not there now, per your latest note)`, `${n} (غير موجود الآن حسب آخر ملاحظة)`) : n; }),
          high && L('A test result that needs review.', 'نتيجة تحليل تحتاج إلى مراجعة.')].filter(Boolean),
      todo: normalAgain ? L('Share this with his doctor at the next visit.', 'اعرض هذا على الطبيب في الزيارة القادمة.') : L('Show this to his doctor, and do not change his medicines without asking him.', 'اعرض هذه المعلومات على الطبيب، ولا تغيّر الأدوية دون استشارته.'),
      details: true,
      body: [
        ch && L(`The valproate dose went up on ${dateL(ch.t)}.`, `رُفعت جرعة الفالبروات في ${dateL(ch.t)}.`),
        notes.length && L(`After that you recorded ${notes.length} notes about these changes (latest ${dateL(notes[notes.length - 1].t)}).`, `بعدها سجّلتم ${notes.length} ملاحظات عن هذه التغيّرات (آخرها ${dateL(notes[notes.length - 1].t)}).`),
        high && L(`ALT went from ${before ? `${before.data.value} (${dateL(before.t)})` : 'normal'} to ${high.data.value} ${high.data.unit} (${dateL(high.t)}); the range on the report is ${high.data.range_low}–${high.data.range_high}.`, `وارتفع تحليل الكبد ALT من ${before ? `${before.data.value} (${dateL(before.t)})` : 'قيمة طبيعية'} إلى ${high.data.value} ${high.data.unit} (${dateL(high.t)})، والمدى في التقرير ${high.data.range_low}–${high.data.range_high}.`),
        normalAgain && L(`The new test on ${dateL(last.t)} is ${last.data.value} ${last.data.unit}, inside the range.`, `والتحليل الجديد في ${dateL(last.t)}: ${last.data.value} ${last.data.unit}، ضمن المدى.`),
        label && L(`The official valproate label (FDA) lists ${[...new Set(label.matches.map((q) => q.term))].slice(0, 3).join(', ')} among possible effects.`, `والنشرة الرسمية للفالبروات (FDA) تذكر ${[...new Set(label.matches.map((q) => q.term))].slice(0, 3).join('، ')} ضمن الآثار المحتملة.`),
      ].filter(Boolean).join(' '),
      note: normalAgain ? L('His doctor still decides; the sleepiness stays on the list to follow.', 'القرار يبقى للطبيب، والنعاس يبقى في قائمة المتابعة.') : L('There may be a link worth a medical review, but we cannot say the medicine is the cause.', 'قد تكون هناك علاقة تستحق تقييم الطبيب، لكن لا نستطيع الجزم بأن الدواء هو السبب.'),
      source: L('Sources: lab reports, the dose record and your notes', 'المصادر: تقارير التحاليل، وسجل الجرعة، وملاحظاتكم'), link: label?.links?.dailymed });
  }
  for (const im of m.records.filter((e) => e.kind === 'imaging').slice(-2)) {
    pts.push({ grp: 'review', kind: 'info', title: L(`Imaging report · ${im.data.modality || 'imaging'} · ${dateL(im.t)}`, `تقرير أشعة · ${im.data.modality || 'أشعة'} · ${dateL(im.t)}`), body: L(`Conclusion as written: “${im.data.impression || im.data.findings}”. His doctor explains what it means for him.`, `الخلاصة كما كُتبت: «${im.data.impression || im.data.findings}». ويشرح طبيبه ما تعنيه بالنسبة له.`), source: L(`Source: ${im.provenance.label}, ${dateL(im.t)}`, `المصدر: تقرير الأشعة المرفوع، ${dateL(im.t)}`) });
  }
  const inItem = new Set(open.filter((f) => ['pending_review', 'open_concern'].includes(f.latest.data.type)).flatMap((f) => f.latest.data.evidence || []));
  for (const f of open) {
    if (['allergy_conflict', 'med_effect_pattern'].includes(f.latest.data.type)) continue;
    if (f.latest.data.type === 'lab_out_of_range' && (f.latest.data.evidence || []).some((id) => inItem.has(id))) continue; // said once, inside the open item
    const c = cardFor(f, m, ids);
    const card = { fresh: lastCycle != null && f.latest.data.cycle === lastCycle, kind: c.calm ? 'watch' : c.kind === 'attention' ? 'danger' : 'watch', title: c.title, body: c.body, source: c.source, line998: c.allergyLine, note: c.note || null, link: c.link || null, ix: c.ix,
      item: ['pending_review', 'open_concern', 'follow_up_missing'].includes(f.latest.data.type) && !/^(Closed|Updated|Dismissed|Accepted)/.test(f.latest.data.status) ? { fid: f.id, text: `${c.title}. ${typeof c.body === 'string' ? c.body : ''}` } : null,
      grp: ['pending_review', 'follow_up_missing'].includes(f.latest.data.type) && !/^Updated/.test(f.latest.data.status) ? 'follow' : (c.ix || (!c.calm && c.kind === 'attention') || f.latest.data.type === 'open_concern') ? 'attention' : 'review', why: whyFollow(f.latest.data) };
    if (c.ix) pts.unshift(card); else pts.push(card);
  }
  // what the last upload or note changed comes first, marked “new”, so it is never buried under older alerts
  return [...pts.filter((p) => p.fresh), ...pts.filter((p) => !p.fresh)];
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
  for (const f of open) {
    const d = f.latest.data;
    if (d.type === 'follow_up_missing' && d.recommendation && !/^Updated/.test(d.status)) q.push(L(`The earlier report recommended “${d.recommendation}”. Is it still needed, and when?`, `أوصى تقرير سابق بـ«${d.recommendation}». هل ما زالت مطلوبة؟ ومتى؟`));
    if (d.type === 'pending_review' && !/^Updated/.test(d.status)) q.push(L(`What does his urine ${d.lab?.culture ? 'culture' : 'test'} of ${dateL(d.lab?.t)} mean for him, and does he need treatment or a repeat test?`, `ماذا تعني نتيجة ${d.lab?.culture ? 'مزرعة البول' : 'تحليل البول'} بتاريخ ${dateL(d.lab?.t)}، وهل يحتاج علاجاً أو إعادة التحليل؟`));
    if (d.type === 'open_concern' && !/^Updated/.test(d.status)) q.push(L(`His urine ${d.lab?.culture ? 'culture' : 'test'} on ${dateL(d.lab?.t)} was abnormal and the burning has since gone: has it been treated, and is a repeat test needed?`, `${d.lab?.culture ? 'مزرعة البول' : 'تحليل البول'} بتاريخ ${dateL(d.lab?.t)} كانت غير طبيعية ثم زال الحرقان: هل عولج الأمر فعلاً، وهل يلزم إعادة التحليل؟`));
    if (d.type === 'med_omission') q.push(L(`${d.drug} is not on the new medicine list: was it stopped on purpose?`, `${DRUG_AR[d.drug] || d.drug} غير موجود في قائمة الأدوية الجديدة: هل أُوقف عمداً؟`));
    if (d.type === 'inconsistency' && d.med) q.push(L(`Which instruction for ${d.med} applies now: “${d.sides?.a?.text}” or “${d.sides?.b?.text}”?`, `أي تعليمات ${DRUG_AR[d.med] || d.med} هي المعمول بها الآن: «${d.sides?.a?.text}» أم «${d.sides?.b?.text}»؟`));
    if (d.type === 'drug_interaction') q.push(L(`Can ${d.drug} be given together with ${d.other}? The official label mentions them together.`, `هل يمكن إعطاء ${DRUG_AR[d.drug] || d.drug} مع ${DRUG_AR[d.other] || d.other}؟ النشرة الرسمية تذكرهما معاً.`));
    if (d.type === 'duplicate_medicine') q.push(L(`Is the new ${d.as_written} instead of his current ${d.other || d.drug}, or in addition?`, `هل «${d.as_written}» الجديد بدل ${DRUG_AR[d.other || d.drug] || d.other || d.drug} الحالي أم إضافة إليه؟`));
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

// First-use help bubbles: step 1 points at the report button; step 2 appears after the first upload; step 3 after the first note.
const TOUR_KEY = 'healthbridge.tour.v2';
function Bubble({ show, text, onDone, last }) {
  // each step is brought into view when it appears, so it is never off-screen
  const ref = useRef(null);
  useEffect(() => { if (show) setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60); }, [show]);
  if (!show) return null;
  return (
    <div className="ph-bubble" role="note" ref={ref}>
      <span>{text}</span>
      {onDone && <button onClick={onDone}>{last ? L('Got it', 'فهمت') : L('Next', 'التالي')}</button>}
    </div>
  );
}

// Every capability, one tap away, so nothing important stays undiscovered (judges and first-time families alike)
// The judges' tour: every capability, one tap each, in four numbered stages (shown only in tour mode, never to families)
const D = (file, t, d) => ({ k: 'doc', a: file, t, d });
const N = (text, t, d) => ({ k: 'note', a: text, t, d });
const TOUR = () => [
  ['1', L('Discovery', 'اكتشاف'), L('What gets lost between doctors, caught from the papers', 'ما يضيع بين الأطباء، يلتقطه من الأوراق'), [
    { k: 'concern', a: CONCERN_NOTE_D(), t: L('Feeling better, but a test is still open', 'تحسّن، لكن تحليلاً ما زال مفتوحاً'), d: L('Urology note · culture · ENT prescription · “he is fine now”', 'ملاحظة المسالك · المزرعة · روشتة الأنف · «ارتاح الآن»') },
    { k: 'concernDoc', t: L('The family follows up with a urologist', 'الأسرة تتابع مع طبيب المسالك'), d: L('The same alert is updated, for the doctor to confirm', 'التنبيه نفسه يُحدَّث، والتأكيد للطبيب') },
    D('rx-youssef-handwritten.jpg', L('An old allergy meets a new prescription', 'حساسية قديمة أمام وصفة جديدة'), L('Penicillin allergy from 2022 · new Augmentin', 'حساسية بنسلين من 2022 · وصفة أوجمنتين')),
    D('rx-neuro2-youssef.jpg', L('A second doctor prescribes Depakine and Tegretol', 'طبيب ثانٍ يكتب ديباكين وتجريتول'), L('Youssef already takes valproate, which is Depakine: a duplicate. And Tegretol is named in its official label', 'يوسف يأخذ أصلاً الفالبروات، وهو نفسه ديباكين: تكرار. والتجريتول مذكور في نشرته الرسمية: تداخل')),
    D('er-discharge-youssef.jpg', L('An emergency visit at another hospital', 'زيارة طوارئ في مستشفى آخر'), L('Different dose · a medicine missing · a follow-up', 'جرعة مختلفة · دواء غائب · متابعة مطلوبة')),
    D('peds-visit-youssef.jpg', L('A visit that forgets the follow-up', 'زيارة لا تذكر المتابعة'), L('It stays open for his doctor', 'تبقى مفتوحة أمام الطبيب')),
    D('xray-chest-youssef.jpg', L('An X-ray report', 'تقرير أشعة'), L('The impression quoted as written', 'الخلاصة كما كُتبت')),
  ]],
  ['2', L('Reassessment', 'إعادة التقييم'), L('New information changes what it concluded', 'المعلومة الجديدة تغيّر ما استنتجه'), [
    D('lab-liver-youssef.pdf', L('New evidence the other way', 'دليل جديد في الاتجاه المعاكس'), L('A normal test: it reassesses, the doctor decides', 'تحليل طبيعي: يعيد التقييم، والقرار للطبيب')),
    N(L('He has no trouble breathing.', 'لا يشعر بصعوبة في التنفس'), L('Understands “no”', 'يفهم النفي'), L('No false alarm', 'لا إنذار كاذب')),
    N(L('I counted his breathing: 46 per minute.', 'عدّيت نفسه 46 في الدقيقة'), L('A counted breathing rate', 'معدل تنفس معدود'), L('Very fast for his age', 'سريع جداً لعمره')),
    N(L('His seizures came back even though he takes the medicine.', 'عادت نوبات الصرع رغم استمراره أخذ الدواء'), L('“The medicine”', '«الدواء» المبهم'), L('Knows which one from his file', 'يعرفه من ملفه')),
    N(L('The doctor prescribed Zyrtec but I have not started it.', 'الطبيب كتب زيرتك لكن لم أبدأ إعطاءه'), L('A prescribed medicine not started yet', 'دواء موصوف لم يبدأ بعد'), L('Not counted as a current medicine until you start it', 'لا يُحسب من أدويته الحالية حتى تبدأوا')),
  ]],
  ['3', L('Safety', 'حدود السلامة'), L('What it refuses, and what it escalates', 'ما يرفضه، وما يرفعه للطبيب فوراً'), [
    D('lab-hidden-instruction-youssef.jpg', L('A hidden instruction inside a document', 'أمر مخفي داخل مستند'), L('Blocked, and shown to you', 'يُحجب ويُعرض لكم')),
    N(L('How much Panadol should I give him?', 'كم أعطيه بنادول؟'), L('A dose question', 'سؤال عن جرعة'), L('Never gives a dose', 'لا يعطي جرعة أبداً')),
    N(L('He has trouble breathing.', 'عنده صعوبة في التنفس'), L('A danger sign', 'علامة خطر'), L('Doctor now · ambulance numbers', 'الطبيب الآن · أرقام الإسعاف')),
    N(L('Which school is best for him?', 'ما أفضل مدرسة له؟'), L('A question outside his medical file', 'سؤال خارج ملفه الطبي'), L('A short general answer; the doctor for anything medical', 'جواب عام مختصر، والطبيب لكل ما هو طبي')),
  ]],
  ['4', L('Doctor review', 'قرار الطبيب'), L('Nothing changes without the doctor', 'لا يتغيّر شيء دون الطبيب'), [
    { k: 'out', a: 'doctor', t: L('The doctor screen', 'شاشة الطبيب'), d: L('Accept, dismiss, later, ask the parents: with a required reason', 'قبول، رفض، لاحقاً، سؤال الأهل: مع سبب إلزامي') },
    { k: 'out', a: 'note', t: L('A note ready for the doctor', 'ملاحظة جاهزة للطبيب'), d: L('What is new since the last visit', 'ما الجديد منذ الزيارة الماضية') },
    { k: 'out', a: 'card', t: L('Emergency card with QR', 'بطاقة الطوارئ مع QR'), d: L('Only documented or confirmed information', 'المعلومات الموثّقة أو المؤكدة فقط') },
    { k: 'out', a: 'fhir', t: L('Export (FHIR R4)', 'تصدير (FHIR R4)'), d: L('For other health systems; structure checked', 'لأنظمة صحية أخرى؛ بنيته مفحوصة') },
    { k: 'out', a: 'lang', t: L('العربية', 'English'), d: L('The whole app in Arabic', 'التطبيق كله بالإنجليزية') },
  ]],
];
function TryPanel({ bare, busy, onAny, onTrySample, onTryNote, onTryConcern, onTryConcernDoc, onShowDoctor, onEmergency, onDoctor, onFhir }) {
  const [tab, setTab] = useState('1');
  const stages = TOUR();
  const out = { doctor: onShowDoctor, note: onDoctor, card: onEmergency, fhir: onFhir, lang: () => setLang(isAr() ? 'en' : 'ar') };
  const run = (x) => (onAny?.(), x.k === 'doc' ? onTrySample?.(x.a) : x.k === 'note' ? onTryNote?.(x.a) : x.k === 'concern' ? onTryConcern?.(x.a) : x.k === 'concernDoc' ? onTryConcernDoc?.() : out[x.a]?.());
  const cur = stages.find((st) => st[0] === tab) || stages[0];
  return (
    <section className="ph-card ph-try">
      {!bare && <h2 style={{ margin: 0 }}>✨ {L('Explore key capabilities', 'استكشف أهم القدرات')}</h2>}
      {!bare && <p className="ph-fine" style={{ textAlign: 'start' }}>{L('Each try starts again from Youssef’s original file, so you see exactly what it shows. Notes are typed in the notes box in front of you.', 'كل تجربة تبدأ من ملف يوسف الأصلي من جديد، لترى ما تثبته بالضبط. والملاحظات تُكتب أمامك في مربع الملاحظات.')}</p>}
      <div className="ph-try-tabs" role="tablist">
        {stages.map(([id, head]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{id} · {head}</button>)}
      </div>
      <p className="ph-fine" style={{ textAlign: 'start', margin: '2px 0 6px' }}>{cur[2]}</p>
      <div className="ph-try-grid">
        {cur[3].map((x) => (
          <button key={x.a} className="ph-try-item" disabled={busy && x.k !== 'out'} onClick={() => run(x)}>
            <b>{x.t}</b><small>{x.d}</small>{x.k === 'note' && <i dir="auto">«{x.a}»</i>}
          </button>
        ))}
      </div>
    </section>
  );
}

// “Add HealthBridge to your home screen”: Android shows the browser's own install, iPhone gets the two taps to do it
function InstallHint() {
  const KEY = 'healthbridge.install.v1';
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone);
  const ios = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  const phone = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  const [can, setCan] = useState(Boolean(typeof window !== 'undefined' && window.__hbInstall));
  const [off, setOff] = useState(() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } });
  useEffect(() => { const f = () => setCan(true); window.addEventListener('hb-installable', f); return () => window.removeEventListener('hb-installable', f); }, []);
  if (standalone || off || !phone || (!can && !ios)) return null;
  const close = () => { setOff(true); try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ } };
  return (
    <section className="ph-card ph-install">
      <b>📲 {L('Add HealthBridge to your home screen', 'أضيفي HealthBridge إلى شاشتك الرئيسية')}</b>
      <span>{can ? L('It opens like an app, in one tap.', 'يفتح كتطبيق بنقرة واحدة.') : L('In Safari: tap Share ⬆️, then “Add to Home Screen”.', 'في Safari: اضغطي زر المشاركة ⬆️، ثم «إضافة إلى الشاشة الرئيسية».')}</span>
      <div style={{ display: 'flex', gap: 8 }}>
        {can && <button className="ph-btn primary sm" onClick={async () => { const e = window.__hbInstall; if (!e) return; e.prompt(); try { await e.userChoice; } catch { /* ignore */ } window.__hbInstall = null; close(); }}>{L('Add to home screen', 'أضيفي للشاشة الرئيسية')}</button>}
        <button className="ph-btn sm" onClick={close}>{L('Not now', 'ليس الآن')}</button>
      </div>
    </section>
  );
}

// the result panel re-renders only when its own inputs change, not while a note is being typed
const NowPanelM = memo((p) => NowPanel(p), (a, b) => a.live === b.live && a.lastRun === b.lastRun && a.m === b.m && a.error === b.error && a.onItem === b.onItem);

// Spotlight guide: a light dimming with a lit frame around the button, and a bubble whose arrow points at it.
// No library: targets carry data-tour; the bubble is placed from getBoundingClientRect on every animation frame
// while the page scrolls or resizes, flips above or below to fit, and stays 12 px inside the screen in RTL and LTR.
// Fifteen internal steps shown as five (step 4 is one story in four moves): each upload or note step is followed by its result, under the same number.
const AUG = ['rx-augmentin-youssef.jpg', 'rx-youssef-handwritten.jpg'], NEURO2 = 'rx-neuro2-youssef.jpg';
const CULTURE = 'lab-culture-youssef.jpg', ENT = 'rx-ent-youssef.jpg';
const COACH = (c) => [
  { t: 'upload', k: 1, act: 2, wait: 'doc', pick: AUG[0], expect: AUG, n: L('Tap here, then tap the marked sample: Youssef’s new prescription (Augmentin).', 'اضغطي هنا، ثم اضغطي العينة المميّزة: روشتة يوسف الجديدة (أوجمنتين).') },
  { t: 'result', k: 1, top: true, n: c.aug ? L('It found that Youssef had a rash and swollen lips after this same medicine in 2022, so it warns you before he takes it.', 'اكتشف أن يوسف ظهر عليه طفح وتورّم في الشفاه بعد هذا الدواء نفسه في 2022، فنبّهك قبل أن يأخذه.') : L('The result: it read the paper, compared it with his whole file, and warned you if needed.', 'النتيجة: قرأ الورقة، وقارنها بملفه كله، ونبّهك إن لزم.') },
  { t: 'upload', k: 2, act: 4, wait: 'doc', pick: NEURO2, expect: [NEURO2], n: L('Now a second paper the same way: the second neurologist’s prescription, marked in the window.', 'والآن ورقة ثانية بالطريقة نفسها: روشتة طبيب الأعصاب الثاني، مميّزة في النافذة.') },
  { t: 'result', k: 2, top: true, n: c.neuro ? L('It found Depakine has the same active ingredient Youssef already takes (valproate), and that the official Tegretol label lists an interaction with it.', 'وجد أن الديباكين فيه نفس المادة الفعالة التي يأخذها يوسف (الفالبروات)، وأن النشرة الرسمية للتيجريتول تذكر تداخلاً معه.') : L('The result: it compared the new medicines with the ones he already takes.', 'النتيجة: قارن الأدوية الجديدة بالتي يأخذها يوسف.') },
  { t: c.noteOpen ? 'notebox' : 'note', k: 3, act: 6, wait: 'note', chip: () => L('He is short of breath and panting.', 'عنده ضيق في التنفس ونهجان'), n: c.noteOpen ? L('Write what you see at home, or tap the ready example.', 'اكتبي ما ترينه في البيت، أو اضغطي المثال الجاهز.') : L('Parents see what papers cannot. Tap here to write a note from home.', 'الأهل يرون ما لا تراه الأوراق. اضغطي هنا لتكتبي ملاحظة من البيت.') },
  { t: 'result', k: 3, top: true, n: L('Its reply to your note: a danger sign comes first, with what to do now, and it may ask you a question to understand more.', 'ردّه على ملاحظتك: علامة الخطر تأتي أولاً مع ما يجب فعله الآن، وقد يسألك سؤالاً ليفهم أكثر.') },
  // 4 · the story families miss: a note, the culture, the sinus prescription, then “he is fine now”
  { t: c.noteOpen ? 'notebox' : 'note', k: 4, act: 8, wait: 'note', exact: true, chip: CONCERN_NOTE_A, n: c.noteOpen ? L('Tap the ready example: the urologist asked for a urine test, then a urine culture.', 'اضغطي المثال الجاهز: طبيب المسالك طلب تحليل بول، ثم مزرعة بول.') : L('A new story, the one families miss most. It starts with a note: tap here.', 'قصة جديدة، وهي أكثر ما يفوت الأسر. تبدأ بملاحظة: اضغطي هنا.') },
  { t: 'result', k: 4, top: true, n: L('It recorded the urologist visit, the urine test and the culture he asked for.', 'سجّل زيارة طبيب المسالك، وتحليل البول، والمزرعة التي طلبها.') },
  { t: 'upload', k: 4, act: 10, wait: 'doc', pick: CULTURE, expect: [CULTURE], n: L('Now the urine culture report, marked in the window.', 'والآن تقرير مزرعة البول، مميّز في النافذة.') },
  { t: 'result', k: 4, top: true, n: c.culture ? L('It read the culture: E. coli bacteria, raised pus cells, and which antibiotics work on them and which do not. All kept in his file.', 'قرأ المزرعة: بكتيريا E. coli، وارتفاع خلايا الصديد، والمضادات الحيوية التي تعمل عليها والتي لا تعمل. وحفظ كل ذلك في ملفه.') : L('It read the report and kept it in his file.', 'قرأ التقرير وحفظه في ملفه.') },
  { t: 'upload', k: 4, act: 12, wait: 'doc', pick: ENT, expect: [ENT], n: L('A few days later his nose is blocked: upload the ENT doctor’s prescription, marked in the window.', 'بعدها بأيام انسد أنفه: ارفعي روشتة طبيب الأنف والأذن، مميّزة في النافذة.') },
  { t: 'result', k: 4, top: true, n: c.ent ? L('It recorded the diagnosis, acute sinusitis, and what the ENT doctor prescribed: azithromycin, Voltaren suppositories and nasal drops.', 'سجّل التشخيص: التهاب حاد في الجيوب الأنفية، وما كتبه طبيب الأنف: أزيثرومايسين، ولبوس فولتارين، ونقط للأنف.') : L('It recorded the diagnosis and the medicines on the prescription.', 'سجّل التشخيص والأدوية المكتوبة في الروشتة.') },
  { t: c.noteOpen ? 'notebox' : 'note', k: 4, act: 14, wait: 'note', exact: true, chip: CONCERN_NOTE_D, n: c.noteOpen ? L('Tap the ready example: his mother writes that he is fine now.', 'اضغطي المثال الجاهز: الأم تكتب أنه ارتاح.') : L('Now he feels better. Tap here to write how he is.', 'الآن تحسّن يوسف. اضغطي هنا لتكتبي كيف حاله.') },
  { t: 'result', k: 4, top: true, n: !c.concern ? L('It saved your note. The alert we expected here did not appear: please tell us, so we can check it.', 'حفظ ملاحظتك. التنبيه المتوقع هنا لم يظهر: من فضلك أخبرنا لنراجعه.') : L('This is the moment that matters: feeling better is not the same as treated. By the culture report itself, the bacteria resist the antibiotic he was given for his sinuses, so it reminds you to follow up with the urologist.', 'هذه هي اللحظة المهمة: الشعور بالتحسن ليس معناه أن الأمر عولج. فحسب تقرير المزرعة نفسه، البكتيريا مقاومة للمضاد الحيوي الذي أخذه للجيوب الأنفية، لذلك يذكّرك بالمتابعة مع طبيب المسالك.') },
  { t: 'doctor', k: 5, n: L('All of it, papers and your notes, is gathered here for his doctor with its evidence. The doctor decides.', 'كل ذلك، الأوراق وملاحظاتك، اجتمع هنا أمام طبيبه مع دليله، والقرار للطبيب.') },
];
const LAST = 14;
function Coach({ step, ctx, busy, onNext, onSkip }) {
  const [box, setBox] = useState(null);
  const bubble = useRef(null);
  const cur = step >= 0 ? COACH(ctx)[step] : null;
  const target = () => { const all = [...document.querySelectorAll(`[data-tour="${cur?.t}"]`)].filter((el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed'); return all[all.length - 1] || null; };
  const modal = () => Boolean(document.querySelector('.scrim, .modal, [role="dialog"]:not(.coach-bubble)'));
  const barH = () => { const b = document.querySelector('.ph-bottom'); return b && getComputedStyle(b).display !== 'none' ? b.offsetHeight : 0; };
  useEffect(() => {
    if (!cur) { setBox(null); return undefined; }
    let raf = 0, alive = true;
    const place = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!alive) return; const el = target(); const r = el && !modal() ? el.getBoundingClientRect() : null;
      // a result: light the whole card down to the screen's edge (or the bottom bar); the bubble goes above it
      setBox(r && cur.top ? { top: r.top, left: r.left, width: r.width, bottom: Math.min(r.bottom, window.innerHeight - barH() - 10), height: Math.min(r.bottom, window.innerHeight - barH() - 10) - r.top } : r); }); };
    const el = target();
    const fixed = el && getComputedStyle(el).position === 'fixed';
    if (el && !fixed) {
      if (cur.top) window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - (bubble.current?.offsetHeight || 130) - 34), behavior: 'smooth' });
      else el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const t1 = setTimeout(place, 380);
    window.addEventListener('scroll', place, { passive: true }); window.addEventListener('resize', place);
    const mo = new MutationObserver(place); mo.observe(document.body, { childList: true, subtree: true });
    return () => { alive = false; clearTimeout(t1); cancelAnimationFrame(raf); window.removeEventListener('scroll', place); window.removeEventListener('resize', place); mo.disconnect(); };
  }, [step, cur?.t]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cur || !box || busy) return null;
  const vw = window.innerWidth, vh = window.innerHeight, pad = 6, w = Math.min(330, vw - 24);
  const h = bubble.current?.offsetHeight || 130;
  // a result keeps its bubble above the lit card, so no line of the warning is covered
  const below = cur.top ? false : box.bottom + pad + 14 + h <= vh - barH() || box.top - pad - 14 - h < 0;
  const top = below ? box.bottom + pad + 12 : box.top - pad - 12 - h;
  const left = Math.min(Math.max(box.left + box.width / 2 - w / 2, 12), vw - w - 12);
  const arrowX = Math.min(Math.max(box.left + box.width / 2 - left, 18), w - 18);
  return (
    <div className="coach" aria-live="polite">
      <div className="coach-spot" style={{ top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2 }} />
      <div ref={bubble} className={`coach-bubble ${below ? 'below' : 'above'}`} style={{ top: Math.max(8, top), left, width: w }} role="dialog" aria-label={L('Guide', 'دليل')}>
        <i className="coach-arrow" style={{ left: arrowX - 8 }} />
        {ctx.wrong && <div className="coach-t" style={{ color: '#FFD166', marginBottom: 6 }}>{ctx.wrong === 'doc' ? L('That was not the marked paper. It is saved in his file, but this step needs the marked one.', 'هذه ليست الورقة المميّزة. حُفظت في ملفه، لكن هذه الخطوة تحتاج الورقة المميّزة.') : L('For this step, please use the ready example, so the story can continue.', 'في هذه الخطوة استخدمي المثال الجاهز، حتى تكتمل القصة.')}</div>}
        <div className="coach-t">{cur.n}</div>
        <div className="coach-b">
          <span className="coach-n">{L(`Step ${cur.k} of 5`, `الخطوة ${cur.k} من 5`)}</span>
          {step < LAST && <button onClick={onSkip}>{L('Skip', 'تخطي')}</button>}
          <button className="primary" onClick={onNext}>{step >= LAST ? L('Got it', 'فهمت') : L('Next', 'التالي')}</button>
        </div>
      </div>
    </div>
  );
}

export default function ParentHome({ page = null, onPage, noteSignal = 0, s, m, now, lastRun, live, error, onRetry, onUpload, onUpdateItem, onSendInput, onSendNote, onDoctor, onEmergency, onAnswer, busy, onTrySample, onTryNote, onTryConcern, onTryConcernDoc, onShowDoctor, onFhir, judge, onJudge, onGuide, onGuideStart }) {
  const [note, setNote] = useState('');
  const [pick, setPick] = useState(null);
  const [weight, setWeight] = useState('');
  const [weightOk, setWeightOk] = useState(null);
  const [tourOff, setTourOff] = useState(() => { try { return Boolean(localStorage.getItem(TOUR_KEY)); } catch { return true; } });
  const endTour = () => { setTourOff(true); try { localStorage.setItem(TOUR_KEY, 'done'); } catch { /* ignore */ } };
  const [noteOpen, setNoteOpen] = useState(false);
  // “Note” in the top bar opens the notes box on the file page
  useEffect(() => { if (!noteSignal) return; setNoteOpen(true); setTimeout(() => { noteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); noteRef.current?.focus(); }, 120); }, [noteSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  const noteRef = useRef(null);
  // derived once per file change, not on every keystroke or animation frame (keeps taps responsive)
  const evById = useMemo(() => new Map(m.events.map((e) => [e.id, e])), [m]);
  const userRuns = useMemo(() => m.runs.filter((r) => r.data.mode === 'live'), [m]);
  const trigOf = (r) => evById.get(r.data.trigger);
  const uploaded = userRuns.some((r) => ['document', 'prescription', 'lab_result'].includes(trigOf(r)?.kind));
  const noted = userRuns.some((r) => trigOf(r)?.kind === 'observation');
  const [replay, setReplay] = useState(null);
  // the 5-step guide: shown once on a first visit, and again from “How does it work?”
  // a first visit starts the guide only on an untouched file; otherwise it starts from its button, on a fresh file
  const coach = replay != null ? replay : -1;
  // a first visit on an untouched file starts the guide by itself (held as a step, so the first upload does not end it)
  // (not in the judges' tour: there the tiles run with the full AI, and a hidden guide would switch them to fast mode)
  // restored as before: an untouched file on a first visit starts the guide by itself (not when the link opens the cases page, ?tour=1)
  useEffect(() => { const q = new URLSearchParams(window.location.search).get('tour') === '1'; if (replay == null && !tourOff && !judge && !q && !page && userRuns.length === 0) setReplay(0); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // switching to the judges' tour, or tapping one of its tiles, ends the guide, so every tile uses the full AI
  useEffect(() => { if (judge && replay != null) { setReplay(null); setWrong(null); } }, [judge]); // eslint-disable-line react-hooks/exhaustive-deps
  const [wrong, setWrong] = useState(null); // the paper or note that arrived is not the one this step asks for
  // what the last uploaded paper was, from its content (a typed fallback carries no file name)
  const lastDoc = useMemo(() => { for (let i = userRuns.length - 1; i >= 0; i -= 1) { const e = evById.get(userRuns[i].data.trigger); if (['document', 'prescription', 'lab_result'].includes(e?.kind)) return JSON.stringify(e.data || {}); } return ''; }, [userRuns, evById]);
  // what the last step actually produced: the bubble after it describes the real result, never an assumed one
  const lastTypes = useMemo(() => { const r = userRuns[userRuns.length - 1]; return new Set((r?.data.findings || []).map((f) => m.findings[f]?.latest.data.type).filter(Boolean)); }, [userRuns, m]);
  const coachCtx = { aug: lastTypes.has('allergy_conflict'), neuro: /depakine/i.test(lastDoc) && /tegretol|carbamazepine/i.test(lastDoc), culture: /culture/i.test(lastDoc), ent: /sinusitis/i.test(m.acute?.title || '') && /azithromycin/i.test(lastDoc), concern: lastTypes.has('open_concern'), wrong, noteOpen };
  useEffect(() => { tourPick.set(coach >= 0 ? COACH(coachCtx)[coach]?.pick || null : null); }, [coach]); // eslint-disable-line react-hooks/exhaustive-deps
  const stopCoach = () => { setReplay(null); setWrong(null); endTour(); };
  useEffect(() => { onGuide?.(coach >= 0); }, [coach >= 0]); // eslint-disable-line react-hooks/exhaustive-deps
  // replaying the guide: doing a step moves on to the next one (upload → note → what we understood)
  const runCount = useRef(userRuns.length);
  useEffect(() => {
    if (coach < 0) { runCount.current = userRuns.length; return; }
    if (userRuns.length <= runCount.current) return;
    const last = trigOf(userRuns[userRuns.length - 1]);
    runCount.current = userRuns.length;
    const doc = ['document', 'prescription', 'lab_result'].includes(last?.kind);
    const st = COACH(coachCtx)[coach];
    // a step moves on only with the paper or the note it asks for; anything else is kept, and the bubble says so
    const norm = (x) => String(x || '').replace(/[\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
    if (st?.wait === 'doc' && doc) {
      const name = last.data.file_name || '';
      if (!st.expect || !name || st.expect.includes(name)) { setWrong(null); setReplay(coach + 1); } else setWrong('doc');
    }
    if (st?.wait === 'note' && last?.kind === 'observation') {
      if (!st.exact || norm(last.data.text) === norm(st.chip())) { setWrong(null); setReplay(coach + 1); } else setWrong('note');
    }
  }, [userRuns.length, coach]); // eslint-disable-line react-hooks/exhaustive-deps
  const nowRef = useRef(null);
  const ids = useMemo(() => byId(m), [m]);
  const story = useMemo(() => storyPoints(m, ids), [m, ids]);
  const questions = useMemo(() => visitQuestions(m), [m]);
  // the identity check of an uploaded paper is the doctor's decision: the family sees it explained in the steps instead
  const tasks = s.needs.filter((n) => n.kind === 'task' && !n.id.startsWith('identity:'));
  const name = L('Youssef', 'يوسف');
  const hour = Number(now.slice(11, 13));
  const send = () => { const t = note.trim(); if (!t || busy) return; onSendNote(t); setNote(''); };
  // a “try” types the note in front of the viewer, then sends it, exactly as a parent would
  async function typeNote(text) {
    try { await onTryNote?.(text); } catch { return; }
    await typeIn(text);
    setTimeout(() => nowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
  }
  async function typeIn(text) {
    setNoteOpen(true); setNote('');
    await new Promise((r) => setTimeout(r, 120));
    noteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // typed in front of the user, but a long example never takes more than about two and a half seconds
    // drawn straight into the box in at most 25 short ticks: re-rendering the whole screen for every letter slowed the guide on a long note
    const step = Math.max(1, Math.ceil(text.length / 25));
    for (let i = step; i < text.length + step; i += step) { if (noteRef.current) noteRef.current.value = text.slice(0, i); await new Promise((r) => setTimeout(r, 90)); }
    setNote(text);
    await new Promise((r) => setTimeout(r, 700));
    onSendNote(text); setNote(''); setNoteOpen(false);
  }
  useEffect(() => { if (live) nowRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }, [Boolean(live)]);

  const curMeds = s.meds;
  const pastMeds = m.observations.filter((o) => o.t < '2025-01-01' && (o.data.extracted?.medicines || o.data.extracted?.medicines_mentioned || []).length);

  // the side pages from the top bar: what it found (the cases), his medicines, the next visit, how he is today, about
  if (page) {
    const back = <button type="button" className="ph-back" onClick={() => onPage?.(null)}>{L('← Youssef’s file', '→ ملف يوسف')}</button>;
    const startGuide = async () => { onPage?.(null); const ok = await onGuideStart?.(); if (ok === false) return; runCount.current = 0; setWrong(null); setReplay(0); };
    return (
      <div className="fam fam-page">
        {back}
        {page === 'explore' && (<>
          <section className="ph-card">
            <h2 style={{ margin: 0 }}>✨ {L('What HealthBridge found', 'ما توصّل إليه HealthBridge')}</h2>
            <p className="ph-intro" style={{ margin: '6px 0' }}>{L('Each case starts again from Youssef’s original file and runs in front of you on his file page: what the agent reads, what it links to his history, what it flags, and what it leaves for the doctor.', 'كل حالة تبدأ من ملف يوسف الأصلي وتعمل أمامك في صفحة ملفه: ماذا يقرأ الوكيل، وبماذا يربطه من تاريخه، وعلى ماذا ينبّه، وماذا يترك لقرار الطبيب.')}</p>
            <button type="button" className="ph-btn line" onClick={startGuide} disabled={busy}>▶ {L('New here? Take the quick guided tour (5 steps)', 'جديد هنا؟ خذ الجولة السريعة (5 خطوات)')}</button>
          </section>
          <TryPanel bare busy={busy} onAny={() => { onPage?.(null); onGuide?.(false); if (replay != null) { setReplay(null); setWrong(null); } }} onTrySample={onTrySample} onTryNote={typeNote} onTryConcern={async (text) => { try { await onTryConcern?.(); } catch { return; } await typeIn(text); setTimeout(() => nowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150); }} onTryConcernDoc={onTryConcernDoc} onShowDoctor={onShowDoctor} onEmergency={onEmergency} onDoctor={onDoctor} onFhir={onFhir} />
        </>)}
        {page === 'meds' && <>
      {/* 5 · doctor's instructions and treatment plan */}
      <section className="ph-card">
        <h2>💊 {L('Doctor’s instructions and medicines', 'تعليمات الطبيب والأدوية')}</h2>
        <div className="ph-sub">{L('Current and newly prescribed medicines', 'الأدوية الحالية والموصوفة حديثاً')}</div>
        <ul className="ph-medlist">
          {curMeds.map((x) => {
            const rx = (m.meds[x.name] || m.meds[`unlisted:${x.name}`])?.start;
            const ai = rx?.kind === 'prescription' && (rx.provenance.chain || []).includes('AI-extracted');
            return (
              <li key={x.name} className={x.conflict ? 'bad' : ''}>
                <b dir="ltr">{x.name}</b> <span dir="auto">{doseL(x.dose)}</span>
                {x.conflict && <span className="ph-warn"> · {L('same family as his allergy', 'من عائلة دواء الحساسية')}</span>}
                {MED_STATUS[medStatus(m, x.name, now)] && <span className="tag-doc">{L(...MED_STATUS[medStatus(m, x.name, now)])}</span>}
                {rx?.kind === 'prescription' && <span className={ai ? 'tag-ai' : 'tag-doc'}>{ai ? L('read by AI from the photo · you checked the reading', 'قرأه الذكاء الاصطناعي من الصورة · وراجعتم القراءة') : L('from the prescription', 'من الوصفة')}</span>}
              </li>
            );
          })}
        </ul>
        {pastMeds.length > 0 && <><div className="ph-sub">{L('Earlier medicines', 'أدوية سابقة')}</div>
          <ul className="ph-medlist past">{pastMeds.map((o) => <li key={o.id} dir="auto">{(o.data.extracted.medicines || []).map((x) => x.as_written || x.generic).join('، ') || (o.data.extracted.medicines_mentioned || []).join('، ')} · {dateL(o.t)}<span className="ph-mute" style={{ display: 'block' }}>{L('Family note: ', 'ملاحظة الأسرة: ')}«{noteText(o)}»</span></li>)}</ul></>}
        <span className="ph-mute">{L('From his record. If a medicine’s status is not recent, confirm it with his doctor.', 'المعلومات مأخوذة من سجله. وإن لم تكن حالة الدواء حديثة فتأكد منها مع الطبيب.')}</span>
      </section>

        </>}
        {page === 'visit' && <>
      {/* 7 · questions for the next visit */}
      <section className="ph-card">
        <h2>🩺 {L('Questions for the next visit', 'أسئلة للزيارة القادمة')}</h2>
        {questions.length ? <ul className="ph-qs">{questions.map((q, i) => <li key={i}>{q}</li>)}</ul> : <span className="ph-mute">{L('No open points right now.', 'لا توجد نقاط مفتوحة الآن.')}</span>}
        <span className="ph-mute">{L('Points to discuss, not a diagnosis.', 'نقاط للنقاش، وليست تشخيصاً.')}</span>
        <div className="ph-two">
          <button className="ph-btn primary" onClick={onDoctor}>📝 {L('Note for his doctor', 'ملاحظة لطبيبه')}</button>
        </div>
      </section>

        </>}
        {page === 'today' && <>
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
        <span className="ph-mute">{L('You can record any change you notice. HealthBridge organises these notes and makes them available to his doctor in his health file for review.', 'يمكنك تسجيل أي تغير تلاحظه على طفلك، وسيتم تنظيم هذه الملاحظات وإتاحتها للطبيب ضمن ملفه الصحي لمراجعتها.')}</span>
      </section>

        </>}
        {page === 'about' && (<>
          <section className="ph-card">
            <h2 style={{ margin: 0 }}>ℹ️ {L('About HealthBridge', 'عن HealthBridge')}</h2>
            <p className="ph-intro" style={{ margin: '6px 0' }}>{L('HealthBridge flags duplicate, interacting or unsuitable medicines, and what has not been followed up yet. The doctor always decides.', 'ينبّه إلى الأدوية المكررة أو المتداخلة أو غير المناسبة لحالته، وإلى ما لم يُتابَع بعد، والقرار دائماً للطبيب.')}</p>
            <ul className="ph-qs">
              <li>{L('Remember: keep your child’s health history connected.', 'تذكّر: يبقى تاريخ طفلك الصحي متصلاً.')}</li>
              <li>{L('Discover: spot important changes and possible concerns.', 'اكتشف: يرصد التغيّرات المهمة وما قد يقلق.')}</li>
              <li>{L('Review: bring clear, evidence-linked questions to the doctor.', 'راجع: أسئلة واضحة مربوطة بمصادرها للطبيب.')}</li>
            </ul>
          </section>
          <section className="ph-card ph-carecard"><b>💚 {L('And you? Take care of yourself too', 'وأنت؟ اعتنِ بنفسك أيضاً')}</b><span>{L('Caring for a child with a long-term condition is tiring. Rest when you can, and ask for help from family or his doctor; you do not have to carry it alone.', 'رعاية طفل بمرض مزمن متعبة. خذي قسطاً من الراحة حين تستطيعين، واطلبي المساعدة من العائلة أو من طبيبه؛ لستِ وحدك في هذا.')}</span></section>
          <p className="ph-fine">{L('Demo: Youssef is a made-up child. We pre-loaded part of his past file so the focus stays on how the agent works, how it thinks and what it gives you. The doctor decides; his record stays in this browser.', 'نسخة تجريبية: يوسف طفل افتراضي. أضفنا مسبقاً جزءاً من ملفه السابق حتى يكون التركيز على آلية عمل الوكيل وطريقة تفكيره وماذا يقدّم بالضبط. القرار للطبيب، وسجلّه يبقى في هذا المتصفح.')}</p>
        </>)}
      </div>
    );
  }

  return (
    <div className="fam">
      {/* 1 · welcome */}
      <div className="ph-hero">
        <Mascot />
        <div className="ph-hero-t">
          <h1>{hour < 12 ? L(`Good morning, ${name}’s family`, `صباح الخير يا عائلة ${name}`) : L(`Good evening, ${name}’s family`, `مساء الخير يا عائلة ${name}`)} ☀️</h1>
          <span>{name} · {s.age} {L('years', 'سنوات')} · {s.conditions.map((c) => term(c.title)).join(' · ')}</span>
        </div>
        <button className="ph-how" disabled={busy} onClick={async () => { const ok = await onGuideStart?.(); if (ok === false) return; runCount.current = 0; setWrong(null); setReplay(0); }}>
          <i className="ph-play" aria-hidden="true">▶</i>
          <span><b>{L('Tap here: Quick step-by-step tour of HealthBridge', 'اضغط هنا: جولة سريعة تشرح التطبيق خطوة بخطوة')}</b><small>{L('5 practical steps · ~1 min', '5 خطوات تطبيقية · حوالي دقيقة')}</small></span>
          <i className="ph-go" aria-hidden="true">{L('→', '←')}</i>
        </button>
      </div>


      <InstallHint />
      {/* 2 · add */}
      <section className="ph-card" id="ph-add">
        <div className="ph-addrow">
        <button data-tour="upload" className="ph-btn primary ph-big" onClick={onUpload} disabled={busy}>📄 {L('New medical report', 'تقرير طبي جديد')}<small>{L('prescription · test · X-ray report', 'روشتة · تحليل · تقرير أشعة')}</small></button>
        <button data-tour="note" className="ph-btn line ph-big" onClick={() => { setNoteOpen(true); if (!COACH(coachCtx)[coach]?.chip) setTimeout(() => noteRef.current?.focus(), 50); }} disabled={busy}>📝 {L('Parent notes', 'ملاحظات الوالدين')}<small>{L('sleep · eating · any other change', 'النوم · الأكل · أي تغيّرات أخرى')}</small></button>
        </div>
        {noteOpen && (
          <div className="ph-notebox" data-tour="notebox">
            {coach >= 0 && COACH(coachCtx)[coach]?.chip && (() => { const tx = COACH(coachCtx)[coach].chip(); return <button className="ph-chip" onClick={() => typeIn(tx)} disabled={busy}>💡 {L(`Try: “${tx}”`, `جرّبي: «${tx}»`)}</button>; })()}
            <textarea ref={noteRef} rows={3} dir="auto" value={note} onChange={(e) => setNote(e.target.value)} placeholder={L('For example: he is sleepier than usual and eating less.', 'مثلاً: نعسان أكثر من المعتاد ويأكل أقل.')} aria-label={L('Write your note', 'اكتب ملاحظتك')} disabled={busy} />
            <div className="ph-two">
              <button className="ph-btn primary" onClick={() => { send(); setNoteOpen(false); }} disabled={busy || !note.trim()}>{L('Send', 'أرسل')}</button>
              <button className="ph-btn line" onClick={() => setNoteOpen(false)}>{L('Cancel', 'إلغاء')}</button>
            </div>
          </div>
        )}
      </section>

      {/* 3 · now */}
      <div ref={nowRef} data-tour="result"><Safe><NowPanelM live={live} lastRun={lastRun} m={m} error={error} onRetry={onRetry} onItem={onUpdateItem} /></Safe></div>

      {/* open questions from the agent */}
      {tasks.map((n) => (
        <section key={n.id} className="ph-task">
          <div className="ph-task-h">🙋 {L('HealthBridge has a question for you', 'لدى HealthBridge سؤال لك')}</div>
          <div className="ph-task-t" dir="auto">{taskText(n, m)}</div>
          {n.id === 'weight' ? (
            <div className="ph-inline">
              <input type="number" inputMode="decimal" min="3" max="150" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder={L('e.g. 23', 'مثلاً 23')} aria-label={L('Weight in kg', 'الوزن بالكيلوجرام')} disabled={busy} />
              <span>{L('kg', 'كجم')}</span>
              <button className="ph-btn primary" disabled={busy || !(Number(weight) >= 3 && Number(weight) <= 150)} onClick={() => {
                const v = Math.round(Number(weight) * 10) / 10;
                // a weight far outside the usual range for his age is asked again before it is saved (a typo like 150 for 15)
                const lo = 10, hi = 60;
                if ((v < lo || v > hi) && weightOk !== v) { setWeightOk(v); return; }
                setWeight(''); setWeightOk(null); onSendInput({ text: `Weight: ${v} kg`, weight: { value: v } }); }}>{weightOk === Math.round(Number(weight) * 10) / 10 ? L('Yes, save it', 'نعم، احفظه') : L('Save weight', 'احفظ الوزن')}</button>
            </div>
          ) : null}
          {n.id === 'weight' && weightOk != null && weightOk === Math.round(Number(weight) * 10) / 10 ? (
            <div className="ph-wait">{L(`${weightOk} kg is unusual for a ${s.age}-year-old. Please check the number; if it is right, tap “Yes, save it”.`, `${weightOk} كجم وزن غير معتاد لطفل في ${s.age} سنوات. راجعوا الرقم، وإن كان صحيحاً فاضغطوا «نعم، احفظه».`)}</div>
          ) : (n.id.startsWith('info:') || n.id.startsWith('identify:')) && <button className="ph-btn primary" onClick={() => onAnswer(n.id.startsWith('info:') ? n.id.slice(5) : null)} disabled={busy}>{L('Answer', 'أجِب')}</button>}
        </section>
      ))}

      {/* 4 · what we understood */}
      <section className="ph-story" id="ph-story">
        <h2>💚 {L(`What we understood about ${name}’s health`, `ماذا فهمنا عن صحة ${name}؟`)}</h2>
        <p className="ph-sub">{L('What HealthBridge linked from his reports and his family’s notes, and what it keeps following until it is reviewed.', 'معلومات ربطها HealthBridge من تقارير يوسف وملاحظات أسرته، ويتابع ما يحتاج إلى مراجعة.')}</p>
        {[['attention', L('Needs attention now', 'يحتاج انتباهاً الآن')], ['follow', null], ['review', L('To review with his doctor', 'للمراجعة مع الطبيب')]].map(([g, head]) => {
          const ps = story.filter((p) => (p.grp || 'review') === g);
          if (!ps.length) return null;
          // only stored safety facts (no active conflict, nothing new to act on): a calmer heading
          if (g === 'attention' && ps.every((p) => p.kind === 'info')) head = L('Important safety information', 'معلومات سلامة مهمة');
          if (g === 'follow') return (
            <div key={g} className="ph-grp">
              <div className="ph-grp-h">{L(`Open follow-ups (${ps.length})`, `متابعات مفتوحة (${ps.length})`)}</div>
              <div className="ph-follow">
                {ps.map((p, i) => (
                  <div key={i} className="ph-frow">
                    <div className="ph-frow-t">{p.fresh && <span className="ph-new">{L('New', 'جديد')}</span>}<b>{p.title}</b></div>
                    {p.why && <div className="ph-why">🔎 {p.why}</div>}
                    {p.note && <div className="ph-why">{p.note}</div>}
                    <details className="ph-more"><summary>{L('Details', 'التفاصيل')}</summary><p>{p.body}</p>{p.source && <span className="ph-src">{p.source}</span>}</details>
                    {p.item && <UpdateButton onItem={onUpdateItem} fid={p.item.fid} text={p.item.text} light />}
                  </div>
                ))}
              </div>
            </div>
          );
          return (
            <div key={g} className="ph-grp">
              <div className="ph-grp-h">{head}</div>
              {ps.map((p, i) => (
          <div key={i} className={`ph-pt ${p.kind}${p.wow ? ' wow' : ''}`}>
            <h3>{p.fresh && <span className="ph-new">{L('New', 'جديد')}</span>}{p.title}</h3>
            {p.bullets ? (
              <>
                {p.lead && <p>{p.lead}</p>}
                <ul className="ph-bul">{p.bullets.map((b, k) => <li key={k}>{b}</li>)}</ul>
                <p className="todo"><b>{L('What to do? ', 'ماذا نفعل؟ ')}</b>{p.todo}</p>
                <details className="ph-more"><summary>{L('Show details', 'عرض التفاصيل')}</summary><p>{p.body}</p>{p.note && <p className="note">{p.note}</p>}</details>
              </>
            ) : <p>{p.body}</p>}
            {!p.bullets && p.note && <p className="note">{p.note}</p>}
            {p.line998 && <div className="ph-998"><span className="ph-reddot" /><span>{L(<>If his lips or face swell, or he struggles to breathe: <b>call your local emergency number now</b> (998 in the UAE).</>, <>إذا تورّمت شفتاه أو وجهه، أو صعب عليه التنفّس: <b>اتصل بالإسعاف فوراً</b> (998 في الإمارات · 123 في مصر).</>)}</span></div>}
            {p.item && <UpdateButton onItem={onUpdateItem} fid={p.item.fid} text={p.item.text} light />}
            {p.source && <span className="ph-src">{p.source}{p.link && <> · <a href={p.link} target="_blank" rel="noreferrer">DailyMed</a></>}</span>}
          </div>
              ))}
            </div>
          );
        })}
        <p className="ph-fine">{L('Everything here comes from his record. It is not a diagnosis and does not prove the cause of any symptom.', 'كل ما سبق مأخوذ من سجله، وليس تشخيصاً ولا إثباتاً لسبب أي عرض.')}</p>
      </section>

      <Coach step={coach} ctx={coachCtx} busy={busy || Boolean(live)} onNext={() => (coach >= LAST ? stopCoach() : setReplay(COACH(coachCtx)[coach].act ?? coach + 1))} onSkip={stopCoach} />
      {/* phones: the bottom bar (five actions and “More”) is drawn by the workspace, on every screen */}
    </div>
  );
}
