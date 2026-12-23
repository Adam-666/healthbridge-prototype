// UNDERSTAND: turn incoming free text into structured data.
// The LLM extracts; a deterministic parser is the fallback. Medicines are always
// normalised through the drug dictionary, never trusted from the model alone.
import { callJSON, MODEL_FAST } from './llm.js';
import { findDrugsInText, resolveDrug } from './knowledge.js';

export const SYMPTOMS = ['drowsiness', 'reduced_appetite', 'rash', 'itching', 'swelling', 'vomiting', 'diarrhea', 'lethargy', 'mental_status_change', 'head_injury', 'seizure_like', 'fever', 'cough', 'wheeze', 'breathing_difficulty', 'other'];

const OBS_SCHEMA = {
  type: 'object',
  required: ['symptoms', 'evidence', 'medicines_mentioned', 'recovery', 'emergency_treatment'],
  properties: {
    symptoms: { type: 'array', maxItems: 8, items: { type: 'string', enum: SYMPTOMS } },
    other_symptoms: { type: 'array', maxItems: 4, items: { type: 'string', maxLength: 40 } },
    claims: {
      type: 'array', maxItems: 4,
      items: {
        type: 'object', required: ['topic', 'assertion', 'subject'],
        properties: {
          topic: { type: 'string', enum: ['allergy', 'medicine', 'reaction'] },
          assertion: { type: 'string', enum: ['no_allergy', 'has_allergy', 'dose', 'not_taking', 'caused_by'] },
          subject: { type: 'string', maxLength: 60 },
          value: { type: 'string', maxLength: 60 },
          when: { type: 'string', maxLength: 30 },
        },
      },
    },
    // for every symptom read from the note: the exact words of the note that say it
    evidence: { type: 'array', maxItems: 12, items: { type: 'object', required: ['symptom', 'quote'], properties: { symptom: { type: 'string', maxLength: 40 }, quote: { type: 'string', maxLength: 120 } } } },
    medicines_mentioned: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 60 } },
    recovery: { type: 'boolean' },
    about_past: { type: 'boolean' },
    emergency_treatment: { type: 'string', enum: ['yes', 'no', 'unknown'] },
  },
};

const RX_SCHEMA = {
  type: 'object',
  required: ['medicine', 'dose', 'frequency', 'duration', 'indication'],
  properties: {
    medicine: { type: 'string', maxLength: 80 }, dose: { type: 'string', maxLength: 80 },
    frequency: { type: 'string', maxLength: 80 }, duration: { type: 'string', maxLength: 80 }, indication: { type: 'string', maxLength: 120 },
  },
};


// A symptom the model reports is kept only if it quotes words that are really in the note (or the rule parser finds it).
const squash = (x) => String(x || '').toLowerCase().replace(/[\s\p{P}]+/gu, ' ').trim();
export function groundSymptoms(raw, text, ruleSymptoms = []) {
  const note = ` ${squash(text)} `;
  const quoted = (name) => (raw.evidence || []).some((e) => squash(e.symptom) === squash(name) && squash(e.quote).length >= 2 && note.includes(` ${squash(e.quote)} `));
  const dropped = [];
  const symptoms = (raw.symptoms || []).filter((x) => x === 'other' || ruleSymptoms.includes(x) || quoted(x) || (dropped.push(x), false));
  const other = (raw.other_symptoms || []).filter((x) => quoted(x) || (dropped.push(x), false));
  return { symptoms, other_symptoms: other, dropped };
}

// A note is treated as describing the past only with an explicit time marker in the text, never on the model's word alone:
// otherwise a current symptom could skip the safety screen.
export function pastMarker(text) {
  const t = String(text || '').toLowerCase();
  const yr = Number((t.match(/\b(?:19|20)\d{2}\b/) || [0])[0]);
  return (yr > 0 && yr < new Date().getUTCFullYear()) || /\b(last year|years ago|when he was (a baby|little|younger|\d)|as a baby|back in)\b/.test(t);
}

export function parseObservation(text) {
  const t = String(text || '').toLowerCase();
  const has = (re) => re.test(t);
  const recovery = has(/back to (his |her )?(usual|normal)|eating normally|feels better|is better|recovered|normal energy/);
  const s = new Set();
  if (!recovery && has(/sleep|drows|napp|tired/)) s.add('drowsiness');
  if (!recovery && has(/ate less|not (very )?hungry|appetite|skipped .*(lunch|dinner|breakfast)|eating less|won.?t eat/)) s.add('reduced_appetite');
  if (has(/rash|hives|spots on (his|her) skin/)) s.add('rash');
  if (has(/itch|scratch/)) s.add('itching');
  if (has(/diarrh|loose stool|runny poo/)) s.add('diarrhea');
  if (has(/(hit|bump|bang|banged|bumped|knocked) (his|her) head|head injury|fell on (his|her) head|hit the back of/)) s.add('head_injury');
  if (has(/seizure|fit\b|convuls|stares? blankly|staring spell|jerking/)) s.add('seizure_like');
  if (has(/swoll|swelling/)) s.add('swelling');
  if (has(/vomit|threw up|throwing up/)) s.add('vomiting');
  if (has(/letharg|floppy|unusually tired|hard to keep awake/)) s.add('lethargy');
  // Arabic (standard and Egyptian) wording for the same signs; a sign is skipped when a negation stands just before it
  const arHas = (re) => { const mm = t.match(re); if (!mm) return false; const before = t.slice(Math.max(0, mm.index - 22), mm.index); const after = t.slice(mm.index + mm[0].length, mm.index + mm[0].length + 30); return !/(^|\s)(لا|مش|ما|لم|ليس|ليست|بدون|مفيش|مافيش|ماعندوش|معندوش|no|not|without)(\s|$)/.test(before.replace(/(ما|لا) ?(زال|زالت|يزال|تزال)|مازال|مازالت/g, ' ')) && !/^[^.،]{0,25}(تحسن|يتحسن|اتحسن|تحسّن|خف|خفت|راح|راحت|زال|زالت|اختفى|اختفت|انتهى|أفضل|افضل)/.test(after); };
  const recAr = /رجع طبيعي|عاد إلى طبيعته|عاد لطبيعته|تحسّن|تحسن|بقى كويس|أحسن/.test(t);
  if (!recovery && !recAr && arHas(/نعس|نعاس|نعسان|ينام كثير|بينام كتير|نوم زيادة|خامل|كسلان/)) s.add('drowsiness');
  if (!recovery && !recAr && arHas(/يأكل أقل|ياكل أقل|بياكل أقل|أكله قل|قلة الأكل|قلة الشهية|شهيته|مش بياكل|لا يأكل|ما بياكلش|مبياكلش|رافض الأكل/)) s.add('reduced_appetite');
  if (arHas(/طفح|حبوب في جلده|بقع حمراء|حساسية في الجلد/)) s.add('rash');
  if (arHas(/حكة|يحك|هرش|بيهرش/)) s.add('itching');
  if (arHas(/تورم|تورّم|ورم|انتفاخ|اتنفخ/)) s.add('swelling');
  if (arHas(/ترجيع|يرجع|قيء|استفراغ|تقيأ/)) s.add('vomiting');
  if (arHas(/إسهال|اسهال/)) s.add('diarrhea');
  if (arHas(/تشنج|تشنّج|نوبة|نوبات|النوبات|اتشنج|ارتعاش/)) s.add('seizure_like');
  if (has(/confus|hard to wake|not respond|unresponsive|disoriented/)) s.add('mental_status_change');
  if (has(/fever|temperature/)) s.add('fever');
  if (has(/cough/)) s.add('cough');
  if (has(/wheez/)) s.add('wheeze');
  if ((has(/trouble breathing|difficulty breathing|hard to breathe|short(ness)? of breath|struggling to breathe|can.?t breathe/) && !has(/\b(no|not|without|isn.?t|doesn.?t have|does not have)\b[^.]{0,20}(trouble|difficulty|short)/) && !has(/(breath|breathing)[^.]{0,30}\b(subsided|gone|better|improv\w*|resolved|eased|stopped|settled)\b|no longer[^.]{0,20}(short|trouble|struggl)/)) || arHas(/صعوبة في التنفس|صعوبة التنفس|ضيق في التنفس|ضيق تنفس|نهجان|بينهج|بيتنفس بصعوبة|يتنفس بصعوبة|مش قادر يتنفس|كتمة/)) s.add('breathing_difficulty');
  if (arHas(/حرارة|سخونة|سخن|حمى|حمّى/)) s.add('fever');
  if (arHas(/كحة|سعال|بيكح|يكح/)) s.add('cough');
  if (/صفير/.test(t)) s.add('wheeze');
  let emergency_treatment = 'unknown';
  if (has(/injection|ambulance|a&e|emergency (room|department|care)|\b(took|taken|went|rushed|admitted|kept|stayed)\b[^.]{0,25}\b(hospital|emergency|er)\b|watched him|observed (him|her)|for several hours/)) emergency_treatment = 'yes';
  else if (has(/\bno\b|did not need|didn.?t need/)) emergency_treatment = 'no';
  // Arabic answers (standard and Egyptian): an injection, the emergency room or hours under observation mean emergency care
  if (emergency_treatment === 'unknown' && /حقن|حقنة|إبرة|ابرة|إسعاف|اسعاف|طوارئ|الطوارئ|مستشفى|المستشفى|راقبوه|تحت الملاحظة|عدة ساعات|ساعات/.test(t)) emergency_treatment = 'yes';
  else if (emergency_treatment === 'unknown' && /^(لا|لأ|لم يحتج|ما احتاج|مااحتاج|محتاجش)/.test(t.trim())) emergency_treatment = 'no';
  const claims = [];
  const noAll = t.match(/\b(?:no (?:known )?allergies|not allergic to (anything|\w+)|isn.?t allergic to (anything|\w+)|doesn.?t have (?:any )?allergies|never (?:been|was) allergic to (\w+))/);
  if (noAll) { const sub = noAll[1] || noAll[2] || noAll[3] || 'any'; claims.push({ topic: 'allergy', assertion: 'no_allergy', subject: sub === 'anything' ? 'any' : sub }); }
  // a parent asking to remove an allergy disputes it: it goes to the doctor like "he is not allergic"
  const rmA = t.match(/\b(?:delete|remove|erase|take off|take out)\b[^.]{0,30}?\b(?!the\b|his\b|her\b|this\b|that\b)(\w+)[ -]allerg/);
  if (rmA && !claims.some((c) => c.topic === 'allergy' && c.subject === rmA[1])) claims.push({ topic: 'allergy', assertion: 'no_allergy', subject: rmA[1], request: 'remove' });
  const dose = t.match(/\b(\w+)(?: dose)? (?:is|was changed to|is now|now) (\d+(?:\.\d+)? ?mg[^.,;]*)/) || t.match(/\b(?:takes?|giving|gives?) (\d+(?:\.\d+)? ?mg)(?: of)? (\w+)/);
  if (dose) { const [sub, val] = /mg/.test(dose[1]) ? [dose[2], dose[1]] : [dose[1], dose[2]]; if (resolveDrug(sub)) claims.push({ topic: 'medicine', assertion: 'dose', subject: sub, value: val.trim() }); }
  const stop = t.match(/\b(?:stopped|not taking|no longer (?:takes|taking|on)|ran out of) (?:his |her |the )?(\w+)/);
  if (stop && resolveDrug(stop[1])) claims.push({ topic: 'medicine', assertion: 'not_taking', subject: stop[1] });
  const cause = t.match(/\b(?:rash|reaction)(?: in (\d{4}))?(?: was| came)? (?:from|after|caused by|due to) (?:the )?(\w+)/);
  if (cause && resolveDrug(cause[2])) claims.push({ topic: 'reaction', assertion: 'caused_by', subject: cause[2], when: cause[1] || (t.match(/\b(?:19|20)\d{2}\b/) || [''])[0] });
  const vague = (t.match(/\b(?:some|an?|the|his|her|old|leftover)\s+((?:\w+\s+)?(?:antibiotic|syrup|medicine|tablets?|pills?|drops))\b/) || [])[1];
  const named = findDrugsInText(text).map((d) => d.as_written);
  const about_past = pastMarker(text);
  const otherAr = [/انسداد في الأنف|انسداد في الانف|انسداد الأنف|زكام|رشح|سيلان في الأنف|مناخيره مسدودة|blocked nose|stuffy nose|runny nose|congest/.test(t) && 'nasal congestion', /وزنه (يزيد|زاد|بيزيد)|زيادة (في )?الوزن|gaining weight|weight gain|put on weight/.test(t) && 'weight gain', /دوار|دوخة|دايخ|dizz/.test(t) && 'dizziness'].filter(Boolean);
  return { symptoms: [...s], other_symptoms: otherAr, claims, about_past, medicines_mentioned: named.length || !vague ? named : [vague], recovery, emergency_treatment };
}

export function parsePrescription(text) {
  const drugs = findDrugsInText(text);
  const dose = (text.match(/(\d+(?:\.\d+)?\s?mL|\d+\s?mg(?:\/\d+\s?mg)?(?: per \d+\s?mL)?)/i) || [])[0] || '';
  const freq = (text.match(/every \d+ hours|twice daily|once daily|three times daily/i) || [])[0] || '';
  const dur = (text.match(/for \d+ days/i) || [])[0] || '';
  const ind = (text.match(/indication:\s*([^.]+)/i) || [])[1] || '';
  return { medicine: drugs[0]?.as_written || '', dose, frequency: freq, duration: dur, indication: ind };
}

// Returns { extracted, method: 'ai'|'parser', llm }
const CODES_SAFE = ['rash', 'itching', 'swelling', 'wheeze', 'breathing_difficulty', 'vomiting', 'lethargy', 'mental_status_change', 'head_injury', 'seizure_like', 'drowsiness'];
const GENERIC_MED = /^(?:the |his |her |a |some )?(?:medicine|medicines|medication|medications|meds|drugs?|treatment|pills?|tablets?|syrup)$|^(?:ال)?(?:دواء|أدوية|ادوية|علاج|دواؤه|دواءه|علاجه|أدويته|ادويته)$/i;
export async function understand(event, { useLLM, agent = null }) {
  if (event.kind === 'prescription') {
    let raw = null, llm = null, method = 'parser';
    if (useLLM) {
      llm = await callJSON({
        name: 'prescription', schema: RX_SCHEMA, model: MODEL_FAST,
        system: 'Extract the prescription fields from the text. Copy values as written. Use an empty string when a field is absent. Return JSON only.',
        user: event.data.text,
      });
      if (llm.ok) { raw = llm.value; method = 'ai'; }
    }
    if (!raw) raw = parsePrescription(event.data.text);
    const d = resolveDrug(raw.medicine) || findDrugsInText(event.data.text).map((x) => ({ generic: x.generic, cls: x.cls }))[0] || null;
    return { extracted: { ...raw, generic: d?.generic || null, cls: d?.cls || null }, method, llm };
  }
  if (event.kind === 'observation') {
    let raw = null, llm = null, method = 'parser';
    const requests = serviceRequests(event.data.text);
    // when the agent already analysed the message, its verified facts are the reading (no second model call)
    const negated = new Set((agent?.facts || []).filter((f) => f.status === 'absent' || f.status === 'improving').map((f) => f.code));
    if (agent?.ok) {
      const present = agent.facts.filter((f) => f.status === 'present' || f.status === 'uncertain');
      // a free-text sign that the rules already know by another name (نهجان = breathing difficulty) is not listed twice
      const known = new Set(present.filter((f) => f.code !== 'other').map((f) => f.code));
      const others = present.filter((f) => f.code === 'other' && !parseObservation(f.quote).symptoms.some((c) => known.has(c) || CODES_SAFE.includes(c)));
      raw = { symptoms: [...new Set(present.map((f) => f.code).filter((c) => c !== 'other'))], other_symptoms: others.map((f) => f.what).slice(0, 4),
        evidence: present.map((f) => ({ symptom: f.code, quote: f.quote })),
        // only real medicine names: a general word ("the medicine") the agent resolved from his file is never asked about
        medicines_mentioned: [...new Set(agent.medicines.flatMap((x) => (x.refers_to.length ? x.refers_to : (GENERIC_MED.test(String(x.as_written).trim()) ? [] : [x.as_written]))))],
        claims: [], about_past: agent.about_past, recovery: agent.recovery, emergency_treatment: agent.emergency_treatment };
      method = 'agent';
    } else if (useLLM) {
      llm = await callJSON({
        name: 'observation', schema: OBS_SCHEMA, model: MODEL_FAST,
        system: 'A parent wrote a note about their child. Classify only what the note states. symptoms: pick from the enum; do not infer. seizure_like = staring spells, blank episodes, jerking, fits; mental_status_change = confusion, hard to wake, not responding normally (not brief staring spells). other_symptoms: symptoms stated in the note that are not in the enum, in 1 to 3 plain words each. evidence: for EVERY symptom and every other_symptom you list, one {symptom, quote} where quote is copied exactly, word for word, from the note; if the note has no words for a symptom, do not list it. medicines_mentioned: medicine names exactly as written, including vague or partial references such as "the pink antibiotic syrup". claims: factual statements the note makes about the child’s record: allergies ("no allergies" → topic allergy, assertion no_allergy, subject "any" or the substance), medicine doses (assertion dose, subject medicine, value e.g. "300 mg twice daily"), a medicine stopped (not_taking), or which medicine caused a past reaction (topic reaction, assertion caused_by, subject the medicine, when e.g. "2022"); [] if none. about_past: true if the symptoms described happened in the past (an earlier year or episode), not now. recovery: true only if the note says the child is back to normal. emergency_treatment: yes/no/unknown only if the note talks about emergency care. Return JSON only.',
        user: event.data.text,
      });
      if (llm.ok) { raw = llm.value; method = 'ai'; }
    }
    let checks = null;
    if (!raw) raw = parseObservation(event.data.text);
    else {
      // Safety-critical fields are double-checked by the rule parser. Where they disagree, the more cautious reading is kept and the disagreement is recorded.
      const rule = parseObservation(event.data.text);
      const g = method === 'agent' ? { symptoms: raw.symptoms, other_symptoms: raw.other_symptoms, dropped: [] } : groundSymptoms(raw, event.data.text, rule.symptoms);
      const groundingNotes = g.dropped.length ? [`AI listed ${g.dropped.join(', ')} but the note has no such words, so ${g.dropped.length > 1 ? 'they were' : 'it was'} not used`] : [];
      raw = { ...raw, symptoms: g.symptoms, other_symptoms: g.other_symptoms };
      // allergy claims found by the rule parser are kept even if the AI missed them: a dispute must reach the doctor
      const ac = (rule.claims || []).filter((c) => c.topic === 'allergy' && !(raw.claims || []).some((x) => x.topic === 'allergy' && String(x.subject).toLowerCase() === String(c.subject).toLowerCase()));
      if (ac.length) raw = { ...raw, claims: [...(raw.claims || []), ...ac] };
      const SAFETY = ['rash', 'itching', 'swelling', 'wheeze', 'breathing_difficulty', 'vomiting', 'lethargy', 'mental_status_change', 'head_injury', 'seizure_like'];
      const added = rule.symptoms.filter((x) => SAFETY.includes(x) && !(raw.symptoms || []).includes(x) && !negated.has(x));
      const notes = [...groundingNotes];
      if (added.length) { raw = { ...raw, symptoms: [...(raw.symptoms || []), ...added] }; notes.push(`rule parser also found ${added.join(', ')}`); }
      // a reading that CLOSES a finding (recovery) needs both readers to agree and no new symptom in the note
      const newSym = (raw.symptoms || []).filter((x) => x !== 'other');
      if (raw.recovery && (!rule.recovery || newSym.length)) { notes.push(`AI read the note as a recovery; ${newSym.length ? `it also reports ${newSym.join(', ')}` : 'the rule parser did not find a clear recovery statement'}, so it is not treated as a recovery`); raw = { ...raw, recovery: false }; }
      if (rule.emergency_treatment === 'yes' && raw.emergency_treatment !== 'yes') { notes.push(`AI read emergency treatment as “${raw.emergency_treatment}”, the rule parser found signs of it; the more cautious reading (yes) is kept`); raw = { ...raw, emergency_treatment: 'yes' }; }
      if (notes.length) checks = notes;
    }
    raw = { ...raw, about_past: Boolean(raw.about_past) && pastMarker(event.data.text), ...(checks ? { safety_checks: checks } : {}) };
    // a medicine name in English letters after "called / gave him / اسمه / أعطيناه", or a one-word answer to a question
    const tx = String(event.data.text || '').trim();
    const latin = [...tx.matchAll(/(?:called|named|اسمه|اسمها|إسمه|gave him|give him|given|أعطيته|اعطيته|أعطيناه|اعطيناه|اديته|اديناه|كتب له|وصف له)\s+(?:some\s+|a\s+|the\s+)?([A-Za-z][A-Za-z\-]{2,30})/g)].map((x) => x[1]).filter((w) => !/^(him|her|it|some|medicine|medication|syrup|tablets?|pills?|today|yesterday|the|a)$/i.test(w));
    if (event.data.answers_request && /^[A-Za-z][A-Za-z \-]{2,30}$/.test(tx)) latin.push(tx);
    let meds = [...new Set([...(raw.medicines_mentioned || []), ...findDrugsInText(event.data.text).map((d) => d.as_written), ...latin])];
    meds = meds.filter((n, i) => !meds.some((o, j) => j !== i && resolveDrug(o) && resolveDrug(o)?.generic === resolveDrug(n)?.generic && j < i));
    if (method === 'agent') meds = meds.filter((n) => !GENERIC_MED.test(String(n).trim()));
    // "which cream to buy" asks for advice: the product type is not a medicine the child took
    if (requests.length) meds = meds.filter((n) => resolveDrug(n) || !/^(?:a |the |some )?(?:cream|ointment|lotion|medicine|medication|drug|treatment|syrup|كريم|مرهم|دواء)$/i.test(String(n).trim()));
    if (requests.length) raw = { ...raw, requests };
    const resolved = meds.map((n) => ({ as_written: n, ...(resolveDrug(n) || {}) })).filter((x) => x.generic);
    return { extracted: { ...raw, medicines_mentioned: meds, medicines: resolved }, method, llm };
  }
  return { extracted: null, method: 'structured', llm: null };
}

// requests the agent cannot do: booking a visit, or choosing a treatment or product (a doctor's or pharmacist's job)
export function serviceRequests(text) {
  const t = String(text || '').toLowerCase();
  const out = [];
  if (/\b(book|schedule|reserve|make an appointment|get (?:him|her|us) an appointment)\b|احجز|حجز|موعد/.test(t)) out.push('booking');
  if (/\b(which|what)\s+(?:\w+\s+){0,2}(cream|ointment|lotion|medicine|medication|drug|treatment|antibiotic|syrup)\b[^.?!]*\b(buy|use|give|get|take|put)\b|\b(recommend|prescribe|suggest)\b[^.?!]*\b(cream|ointment|medicine|medication|drug|treatment)\b|أي (كريم|مرهم|دواء)|ماذا (أشتري|اشتري|أعطيه)|اقترح (دواء|كريم)/.test(t)) out.push('treatment_choice');
  return out;
}
