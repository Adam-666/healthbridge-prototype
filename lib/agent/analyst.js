// The agent's own understanding of a family message, in two model calls, each checked by code.
// Call 1 (analyse): reads the message with a compact view of the child's whole file and returns structured facts
//   (what · present/absent/uncertain · since · who · certainty · exact quote · linked record ids), which open case the
//   message answers, how open cases should change, which medicine labels to check, a concern level and what is missing.
// Code then: keeps a fact only if its quote is in the message; keeps only record ids that exist; fetches the official
//   label excerpts itself (no model call).
// Call 2 (compose): writes a plain summary for the family, one question born from what is missing, and a note for
//   the doctor. Code removes any sentence with a dose or a claimed cause, and any claim whose source is not real.
// The model proposes; the code verifies; the doctor decides. Safety rules still run beside this and set the floor.
import { callJSON, MODEL_EXPLAIN, MODEL_FAST } from './llm.js';
import { SYMPTOMS, noseOnlyBreathing } from './understand.js';
import { fmtDate } from './memory.js';
import { resolveDrug, drugInfo, DOSE_Q, DOSE_ANSWER, NOT_STARTED } from './knowledge.js';
import { searchLabel, termsFor } from './labels.js';

const CODES = SYMPTOMS;
const AR_DRUG = { valproate: 'الفالبروات (ديباكين)', levetiracetam: 'الليفيتيراسيتام (كيبرا)', carbamazepine: 'الكاربامازيبين (تيجريتول)', lamotrigine: 'اللاموتريجين (لاميكتال)', topiramate: 'التوبيرامات (توباماكس)', phenytoin: 'الفينيتوين (إبانوتين)', oxcarbazepine: 'الأوكسكاربازيبين (ترايلبتال)', phenobarbital: 'الفينوباربيتال', clobazam: 'الكلوبازام', 'amoxicillin-clavulanate': 'أوجمنتين', paracetamol: 'الباراسيتامول (بنادول)', ibuprofen: 'الإيبوبروفين (بروفين)' }; // the safety rules read these codes; anything else is kept as free text with code "other"
const short = (s, n = 160) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

// A compact, id-tagged view of the file: enough to reason over, small enough for the free tier (about 1–1.5k tokens).
// a prescription is not proof the medicine was given: only the family's words can say that
const GAVE_RX = /(?:أعطيت|اعطيت|أعطيناه|اعطيناه|بدأت|بدأنا|بدينا|أخذ|اخذ|يأخذ|gave|given|started|took|taking)/i;
const NOT_RX = /(?:لم|ما|مش|لسه|لسا|not|n't|haven)/i;
export function rxStatus(m, g, now) {
  const med = m.meds[g]; if (!med?.start || med.start.kind !== 'prescription') return 'long_term';
  const notes = m.observations.filter((o) => o.t >= med.since && (o.data.extracted?.medicines || []).some((x) => x.generic === g));
  const last = notes[notes.length - 1];
  if (last && NOT_RX.test(last.data.text || '') && GAVE_RX.test(last.data.text || '')) return 'not_started';
  if (notes.some((o) => GAVE_RX.test(o.data.text || '') && !NOT_RX.test(o.data.text || ''))) return 'given';
  const days = (new Date(String(now).slice(0, 10)) - new Date(String(med.since).slice(0, 10))) / 86400000;
  return days <= 30 ? 'unconfirmed' : 'long_term';
}

export function caseContext(m, trigger) {
  const lines = [];
  const ids = new Set();
  const tag = (e) => { ids.add(e.id); return `[${e.id}]`; };
  lines.push(`Child: Youssef, born 2019-03-14, male. Today (story date): ${fmtDate(trigger.t)}.`);
  lines.push(`Weight: ${m.weight ? `${m.weight.data.value} kg ${tag(m.weight)} ${fmtDate(m.weight.t)}` : 'not recorded'}.`);
  for (const a of m.allergies) lines.push(`Allergy ${tag(a)}: ${a.data.title} · ${a.provenance.label} · ${fmtDate(a.t)}`);
  for (const c of m.conditions) lines.push(`Diagnosis ${tag(c)}: ${c.data.title} · ${fmtDate(c.t)}`);
  for (const [name, x] of Object.entries(m.meds)) {
    if (!x.start) continue;
    const st = rxStatus(m, name, trigger.t);
    const allergyClash = Object.values(m.findings).some((f) => /allergy/.test(f.latest.data.type) && f.latest.data.drug === name && !/^(Dismissed|Closed)/.test(f.latest.data.status));
    lines.push(`Medicine ${tag(x.start)}: ${name}${x.dose ? ` ${x.dose}` : ''} · ${st === 'unconfirmed' ? 'PRESCRIBED, NOT CONFIRMED STARTED: never say it was started or given' : st === 'not_started' ? 'PRESCRIBED, NOT STARTED' : st === 'given' ? 'started, confirmed by the family' : 'long-term'}${allergyClash ? ' · CONFLICTS WITH HIS RECORDED ALLERGY' : ''} · since ${fmtDate(x.start.t)}${(x.changes || []).map((c) => ` · dose change ${tag(c)} ${c.data.from} → ${c.data.to} on ${fmtDate(c.t)}`).join('')}`);
  }
  const labs = [...m.labs].sort((a, b) => (a.t < b.t ? 1 : -1)).slice(0, 6);
  for (const l of labs) lines.push(`Lab ${tag(l)}: ${l.data.test} ${l.data.value_text ?? l.data.value} ${l.data.unit} (range ${l.data.range_low}–${l.data.range_high}) · ${fmtDate(l.t)}`);
  for (const im of m.records.filter((e) => e.kind === 'imaging').slice(-2)) lines.push(`Imaging ${tag(im)}: ${im.data.title} · impression “${short(im.data.impression || im.data.findings, 120)}” · ${fmtDate(im.t)}`);
  const recent = m.observations.filter((o) => o.id !== trigger.id && o.t >= addDays(trigger.t, -60));
  const old = m.observations.filter((o) => o.id !== trigger.id && o.t < addDays(trigger.t, -60) && (o.data.extracted?.medicines || []).length);
  for (const o of [...old, ...recent].slice(-10)) lines.push(`Parent note ${tag(o)} ${fmtDate(o.t)}: “${short(o.data.text, 140)}”`);
  const open = Object.values(m.findings).filter((f) => !/^(Dismissed|Closed)/.test(f.latest.data.status));
  for (const f of open) { ids.add(f.id); lines.push(`Open case ${f.id} (${f.latest.data.type}, ${f.latest.data.status}): ${short(f.latest.data.statement, 150)}${(f.latest.data.missing || []).length ? ` · missing: ${short(f.latest.data.missing.join('; '), 120)}` : ''}`); }
  const qs = Object.values(m.infoRequests || {}).filter((r) => !r.answered);
  for (const q of qs) lines.push(`Open question ${q.id}${q.finding ? ` (case ${q.finding})` : ''}: “${short(q.question, 140)}”`);
  return { text: lines.join('\n'), ids, openCases: open.map((f) => f.id), openQuestions: qs };
}

function addDays(t, d) { const x = new Date(`${t.slice(0, 10)}T00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); }

const S = (type) => ({ type });
const N = (type) => ({ type: [type, 'null'] });
const ANALYSE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['facts', 'medicines', 'answers_question', 'related_cases', 'dose_question', 'case_updates', 'check_label', 'concern', 'missing', 'recovery', 'about_past', 'emergency_treatment'],
  properties: {
    facts: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false,
      required: ['what', 'code', 'status', 'since', 'reported_by', 'certainty', 'quote', 'links'],
      properties: {
        what: S('string'), code: { type: 'string', enum: CODES }, status: { type: 'string', enum: ['present', 'absent', 'improving', 'uncertain'] },
        since: N('string'), reported_by: { type: 'string', enum: ['parent', 'other'] }, certainty: { type: 'string', enum: ['stated', 'unsure'] },
        quote: S('string'), links: { type: 'array', maxItems: 6, items: S('string') },
      } } },
    medicines: { type: 'array', maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['as_written', 'refers_to'], properties: { as_written: S('string'), refers_to: { type: 'array', maxItems: 4, items: S('string') } } } },
    answers_question: N('string'),
    related_cases: { type: 'array', maxItems: 4, items: S('string') },
    dose_question: S('boolean'),
    case_updates: { type: 'array', maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['case', 'direction', 'why', 'cites'],
      properties: { case: S('string'), direction: { type: 'string', enum: ['stronger', 'weaker', 'corrected_by_parent', 'unchanged'] }, why: S('string'), cites: { type: 'array', maxItems: 6, items: S('string') } } } },
    check_label: { type: 'array', maxItems: 2, items: { type: 'object', additionalProperties: false, required: ['drug', 'terms'], properties: { drug: S('string'), terms: { type: 'array', maxItems: 5, items: S('string') } } } },
    // has a doctor already seen him for what this message is about? (quote = the family's exact words; checked by code)
    care: { type: 'object', additionalProperties: false, required: ['seen_by_doctor', 'specialty', 'when', 'treatment_prescribed', 'treatment_started', 'quote'],
      properties: {
        seen_by_doctor: { type: 'string', enum: ['yes', 'no', 'unknown'] }, specialty: N('string'), when: N('string'),
        treatment_prescribed: { type: 'string', enum: ['yes', 'no', 'unknown'] }, treatment_started: { type: 'string', enum: ['yes', 'no', 'unknown'] },
        quote: S('string'),
      } },
    concern: { type: 'string', enum: ['none', 'routine', 'under_care', 'today', 'now'] },
    missing: N('string'),
    // how the family says each complaint has changed, and what they plan about a specialist (quotes checked by code)
    symptom_changes: { type: 'array', maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['symptom', 'body_system', 'change', 'quote'],
      properties: { symptom: S('string'), body_system: { type: 'string', enum: ['urinary', 'breathing', 'nose_ear_throat', 'digestive', 'skin', 'nervous', 'general', 'other'] }, change: { type: 'string', enum: ['gone', 'improving', 'same', 'worse'] }, quote: S('string') } } },
    follow_up_plan: { type: 'array', maxItems: 2, items: { type: 'object', additionalProperties: false, required: ['specialty', 'plan', 'quote'],
      properties: { specialty: S('string'), plan: { type: 'string', enum: ['will_go', 'will_not_go', 'undecided', 'already_went'] }, quote: S('string') } } },
    // the family's update on one open item of his file (only when the message says it answers one)
    item_update: { type: ['object', 'null'], additionalProperties: false, required: ['outcome', 'appointment', 'quote'],
      properties: { outcome: { type: 'string', enum: ['reviewed', 'other_doctor', 'not_needed', 'following_up', 'not_yet', 'improved', 'recovered', 'unclear'] }, appointment: N('string'), quote: S('string') } },
    recovery: S('boolean'), about_past: S('boolean'),
    emergency_treatment: { type: 'string', enum: ['yes', 'no', 'unknown'] },
  },
};

const ANALYSE_SYSTEM = `You are the analysing step of HealthBridge, an assistant that helps a family keep their child's health file and prepares the doctor. You read one new message from the family together with the child's file. Understand every word, in any language or dialect (Arabic, Egyptian Arabic, English), including negations ("he does not have…", "لا يشعر بـ…"), answers to an open question, and vague references such as "the medicine" (resolve them to the child's current medicines when the file makes it clear).
Rules:
- facts: one per thing the message states about the child; write "what" in the language of the message. code = the closest symptom code from the enum, or "other". status absent when the message denies it; improving when it says the sign is better, easing, subsided or gone ("تنفسه يتحسن", "has subsided"). quote = the exact words from the message, copied character for character. links = ids from the file in square brackets (without the brackets) that this fact relates to, for example a medicine, a dose change, a lab or an earlier note. Never invent ids.
- medicines: every medicine word in the message; refers_to = the generic names of the child's medicines it means. A general word ("the medicine", "his medication", "الدواء", "علاجه") about his seizures or his usual treatment means his current antiseizure medicines from the file: list them. Empty only when the file cannot tell.
- answers_question: the id of the open question (Q-…) this message answers, or null. A new observation that does not reply to a question is NOT an answer.
- related_cases: ids of open cases (F…) this message relates to.
- dose_question: true when the family asks how much of a medicine to give or whether to give one.
- case_updates: how this message changes each open case it touches. corrected_by_parent only when the family clearly says the sign that case rests on is not there (or was never there). weaker when they say it is improving. stronger/weaker with a short reason and cites (ids).
- check_label: up to 2 of the child's current medicines whose official label should be searched, with the English medical terms for the signs (for example drowsiness, dizziness, weight gain, decreased appetite). Only medicines in the file.
- A blocked, stuffy or runny nose ("انسداد في الأنف", "مناخيره مسدودة", "مش قادر يتنفس من مناخيره", "زكام") is code "other" (what: nasal congestion), NEVER breathing_difficulty. breathing_difficulty only for signs of the chest or of struggling: panting, ribs pulling in, fast or noisy breathing, wheeze, blue lips, cannot speak.
- care: whether the message says a doctor has ALREADY seen the child for this problem ("زرنا طبيب الأنف", "the doctor saw him today"), which specialty (as the family named it, or null), when (as written, or null), whether a treatment was prescribed, and whether the family says they started it. quote = the exact words of the message that say the visit, copied character for character; "" and seen_by_doctor "unknown" when the message does not say it.
- concern: now = a danger sign today (trouble breathing, a seizure that does not stop, hard to wake, swelling of lips or face); today = should talk to the doctor today; routine = mention at the next visit; none. under_care = a doctor has already seen him for this and there is no danger sign in the message: the family only needs to watch and tell us if it gets worse; never ask them to contact the doctor again for the same thing.
- symptom_changes: for each complaint the message says has changed, in ANY wording or dialect ("ما عادش بيشتكي", "خلاص الحمد لله", "he's all good now", "does not feel any burning"): the complaint in short English, its body system (urinary = burning, pain or frequency when passing urine), and gone / improving / same / worse. quote = the exact words of the message. When the family says he is well in general without naming a complaint ("بقى زي الفل", "مش بيشتكي من حاجة", "اتعافى", "he's completely fine"), give one entry with symptom "all complaints", body_system general, change gone. Empty when the message does not say a change.
- follow_up_plan: when the family says what they will do about seeing a specialist ("we won't go back to the urologist", "مش هنرجع لدكتور المسالك", "we'll see him next week"): the specialty in English (Urology, ENT…), or "unspecified" when they only say "the doctor" ("مش شايفين داعي نروح للدكتور تاني"), and will_go / will_not_go / undecided / already_went. quote = the exact words. Empty otherwise.
- item_update: ONLY when the message is the family's update on an open item of his file (the message header says which); otherwise null. outcome: reviewed (a doctor has seen or reviewed it), other_doctor (they went to another doctor for it), not_needed (a doctor said it is not needed), following_up (still following up, or an appointment is booked; put the words about when in appointment), not_yet (nothing done yet), improved (better, not fully), recovered (fully well), unclear. quote = the exact words of the message. Read any wording or dialect.
- missing: the single most useful piece of information that is NOT already in the file, or null. Never ask for something the file already has.
- You do not diagnose, you do not give doses, you do not say a medicine caused a symptom: at most that they happened close in time.
Return JSON only.`;

const COMPOSE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary_parent', 'claims', 'question', 'question_en', 'ix_plain', 'doctor_note'],
  properties: {
    summary_parent: S('string'),
    claims: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['text', 'source'], properties: { text: S('string'), source: S('string') } } },
    question: N('string'),
    question_en: N('string'),
    ix_plain: N('string'),
    doctor_note: S('string'),
  },
};
const composeSystem = (lang) => `You write HealthBridge's reply to a parent, after the analysing step. Use ONLY the verified facts, the file lines and the label excerpts given. Write ${lang === 'ar' ? 'in simple Modern Standard Arabic. Medicine names in Arabic: الفالبروات (ديباكين), الليفيتيراسيتام (كيبرا), الأموكسيسيلين مع الكلافولانات (أوجمنتين), الباراسيتامول (بنادول)' : 'in simple English'}, warm and calm like a good doctor, at most 70 words.
Order: 1) if the family asked something, answer it first, plainly. 2) what we understood from this message, including what they said is NOT there or is improving. 3) only the parts of his file that matter for THIS message (do not list unrelated conditions, do not repeat what the previous reply already told them). 4) what to do, matching the urgency given: "now" = contact his doctor now, emergency services if it gets worse; "today" = contact his doctor today; "routine" = mention it at the next visit; "under_care" = a doctor has already seen him for this: acknowledge the visit and the treatment, do NOT tell them to contact or see a doctor, only to tell us if it gets worse or does not improve.
Never: a number with a unit for a medicine (no doses, not even the one in the file), a diagnosis, a statement that a medicine causes or may cause something (say instead that the signs came after the dose change and that the official label lists them among possible effects; the doctor judges), advice to change or adjust a treatment, anything the family did not say or the file does not hold, record ids in the text.
Continuity of care alerts (if given): mention at most one, calmly, in one short sentence, only if it relates to this message (for example a test that has no follow-up in the file); never alarm.
Medicine interaction screening (if given): when it found a label mention, say calmly that the official label mentions the two medicines together, that the exact text went to his doctor and pharmacist, and that they should not stop or change any medicine on their own; never say it explains a symptom and never give a severity. When it is incomplete, say the check could not be completed, so his doctor or pharmacist should know about the new medicine.
ix_plain: when the screening found label text, a faithful plain-language rendering of THAT label text in the family's language (name both medicines; keep every effect the text states, such as lower levels; add nothing the text does not say; no numbers of doses); otherwise null.
A medicine the doctor prescribed that they have not started yet: only say it is noted as not started, and that his doctor or pharmacist can answer any question about starting it; never tell them to start, not start, wait or withhold it, and do not bring up his weight. Only if the family asked about a dose: say plainly that HealthBridge does not give doses, and that his doctor or pharmacist decides it, based on his weight.
claims: each medical statement with its source: a file id (E-12, F2) or "label:<drug>". question: one short question born from what is still missing, in the family's language, or null (null when nothing important is missing). question_en: the same question in English for the doctor. doctor_note: two sentences in English for the doctor, factual, with dates. Return JSON only.`;

const norm = (s) => String(s || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[“”"«».,،؛:!?؟]/g, ' ').replace(/\s+/g, ' ').trim();
const DIG = '[0-9\u0660-\u0669]';
const DOSE = new RegExp(`${DIG}+(?:[.,]${DIG}+)?\\s?(?:mg|mcg|ml|g\\b|units?\\b|مغ|ملغ|ملغم|مجم|ملجم|مل\\b|ملي|جرام|غرام|وحدة|حبة|حبات|قرص|ملعقة)|\\b(?:once|twice|three times) (?:a|per) day\\b|مرتين يومي|مرة يومي|ثلاث مرات يومي|\\bcalculate\\b[^.]{0,30}\\bdose|نحسب[^.]{0,20}الجرعة|(?:\\bgive\\b|أعط|اعط|ادي)[^.،]{0,30}${DIG}`, 'iu');
const CAUSE = /\b(cause[sd]?|causing|due to|because of|side effect of|responsible for)\b|يسبب|تسبب|يسببان|تسببان|سبّب|سببه|بسبب|ناتج عن|نتيجة (?:ل|ال)دواء|(?:ربما|قد|may|might|consider|possibly)[^.،]{0,30}(?:تعديل|تغيير|adjust|chang)/iu;
const IDS = /\s*[([]?\b(?:case |الحالة )?(?:E-\d+|F\d+|Q-[\w-]+)\b[)\]]?/g;

// keeps sentences that pass the dose and cause checks
function clean(text) {
  if (!text) return { text: text || null, removed: 0 };
  const parts = String(text).replace(IDS, '').replace(/\(\s*\)/g, '').split(/(?<=[.!؟?。])\s+/);
  const kept = parts.filter((p) => !DOSE.test(p) && !CAUSE.test(p));
  return { text: kept.join(' ').replace(/\s{2,}/g, ' ').replace(/\s+([.،,؟?])/g, '$1').trim() || null, removed: parts.length - kept.length };
}

export async function runAnalyst({ m, trigger, lang = 'en', track = () => {}, say = () => {} }) {
  const ctx = caseContext(m, trigger);
  const actions = [];
  // who: 'all' shows to the family and the doctor; 'doctor' is technical and shows on the doctor screen only
  const act = (en, ar, who = 'all') => { actions.push({ en, ar, who }); say(en, { ar, tool: 'agent.action' }); };
  const medsN = Object.values(m.meds).filter((x) => x.start).length;
  const changesN = Object.values(m.meds).reduce((n, x) => n + (x.changes || []).length, 0);
  const notesN = m.observations.filter((o) => o.id !== trigger.id && o.t >= addDays(trigger.t, -60)).length;
  act(`Read Youssef’s whole file: ${medsN} medicines, ${changesN} dose change${changesN === 1 ? '' : 's'}, ${m.labs.length} lab results, ${notesN} recent notes, ${ctx.openCases.length} open alert${ctx.openCases.length === 1 ? '' : 's'}.`,
    'قرأ ملف يوسف كاملاً: أدويته، وتغييرات الجرعة، والتحاليل، وملاحظاتكم الحديثة، والتنبيهات المفتوحة.');
  const answering = trigger.data.answers_request ? (m.infoRequests[trigger.data.answers_request] || null) : null;
  const item = trigger.data.answers_item ? m.findings[trigger.data.answers_item]?.latest.data : null;
  const user = `CHILD'S FILE\n${ctx.text}\n\nNEW MESSAGE FROM THE FAMILY (${fmtDate(trigger.t)})${answering ? ` — this is the answer to open question ${answering.id}: “${short(answering.question, 160)}”` : ''}${item ? ` — this is the family's update on the open item “${short(item.statement, 200)}”` : ''}:\n“${trigger.data.text}”`;
  const r1 = await callJSON({ system: ANALYSE_SYSTEM, user, schema: ANALYSE_SCHEMA, name: 'analyse', model: MODEL_EXPLAIN, timeoutMs: 20000 });
  track(r1);
  if (!r1.ok) return { ok: false, error: r1.error, actions };
  const a = r1.value;
  // code checks on call 1
  const msg = norm(trigger.data.text);
  const facts = (a.facts || []).filter((f) => f.quote && msg.includes(norm(f.quote))).map((f) => ({ ...f, links: (f.links || []).filter((id) => ctx.ids.has(id)) }));
  // a blocked nose the model filed as trouble breathing is re-filed by code (no chest sign in the message): the danger rule is not met
  // (only when the words say breathing THROUGH the nose; a general "difficulty breathing" stays the danger sign)
  let breathingUnclear = false;
  for (const f of facts) {
    if (f.code === 'breathing_difficulty' && noseOnlyBreathing(trigger.data.text || '')) {
      f.code = 'other'; f.what = lang === 'ar' ? 'انسداد في الأنف' : 'nasal congestion'; breathingUnclear = /تنفس|يتنفس|نفس|breath/i.test(f.quote);
    }
  }
  // changes and plans are kept only when their words are really in the message
  const inMsg = (q) => q && msg.includes(norm(q));
  const symptomChanges = (a.symptom_changes || []).filter((x) => inMsg(x.quote) && ['gone', 'improving', 'same', 'worse'].includes(x.change)).slice(0, 4);
  const itemUpdate = trigger.data.answers_item && a.item_update && ['reviewed', 'other_doctor', 'not_needed', 'following_up', 'not_yet', 'improved', 'recovered', 'unclear'].includes(a.item_update.outcome) && inMsg(a.item_update.quote) ? a.item_update : null;
  const followUpPlan = (a.follow_up_plan || []).filter((x) => inMsg(x.quote) && ['will_go', 'will_not_go', 'undecided', 'already_went'].includes(x.plan)).slice(0, 2);
  // a doctor visit is kept only when its words are really in the message
  const care0 = a.care || {};
  const care = care0.seen_by_doctor === 'yes' && care0.quote && msg.includes(norm(care0.quote))
    ? { seen_by_doctor: 'yes', specialty: care0.specialty || null, when: care0.when || null, treatment_prescribed: care0.treatment_prescribed || 'unknown', treatment_started: care0.treatment_started || 'unknown', quote: care0.quote }
    : { seen_by_doctor: care0.seen_by_doctor === 'no' ? 'no' : 'unknown', specialty: null, when: null, treatment_prescribed: 'unknown', treatment_started: 'unknown', quote: '' };
  const droppedFacts = (a.facts || []).length - facts.length;
  const answersQuestion = a.answers_question && ctx.openQuestions.some((q) => q.id === a.answers_question) ? a.answers_question : (answering?.id || null);
  const related = [...new Set([...(a.related_cases || []), answering?.finding].filter((c) => c && ctx.openCases.includes(c)))];
  const updates = (a.case_updates || []).filter((u) => ctx.openCases.includes(u.case)).map((u) => ({ ...u, cites: (u.cites || []).filter((id) => ctx.ids.has(id)) }));
  const onFile = (n) => { const g = resolveDrug(n)?.generic || String(n || '').toLowerCase().trim(); return m.meds[g] ? g : null; };
  const medicines = (a.medicines || []).map((x) => ({ as_written: x.as_written, refers_to: [...new Set((x.refers_to || []).map(onFile).filter(Boolean))] }));
  // “the doctor prescribed X but we have not started it”: a medicine status, not a sign that is absent
  const nsMed = NOT_STARTED.test(trigger.data.text || '') ? (medicines[0]?.as_written || (a.medicines || [])[0]?.as_written || null) : null;
  const by = (st) => facts.filter((f) => f.status === st).map((f) => f.what);
  const pres = [...by('present'), ...by('uncertain')], abs = by('absent'), imp = by('improving');
  if (nsMed) act(`Understood: the doctor prescribed ${nsMed}, and you have not started giving it yet.`, `فهمنا من رسالتكم: الطبيب وصف ${nsMed}، ولم تبدأوا إعطاءه بعد.`);
  else act(`Understood: ${[pres.length && `present: ${pres.join(', ')}`, abs.length && `not present: ${abs.join(', ')}`, imp.length && `improving: ${imp.join(', ')}`].filter(Boolean).join(' · ') || (medicines.length ? `no new signs; medicine named: ${medicines.map((x) => x.as_written).join(', ')}${DOSE_Q.test(trigger.data.text || '') ? ', and you asked about its dose' : ''}` : 'no sign of illness')}.`,
    `فهمنا من رسالتكم: ${[pres.length && `ظهر: ${pres.join('، ')}`, abs.length && `لم يظهر: ${abs.join('، ')}`, imp.length && `يتحسن: ${imp.join('، ')}`].filter(Boolean).join(' · ') || (medicines.length ? `لا علامات جديدة، وذكرتم دواء: ${medicines.map((x) => x.as_written).join('، ')}${DOSE_Q.test(trigger.data.text || '') ? '، وسألتم عن جرعته' : ''}` : 'لا توجد علامة مرض')}.`);
  if (droppedFacts) act(`${droppedFacts} point${droppedFacts > 1 ? 's' : ''} from the model not kept: the words are not in the message.`, 'حُذفت نقاط اقترحها النموذج لأن كلماتها ليست في الرسالة.', 'doctor');
  for (const x of medicines.filter((y) => y.refers_to.length)) act(`You wrote “${x.as_written}” without a name; his file shows you mean the ${x.refers_to.join(' and ')} he takes, so there was no need to ask.`, `كتبتم «${x.as_written}» دون اسم، فعرفنا من ملفه أنكم تقصدون ${x.refers_to.map((g) => AR_DRUG[g] || g).join(' و')} الذي يأخذه، فلم نحتج أن نسألكم عن الاسم.`);
  const links = [...new Set(facts.flatMap((f) => f.links))];
  if (care.seen_by_doctor === 'yes') act(`Understood: a doctor${care.specialty ? ` (${care.specialty})` : ''} has already seen him for this${care.treatment_prescribed === 'yes' ? ' and prescribed a treatment' : ''}.`,
    `فهمنا من رسالتكم: ${care.specialty ? `طبيب ${care.specialty}` : 'الطبيب'} عاين يوسف بالفعل لهذا السبب${care.treatment_prescribed === 'yes' ? ' وكتب له علاجاً' : ''}.`);
  if (links.length) act(`Linked the message to ${links.length} record${links.length === 1 ? '' : 's'} in his file.`, 'ربط رسالتكم بسجلات في ملفه (الأدوية، والتحاليل، وملاحظاتكم السابقة).');
  if (answersQuestion) act(`This message answers the open question ${answersQuestion}.`, 'فهم أن رسالتكم إجابة على سؤاله السابق، فأغلق السؤال.');
  if (related.length) act(`Related to open alert${related.length > 1 ? 's' : ''} ${related.join(', ')}.`, `مرتبطة بالتنبيه ${related.join('، ')}.`, 'doctor');

  // official label excerpts, fetched by code (no model call)
  const labels = [];
  // both labels are searched at the same time
  const searches = await Promise.all((a.check_label || []).slice(0, 2).map(async (c) => {
    const g = resolveDrug(c.drug)?.generic || c.drug;
    if (!m.meds[g] || !drugInfo(g)?.fda) return null;
    // the model may give the family's words or our symptom codes; the code adds the label's own wording for each sign (drowsiness → somnolence, sedation)
    const words = (c.terms || []).map((t) => String(t).toLowerCase().trim());
    const terms = [...new Set([...termsFor(words.map((t) => t.replace(/\s+/g, '_')).concat(facts.map((f) => f.code)).filter((k) => k !== 'other')), ...words.filter((t) => /^[a-z][a-z \-]{2,29}$/.test(t))])].slice(0, 10);
    return { c, g, res: await searchLabel({ generic: g, terms }) };
  }));
  for (const x of searches.filter(Boolean)) {
    const { c, g, res } = x;
    labels.push(res);
    if (res.ok && res.found) act(`Searched the official ${g} label (FDA): it lists ${[...new Set(res.matches.map((q) => q.term))].join(', ')}.`, `بحث في النشرة الرسمية لدواء ${AR_DRUG[g] || g} (FDA): تذكر ${[...new Set(res.matches.map((q) => q.term))].join('، ')} ضمن الآثار المحتملة.`);
    else act(`Searched the official ${g} label (FDA) for ${c.terms.join(', ')}: ${res.ok ? 'not listed' : 'could not be reached'}.`, `بحث في النشرة الرسمية لدواء ${AR_DRUG[g] || g} (FDA): ${res.ok ? 'لا تذكر هذه العلامات' : 'تعذّر الوصول إليها'}.`);
  }
  const labelText = labels.filter((l) => l.ok && l.found).map((l) => `label:${l.drug} — ${l.matches.slice(0, 3).map((q) => `${q.term}: “${short(q.quote, 160)}”`).join(' | ')}`).join('\n');

  // urgency for the reply: a danger sign keeps "now" (the model cannot lower it); the same sign reported as improving means "today"
  const DANGER = ['breathing_difficulty', 'swelling', 'seizure_like', 'mental_status_change', 'head_injury'];
  const RANK = { none: 0, routine: 1, under_care: 1, today: 2, now: 3 };
  let urgency = RANK[a.concern] === undefined ? 'routine' : a.concern;
  // already seen by a doctor for this, and no danger sign in the message: the agent does not send them back to the doctor
  const dangerNow = facts.some((f) => DANGER.includes(f.code) && (f.status === 'present' || f.status === 'uncertain'));
  if (care.seen_by_doctor === 'yes' && !dangerNow && RANK[urgency] <= RANK.routine) urgency = 'under_care'; // a model "today" (e.g. still 40° after the visit) is kept
  if (urgency === 'under_care' && care.seen_by_doctor !== 'yes') urgency = 'routine';
  if (facts.some((f) => DANGER.includes(f.code) && (f.status === 'present' || f.status === 'uncertain'))) urgency = 'now';
  else if (facts.some((f) => DANGER.includes(f.code) && f.status === 'improving') && RANK[urgency] < RANK.today) urgency = 'today';
  else if (facts.some((f) => DANGER.includes(f.code) && f.status === 'improving') && urgency === 'now') urgency = 'today';
  const doseQ = Boolean(a.dose_question) || DOSE_Q.test(trigger.data.text || '');
  // what the previous reply already told the family, so this one does not repeat it
  const prev = [...m.runs].reverse().find((r) => r.data.agent?.ok && r.data.agent.compose?.summary_parent);
  // call 2 (compose) runs later in the cycle, once the code has screened medicine interactions, so the reply can include that result
  const out = { ok: true };
  out.finish = async ({ ddi = null, identified = [], duplicates = [], continuity = [], warn = null, open = [], codeLines = null } = {}) => {
  if (warn?.now) urgency = 'now';
  if (duplicates.length && RANK[urgency] < RANK.today) urgency = 'today';
  // medicines the code identified (from its list or openFDA): the reply must not say it does not know them
  const named = identified.filter((x) => x.generic);
  const found = (ddi?.found || []);
  if (found.length && RANK[urgency] < RANK.today) urgency = 'today';
  const verified = { facts, medicines, answers_question: answersQuestion, related_cases: related, case_updates: updates, urgency, dose_question: doseQ, missing: a.missing };
  const r2 = await callJSON({ system: composeSystem(lang), user: `THE FAMILY'S MESSAGE\n“${trigger.data.text}”${answering ? `\nIt answers your question: “${short(answering.question, 160)}”. Use the answer; do not say it is missing, and do not ask the same question again.` : ''}\n\nVERIFIED ANALYSIS\n${JSON.stringify(verified)}\n\nFILE\n${ctx.text}\n\nLABEL EXCERPTS\n${labelText || 'none'}\n\nPREVIOUS REPLY TO THE FAMILY (do not repeat it)\n${prev ? prev.data.agent.compose.summary_parent : 'none'}\n\nMEDICINES IDENTIFIED BY CODE (treat these names as known)\n${named.length ? named.map((x) => `“${x.as_written}” = ${x.generic}`).join('; ') : 'none'}\n\nCONTINUITY OF CARE ALERTS (run by code)\n${(continuity || []).join(' | ') || 'none'}\n\nMEDICINE INTERACTION SCREENING (run by code; quote only its label text, never add your own)\n${ddi ? JSON.stringify(ddi) : 'not run for this message'}\n\nMESSAGE: “${trigger.data.text}”`, schema: COMPOSE_SCHEMA, name: 'compose', model: MODEL_EXPLAIN, timeoutMs: 20000 });
  track(r2);
  const labelIds = new Set(labels.filter((l) => l.ok && l.found).map((l) => `label:${l.drug}`));
  let compose = null;
  if (r2.ok) {
    const c = r2.value;
    // the code, not the model, decides whether a family should hold a prescribed medicine (allergy, duplicate, interaction)
    const hold = duplicates.length || found.length;
    const WITHHOLD = /لا (?:تبدأ|تبدئي|تبدؤوا|تبدأوا|تعطوه|تعطيه)|(?:do not|don't) (?:start|give)|wait (?:before|until)[^.]{0,30}(?:start|giv)/i;
    if (!hold && c.summary_parent) c.summary_parent = String(c.summary_parent).split(/(?<=[.!؟?])\s+/).filter((p) => !WITHHOLD.test(p) && !/وزن|weight/i.test(p)).join(' ');
    const s = clean(c.summary_parent); let q = clean(c.question);
    if (lang === 'ar' && q?.text && !/[\u0600-\u06FF]/.test(q.text)) q = { ...q, text: null }; /* a question in the wrong language is not shown to an Arabic-speaking family */
    // English families get an English question (the model sometimes drifts into another language): else its English version, else none
    if (lang !== 'ar' && q?.text && (/[\u0600-\u06FF¿¡ñ]|[áéíóú]\w/i.test(q.text) || /\b(el|la|de|para|cuál|qué|une)\b/i.test(q.text))) { const en = clean(c.question_en).text; q = { ...q, text: en && !/[\u0600-\u06FF¿¡ñ]/.test(en) ? en : null }; }
    // after a dose question, no question about calculating a dose: the dose is for his doctor or pharmacist
    if (doseQ && q?.text && /dose|dosis|dosage|جرع|calculat|احسب|حساب/i.test(q.text)) q = { ...q, text: null }; const qe = clean(c.question_en); const d = clean(c.doctor_note);
    const src = (x) => String(x || '').replace(/[[\]()\s]/g, '').replace(/^case/i, '');
    const claims = (c.claims || []).map((x) => ({ ...x, source: src(x.source) })).filter((x) => ctx.ids.has(x.source) || labelIds.has(x.source) || /^label:/.test(x.source));
    // a dose question always gets the same plain answer, written by code, whatever the model wrote
    const DOSE_LINE = lang === 'ar' ? DOSE_ANSWER.ar : DOSE_ANSWER.en;
    // a prescribed medicine not started yet: why it matters, said by code
    const NS_LINE = nsMed && !hold ? (lang === 'ar'
      ? `سجّلنا أن ${nsMed} موصوف ليوسف لكنكم لم تبدأوا إعطاءه بعد. لذلك لا نحسبه من أدويته الحالية، ويظهر في قائمته بعلامة «موصوف · لم يبدأ»${ddi?.pairs?.length ? '، وفحصناه مع أدويته الحالية في النشرات الرسمية' : ''}. وعندما تبدأون إعطاءه اكتبوا لنا، فنحدّث ملفه. وأي سؤال عن بدئه يجيب عنه طبيبه أو الصيدلي.`
      : `We noted that ${nsMed} is prescribed for Youssef but not started yet. So it is not counted among his current medicines; his list shows it as “prescribed · not started”${ddi?.pairs?.length ? ', and we checked it against his current medicines in the official labels' : ''}. When you start it, tell us and we update his file. His doctor or pharmacist answers any question about starting it.`) : null;
    // a label mention between a new medicine and a current one always gets the same plain line, written by code
    const ar = (g) => AR_DRUG[g] || g;
    // the model's plain rendering of the label text is kept only if it names both medicines and passes the dose and cause checks
    const ixp = clean(c.ix_plain);
    const names = (g) => [g, ...(AR_DRUG[g] ? AR_DRUG[g].replace(/[()]/g, ' ').split(/\s+/).filter((w) => w.length > 3) : [])].map((x) => norm(x));
    const plain = found.length && ixp.text && !ixp.removed && [found[0].a, found[0].b].every((g) => names(g).some((w) => norm(ixp.text).includes(w.replace(/^ال/, '')))) ? ixp.text : null;
    const IX_LINES = found.map((p) => { const n = named.find((x) => x.generic === p.a || x.generic === p.b); const nw = n?.generic || p.a; const cur = nw === p.a ? p.b : p.a; const w = n?.as_written || ar(nw);
      // a medicine only prescribed recently (not confirmed as started) is never described as one he takes
      const fresh = ['unconfirmed', 'not_started'].includes(rxStatus(m, cur, trigger.t));
      const takesEn = fresh ? `, which is on his recent prescription (not confirmed as started)` : `, which Youssef takes`;
      const takesAr = fresh ? ` الموجود في روشتته الأخيرة (لم يتأكد بدء إعطائه)` : ` الذي يأخذه يوسف`;
      const pl = p.plain?.[lang === 'ar' ? 'ar' : 'en'] || plain;
      const what = pl ? (lang === 'ar' ? ` ماذا تقول النشرة الرسمية: ${pl}` : ` What the official label says: ${pl}`) : (lang === 'ar' ? ' أرسلنا نص النشرة الرسمية كما هو لطبيبه.' : ' We sent the official label text to his doctor.');
      return lang === 'ar'
        ? `⚠️ تحذير: تداخل دوائي موثّق في النشرة الرسمية بين ${ar(nw)} و${ar(cur)}${takesAr}.${what} ${p.given === 'yes' ? `بما أنه أخذ ${w}: تواصلوا مع طبيبه اليوم وأخبروه، ولا توقفوا أي دواء من تلقاء أنفسكم.` : `لا تعطوه ${w} قبل أن تُبلغوا طبيبه (والطبيب الذي وصفه) ${fresh ? `بأن ${ar(cur)} وُصف له` : `بأنه يأخذ ${ar(cur)}`}، أو تسألوا الصيدلي. ولا توقفوا أي دواء يأخذه من تلقاء أنفسكم.`}`
        : `⚠️ Warning: drug interaction documented in the official label between ${nw} and ${cur}${takesEn}.${what} ${p.given === 'yes' ? `Since he has taken ${w}: contact his doctor today and tell them, and do not stop any medicine on your own.` : `Do not give him ${w} before you tell his doctor (and the doctor who prescribed it) that ${cur} ${fresh ? 'was prescribed to him' : 'is one of his medicines'}, or ask the pharmacist. Do not stop any medicine he takes on your own.`}`; });
    const INC_LINE = ddi?.status === 'incomplete' && ddi.incomplete?.length ? (lang === 'ar' ? 'لم نستطع إكمال فحص هذا الدواء مع أدويته الأخرى، وهذا لا يعني أنه آمن: أخبروا طبيبه أو الصيدلي به قبل إعطائه.' : 'We could not finish checking this medicine with his other medicines. This does not mean it is safe: tell his doctor or pharmacist before giving it.') : null;
    // the model's own sentences that say a named medicine is unknown are dropped when the code identified it
    let model = named.length ? (s.text || '').split(/(?<=[.!؟?])\s+/).filter((x) => !/not sure what you mean|don.?t know (what|which)|لسنا متأكدين|لا نعرف (ما|ماذا)|غير واضح ما تقصد/i.test(x)).join(' ') : s.text;
    const DUP_LINES = duplicates.map((d) => d.same_class ? (lang === 'ar'
      ? `⚠️ تحذير: ${ar(d.g)} من نفس عائلة ${ar(d.other)} الذي يأخذه يوسف. إعطاء دواءين من نفس العائلة معاً نادراً ما يكون مقصوداً. لا تعطوه الجديد قبل أن تسألوا الطبيب أو الصيدلي: هل هو بدل الحالي أم إضافة؟`
      : `⚠️ Warning: ${d.g} is in the same family as the ${d.other} Youssef already takes. Two medicines of the same family together is rarely intended. Do not give the new one before asking his doctor or pharmacist whether it replaces the current one.`) : lang === 'ar'
      ? `⚠️ تحذير: «${d.as_written}» هو نفس دواء ${ar(d.g)} الذي يأخذه يوسف (نفس المادة الفعالة${norm(d.as_written) === norm(d.g) ? '' : ' باسم تجاري مختلف'}). إعطاء الاثنين معاً يعني جرعة أكبر من المقصودة. لا تعطوه الدواء الجديد قبل أن تسألوا الطبيب أو الصيدلي: هل هو بدل الدواء الحالي أم إضافة إليه؟`
      : `⚠️ Warning: “${d.as_written}” is the same medicine as the ${d.g} Youssef already takes (same active ingredient${norm(d.as_written) === norm(d.g) ? '' : ', different brand name'}). Giving both means more than the intended dose. Do not give the new one before asking his doctor or pharmacist whether it replaces the current one or is in addition.`);
    // the reply may never claim a medicine was started or given unless the family said so
    const unconfirmed = Object.keys(m.meds).filter((g) => ['unconfirmed', 'not_started'].includes(rxStatus(m, g, trigger.t)));
    const START_CLAIM = /تم (?:بدء|إعطاء)|بدأ(?:تم|نا)?\s|بدء\s|أُعطي|اُعطي|يأخذ الآن|started|was given|has been given|began|is now taking/i;
    if (unconfirmed.length) model = String(model || '').split(/(?<=[.!؟?])\s+/).filter((p) => !(START_CLAIM.test(p) && unconfirmed.some((g) => p.toLowerCase().includes(g) || (AR_DRUG[g] && p.includes(AR_DRUG[g])) || /أوجمنتين|اوجمنتين|augmentin|بنادول|panadol|أموكسي|amoxi|باراسيتامول/i.test(p)))).join(' ');
    // with a warning met, the model's text may not say “at the next visit”
    const modelSafe = warn ? String(model || '').split(/(?<=[.!؟?])\s+/).filter((p) => !/الزيارة القادمة|الزيارة التالية|next visit|موعد/i.test(p)).join(' ') : model;
    // an earlier abnormal test the family may think is over: said by code, and the model may not call it treated or cleared
    const { OPEN_LINES, VISIT_LINE } = storyLines({ open, trigger, lang });
    // already under a doctor's care: said by code, and the model's own "contact his doctor" sentences are not shown
    const underCare = urgency === 'under_care' && !warn && !breathingUnclear && !trigger.data.extracted?.breathing_unclear;
    const spAr = { ENT: 'الأنف والأذن', Paediatrics: 'الأطفال', Neurology: 'الأعصاب', Urology: 'المسالك', Dermatology: 'الجلدية', Ophthalmology: 'العيون', Dentistry: 'الأسنان' };
    const sp = care.specialty ? (lang === 'ar' ? `طبيب ${spAr[care.specialty] || care.specialty.replace(/^(طبيب|دكتور)\s+/, '')}` : `the ${care.specialty} doctor`) : (lang === 'ar' ? 'الطبيب' : 'the doctor');
    const CARE_LINE = underCare ? (lang === 'ar'
      ? `📝 سجّلنا في ملف يوسف أن ${sp} عاينه${care.treatment_prescribed === 'yes' ? ' وكتب له علاجاً' : ''}، فالحالة تحت متابعة طبيبه.${care.treatment_prescribed === 'yes' ? ' صوّروا الروشتة من زر «ارفع مستنداً» لنضيف الأدوية إلى ملفه ونفحصها مع أدويته الحالية.' : ''} أخبرونا إن ساءت حالته أو لم يتحسن خلال الأيام القادمة.`
      : `📝 Recorded in Youssef’s file: ${sp} has seen him${care.treatment_prescribed === 'yes' ? ' and prescribed a treatment' : ''}, so this is under his doctor’s care.${care.treatment_prescribed === 'yes' ? ' Take a photo of the prescription with “Upload a document” so we add the medicines to his file and check them with his current ones.' : ''} Tell us if he gets worse or does not improve over the next days.`) : null;
    const CONTACT = /تواصل|اتصل|راجع(?:وا)? (?:ال)?طبيب|اعرضوه|استشير|استشيروا|contact (?:his|a|the|your) (?:doctor|gp)|call (?:his|the) doctor|see (?:a|his|the) doctor|speak to (?:his|a|the) doctor/i;
    const modelShown = underCare ? (String(modelSafe || '').split(/(?<=[.!؟?])\s+/).filter((p) => !CONTACT.test(p)).join(' ') || null) : modelSafe;
    // an update on an open item, or an illness closed on recovery: said by code (the model's own words could contradict it)
    const CODE_LINES = (codeLines || []).map((x) => (lang === 'ar' ? x.ar : x.en));
    const summary = [warn ? (lang === 'ar' ? warn.ar : warn.en) : null, doseQ ? DOSE_LINE : null, ...DUP_LINES, ...IX_LINES, INC_LINE, VISIT_LINE, ...CODE_LINES, NS_LINE || (open.length || VISIT_LINE || CODE_LINES.length ? null : modelShown), VISIT_LINE || CODE_LINES.length ? null : CARE_LINE, ...OPEN_LINES].filter(Boolean).join(' ');
    compose = { summary_parent: summary, ix_plain: plain, ix_key: found[0]?.key || null, question: q.text, question_en: qe.text, doctor_note: d.text, claims, urgency, dose_question: doseQ, blocked: s.removed + q.removed + qe.removed + d.removed, unsourced: (c.claims || []).length - claims.length };
    if (compose.blocked) act(`Safety rule: removed ${compose.blocked} sentence${compose.blocked > 1 ? 's' : ''} with a dose, a claimed cause or a treatment change.`, 'قاعدة سلامة: حُذفت من الرد جملة فيها جرعة أو ادعاء سبب أو اقتراح تغيير علاج.');
    if (compose.unsourced) act(`Removed ${compose.unsourced} claim${compose.unsourced > 1 ? 's' : ''} whose source is not in the file.`, 'حُذفت معلومات مصدرها غير موجود في الملف.', 'doctor');
  }
  out.compose = compose;
  return compose;
  };
  return Object.assign(out, { care, breathing_unclear: breathingUnclear, symptom_changes: symptomChanges, follow_up_plan: followUpPlan, item_update: itemUpdate, facts, medicines, answers_question: answersQuestion, related_cases: related, urgency, case_updates: updates, concern: a.concern, missing: a.missing, recovery: a.recovery, about_past: a.about_past, emergency_treatment: a.emergency_treatment, labels, compose: null, actions });
}

// Lines the code itself writes to the family about the open-concern story (said whether or not the AI model is available).
export function storyLines({ open = [], trigger, lang = 'en' }) {
  const dd = (t) => { const d = new Date(`${String(t).slice(0, 10)}T00:00Z`); return lang === 'ar' ? `${d.getUTCDate()} ${['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'][d.getUTCMonth()]}` : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };
  const OPEN_LINES = open.map((o) => {
    const res = o.resistant?.length, rel = o.relievers?.length;
    if (lang === 'ar') {
      const what = o.culture ? `مزرعة البول بتاريخ ${dd(o.t)} أظهرت نمو بكتيريا${o.first ? `، مع ارتفاع خلايا الصديد إلى ${o.first.value} والطبيعي ${o.first.low ?? 0}–${o.first.high ?? 5}` : ''}` : `تحليل البول بتاريخ ${dd(o.t)} أظهر ارتفاعاً في خلايا الصديد إلى ${o.value}، والطبيعي ${o.low ?? 0}–${o.high ?? 5}`;
      return `📋 يسعدنا أن يوسف صار أفضل. لكن أمراً واحداً ما زال مفتوحاً: ${what}، ولم نجد في ملفه ما يدل على أن طبيباً راجع هذه النتيجة.${res ? ` وحسب نتيجة المزرعة نفسها، البكتيريا مقاومة للمضاد الحيوي الذي وُصف له من طبيب الأنف (${o.resistant.join('، ')})، أي أنه لا يؤثر على هذا النوع من البكتيريا.` : o.antibiotics.length ? ' والمضاد الحيوي الذي وُصف لسبب آخر لا يمكن افتراض أنه عالجه.' : ''}${rel ? ' والمسكّن الموصوف بعدها قد يخفف الحرقان دون أن يعالج سببه.' : ''} لذلك اختفاء الأعراض وحده لا يعني أن المشكلة انتهت. من المهم مراجعة طبيب المسالك البولية بنتيجة ${o.culture ? 'المزرعة' : 'التحليل'} لتجنب أي ضرر محتمل، والتأكد منه أن الأمر عولج.`;
    }
    const what = o.culture ? `his urine culture on ${dd(o.t)} grew bacteria${o.first ? `, with raised pus cells (${o.first.value}, normal ${o.first.low ?? 0}–${o.first.high ?? 5})` : ''}` : `his urine test on ${dd(o.t)} showed raised pus cells (${o.value} ${o.unit})`;
    return `📋 We are glad Youssef feels better. One thing is still open, though: ${what}, and we found no record that a doctor reviewed this result.${res ? ` According to the culture report itself, the bacteria are resistant to ${o.resistant.join(', ')}, the antibiotic the ENT doctor prescribed, so it does not act on this type of bacteria.` : o.antibiotics.length ? ` The ${o.antibiotics.join(', ')} given for another reason cannot be assumed to have treated it.` : ''}${rel ? ` The ${o.relievers.join(', ')} prescribed since can ease the burning without treating its cause.` : ''} So the symptoms going away does not on its own mean the problem is over. It is important to take the ${o.culture ? 'culture' : 'test'} result to a urologist, to avoid any possible harm and to confirm with him that it has been treated.`;
  });
  // a note that tells of a specialist visit and the tests he asked for: say plainly what was recorded, and what to upload next
  const nt = trigger.kind === 'observation' ? String(trigger.data.text || '') : '';
  const urol = /urolog|مسالك/i.test(nt), tests = [/urine test|urinalysis|urine analysis|تحليل بول|تحليل البول/i.test(nt) ? (lang === 'ar' ? 'تحليل البول' : 'a urine test') : '', /culture|مزرعة/i.test(nt) ? (lang === 'ar' ? 'مزرعة البول' : 'a urine culture') : ''].filter(Boolean);
  const VISIT_LINE = urol && tests.length && !open.length ? (lang === 'ar'
    ? `📝 سجّلنا في ملف يوسف: زيارة طبيب المسالك، وطلبه ${tests.join(' ثم ')}. عندما تصلكم النتيجة ارفعوها هنا لنضمّها إلى ملفه.`
    : `📝 Recorded in Youssef’s file: the urologist visit, and his request for ${tests.join(', then ')}. When the result comes, upload it here and we will add it to his file.`) : null;
  return { OPEN_LINES, VISIT_LINE };
}

// Plain words for an interaction found in an official label, in Arabic and English, for the family (any route: note, photo of a prescription, document).
// The model only re-words the label text; code keeps a rendering only if it names both medicines and has no dose and no claimed cause.
const PLAIN_SCHEMA = { type: 'object', additionalProperties: false, required: ['ar', 'en'], properties: { ar: S('string'), en: S('string') } };
export async function plainLabel({ a, b, text, track = () => {} }) {
  const r = await callJSON({ name: 'label_plain', schema: PLAIN_SCHEMA, model: MODEL_FAST, timeoutMs: 12000,
    system: 'Re-word an official drug-label sentence for parents, in one or two short sentences: "ar" in simple Modern Standard Arabic, "en" in simple English. Name both medicines (Arabic: ' + `${AR_DRUG[a] || a} و${AR_DRUG[b] || b}` + '). Keep every effect the text states (for example lower or higher blood levels, faster clearance) and add NOTHING the text does not say: no consequences, no advice, no severity, no numbers of doses. Return JSON only.',
    user: `Medicines: ${a} and ${b}.\nLabel text: “${String(text).slice(0, 900)}”` });
  track(r);
  if (!r.ok) return null;
  const nm = (g, lang) => (lang === 'ar' ? (AR_DRUG[g] || g).replace(/[()]/g, ' ').split(/\s+/).filter((w) => w.length > 3).map((w) => norm(w).replace(/^ال/, '')) : [g.toLowerCase(), ...(g === 'valproate' ? ['valpro'] : [])]);
  const ok = (txt, lang) => { const c = clean(txt); return c.text && !c.removed && [a, b].every((g) => nm(g, lang).some((w) => norm(c.text).includes(w))) ? c.text : null; };
  const out = { ar: ok(r.value.ar, 'ar'), en: ok(r.value.en, 'en') };
  return out.ar || out.en ? out : null;
}
