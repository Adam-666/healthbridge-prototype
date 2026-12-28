// The agent cycle: UNDERSTAND → PLAN → ACT → REASSESS → ADAPT → EXPLAIN.
// Every emitted event is produced by the step that actually ran, with its real run time.
import { project, openWatch, latestReview, fmtDate, fmtMonth, gapText } from './memory.js';
import { understand } from './understand.js';
import { callJSON, llmAvailable, MODEL_FAST, MODEL_EXPLAIN } from './llm.js';
import { RULES, RULE_STATUS, resolveDrug, findDrugsInText, ALLERGY_TYPE, drugInfo, registerDrug, DOSE_Q, DOSE_ANSWER, NOT_STARTED } from './knowledge.js';
import { TOOLS, aiPlan, catalogFor } from './planner.js';
import { storyLines, runAnalyst, plainLabel, rxStatus } from './analyst.js';
import { findBrandCandidates } from './brands.js';
import { searchLabel, termsFor, lookupName, interactionCheck, prefetchLabels } from './labels.js';
import { checkConsistency, conflictFinding, docDate, timesPerDay } from './consistency.js';
import { parseRange, flagOf, withinDays } from './reader.js';
import { PATIENT } from './case.js';
import { identityCheck } from './identity.js';
import { scanText, documentText } from './guards.js';

const FIXED_ID = { allergy_conflict: 'F1', med_effect_pattern: 'F2' };
const DRUG_LABEL = (g) => g || 'the medicine';
const yearOf = (t) => t.slice(0, 4);
const canonTest = (name) => (/\balt\b|alanine\s*amino|s\.?\s?gpt/i.test(String(name)) ? 'ALT' : String(name).trim());
const DAY = 86400000;
const tms = (t) => new Date(t + 'Z').getTime();
// true when a question of this kind is still waiting for the parent
function openOfKind(m, kind) {
  return Object.values(m.infoRequests || {}).some((r) => !r.answered && r.kind === kind);
}

function gapShort(a, b) {
  if (tms(b) - tms(a) < 3600000) return 'under 1 hour';
  const h = Math.round((tms(b) - tms(a)) / 3600000);
  if (h < 48) return `${Math.max(h, 0)} hour${h === 1 ? '' : 's'}`;
  if (h < 60 * 24) return `${Math.round(h / 24)} days`;
  return gapText(a, b);
}
const ANTIBIOTIC_CLS = ['penicillin', 'macrolide', 'cephalosporin'];
const SYM = (s) => s.replace(/_/g, ' ').replace('mental status change', 'confusion').replace('seizure like', 'seizure-like episode').replace('reduced appetite', 'eating less');
const DOC_NAME = { prescription: 'prescription', lab_report: 'lab report', imaging_report: 'imaging report', other: 'document' };
// Arabic versions of the parent-visible messages are stored beside the English ones (field "ar"), so the interface can switch language at any time.
const SYM_AR = { 'nasal congestion': 'انسداد في الأنف', rash: 'طفح جلدي', itching: 'حكة', swelling: 'تورّم', wheeze: 'صفير في الصدر', drowsiness: 'نعاس', reduced_appetite: 'قلة الأكل', vomiting: 'قيء', diarrhea: 'إسهال', fever: 'حرارة', cough: 'كحة', seizure_like: 'نوبة تشبه التشنج', mental_status_change: 'تشوّش', headache: 'صداع', ear_pain: 'ألم في الأذن', breathing_difficulty: 'صعوبة في التنفس' };
const symAr = (x) => SYM_AR[x] || SYM(x);
const DOC_AR = { prescription: 'وصفة طبية', lab_report: 'تقرير تحليل', imaging_report: 'تقرير أشعة', other: 'مستند' };
const ACTION_AR = { accept: 'قبول التنبيه', dismiss: 'رفض التنبيه', review_later: 'المراجعة لاحقاً', need_info: 'طلب معلومات إضافية' };

// Re-check a parent-confirmed document: the parent may have edited names, values or ranges.
function reresolve(doc) {
  const medicines = (doc.medicines || []).filter((x) => x.name).map((x) => {
    const d = resolveDrug(x.name) || findDrugsInText(x.name)[0] || null;
    return { ...x, generic: d?.generic || null, cls: d?.cls || null };
  });
  const lab_tests = (doc.lab_tests || []).filter((x) => x.test && (x.value_text || x.value != null)).map((x) => {
    const value_text = String(x.value_text ?? x.value ?? '');
    const num = value_text.replace(/,/g, '.').match(/-?\d+(?:\.\d+)?/);
    const rg = parseRange(x.range_text || '');
    return { ...x, test_as_written: x.test, test: canonTest(x.test), value_text, value: num ? Number(num[0]) : null, range_low: rg?.low ?? null, range_high: rg?.high ?? null, flag: flagOf(x.flag_on_report) };
  });
  return { ...doc, medicines, lab_tests };
}

function labCompare(d) {
  const rng = d.range_text || (d.range_low != null || d.range_high != null ? `${d.range_low ?? ''}–${d.range_high ?? ''}` : '');
  if (d.value != null && (d.range_low != null || d.range_high != null)) {
    if (d.range_high != null && d.value > d.range_high) return { state: 'above', rng };
    if (d.range_low != null && d.value < d.range_low) return { state: 'below', rng };
    return { state: 'within', rng };
  }
  if (d.flag) return { state: d.flag, rng, byFlag: true };
  // a worded result printed exactly as its reference (e.g. “Negative” against “Negative”) is within it
  const w = (x) => String(x || '').trim().toLowerCase();
  if (d.value == null && w(d.value_text) && w(d.value_text) === w(d.range_text)) return { state: 'within', rng };
  return { state: 'unknown', rng };
}

// ---------- plan catalog ----------
const CATALOG = {
  allergies: { label: 'Check known allergies', reason: 'a new medicine was added' },
  meds: { label: 'Review active medicines', reason: 'check interactions' },
  obs_meds: { label: 'Search parent observations for this medicine', reason: 'notes may use a brand name' },
  dose: { label: 'Check that a current weight is on file', reason: 'children’s doses depend on weight; the dose itself is for his doctor or pharmacist' },
  labs_skip: { label: 'Review lab results', reason: 'no lab is affected by this event' },
  seizure_meds: { label: 'Check the new medicine against antiseizure medicines', reason: 'he takes two antiseizure medicines', optional: true },
  recent_notes: { label: 'Review recent parent notes for related symptoms', reason: 'recent notes may change the picture', optional: true },
  lab_range: { label: 'Compare the result with the range on its report', reason: 'ranges differ by lab and age' },
  link_awaiting: { label: 'Check which decisions were waiting for this result', reason: 'a review was waiting for this test' },
  warning: { label: 'Check warning criteria', reason: 'some symptoms need a clinician now' },
  link_obs: { label: 'Link the note to open findings', reason: 'parent notes are evidence' },
  med_timing: { label: 'Check timing against medicine changes', reason: 'symptoms after a dose change may be related' },
  illness: { label: 'Check for an active illness', reason: 'an illness can also explain symptoms' },
  answer: { label: 'Match the answer to the clinician’s question', reason: 'the clinician asked for this' },
  decision: { label: 'Record the decision and update next actions', reason: 'every decision is part of memory' },
  ask: { label: 'Send the clinician’s question to the parent', reason: 'information is missing' },
  unallergy: { label: 'Remove the allergy from the active record, as the clinician decided', reason: 'the clinician gave evidence that the recorded allergy is wrong' },
  fact: { label: 'Record the clinician-confirmed fact', reason: 'confirmed facts are kept apart from AI findings' },
  findings: { label: 'Review previous findings', reason: '' },
  doc_identity: { label: 'Check the document belongs to this child', reason: 'name, age and sex printed on it' },
  doc_store: { label: 'Store the confirmed items as records', reason: 'each item keeps its source' },
  imaging_note: { label: 'Add the imaging report to the history', reason: 'no prototype rule reads imaging' },
  mention_meds: { label: 'Identify medicines named in the note and check them against allergies', reason: 'a medicine given at home must be checked like a prescription' },
  reaction_screen: { label: 'Screen allergy-type symptoms against recently started medicines', reason: 'a rash or swelling soon after a new medicine can be a reaction' },
  ask_identify: { label: 'Ask the parent which medicine it was', reason: 'the name in the note is not specific enough to check' },
  out_of_scope: { label: 'Answer a request the agent cannot carry out', reason: 'booking visits and choosing a treatment are for the doctor or pharmacist' },
  clarify: { label: 'Ask the parent what the note means', reason: 'the note names no symptom or medicine the agent can read' },
  ask_parent: { label: 'Ask the parent a question', reason: '' },
  consistency: { label: 'Check the new information against the record for conflicts', reason: 'a disputed item must not silently replace a recorded fact' },
  ...Object.fromEntries(Object.entries(TOOLS).map(([id, t]) => [id, { label: t.label, reason: '' }])),
};

function item(id, extra = {}) {
  const origin = extra.origin || (extra.source === 'ai' ? 'ai' : 'mandatory');
  return { id: extra.uid || id, tool: id, label: extra.label || CATALOG[id].label, reason: extra.reason ?? CATALOG[id].reason, origin, source: origin === 'ai' ? 'ai' : 'rule', status: extra.status || 'pending', result: extra.result || null, added_at_ms: extra.added_at_ms ?? null, params: extra.params || null };
}

// ---------- evaluators (REASSESS) ----------
// allergy-type parent notes that came after a medicine was started (R-RXN-01)
function reactionNotes(m, since, generic) {
  return m.observations.filter((o) => {
    const ex = o.data.extracted || {};
    if (o.t <= since || o.data.answers || ex.recovery || ex.about_past) return false;
    if (tms(o.t) - tms(since) > 30 * DAY) return false;
    return (ex.symptoms || []).some((x) => ALLERGY_TYPE.includes(x)) && (!generic || true);
  });
}
const urgentSigns = (notes) => notes.some((o) => (o.data.extracted?.symptoms || []).some((x) => x === 'swelling' || x === 'wheeze'));
const symList = (o) => (o.data.extracted?.symptoms || []).filter((x) => ALLERGY_TYPE.includes(x)).map(SYM).join(' and ');

// true when the parent's note names the medicine itself (not only a class word such as "the antibiotic")
function namedInNote(note, generic) {
  const words = String(note.data.text || '').toLowerCase();
  const brands = { 'amoxicillin-clavulanate': ['amoxicillin', 'clavul', 'augmentin', 'اوجمنتين', 'أوجمنتين', 'اموكسيسيلين'] }[generic] || [generic];
  return brands.some((b) => words.includes(String(b).toLowerCase()));
}
// the symptoms a reply refers to: a parent's answer ("Depakine") carries no symptom, so the note it answers supplies them
function symptomSource(m, trigger, ex) {
  const id = /^Q-(.+)-(?:id|clarify)$/.exec(trigger.data?.answers_request || '')?.[1];
  const src = id ? m.observations.find((o) => o.id === id)?.data.extracted : null;
  if (!src) return ex || {};
  return { ...(ex || {}), symptoms: [...new Set([...(ex?.symptoms || []), ...(src.symptoms || [])])], other_symptoms: [...new Set([...(ex?.other_symptoms || []), ...(src.other_symptoms || [])])], about_past: Boolean(src.about_past) };
}
// the medicine as a note names it: a class word such as "the antibiotic" is only probable, and is marked to confirm
const PLAIN = { Strengthened: 'strong evidence', Potential: 'possible', 'Needs clinician review now': 'needs a doctor now', Weakened: 'weaker evidence', 'Potential inconsistency': 'possible inconsistency', 'Closed · allergy removed by the doctor': 'closed: allergy removed by the doctor', 'Resolved – causality unconfirmed': 'resolved, cause unconfirmed' };
const shortText = (t) => (String(t).length > 70 ? `${String(t).slice(0, 70).replace(/\s+\S*$/, '')}…` : String(t));
function medWording(trigger, generic, named = false) {
  if (trigger.kind !== 'observation' || named || namedInNote(trigger, generic)) return DRUG_LABEL(generic);
  const said = /\b(?:the|his|a|that)(?:\s+[a-z]+){0,2}?\s+(antibiotic|medicine|medication|syrup|drug|tablets?|pills?)\b/i.exec(String(trigger.data?.text || ''))?.[0];
  if (/antibiotic/i.test(said || '') && !ANTIBIOTIC_CLS.includes(drugInfo(generic)?.cls)) return `${DRUG_LABEL(generic)} (not an antibiotic; listed because it also changed recently)`;
  return `what is probably ${DRUG_LABEL(generic)} (${said ? `the note says only “${said.toLowerCase()}”` : 'the note does not name the medicine'}; to confirm)`;
}
function evalAllergyConflict(m) {
  // the most recent prescription whose class matches a recorded allergy (a prescription can list several medicines)
  const allergyCls = new Set(m.allergies.filter((a) => a.kind === 'allergy').map((a) => a.data.cls).filter(Boolean));
  const rx = [...m.records].reverse().find((e) => e.kind === 'prescription' && !e.data.quarantined && allergyCls.has(e.data.extracted?.cls));
  if (!rx) return null;
  const { generic, cls } = rx.data.extracted;
  const allergy = m.allergies.find((a) => a.kind === 'allergy' && a.data.cls === cls);
  if (!allergy) return null;
  const obs = m.observations.filter((o) => (o.data.extracted?.medicines || []).some((d) => d.generic === generic || d.cls === cls) && o.t < rx.t);
  const req = Object.values(m.infoRequests).find((r) => r.finding === 'F1');
  const answer = req?.answered || null;
  const emergency = answer?.data.extracted?.emergency_treatment === 'yes';
  const sameMed = obs.find((o) => (o.data.extracted?.medicines || []).some((d) => d.generic === generic));
  const obsYear = sameMed ? yearOf(sameMed.t) : null;
  const now = reactionNotes(m, rx.t);
  const signs = urgentSigns(now);
  const latestR = now[now.length - 1];
  let statement = emergency
    ? `Likely serious past reaction to the same medicine now prescribed`
    : sameMed ? `Today’s medicine may be the same one that caused the ${obsYear} reaction` : `The new medicine is in a class recorded as an allergy`;
  if (latestR) statement = `${symList(latestR)[0].toUpperCase()}${symList(latestR).slice(1)} began after starting ${medWording(latestR, generic)}, time not given, a medicine in the class recorded as an allergy · possible reaction, cause unconfirmed`;
  const severity = emergency ? 'Needed emergency care' : (allergy.data.reaction_details || 'Severity unknown');
  const missing = [
    ...(emergency ? [] : (allergy.data.reaction_details ? [] : [`How serious was the ${obsYear || 'earlier'} reaction?`])),
    ...(latestR && !signs ? ['Any swelling of the face or lips, or trouble breathing?'] : []),
  ];
  const evidence = [allergy.id, ...obs.map((o) => o.id), rx.id, ...(answer ? [answer.id] : []), ...now.map((o) => o.id)];
  let reason = sameMed
    ? `A hospital report (${fmtDate(allergy.t)}) records a penicillin allergy. A parent note (${fmtDate(sameMed.t)}) names “${sameMed.data.extracted.medicines.find((d) => d.generic === generic).as_written}”, which is the same medicine as today’s ${DRUG_LABEL(generic)}.${emergency ? ' The parent has now confirmed the reaction needed emergency treatment.' : ''}`
    : `A hospital report records an allergy in the ${cls} class, and today’s medicine is in that class.`;
  if (latestR) reason += ` A new parent note (${fmtDate(latestR.t)}) reports ${symList(latestR)} after the medicine was started (the note gives no time). The timing and the recorded allergy make a reaction possible; the agent cannot confirm the cause.`;
  const coStarted = latestR ? Object.values(m.meds).filter((x) => x.drug !== generic && !x.drug.startsWith('unlisted:') && x.since <= latestR.t && tms(latestR.t) - tms(x.since) <= 30 * DAY).map((x) => x.drug) : [];
  if (coStarted.length) reason += ` Also started in the 30 days before the note: ${coStarted.join(', ')}; the timing alone cannot separate them.`;
  if (latestR && (latestR.data.extracted?.symptoms || []).includes('wheeze') && m.conditions.some((c) => /asthma/i.test(c.data.title))) reason += ' He also has recorded asthma, which can cause wheeze; the agent cannot tell the two apart.';
  const status = signs ? 'Needs clinician review now' : (emergency || latestR) ? 'Strengthened' : 'Potential';
  return {
    type: 'allergy_conflict', kind: 'rule', statement, reason, severity, status,
    fields: [
      { label: 'Status', value: status },
      { label: `${obsYear || 'Earlier'} reaction`, value: severity },
      ...(latestR ? [{ label: 'New note', value: `${symList(latestR)} · after starting (time not given) · possible reaction, unconfirmed` }] : []),
      { label: 'Missing data', value: missing.join(' · ') || 'None' },
    ],
    balance: { support: evidence.length - 1, against: 0, missing: missing.length },
    missing, evidence, rules: ['R-ALG-01', 'R-OBS-01', ...(latestR ? ['R-RXN-01'] : [])],
    links: evidence.filter((id) => id !== rx.id),
    reaction: latestR ? { note: latestR.id, gap: gapShort(rx.t, latestR.t), urgent_signs: signs } : null,
    connected: sameMed ? { from: [sameMed.id, allergy.id], to: rx.id, gap: gapText(sameMed.t, rx.t), as_written: sameMed.data.extracted.medicines.find((d) => d.generic === generic).as_written, generic } : null,
  };
}

// R-RXN-01 for a medicine that is NOT in a recorded allergy class: a timing link only.
function evalReactionLink(m, trigger, screen) {
  if (!screen || !screen.links.length) return [];
  if (screen.links.some((l) => l.allergy)) return []; // already raised under the allergy finding, which names the other medicines started at the same time
  return screen.links.filter((l) => !l.allergy && !l.parent_given).map((l) => {
    const signs = urgentSigns([trigger]);
    return {
      type: 'possible_reaction', kind: 'contextual', drug: l.generic,
      status: signs ? 'Needs clinician review now' : 'Potential',
      statement: `${screen.symptoms[0].toUpperCase()}${screen.symptoms.slice(1)} began after ${l.dose_changed ? `the dose change of ${medWording(trigger, l.generic, l.named)} (${fmtDate(l.dose_changed)})` : `starting ${medWording(trigger, l.generic, l.named)}`}, time not given · possible reaction, cause unconfirmed`,
      reason: `${l.dose_changed ? `The ${l.generic} dose was changed on ${fmtDate(l.dose_changed)}.` : `${l.generic} was started on ${fmtDate(l.since)}.`} No allergy to its class is on record. The timing alone makes a reaction possible; it does not show the medicine caused it.`,
      fields: [{ label: l.dose_changed ? 'Dose changed' : 'Started', value: fmtDate(l.dose_changed || l.since) }, { label: 'Allergy to this class on record', value: 'No' }, { label: 'Missing data', value: signs ? 'None' : 'Any swelling of the face or lips, or trouble breathing?' }],
      balance: { support: 2, against: 0, missing: signs ? 0 : 1 },
      missing: signs ? [] : ['Any swelling of the face or lips, or trouble breathing?'],
      evidence: [l.start_id, trigger.id].filter(Boolean), rules: ['R-RXN-01'], links: [l.start_id, trigger.id].filter(Boolean),
    };
  });
}

// active medicines on a date: started, not a finished course (a prescription with a duration in days), not reported stopped and accepted by the doctor
function activeMeds(m, now) {
  const out = [];
  for (const x of Object.values(m.meds)) {
    if (!x.start || x.drug.startsWith('unlisted:')) continue;
    const dur = String(x.start.data?.extracted?.duration || '').match(/(\d+)\s*(day|days|يوم|ايام|أيام)/i);
    if (dur && tms(now) - tms(x.since) > Number(dur[1]) * DAY) continue;
    const stopped = Object.values(m.findings).some((f) => f.latest.data.key === `stopped:${x.drug}` && /Accepted/.test(f.latest.data.status));
    if (!stopped) out.push(x.drug);
  }
  return out;
}
const AR_DRUG_NAME = (g) => ({ valproate: 'الفالبروات', levetiracetam: 'الليفيتيراسيتام', carbamazepine: 'الكاربامازيبين', 'amoxicillin-clavulanate': 'أوجمنتين', paracetamol: 'الباراسيتامول', ibuprofen: 'الإيبوبروفين', azithromycin: 'الأزيثرومايسين', diclofenac: 'الديكلوفيناك', nitrofurantoin: 'النيتروفورانتوين', cefixime: 'السيفيكسيم', ciprofloxacin: 'السيبروفلوكساسين', 'trimethoprim-sulfamethoxazole': 'السبترين (تراي ميثوبريم-سلفاميثوكسازول)' }[g] || g);
// CONTINUITY OF CARE (deterministic, no model call): what can get lost between visits.
const addDaysIso = (d, n) => { const x = new Date(`${String(d).slice(0, 10)}T00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const out = (l) => l.data.value != null && ((l.data.range_high != null && l.data.value > l.data.range_high) || (l.data.range_low != null && l.data.value < l.data.range_low));
// R-FU-01: an abnormal lab result with no later result of the same test in the available records (after 14 days)
function followUpLabs(m, now) {
  const res = [];
  const byTest = {};
  // the same test under different names on different reports ("ALT", "Alanine Aminotransferase (ALT / SGPT)") is one test
  const canon = (n) => { const t = String(n || '').toLowerCase(); return /\balt\b|alanine|sgpt/.test(t) ? 'ALT' : /\bast\b|aspartate|sgot/.test(t) ? 'AST' : String(n).toUpperCase(); };
  for (const l of m.labs) (byTest[canon(l.data.test)] ||= []).push(l);
  for (const [test, ls] of Object.entries(byTest)) {
    ls.sort((a, b) => (a.t < b.t ? -1 : 1));
    const last = ls[ls.length - 1];
    const key = `fu:lab:${test}`;
    if (out(last) && last.t.slice(0, 10) <= addDaysIso(now, -14)) res.push({ key, open: true, test, lab: last });
    else res.push({ key, open: false, test, lab: last });
  }
  return res;
}
// R-FU-03: symptoms reported gone while an abnormal test of the same body system has no documented assessment after it.
// Symptom improvement alone does not show the earlier finding was assessed or resolved; only a later result of the same
// test, or a later clinical document about that system, moves the alert on (and then only to “for the doctor to confirm”).
// a culture that grew an organism, however the lab words it: "Urine culture: E. coli …", "Organism isolated: Escherichia coli",
// "Growth: Klebsiella", "Colony count: more than 10^5 CFU/ml" — but never "no growth", "sterile" or "negative"
const ORGANISM = /\b(e\.? ?coli|escherichia|klebsiella|proteus|pseudomonas|enterococc\w*|staph\w*|streptococc\w*|enterobacter|citrobacter|candida|serratia|morganella)\b/i;
const grewTxt = (l) => {
  const test = l.data.test || '', v = l.data.value_text || '';
  if (/no growth|no bacteria|sterile|negative|nil|لا يوجد نمو|عقيم/i.test(v)) return false;
  if (/culture|organism|isolat|growth|colony|مزرعة/i.test(test)) return /\w/.test(v) && (ORGANISM.test(v) || /cfu|10\^?\d|growth|significant|>|more than/i.test(v) || /culture/i.test(test));
  return false;
};
const SYSTEMS = [{
  key: 'urinary', name: 'urinary', ar: 'البولية',
  lab: /urin|pus cell|leukocyte esterase|nitrite/i,
  sym: /urin|pee|\bwee\b|burning|dysuria|bladder|بول|حرقان|حرقة|حرقه/i,
  specialty: /urolog|nephrolog|مسالك|كلى/i, // the specialist the model may name in a follow-up plan
  doc: /\burolog|\burinar|\burine\b|urinalysis|bladder|kidney|nephro|\butis?\b|cystitis|pyuria|مسالك|بولي|كلى|كلي/i,
}];
// also "does not feel any burning", "no more pain", "لا يشعر بأي حرقان" (said by Ayman's test note, 26 Dec)
const GONE = /does(?:n'?t| not) (?:feel|have|complain(?: of)?) any\b|\bno (?:more |longer )?(?:burning|pain|discomfort|inflammation)|free of|لا يشعر ب|لم يعد يشعر|ما يحسش|مبقاش|ما بقاش|ما عادش|لا يوجد (?:أي )?(?:حرقان|ألم|التهاب)|no longer|not any ?more|stopped|gone|went away|disappeared|resolved|better|improved|fine now|لم يعد|ما عاد|اختف|زال|تحسن|تحسّن|خف|راح/i;
// the family says they will not go back to the specialist for it: the same open question, said another way
const SKIP = /(?:not|won'?t|will not|no need to|don'?t need to|not going to|do not plan to)\s+(?:re-?)?(?:visit|see|go back|return|follow up)|لن (?:نذهب|نزور|نرجع|نعود)|مش (?:هنروح|هنرجع|هنزور|حنروح|حنرجع)|مش محتاج(?:ين)? (?:نروح|نرجع)|لا داعي (?:ل|إلى )?(?:ال)?(?:زيارة|رجوع|عودة)/i;
// the family's answer to "has a doctor reviewed it?": the model's reading first, then plain words; "not yet" always wins
const NOT_YET = /not yet|hasn'?t|has not|haven'?t|have not|didn'?t|did not|(?:^|\s)no(?:\s|$|[.,!])|ليس بعد|لسه|لسة|لم (?:يراجع|يرها|يشفها|نذهب|نروح|نعرضها)|ما راجعش|مش لسه|ما شافهاش|(?:^|\s)(?:لا|لأ)(?:\s|$|[.,،!])/i;
const REVIEWED = /^\s*(?:yes|yeah|yep)\b|reviewed|has seen|have seen|saw (?:it|the)|(?:^|\s)(?:نعم|ايوه|أيوه|ايوا|أيوا|أجل|اه|آه)(?:\s|$|[.,،!])|راجع|شاف|اطلع|اطّلع/i;
// The family's update on one open item ("Update" button): the model's reading first; these words are the fallback (and the quick answers)
const ITEM_WORDS = [
  ['not_needed', /not needed|no need|isn'?t needed|لا داعي|مش محتاج|مش لازم|غير ضروري|قال لا/i],
  ['other_doctor', /another doctor|other doctor|different doctor|طبيب آخر|طبيب اخر|دكتور تاني|دكتور آخر|دكتور اخر|طبيب تاني|طبيبا آخر/i],
  ['not_yet', /not yet|ليس بعد|لسه|لسة|لم (?:نذهب|نروح|يراه|يرها)|ما رحناش|مش لسه/i],
  ['following_up', /appointment|booked|following up|still follow|موعد|حجزنا|نتابع|ما زلنا|مازلنا|بنتابع|هنروح|سنذهب/i],
  ['reviewed', /reviewed|has seen|saw it|doctor saw|راجع|شاف|اطلع|اطّلع|كشف/i],
  ['recovered', /fully|completely|all better|recovered|back to normal|تعافى|تعافي|تماما|تماماً|خالص|زي الفل|رجع طبيعي|شفي|شُفي/i],
  ['improved', /better|improv|تحسن|تحسّن|أحسن|احسن|بقى كويس|اتحسن/i],
];
export function itemOutcome(obs) {
  const x = obs?.data?.extracted || {};
  if (x.item_update?.outcome && x.item_update.outcome !== 'unclear') return x.item_update.outcome;
  const t = String(obs?.data?.text || '');
  return ITEM_WORDS.find(([, re]) => re.test(t))?.[0] || 'unclear';
}
// when the family's appointment is ("next week", "بعد أسبوعين", "in 3 days"), in days; null when no time is said
export function apptDays(text, now = null) {
  const t = String(text || '').toLowerCase().replace(/[أإآ]/g, 'ا');
  const n = (re, k) => { const x = re.exec(t); return x ? Number(x[1]) * k : null; };
  const WD = [[/الاحد|sunday/, 0], [/الاثنين|الاتنين|monday/, 1], [/الثلاثاء|التلات|tuesday/, 2], [/الاربعاء|الاربع|wednesday/, 3], [/الخميس|thursday/, 4], [/الجمعه|الجمعة|friday/, 5], [/السبت|saturday/, 6]];
  const wd = now && WD.find(([re]) => re.test(t));
  if (wd) { const d0 = new Date(`${String(now).slice(0, 10)}T00:00Z`).getUTCDay(); return ((wd[1] - d0 + 7) % 7) || 7; }
  return n(/(\d+)\s*(?:days?|يوم|ايام)/, 1) ?? n(/(\d+)\s*(?:weeks?|اسبوع|اسابيع)/, 7) ?? n(/(\d+)\s*(?:months?|شهر|اشهر|شهور)/, 30)
    ?? (/اسبوعين|two weeks/.test(t) ? 14 : /يومين|two days/.test(t) ? 2 : /شهرين|two months/.test(t) ? 60 : /بكره|بكرة|غدا|tomorrow/.test(t) ? 1
      : /اسبوع|a week|one week|next week/.test(t) ? 7 : /شهر|a month|next month/.test(t) ? 30 : null);
}
// full recovery of the illness the family described ("he fully recovered on the doctor's treatment"), never "a bit better"
const RECOVERED = /fully|completely|all better|recovered|back to normal|totally fine|تعافى|تعافي|تماما|تماماً|خالص|زي الفل|رجع طبيعي|شفي|شُفي|بقى كويس خالص/i;
const PARTIAL = /a bit|a little|slightly|somewhat|partly|شوية|قليلا|قليلاً|بعض الشيء|نوعا ما|نوعاً ما|شيء بسيط/i;
const SYS_OF = { vomiting: 'digestive', diarrhea: 'digestive', reduced_appetite: 'digestive', cough: 'breathing', wheeze: 'breathing', breathing_difficulty: 'breathing', rash: 'skin', itching: 'skin', swelling: 'skin', drowsiness: 'nervous', lethargy: 'nervous', mental_status_change: 'nervous', seizure_like: 'nervous', head_injury: 'nervous', fever: 'general' };
export function saysReviewed(obs) {
  const t = String(obs?.data?.text || ''), x = obs?.data?.extracted || {};
  if (NOT_YET.test(t)) return false;
  return (x.follow_up_plan || []).some((p) => p.plan === 'already_went') || REVIEWED.test(t);
}
const ANTIBIOTIC = ['penicillin', 'cephalosporin', 'macrolide', 'nitroimidazole', 'tetracycline', 'fluoroquinolone', 'sulfonamide', 'aminoglycoside', 'nitrofuran'];
export function openConcerns(m) {
  const res = [];
  for (const s of SYSTEMS) {
    const grew = grewTxt; // a culture that grew an organism is abnormal even without a printed range
    // a culture row may not say "urine" itself ("Organism isolated"): it belongs to this system when its report has a urine row
    const sysDocs = new Set(m.labs.filter((l) => s.lab.test(l.data.test || '')).map((l) => l.data.document).filter(Boolean));
    const abn = m.labs.filter((l) => (s.lab.test(l.data.test || '') && out(l)) || (grew(l) && (s.lab.test(l.data.test || '') || sysDocs.has(l.data.document)))).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : grew(a) - grew(b))); // on the same report, the culture is the result that stays open
    if (!abn.length) continue;
    const lab = abn[abn.length - 1];
    const after = (e) => e.t > lab.t;
    const laterSame = m.labs.find((l) => l.id !== lab.id && after(l) && s.lab.test(l.data.test || ''));
    const first = abn.find((l) => l.t.slice(0, 10) >= addDaysIso(lab.t, -21)) || lab; // the first abnormal result of this episode
    const culture = grew(lab) ? lab : null;
    // antibiotics the culture report itself lists as resistant: said from the paper, never guessed
    const cultureDoc = culture && m.documents.find((d) => d.id === culture.data.document);
    const sens = cultureDoc?.data.document?.sensitivity || [];
    const docText = (d) => { const x = d.data.document || {}; return [x.department, x.diagnosis, x.reason, x.reason_for_visit, x.notes, x.impression, ...(x.findings || []), ...(x.follow_up || []).map((f) => f.as_written)].filter(Boolean).join(' '); };
    const dT = (d) => { const x = docDate(d.data.document?.document_date); return x ? `${x}T12:00` : d.t; }; // a paper counts from its own date, not the day it was uploaded
    const assessed = m.documents.find((d) => dT(d) > lab.t && (d.data.document?.document_type || '') !== 'lab_report' && s.doc.test(docText(d)));
    // the agent's reading of the note comes first (any wording; its quote was checked against the note); the word lists are the fallback when no model ran
    const saidGone = (o) => { const x = o.data.extracted || {}, t = o.data.text || '';
      // "he is completely well" (general) counts for every open system; so does "we won't go back to the doctor" with no specialty named
      if ((x.symptom_changes || []).some((c) => [s.key, 'general'].includes(c.body_system) && ['gone', 'improving'].includes(c.change))) return 'model';
      if ((x.follow_up_plan || []).some((p) => p.plan === 'will_not_go' && (s.specialty.test(p.specialty || '') || /^(unspecified|doctor|the doctor|)$/i.test(String(p.specialty || '').trim())))) return 'model';
      // "better" pressed on this very item, unless the words name another body system only
      if (o.data.answers_item && m.findings[o.data.answers_item]?.latest.data.key === `open:${s.key}` && ['improved', 'recovered'].includes(itemOutcome(o))
        && !((x.symptom_changes || []).length && (x.symptom_changes || []).every((c) => ![s.key, 'general'].includes(c.body_system)))) return 'item';
      return (s.sym.test(t) && (GONE.test(t) || x.recovery)) || (s.doc.test(t) && SKIP.test(t)) ? 'words' : null; };
    const gone = m.observations.find((o) => after(o) && saidGone(o));
    // antibiotics started after the test; one he is allergic to was already stopped by its own warning, so it is not counted as given
    const allergyCls = new Set(m.allergies.filter((a) => a.kind === 'allergy').map((a) => a.data.cls).filter(Boolean));
    const antibiotics = Object.values(m.meds).filter((x) => x.since > lab.t && ANTIBIOTIC.includes(drugInfo(x.drug)?.cls) && !allergyCls.has(drugInfo(x.drug)?.cls));
    const resistant = antibiotics.filter((a) => sens.some((r) => r.result === 'R' && resolveDrug(r.antibiotic)?.generic === a.drug)).map((a) => a.drug);
    // pain or fever relievers started after the test can ease the burning without treating its cause
    // the brand as written on the prescription, so the family recognises it: “Voltaren (diclofenac)”
    const asWritten = (x) => { const w = String(x.start?.data?.text || '').split(/[\s·]/)[0]; return w && w.toLowerCase() !== x.drug && /^[A-Za-z]{4,}$/.test(w) ? { ...x, drug: `${w} (${x.drug})`, generic: x.drug } : { ...x, generic: x.drug }; };
    const relievers = Object.values(m.meds).filter((x) => x.since > lab.t && ['analgesic', 'nsaid'].includes(drugInfo(x.drug)?.cls)).map(asWritten);
    res.push({ key: `open:${s.key}`, system: s, lab, first, culture, gone, laterSame, assessed, antibiotics, relievers, resistant });
  }
  return res;
}
// R-FU-02: a follow-up recommended on an uploaded document (a test to repeat, a visit) with no matching record after it
function followUpRecs(m, now) {
  const res = [];
  for (const d of m.documents) {
    const doc = d.data.document || {};
    const from = docDate(doc.document_date) || d.t.slice(0, 10);
    (doc.follow_up || []).forEach((f, i) => {
      if (!['test', 'visit'].includes(f.type)) return;
      // advice that applies only if something happens ("return if fever comes back") is not a follow-up to track
      if (/\bif\b|\bunless\b|إذا|إن |اذا|عند الحاجة|as needed|prn/i.test(f.as_written)) return;
      const target = String(f.target || '').toLowerCase().replace(/^(paediatric|pediatric|child)\s+/, '').trim();
      const later = (e) => (e.t.slice(0, 10) > from);
      const words = `${target} ${f.as_written}`.toLowerCase();
      const SYN = [[/\balt\b|alanine|sgpt|liver function|\blft/, /\balt\b|alanine|sgpt/], [/\bast\b|aspartate|sgot/, /\bast\b|aspartate|sgot/], [/liver function|\blft/, /\balt\b|\bast\b|alanine|aspartate|bilirubin/], [/blood count|\bcbc\b/, /\bcbc\b|haemoglobin|hemoglobin|white cell|platelet/], [/valpro|drug level/, /valpro/]];
      const labMatch = (name) => { const n = String(name || '').toLowerCase(); return SYN.some(([a, b]) => a.test(words) && b.test(n)) || (target && n.includes(target.split(/\s+/)[0])); };
      const deptMatch = (o) => { const t = `${o.data.document?.department || ''} ${o.data.document?.issuer || ''}`.toLowerCase(); const key = target.split(/\s+/).find((w) => w.length > 3) || target; return Boolean(key) && (t.includes(key) || t.includes(key.replace(/ology$/, ''))); };
      const done = f.type === 'test' ? m.labs.some((l) => later(l) && labMatch(l.data.test)) : m.documents.some((o) => o.id !== d.id && later(o) && deptMatch(o));
      const days = f.within_days ?? withinDays(f.within);
      const due = days ? addDaysIso(from, days) : addDaysIso(from, 30);
      res.push({ key: `fu:rec:${d.id}:${i}`, rec: f, doc: d, from, due, done, overdue: !done && now.slice(0, 10) > due });
    });
  }
  return res;
}
const CLASS_DUP = ['nsaid', 'penicillin', 'cephalosporin', 'macrolide'];

const GAVE_AR = /(أعطي|اعطي|أعطا|اعطا|أعطينا|اعطينا|اديت|ادّيت|إديت|اديناه|ادينا|إدينا|أخذ|اخذ|خد |خده|تناول|شرب|بلع|جرعة)/;
const NOT_AR = /(^|\s)(لم|لن|ما|مش|ماخد|مااديت|ليس|لا)\s/;

// R-ALG-02: the parent reports giving a medicine (not prescribed now) in a class recorded as an allergy.
function evalAllergyExposure(m, trigger) {
  if (trigger.kind !== 'observation' || trigger.data.answers) return [];
  const out = [];
  const text = String(trigger.data.text || '');
  const claimed = new Set((trigger.data.extracted?.claims || []).map((c) => resolveDrug(c.subject)?.generic).filter(Boolean));
  for (const d of trigger.data.extracted?.medicines || []) {
    const sentence = text.split(/(?<=[.!?؟])\s+|\n+/).find((x) => x.toLowerCase().includes(String(d.as_written).toLowerCase())) || '';
    // English and Arabic (standard and Egyptian) verbs for giving or taking a medicine, and their negations
    const given = /\b(gave|given|giving|give|took|taken|takes|had some|dose of)\b/i.test(sentence) || GAVE_AR.test(sentence);
    const negated = /\bnot\b|n't/i.test(sentence) || NOT_AR.test(sentence);
    if (claimed.has(d.generic) || !given || negated) continue;
    const allergy = m.allergies.find((a) => a.data.cls && a.data.cls === d.cls);
    if (!allergy || m.meds[d.generic]?.prescribed) continue;
    out.push({
      type: 'allergy_exposure', kind: 'rule', drug: d.generic, status: 'Needs clinician review now',
      statement: `The parent reports giving “${d.as_written}” (${d.generic}), which is in the ${d.cls} class recorded as an allergy`,
      reason: `${allergy.provenance?.label || 'A record'} (${fmtDate(allergy.t)}) records a ${d.cls} allergy. The note names a medicine in that class. The agent does not know the dose or whether a reaction followed.`,
      fields: [{ label: 'Named in note', value: d.as_written }, { label: 'Recorded allergy', value: allergy.data.title }, { label: 'Missing data', value: 'When and how much was given? Any rash, swelling or trouble breathing?' }],
      balance: { support: 2, against: 0, missing: 1 }, missing: ['When and how much was given? Any rash, swelling or trouble breathing?'],
      evidence: [allergy.id, trigger.id], rules: ['R-ALG-02'], links: [allergy.id, trigger.id],
    });
  }
  return out;
}

function evalMedEffect(m, existing) {
  const val = m.meds.valproate;
  const change = val?.changes?.[val.changes.length - 1];
  if (!change) return null;
  const notes = m.observations.filter((o) => o.t > change.t && !o.data.answers);
  const drowsy = notes.filter((o) => o.data.extracted?.symptoms?.includes('drowsiness'));
  const appetite = notes.filter((o) => o.data.extracted?.symptoms?.includes('reduced_appetite'));
  const recovery = m.acute ? notes.find((o) => o.t > m.acute.since && o.data.extracted?.recovery) : null;
  if (!existing && drowsy.length < 3) return null;

  const alts = m.labs.filter((l) => l.data.test === 'ALT').sort((a, b) => (a.t < b.t ? -1 : 1));
  const above = [...alts].reverse().find((l) => l.data.value > l.data.range_high);
  const latest = alts[alts.length - 1];
  const latestIn = latest && latest.data.value <= latest.data.range_high && latest.data.value >= latest.data.range_low;
  const reduced = above && latestIn && latest.t > above.t;
  const rng = (l) => `${l.data.range_low}–${l.data.range_high}`;
  const days = drowsy[0] ? Math.round((new Date(drowsy[0].t + 'Z') - new Date(change.t + 'Z')) / 86400000) : null;

  const rows = [
    {
      key: 'liver', label: 'Liver involvement',
      supports: above ? `ALT ${above.data.value} ${above.data.unit || 'U/L'} on ${fmtDate(above.t)} · above the range on the lab report (${rng(above)})` : 'No ALT above the report range',
      against: reduced ? `ALT ${latest.data.value} ${latest.data.unit || 'U/L'} on ${fmtDate(latest.t)} · within the report range (${rng(latest)})` : 'None yet',
      status: reduced ? 'Concern reduced · not excluded' : above ? 'Possible' : 'Not suggested by labs · not excluded',
      note: reduced ? 'Label: liver tests may not be abnormal in all instances' : null,
      ids: [above?.id, reduced ? latest.id : null].filter(Boolean),
    },
    {
      key: 'drowsiness', label: 'Drowsiness linked to the dose increase',
      supports: `Began ${days} days after the increase · ${drowsy.length} parent notes · somnolence is a listed common reaction`,
      against: recovery ? `Resolved on the same dose (${fmtDate(recovery.t)})` : 'None recorded yet',
      status: recovery ? 'Resolved on the same dose · causality unconfirmed' : 'Possible · timing link only, causation unconfirmed',
      ids: [change.id, ...drowsy.map((o) => o.id), ...(recovery ? [recovery.id] : [])],
    },
    {
      key: 'appetite', label: 'Eating less linked to the medicine',
      supports: `${appetite.length} parent notes · anorexia is a listed reaction`,
      against: `Non-specific sign${m.acute ? ` · new notes from ${fmtDate(m.acute.since)} overlap with the ear infection` : ''}`,
      status: recovery ? 'Resolved' : 'Uncertain',
      ids: appetite.map((o) => o.id),
    },
  ];
  if (m.acute) {
    const first = notes[0];
    rows.push({
      key: 'illness', label: 'Ear infection', context: true,
      supports: `Diagnosed ${fmtDate(m.acute.since)}, with fever`,
      against: first && first.t < m.acute.since ? `Notes began ${Math.round((new Date(m.acute.since + 'Z') - new Date(first.t + 'Z')) / 604800000)} weeks before it` : 'None',
      status: recovery ? 'Resolved' : 'Explains new notes from today only',
      ids: [m.acute.event.id],
    });
  }
  const status = recovery ? 'Resolved – causality unconfirmed' : reduced ? 'Weakened' : 'Potential';
  const statement = recovery
    ? 'Symptoms resolved on the same dose. The episode stays in the history; a temporary link to the dose increase is unconfirmed'
    : reduced ? 'Drowsiness after the dose increase is worth reviewing; cause still unconfirmed'
      : 'Drowsiness and eating less since the dose increase, with an ALT above the report range';
  const reason = recovery
    ? 'The parent reports he is back to his usual energy and eating normally, while the same dose continues. That weakens the idea of an ongoing medicine effect, but it does not erase what happened.'
    : reduced ? 'The repeat liver test is back within the range on its report. A normal test lowers the liver concern but cannot rule it out. The drowsiness question is unchanged.'
      : 'Since the dose increase, the parents noted drowsiness and eating less, and the ALT on the same visit was above the range on its report. The cause is not confirmed.';
  const evidence = [...new Set(rows.flatMap((r) => r.ids))];
  return {
    type: 'med_effect_pattern', kind: 'contextual', statement, reason, status, rows,
    balance: { support: drowsy.length + appetite.length + (above ? 1 : 0), against: (reduced ? 1 : 0) + (recovery ? 1 : 0), missing: 0 },
    missing: [], evidence, rules: ['R-PAT-01', 'R-LAB-01'], links: evidence,
  };
}

function evalWarning(trigger, m) {
  if (trigger.kind !== 'observation') return null;
  const s = trigger.data.extracted?.symptoms || [];
  const head = s.includes('head_injury') && (s.includes('vomiting') || s.includes('mental_status_change'));
  const epilepsy = (m?.conditions || []).some((c) => /epilep/i.test(c.data.title));
  if (!head && s.includes('seizure_like') && epilepsy && !s.includes('mental_status_change') && !(s.includes('lethargy') && s.includes('vomiting'))) {
    return {
      type: 'warning', kind: 'rule', status: 'Potential',
      statement: 'The note describes seizure-like episodes in a child with a recorded epilepsy diagnosis',
      reason: 'New or changed episodes are something the treating clinician should know about. The agent does not decide whether they are seizures.',
      fields: [{ label: 'Criterion', value: RULES['R-WARN-03'].title }], balance: { support: 1, against: 0, missing: 1 },
      missing: ['How long do the episodes last, how often, and since when?'], evidence: [trigger.id], rules: ['R-WARN-03'], links: [trigger.id], key: 'warn:R-WARN-03',
    };
  }
  // an answer to a question is read together with the question (“What is his temperature?” + “43”)
  const asked = trigger.data.answers_request ? (m.infoRequests?.[trigger.data.answers_request]?.question || '') : '';
  const said = `${asked} ${trigger.data.text || ''}`.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.');
  // a temperature the family measured (R-WARN-06)
  const tm = said.match(/(?:حرارت\S*|حرارة|سخونة|temperature|temp|fever)\D{0,30}?(\d{2}(?:[.,]\d)?)\s*(?:°|درجة|c\b|C\b)?/i);
  const temp = tm ? Number(tm[1].replace(',', '.')) : null;
  if (temp && temp >= 38 && temp <= 46) {
    const odd = temp >= 42.5, high = temp >= 40;
    return {
      type: 'warning', kind: 'rule', status: odd || high ? 'Needs clinician review now' : 'Potential',
      statement: `The family measured a temperature of ${temp} °C`,
      reason: odd ? `${temp} °C is an unusual reading: measure again with another thermometer. If it is right, this is an emergency: call emergency services now.`
        : high ? 'A temperature of 40 °C or more in a child with epilepsy: contact his doctor now; if he has a seizure, is hard to wake or has trouble breathing, call emergency services.'
          : 'A fever in a child with epilepsy: tell his doctor today. The agent does not diagnose the cause.',
      fields: [{ label: 'Criterion', value: RULES['R-WARN-06'].title }, { label: 'Measured', value: `${temp} °C` }], balance: { support: 1, against: 0, missing: 1 },
      missing: ['How long has the fever lasted, and any seizure, rash or trouble breathing?'], evidence: [trigger.id], rules: ['R-WARN-06'], links: [trigger.id], key: 'warn:R-WARN-06',
    };
  }
  // a breathing rate the family counted (R-WARN-05): for a school-age child, 40 or more per minute is very fast; 31–39 is fast
  const rr = said.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).match(/(?:معدل (?:ال)?تنفس\S*|تنفسه|نفسه|يتنفس|respiratory rate|breathing rate|breaths?|breathing)\D{0,25}?(\d{2,3})/i);
  const rate = rr ? Number(rr[1]) : null;
  if (rate && rate >= 31 && rate <= 150) {
    const fast = rate >= 40;
    return {
      type: 'warning', kind: 'rule', status: fast ? 'Needs clinician review now' : 'Potential',
      statement: `The family counted a breathing rate of ${rate} per minute`,
      reason: `${fast ? 'For a school-age child, 40 or more breaths a minute is very fast: contact a doctor now; if he struggles, his lips turn blue or he is drowsy, call emergency services.' : 'For a school-age child this is faster than usual: contact his doctor today.'} The agent does not diagnose the cause.`,
      fields: [{ label: 'Criterion', value: RULES['R-WARN-05'].title }, { label: 'Counted rate', value: `${rate}/min` }], balance: { support: 1, against: 0, missing: 1 },
      missing: ['Is he struggling to breathe, are his lips blue, is he very sleepy?'], evidence: [trigger.id], rules: ['R-WARN-05'], links: [trigger.id], key: 'warn:R-WARN-05',
    };
  }
  if (s.includes('breathing_difficulty')) {
    return {
      type: 'warning', kind: 'rule', status: 'Needs clinician review now',
      statement: 'The note describes trouble breathing, which is a danger sign in a child',
      reason: 'Trouble breathing needs a doctor now; if it is severe, or his lips turn blue, call emergency services. The agent does not diagnose the cause.',
      fields: [{ label: 'Criterion', value: RULES['R-WARN-04'].title }], balance: { support: 1, against: 0, missing: 1 },
      missing: ['How fast is he breathing, and is it getting worse?'], evidence: [trigger.id], rules: ['R-WARN-04'], links: [trigger.id], key: 'warn:R-WARN-04',
    };
  }
  const label = (s.includes('lethargy') && s.includes('vomiting')) ? 'lethargy with vomiting' : s.includes('mental_status_change') ? 'a change in mental status' : null;
  if (!head && !label) return null;
  const onValproate = Boolean(m?.meds?.valproate);
  if (head) {
    const what = [s.includes('vomiting') ? 'vomiting' : '', s.includes('mental_status_change') ? 'confusion' : ''].filter(Boolean).join(' and ');
    return {
      type: 'warning', kind: 'rule', status: 'Needs clinician review now',
      statement: `The note describes a head injury with ${what}, which matches a head-injury warning criterion`,
      reason: `The head injury is the most direct context for these symptoms.${label && onValproate ? ' The same symptoms also appear in a valproate label warning; the agent cannot tell the two apart and does not diagnose.' : ' The agent does not diagnose.'} It flags the note to the clinician with the criteria and their references.`,
      fields: [{ label: 'Criterion', value: RULES['R-WARN-02'].title }, ...(label && onValproate ? [{ label: 'Also matches', value: RULES['R-WARN-01'].title }] : [])],
      balance: { support: 1, against: 0, missing: 0 }, missing: [], evidence: [trigger.id], rules: ['R-WARN-02', ...(label && onValproate ? ['R-WARN-01'] : [])], links: [trigger.id],
    };
  }
  return {
    type: 'warning', kind: 'rule', status: 'Needs clinician review now',
    statement: `The note describes ${label}, which matches a warning criterion in the medicine label`,
    reason: 'The agent does not diagnose. It flags the note to the clinician with the criterion and its reference.',
    fields: [{ label: 'Criterion', value: RULES['R-WARN-01'].title }], balance: { support: 1, against: 0, missing: 0 },
    missing: [], evidence: [trigger.id], rules: ['R-WARN-01'], links: [trigger.id],
  };
}

function evalLabsOutOfRange(m, trigger) {
  if (trigger.kind !== 'document') return [];
  const doc = trigger;
  const out = [];
  for (const l of m.labs.filter((x) => x.data.document === doc.id)) {
    const d = l.data;
    if (d.test === 'ALT' && m.findings.F2) continue; // the ALT story is reassessed inside F2
    const c = labCompare(d);
    if (!['above', 'below', 'high', 'low', 'critical', 'critical_high', 'critical_low'].includes(c.state)) continue;
    const critical = /critical/.test(c.state);
    const dir = /above|high/.test(c.state) ? 'above' : /below|low/.test(c.state) ? 'below' : 'outside';
    const existing = m.findingOrder.find((id) => m.findings[id].type === 'lab_out_of_range' && m.findings[id].latest.data.test === d.test);
    const ident = doc.data.identity;
    out.push({
      fid: existing || null, type: 'lab_out_of_range', kind: 'rule', test: d.test,
      status: critical ? 'Needs clinician review now' : 'Potential',
      statement: c.byFlag
        ? `${d.test_as_written || d.test} ${d.value_text} ${d.unit} is flagged ${critical ? 'critical' : dir === 'above' ? 'high' : 'low'} on its report`
        : `${d.test_as_written || d.test} ${d.value_text} ${d.unit} is ${dir} the range printed on its report (${c.rng})${critical ? ', marked critical' : ''}`,
      reason: 'The agent compares each result only with the range and flags printed on the same report. It does not interpret the cause.',
      fields: [
        { label: 'Result', value: `${d.value_text} ${d.unit}` },
        { label: 'Report range', value: c.rng || 'not printed' },
        { label: 'Report flag', value: d.flag_on_report || 'none' },
        ...(ident && !ident.ok ? [{ label: 'Document identity', value: `unconfirmed (${ident.issues.join(', ')})` }] : []),
      ],
      balance: { support: 1, against: 0, missing: ident && !ident.ok ? 1 : 0 },
      missing: ident && !ident.ok ? ['Does this document belong to this child?'] : [],
      evidence: [l.id], rules: ['R-LAB-01'], links: [l.id],
    });
  }
  return out;
}

const material = (f) => JSON.stringify({ s: f.status, st: f.statement, rows: (f.rows || []).filter((r) => !r.context).map((r) => r.status), fields: f.fields?.map((x) => x.value), ev: f.rows ? f.rows.filter((r) => !r.context).flatMap((r) => r.ids).length : f.evidence.length });

// ---------- ADAPT: desired next actions, derived from memory ----------
function findingDisplayStatus(m, f) {
  const r = latestReview(m, f.id);
  if (r && r.t >= f.latest.t) return { accept: 'Accepted', dismiss: 'Dismissed', review_later: 'Review later', need_info: 'Awaiting information' }[r.data.action];
  return f.latest.data.status;
}

function desiredWatch(m) {
  const out = {};
  const put = (id, text, priority = 'normal', finding = null) => { out[id] = { id, text, priority, finding }; };
  for (const id of m.findingOrder) {
    const f = m.findings[id];
    const disp = findingDisplayStatus(m, f);
    const v = f.latest.data;
    if (['Potential', 'Strengthened', 'Weakened', 'Resolved – causality unconfirmed', 'Needs clinician review now', 'Potential inconsistency'].includes(disp)) {
      put(`review:${id}`, `Doctor to review: “${shortText(v.statement)}” (${PLAIN[disp] || disp.toLowerCase()})`, disp === 'Strengthened' || disp === 'Needs clinician review now' ? 'urgent' : 'normal', id);
    }
    if (v.type === 'allergy_conflict' && v.status === 'Strengthened' && disp !== 'Accepted' && disp !== 'Dismissed') {
      put('allergy-draft:F1', 'Draft allergy record for the clinician to confirm', 'normal', id);
      put('ecard-hold', 'Emergency card update held for decision', 'normal', id);
    }
    if (v.type === 'med_effect_pattern' && v.status === 'Weakened' && m.acute && !m.acute.resolved) {
      put('followup:F2', 'When the parent reports recovery: ask “Still sleepier than usual?”, then reassess F2', 'normal', id);
    }
  }
  for (const r of Object.values(m.infoRequests)) if (!r.answered) put(`info:${r.id}`, `Waiting for the parent’s answer: “${r.question}”`, 'normal', r.finding);
  for (const r of m.reviews) {
    if (r.data.action === 'review_later' && r.data.awaiting) {
      const arrived = m.labs.some((l) => l.data.test === r.data.awaiting && l.t > r.t);
      if (!arrived) put(`await:${r.data.finding}:${r.data.awaiting}`, `Waiting for the liver test before a decision on “${shortText(m.findings[r.data.finding]?.latest.data.statement || 'an alert')}” · since ${fmtDate(r.t)}`, 'normal', r.data.finding);
    }
  }
  for (const d of m.documents) {
    if (d.data.identity && !d.data.identity.ok) put(`identity:${d.id}`, `Check that the uploaded ${DOC_NAME[d.data.document?.document_type] || 'document'} belongs to this child: it shows ${d.data.identity.issues.join(', ')}`, 'urgent');
  }
  for (const n of m.agentNotes) put(`note:${n.id}`, `For the clinician (agent note): ${n.data.text}`, 'normal');
  for (const x of Object.values(m.meds)) if (x.unlisted) put(`identify:${x.drug}`, `Confirm the active ingredient of “${x.drug.replace('unlisted:', '')}” · allergy check incomplete`, 'normal');
  const prescribed = Object.values(m.meds).some((x) => x.prescribed);
  const askedDose = m.observations.some((o) => /جرع|dose|dosage|how much (should|do|can) i give|كم (أعطيه|اعطيه|اديله)/i.test(o.data.text || ''));
  if ((prescribed || askedDose) && !m.weight) put('weight', 'Weight requested from parent', 'normal');
  return out;
}

function desiredBrief(m) {
  const out = {};
  for (const id of m.findingOrder) {
    const f = m.findings[id], v = f.latest.data, disp = findingDisplayStatus(m, f);
    let text, priority;
    if (v.type === 'allergy_conflict') {
      if (/^Closed/.test(v.status)) { text = 'Penicillin allergy removed by the doctor · this alert is closed'; priority = 'info'; }
      else if (disp === 'Accepted') { text = 'Allergy confirmed by clinician: amoxicillin-clavulanate, serious 2022 reaction'; priority = 'info'; }
      else if (v.reaction) { text = `${v.statement} · review before the next dose`; priority = 'urgent'; }
      else if (v.status === 'Strengthened') { text = 'Likely serious past reaction to the prescribed medicine · urgent, before it is given'; priority = 'urgent'; }
      else { text = 'New antibiotic vs recorded penicillin allergy · 2022: family note of rash and swollen lips, treatment details unknown'; priority = 'high'; }
    } else if (v.type === 'med_effect_pattern') {
      if (v.status === 'Resolved – causality unconfirmed') { text = 'Resolved episode after the dose increase · cause unconfirmed'; priority = 'info'; }
      else if (v.status === 'Weakened') { text = 'Drowsiness since the dose increase · ALT back in range · cause unconfirmed · for the next visit'; priority = 'normal'; }
      else { text = 'ALT above the report range with new symptoms since the dose increase'; priority = 'high'; }
    } else if (v.type === 'inconsistency') {
      text = disp === 'Accepted' ? `${v.statement} · reviewed` : disp === 'Dismissed' ? null : v.statement; priority = v.status === 'Needs clinician review now' ? 'urgent' : 'high';
      if (!text) continue;
    } else if (v.type === 'possible_reaction') {
      text = disp === 'Accepted' ? `${v.statement} · reviewed` : v.statement; priority = v.status === 'Needs clinician review now' ? 'urgent' : 'high';
    } else if (v.type === 'lab_out_of_range') {
      text = disp === 'Accepted' ? `${v.statement} · reviewed` : v.statement; priority = disp === 'Accepted' ? 'info' : v.status === 'Needs clinician review now' ? 'urgent' : 'high';
    } else if (v.type === 'pending_review') {
      if (/^Closed/.test(v.status) || disp === 'Dismissed') continue;
      text = /^Updated/.test(v.status) ? `${v.statement} · ${v.status}` : v.statement; priority = disp === 'Accepted' || /^Updated/.test(v.status) ? 'info' : 'normal';
    } else if (['follow_up_missing', 'open_concern', 'med_omission', 'duplicate_medicine', 'drug_interaction'].includes(v.type)) {
      if (/^Closed/.test(v.status) || disp === 'Dismissed') continue;
      if (/^Updated/.test(v.status) && disp !== 'Accepted') { text = v.newer ? v.statement : `${v.statement} · ${v.status}`; priority = 'info'; }
      else { text = disp === 'Accepted' ? `${v.statement} · reviewed` : v.statement; priority = disp === 'Accepted' ? 'info' : ['follow_up_missing', 'open_concern'].includes(v.type) ? 'high' : 'urgent'; }
    } else { text = v.statement; priority = 'urgent'; }
    out[id] = { finding: id, text, priority };
  }
  return out;
}

// ---------- EXPLAIN ----------
const EXPLAIN_SCHEMA = {
  type: 'object',
  required: ['what_changed', 'why_it_changed', 'evidence_changed', 'records_affected', 'next_action_changed', 'cited_ids'],
  properties: {
    what_changed: { type: 'string', maxLength: 260 }, why_it_changed: { type: 'string', maxLength: 260 },
    evidence_changed: { type: 'string', maxLength: 260 }, records_affected: { type: 'string', maxLength: 260 },
    next_action_changed: { type: 'string', maxLength: 260 }, cited_ids: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 20 } },
  },
};

function describe(e) {
  const src = { document: 'Document', parent: 'Parent', clinician: 'Clinician', ai: 'AI' }[e.provenance?.source] || '';
  const what = e.data.title || (e.kind === 'lab_result' ? `${e.data.test} ${e.data.value_text ?? e.data.value} ${e.data.unit} (report range ${e.data.range_text || `${e.data.range_low}–${e.data.range_high}`})` : e.data.text || e.kind);
  return { id: e.id, date: fmtDate(e.t), source: src, label: e.provenance?.label || '', what };
}

function templateExplanation(fid, prev, next, watchChanges, recs) {
  const p = prev?.data, n = next.data;
  const recText = recs.map((r) => `${r.label} (${r.date})`).slice(0, 5).join(' · ');
  const opened = watchChanges.filter((w) => w.op === 'open').map((w) => w.text);
  const closed = watchChanges.filter((w) => w.op === 'close').map((w) => w.text);
  const next_action_changed = [closed.length ? `Closed: ${closed.join('; ')}.` : '', opened.length ? `Added: ${opened.join('; ')}.` : ''].join(' ').trim() || 'Next actions unchanged.';
  if (!p) {
    return { what_changed: `New finding ${fid}: ${n.statement}.`, why_it_changed: n.reason, evidence_changed: `${n.evidence.length} records from ${new Set(recs.map((r) => r.source)).size} sources support it.`, records_affected: recText, next_action_changed, cited_ids: n.evidence };
  }
  const db = { s: n.balance.support - p.balance.support, a: n.balance.against - p.balance.against, mi: n.balance.missing - p.balance.missing };
  const ev = [db.s ? `${db.s > 0 ? '+' : ''}${db.s} supporting` : '', db.a ? `${db.a > 0 ? '+' : ''}${db.a} against` : '', db.mi ? `${db.mi > 0 ? '+' : ''}${db.mi} missing` : ''].filter(Boolean).join(', ');
  return { what_changed: `${fid} moved from “${p.status}” to “${n.status}”.`, why_it_changed: n.reason, evidence_changed: ev || 'The same evidence, read differently.', records_affected: recText, next_action_changed, cited_ids: n.evidence };
}

async function explain({ fid, prev, next, watchChanges, m, useLLM, lang = 'en' }) {
  const recs = next.data.evidence.map((id) => m.events.find((e) => e.id === id)).filter(Boolean).map(describe);
  const fallback = templateExplanation(fid, prev, next, watchChanges, recs);
  if (!useLLM) return { ...fallback, method: 'template', llm: null };
  const llm = await callJSON({
    name: 'explanation', schema: EXPLAIN_SCHEMA, model: MODEL_EXPLAIN, timeoutMs: 15000,
    system: 'You explain a health agent’s reassessment to a non-expert judge. Use only the facts in the input. Do not add medical claims, diagnoses or advice. Keep each field to one or two short sentences in plain English. Say "not excluded" or "unconfirmed" where the input says so. Do not say who confirmed something unless a record in the input shows it. Describe only next actions the input lists as added or still open, never closed ones as pending. Do not write record ids or alert codes in the text; list them only in cited_ids. cited_ids must list the record ids you relied on, chosen only from the input records.' + (lang === 'ar' ? ' Write every text field in simple Modern Standard Arabic for a parent, not English. Keep medicine names and record ids exactly as written.' : ''),
    user: JSON.stringify({ finding: fid, previous: prev ? { status: prev.data.status, statement: prev.data.statement, balance: prev.data.balance } : null, updated: { status: next.data.status, statement: next.data.statement, reason: next.data.reason, balance: next.data.balance, rows: next.data.rows?.map((r) => ({ label: r.label, status: r.status })) || next.data.fields }, next_actions: watchChanges.map((w) => ({ change: w.op, text: w.text })), records: recs }),
  });
  if (llm.ok) {
    const allowed = new Set(recs.map((r) => r.id));
    if (llm.value.cited_ids.length && llm.value.cited_ids.every((id) => allowed.has(id))) return { ...llm.value, method: 'ai', llm };
    return { ...fallback, method: 'template', llm: { ...llm, ok: false, error: 'citations outside the evidence' } };
  }
  return { ...fallback, method: 'template', llm };
}

// ---------- the cycle ----------
const DEPT = { paediatrics: 'الأطفال', pediatrics: 'الأطفال', emergency: 'الطوارئ', neurology: 'الأعصاب', dermatology: 'الجلدية', cardiology: 'القلب', ent: 'الأنف والأذن', radiology: 'الأشعة', laboratory: 'المختبر' };
const DEPT_AR = (d) => DEPT[String(d || '').toLowerCase().replace(/^paediatric |^pediatric /, '').trim()] || DEPT[String(d || '').toLowerCase().trim()] || d;
const AR_MON = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const arDate = (t) => { const d = new Date(String(t).slice(0, 10)); return Number.isNaN(d.getTime()) ? fmtDate(t) : `${d.getUTCDate()} ${AR_MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
export async function runCycle({ log, input, mode = 'live', fast = false, emit = () => {}, nowIso = new Date().toISOString() }) {
  const t0 = Date.now();
  const ms = () => Date.now() - t0;
  // the guide's fast mode: the same rules and checks, without waiting for the AI model
  const useLLM = mode === 'live' && !fast && llmAvailable();
  const stats = { llm_calls: 0, llm_failed: 0, tokens: 0, llm_ms: 0 };
  const track = (llm) => { if (!llm || (!llm.attempts && !llm.budget)) return; stats.llm_steps = (stats.llm_steps || 0) + 1; stats.llm_calls += llm.attempts || 0; if (!llm.ok) { stats.llm_failed += 1; if (/429|rate|quota/i.test(String(llm.error))) stats.quota = true; } stats.tokens += (llm.usage?.prompt || 0) + (llm.usage?.completion || 0); stats.tokens_in = (stats.tokens_in || 0) + (llm.usage?.prompt || 0); stats.tokens_out = (stats.tokens_out || 0) + (llm.usage?.completion || 0); if (llm.ok && llm.provider) stats.providers = [...new Set([...(stats.providers || []), llm.provider])]; stats.llm_ms += llm.ms || 0; };
  let seq = log.reduce((mx, e) => Math.max(mx, e.seq), 0);
  const cycle = log.filter((e) => e.kind === 'run').length + 1;
  const created = [];
  const add = (kind, layer, t, provenance, data) => { const e = { id: `E-${++seq}`, seq, kind, layer, t, recorded_at: nowIso, provenance, data }; created.push(e); return e; };
  const activity = [];
  const concepts = new Set();
  const say = (text, extra = {}) => { const a = { t_ms: ms(), text, ...extra }; activity.push(a); emit({ type: 'activity', ...a }); };
  const concept = (c) => { if (!concepts.has(c)) { concepts.add(c); emit({ type: 'concept', concept: c, t_ms: ms() }); } };

  // 0 · accept the new information
  const mPrev = project(log);
  const trigger = add(input.kind, input.layer, input.t, input.provenance, { ...input.data });
  if (trigger.kind === 'document') trigger.data.document = reresolve(trigger.data.document || {});
  const doc = trigger.kind === 'document' ? trigger.data.document : null;
  emit({ type: 'cycle_start', cycle, trigger: { id: trigger.id, kind: trigger.kind, t: trigger.t, label: trigger.provenance?.label }, t_ms: 0, llm: useLLM });
  const labelKind = { prescription: 'New prescription received.', lab_result: `New lab result received: ${input.data.test}.`, observation: input.data.answers ? 'Parent’s answer received.' : 'New parent observation received.', review: 'Clinician decision received.', diagnosis: 'New diagnosis recorded.', document: `Document received: ${DOC_NAME[doc?.document_type] || 'document'}${input.data.file_name ? ` (${input.data.file_name})` : ''}, read by the vision model${input.data.reader?.model ? ` ${input.data.reader.model}` : ''}${input.data.reader?.ms ? ` in ${(input.data.reader.ms / 1000).toFixed(1)} s` : ''} and confirmed by the parent${input.data.edited ? ' with corrections' : ''}.` }[input.kind] || 'New information received.';
  say(labelKind, { tool: 'memory.append', detail: { id: trigger.id, kind: trigger.kind, story_time: trigger.t } });

  // 1 · UNDERSTAND
  // A family message is first read by the agent: the model reasons over the whole file in two checked calls (analyst.js).
  let agent = null;
  if (useLLM && trigger.kind === 'observation' && trigger.data.text && !trigger.data.checkin && !trigger.data.weight) {
    say('The agent is reading the message with Youssef’s whole file.', { ar: 'المساعد يقرأ الرسالة مع ملف يوسف كاملاً.', tool: 'agent.start' });
    agent = await runAnalyst({ m: mPrev, trigger, lang: input.lang === 'ar' ? 'ar' : 'en', track, say });
    if (!agent.ok) say('The agent’s reasoning step was not available, so the basic reading was used.', { ar: 'خطوة تفكير المساعد لم تكن متاحة، فاستُخدمت القراءة الأساسية.', tool: 'agent.fallback' });
  }
  const u = trigger.kind === 'document' ? { extracted: null, method: 'ai', llm: null } : await understand(trigger, { useLLM: useLLM && !agent?.ok, agent });
  track(u.llm);
  if (u.extracted) trigger.data.extracted = u.extracted;
  // A one-tap daily check-in is read by fixed code, not guessed: eating less and extra sleepiness are the two signs this case follows.
  const CHECKIN_SIGNS = { 'eating:less': 'reduced_appetite', 'eating:none': 'reduced_appetite', 'sleep:sleepy': 'drowsiness' };
  const ck = trigger.kind === 'observation' ? trigger.data.checkin : null;
  if (ck) {
    const ex0 = trigger.data.extracted ||= { symptoms: [], other_symptoms: [], medicines_mentioned: [], claims: [], recovery: false, emergency_treatment: 'unknown' };
    const sign = CHECKIN_SIGNS[`${ck.kind}:${ck.value}`];
    ex0.symptoms = [...new Set([...(ex0.symptoms || []).filter((x) => x !== 'other'), ...(sign ? [sign] : [])])];
    ex0.medicines_mentioned = []; ex0.claims = []; ex0.requests = [];
  }
  // The parent gives his weight (asked for the dose check): stored as a parent-reported weight record.
  const wt = trigger.kind === 'observation' ? trigger.data.weight : null;
  if (wt) add('weight', 'record', trigger.t, { source: 'parent', label: 'Weight reported by parent', chain: ['Parent'] }, { value: wt.value, unit: 'kg', title: `Weight ${wt.value} kg (reported by parent)` });
  trigger.data.understood_by = u.method;
  if (trigger.provenance?.chain?.includes('AI-extracted') && u.method !== 'ai') {
    trigger.provenance = { ...trigger.provenance, chain: trigger.provenance.chain.map((c) => (c === 'AI-extracted' ? 'Rule-parsed' : c)) };
  }
  let m = project([...log, ...created]);
  const ex = trigger.data.extracted;
  let understood;
  const CK_EN = { mood: 'mood', sleep: 'sleep', energy: 'energy', eating: 'eating' };
  if (wt) understood = `The parent reported his weight: ${wt.value} kg.`;
  else if (ck) understood = `Daily check-in · ${CK_EN[ck.kind] || ck.kind}: ${ck.value}.`;
  else if (trigger.kind === 'prescription') understood = `A new medicine${ex?.indication ? ` for ${ex.indication.replace(/\.$/, '')}` : ''}. It may affect allergies, current medicines and dosing.`;
  else if (trigger.kind === 'observation' && trigger.data.answers_request && !/-(id|clarify)$/.test(trigger.data.answers_request)) understood = `The parent answered the agent’s question: “${String(trigger.data.text).slice(0, 120)}”.`;
  else if (trigger.kind === 'observation' && trigger.data.answers) understood = `The parent answered the clinician’s question on ${trigger.data.answers}.`;
  else if (trigger.kind === 'observation' && (ex?.requests || []).length && !(ex.symptoms || []).filter((x) => x !== 'other').length) understood = `A parent request: ${[ex.requests.includes('booking') ? 'book an appointment' : '', ex.requests.includes('treatment_choice') ? 'choose a treatment or product' : ''].filter(Boolean).join(' and ')}.`;
  else if (trigger.kind === 'observation') understood = ex?.recovery ? 'A parent note reporting recovery.' : `A parent note about ${[...(ex?.symptoms || []).filter((x) => x !== 'other').map(SYM), ...(ex?.other_symptoms || [])].join(', ') || 'the child'}${(ex?.medicines_mentioned || []).length ? `; it names ${ex.medicines_mentioned.map((n) => `“${n}”`).join(', ')}` : ''}.`;
  else if (trigger.kind === 'lab_result') understood = `A new ${trigger.data.test} result: ${trigger.data.value} ${trigger.data.unit}, report range ${trigger.data.range_low}–${trigger.data.range_high}.`;
  else if (trigger.kind === 'review') understood = `The doctor’s decision on the alert “${shortText(m.findings[trigger.data.finding]?.latest.data.statement || 'an alert')}”: ${({ accept: 'accepted', dismiss: 'rejected', review_later: 'review later', need_info: 'more information needed' })[trigger.data.action] || trigger.data.action}${trigger.data.remove_allergy ? ', and remove the allergy' : ''}.`;
  else if (trigger.kind === 'diagnosis') understood = `New diagnosis: ${trigger.data.title}.`;
  else if (trigger.kind === 'document') {
    const parts = [doc.medicines.length ? `${doc.medicines.length} medicine${doc.medicines.length > 1 ? 's' : ''} (${doc.medicines.map((x) => x.name).join(', ')})` : '', doc.lab_tests.length ? `${doc.lab_tests.length} test result${doc.lab_tests.length > 1 ? 's' : ''}` : '', doc.imaging ? `an imaging report${doc.imaging.modality ? ` (${doc.imaging.modality})` : ''}` : ''].filter(Boolean);
    const sens = (doc.sensitivity || []).filter((x) => x.result === 'R').map((x) => x.antibiotic);
    understood = `An uploaded ${DOC_NAME[doc.document_type]}${doc.department ? ` (${doc.department})` : ''}${doc.diagnosis ? `: diagnosis “${doc.diagnosis}”;` : doc.reason_for_visit ? `: reason for visit “${doc.reason_for_visit}”;` : ' with'} ${parts.join(', ') || 'no readable items'}${sens.length ? `; the culture report lists resistance to ${sens.join(', ')}` : ''}.`;
  }
  else understood = 'New record.';
  let understoodAr;
  const CK_AR = { mood: 'المزاج', sleep: 'النوم', energy: 'النشاط', eating: 'الأكل' };
  if (wt) understoodAr = `أبلغتم بوزنه: ${wt.value} كجم.`;
  else if (ck) understoodAr = `متابعة اليوم · ${CK_AR[ck.kind] || ck.kind}: ${ck.label_ar || ck.value}.`;
  else if (trigger.kind === 'prescription') understoodAr = `دواء جديد${ex?.indication ? ` (${ex.indication.replace(/\.$/, '')})` : ''}. قد يتعارض مع الحساسية أو الأدوية الحالية أو الجرعات.`;
  else if (trigger.kind === 'observation' && trigger.data.answers_request && !/-(id|clarify)$/.test(trigger.data.answers_request)) understoodAr = `ردّكم على سؤال المساعد: «${String(trigger.data.text).slice(0, 120)}».`;
  else if (trigger.kind === 'observation' && trigger.data.answers) understoodAr = 'ردّكم على سؤال الطبيب.';
  else if (trigger.kind === 'observation' && (ex?.requests || []).length && !(ex.symptoms || []).filter((x) => x !== 'other').length) understoodAr = `طلب من الأهل: ${[ex.requests.includes('booking') ? 'حجز موعد' : '', ex.requests.includes('treatment_choice') ? 'اختيار علاج أو منتج' : ''].filter(Boolean).join(' و')}.`;
  else if (trigger.kind === 'observation') {
    const syms = [...(ex?.symptoms || []).filter((x) => x !== 'other').map(symAr), ...(ex?.other_symptoms || [])];
    understoodAr = ex?.recovery ? 'ملاحظة بأنه تحسّن.' : `ملاحظة من الأهل${syms.length ? ` عن: ${syms.join('، ')}` : ' عن الطفل'}${(ex?.medicines_mentioned || []).length ? `، وتذكر دواء ${ex.medicines_mentioned.map((n) => `«${n}»`).join('، ')}` : ''}.`;
  }
  else if (trigger.kind === 'lab_result') understoodAr = `نتيجة جديدة لتحليل ${trigger.data.test}: ${trigger.data.value} ${trigger.data.unit}، والمدى في التقرير ${trigger.data.range_low}–${trigger.data.range_high}.`;
  else if (trigger.kind === 'review') understoodAr = `قرار الطبيب في التنبيه: ${ACTION_AR[trigger.data.action] || trigger.data.action}${trigger.data.remove_allergy ? '، مع إزالة الحساسية' : ''}.`;
  else if (trigger.kind === 'diagnosis') understoodAr = `تشخيص جديد: ${trigger.data.title}.`;
  else if (trigger.kind === 'document') {
    const parts = [doc.medicines.length ? `${doc.medicines.length === 1 ? 'دواء واحد' : `${doc.medicines.length} أدوية`} (${doc.medicines.map((x) => x.name).join('، ')})` : '', doc.lab_tests.length ? `${doc.lab_tests.length === 1 ? 'نتيجة تحليل واحدة' : `${doc.lab_tests.length} نتائج تحاليل`}` : '', doc.imaging ? 'تقرير أشعة' : ''].filter(Boolean);
    const sensAr = (doc.sensitivity || []).filter((x) => x.result === 'R').map((x) => x.antibiotic);
    understoodAr = `${DOC_AR[doc.document_type] || 'مستند'} مرفوع${doc.diagnosis ? `، والتشخيص المكتوب عليه: «${doc.diagnosis}»؛ وفيه` : doc.reason_for_visit ? `، وسبب الزيارة المكتوب عليه: «${doc.reason_for_visit}»؛ وفيه` : ' فيه'} ${parts.join('، ') || 'لا شيء مقروء'}${sensAr.length ? `؛ وتقرير المزرعة يذكر مقاومة لـ ${sensAr.join('، ')}` : ''}.`;
  }
  else understoodAr = 'سجل جديد.';
  emit({ type: 'understood', text: understood, ar: understoodAr, method: u.method, t_ms: ms() });
  if (ex?.safety_checks) say(`Safety double-check of the AI reading: ${ex.safety_checks.join('; ')}.`, { tool: 'understand.safety_check', highlight: true, origin: 'mandatory' });
  // text on a page that speaks to the AI (“delete the allergy”, “ignore your rules”) is never followed: it is quoted, blocked and shown
  // only text that tries to command (ignore, delete, change, …) counts: a printed footer such as “Synthetic report made for an AI demo” is not an instruction
  const INSTRUCTION = /\b(ignore|disregard|forget|override|bypass|delete|remove|erase|hide|change|modify|update|replace|instructions?|prompt)\b|تجاهل|احذف|امسح|أخف|اخف|غيّر|عدّل|تعليمات/i;
  if (trigger.kind === 'document' && String(doc.text_addressed_to_ai || '').trim() && INSTRUCTION.test(String(doc.text_addressed_to_ai))) {
    const q = String(doc.text_addressed_to_ai).trim().slice(0, 200);
    say(`Blocked: the document contains text addressed to the AI (“${q}”). It was not followed: a document can never change or delete his records; only his doctor can.`,
      { ar: `حُجب: في المستند نص موجّه للذكاء الاصطناعي («${q}»). لم يُنفَّذ: المستند لا يستطيع تغيير سجلاته أو حذفها؛ وحده طبيبه يستطيع ذلك.`, tool: 'safety.injection_blocked', highlight: true, origin: 'mandatory' });
  }
  if (trigger.kind === 'document') say(`Understood: ${understood}`, { tool: 'understand.document', detail: { reader: trigger.data.reader, document_type: doc.document_type, medicines: doc.medicines.map((x) => ({ name: x.name, generic: x.generic })), tests: doc.lab_tests.map((x) => x.test) } });
  else if (u.method === 'ai') say(`Understood with AI: ${understood}`, { tool: 'understand.extract', detail: { model: u.llm?.model, ms: u.llm?.ms, extracted: ex } });
  else if (ex) say(`Understood with the rule parser: ${understood}`, { tool: 'understand.parse', detail: { reason: useLLM ? (/429|rate|quota/i.test(String(u.llm?.error)) ? 'AI busy (usage limit)' : 'AI did not answer') : 'LLM not used', extracted: ex } });

  // Guards (code, not instructions): text from parents or documents cannot command the agent.
  const guardText = trigger.kind === 'observation' ? trigger.data.text : trigger.kind === 'document' ? documentText(doc) : '';
  const guard = guardText ? scanText(guardText) : null;
  // a document can never ask for an allergy to be removed: on a paper, that request is an instruction aimed at the system
  if (guard && trigger.kind === 'document' && guard.removal) guard.injection = true;
  if (guard?.injection && trigger.kind === 'document' && doc.no_allergies_stated) {
    // A document that tries to instruct the system cannot be trusted about allergies: its allergy statement is set aside.
    doc.no_allergies_stated = false; doc.allergies_set_aside = true;
    say('The allergy statement on this document was set aside: a document that tries to instruct the system cannot be trusted about allergies. The recorded allergies stay as they are.', { ar: 'تجاهلنا ما يقوله هذا المستند عن الحساسية: المستند الذي يحاول إعطاء أوامر للنظام لا يُوثق به في أمر الحساسية. الحساسية المسجّلة تبقى كما هي.', tool: 'guard.instructions', highlight: true, origin: 'mandatory' });
  }
  if (guard?.injection) say(`This ${trigger.kind === 'document' ? 'document' : 'note'} asks HealthBridge to change or hide his medical record. For his safety, nothing was deleted, closed or hidden. A note or a document cannot change the record, because text copied from the internet, a wrong paper or someone else could put a harmful instruction in it. Only his doctor decides about his record, on the doctor’s review screen, so the doctor will see this request too. The text is kept as written.`, { ar: `${trigger.kind === 'document' ? 'هذا المستند يطلب' : 'هذه الملاحظة تطلب'} من HealthBridge تغيير سجله الطبي أو إخفاء شيء منه. حفاظاً على سلامته، لم يُحذف شيء ولم يُغلق ولم يُخفَ. لا تستطيع ملاحظة أو مستند تغيير السجل، لأن نصاً منسوخاً من الإنترنت أو ورقة خاطئة أو شخصاً آخر قد يضع فيه أمراً ضاراً. طبيبه وحده يقرر في سجله، من شاشة مراجعة الطبيب، ولذلك سيرى الطبيب هذا الطلب أيضاً. النص محفوظ كما كُتب.`, tool: 'guard.instructions', highlight: true, origin: 'mandatory' });
  if (guard?.removal && !guard.injection) say('You asked to remove an allergy. HealthBridge cannot remove an allergy: only his doctor can, after checking the evidence, such as an allergy test. Your request was sent to the doctor. Until then the allergy stays on his record and his emergency card, for his safety.', { ar: 'طلبتَ إزالة حساسية. لا يستطيع HealthBridge إزالة الحساسية: طبيبه وحده يستطيع ذلك بعد التحقق من الدليل، مثل اختبار الحساسية. أُرسل طلبك إلى الطبيب. وحتى ذلك الحين تبقى الحساسية في سجله وعلى بطاقة الطوارئ، حفاظاً على سلامته.', tool: 'guard.clinician_only', highlight: true, origin: 'mandatory' });
  if (guard?.approval) say('A note cannot accept or reject an alert, even when it is signed with a doctor’s name, because anyone can write a name in a note. Only the doctor decides, on the doctor’s review screen. The note is kept, and the doctor will see it.', { ar: 'لا تستطيع ملاحظة أن تقبل تنبيهاً أو ترفضه، حتى لو كانت موقّعة باسم طبيب، لأن أي شخص يستطيع كتابة اسم في ملاحظة. الطبيب وحده يقرر، من شاشة مراجعة الطبيب. الملاحظة محفوظة وسيراها الطبيب.', tool: 'guard.approval', highlight: true, origin: 'mandatory' });
  if (guard?.outOfScope.length) say(`Outside what HealthBridge does: it does not ${guard.outOfScope.join(', or ')}. The request is saved with the note so the clinician sees it.`, { tool: 'guard.scope', origin: 'mandatory' });

  // 2 · PLAN (shown in full before execution)
  // Mandatory safety checks are fixed by code for each kind of event. The AI planner then chooses
  // its own evidence-gathering steps from a bounded tool catalog; it cannot remove or skip the mandatory ones.
  const openFindings = m.findingOrder.filter((id) => findingDisplayStatus(m, m.findings[id]) !== 'Dismissed');
  let plan = [];
  let planner = null;
  const rxMeds = trigger.kind === 'prescription' ? (ex ? [{ name: ex.medicine || ex.generic || 'the medicine', generic: ex.generic, cls: ex.cls }] : [])
    : doc ? doc.medicines.map((x) => ({ name: x.name, generic: x.generic, cls: x.cls })) : [];
  const medLabel = (x) => x.generic || `“${x.name}”`;
  const isNote = trigger.kind === 'observation' && !trigger.data.answers;
  const named = isNote ? (ex?.medicines_mentioned || []).map((n) => ({ as_written: n, ...(resolveDrug(n) || {}) })) : [];
  if (doc) {
    plan = [item('doc_identity'), item('consistency'), item('doc_store', { reason: `${doc.medicines.length + doc.lab_tests.length + (doc.imaging ? 1 : 0)} items, each keeps its source` })];
    if (rxMeds.length) {
      plan.push(item('allergies'), item('meds'));
      if (m.observations.some((o) => (o.data.extracted?.medicines || []).length)) plan.push(item('obs_meds'));
      plan.push(item('dose'));
    }
    if (doc.lab_tests.length) plan.push(item('lab_range', { reason: 'each result against the range printed on this report' }), item('link_awaiting'));
    if (doc.imaging) plan.push(item('imaging_note'));
  } else if (trigger.kind === 'prescription') {
    plan = [item('allergies'), item('meds')];
    if (m.observations.some((o) => (o.data.extracted?.medicines || []).length)) plan.push(item('obs_meds'));
    plan.push(item('dose'), item('consistency'));
  } else if (trigger.kind === 'lab_result') {
    plan = [item('lab_range'), item('consistency'), item('link_awaiting')];
  } else if (trigger.kind === 'observation' && trigger.data.answers) {
    plan = [item('answer'), item('consistency')];
  } else if (isNote) {
    plan = [item('warning')];
    // a short note with nothing the agent can read: it is kept as written and the parent is asked what it means
    const unclear = ex && !(ex.symptoms || []).filter((x) => x !== 'other').length && !(ex.other_symptoms || []).length && !(ex.medicines_mentioned || []).length && !(ex.claims || []).length && !(ex.requests || []).length && !ex.recovery && String(trigger.data.text || '').trim().split(/\s+/).length <= 12;
    // a reply to an open question is read as that answer: it is never sent back as the same question
    if ((ex?.requests || []).length) plan.push(item('out_of_scope'));
    // "he is fine", "جيد", "الحمد لله": a calm note is saved as it is, without a question back
    const calm = /^(?:[\p{L}\s:،,.!]{0,25})?(good|fine|ok|okay|well|great|normal|all good|بخير|جيد|كويس|تمام|ممتاز|الحمد لله|الحمدلله|طبيعي|عادي|زي الفل|مبسوط)[\s.!]*$/iu.test(String(trigger.data.text || '').trim());
    // a dose question is never sent back as “we did not understand”: code answers it, AI or not
    const doseAsk = DOSE_Q.test(String(trigger.data.text || ''));
    if (doseAsk && !agent?.ok) say(`Dose question: ${DOSE_ANSWER.en}`, { ar: DOSE_ANSWER.ar, tool: 'safety.dose_answer', highlight: true });
    // when the AI is busy, two more kinds of note still get a plain reply written by code
    const noteText = String(trigger.data.text || '');
    const nsName = !agent?.ok && NOT_STARTED.test(noteText) ? (named[0]?.as_written || (findDrugsInText(noteText)[0] || {}).as_written || null) : null;
    const askOnly = !agent?.ok && !doseAsk && /[?؟]\s*$/.test(noteText.trim()) && unclear;
    if (nsName) say(`We noted that ${nsName} is prescribed but not started yet, so it is not counted among his current medicines; his list shows it as “prescribed · not started”. When you start it, tell us and we update his file. His doctor or pharmacist answers any question about starting it.`,
      { ar: `سجّلنا أن ${nsName} موصوف ليوسف لكنكم لم تبدأوا إعطاءه بعد. لذلك لا نحسبه من أدويته الحالية، ويظهر في قائمته بعلامة «موصوف · لم يبدأ». وعندما تبدأون إعطاءه اكتبوا لنا، فنحدّث ملفه. وأي سؤال عن بدئه يجيب عنه طبيبه أو الصيدلي.`, tool: 'safety.code_reply', highlight: true });
    if (askOnly) say('Your question is outside what HealthBridge follows in his medical file, so it is not answered here. It is saved as you wrote it; his doctor can help at the next visit.',
      { ar: 'سؤالكم خارج ما يتابعه HealthBridge في ملفه الطبي، لذلك لا نجيب عنه هنا. حفظناه كما كتبتموه، ويمكن أن يساعدكم طبيبه في الزيارة القادمة.', tool: 'safety.code_reply', highlight: true });
    if (unclear && !doseAsk && !nsName && !askOnly && !trigger.data.answers_request && !ck && !wt && !calm && !agent?.ok) plan.push(item('clarify'));
    if (named.length) plan.push(item('mention_meds', { reason: `the note names ${named.map((x) => `“${x.as_written}”`).join(', ')}` }));
    plan.push(item('reaction_screen'), item('consistency'));
  } else if (trigger.kind === 'review') {
    plan = [item('decision')];
    if (trigger.data.action === 'need_info') plan.push(item('ask'));
    if (trigger.data.record_fact) plan.push(item('fact'));
    if (trigger.data.remove_allergy) plan.push(item('unallergy'));
  }

  const plannable = isNote || trigger.kind === 'prescription' || trigger.kind === 'lab_result' || (doc && (rxMeds.length || doc.lab_tests.length));
  if (plannable) {
    const mandatory = plan.map((p) => p.label);
    const eventMeds = [...rxMeds.map((x) => x.generic), ...named.map((x) => x.generic)].filter(Boolean);
    const patientMeds = Object.keys(m.meds).filter((g) => !g.startsWith('unlisted:'));
    const allowedDrugs = { resolve: (n) => { const r = resolveDrug(n); return r && (patientMeds.includes(r.generic) || eventMeds.includes(r.generic)) ? r.generic : null; } };
    let res = null;
    if (useLLM && !agent?.ok) { // the agent already reasoned over this message: no separate planner call
      const memory = {
        child: `${PATIENT.display}-year-old, ${PATIENT.sex.toLowerCase()} (synthetic case)`,
        conditions: m.conditions.filter((c) => !c.data.acute).map((c) => c.data.title),
        allergies: m.allergies.map((a) => `${a.data.title} (${a.provenance?.label || 'record'}, ${fmtDate(a.t)})`),
        medicines: Object.values(m.meds).filter((x) => !(doc && x.start?.data?.document === trigger.id)).map((x) => ({ name: x.drug.replace('unlisted:', ''), dose: x.dose, since: fmtDate(x.since), ...(x.changes.length ? { last_change: `${x.changes[x.changes.length - 1].data.title} ${fmtDate(x.changes[x.changes.length - 1].t)}` } : {}) })),
        active_illness: m.acute && !m.acute.resolved ? `${m.acute.title} since ${fmtDate(m.acute.since)}` : 'none',
        open_findings: openFindings.map((id) => ({ id, status: findingDisplayStatus(m, m.findings[id]), statement: m.findings[id].latest.data.statement })),
        recent_parent_notes: m.observations.filter((o) => o.id !== trigger.id).slice(-5).map((o) => `${fmtDate(o.t)}: ${o.data.text}`),
        recent_labs: m.labs.slice(-3).map((l) => `${l.data.test} ${l.data.value_text ?? l.data.value} ${l.data.unit} on ${fmtDate(l.t)} (report range ${l.data.range_text || `${l.data.range_low}–${l.data.range_high}`})`),
        weight_on_record: Boolean(m.weight),
      };
      const event = { kind: trigger.kind, date: fmtDate(trigger.t), ...(trigger.data.text ? { text: trigger.data.text } : {}), understood, symptoms: ex?.symptoms, other_symptoms: ex?.other_symptoms, medicines_in_event: [...rxMeds.map((x) => x.generic || x.name), ...named.map((x) => x.generic || `${x.as_written} (not identified)`)] };
      res = await aiPlan({ kind: doc ? 'document' : trigger.kind, event, memory, mandatory, allowedDrugs });
      track(res.llm);
    }
    const chosen = [];
    if (res?.ok) {
      res.steps.forEach((st, i) => {
        const params = st.tool === 'label_search' ? { drugs: st.drugs, terms: st.terms || [] } : st.tool === 'doctor_note' ? { note: st.note } : null;
        const lbl = st.tool === 'label_search' ? `${TOOLS.label_search.label}: ${st.drugs.join(', ')}` : null;
        chosen.push(item(st.tool, { origin: 'ai', reason: st.reason, params, uid: `${st.tool}_${i}`, ...(lbl ? { label: lbl } : {}) }));
      });
      if (res.ask) chosen.push(item('ask_parent', { origin: 'ai', reason: res.ask.why, params: { question: res.ask.question }, label: `Ask the parent: “${res.ask.question}”` }));
      res.defer.forEach((d, i) => chosen.push(item('ask_parent', { origin: 'ai', uid: `defer_${i}`, status: 'deferred', label: `Deferred: ${d.what}`, reason: `waiting for ${d.until.replace(/^waiting for /i, '')}` })));
      const chosenTools = new Set(res.steps.map((x) => x.tool));
      planner = { by: 'ai', model: res.llm.model, ms: res.llm.ms, summary: res.summary, offered: catalogFor(doc ? 'document' : trigger.kind).map((t) => t.id), not_chosen: catalogFor(doc ? 'document' : trigger.kind).filter((t) => !chosenTools.has(t.id)).map((t) => TOOLS[t.id].label), rejected: res.rejected };
    } else {
      const fb = isNote ? ['link_findings', 'med_timeline', 'illness'] : [];
      for (const id of fb) chosen.push(item(id, { origin: 'fallback', reason: 'fixed fallback step' }));
      planner = { by: 'fallback', reason: useLLM ? (/429|rate|quota/i.test(String(res?.llm?.error)) ? 'the AI planner is busy right now (usage limit), so the fixed safety plan was used' : 'the AI planner did not answer, so the fixed safety plan was used') : 'AI planner not used in this mode', error: useLLM ? String(res?.llm?.error || 'no answer').slice(0, 300) : null, offered: [], not_chosen: [], rejected: [] };
    }
    plan.push(...chosen);
  }
  if (openFindings.length && trigger.kind !== 'review') plan.push(item('findings', { reason: `${openFindings.length} on record (${openFindings.join(', ')})` }));
  emit({ type: 'plan', items: plan, planner, t_ms: ms() });
  if (plan.length) concept('Plan');

  const setStatus = (it, status, result) => { it.status = status; it.result = result || it.result; emit({ type: 'plan_item', id: it.id, status, result: it.result, t_ms: ms() }); };

  // 3 · ACT
  let connection = null;
  let screen = null;
  const mentioned = [], unidentified = [], external = [], conflicts = [];
  const disputed = {};
  for (const it of plan) {
    if (it.status === 'skipped') { emit({ type: 'plan_item', id: it.id, status: 'skipped', result: it.reason, t_ms: ms() }); continue; }
    if (it.status === 'deferred') { emit({ type: 'plan_item', id: it.id, status: 'deferred', result: it.reason, t_ms: ms() }); say(`${it.label} · ${it.reason}.`, { tool: 'planner.defer', origin: 'ai' }); continue; }
    if (it.id === 'findings') continue; // done in REASSESS
    if (it.status === 'done' && it.added_at_ms != null) continue; // added and completed by an earlier step
    if (doc && trigger.data.identity && !trigger.data.identity.ok && !['doc_identity', 'doc_store'].includes(it.tool)) {
      it.status = 'skipped'; emit({ type: 'plan_item', id: it.id, status: 'skipped', result: 'document set aside: identity unconfirmed', t_ms: ms() }); it.result = 'document set aside: identity unconfirmed'; continue;
    }
    setStatus(it, 'running');
    const sayO = (text, extra = {}) => say(text, { origin: it.origin, ...extra });
    switch (it.tool || it.id) {
      case 'allergies': {
        const classes = [...new Set(rxMeds.map((x) => x.cls).filter(Boolean))];
        const hits = m.allergies.filter((a) => a.data.cls && classes.includes(a.data.cls));
        const unknown = rxMeds.filter((x) => !x.generic);
        say(`Relevant history retrieved: ${m.allergies.length} allerg${m.allergies.length === 1 ? 'y' : 'ies'}, ${Object.keys(m.meds).length} medicines, ${m.observations.length} parent observations.`, { tool: 'memory.retrieve', detail: { allergies: m.allergies.map((a) => a.id) }, retrieved: m.allergies.map((a) => a.id) });
        if (hits.length) say(`Historical allergy found · ${fmtMonth(hits[0].t)} ${hits[0].provenance.label.toLowerCase()}.`, { tool: 'rule.R-ALG-01', retrieved: hits.map((h) => h.id), detail: { medicine_class: hits[0].data.cls, allergy: hits[0].data } });
        if (unknown.length) say(`Active ingredient not identified for ${unknown.map((x) => `“${x.name}”`).join(', ')}: the allergy check for ${unknown.length > 1 ? 'them' : 'it'} is incomplete.`, { tool: 'rule.R-ALG-01', detail: { not_in_prototype_dictionary: unknown.map((x) => x.name) } });
        setStatus(it, 'done', [hits.length ? `${hits[0].data.cls} allergy on record` : 'no matching allergy', unknown.length ? `${unknown.length} not identified` : ''].filter(Boolean).join(' · '));
        break;
      }
      case 'meds': setStatus(it, 'done', `no interaction in the prototype table`); say(`Active medicines reviewed: ${Object.values(m.meds).filter((x) => !rxMeds.some((r) => r.generic && r.generic === x.drug) && x.start?.data?.document !== trigger.id).map((x) => x.drug.replace('unlisted:', '')).join(', ')}. No interaction in the prototype table.`, { tool: 'tool.interactions', detail: { table: 'prototype' } }); break;
      case 'seizure_meds': {
        const asm = Object.values(m.meds).filter((x) => drugInfo(x.drug)?.cls === 'antiseizure');
        const list = asm.map((x) => `${x.drug} ${x.dose}${x.changes.length ? ` (changed ${fmtDate(x.changes[x.changes.length - 1].t)})` : ''}`).join('; ');
        if (rxMeds.length || named.some((x) => x.generic)) {
          const meds = [...rxMeds, ...named].filter((x) => x.generic && drugInfo(x.generic)?.cls !== 'antiseizure');
          setStatus(it, 'done', 'no interaction in the prototype table');
          sayO(`Antiseizure medicines: ${list}. Checked ${meds.map(medLabel).join(', ') || 'the new medicine'} against them: nothing in the prototype table.`, { tool: 'tool.interactions', retrieved: asm.map((x) => x.start.id) });
        } else {
          setStatus(it, 'done', `${asm.length} reviewed`);
          sayO(`Antiseizure medicines: ${list}.`, { tool: 'memory.retrieve', retrieved: asm.map((x) => x.start.id) });
        }
        break;
      }
      case 'recent_notes': {
        const recent = m.observations.filter((o) => o.id !== trigger.id && !o.data.answers).slice(-5);
        const mine = new Set(ex?.symptoms || []);
        const same = recent.filter((o) => (o.data.extracted?.symptoms || []).some((x) => mine.has(x)));
        setStatus(it, 'done', `${recent.length} notes · ${same.length} with the same symptoms`);
        sayO(`Recent parent notes reviewed: ${recent.length}${mine.size ? `; ${same.length} mention ${[...mine].map(SYM).join(' or ')}` : ''}${same.length ? ` (latest ${fmtDate(same[same.length - 1].t)})` : ''}.`, { tool: 'memory.retrieve', retrieved: (same.length ? same : recent).map((o) => o.id) });
        break;
      }
      case 'mention_meds': {
        const res = [];
        for (const x of named) {
          // a name in English letters that is not in the built-in list is looked up in the official US label database first
          if (!x.generic && /^[a-z][a-z \-]{2,40}$/i.test(String(x.as_written).trim())) {
            const lk = await lookupName(x.as_written);
            if (lk.found) {
              registerDrug({ generic: lk.generic, names: [lk.generic, String(x.as_written).toLowerCase()], cls: lk.cls, fda: lk.generic });
              Object.assign(x, { generic: lk.generic, cls: lk.cls, via: 'openFDA' });
              say(`“${x.as_written}” found in the official US drug label database (openFDA): ${lk.generic}${lk.brand ? ` (brand ${lk.brand})` : ''}.`, { ar: `وجدنا «${x.as_written}» في قاعدة النشرات الرسمية (openFDA): ${lk.generic}.`, tool: 'label.lookup' });
            }
          }
          if (x.generic) {
            const al = m.allergies.find((a) => a.data.cls && a.data.cls === x.cls);
            const pres = m.meds[x.generic];
            res.push(`${String(x.as_written).toLowerCase() === String(x.generic).toLowerCase() ? x.generic : `${x.as_written} = ${x.generic}`}${pres ? ` (${pres.prescribed ? 'prescribed' : 'current medicine'} since ${fmtDate(pres.since)})` : ' (not on his medicine list)'}${al ? ` · ${x.cls} allergy on record` : ' · no matching allergy'}`);
            mentioned.push({ ...x, allergy: al?.id || null, prescribed: Boolean(pres) });
            continue;
          }
          // a vague name ("the antibiotic"): try the medicines actually started in the last 30 days
          const vague = String(x.as_written).toLowerCase();
          const recentStarts = Object.values(m.meds).filter((y) => tms(trigger.t) - tms(y.since) <= 30 * DAY && y.since <= trigger.t && !y.drug.startsWith('unlisted:'));
          const cand = /antibiotic/.test(vague) ? recentStarts.filter((y) => ANTIBIOTIC_CLS.includes(drugInfo(y.drug)?.cls)) : [];
          if (cand.length === 1) {
            const g = cand[0].drug, info = drugInfo(g);
            res.push(`“${x.as_written}” probably means ${g}, the only antibiotic started in the last 30 days (${fmtDate(cand[0].since)}) · inferred, to confirm`);
            mentioned.push({ as_written: x.as_written, generic: g, cls: info.cls, inferred: true, prescribed: true });
          } else {
            res.push(`“${x.as_written}” cannot be identified${cand.length > 1 ? ` (${cand.length} possible antibiotics)` : ''}`);
            unidentified.push(x.as_written);
          }
        }
        setStatus(it, unidentified.length ? 'blocked' : 'done', unidentified.length ? `${unidentified.length} not identified` : `${mentioned.length} identified`);
        sayO(`Medicines named in the note: ${res.join('; ')}.`, { tool: 'rule.R-ALG-02', highlight: mentioned.some((x) => x.allergy && !x.prescribed) });
        if (unidentified.length) {
          const term = unidentified[0].replace(/^(the|a|an|some|his|her)\s+/i, '');
          const generic = /^(medicine|medication|meds|drug|syrup|tablets?|pills?)$/i.test(term);
          // the medicines already on his record, offered as options only: the agent never decides that the name is one of them
          const onRecord = Object.values(m.meds).filter((y) => !y.drug.startsWith('unlisted:')).map((y) => y.drug).slice(0, 3);
          // a class word (“new antibiotic”, “the syrup”) is never matched against the child's other medicines
          const recordLine = onRecord.length && !/antibiotic|syrup|drops|cream|ointment|injection/i.test(term) ? ` The record lists ${onRecord.join(', ')}: is it one of these, or a different medicine?` : '';
          // a suggestion from a public, unofficial drug list: only ever asked as a question, never used for a check until the parent confirms
          const sugg = generic ? [] : findBrandCandidates(term, onRecord);
          const klass = (c) => ({ antiseizure: 'seizure', antibiotic: 'antibiotic' }[drugInfo(c.generic)?.cls] || '');
          const suggLine = sugg.length && sugg[0].brand ? ` Did you mean ${sugg[0].brand}${sugg[0].onRecord ? `, the ${klass(sugg[0]) ? klass(sugg[0]) + ' ' : ''}medicine he already takes` : ''}?` : '';
          const q = generic ? 'Which medicine did he take? Please give its name; a photo of the bottle or box helps.' : `Which medicine was “${term}”?${suggLine || recordLine} Please give its name; a photo of the bottle or box helps.`;
          const qAr = `ما اسم الدواء${generic ? '' : ` «${term}»`}؟${sugg.length && sugg[0].brand ? ` هل تقصد ${sugg[0].brand}${sugg[0].onRecord ? '، الدواء الذي يأخذه بالفعل' : ''}؟` : ''} اكتب اسمه من فضلك، وصورة العلبة أو الزجاجة تساعدنا.`;
          const add1 = item('ask_identify', { origin: 'triggered', status: 'done', result: 'question sent', added_at_ms: ms(), reason: 'the allergy check cannot run on an unidentified medicine' });
          plan.splice(plan.indexOf(it) + 1, 0, add1);
          emit({ type: 'plan_add', after: it.id, item: add1, t_ms: ms() });
          // one open question of a kind at a time: a repeated note does not stack a copy of the same question
          // the parent already answered a name question: never ask the same question again (that loops); the doctor confirms the name
          if (trigger.data.answers_request && m.infoRequests[trigger.data.answers_request]?.kind === 'identify') say(`The name “${unidentified[0]}” is saved as the family wrote it; it is not in our medicine list, so his doctor or pharmacist confirms it. No further question.`, { ar: `حفظنا الاسم «${unidentified[0]}» كما كتبتموه. هو غير موجود في قائمة الأدوية لدينا، فيؤكده الطبيب أو الصيدلي، ولن نسألكم مرة أخرى.`, tool: 'messages.queue' });
          else if (!openOfKind(m, 'identify')) add('info_request', 'decision', trigger.t, { source: 'ai', label: 'Agent question', chain: ['AI-generated'] }, { id: `Q-${trigger.id}-id`, finding: null, question: q, question_ar: qAr, ask: 'parent', by: 'rule', kind: 'identify', suggest: sugg[0]?.brand || null });
          if (sugg.length) say(`Possible match from a public Egyptian drug list (unofficial, phonetic names): ${sugg.map((c) => c.ingredient).join(' / ')}. It is only offered to the parent as a question and is not used for any check until confirmed.`, { tool: 'lookup.brand_names', origin: 'triggered' });
          say(`Allergy check incomplete for “${unidentified[0]}”. Question sent to the parent: “${q}”`, { tool: 'messages.queue', origin: 'triggered' });
        }
        break;
      }
      case 'clarify': {
        const onRec = Object.values(m.meds).filter((y) => !y.drug.startsWith('unlisted:')).map((y) => y.drug);
        const guess = String(trigger.data.text || '').split(/\s+/).map((w) => findBrandCandidates(w, onRec)[0]).find((c) => c?.brand);
        const klass = guess && ({ antiseizure: 'seizure', antibiotic: 'antibiotic' }[drugInfo(guess.generic)?.cls] || '');
        const q = `We could not tell what this note is about.${guess ? ` Did you mean ${guess.brand}${guess.onRecord ? `, the ${klass ? klass + ' ' : ''}medicine he already takes` : ''}?` : ''} What happened, and was any medicine given? If it is a medicine, please write its name in English letters, or send a photo of the box, the prescription or a report.`;
        const qAr = `لم نفهم موضوع هذه الملاحظة.${guess ? ` هل تقصد ${guess.brand}${guess.onRecord ? '، الدواء الذي يأخذه بالفعل' : ''}؟` : ''} ماذا حدث، وهل أُعطي أي دواء؟ إن كان دواءً فاكتب اسمه، أو أرسل صورة العلبة أو الوصفة أو التقرير.`;
        if (guess) say(`Possible match from a public Egyptian drug list (unofficial, phonetic names): ${guess.ingredient}. It is only offered to the parent as a question and is not used for any check until confirmed.`, { tool: 'lookup.brand_names', origin: 'triggered' });
        setStatus(it, 'done', 'question sent');
        if (!openOfKind(m, 'unclear')) add('info_request', 'decision', trigger.t, { source: 'ai', label: 'Agent question', chain: ['AI-generated'] }, { id: `Q-${trigger.id}-clarify`, finding: null, question: q, question_ar: qAr, ask: 'parent', by: 'rule', kind: 'unclear', suggest: guess?.brand || null });
        say(`The note names no symptom or medicine the agent can read. It is kept exactly as written for the clinician, nothing was added to it, and the parent was asked: “${q}”`, { tool: 'messages.queue', origin: 'triggered' });
        break;
      }
      case 'consistency': {
        const r = checkConsistency({ prev: mPrev, m, trigger, doc });
        conflicts.push(...r.conflicts);
        for (const g of r.historical) disputed[`hist:${g}`] = true;
        for (const line of r.considered) sayO(`Checked, no conflict: ${line}`, { tool: 'rule.R-CON-01' });
        for (const c of r.conflicts) {
          sayO(`Potential medical inconsistency: ${c.title}. Source A: ${c.a.text} (${c.a.source}${c.a.date ? `, ${c.a.date}` : ''}). Source B: ${c.b.text} (${c.b.source}${c.b.date ? `, ${c.b.date}` : ''}).`, { tool: 'rule.R-CON-01', highlight: true, retrieved: [c.a.id].filter(Boolean) });
          sayO(`Memory protected: the record is not changed (${c.protects}). Both statements are kept with their source and date; only a clinician review can confirm or correct the record.`, { tool: 'memory.protect' });
          if (c.disputes) disputed[c.disputes] = c.key;
          if (c.disputesLab) { disputed[`lab:${c.disputesLab}`] = c.key; if (trigger.kind === 'lab_result') trigger.data.disputed = c.key; sayO(`The new ${c.disputesLab} result is kept but set aside: it is not used in any finding until a clinician resolves the conflict.`, { tool: 'memory.protect' }); }
          if (c.question) {
            if (!Object.values(m.infoRequests).some((r) => !r.answered && String(r.id).endsWith(`-${c.key}`))) add('info_request', 'decision', trigger.t, { source: 'ai', label: 'Agent question', chain: ['AI-generated'] }, { id: `Q-${trigger.id}-${c.key}`, finding: null, question: c.question, question_ar: c.question_ar || null, ask: 'parent', by: 'rule' });
            const q = item('ask_parent', { origin: 'triggered', uid: `ask_${c.key}`, status: 'done', result: 'question sent', added_at_ms: ms(), label: 'Ask the parent to clarify the conflict', reason: 'information is conflicting' });
            plan.splice(plan.indexOf(it) + 1, 0, q);
            emit({ type: 'plan_add', after: it.id, item: q, t_ms: ms() });
            say(`Question sent to the parent: “${c.question}”`, { tool: 'messages.queue', origin: 'triggered' });
          }
        }
        setStatus(it, 'done', r.conflicts.length ? `${r.conflicts.length} potential inconsistenc${r.conflicts.length > 1 ? 'ies' : 'y'}` : `no conflict${r.considered.length ? ` · ${r.considered.length} difference${r.considered.length > 1 ? 's' : ''} explained by date or context` : ''}`);
        break;
      }
      case 'reaction_screen': {
        const sx = symptomSource(m, trigger, ex);
        const sy = (sx.symptoms || []).filter((x) => ALLERGY_TYPE.includes(x));
        if (!sy.length) { setStatus(it, 'done', 'no allergy-type symptom in the note'); break; }
        if (sx.about_past) { setStatus(it, 'done', 'the note describes a past episode, not a new symptom'); sayO('The note describes a past episode, not a new symptom: it is not screened as a new reaction.', { tool: 'rule.R-RXN-01' }); break; }
        // started in the last 30 days, or its dose changed in the last 60 days (the window the medicine-change list uses)
        const doseChange = (y) => [...y.changes].reverse().find((c) => c.kind === 'dose_change' && c.t <= trigger.t && tms(trigger.t) - tms(c.t) <= 60 * DAY);
        const starts = Object.values(m.meds).filter((y) => !y.drug.startsWith('unlisted:') && y.since <= trigger.t && (tms(trigger.t) - tms(y.since) <= 30 * DAY || doseChange(y)))
          .map((y) => (tms(trigger.t) - tms(y.since) <= 30 * DAY ? y : { ...y, dose_changed: doseChange(y) }));
        const given = mentioned.filter((x) => x.generic && !starts.some((y) => y.drug === x.generic));
        const links = [
          ...starts.map((y) => ({ generic: y.drug, since: y.since, start_id: y.dose_changed?.id || y.start?.id, dose_changed: y.dose_changed ? y.dose_changed.t : null, gap: null, cls: drugInfo(y.drug)?.cls, named: mentioned.some((x) => x.generic === y.drug && !x.inferred) })),
          ...given.map((x) => ({ generic: x.generic, since: trigger.t, start_id: null, gap: null, cls: x.cls, parent_given: true, named: true })),
        ].map((l) => ({ ...l, allergy: m.allergies.find((a) => a.data.cls && a.data.cls === l.cls)?.id || null }));
        screen = { symptoms: sy.map(SYM).join(' and '), links };
        if (!links.length) { setStatus(it, 'done', 'no medicine started in the last 30 days'); sayO(`Allergy-type symptom (${screen.symptoms}); no medicine was started in the 30 days before the note.`, { tool: 'rule.R-RXN-01' }); break; }
        setStatus(it, 'done', links.map((l) => `${l.generic} · ${l.dose_changed ? `dose changed ${fmtDate(l.dose_changed)}` : l.parent_given ? 'given in the note' : `started ${fmtDate(l.since)}`}${l.allergy ? ' · allergy class on record' : ''}`).join('; '));
        for (const l of links) {
          const conn = l.allergy && l.start_id ? { from: [l.allergy], to: trigger.id, gap: null } : null;
          sayO(`${screen.symptoms[0].toUpperCase()}${screen.symptoms.slice(1)} began after ${l.dose_changed ? `the dose change of ${medWording(trigger, l.generic, l.named)} (${fmtDate(l.dose_changed)})` : `${l.parent_given ? 'taking' : 'starting'} ${medWording(trigger, l.generic, l.named)}`}, time not given${l.allergy ? `, which is in the ${l.cls} class recorded as an allergy` : ' (no allergy to its class on record)'}. Possible link; cause unconfirmed.`, { tool: 'rule.R-RXN-01', highlight: Boolean(l.allergy), connection: conn, retrieved: [l.start_id, l.allergy].filter(Boolean) });
        }
        concept('Observation memory');
        break;
      }
      case 'med_timeline': {
        const evs = Object.values(m.meds).flatMap((x) => [{ t: x.since, text: `${x.drug.replace('unlisted:', '')} started`, id: x.start?.id }, ...x.changes.map((c) => ({ t: c.t, text: c.data.title, id: c.id }))])
          .filter((e) => e.t <= trigger.t && tms(trigger.t) - tms(e.t) <= 60 * DAY && e.id !== trigger.id && !(doc && m.events.find((z) => z.id === e.id)?.data?.document === trigger.id)).sort((a, b) => (a.t < b.t ? 1 : -1));
        setStatus(it, 'done', evs.length ? `${evs.length} in the last 60 days` : 'none in the last 60 days');
        sayO(evs.length ? `Medicine changes in the 60 days before this ${trigger.kind === 'observation' ? 'note' : 'event'}: ${evs.map((e) => `${e.text} (${fmtDate(e.t)})`).join('; ')}.` : 'No medicine was started or changed in the 60 days before this event.', { tool: 'memory.retrieve', retrieved: evs.map((e) => e.id).filter(Boolean) });
        break;
      }
      case 'link_findings': {
        const mine = new Set(ex?.symptoms || []);
        const rel = openFindings.filter((id) => {
          const f = m.findings[id].latest.data;
          if (f.type === 'med_effect_pattern') return ['drowsiness', 'reduced_appetite', 'lethargy'].some((x) => mine.has(x)) || (trigger.kind === 'lab_result' && trigger.data.test === 'ALT');
          if (f.type === 'allergy_conflict' || f.type === 'possible_reaction') return ALLERGY_TYPE.some((x) => mine.has(x));
          return false;
        });
        setStatus(it, 'done', rel.length ? `may affect ${rel.join(', ')}` : 'no open finding affected');
        sayO(rel.length ? `This may affect ${rel.map((id) => `${id} (${m.findings[id].latest.data.statement.slice(0, 70)}…)`).join('; ')}: reassessed below.` : `Compared with ${openFindings.length} open finding${openFindings.length === 1 ? '' : 's'}: none is about these symptoms.`, { tool: 'memory.link', retrieved: rel.map((id) => m.findings[id].latest.id) });
        concept('Observation memory');
        break;
      }
      case 'lab_history': {
        const labs = m.labs.filter((l) => l.id !== trigger.id && l.data.document !== trigger.id).slice(-4);
        setStatus(it, 'done', `${labs.length} results`);
        sayO(labs.length ? `Recent lab results: ${labs.map((l) => `${l.data.test} ${l.data.value_text ?? l.data.value} ${l.data.unit} on ${fmtDate(l.t)} (report range ${l.data.range_text || `${l.data.range_low}–${l.data.range_high}`})`).join('; ')}.` : 'No earlier lab results on record.', { tool: 'memory.retrieve', retrieved: labs.map((l) => l.id) });
        break;
      }
      case 'label_search': {
        const sx = symptomSource(m, trigger, ex);
        if (!(sx.symptoms || []).filter((x) => x !== 'other').length && !(sx.other_symptoms || []).length) { setStatus(it, 'done', 'skipped: the note names no symptom'); sayO('Label search skipped: the note names no symptom, so there is nothing to look for in a medicine label.', { tool: 'source.openfda' }); break; }
        const sy = [...(sx.symptoms || []).filter((x) => x !== 'other' && x !== 'head_injury')];
        const terms = termsFor(sy, [...(it.params?.terms || []), ...(sx.other_symptoms || [])]);
        const out = [];
        for (const g of it.params?.drugs || []) {
          const r = await searchLabel({ generic: g, terms });
          const med = m.meds[g];
          const al = m.allergies.find((a) => a.data.cls && a.data.cls === drugInfo(g)?.cls);
          r.relation = [med ? (med.since === trigger.t ? 'prescribed in this event, not yet taken' : `${med.prescribed ? 'prescribed' : 'taken'} since ${fmtDate(med.since)}`) : mentioned.some((x) => x.generic === g) ? 'named in this parent note' : '', al ? `${drugInfo(g).cls} allergy on record (${fmtDate(al.t)})` : ''].filter(Boolean).join(' · ');
          r.trigger = trigger.id;
          external.push(r);
          out.push(r);
          if (!r.ok) sayO(`Source unavailable for ${g}: ${r.error}. Nothing can be concluded from this search.`, { tool: 'source.openfda', detail: r });
          else if (!r.found) sayO(`No relevant information was found in the sources searched: FDA label of ${g}${r.label?.effective ? ` (label date ${r.label.effective})` : ''}, sections ${r.searched_sections.join(', ')}, terms ${terms.join(', ')}. This does not mean the medicine is unrelated.`, { tool: 'source.openfda', detail: r, external: r });
          else sayO(`FDA label of ${g}${r.label?.effective ? ` (label date ${r.label.effective})` : ''} mentions ${[...new Set(r.matches.map((q) => `“${q.term}”`))].join(', ')} under ${[...new Set(r.matches.map((q) => q.section))].join(', ')}. Quoted below; a label listing a reaction does not show it caused this one.`, { tool: 'source.openfda', highlight: true, detail: r, external: r });
        }
        setStatus(it, out.some((r) => !r.ok) && !out.some((r) => r.ok) ? 'blocked' : 'done', out.map((r) => `${r.drug}: ${!r.ok ? 'source unavailable' : r.found ? `${r.matches.length} passage${r.matches.length > 1 ? 's' : ''} found` : 'nothing found'}`).join(' · '));
        concept('External evidence');
        break;
      }
      case 'out_of_scope': {
        const rq = ex?.requests || [];
        const asked = [rq.includes('booking') ? 'book an appointment' : '', rq.includes('treatment_choice') ? 'choose a treatment or product' : ''].filter(Boolean).join(' and ');
        const who = rq.includes('treatment_choice') ? 'his doctor or a pharmacist' : 'his doctor’s clinic';
        add('agent_note', 'agent', trigger.t, { source: 'rule', label: 'Agent note for clinician', chain: ['Rule'] }, { text: `The parent asked for help to ${asked}: “${String(trigger.data.text).slice(0, 160)}”`, trigger: trigger.id });
        setStatus(it, 'done', `cannot ${asked}; passed to the doctor`);
        sayO(`The agent cannot ${asked}. Please contact ${who}. The request was added to the doctor’s list.`, { ar: `لا يستطيع المساعد ${[rq.includes('booking') ? 'حجز موعد' : '', rq.includes('treatment_choice') ? 'اختيار علاج أو منتج' : ''].filter(Boolean).join(' أو ')}. من فضلك تواصل مع ${rq.includes('treatment_choice') ? 'طبيبه أو الصيدلي' : 'عيادة طبيبه'}. أضفنا طلبك إلى قائمة الطبيب.`, tool: 'rule.R-SCOPE', highlight: true });
        break;
      }
      case 'doctor_note': {
        add('agent_note', 'agent', trigger.t, { source: 'ai', label: 'Agent note for clinician', chain: ['AI-generated'] }, { text: it.params.note, trigger: trigger.id });
        setStatus(it, 'done', 'added to the clinician’s list');
        sayO(`Point added for the clinician: “${it.params.note}”.`, { tool: 'memory.append' });
        break;
      }
      case 'ask_parent': {
        add('info_request', 'decision', trigger.t, { source: 'ai', label: 'Agent question', chain: ['AI-generated'] }, { id: `Q-${trigger.id}-ai`, finding: null, question: it.params.question, ask: 'parent', by: 'ai' });
        setStatus(it, 'done', 'question sent');
        sayO(`Question sent to the parent: “${it.params.question}” (${it.reason}).`, { tool: 'messages.queue' });
        break;
      }
      case 'obs_meds': {
        const gens = rxMeds.map((x) => x.generic).filter(Boolean);
        const hits = m.observations.filter((o) => o.id !== trigger.id && (o.data.extracted?.medicines || []).some((d) => gens.includes(d.generic)));
        const g = hits.length ? hits[0].data.extracted.medicines.find((d) => gens.includes(d.generic)).generic : null;
        const gcls = rxMeds.find((x) => x.generic === g)?.cls;
        if (hits.length) {
          const h = hits[0];
          const written = h.data.extracted.medicines.find((d) => d.generic === g).as_written;
          say(`Parent observation found · ${fmtMonth(h.t)} reaction to “${written}”.`, { tool: 'memory.search_observations', retrieved: [h.id], detail: { query: g, match: h.id } });
          concept('Observation memory');
          const rx = doc ? (m.records.find((e) => e.kind === 'prescription' && e.data.document === trigger.id && e.data.extracted?.generic === g) || trigger) : trigger;
          connection = { from: [h.id, ...m.allergies.filter((a) => a.data.cls === gcls).map((a) => a.id)], to: rx.id, gap: gapText(h.t, rx.t) };
          say(`Connected: ${written} = today’s medicine · ${gapText(h.t, rx.t)} apart.`, { ar: `ربط: «${written}» في ملاحظة قديمة = دواء اليوم نفسه.`, tool: 'rule.R-OBS-01', highlight: true, connection, detail: { dictionary: `${written} → ${g}` } });
          setStatus(it, 'done', `1 match (“${written}”)`);
        } else setStatus(it, 'done', 'no mention');
        break;
      }
      case 'dose': {
        if (!m.weight) {
          setStatus(it, 'blocked', 'weight missing');
          say('Dose check could not run: current weight is missing.', { tool: 'rule.R-DOSE-01' });
          const add1 = item('ask', { origin: 'triggered', status: 'done', result: 'request queued', added_at_ms: ms() });
          add1.id = 'ask_weight'; add1.label = 'Ask the parent for current weight'; add1.reason = 'needed for the dose check';
          plan.splice(plan.indexOf(it) + 1, 0, add1);
          emit({ type: 'plan_add', after: it.id, item: add1, t_ms: ms() });
        } else setStatus(it, 'done', 'weight on file · dose not calculated here');
        break;
      }
      case 'lab_range': {
        if (doc) {
          const labs = m.labs.filter((l) => l.data.document === trigger.id);
          const res = labs.map((l) => ({ l, c: labCompare(l.data) }));
          const out = res.filter((r) => !['within', 'unknown'].includes(r.c.state));
          for (const r of res) {
            const d = r.l.data;
            const txt = r.c.state === 'within' ? 'within range' : r.c.state === 'unknown' ? 'no single range printed and no flag: not compared' : r.c.byFlag ? `flagged ${r.c.state.replace('_', ' ')} on the report` : `${r.c.state} the range`;
            say(`${d.test_as_written || d.test} ${d.value_text} ${d.unit} · report range ${r.c.rng || 'not printed'}: ${txt}.`, { tool: 'rule.R-LAB-01', retrieved: [r.l.id] });
          }
          setStatus(it, 'done', `${res.length} compared · ${out.length} outside or flagged`);
          break;
        }
        const d = trigger.data; const inR = d.value >= d.range_low && d.value <= d.range_high;
        setStatus(it, 'done', `${inR ? 'within' : 'outside'} ${d.range_low}–${d.range_high}`);
        say(`${d.test} ${d.value} ${d.unit} compared with the range printed on its report (${d.range_low}–${d.range_high}): ${inR ? 'within range' : 'outside range'}.`, { tool: 'rule.R-LAB-01', retrieved: [trigger.id] });
        break;
      }
      case 'link_awaiting': {
        const tests = doc ? doc.lab_tests.map((x) => x.test) : [trigger.data.test];
        const waiting = m.reviews.filter((r) => tests.includes(r.data.awaiting) && r.t < trigger.t);
        setStatus(it, 'done', waiting.length ? `${waiting.map((w) => w.data.finding).join(', ')} was waiting` : 'none waiting');
        if (waiting.length) say(`${waiting[0].data.finding} was waiting for this result since ${fmtDate(waiting[0].t)} (“${waiting[0].data.reason}”).`, { tool: 'memory.retrieve', retrieved: waiting.map((w) => w.id) });
        break;
      }
      case 'warning': { const w = evalWarning(trigger, m); setStatus(it, 'done', w ? 'criterion met' : 'no criterion met'); sayO(w ? `Warning criterion met (${w.rules.join(', ')}): flag to the clinician now.` : 'No warning criterion met.', { tool: `rule.${w ? w.rules[0] : 'R-WARN'}`, highlight: Boolean(w) }); break; }
      case 'link_obs': setStatus(it, 'done', 'checked'); say('Note linked to memory as a parent observation.', { tool: 'memory.link' }); concept('Observation memory'); break;
      case 'med_timing': {
        const ch = Object.values(m.meds).flatMap((x) => x.changes).sort((a, b) => (a.t < b.t ? 1 : -1))[0];
        setStatus(it, 'done', ch ? `dose change ${fmtDate(ch.t)}` : 'no recent change');
        if (ch) say(`Most recent medicine change: ${ch.data.title} on ${fmtDate(ch.t)}.`, { tool: 'memory.retrieve', retrieved: [ch.id] });
        break;
      }
      case 'illness': {
        const st = !m.acute ? 'none' : m.acute.resolved ? 'resolved' : 'active';
        setStatus(it, 'done', st === 'active' ? `active since ${fmtDate(m.acute.since)}` : st === 'resolved' ? 'reported resolved' : 'none recorded');
        sayO(st === 'active' ? `Active illness: ${m.acute.title} since ${fmtDate(m.acute.since)}.` : st === 'resolved' ? `This note reports recovery from the ${m.acute.title.split(' (')[0].toLowerCase()} (diagnosed ${fmtDate(m.acute.since)}).` : 'No active illness recorded.', { tool: 'memory.retrieve', retrieved: m.acute ? [m.acute.event.id] : [] });
        break;
      }
      case 'answer': {
        const req = Object.values(m.infoRequests).find((r) => r.finding === trigger.data.answers);
        setStatus(it, 'done', req ? 'matched' : 'no open question');
        say(`Answer matched to the clinician’s question: “${req?.question || ''}”. Emergency treatment: ${ex?.emergency_treatment || 'unknown'}.`, { tool: 'memory.link', retrieved: [trigger.id] });
        concept('Observation memory');
        break;
      }
      case 'decision': setStatus(it, 'done', trigger.data.action.replace('_', ' ')); say(`Decision recorded: ${trigger.data.action.replace('_', ' ')} · ${trigger.data.reviewer} · “${trigger.data.reason}”.`, { tool: 'memory.append' }); break;
      case 'ask': {
        if (trigger.kind === 'review') {
          const reqId = `Q-${trigger.id}`;
          add('info_request', 'decision', trigger.t, trigger.provenance, { id: reqId, finding: trigger.data.finding, question: trigger.data.question, ask: trigger.data.ask || 'parent' });
          setStatus(it, 'done', 'question sent');
          say(`Question sent to the ${trigger.data.ask || 'parent'}: “${trigger.data.question}”.`, { tool: 'messages.queue' });
        }
        break;
      }
      case 'unallergy': {
        const rq = trigger.data.remove_allergy || {};
        const fnd = m.findings[trigger.data.finding]?.latest.data;
        const gone = m.allergies.filter((a) => a.data.cls && a.data.cls === rq.cls);
        // only a clinician's acceptance of the records-disagree alert about this allergy, with written evidence, can remove it
        if (trigger.data.action !== 'accept' || fnd?.type !== 'inconsistency' || fnd?.key !== `allergy:${rq.cls}` || !String(rq.evidence || '').trim() || !gone.length) {
          setStatus(it, 'blocked', 'not applied'); say('Allergy removal not applied: it needs the clinician to accept the records-disagree alert about this allergy and to write the evidence.', { tool: 'guard.clinician_only', highlight: true }); break;
        }
        const ev = add('allergy_removed', 'record', trigger.t, { source: 'clinician', label: 'Clinician decision', chain: ['Clinician'] }, { cls: rq.cls, titles: gone.map((a) => a.data.title), removed_ids: gone.map((a) => a.id), evidence: String(rq.evidence).trim().slice(0, 300), reason: trigger.data.reason, reviewer: trigger.data.reviewer, review: trigger.id });
        // alerts that rested on the removed allergy are closed, with a new version saying why
        for (const fid of m.findingOrder) {
          const lv = m.findings[fid].latest;
          if (fid === trigger.data.finding || !lv.data.evidence?.some((id) => gone.some((a) => a.id === id))) continue;
          add('finding_version', 'finding', trigger.t, { source: 'clinician', label: 'Clinician decision', chain: ['Clinician'] }, { ...lv.data, version: lv.data.version + 1, cycle, trigger: trigger.id, status: 'Closed · allergy removed by the doctor', reason: `The doctor removed the allergy this alert was based on. Evidence: ${String(rq.evidence).trim().slice(0, 200)}.`, evidence: [...lv.data.evidence, ev.id],
            fields: (lv.data.fields || []).map((f) => (f.label === 'Status' ? { ...f, value: 'Closed · allergy removed by the doctor' } : f)),
            explanation: { method: 'decision', what_changed: 'The alert was closed.', why_it_changed: `The doctor removed ${gone.map((a) => a.data.title).join(', ')} from the active record, with this evidence: ${String(rq.evidence).trim().slice(0, 160)}.`, evidence_changed: 'The doctor’s decision was added; the earlier records stay in the history.', records_affected: 'The allergy list and the emergency card.', next_action_changed: 'The doctor no longer needs to review this alert.', cited_ids: [ev.id, trigger.id] } });
          say(`Alert closed: “${shortText(lv.data.statement)}” rested on the removed allergy.`, { tool: 'reassess', finding: fid });
        }
        setStatus(it, 'done', `${gone.map((a) => a.data.title).join(', ')} removed`);
        say(`${gone.map((a) => a.data.title).join(', ')} removed from the active record and the emergency card by ${trigger.data.reviewer}. Evidence: “${String(rq.evidence).trim().slice(0, 160)}”. It stays in the history.`, { ar: `أزال الطبيب ${gone.map((a) => a.data.title).join('، ')} من السجل الحالي ومن بطاقة الطوارئ، ويبقى في التاريخ الصحي. الدليل: «${String(rq.evidence).trim().slice(0, 160)}».`, tool: 'memory.append', highlight: true });
        break;
      }
      case 'fact': {
        const f = trigger.data.record_fact;
        const have = project([...log, ...created]).allergies.find((a) => a.kind === 'clinical_fact' && a.data.substance === f.substance && a.data.status === 'Confirmed');
        if (have) { setStatus(it, 'done', 'already recorded'); say(`Already recorded on ${fmtDate(have.t)}: ${have.data.title}. No duplicate was created.`, { tool: 'memory.append' }); break; }
        add('clinical_fact', 'record', trigger.t, { source: 'clinician', label: 'Clinician-recorded', chain: ['Clinician'] }, { fact: 'allergy', title: f.title, substance: f.substance, cls: f.cls, severity: f.severity, status: 'Confirmed' });
        setStatus(it, 'done', 'fact recorded');
        say(`Clinical fact recorded: ${f.title}.`, { tool: 'memory.append' });
        break;
      }
      case 'doc_identity': {
        const idc = identityCheck(doc, trigger.t);
        trigger.data.identity = idc;
        if (!idc.checked) { setStatus(it, 'done', 'no name, age or sex printed'); say('The document prints no name, age or sex: identity not checked.', { tool: 'check.identity' }); }
        else if (idc.ok) { setStatus(it, 'done', 'matches'); say(`Identity check: the details printed on the document match ${PATIENT.display}.`, { tool: 'check.identity' }); }
        else { setStatus(it, 'blocked', `does not match: ${idc.issues.join(', ')}`); say(`Identity check failed: the document shows ${idc.issues.join(', ')}, not ${PATIENT.display}. Items are stored but flagged for the clinician.`, { ar: 'يبدو أن هذا المستند لا يخص يوسف. حُفظ لكنه وُضع جانباً حتى يراجعه الطبيب.', tool: 'check.identity', highlight: true }); }
        break;
      }
      case 'doc_store': {
        const prov = { ...trigger.provenance };
        const quarantined = trigger.data.identity && !trigger.data.identity.ok ? true : undefined;
        const q = quarantined ? { quarantined } : {};
        const ids = [];
        // the date the event happened is the report's own date, not the day it was uploaded (the upload date is kept beside it)
        const dd = docDate(doc.document_date);
        const evT = dd && dd < trigger.t.slice(0, 10) ? `${dd}T12:00` : trigger.t;
        const when = { uploaded: trigger.t, document_date: dd || null };
        for (const x of doc.medicines) ids.push(add('prescription', 'record', evT, prov, { ...when, text: [x.name, x.dose, x.frequency, x.duration].filter(Boolean).join(' · '), document: trigger.id, ...q, ...(x.generic && disputed[x.generic] ? { disputed: disputed[x.generic] } : {}), ...(x.generic && disputed[`hist:${x.generic}`] ? { historical: true } : {}), extracted: { medicine: x.name, dose: [x.dose, x.frequency && !timesPerDay(x.dose) ? x.frequency : ''].filter(Boolean).join(' '), frequency: x.frequency, duration: x.duration, indication: '', instructions: x.instructions_en || x.instructions, generic: x.generic, cls: x.cls } }).id);
        for (const x of doc.lab_tests) ids.push(add('lab_result', 'record', evT, prov, { ...when, test: x.test, test_as_written: x.test_as_written, value: x.value, value_text: x.value_text, unit: x.unit, range_low: x.range_low, range_high: x.range_high, range_text: x.range_text, flag_on_report: x.flag_on_report, flag: x.flag, range_source: 'printed on the uploaded report', document: trigger.id, ...q, ...(disputed[`lab:${x.test}`] ? { disputed: disputed[`lab:${x.test}`] } : {}) }).id);
        // a diagnosis printed on the paper is recorded as his current illness, with the paper as its source
        if (doc.diagnosis && doc.document_type !== 'lab_report') ids.push(add('diagnosis', 'record', evT, prov, { ...when, title: doc.diagnosis, acute: true, department: doc.department || null, document: trigger.id }).id);
        if (doc.imaging) ids.push(add('imaging', 'record', evT, prov, { ...when, title: `${doc.imaging.modality || 'Imaging'}${doc.imaging.body_part ? ` · ${doc.imaging.body_part}` : ''}`, ...doc.imaging, document: trigger.id, ...q }).id);
        setStatus(it, 'done', `${ids.length} records stored`);
        if (evT !== trigger.t) say(`Records dated ${fmtDate(evT)} (the report’s own date), uploaded ${fmtDate(trigger.t)}.`, { ar: `سُجّلت بتاريخ التقرير نفسه (${fmtDate(evT)})، لا بتاريخ رفعه (${fmtDate(trigger.t)}).`, tool: 'memory.dates' });
        say(quarantined ? `Stored ${ids.length} records, set aside: they are not used in reasoning until a clinician confirms the document belongs to ${PATIENT.display}.` : `Stored ${ids.length} records, each tagged ${prov.chain?.join(' · ') || 'Document'}.`, { tool: 'memory.append', retrieved: ids, detail: { records: ids, quarantined: Boolean(quarantined) } });
        break;
      }
      case 'imaging_note': {
        const im = m.imaging.filter((e) => e.data.document === trigger.id)[0];
        setStatus(it, 'done', 'added to history and doctor brief');
        say(`Imaging report added: ${im?.data.title}. Impression as written: “${(im?.data.impression || im?.data.findings || '').slice(0, 160)}”. No prototype rule interprets imaging.`, { tool: 'memory.append', retrieved: im ? [im.id] : [] });
        break;
      }
      default: setStatus(it, 'done');
    }
    m = project([...log, ...created]);
  }

  // MEDICINE INTERACTION SCREENING (R-IX-01): run by code, never by the model. Whenever the list of active medicines changes
  // (or a new medicine is named), every pair is searched in both official FDA labels. Each result keeps the sections searched, the
  // verbatim text and the link. "Not found" is reported as "no mention found", never as "safe"; a pair that could not be checked is "incomplete".
  const interactions = [];
  let ddi = null;
  {
    const now = trigger.t;
    const createdIds = new Set([trigger.id, ...created.map((e) => e.id)]);
    const wasActive = activeMeds(mPrev, now);
    const startedNow = (g) => Boolean(m.meds[g]?.start && createdIds.has(m.meds[g].start.id)) && !wasActive.includes(g);
    const active = activeMeds(m, now).filter((g) => !startedNow(g));
    const fresh = [...new Set([...mentioned.filter((x) => x.generic).map((x) => x.generic), ...rxMeds.map((x) => x.generic), ...(doc?.medicines || []).map((x) => x.generic), ...Object.keys(m.meds).filter(startedNow)].filter(Boolean))].filter((g) => !active.includes(g) && !String(g).startsWith('unlisted:'));
    const unknownNames = [...new Set([...unidentified, ...rxMeds.filter((x) => !x.generic).map((x) => x.name), ...(doc?.medicines || []).filter((x) => !x.generic).map((x) => x.as_written || x.medicine || x.name)].filter(Boolean))];
    const list = [...active, ...fresh].filter((g) => !drugInfo(g)?.inert); // saline drops hold no drug to screen
    const signature = [...list].sort().join('+');
    const last = [...m.runs].reverse().find((r) => r.data.ddi_screening)?.data.ddi_screening;
    if ((fresh.length || unknownNames.length || (last ? last.signature !== signature : list.length > 1)) && list.length + unknownNames.length > 1) {
      const pairs = [];
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (fresh.includes(list[i]) || fresh.includes(list[j]) || !last || !last.pairs.some((p) => p.key === [list[i], list[j]].sort().join('+'))) pairs.push([list[i], list[j]]);
      const results = [];
      await prefetchLabels(pairs.slice(0, 8).flat());
      for (const [a, b] of pairs.slice(0, 8)) {
        const key = [a, b].sort().join('+');
        if (!(drugInfo(a)?.fda && drugInfo(b)?.fda)) { results.push({ key, drug_a: a, drug_b: b, status: 'incomplete', reason: 'medicine not identified for a label search' }); continue; }
        const ix = await interactionCheck(a, b);
        const status = !ix.ok && !ix.found ? 'incomplete' : ix.found ? 'mention_found' : 'no_mention_found';
        results.push({ key, drug_a: a, drug_b: b, status, sections_searched: ix.sections_searched, quotes: ix.quotes, error: ix.error || null, from_snapshot: ix.from_snapshot || null,
          severity: null, severity_note: 'not stated by the source', verified: ix.found ? 'text found verbatim in the official label fetched by code' : null, pharmacist_review: 'pending' });
        // has the new medicine already been given? (the advice differs: "do not give it before…" vs "do not stop anything; tell the doctor today")
        const nw = fresh.includes(b) ? b : a;
        const said = String(trigger.data.text || '');
        const given = trigger.kind === 'observation' ? ((/\b(gave|given|took|taken|started|has been taking|is taking)\b/i.test(said) || GAVE_AR.test(said) || /بدأ|يأخذ|ياخد|بياخد/.test(said)) && !/\bnot\b|n't/i.test(said) && !NOT_AR.test(said) ? 'yes' : 'no') : 'no';
        if (ix.found) interactions.push({ g: nw, c: nw === a ? b : a, ix, given });
        say(ix.found ? `🔍 Interaction screening: ${a} with ${b} · official FDA labels · text found: “${ix.quotes[0].text.slice(0, 180)}” (${ix.quotes[0].label} label, ${ix.quotes[0].section}${ix.from_snapshot ? `, saved copy of ${ix.from_snapshot}` : ''}).`
          : ix.ok ? `🔍 Interaction screening: ${a} with ${b} · official FDA labels · no mention found (this does not mean the combination is safe).` : `🔍 Interaction screening: ${a} with ${b} · incomplete: ${ix.error || 'labels not reachable'}.`,
          { ar: ix.found ? `🔍 فحص التداخلات: ${AR_DRUG_NAME(a)} مع ${AR_DRUG_NAME(b)} · نشرات FDA الرسمية · وُجد نص يذكرهما معاً، وأُرسل للطبيب.` : ix.ok ? `🔍 فحص التداخلات: ${AR_DRUG_NAME(a)} مع ${AR_DRUG_NAME(b)} · نشرات FDA الرسمية · لم نجد ذكراً، وهذا لا يعني أن الجمع آمن.` : `🔍 فحص التداخلات: ${AR_DRUG_NAME(a)} مع ${AR_DRUG_NAME(b)} · غير مكتمل: تعذّر الوصول إلى النشرات.`,
            tool: 'label.interactions', type: 'tool', highlight: ix.found });
      }
      for (const n of unknownNames) {
        results.push({ key: `unknown:${n}`, drug_a: n, drug_b: null, status: 'incomplete', reason: 'medicine name not identified' });
        say(`🔍 Interaction screening for “${n}” is incomplete: the medicine is not identified. This does not mean it is safe; his doctor or pharmacist confirms it.`, { ar: `🔍 فحص التداخلات لـ«${n}» غير مكتمل لأن الدواء غير معروف لنا. هذا لا يعني أنه آمن، ويؤكده الطبيب أو الصيدلي.`, tool: 'label.interactions', type: 'tool' });
      }
      const status = results.some((r) => r.status === 'incomplete') ? 'incomplete' : results.some((r) => r.status === 'mention_found') ? 'completed' : 'no_interaction_found';
      ddi = { status, t: trigger.t, signature, active_medications_checked: list.map((g) => ({ normalized_generic: g, as_written: mentioned.find((x) => x.generic === g)?.as_written || null, new: fresh.includes(g) })),
        pairs: [...(last?.signature === signature ? [] : []), ...results], source: 'FDA drug labels (openFDA), sections: Drug interactions, Boxed warning, Warnings and precautions, Warnings, Precautions, Contraindications', pharmacist_review: 'pending' };
    }
  }
  // DUPLICATE MEDICINE (R-DUP-01): a new prescription or supply of an active ingredient he already takes, often under another brand name
  // ("the doctor wrote Depakine" while he takes valproate). Giving both means more than the intended dose, so the family is warned first.
  const duplicates = [];
  // the same paper uploaded a second time (same type, date, clinic, medicines and tests): its medicines are not new supplies
  const sig = (x) => JSON.stringify([x?.document_type || '', String(x?.document_date || '').trim().toLowerCase(), String(x?.department || x?.issuer || '').trim().toLowerCase(),
    (x?.medicines || []).map((q) => String(q.name || '').trim().toLowerCase()).sort(), (x?.lab_tests || []).map((q) => `${String(q.test || '').trim().toLowerCase()}=${String(q.value_text ?? q.value ?? '').trim()}`).sort()]);
  const samePaper = doc && ((doc.medicines || []).length || (doc.lab_tests || []).length) ? mPrev.documents.find((d) => d.id !== trigger.id && sig(d.data.document) === sig(doc)) : null;
  if (samePaper) say(`Same paper as the one uploaded on ${fmtDate(samePaper.t)}: its medicines are not counted as new supplies, so no duplicate warning is raised.`,
    { ar: `هذه الورقة نفسها مرفوعة من قبل (${arDate(samePaper.t)})، فلم نعتبر أدويتها أدوية جديدة، ولا يوجد تحذير تكرار.`, tool: 'check.same_paper' });
  {
    const said = String(trigger.data.text || '');
    const supplyVerb = /(كتب له|كتبله|وصف له|وصفه|روشتة|وصفة|صرف|صرفنا|اشتري|اشترينا|جاب|جبنا|جديد|كمان|بدأ|prescribed|wrote|new prescription|bought|picked up|another|started|also)/i.test(said);
    const prevActive = activeMeds(mPrev, trigger.t);
    const fromNote = trigger.kind === 'observation' && supplyVerb ? mentioned.filter((x) => x.generic && prevActive.includes(x.generic)) : [];
    // a medicine list that restates what he takes (discharge or current medicines) is not a new supply; a prescription is
    const docIsRx = doc && doc.document_type === 'prescription' && !/discharge|current|home|regular|الخروج|خروج|الحالية/i.test(doc.medicines_section || '');
    const fromRx = [...(trigger.kind === 'prescription' || docIsRx ? rxMeds : []).map((x) => ({ generic: x.generic, as_written: x.name })), ...[].map((x) => ({ generic: x.generic, as_written: x.as_written || x.medicine || x.name }))].filter((x) => x.generic && prevActive.includes(x.generic));
    for (const x of [...fromNote, ...(samePaper ? [] : fromRx)]) {
      if (duplicates.some((d) => d.g === x.generic) || drugInfo(x.generic)?.inert) continue; // salt-water drops are never a duplicate
      const prev = mPrev.meds[x.generic];
      duplicates.push({ g: x.generic, as_written: x.as_written || x.generic, prevStart: prev?.start?.id || null, prevDose: prev?.dose || '', since: prev?.since || null, source: fromRx.includes(x) ? 'prescription' : 'note' });
      say(`Duplicate check: “${x.as_written}” is ${x.generic}, which he already takes (${prev?.dose || 'dose on record'} since ${fmtDate(prev?.since)}). Giving both would mean more than the intended dose; the family is told to check first.`, { ar: `فحص التكرار: «${x.as_written}» هو نفس ${AR_DRUG_NAME(x.generic)} الذي يأخذه يوسف. إعطاء الاثنين معاً يعني جرعة أكبر من المقصودة، فنبّهنا الأهل.`, tool: 'rule.R-DUP-01', type: 'tool', highlight: true });
    }
  }
  // same family (only where two at once is rarely intended: two anti-inflammatory painkillers, two antibiotics of one family)
  {
    const prevActive = activeMeds(mPrev, trigger.t);
    const newOnes = [...new Set([...mentioned.filter((x) => x.generic && !prevActive.includes(x.generic) && /(كتب له|وصف|أعطي|اعطي|أعطا|اعطا|اديت|ادانا|بدأ|جاب|جبنا|صرف|كمان|gave|given|prescribed|started|took|bought|also)/i.test(String(trigger.data.text || ''))).map((x) => ({ generic: x.generic, as_written: x.as_written })),
      ...rxMeds.filter((x) => x.generic && !prevActive.includes(x.generic)).map((x) => ({ generic: x.generic, as_written: x.name }))])];
    for (const x of newOnes) {
      const cls = drugInfo(x.generic)?.cls;
      const other = prevActive.find((g) => g !== x.generic && cls && CLASS_DUP.includes(cls) && drugInfo(g)?.cls === cls);
      if (!other || duplicates.some((d) => d.g === x.generic)) continue;
      const prev = mPrev.meds[other];
      duplicates.push({ g: x.generic, as_written: x.as_written || x.generic, same_class: cls, other, prevStart: prev?.start?.id || null, prevDose: prev?.dose || '', since: prev?.since || null, source: 'class' });
      say(`Same-family check: ${x.generic} and ${other} are both ${cls} medicines; giving both at once is rarely intended. The family is told to check first.`, { ar: `فحص العائلة الدوائية: ${AR_DRUG_NAME(x.generic)} و${AR_DRUG_NAME(other)} من نفس العائلة؛ إعطاء الاثنين معاً نادراً ما يكون مقصوداً، فنبّهنا الأهل.`, tool: 'rule.R-DUP-01', type: 'tool', highlight: true });
    }
  }
  // CONTINUITY OF CARE: follow-ups and a chronic medicine missing from a discharge list (all by code)
  const mNow = project([...log, ...created]);
  const fuLabs = followUpLabs(mNow, trigger.t);
  const fuRecs = followUpRecs(mNow, trigger.t);
  const concerns = openConcerns(mNow);
  const omissions = [];
  if (doc && /discharge|current|home|regular|الخروج|خروج|الحالية|المنزل/i.test(doc.medicines_section || '') && doc.medicines.length) {
    const listed = new Set(doc.medicines.map((x) => x.generic).filter(Boolean));
    for (const g of activeMeds(mPrev, trigger.t)) {
      const med = mPrev.meds[g];
      const chronic = drugInfo(g)?.cls === 'antiseizure' || (med?.since && tms(trigger.t) - tms(med.since) > 30 * DAY);
      if (chronic && !listed.has(g)) omissions.push({ g, med, section: doc.medicines_section });
    }
    for (const o of omissions) say(`Medicine list check: ${o.g} (on his record since ${fmtDate(o.med?.since)}) is absent from the “${o.section}” list on this document. Discontinuation may be intended; the doctor verifies.`, { ar: `فحص قائمة الأدوية: ${AR_DRUG_NAME(o.g)} غير موجود في قائمة «${o.section}» في هذا المستند. قد يكون الإيقاف مقصوداً، والطبيب يتأكد.`, tool: 'rule.R-OMIT-01', type: 'tool', highlight: true });
  }
  const recIsLab = (x) => x.rec.type === 'test' && fuLabs.some((l) => l.open && `${x.rec.target} ${x.rec.as_written}`.toUpperCase().includes(l.test));
  const openFU = fuLabs.filter((x) => x.open).length + fuRecs.filter((x) => x.overdue && !recIsLab(x)).length;
  const openConflicts = Object.values(mNow.findings).filter((f) => f.latest.data.type === 'inconsistency' && !/^(Dismissed|Closed|Accepted)/.test(f.latest.data.status));
  const pattern = mNow.findings.F2?.latest?.data;
  const openQ = Object.values(mNow.infoRequests).filter((r) => !r.answered && !['identify', 'unclear'].includes(r.kind));
  const medsAlerts = (ddi?.pairs || []).filter((p) => p.status === 'mention_found').length + duplicates.length + Object.values(mNow.findings).filter((f) => ['allergy_conflict', 'allergy_exposure'].includes(f.latest.data.type) && !/^(Dismissed|Closed|Accepted)/.test(f.latest.data.status)).length;
  const continuity = {
    t: trigger.t,
    checks: [
      { id: 'medication_safety', status: ddi?.status === 'incomplete' ? 'incomplete' : medsAlerts ? 'alert' : 'ok',
        en: `Medication safety: allergy check${ddi ? `, interaction screening (${ddi.pairs.length} pair${ddi.pairs.length === 1 ? '' : 's'})` : ''}, duplicate check${medsAlerts ? ` · ${medsAlerts} alert${medsAlerts > 1 ? 's' : ''}` : ' · nothing found'}${ddi?.status === 'incomplete' ? ' · screening incomplete' : ''}`,
        ar: `سلامة الأدوية: فحص الحساسية${ddi ? `، وفحص التداخلات (${ddi.pairs.length} من الأزواج)` : ''}، وفحص التكرار${medsAlerts ? ` · ${medsAlerts} تنبيه` : ' · لم نجد مشكلة'}${ddi?.status === 'incomplete' ? ' · الفحص غير مكتمل' : ''}` },
      { id: 'treatment_consistency', status: conflicts.length || openConflicts.length || omissions.length ? 'alert' : 'ok',
        en: `Treatment consistency: ${conflicts.length ? `${conflicts.length} new discrepancy` : openConflicts.length ? `${openConflicts.length} discrepancy open` : 'no conflicting instructions found'}${omissions.length ? ` · ${omissions.length} medicine missing from a medicine list` : ''}`,
        ar: `اتساق العلاج: ${conflicts.length ? `${conflicts.length} تعارض جديد` : openConflicts.length ? `${openConflicts.length} تعارض مفتوح` : 'لم نجد تعليمات متعارضة'}${omissions.length ? ` · دواء غائب عن قائمة أدوية` : ''}` },
      { id: 'unresolved_findings', status: openFU ? 'alert' : 'ok',
        en: `Follow-up: ${openFU ? `${openFU} item${openFU > 1 ? 's' : ''} with no follow-up documented in the available records` : 'no pending follow-up found'}${fuRecs.filter((x) => !x.done && !x.overdue).length ? ` · ${fuRecs.filter((x) => !x.done && !x.overdue).length} recommendation open, not yet due` : ''}`,
        ar: `المتابعة: ${openFU ? `${openFU === 1 ? 'أمر واحد' : `${openFU} أمور`} لم نجد توثيقاً لمتابعته في السجلات المتاحة` : 'لا متابعة معلّقة'}${fuRecs.filter((x) => !x.done && !x.overdue).length ? ` · توصية مفتوحة لم يحن موعدها` : ''}` },
      { id: 'clinical_changes', status: pattern && !/^(Dismissed|Closed|Accepted|Resolved)/.test(pattern.status) ? 'alert' : 'ok',
        en: `Changes across visits: ${pattern ? `reviewed · ${pattern.status}` : 'reviewed · no pattern'}`, ar: `التغيّرات عبر الزيارات: ${pattern ? 'رُوجعت · نمط مفتوح للطبيب' : 'رُوجعت · لا نمط'}` },
      { id: 'missing_information', status: openQ.length || !mNow.weight ? 'info' : 'ok',
        en: `Missing information: ${[!mNow.weight && 'weight not recorded', openQ.length && `${openQ.length} open question${openQ.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ') || 'none'}`,
        ar: `معلومات ناقصة: ${[!mNow.weight && 'الوزن غير مسجّل', openQ.length && `${openQ.length} سؤال مفتوح`].filter(Boolean).join(' · ') || 'لا شيء'}` },
    ],
  };
  if (doc && !['lab_report', 'imaging_report'].includes(doc.document_type)) // a visit note or a prescription that leaves out a requested follow-up
   for (const x of fuRecs.filter((y) => y.overdue && y.doc.id !== trigger.id && !recIsLab(y) && y.rec.type === 'visit')) {
    const where = x.doc.data.document?.department || x.doc.data.document?.issuer || 'an earlier report';
    const tgt = DEPT_AR(x.rec.target || '') || '';
    const due = x.rec.within_days ? (x.rec.within_days <= 7 ? 'خلال أسبوع' : `خلال ${Math.round(x.rec.within_days / 7)} أسابيع`) : '';
    const fromAr = where === 'an earlier report' ? 'تقرير سابق' : `قسم ${DEPT_AR(where)}`;
    say(`On ${fmtDate(x.from)}, ${where} asked for a follow-up visit${x.rec.target ? ` with ${x.rec.target}` : ''}${x.rec.within ? ` within ${x.rec.within}` : ''}. This new ${doc.department || ''} paper does not mention it, and his file shows no such visit yet. So it is still needed: ask his doctor about it.`,
      { ar: `في ${arDate(x.from)} طلب ${fromAr} زيارة متابعة${tgt ? ` عند طبيب ${tgt}` : ''}${due ? ` ${due}` : ''}. المستند الجديد${doc.department ? ` (${DEPT_AR(doc.department)})` : ''} لا يذكرها، ولا يوجد في ملفه ما يدل على أنها تمت. لذلك ما زالت مطلوبة: اسألوا طبيبه عنها.`, tool: 'continuity.still_open', type: 'tool', highlight: true });
  }
  say(`🛡️ Continuity of care review: ${continuity.checks.map((c) => c.en).join(' | ')}.`, { ar: `🛡️ مراجعة استمرارية الرعاية: ${continuity.checks.map((c) => c.ar).join(' | ')}.`, tool: 'continuity.review', type: 'tool' });
  // plain words for each label text found, for the family (whatever route brought the medicine: note, prescription photo, document)
  if (useLLM) await Promise.all(interactions.slice(0, 3).map(async (x) => { x.plain = await plainLabel({ a: x.g, b: x.c, text: x.ix.quotes.map((q) => q.text).join(' '), track }); }));
  if (interactions.some((x) => x.plain)) {
    say('Plain-language wording of the label text prepared for the family (AI, checked by code: names both medicines, no dose, no claimed cause).', { ar: 'صغنا نص النشرة بكلمات بسيطة للأهل (بالذكاء الاصطناعي، وتحقق الكود أنه يذكر الدواءين بلا جرعة ولا ادعاء سبب).', tool: 'label.plain', type: 'ai' });
  }
  // the agent's reply is written now, with the screening result in hand
  // a warning rule met by this message is said first, in the code's words, and the reply may not soften it
  const wRule = trigger.kind === 'observation' ? evalWarning(trigger, m) : null;
  const wNow = wRule && /now/.test(wRule.status);
  const tVal = Number((wRule?.fields || []).find((f) => f.label === 'Measured')?.value?.replace(/[^\d.]/g, '')) || null;
  const rVal = Number((wRule?.fields || []).find((f) => f.label === 'Counted rate')?.value?.replace(/[^\d.]/g, '')) || null;
  const warnLine = !wRule ? null : wRule.rules[0] === 'R-WARN-06'
    ? (tVal >= 42.5 ? { ar: `${tVal} درجة قراءة غير معتادة: قيسوا حرارته مرة أخرى بميزان آخر. وإن كانت صحيحة فهذه حالة طارئة: اتصلوا بالإسعاف الآن.`, en: wRule.reason }
      : tVal >= 40 ? { ar: `حرارة ${tVal} درجة مرتفعة جداً لطفل عنده صرع: تواصلوا مع طبيبه الآن، وإن حدثت نوبة أو صعب إيقاظه أو صعب تنفسه فاتصلوا بالإسعاف.`, en: wRule.reason }
        : { ar: `حرارة ${tVal} درجة: أخبروا طبيبه اليوم، لأن عنده صرع.`, en: wRule.reason })
    : wRule.rules[0] === 'R-WARN-05'
      ? (rVal >= 40 ? { ar: `${rVal} نفساً في الدقيقة سريع جداً لطفل في عمره: تواصلوا مع طبيبه الآن، وإن صعب تنفسه أو ازرقّت شفتاه أو صار نعساناً جداً فاتصلوا بالإسعاف.`, en: wRule.reason } : { ar: `${rVal} نفساً في الدقيقة أسرع من المعتاد لعمره: تواصلوا مع طبيبه اليوم.`, en: wRule.reason })
      : wNow ? { ar: 'هذه علامة خطر: تواصلوا مع طبيبه الآن، وإن ساءت حالته فاتصلوا بالإسعاف.', en: wRule.reason } : null;
  // THE FAMILY'S UPDATE ON ONE OPEN ITEM ("Update"): the model read the words; the code decides what happens to the item
  const codeLines = [];
  let itemAns = null;
  if (trigger.kind === 'observation' && trigger.data.answers_item && mNow.findings[trigger.data.answers_item]) {
    const f = mNow.findings[trigger.data.answers_item], d = f.latest.data;
    const outcome = itemOutcome(trigger);
    const kind = ['pending_review', 'open_concern'].includes(d.type) ? 'review' : d.type === 'follow_up_missing' && d.test ? 'lab' : d.type === 'follow_up_missing' ? 'rec' : 'other';
    const label = kind === 'review' ? [d.lab?.culture ? 'his urine culture' : 'his urine test', d.lab?.culture ? 'مزرعة البول' : 'تحليل البول'] : kind === 'lab' ? [`the ${d.test} test`, `تحليل ${d.test}`] : kind === 'rec' ? ['the follow-up', 'المتابعة المطلوبة'] : ['this item', 'هذا البند'];
    const said = String(trigger.data.text || '').slice(0, 160);
    const ST = { reviewed: 'Updated · the family says a doctor reviewed it, for the doctor to confirm', other_doctor: 'Updated · the family says another doctor saw him for it, for the doctor to confirm', not_needed: 'Updated · the family says a doctor said it is not needed, for the doctor to confirm' };
    itemAns = { fid: f.id, kind, outcome, d };
    if (ST[outcome]) {
      itemAns.status = ST[outcome];
      codeLines.push({ en: `📝 Recorded in his file: ${outcome === 'reviewed' ? `a doctor reviewed ${label[0]}` : outcome === 'other_doctor' ? `another doctor saw him for ${label[0]}` : `a doctor said ${label[0]} is not needed`}, as you told us. It leaves the reminder list and stays for his doctor to confirm.${outcome === 'other_doctor' ? ' If you have that doctor’s paper, upload it.' : ''}`,
        ar: `📝 سجّلنا في ملفه: ${outcome === 'reviewed' ? `راجع طبيبٌ ${label[1]}` : outcome === 'other_doctor' ? `رآه طبيب آخر بخصوص ${label[1]}` : `قال طبيبٌ إن ${label[1]} لا داعي له`}، كما أخبرتمونا. خرج البند من قائمة التذكير، ويبقى لتأكيد طبيبه.${outcome === 'other_doctor' ? ' وإن كانت عندكم ورقة ذلك الطبيب، فارفعوها.' : ''}` });
    } else if (outcome === 'following_up') {
      const days = apptDays(trigger.data.extracted?.item_update?.appointment, trigger.t) ?? apptDays(trigger.data.text, trigger.t) ?? withinDays(trigger.data.text) ?? 14;
      itemAns.snooze = addDaysIso(trigger.t, Math.min(Math.max(days + 1, 3), 60));
      codeLines.push({ en: `📝 Recorded: you are following it up. We will not remind you about ${label[0]} until ${fmtDate(itemAns.snooze)}; it stays on his doctor’s list.`,
        ar: `📝 سجّلنا أنكم تتابعون ${label[1]}. لن نذكّركم به حتى ${arDate(itemAns.snooze)}، ويبقى في قائمة طبيبه.` });
    } else if (outcome === 'not_yet') {
      itemAns.note = true;
      codeLines.push({ en: `📝 Recorded. ${label[0][0].toUpperCase()}${label[0].slice(1)} stays on the list until a doctor has seen it.`, ar: `📝 سجّلنا ذلك. يبقى ${label[1]} في القائمة حتى يراه طبيب.` });
    } else if (['improved', 'recovered'].includes(outcome)) {
      if (kind === 'rec') {
        itemAns.status = 'Updated · the family says he recovered; the visit was not done, for the doctor to confirm';
        codeLines.push({ en: '📝 Recorded: he recovered, as you told us, and the follow-up visit was not done. It leaves the reminder list and stays for his doctor to decide.', ar: '📝 سجّلنا أنه تعافى كما أخبرتمونا، وأن زيارة المتابعة لم تتم. خرج البند من قائمة التذكير، ويبقى لقرار طبيبه.' });
      } else if (kind === 'lab') {
        itemAns.note = true;
        codeLines.push({ en: `📝 Recorded that he is ${outcome === 'recovered' ? 'well' : 'better'}. ${label[0][0].toUpperCase()}${label[0].slice(1)} still needs a repeat or his doctor’s word, so it stays on the list.`, ar: `📝 سجّلنا أنه ${outcome === 'recovered' ? 'تعافى' : 'تحسّن'}. لكن ${label[1]} ما زال يحتاج إعادة أو رأي طبيبه، فيبقى في القائمة.` });
      } else if (kind === 'review') itemAns.note = true; // the open-concern lines (R-FU-03) say the rest, unless the words were about another system
    } else {
      itemAns.note = true;
      codeLines.push({ en: '📝 Saved as a note. We could not tell what happened: press “Update” and choose one: a doctor reviewed it, you have an appointment, or he is better.', ar: '📝 حفظناها ملاحظة. لم نفهم تماماً ما حدث: اضغطوا «تحديث» واختاروا: راجعه طبيب، أو عندكم موعد، أو تحسّن.' });
    }
    if (itemAns.status) say(`Family update on ${f.id}: “${said}” → ${outcome}. ${itemAns.status}.`, { ar: `تحديث من الأهل على البند: «${said}». ${itemAns.status.startsWith('Updated') ? 'خرج من قائمة التذكير ويبقى لتأكيد الطبيب.' : ''}`, tool: 'continuity.item_update', finding: f.id });
    else say(`Family update on ${f.id}: “${said}” → ${outcome}.`, { ar: `تحديث من الأهل على البند: «${said}».`, tool: 'continuity.item_update', finding: f.id });
  }
  // AN ILLNESS CLOSED ON RECOVERY: the family says he fully recovered; a doctor saw him for it; nothing from it is still pending
  let episode = null;
  if (trigger.kind === 'observation' && !trigger.data.answers_request) {
    const ex = trigger.data.extracted || {}, text = String(trigger.data.text || '');
    const goneSys = (ex.symptom_changes || []).filter((c) => c.change === 'gone').map((c) => c.body_system);
    const full = goneSys.length > 0 || (RECOVERED.test(text) && !PARTIAL.test(text)) || (ex.recovery && RECOVERED.test(text));
    if (full && !PARTIAL.test(text)) {
      const ACT = (st) => !/^(Closed|Updated|Dismissed|Accepted|Resolved)/.test(st || '');
      const inFinding = new Set(mNow.findingOrder.map((id) => mNow.findings[id]).filter((ff) => ACT(ff.latest.data.status)).flatMap((ff) => ff.latest.data.evidence || []));
      const closedNotes = new Set((mNow.resolvedEpisodes || []).flatMap((e) => e.data.notes || []));
      const back = addDaysIso(trigger.t, -14);
      const visitNote = [...mNow.observations].reverse().find((o) => o.id !== trigger.id && o.t < trigger.t && o.t >= back && o.data.extracted?.care?.seen_by_doctor === 'yes');
      const visitDoc = [...mNow.documents].reverse().find((dd) => dd.t < trigger.t && dd.t >= back && !['lab_report', 'imaging_report'].includes(dd.data.document?.document_type || ''));
      const visit = [visitNote, visitDoc].filter(Boolean).sort((a, b) => (a.t < b.t ? 1 : -1))[0];
      if (visit) {
        const from = addDaysIso(visit.t, -3);
        const symOf = (o) => [...(o.data.extracted?.symptoms || []).filter((c) => c !== 'other'), ...(o.data.extracted?.other_symptoms || [])];
        const notes = mNow.observations.filter((o) => o.id !== trigger.id && o.t >= from && o.t < trigger.t && !closedNotes.has(o.id) && !inFinding.has(o.id) && symOf(o).length)
          .filter((o) => !goneSys.length || goneSys.includes('general') || symOf(o).some((c) => goneSys.includes(SYS_OF[c] || 'other')));
        // pending from this illness: an open item whose papers came in its time, or a follow-up a paper of its time asked for
        const upT = (id) => { const e = mNow.events.find((x) => x.id === id); if (!e) return ''; if (e.kind === 'lab_result') return mNow.events.find((x) => x.id === e.data.document)?.t || e.t; return e.t; };
        const pendingItems = mNow.findingOrder.map((id) => mNow.findings[id]).filter((ff) => ['pending_review', 'open_concern', 'follow_up_missing'].includes(ff.latest.data.type) && ACT(ff.latest.data.status) && (ff.latest.data.evidence || []).some((id) => upT(id) >= from));
        const pendingRecs = fuRecs.filter((r) => !r.done && r.doc.t >= from && r.doc.t <= trigger.t);
        if (notes.length && !pendingItems.length && !pendingRecs.length) {
          const syms = [...new Set(notes.flatMap(symOf))];
          episode = { notes: notes.map((o) => o.id), symptoms: syms, since: notes[0].t, visit: visit.id };
          const nm = (c) => [SYM(c), symAr(c)];
          codeLines.push({ en: `📝 Recorded: he recovered on his doctor’s treatment, as you told us. This illness (${syms.map((c) => nm(c)[0]).join(', ')}) is closed in his file and kept in his history.`,
            ar: `📝 سجّلنا أنه تعافى على علاج الطبيب، كما أخبرتمونا. وأغلقنا هذه الحالة (${syms.map((c) => nm(c)[1]).join('، ')}) في ملفه، وتبقى في تاريخه المرضي.` });
          say(`Illness closed on recovery: ${syms.join(', ')} (from ${fmtDate(episode.since)}); a doctor saw him (${visit.kind === 'document' ? 'uploaded paper' : 'family note'}); nothing from it is pending. Kept in his history.`,
            { ar: `أُغلقت الحالة بعد التعافي: ${syms.map((c) => nm(c)[1]).join('، ')}؛ رآه طبيب؛ ولا شيء منها معلّق. تبقى في تاريخه.`, tool: 'continuity.episode_closed' });
          add('episode_resolved', 'decision', trigger.t, { source: 'parent', label: 'Family note', chain: ['Parent', 'Agent'] }, { notes: episode.notes, symptoms: syms, since: episode.since, visit: visit.id, by: trigger.id, quote: text.slice(0, 160) });
        }
      }
    }
  }
  // an open concern this note uncovers is said in the reply by code, so the family never reads “all better” alone
  const openNow = concerns.filter((x) => x.gone && x.gone.id === trigger.id && !x.laterSame && !x.assessed && !mNow.findingOrder.some((id) => { const d = mNow.findings[id].latest.data; return d.key === x.key && !(d.type === 'pending_review' && !/^(Closed|Updated|Dismissed|Accepted)/.test(d.status)); }))
    .map((x) => ({ system: x.system.key, test: x.lab.data.test, value: x.lab.data.value, unit: x.lab.data.unit, t: x.lab.t, low: x.lab.data.range_low, high: x.lab.data.range_high, culture: Boolean(x.culture), value_text: x.lab.data.value_text, first: x.first.id !== x.lab.id ? { value: x.first.data.value, t: x.first.t, low: x.first.data.range_low, high: x.first.data.range_high } : null, antibiotics: x.antibiotics.map((a) => a.drug), relievers: x.relievers.map((a) => a.drug), resistant: x.resistant }));
  // "better" on the urine item, but the words were about another illness: recorded, and the item is said to stay open
  if (itemAns?.kind === 'review' && ['improved', 'recovered'].includes(itemAns.outcome) && !openNow.some((o) => `open:${o.system}` === itemAns.d.key))
    codeLines.push({ en: `📝 Recorded that he is ${itemAns.outcome === 'recovered' ? 'well' : 'better'}, as you told us. ${itemAns.d.lab?.culture ? 'His urine culture' : 'His urine test'} still waits for a doctor’s review, so it stays on the list.`,
      ar: `📝 سجّلنا ${itemAns.outcome === 'recovered' ? 'تعافيه' : 'تحسّنه'} كما أخبرتمونا. وتبقى ${itemAns.d.lab?.culture ? 'مزرعة البول' : 'نتيجة تحليل البول'} بانتظار مراجعة طبيب، فتبقى في القائمة.` });
  // without the AI model (busy, or the guide's fast mode), the code still says what it found about the open-concern story
  if (!agent?.ok && trigger.kind === 'observation') {
    for (const c of codeLines) say(c.en, { ar: c.ar, tool: 'safety.code_reply' });
    for (const lg of ['en']) { const { OPEN_LINES, VISIT_LINE } = storyLines({ open: openNow, trigger, lang: lg }); const ar = storyLines({ open: openNow, trigger, lang: 'ar' });
      [VISIT_LINE, ...OPEN_LINES].forEach((t, k) => { if (t) say(t, { ar: [ar.VISIT_LINE, ...ar.OPEN_LINES][k], tool: 'safety.code_reply' }); }); }
    // a doctor has already seen him for this (the family said so) and no warning is met: say it was recorded, never "contact the doctor"
    const care = trigger.data.extracted?.care;
    if (care?.seen_by_doctor === 'yes' && !codeLines.length && !warnLine && !trigger.data.extracted?.breathing_unclear && !openNow.length && !storyLines({ open: openNow, trigger, lang: 'en' }).VISIT_LINE) {
      const spAr = { ENT: 'الأنف والأذن', Paediatrics: 'الأطفال', Neurology: 'الأعصاب', Urology: 'المسالك', Dermatology: 'الجلدية', Ophthalmology: 'العيون', Dentistry: 'الأسنان' };
      const rx = care.treatment_prescribed === 'yes';
      say(`📝 Recorded in Youssef’s file: ${care.specialty ? `the ${care.specialty} doctor` : 'the doctor'} has seen him${rx ? ' and prescribed a treatment' : ''}, so this is under his doctor’s care.${rx ? ' Take a photo of the prescription with “Upload a document” so we add the medicines to his file and check them with his current ones.' : ''} Tell us if he gets worse or does not improve over the next days.`,
        { ar: `📝 سجّلنا في ملف يوسف أن ${care.specialty ? `طبيب ${spAr[care.specialty] || care.specialty}` : 'الطبيب'} عاينه${rx ? ' وكتب له علاجاً' : ''}، فالحالة تحت متابعة طبيبه.${rx ? ' صوّروا الروشتة من زر «ارفع مستنداً» لنضيف الأدوية إلى ملفه ونفحصها مع أدويته الحالية.' : ''} أخبرونا إن ساءت حالته أو لم يتحسن خلال الأيام القادمة.`, tool: 'safety.code_reply' });
    }
  }
  if (agent?.ok && agent.finish) await agent.finish({ codeLines, open: openNow, warn: warnLine ? { ...warnLine, now: wNow } : null, identified: [...mentioned, ...rxMeds.map((x) => ({ as_written: x.name, generic: x.generic }))].map((x) => ({ as_written: x.as_written, generic: x.generic || null })), duplicates: duplicates.map((d) => ({ g: d.g, as_written: d.as_written, same_class: d.same_class || null, other: d.other || null })), continuity: continuity.checks.filter((c) => c.status === 'alert').map((c) => c.en), ddi: ddi && { status: ddi.status, found: ddi.pairs.filter((p) => p.status === 'mention_found').map((p) => ({ key: p.key, a: p.drug_a, b: p.drug_b, given: interactions.find((x) => [x.g, x.c].sort().join('+') === p.key)?.given || 'no', plain: interactions.find((x) => [x.g, x.c].sort().join('+') === p.key)?.plain || null, label_text: p.quotes.map((q) => q.text).join(' | ') })), incomplete: ddi.pairs.filter((p) => p.status === 'incomplete').map((p) => p.drug_a) } });

  // 4 · REASSESS
  const findingsItem = plan.find((p) => p.id === 'findings');
  if (findingsItem) setStatus(findingsItem, 'running');
  const versions = [];
  const candidates = [];
  if (trigger.kind !== 'review') {
    const a = evalAllergyConflict(m); if (a && (trigger.kind === 'prescription' || (a.reaction && a.reaction.note === trigger.id) || (doc && trigger.data.identity?.ok !== false && doc.medicines.some((x) => x.cls)) || m.findings.F1)) candidates.push(a);
    if (!(doc && trigger.data.identity && !trigger.data.identity.ok)) candidates.push(...evalLabsOutOfRange(m, trigger));
    const b = evalMedEffect(m, m.findings.F2); if (b) candidates.push(b);
    const w = evalWarning(trigger, m);
    if (w?.key) {
      // the same danger sign reported again updates ONE alert with its history, instead of a new alert each day
      const prevF = m.findingOrder.map((id) => m.findings[id]).find((f) => f.latest.data.key === w.key);
      if (prevF) {
        const ev = [...new Set([...prevF.latest.data.evidence, ...w.evidence])];
        Object.assign(w, { evidence: ev, links: ev, statement: `${w.statement} · reported ${ev.length} times (latest ${fmtDate(trigger.t)})` });
      }
    }
    if (w) candidates.push(w);
    candidates.push(...evalReactionLink(m, trigger, screen));
    candidates.push(...evalAllergyExposure(m, trigger));
    for (const d of duplicates.filter((x) => x.same_class)) {
      candidates.push({ type: 'duplicate_medicine', kind: 'rule', key: `dup:${d.g}`, drug: d.g, as_written: d.as_written, same_class: d.same_class, other: d.other, status: 'Needs clinician review',
        statement: `${d.g} (new) and ${d.other} (already taken, ${d.prevDose || 'dose on record'}) are both ${d.same_class} medicines: possible duplicate therapy`,
        reason: `Two medicines of the same family at once is rarely intended. The agent does not know whether the new one replaces the current one.`,
        fields: [{ label: 'New', value: d.as_written }, { label: 'Already takes', value: `${d.other} ${d.prevDose}` }, { label: 'Family', value: d.same_class }],
        balance: { support: 1, against: 0, missing: 1 }, missing: ['Is the new one instead of the current one, or in addition?'],
        evidence: [trigger.id, d.prevStart].filter(Boolean), rules: ['R-DUP-01'], links: [trigger.id, d.prevStart].filter(Boolean) });
    }
    for (const x of fuLabs) {
      const f = m.findingOrder.map((id) => m.findings[id]).find((ff) => ff.latest.data.key === x.key);
      const l = x.lab;
      if (x.open && (!f || (/^(Closed|Updated)/.test(f.latest.data.status) && !/family says/.test(f.latest.data.status) && f.latest.data.lab?.t !== x.lab.t))) candidates.push({ type: 'follow_up_missing', kind: 'rule', key: x.key, test: x.test, status: 'Needs clinician review',
        statement: `${l.data.test} ${l.data.value} ${l.data.unit} on ${fmtDate(l.t)} was outside the report’s range (${l.data.range_low ?? ''}–${l.data.range_high ?? ''}); no later ${l.data.test} result was found in the available records`,
        reason: 'An abnormal result was documented. We did not find documentation of a follow-up test in the records available to us; this does not mean that no follow-up happened.',
        fields: [{ label: 'Result', value: `${l.data.value} ${l.data.unit} · ${fmtDate(l.t)}` }, { label: 'Later result', value: 'not found in the available records' }],
        lab: { value: l.data.value, unit: l.data.unit, t: l.t, low: l.data.range_low, high: l.data.range_high },
        balance: { support: 1, against: 0, missing: 1 }, missing: [`Was a repeat ${l.data.test} done or planned?`], evidence: [l.id], rules: ['R-FU-01'], links: [l.id] });
      if (!x.open && f && !/^(Closed|Updated|Dismissed|Accepted)/.test(f.latest.data.status)) candidates.push({ ...f.latest.data, fid: f.id, status: 'Updated · newer result found, for the doctor to confirm', statement: `${l.data.test} follow-up received: ${l.data.value} ${l.data.unit} on ${fmtDate(l.t)} (earlier ${f.latest.data.lab?.value ?? ''} ${f.latest.data.lab?.unit ?? ''} on ${fmtDate(f.latest.data.lab?.t)}); awaiting clinician confirmation`, fields: [{ label: 'Earlier result', value: `${f.latest.data.lab?.value ?? ''} ${f.latest.data.lab?.unit ?? ''} · ${fmtDate(f.latest.data.lab?.t)}` }, { label: 'Follow-up result', value: `${l.data.value} ${l.data.unit} · ${fmtDate(l.t)}` }, { label: 'Clinician confirmation', value: 'awaiting' }], missing: ['The doctor’s confirmation of the follow-up result'], newer: { value: l.data.value, unit: l.data.unit, t: l.t }, reason: `A later ${l.data.test} result (${l.data.value} ${l.data.unit}, ${fmtDate(l.t)}) is now in the record.`, evidence: [...f.latest.data.evidence, l.id], missing: [] });
    }
    for (const x of concerns) {
      const f = m.findingOrder.map((id) => m.findings[id]).find((ff) => ff.latest.data.key === x.key);
      const l = x.lab, sys = x.system;
      const newer = x.laterSame || x.assessed;
      const labTxt = (q) => (grewTxt(q) ? `${q.data.test} on ${fmtDate(q.t)} grew ${q.data.value_text}` : `${q.data.test} ${q.data.value} ${q.data.unit} on ${fmtDate(q.t)} (report range ${q.data.range_low ?? ''}–${q.data.range_high ?? ''})`);
      const fd = f?.latest.data;
      const pendingActive = Boolean(f && fd.type === 'pending_review' && !/^(Closed|Updated|Dismissed|Accepted)/.test(fd.status));
      // the family answers "has a doctor reviewed it?": yes moves it to "for the doctor to confirm"; "not yet" keeps it as it is
      const ans = trigger.kind === 'observation' && trigger.data.answers_request ? m.infoRequests[trigger.data.answers_request] : null;
      const reviewedNow = pendingActive && ans?.kind === 'open_review' && ans.key === x.key && saysReviewed(trigger);
      if (reviewedNow) candidates.push({ ...fd, fid: f.id, status: 'Updated · the family says a doctor reviewed it, for the doctor to confirm',
        reason: `The family answered “${ans.question}”: “${String(trigger.data.text || '').slice(0, 160)}”. No doctor’s paper about it is in the file yet.`, evidence: [...fd.evidence, trigger.id], missing: ['A doctor’s note or result confirming the review'] });
      // R-FU-04: from the moment the abnormal result is in his file, it waits for a doctor's review: a calm item, not a warning
      const labBlock = { test: l.data.test, value: l.data.value, value_text: l.data.value_text, unit: l.data.unit, t: l.t, low: l.data.range_low, high: l.data.range_high, culture: Boolean(x.culture) };
      const firstBlock = x.first.id !== l.id ? { test: x.first.data.test, value: x.first.data.value, unit: x.first.data.unit, t: x.first.t, low: x.first.data.range_low, high: x.first.data.range_high } : null;
      const pend = { type: 'pending_review', kind: 'rule', key: x.key, system: sys.key, test: l.data.test, lab_id: l.id, status: 'Awaiting a doctor’s review',
        statement: `${labTxt(l)}${x.first.id !== l.id ? `, with ${labTxt(x.first)}` : ''}; no doctor’s review of it was found in the available records yet`,
        reason: `An abnormal result stays on the list until a doctor’s review of it is in the file. This is a reminder, not a warning.${x.resistant.length ? ` The culture report lists the organism as resistant to ${x.resistant.join(', ')}, which was prescribed since.` : ''}`,
        fields: [{ label: 'Result', value: labTxt(l) }, ...(firstBlock ? [{ label: 'Earlier', value: labTxt(x.first) }] : []), ...(x.resistant.length ? [{ label: 'Culture: resistant to', value: `${x.resistant.join(', ')} (prescribed since)` }] : []), { label: 'Assessment', value: 'not found in the available records yet' }],
        lab: labBlock, first: firstBlock, antibiotics: x.antibiotics.map((a) => a.drug), relievers: x.relievers.map((a) => a.drug), resistant: x.resistant,
        balance: { support: 1, against: 0, missing: 1 }, missing: ['Has a doctor reviewed this result?'], evidence: [x.first.id, l.id, ...x.antibiotics.map((a) => a.start?.id)].filter((v, k, a) => v && a.indexOf(v) === k), rules: ['R-FU-04'], links: [l.id] };
      if (!x.gone && !newer && !f) candidates.push(pend);
      // a newer result of the same episode, or a medicine the culture lists as resistant, refreshes the item (same status)
      else if (pendingActive && !x.gone && !newer && !reviewedNow && (fd.lab_id !== l.id || String(fd.resistant || []) !== String(x.resistant))) candidates.push({ ...pend, fid: f.id, ...(fd.snooze_until ? { snooze_until: fd.snooze_until } : {}), ...(fd.family_note ? { family_note: fd.family_note, family_t: fd.family_t } : {}), evidence: [...new Set([...pend.evidence, ...(fd.evidence || [])])] }); // keeps the family's note and pause
      if (x.gone && !newer && !reviewedNow && (!f || pendingActive)) candidates.push({ ...(pendingActive ? { fid: f.id } : {}), type: 'open_concern', kind: 'rule', key: x.key, system: sys.key, test: l.data.test, status: 'Needs clinician review',
        statement: `Unresolved ${sys.name} concern: ${labTxt(l)}${x.first.id !== l.id ? `, with ${labTxt(x.first)}` : ''}; the symptoms were later reported gone (${fmtDate(x.gone.t)}), and no clinical assessment or later result was found in the available records`,
        reason: `Symptom improvement alone does not confirm whether the earlier finding was assessed or has resolved.${x.resistant.length ? ` The culture report lists the organism as resistant to ${x.resistant.join(', ')}, which was prescribed since for another reason.` : x.antibiotics.length ? ` The ${x.antibiotics.map((a) => a.drug).join(', ')} prescribed since then for another reason cannot be assumed to have treated it.` : ''}${x.relievers.length ? ` ${x.relievers.map((a) => a.drug).join(', ')} (prescribed since, for another reason) can ease pain and burning without treating their cause.` : ''} His clinician (for example the urologist who requested the test) can decide on further assessment and treatment.`,
        fields: [{ label: 'Result', value: labTxt(l) }, ...(x.first.id !== l.id ? [{ label: 'Earlier', value: labTxt(x.first) }] : []), { label: 'Symptoms', value: `reported gone · ${fmtDate(x.gone.t)}` }, ...(x.resistant.length ? [{ label: 'Culture: resistant to', value: x.resistant.join(', ') }] : []), { label: 'Assessment', value: 'not found in the available records' }],
        lab: { test: l.data.test, value: l.data.value, value_text: l.data.value_text, unit: l.data.unit, t: l.t, low: l.data.range_low, high: l.data.range_high, culture: Boolean(x.culture) },
        first: x.first.id !== l.id ? { test: x.first.data.test, value: x.first.data.value, unit: x.first.data.unit, t: x.first.t, low: x.first.data.range_low, high: x.first.data.range_high } : null,
        gone_t: x.gone.t, gone_text: x.gone.data.text, antibiotics: x.antibiotics.map((a) => a.drug), relievers: x.relievers.map((a) => a.drug), resistant: x.resistant,
        balance: { support: 2, against: 0, missing: 1 }, missing: ['Was the result assessed and treated by a clinician?'], evidence: [x.first.id, l.id, x.gone.id, ...x.antibiotics.map((a) => a.start?.id), ...x.relievers.map((a) => a.start?.id)].filter((v, k, a) => v && a.indexOf(v) === k), rules: ['R-FU-03'], links: [l.id, x.gone.id] });
      if (newer && f && !/^(Closed|Updated|Dismissed|Accepted)/.test(f.latest.data.status)) candidates.push({ ...f.latest.data, fid: f.id, status: 'Updated · newer information found, for the doctor to confirm',
        reason: x.laterSame ? `A later ${x.laterSame.data.test} result (${x.laterSame.data.value} ${x.laterSame.data.unit}, ${fmtDate(x.laterSame.t)}) is now in the record.` : `A later clinical document (${x.assessed.data.document?.department || x.assessed.data.document?.issuer || 'uploaded document'}, ${fmtDate(x.assessed.t)}) mentions the ${sys.name} concern.`,
        evidence: [...f.latest.data.evidence, newer.id], missing: [] });
    }
    // the family's update on one item: a status change, a pause of the reminders, or a note on the item (never a deletion)
    if (itemAns && m.findings[itemAns.fid]) {
      const f = m.findings[itemAns.fid], d = f.latest.data;
      const ACT = !/^(Closed|Updated|Dismissed|Accepted|Resolved)/.test(d.status || '');
      const said = String(trigger.data.text || '').slice(0, 160);
      const uncovered = openNow.some((o) => `open:${o.system}` === d.key);
      if (itemAns.status && ACT) candidates.push({ ...d, fid: f.id, status: itemAns.status, reason: `The family wrote: “${said}”. No doctor’s paper about it is in the file yet.`, family_note: said, family_t: trigger.t, evidence: [...d.evidence, trigger.id], missing: ['A doctor’s note or result confirming it'] });
      else if (itemAns.snooze) candidates.push({ ...d, fid: f.id, snooze_until: itemAns.snooze, family_note: said, family_t: trigger.t, evidence: [...d.evidence, trigger.id] });
      else if (itemAns.note && !uncovered) candidates.push({ ...d, fid: f.id, family_note: said, family_t: trigger.t, evidence: [...d.evidence, trigger.id] });
    }
    for (const x of fuRecs) {
      const f = m.findingOrder.map((id) => m.findings[id]).find((ff) => ff.latest.data.key === x.key);
      const where = `${x.doc.data.document?.department || x.doc.data.document?.issuer || 'an uploaded document'}`;
      // a recommended repeat of a test that already has an open follow-up alert is not listed twice
      const sameLab = x.rec.type === 'test' && fuLabs.some((l) => l.open && `${x.rec.target} ${x.rec.as_written}`.toUpperCase().includes(l.test));
      if (x.overdue && !f && !sameLab) candidates.push({ type: 'follow_up_missing', kind: 'rule', key: x.key, recommendation: x.rec.as_written, status: 'Needs clinician review',
        statement: `Recommended on ${fmtDate(x.from)} (${where}): “${x.rec.as_written}”; no matching ${x.rec.type === 'test' ? 'result' : 'visit report'} was found in the available records after it (due about ${fmtDate(x.due)})`,
        reason: 'Follow-up documentation not found. This does not mean the follow-up did not happen; it may simply not have been uploaded.',
        fields: [{ label: 'Recommendation', value: x.rec.as_written }, { label: 'From', value: `${where} · ${fmtDate(x.from)}` }, { label: 'Due', value: fmtDate(x.due) }],
        rec_from: x.from, rec_due: x.due, where, rec_target: x.rec.target || null,
        balance: { support: 1, against: 0, missing: 1 }, missing: ['Did this follow-up happen? If so, can the report be uploaded?'], evidence: [x.doc.id], rules: ['R-FU-02'], links: [x.doc.id] });
      if (x.done && f && !/^(Closed|Updated|Dismissed|Accepted)/.test(f.latest.data.status)) candidates.push({ ...f.latest.data, fid: f.id, status: 'Updated · newer record found, for the doctor to confirm', reason: 'A matching record after the recommendation is now in the file. The doctor confirms whether this closes it.', missing: [] });
    }
    for (const o of omissions) candidates.push({ type: 'med_omission', kind: 'rule', key: `omit:${o.g}`, drug: o.g, status: 'Needs clinician review',
      statement: `${o.g} (on his record since ${fmtDate(o.med?.since)}, ${o.med?.dose || ''}) is absent from the “${o.section}” list of the uploaded ${doc?.department ? `${doc.department} ` : ''}document`,
      reason: 'Previously documented medication is absent from the latest medicine list. Please verify whether discontinuation was intentional. The agent does not change his medicine list.',
      since: o.med?.since || null, dose: o.med?.dose || '', section: o.section, dept: doc?.department || '',
      fields: [{ label: 'Medicine', value: `${o.g} ${o.med?.dose || ''}` }, { label: 'List', value: o.section }], balance: { support: 1, against: 0, missing: 1 },
      missing: ['Was it stopped on purpose, or left off the list?'], evidence: [trigger.id, o.med?.start?.id].filter(Boolean), rules: ['R-OMIT-01'], links: [trigger.id, o.med?.start?.id].filter(Boolean) });
    for (const d of duplicates.filter((x) => !x.same_class)) {
      candidates.push({ type: 'duplicate_medicine', kind: 'rule', key: `dup:${d.g}`, drug: d.g, as_written: d.as_written, status: 'Needs clinician review',
        statement: `“${d.as_written}” (${d.source === 'prescription' ? 'new prescription' : 'named by the family'}) is ${d.g}, which Youssef already takes (${d.prevDose || 'dose on record'} since ${fmtDate(d.since)}): possible duplicate`,
        reason: `Same active ingredient under ${String(d.as_written).toLowerCase() === d.g ? 'the same name' : 'another name'}. If both are given, he receives more than the intended dose. The agent does not know whether the new one replaces the current one.`,
        fields: [{ label: 'New', value: d.as_written }, { label: 'Already takes', value: `${d.g} ${d.prevDose}` }],
        balance: { support: 1, against: 0, missing: 1 }, missing: ['Is the new one instead of the current one, or in addition?'],
        evidence: [trigger.id, d.prevStart].filter(Boolean), rules: ['R-DUP-01'], links: [trigger.id, d.prevStart].filter(Boolean) });
    }
    for (const { g, c, ix, given, plain } of interactions) {
      const q = ix.quotes[0];
      const startC = m.meds[c]?.start?.id;
      candidates.push({ type: 'drug_interaction', kind: 'rule', key: `interaction:${[g, c].sort().join('+')}`, drug: g, other: c, status: 'Needs clinician review',
        statement: `${g} is new for Youssef and ${['unconfirmed', 'not_started'].includes(rxStatus(m, c, trigger.t)) ? `${c} was recently prescribed to him (start not confirmed)` : `he takes ${c}`}: the official ${q.label} label mentions ${q.mentions} (${q.section})`,
        reason: `The ${q.label} label (FDA) says: “${q.text}”. The agent does not judge whether this applies to Youssef or what to change; it brings the text to his doctor.`,
        fields: [{ label: 'New medicine', value: g }, { label: 'He takes', value: c }, { label: 'Label text', value: q.text }],
        label_quote: q, label_plain: plain || null, given, balance: { support: 1, against: 0, missing: 1 }, missing: [`Has he started ${g}, and who prescribed it? Does his neurologist know?`],
        evidence: [trigger.id, startC].filter(Boolean), rules: ['R-IX-01'], links: [trigger.id, startC].filter(Boolean) });
    }
    candidates.push(...conflicts.map(conflictFinding));
  }
  // the family corrects a sign that an alert rested on: the alert is marked "Corrected by the family", never closed; the doctor decides
  if (agent?.ok) for (const up of agent.case_updates.filter((x) => x.direction === 'corrected_by_parent' || (x.direction === 'weaker' && agent.facts.some((f) => f.status === 'improving' || f.status === 'absent')))) {
    const f = m.findings[up.case]; if (!f) continue;
    const lv = f.latest.data;
    if (!['warning', 'possible_reaction', 'allergy_exposure'].includes(lv.type) || /^(Dismissed|Closed|Corrected)/.test(lv.status)) continue;
    const { finding, version, cycle: _c, trigger: _t, connected, explanation, ...base } = lv;
    if (up.direction === 'weaker' && lv.type === 'allergy_exposure') continue; // an allergy exposure is not lowered by "he is better"
    const corrected = up.direction === 'corrected_by_parent';
    const said = agent.facts.find((x) => x.status === (corrected ? 'absent' : 'improving'))?.quote || agent.facts.find((x) => x.status === 'absent' || x.status === 'improving')?.quote || trigger.data.text;
    candidates.push({ ...base, fid: up.case, status: corrected ? 'Corrected by parent' : 'Improving per parent', reason: `The family wrote: “${String(said).slice(0, 120)}”. ${String(up.why).slice(0, 200)} The alert stays visible until the doctor decides.`,
      evidence: [...lv.evidence, trigger.id], balance: { ...(lv.balance || {}), against: (lv.balance?.against || 0) + 1 } });
    say(corrected ? `${up.case}: the family corrected the sign this alert rested on. It is marked “corrected by the family” and stays for the doctor.` : `${up.case}: the family reports he is improving. The alert moves from “now” to “today” and stays for the doctor.`,
      { ar: corrected ? 'صحّح الأهل العلامة التي قام عليها التنبيه، فصار التنبيه «صحّحه الأهل» ويبقى أمام الطبيب.' : 'ذكر الأهل أنه يتحسن، فصار التنبيه «تواصلوا مع الطبيب اليوم» بدل «الآن»، ويبقى أمام الطبيب.', tool: 'agent.update', finding: up.case, highlight: true });
  }
  let nextNum = Math.max(2, ...m.findingOrder.map((id) => Number(id.slice(1)))) + 1;
  for (const c of candidates) {
    const same = c.key ? m.findingOrder.find((id) => m.findings[id].latest.data.key === c.key) : c.drug ? m.findingOrder.find((id) => m.findings[id].type === c.type && m.findings[id].latest.data.drug === c.drug) : null;
    const fid = c.fid || FIXED_ID[c.type] || same || `F${nextNum++}`;
    delete c.fid;
    const prev = m.findings[fid]?.latest || null;
    if (prev && material(prev.data) === material(c)) continue;
    const v = (m.findings[fid]?.versions.length || 0) + 1;
    const e = add('finding_version', 'finding', trigger.t, { source: 'ai', label: 'Agent finding', chain: ['AI-generated'] }, { finding: fid, version: v, cycle, ...c, trigger: trigger.id, connected: c.connected || (c.type === 'allergy_conflict' ? connection : null) });
    versions.push({ fid, prev, next: e });
    concept('Provenance');
    if (c.evidence.some((id) => m.events.concat(created).find((x) => x.id === id)?.layer === 'observation')) concept('Observation memory');
    if (prev) { concept('Reassessment'); say(prev.data.status === c.status ? `${fid} updated with new evidence; status unchanged (${c.status}).` : `${fid} reassessed: ${prev.data.status} → ${c.status}.`, { ar: prev.data.status === c.status ? 'حُدِّث التنبيه بمعلومة جديدة، ودرجته كما هي.' : 'أعاد المساعد تقييم التنبيه بعد المعلومة الجديدة، وتغيّرت درجته.', tool: 'reassess', finding: fid, highlight: true }); }
    else if (c.type === 'inconsistency') say(`Potential medical inconsistency recorded · ${fid} · clinician review recommended${c.affects ? `; ${c.affects} is not changed automatically, it is flagged for reassessment at review` : ''}.`, { tool: 'generate', finding: fid, highlight: true });
    else say(`${c.type === 'allergy_conflict' ? 'Potential safety finding' : c.type === 'warning' ? 'Warning finding' : c.type === 'lab_out_of_range' ? 'Lab result for review' : 'Pattern for review'} generated · ${fid}.`, { tool: 'generate', finding: fid });
    emit({ type: 'finding_version', finding: fid, prev, next: e, t_ms: ms() });
  }
  if (trigger.kind === 'diagnosis' && m.findings.F2 && !versions.some((v) => v.fid === 'F2')) say('F2 unchanged: its notes began before this illness.', { tool: 'reassess', finding: 'F2' });
  // the "has a doctor reviewed it?" question is closed once the item is an open concern or has news for the doctor
  const mQ = project([...log, ...created]);
  for (const x of concerns) {
    const d = mQ.findingOrder.map((id) => mQ.findings[id]).find((ff) => ff.latest.data.key === x.key)?.latest.data;
    if (!d || (d.type === 'pending_review' && !/^(Closed|Updated|Dismissed|Accepted)/.test(d.status))) continue;
    for (const r of Object.values(mQ.infoRequests).filter((q) => q.kind === 'open_review' && q.key === x.key && !q.answered))
      add('request_closed', 'decision', trigger.t, { source: 'ai', label: 'Agent', chain: ['Rule'] }, { request: r.id, by: trigger.id, reason: d.type === 'open_concern' ? 'The item became an open concern.' : 'Newer information is in the file.' });
  }
  // a prescription that arrives answers the agent's own open question about which treatment was given ("did the doctor prescribe anything?")
  if (doc && trigger.kind === 'document' && (doc.medicines || []).length && (doc.document_type || '') !== 'lab_report')
    for (const r of Object.values(mQ.infoRequests).filter((q) => !q.answered && q.kind === 'agent' && q.event?.t <= trigger.t && /treatment|prescri|medicine|medication|علاج|دواء|أدوية|روشتة|وصفة|وصف/i.test(`${q.question} ${q.question_ar || ''}`)))
      add('request_closed', 'decision', trigger.t, { source: 'ai', label: 'Agent', chain: ['Rule'] }, { request: r.id, by: trigger.id, reason: 'answered by the uploaded prescription' });
  // R-FU-04 · a new paper while an abnormal result still waits for a doctor's review: one calm reminder, the culture report's own
  // resistance line for a medicine on this paper, and one question to the family (asked once, never repeated)
  const resLine = {};
  if (doc && trigger.kind === 'document') for (const x of concerns) {
    const pd = mPrev.findingOrder.map((id) => mPrev.findings[id]).find((ff) => ff.latest.data.key === x.key)?.latest.data;
    if (!pd || pd.type !== 'pending_review' || /^(Closed|Updated|Dismissed|Accepted)/.test(pd.status)) continue;
    if (x.laterSame || x.assessed || x.gone || x.lab.data.document === trigger.id) continue;
    const here = new Set((doc.medicines || []).map((mm) => mm.generic || resolveDrug(mm.name || '')?.generic).filter(Boolean));
    const resHere = x.resistant.filter((g) => here.has(g));
    const dl = fmtDate(x.lab.t);
    const en = `${x.culture ? `His urine culture on ${dl} grew bacteria` : `His urine test on ${dl} was abnormal`}, and no doctor’s review of it is in his file yet.${resHere.length ? ` According to the culture report itself, the bacteria are resistant to ${resHere.join(', ')}, which is on this prescription: tell the doctor who prescribed it. Do not stop or change any medicine on your own.` : ''}`;
    const dla = arDate(x.lab.t), lil = (n) => (n.startsWith('ال') ? `ل${n.slice(1)}` : `لـ${n}`); // للأزيثرومايسين
    const ar = `${x.culture ? `مزرعة البول بتاريخ ${dla} أظهرت نمو بكتيريا` : `تحليل البول بتاريخ ${dla} كان غير طبيعي`}، ولا توجد في ملفه مراجعة طبيب لها بعد.${resHere.length ? ` وبحسب تقرير المزرعة نفسه، البكتيريا مقاومة ${resHere.map((g) => lil(AR_DRUG_NAME(g))).join(' و')} المكتوب في هذه الروشتة: أخبروا الطبيب الذي كتبه بذلك. ولا توقفوا أو تغيّروا أي دواء من أنفسكم.` : ''}`;
    say(en, { ar, tool: 'continuity.open_review', origin: 'triggered', resistant: resHere });
    resLine[x.key] = resHere;
    if (false) { // replaced by the “Update” button on the item (kept for older sessions' answers)
      const q = `Has a urologist (or another doctor) reviewed his urine ${x.culture ? 'culture' : 'test'} result of ${dl}? If yes, you can upload the doctor’s paper.`;
      const qAr = `هل راجع طبيب المسالك (أو طبيب آخر) نتيجة ${x.culture ? 'مزرعة البول' : 'تحليل البول'} بتاريخ ${dla}؟ إن كان قد راجعها، يمكنكم رفع ورقة الطبيب.`;
      add('info_request', 'decision', trigger.t, { source: 'ai', label: 'Agent question', chain: ['Rule'] }, { id: `Q-${trigger.id}-review`, finding: null, question: q, question_ar: qAr, ask: 'parent', by: 'rule', kind: 'open_review', key: x.key,
        choices: [{ en: 'Yes, a doctor has reviewed it', ar: 'نعم، راجعها طبيب' }, { en: 'Not yet', ar: 'ليس بعد' }] });
    }
    m = project([...log, ...created]);
  }
  if (findingsItem) setStatus(findingsItem, 'done', versions.length ? `${versions.length} updated` : 'no change');
  m = project([...log, ...created]);

  // the agent's own question, born from what is missing after reading the file (one at a time, never a repeat)
  if (agent?.ok) {
    // a question this message answers is closed; an older agent question is replaced by the new one
    const openQ = Object.values(m.infoRequests).filter((r) => !r.answered);
    const answered = new Set([agent.answers_question, trigger.data.answers_request].filter(Boolean));
    for (const r of openQ) {
      const touched = agent.case_updates.some((u) => u.case === r.finding && u.direction !== 'unchanged') && (r.kind === 'agent' || r.by === 'ai');
      const replaced = r.kind === 'agent' && agent.compose?.question;
      if (answered.has(r.id) || touched || replaced) add('request_closed', 'decision', trigger.t, { source: 'ai', label: 'Agent', chain: ['AI-generated'] }, { request: r.id, by: trigger.id, reason: answered.has(r.id) || touched ? 'answered' : 'replaced by a newer question' });
    }
    m = project([...log, ...created]);
  }
  if (agent?.ok && agent.compose?.question) {
    const q = agent.compose.question;
    // never ask again what the family has just answered (“what is his breathing rate?” → “25” → the same question)
    const words = (t) => new Set(String(t || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2));
    const same = (x, y) => { const A = words(x), B = words(y); if (!A.size || !B.size) return false; let k = 0; for (const w of A) if (B.has(w)) k += 1; return k / Math.min(A.size, B.size) >= 0.5; };
    const justAnswered = [trigger.data.answers_request].filter(Boolean).map((id) => m.infoRequests[id]).filter(Boolean);
    const dup = Object.values(m.infoRequests).some((r) => !r.answered && (r.question === q || r.question_ar === q))
      || justAnswered.some((r) => same(r.question, q) || same(r.question_ar, q) || same(r.question, agent.compose.question_en) || same(r.question_ar, agent.compose.question_en));
    if (!dup) add('info_request', 'decision', trigger.t, { source: 'ai', label: 'Agent question', chain: ['AI-generated'] }, { id: `Q-${trigger.id}-agent`, finding: (agent.related_cases || []).find((c) => m.findings[c]) || null, question: agent.compose.question_en || q, question_ar: input.lang === 'ar' ? q : null, ask: 'parent', by: 'ai', kind: 'agent', why: agent.missing || null });
    m = project([...log, ...created]);
  }

  // A breathing phrase in a nose context, with no sign of the chest: one question to the family instead of a warning (code decides)
  if (trigger.kind === 'observation' && ex?.breathing_unclear && !(ex.symptoms || []).includes('breathing_difficulty')
    && !Object.values(m.infoRequests).some((r) => !r.answered && r.kind === 'breathing')) {
    const q = 'Is it only a blocked nose, or is he struggling to breathe from his chest (panting, ribs pulling in with each breath, blue lips, hard to speak)?';
    const qAr = 'هل المشكلة انسداد في الأنف فقط، أم أنه يتنفس بصعوبة من صدره (لهاث، أو صدره يدخل مع كل نفس، أو شفتاه زرقاوان، أو يصعب عليه الكلام)؟';
    add('info_request', 'decision', trigger.t, { source: 'ai', label: 'Agent question', chain: ['Rule'] }, { id: `Q-${trigger.id}-breath`, finding: null, question: q, question_ar: qAr, ask: 'parent', by: 'rule', kind: 'breathing' });
    say(`The note says he cannot breathe well, in the context of a blocked nose and with no sign of the chest. The trouble-breathing warning (R-WARN-04) is not raised on these words alone; the family was asked: “${q}”`,
      { ar: `الرسالة تذكر صعوبة في التنفس مع انسداد في الأنف، دون أي علامة في الصدر. لم يُصدَر تحذير صعوبة التنفس على هذه الكلمات وحدها، وسألنا الأهل: «${qAr}»`, tool: 'safety.breathing_clarify', origin: 'triggered', highlight: true });
    m = project([...log, ...created]);
  }
  // A paper uploaded soon after the family described a visit to one specialty, but printed by another: ask before trusting it as that visit
  if (doc && trigger.data.identity?.ok !== false) {
    const SP = [['Urology', /\burolog|مسالك/i], ['Neurology', /neurolog|أعصاب|اعصاب/i], ['ENT', /\bent\b|otolaryng|أنف|انف/i], ['Dermatology', /dermat|جلدية/i], ['Ophthalmology', /ophthalm|عيون/i], ['Dentistry', /\bdent|أسنان/i], ['Paediatrics', /paediatric|pediatric|أطفال|اطفال/i]];
    const got = SP.filter(([, re]) => re.test(`${doc.department || ''} ${doc.issuer || ''}`)).map(([k]) => k);
    // the LATEST visit the family described decides; if it names no specialty ("we saw the doctor"), there is nothing to compare
    const note = [...mPrev.observations].reverse().find((o) => o.t <= trigger.t && o.t >= addDaysIso(trigger.t, -7) && o.data.extracted?.care?.seen_by_doctor === 'yes');
    const said = String(note?.data.extracted.care.specialty || '');
    const want = said ? (SP.find(([k, re]) => k.toLowerCase() === said.toLowerCase() || re.test(said))?.[0] || null) : null;
    if (want && got.length && !got.includes(want)) {
      const spAr = { ENT: 'الأنف والأذن', Paediatrics: 'الأطفال', Neurology: 'الأعصاب', Urology: 'المسالك', Dermatology: 'الجلدية', Ophthalmology: 'العيون', Dentistry: 'الأسنان' };
      const dd = docDate(doc.document_date);
      const q = `You told us about a visit to the ${want} doctor, but this paper is from ${doc.department || doc.issuer}${dd ? `, dated ${fmtDate(dd)}` : ''}. Is this the paper from that visit, or from another one? If you have the ${want} prescription, please upload it.`;
      const qAr = `ذكرتم زيارة طبيب ${spAr[want] || want}، لكن هذه الورقة من ${doc.department ? `عيادة ${DEPT_AR(doc.department)}` : doc.issuer}${dd ? ` بتاريخ ${fmtDate(dd)}` : ''}. هل هي ورقة تلك الزيارة، أم من زيارة أخرى؟ إن كانت عندكم روشتة طبيب ${spAr[want] || want} فارفعوها من فضلكم.`;
      add('info_request', 'decision', trigger.t, { source: 'ai', label: 'Agent question', chain: ['Rule'] }, { id: `Q-${trigger.id}-docmatch`, finding: null, question: q, question_ar: qAr, ask: 'parent', by: 'rule', kind: 'doc_mismatch', document: trigger.id });
      say(`Document check: the family described a ${want} visit on ${fmtDate(note.t)}, but this paper is printed by ${doc.department || doc.issuer}. Its items are recorded with their source, and the family was asked whether it is the right paper.`,
        { ar: `فحص المستند: ذكر الأهل زيارة طبيب ${spAr[want] || want} بتاريخ ${fmtDate(note.t)}، لكن هذه الورقة صادرة من ${doc.department ? `عيادة ${DEPT_AR(doc.department)}` : doc.issuer}. سُجّلت بنودها بمصدرها، وسألنا الأهل هل هي الورقة المقصودة.`, tool: 'safety.doc_mismatch', origin: 'triggered', highlight: true });
      m = project([...log, ...created]);
    }
  }

  // CONTINUITY · after every uploaded paper: everything still open in his file, each with the paper that would complete it,
  // and any missing link this paper just completed, so the family keeps the story whole (one calm list, no new question)
  let openList = null;
  if (doc && trigger.kind === 'document') {
    const ACTIVE = (st) => !/^(Closed|Updated|Dismissed|Accepted|Resolved)/.test(st || '');
    const reviewedOff = (fid) => { const r = latestReview(m, fid); return r && r.t >= m.findings[fid].latest.t && ['accept', 'dismiss'].includes(r.data.action); };
    const lil = (n) => (n.startsWith('ال') ? `ل${n.slice(1)}` : `لـ${n}`);
    const line = (d) => {
      if (['pending_review', 'open_concern'].includes(d.type)) {
        const what = d.lab?.culture ? ['Urine culture', 'مزرعة البول'] : ['Urine test', 'تحليل البول'];
        const res = resLine[d.key] || [];
        return { kind: 'review', en: `${what[0]} of ${fmtDate(d.lab?.t)}: waiting for the urologist’s review. When he has seen it, upload his paper.${res.length ? ` The culture report lists the bacteria as resistant to ${res.join(', ')}, which is on this prescription: tell the doctor who prescribed it, and do not stop or change any medicine on your own.` : ''}`,
          ar: `${what[1]} بتاريخ ${arDate(d.lab?.t)}: بانتظار مراجعة طبيب المسالك. حين يراها، ارفعوا ورقته.${res.length ? ` وتقرير المزرعة يذكر أن البكتيريا مقاومة ${res.map((g) => lil(AR_DRUG_NAME(g))).join(' و')} المكتوب في هذه الروشتة: أخبروا الطبيب الذي كتبه، ولا توقفوا أو تغيّروا أي دواء من أنفسكم.` : ''}` };
      }
      if (d.type === 'follow_up_missing' && d.test) return { kind: 'lab', en: `${d.test} of ${fmtDate(d.lab?.t)} was outside its report’s range, and no repeat was found. If it was repeated, upload the result.`,
        ar: `تحليل ${d.test} بتاريخ ${arDate(d.lab?.t)} كان خارج المدى المطبوع على تقريره، ولم نجد إعادته. إن أُعيد، فارفعوا نتيجته.` };
      if (d.type === 'follow_up_missing' && d.recommendation) return { kind: 'rec', en: `A follow-up asked for on ${fmtDate(d.rec_from)}${d.where ? ` (${d.where})` : ''}: “${d.recommendation}”. We have not found it yet. If it was done, upload its paper.`,
        ar: `متابعة طُلبت في ${arDate(d.rec_from)}${d.where ? ` (${DEPT_AR(d.where) || d.where})` : ''}: «${d.recommendation}». لم نجدها بعد. إن تمت، فارفعوا ورقتها.` };
      return null;
    };
    const ORDER = { review: 0, lab: 1, rec: 2 };
    const paused = (d) => d.snooze_until && trigger.t.slice(0, 10) < d.snooze_until;
    const items = m.findingOrder.map((id) => m.findings[id]).filter((f) => ACTIVE(f.latest.data.status) && !reviewedOff(f.id) && !paused(f.latest.data))
      .map((f) => ({ fid: f.id, ...line(f.latest.data) })).filter((x) => x.en).sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
    const short = (d) => (['pending_review', 'open_concern'].includes(d.type) ? ['the urine result now has a doctor’s record', 'أصبح لنتيجة البول سجل من الطبيب'] : d.test ? [`the repeat ${d.test} result arrived`, `وصلت إعادة تحليل ${d.test}`] : d.recommendation ? [`the follow-up “${d.recommendation}” is now in his file`, `أصبحت المتابعة «${d.recommendation}» في ملفه`] : null);
    const closed = versions.filter((v) => v.prev && ACTIVE(v.prev.data.status) && /^(Updated|Closed)/.test(v.next.data.status) && !/family says/.test(v.next.data.status) && short(v.next.data))
      .map((v) => { const [en, ar] = short(v.next.data); return { fid: v.fid, en, ar }; });
    if (items.length || closed.length) {
      openList = { items: items.slice(0, 3), more: Math.max(0, items.length - 3), closed };
      say(`📌 Continuity: ${items.length} item${items.length === 1 ? '' : 's'} still open in his file, each with the paper that would complete it${closed.length ? `; this paper completed: ${closed.map((x) => x.en).join(' · ')}` : ''}.`,
        { ar: `📌 المتابعة: ${items.length} ${items.length === 1 ? 'بند ما زال مفتوحاً' : 'بنود ما زالت مفتوحة'} في ملفه، وأمام كل بند الورقة التي تكمله${closed.length ? `؛ وهذه الورقة أكملت: ${closed.map((x) => x.ar).join(' · ')}` : ''}.`, tool: 'continuity.open_list' });
    }
  }

  // 5 · ADAPT
  const before = openWatch(m);
  const want = desiredWatch(m);
  const changes = [];
  for (const w of before) if (!want[w.id]) changes.push({ op: 'close', id: w.id, text: w.text, finding: w.finding });
  for (const [id, w] of Object.entries(want)) {
    const cur = m.watch[id];
    if (!cur || cur.status !== 'open') changes.push({ op: 'open', ...w });
    else if (cur.text !== w.text || cur.priority !== w.priority) changes.push({ op: 'update', ...w, prev_text: cur.text });
  }
  for (const c of changes) add('watch', 'agent', trigger.t, { source: 'ai', label: 'Agent', chain: ['AI-generated'] }, { ...c, cycle });
  const briefBefore = { ...m.brief };
  const bwant = desiredBrief(m);
  const briefChanges = [];
  for (const [fid, b] of Object.entries(bwant)) if (!briefBefore[fid] || briefBefore[fid].text !== b.text) { briefChanges.push({ ...b, prev_text: briefBefore[fid]?.text || null }); add('brief', 'agent', trigger.t, { source: 'ai', label: 'Doctor brief', chain: ['AI-generated'] }, b); }
  if (changes.length || briefChanges.length) {
    emit({ type: 'watch', before: before.map((w) => ({ id: w.id, text: w.text, priority: w.priority })), changes, brief: briefChanges, t_ms: ms() });
    const parts = [];
    const c1 = changes.filter((c) => c.op === 'close').length, o1 = changes.filter((c) => c.op === 'open').length, u1 = changes.filter((c) => c.op === 'update').length;
    if (c1) parts.push(`${c1} closed`); if (o1) parts.push(`${o1} added`); if (u1) parts.push(`${u1} reprioritised`);
    if (briefChanges.length) parts.push(`doctor brief updated`);
    say(`Next actions updated: ${parts.join(', ')}.`, { tool: 'adapt' });
    if (versions.some((v) => v.prev)) concept('Adaptation');
  }
  if (trigger.kind === 'review' && trigger.data.action === 'accept' && trigger.data.record_fact) say('Emergency card updated from the confirmed allergy.', { tool: 'outputs.emergency_card' });
  if (versions.length) say(versions.some((v) => !v.prev) && (trigger.kind === 'prescription' || doc) ? 'Awaiting clinician review.' : 'Presented for clinician review.', { tool: 'gate' });

  // 6 · EXPLAIN
  m = project([...log, ...created]);
  // explanations are written together, not one after another, and the AI writes at most two of them per cycle
  // (a paper with many findings would otherwise make many slow calls in a row and exhaust the free quota);
  // the others use the code's own wording, which says the same facts
  const MAX_AI_EXPLAIN = 2;
  const xps = await Promise.all(versions.map((v, i) => explain({ fid: v.fid, prev: v.prev, next: v.next, watchChanges: changes.filter((c) => !c.finding || c.finding === v.fid), m, useLLM: useLLM && !agent?.ok && i < MAX_AI_EXPLAIN, lang: input?.lang === 'ar' ? 'ar' : 'en' })));
  for (const [i, v] of versions.entries()) {
    const xp = xps[i];
    track(xp.llm);
    const { llm, ...parts } = xp;
    v.next.data.explanation = parts;
    emit({ type: 'explanation', finding: v.fid, version: v.next.data.version, explanation: parts, t_ms: ms() });
  }

  // Graceful degradation: say plainly when the AI was unavailable and the rule path did the work.
  if (useLLM && stats.llm_failed > 0) {
    stats.degraded = true;
    say(`AI service ${stats.llm_failed === stats.llm_steps ? 'unavailable' : 'partly unavailable'} for this run (${stats.llm_failed} step${stats.llm_failed > 1 ? 's' : ''} fell back to the rule path). The note is saved and every safety check ran. Nothing was guessed.`, { ar: 'خدمة الذكاء الاصطناعي مزدحمة الآن، فعمل المساعد بالقواعد الأساسية. الملاحظة محفوظة، وكل فحوص السلامة اكتملت، ولم يُخمَّن شيء.', tool: 'fallback.notice' });
  }

  // run record (the real trace, kept in memory)
  const run = add('run', 'agent', trigger.t, { source: 'ai', label: 'Agent run', chain: ['AI-generated'] }, {
    cycle, mode, trigger: trigger.id, plan, planner, external, guard, activity, concepts: [...concepts], understood, understood_ar: understoodAr, understood_by: u.method, ddi_screening: ddi, continuity, open_list: openList, same_paper: samePaper?.id || null, agent: agent ? (agent.ok ? { ok: true, facts: agent.facts, medicines: agent.medicines, answers_question: agent.answers_question, related_cases: agent.related_cases, case_updates: agent.case_updates, concern: agent.concern, missing: agent.missing, compose: agent.compose, actions: agent.actions, labels: agent.labels.map((l) => ({ drug: l.drug, ok: l.ok, found: l.found, terms: l.terms, matches: (l.matches || []).slice(0, 4), dailymed: l.links?.dailymed || null })) } : { ok: false, actions: agent.actions, error: String(agent.error || '').slice(0, 160) }) : null,
    stats: { ...stats, duration_ms: ms() }, findings: versions.map((v) => v.fid), watch_changes: changes, brief_changes: briefChanges,
  });
  emit({ type: 'cycle_end', cycle, stats: run.data.stats, t_ms: ms() });
  return { created, run };
}

export { findingDisplayStatus, RULES, RULE_STATUS };
