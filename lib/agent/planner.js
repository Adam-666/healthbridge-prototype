// Bounded AI planner.
// The model sees the event, a summary of the patient's memory and the descriptions of the tools it may use.
// It chooses which tools to run, in what order and why; it may ask the parent one question or defer a step.
// It cannot remove or reorder the mandatory safety checks: those are decided by code before the model is called,
// and every tool it names is validated against the catalog for this kind of event.
import { callJSON, MODEL_FAST } from './llm.js';

// Tools the planner may choose. `kinds` = events the tool makes sense for.
export const TOOLS = {
  med_timeline: { label: 'Check which medicines started or changed recently', desc: 'Lists medicines started or dose-changed in the last 60 days, with how long before this event.', kinds: ['observation', 'lab_result', 'prescription', 'document'] },
  illness: { label: 'Check for an active illness', desc: 'Reports any acute illness on record (diagnosis date, resolved or not). An illness can also explain symptoms.', kinds: ['observation', 'lab_result'] },
  recent_notes: { label: 'Review recent parent notes for related symptoms', desc: 'Retrieves the last parent notes and counts the ones that mention the same symptoms.', kinds: ['observation', 'prescription', 'document', 'lab_result'] },
  link_findings: { label: 'Check which open findings this relates to', desc: 'Compares this event with the open agent findings and says which ones it may affect.', kinds: ['observation', 'lab_result'] },
  seizure_meds: { label: 'Review the antiseizure medicines', desc: 'Lists the antiseizure medicines, doses and recent changes; checks a new medicine against them in the prototype interaction table.', kinds: ['observation', 'prescription', 'document'] },
  lab_history: { label: 'Retrieve recent lab results', desc: 'Retrieves recent lab results with the range printed on each report.', kinds: ['observation', 'lab_result', 'prescription', 'document'] },
  label_search: { label: 'Search official drug labels', desc: 'Searches the official FDA drug label (openFDA; same label on DailyMed) of named medicines for given terms and quotes the matching sentences with the source link and label date. Use it when knowing whether a label lists this symptom or warning would help the clinician. Needs: drugs (generic names from the patient\'s medicines or the note) and terms (symptom words).', kinds: ['observation', 'prescription', 'document', 'lab_result'], params: true },
  doctor_note: { label: 'Add a point for the clinician', desc: 'Adds one short point to the clinician\'s next-review list when something deserves attention but no rule covers it. Needs: note.', kinds: ['observation', 'lab_result', 'prescription', 'document'], params: true },
};

const SCHEMA = {
  type: 'object',
  required: ['steps', 'summary'],
  properties: {
    summary: { type: 'string', maxLength: 600 },
    steps: {
      type: 'array', maxItems: 5,
      items: {
        type: 'object', required: ['tool'],
        properties: {
          tool: { type: 'string', maxLength: 30 },
          reason: { type: 'string', maxLength: 400 },
          drugs: { type: 'array', maxItems: 3, items: { type: 'string', maxLength: 60 } },
          terms: { type: 'array', maxItems: 5, items: { type: 'string', maxLength: 30 } },
          note: { type: 'string', maxLength: 400 },
        },
      },
    },
    ask_parent: {
      type: 'object',
      properties: { question: { type: 'string', maxLength: 400 }, why: { type: 'string', maxLength: 400 } },
    },
    defer: {
      type: 'array', maxItems: 2,
      items: { type: 'object', required: ['what', 'until'], properties: { what: { type: 'string', maxLength: 100 }, until: { type: 'string', maxLength: 120 } } },
    },
  },
};

const SYSTEM = `You plan the evidence-gathering steps of a children's health-record agent. You do not diagnose, give probabilities or advise treatment.
Mandatory safety checks have already been scheduled by code and will run whatever you choose; do not repeat them.
Base every reason on what THIS event says; the memory is background. Never attribute to the event a symptom it does not mention.
Take the child's long-term conditions into account (for example, seizure-like episodes in a child with epilepsy call for reviewing the antiseizure medicines).
Choose 0 to 5 tools from the catalog that would help a clinician understand THIS event for THIS child, in the order they should run, each with a one-sentence reason tied to the event and the memory. Choosing fewer tools is fine; do not pick a tool that cannot add anything here.
label_search: only when the event reports a symptom or names a medicine; never search another medicine in place of one that is not identified; only for medicines listed in the input, with short symptom words as terms (label wording, e.g. "rash", "urticaria", "somnolence").
doctor_note: only a fact from the event or the memory that the clinician should see, in neutral words; if a medicine name is not identified, do not name it or translate it into English: leave the point out; never a medical claim, an interaction, a risk, a diagnosis or a suggestion to treat, test, monitor, stop or change anything.
The event happens at its date: a medicine prescribed in this event has not been taken yet, so do not ask about its effects.
ask_parent (optional): {"question","why"}, never assume a new, started or prescribed medicine that the event does not state; one question only if the answer would change the review (timing, what was given, warning signs); omit it otherwise.
defer (optional): steps that cannot be done well yet, each {"what","until"}; omit it otherwise.
Keep summary and reasons to one short sentence each. Return JSON only.`;

// A clinician note may state facts only: words that make a medical claim or give advice are refused.
const CLAIM_WORDS = /\b(wrong|incorrect|per dr\.?|by the doctor|confirm\w*|trigger\w*|interact\w*|consider|recommend\w*|should|must|monitor\w*|risk|likely|probabl\w*|diagnos\w*|caus\w*|stop|start|increase|decrease|reduce|adjust|prescrib\w*|avoid|safe|unsafe|toxic\w*|suggest\w*)\b/i;

export function catalogFor(kind) {
  return Object.entries(TOOLS).filter(([, t]) => t.kinds.includes(kind)).map(([id, t]) => ({ id, does: t.desc }));
}
export function catalogText(kind) {
  return catalogFor(kind).map((t) => `${t.id}: ${t.does}`).join('\n');
}

// Validates the model's plan against the catalog and the patient's data. Returns { steps, ask, defer, rejected }.
// Words a clinician note may use even when the event does not contain them (plain clinical English).
const NOTE_WORDS = new Set(["rash","fever","after","before","with","from","this","that","parent","child","note","reported","recorded","observed","given","taken","started","dose","days","since","last","recent","medicine","medicines","record","allergy","allergies","seizure","seizures","vomiting","drowsiness","review","clinician","history","under","about","listed","there","which","were","when","also","not","and","the","identified","unidentified","unknown","named","yet","still","new"]);
// A note may name only what the event or memory already says: an unidentified medicine is never given a name.
export function noteUsesOnlyKnownWords(note, context) {
  const have = String(context || "").toLowerCase();
  const words = (String(note).match(/[A-Za-z][A-Za-z-]{3,}/g) || []).map((w) => w.toLowerCase());
  return words.filter((w) => !NOTE_WORDS.has(w) && !have.includes(w));
}

export function validatePlan(value, { kind, allowedDrugs, mandatoryIds, context = "", eventText = "" }) {
  const allowed = new Set(catalogFor(kind).map((t) => t.id));
  const steps = [], rejected = [];
  const seen = new Set();
  for (const s of value.steps || []) {
    if (!allowed.has(s.tool)) { rejected.push({ tool: s.tool, why: TOOLS[s.tool] ? 'not available for this kind of event' : 'not a tool in the catalog' }); continue; }
    if (mandatoryIds.includes(s.tool)) { rejected.push({ tool: s.tool, why: 'already a mandatory check' }); continue; }
    const key = s.tool + (s.drugs || []).join(',') + (s.note || '');
    if (seen.has(key)) continue;
    seen.add(key);
    if (s.tool === 'label_search') {
      const drugs = (s.drugs || []).map((d) => allowedDrugs.resolve(d)).filter(Boolean);
      const bad = (s.drugs || []).filter((d) => !allowedDrugs.resolve(d));
      if (bad.length) rejected.push({ tool: 'label_search', why: `not one of this child's medicines or the note: ${bad.join(', ')}` });
      if (!drugs.length) continue;
      steps.push({ ...s, drugs: [...new Set(drugs)] });
    } else if (s.tool === 'doctor_note') {
      if (!s.note || s.note.length < 8) { rejected.push({ tool: 'doctor_note', why: 'empty note' }); continue; }
      if (CLAIM_WORDS.test(s.note.replace(/\bdose (?:increase|decrease|change)d?\b/gi, 'dose-change'))) { rejected.push({ tool: 'doctor_note', why: `contains a medical claim or advice (“${s.note.slice(0, 80)}”)` }); continue; }
      const unknown = noteUsesOnlyKnownWords(s.note, context);
      if (unknown.length) { rejected.push({ tool: 'doctor_note', why: `names something the event does not say (${unknown.join(', ')})` }); continue; }
      steps.push(s);
    } else steps.push(s);
  }
  let ask = value.ask_parent && value.ask_parent.question && value.ask_parent.question.trim().length > 8 ? value.ask_parent : null;
  // a question may not presume a new, started or prescribed medicine that the event itself does not say
  const premise = ask ? `${ask.question} ${ask.why || ''}`.match(/\b(new|newly|prescribed|started|starting)\b/gi) : null;
  if (premise && premise.some((w) => !String(eventText || context).toLowerCase().includes(w.toLowerCase()))) { rejected.push({ tool: 'ask_parent', why: `assumes something the event does not say (${[...new Set(premise.map((w) => w.toLowerCase()))].join(', ')})` }); ask = null; }
  const defer = (value.defer || []).filter((d) => d.what && d.until);
  return { steps, ask, defer, rejected };
}

export async function aiPlan({ kind, event, memory, mandatory, allowedDrugs }) {
  const llm = await callJSON({
    name: 'review_plan', schema: SCHEMA, model: MODEL_FAST, timeoutMs: 14000, waitOn429: 13,
    system: SYSTEM,
    user: `EVENT ${JSON.stringify(event)}\nMEMORY ${JSON.stringify(memory)}\nMANDATORY CHECKS ALREADY SCHEDULED ${JSON.stringify(mandatory)}\nTOOL CATALOG\n${catalogText(kind)}`,
  });
  if (!llm.ok) return { ok: false, llm };
  const v = validatePlan(llm.value, { kind, allowedDrugs, mandatoryIds: [], context: JSON.stringify({ event, memory }), eventText: JSON.stringify(event) });
  const cut = (x, n) => (x && x.length > n ? `${x.slice(0, n - 1)}…` : x);
  const ctx = JSON.stringify({ event, memory });
  // the plan's own words are held to the same rule as a note: a name the event does not say is never shown
  // only a NAME is checked here (a capitalised word inside a sentence); ordinary words in a reason are fine
  const invented = (x) => (String(x).match(/(?<=[a-z0-9,;:)] )[A-Z][A-Za-z-]{3,}/g) || []).filter((w) => !NOTE_WORDS.has(w.toLowerCase()) && !ctx.toLowerCase().includes(w.toLowerCase()));
  const clean = (x, fallback) => (x && !invented(x).length ? x : fallback);
  v.steps = v.steps.map((st) => ({ ...st, reason: clean(st.reason ? cut(st.reason, 180) : '', '(the planner gave no usable reason)') }));
  return { ok: true, llm, summary: cut(clean(llm.value.summary, 'Checks chosen for this note.'), 220), ...v };
}
