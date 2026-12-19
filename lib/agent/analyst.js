// The agent's own understanding of a family message, in two model calls, each checked by code.
// Call 1 (analyse): reads the message with a compact view of the child's whole file and returns structured facts
//   (what · present/absent/uncertain · since · who · certainty · exact quote · linked record ids), which open case the
//   message answers, how open cases should change, which medicine labels to check, a concern level and what is missing.
// Code then: keeps a fact only if its quote is in the message; keeps only record ids that exist; fetches the official
//   label excerpts itself (no model call).
// Call 2 (compose): writes a plain summary for the family, one question born from what is missing, and a note for
//   the doctor. Code removes any sentence with a dose or a claimed cause, and any claim whose source is not real.
// The model proposes; the code verifies; the doctor decides. Safety rules still run beside this and set the floor.
import { callJSON, MODEL_EXPLAIN } from './llm.js';
import { SYMPTOMS } from './understand.js';
import { fmtDate } from './memory.js';
import { resolveDrug, drugInfo } from './knowledge.js';
import { searchLabel } from './labels.js';

const CODES = SYMPTOMS; // the safety rules read these codes; anything else is kept as free text with code "other"
const short = (s, n = 160) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

// A compact, id-tagged view of the file: enough to reason over, small enough for the free tier (about 1–1.5k tokens).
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
    lines.push(`Medicine ${tag(x.start)}: ${name}${x.dose ? ` ${x.dose}` : ''} · since ${fmtDate(x.start.t)}${(x.changes || []).map((c) => ` · dose change ${tag(c)} ${c.data.from} → ${c.data.to} on ${fmtDate(c.t)}`).join('')}`);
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
  required: ['facts', 'medicines', 'answers_case', 'case_updates', 'check_label', 'concern', 'missing', 'recovery', 'about_past', 'emergency_treatment'],
  properties: {
    facts: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false,
      required: ['what', 'code', 'status', 'since', 'reported_by', 'certainty', 'quote', 'links'],
      properties: {
        what: S('string'), code: { type: 'string', enum: CODES }, status: { type: 'string', enum: ['present', 'absent', 'uncertain'] },
        since: N('string'), reported_by: { type: 'string', enum: ['parent', 'other'] }, certainty: { type: 'string', enum: ['stated', 'unsure'] },
        quote: S('string'), links: { type: 'array', maxItems: 6, items: S('string') },
      } } },
    medicines: { type: 'array', maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['as_written', 'refers_to'], properties: { as_written: S('string'), refers_to: N('string') } } },
    answers_case: N('string'),
    case_updates: { type: 'array', maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['case', 'direction', 'why', 'cites'],
      properties: { case: S('string'), direction: { type: 'string', enum: ['stronger', 'weaker', 'corrected_by_parent', 'unchanged'] }, why: S('string'), cites: { type: 'array', maxItems: 6, items: S('string') } } } },
    check_label: { type: 'array', maxItems: 2, items: { type: 'object', additionalProperties: false, required: ['drug', 'terms'], properties: { drug: S('string'), terms: { type: 'array', maxItems: 5, items: S('string') } } } },
    concern: { type: 'string', enum: ['none', 'routine', 'today', 'now'] },
    missing: N('string'),
    recovery: S('boolean'), about_past: S('boolean'),
    emergency_treatment: { type: 'string', enum: ['yes', 'no', 'unknown'] },
  },
};

const ANALYSE_SYSTEM = `You are the analysing step of HealthBridge, an assistant that helps a family keep their child's health file and prepares the doctor. You read one new message from the family together with the child's file. Understand every word, in any language or dialect (Arabic, Egyptian Arabic, English), including negations ("he does not have…", "لا يشعر بـ…"), answers to an open question, and vague references such as "the medicine" (resolve them to the child's current medicines when the file makes it clear).
Rules:
- facts: one per thing the message states about the child. code = the closest symptom code from the enum, or "other". status absent when the message denies it. quote = the exact words from the message, copied character for character. links = ids from the file in square brackets (without the brackets) that this fact relates to, for example a medicine, a dose change, a lab or an earlier note. Never invent ids.
- medicines: every medicine word in the message; refers_to = the generic name of the child's medicine it means, or null.
- answers_case: the id of the open case this message answers (or that its open question belongs to), or null.
- case_updates: how this message changes each open case it touches. corrected_by_parent only when the family clearly says the sign that case rests on is not there. stronger/weaker with a short reason and cites (ids).
- check_label: up to 2 of the child's current medicines whose official label should be searched, with the English medical terms for the signs (for example drowsiness, dizziness, weight gain, decreased appetite). Only medicines in the file.
- concern: now = a danger sign today (trouble breathing, a seizure that does not stop, hard to wake, swelling of lips or face); today = should talk to the doctor today; routine = mention at the next visit; none.
- missing: the single most useful piece of information that is NOT already in the file, or null. Never ask for something the file already has.
- You do not diagnose, you do not give doses, you do not say a medicine caused a symptom: at most that they happened close in time.
Return JSON only.`;

const COMPOSE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary_parent', 'claims', 'question', 'doctor_note'],
  properties: {
    summary_parent: S('string'),
    claims: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['text', 'source'], properties: { text: S('string'), source: S('string') } } },
    question: N('string'),
    doctor_note: S('string'),
  },
};
const composeSystem = (lang) => `You write HealthBridge's reply to a parent, after the analysing step. Use ONLY the verified facts, the file lines and the label excerpts given. Write ${lang === 'ar' ? 'in simple Modern Standard Arabic' : 'in simple English'}, warm and calm like a good doctor, at most 90 words: what we understood from their message (including what they said is NOT there), how it connects to his file (dates, medicines, tests), what the official label says if relevant, and what to do (talk to his doctor; for "now", contact the doctor now or emergency services). Never give a dose, never diagnose, never say a medicine caused something: say they happened close in time and the doctor will judge. claims: each medical statement you made, with its source: a file id (like E-12 or F2) or "label:<drug>". question: one short question born from what is missing (in the same language), or null. doctor_note: two sentences in English for the doctor, factual, with dates. Return JSON only.`;

const norm = (s) => String(s || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[“”"«».,،؛:!?؟]/g, ' ').replace(/\s+/g, ' ').trim();
const DOSE = /\b\d+(?:[.,]\d+)?\s?(?:mg|mcg|ml|g|kg|units?)\b|\d+(?:[.,]\d+)?\s?(?:مجم|ملجم|ملغ|مل|ملي|جرام|وحدة)|(?:\bgive\b|أعط|اعط|ادي)[^.،]{0,30}\d/iu;
const CAUSE = /\b(caused by|is causing|because of the medicine|due to (the )?(valproate|medicine))\b|بسبب الدواء|سببه الدواء|الدواء هو السبب|ناتج عن الدواء/iu;

// keeps sentences that pass the dose and cause checks
function clean(text) {
  if (!text) return { text: text || null, removed: 0 };
  const parts = String(text).split(/(?<=[.!؟?。])\s+/);
  const kept = parts.filter((p) => !DOSE.test(p) && !CAUSE.test(p));
  return { text: kept.join(' ').trim() || null, removed: parts.length - kept.length };
}

export async function runAnalyst({ m, trigger, lang = 'en', track = () => {}, say = () => {} }) {
  const ctx = caseContext(m, trigger);
  const actions = [];
  const act = (en, ar) => { actions.push({ en, ar }); say(en, { ar, tool: 'agent.action' }); };
  const medsN = Object.values(m.meds).filter((x) => x.start).length;
  const changesN = Object.values(m.meds).reduce((n, x) => n + (x.changes || []).length, 0);
  const notesN = m.observations.filter((o) => o.id !== trigger.id && o.t >= addDays(trigger.t, -60)).length;
  act(`Read Youssef’s file: ${medsN} medicines, ${changesN} dose change${changesN === 1 ? '' : 's'}, ${m.labs.length} lab results, ${notesN} recent notes, ${ctx.openCases.length} open cases.`,
    `قرأ ملف يوسف: ${medsN} أدوية، و${changesN} تغيير جرعة، و${m.labs.length} نتائج تحاليل، و${notesN} ملاحظات حديثة، و${ctx.openCases.length} حالات مفتوحة.`);
  const answering = trigger.data.answers_request ? (m.infoRequests[trigger.data.answers_request] || null) : null;
  const user = `CHILD'S FILE\n${ctx.text}\n\nNEW MESSAGE FROM THE FAMILY (${fmtDate(trigger.t)})${answering ? ` — this is the answer to open question ${answering.id}: “${short(answering.question, 160)}”` : ''}:\n“${trigger.data.text}”`;
  const r1 = await callJSON({ system: ANALYSE_SYSTEM, user, schema: ANALYSE_SCHEMA, name: 'analyse', model: MODEL_EXPLAIN, timeoutMs: 20000 });
  track(r1);
  if (!r1.ok) return { ok: false, error: r1.error, actions };
  const a = r1.value;
  // code checks on call 1
  const msg = norm(trigger.data.text);
  const facts = (a.facts || []).filter((f) => f.quote && msg.includes(norm(f.quote))).map((f) => ({ ...f, links: (f.links || []).filter((id) => ctx.ids.has(id)) }));
  const droppedFacts = (a.facts || []).length - facts.length;
  const answersCase = a.answers_case && (ctx.openCases.includes(a.answers_case) || ctx.openQuestions.some((q) => q.id === a.answers_case)) ? a.answers_case : (answering?.finding || null);
  const updates = (a.case_updates || []).filter((u) => ctx.openCases.includes(u.case)).map((u) => ({ ...u, cites: (u.cites || []).filter((id) => ctx.ids.has(id)) }));
  const medicines = (a.medicines || []).map((x) => ({ as_written: x.as_written, refers_to: x.refers_to && m.meds[resolveDrug(x.refers_to)?.generic || x.refers_to] ? (resolveDrug(x.refers_to)?.generic || x.refers_to) : null }));
  const absent = facts.filter((f) => f.status === 'absent');
  act(`Understood ${facts.length} point${facts.length === 1 ? '' : 's'} in the message${absent.length ? ` (${absent.length} stated as not present: ${absent.map((f) => f.what).join(', ')})` : ''}${droppedFacts ? `; ${droppedFacts} not kept (its words are not in the message)` : ''}.`,
    `فهم ${facts.length} نقاط من الرسالة${absent.length ? ` (منها ${absent.length} منفية: ${absent.map((f) => f.what).join('، ')})` : ''}${droppedFacts ? `، وحذف ${droppedFacts} لأن كلماتها ليست في الرسالة` : ''}.`);
  for (const x of medicines.filter((y) => y.refers_to)) act(`“${x.as_written}” in the message means his ${x.refers_to}, from his file.`, `«${x.as_written}» في الرسالة تعني دواءه ${x.refers_to} الموجود في ملفه.`);
  const links = [...new Set(facts.flatMap((f) => f.links))];
  if (links.length) act(`Linked the message to ${links.length} record${links.length === 1 ? '' : 's'} in his file.`, `ربط الرسالة بـ${links.length} سجلات في ملفه.`);
  if (answersCase) act(`This message answers open case/question ${answersCase}.`, `هذه الرسالة إجابة على الحالة/السؤال ${answersCase}.`);

  // official label excerpts, fetched by code (no model call)
  const labels = [];
  for (const c of (a.check_label || []).slice(0, 2)) {
    const g = resolveDrug(c.drug)?.generic || c.drug;
    if (!m.meds[g] || !drugInfo(g)?.fda) continue;
    const res = await searchLabel({ generic: g, terms: (c.terms || []).slice(0, 5) });
    labels.push(res);
    if (res.ok && res.found) act(`Searched the official ${g} label (FDA): it lists ${[...new Set(res.matches.map((q) => q.term))].join(', ')}.`, `بحث في النشرة الرسمية لدواء ${g} (FDA): تذكر ${[...new Set(res.matches.map((q) => q.term))].join('، ')}.`);
    else act(`Searched the official ${g} label (FDA) for ${c.terms.join(', ')}: ${res.ok ? 'not listed' : 'could not be reached'}.`, `بحث في النشرة الرسمية لدواء ${g} (FDA) عن ${c.terms.join('، ')}: ${res.ok ? 'غير مذكورة' : 'تعذّر الوصول إليها'}.`);
  }
  const labelText = labels.filter((l) => l.ok && l.found).map((l) => `label:${l.drug} — ${l.matches.slice(0, 3).map((q) => `${q.term}: “${short(q.quote, 160)}”`).join(' | ')}`).join('\n');

  // call 2: compose
  const verified = { facts, medicines, answers_case: answersCase, case_updates: updates, concern: a.concern, missing: a.missing };
  const r2 = await callJSON({ system: composeSystem(lang), user: `VERIFIED ANALYSIS\n${JSON.stringify(verified)}\n\nFILE\n${ctx.text}\n\nLABEL EXCERPTS\n${labelText || 'none'}\n\nMESSAGE: “${trigger.data.text}”`, schema: COMPOSE_SCHEMA, name: 'compose', model: MODEL_EXPLAIN, timeoutMs: 20000 });
  track(r2);
  const labelIds = new Set(labels.filter((l) => l.ok && l.found).map((l) => `label:${l.drug}`));
  let compose = null;
  if (r2.ok) {
    const c = r2.value;
    const s = clean(c.summary_parent); const q = clean(c.question); const d = clean(c.doctor_note);
    const claims = (c.claims || []).filter((x) => ctx.ids.has(x.source) || labelIds.has(x.source));
    compose = { summary_parent: s.text, question: q.text, doctor_note: d.text, claims, blocked: s.removed + q.removed + d.removed, unsourced: (c.claims || []).length - claims.length };
    if (compose.blocked) act(`Safety rule: removed ${compose.blocked} sentence${compose.blocked > 1 ? 's' : ''} with a dose or a claimed cause.`, `قاعدة سلامة: حُذفت ${compose.blocked} جمل فيها جرعة أو ادعاء سبب.`);
    if (compose.unsourced) act(`Removed ${compose.unsourced} claim${compose.unsourced > 1 ? 's' : ''} without a real source.`, `حُذفت ${compose.unsourced} معلومات بلا مصدر حقيقي.`);
  }
  return { ok: true, facts, medicines, answers_case: answersCase, case_updates: updates, concern: a.concern, missing: a.missing, recovery: a.recovery, about_past: a.about_past, emergency_treatment: a.emergency_treatment, labels, compose, actions };
}
