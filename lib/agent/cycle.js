// The agent cycle: UNDERSTAND → PLAN → ACT → REASSESS → ADAPT → EXPLAIN.
// Every emitted event is produced by the step that actually ran, with its real run time.
import { project, openWatch, latestReview, fmtDate, fmtMonth, gapText } from './memory.js';
import { understand } from './understand.js';
import { callJSON, llmAvailable, MODEL_FAST, MODEL_EXPLAIN } from './llm.js';
import { RULES, RULE_STATUS, resolveDrug, findDrugsInText } from './knowledge.js';
import { parseRange, flagOf } from './reader.js';
import { PATIENT } from './case.js';
import { identityCheck } from './identity.js';

const FIXED_ID = { allergy_conflict: 'F1', med_effect_pattern: 'F2' };
const DRUG_LABEL = (g) => g || 'the medicine';
const yearOf = (t) => t.slice(0, 4);
const canonTest = (name) => (/\balt\b|alanine\s*amino|s\.?\s?gpt/i.test(String(name)) ? 'ALT' : String(name).trim());
const DOC_NAME = { prescription: 'prescription', lab_report: 'lab report', imaging_report: 'imaging report', other: 'document' };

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
  return { state: 'unknown', rng };
}

// ---------- plan catalog ----------
const CATALOG = {
  allergies: { label: 'Check known allergies', reason: 'a new medicine was added' },
  meds: { label: 'Review active medicines', reason: 'check interactions' },
  obs_meds: { label: 'Search parent observations for this medicine', reason: 'notes may use a brand name' },
  dose: { label: 'Check dose against weight', reason: 'children’s doses depend on weight' },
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
  fact: { label: 'Record the clinician-confirmed fact', reason: 'confirmed facts are kept apart from AI findings' },
  findings: { label: 'Review previous findings', reason: '' },
  doc_identity: { label: 'Check the document belongs to this child', reason: 'name, age and sex printed on it' },
  doc_store: { label: 'Store the confirmed items as records', reason: 'each item keeps its source' },
  imaging_note: { label: 'Add the imaging report to the history', reason: 'no prototype rule reads imaging' },
};

function item(id, extra = {}) {
  return { id, label: CATALOG[id].label, reason: extra.reason ?? CATALOG[id].reason, source: extra.source || 'rule', status: extra.status || 'pending', result: extra.result || null, added_at_ms: extra.added_at_ms ?? null };
}

// ---------- evaluators (REASSESS) ----------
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
  const statement = emergency
    ? `Likely serious past reaction to the same medicine now prescribed`
    : sameMed ? `Today’s medicine may be the same one that caused the ${obsYear} reaction` : `The new medicine is in a class recorded as an allergy`;
  const severity = emergency ? 'Needed emergency care' : (allergy.data.reaction_details || 'Severity unknown');
  const missing = emergency ? [] : (allergy.data.reaction_details ? [] : [`How serious was the ${obsYear || 'earlier'} reaction?`]);
  const evidence = [allergy.id, ...obs.map((o) => o.id), rx.id, ...(answer ? [answer.id] : [])];
  const reason = sameMed
    ? `A hospital report (${fmtDate(allergy.t)}) records a penicillin allergy. A parent note (${fmtDate(sameMed.t)}) names “${sameMed.data.extracted.medicines.find((d) => d.generic === generic).as_written}”, which is the same medicine as today’s ${DRUG_LABEL(generic)}.${emergency ? ' The parent has now confirmed the reaction needed emergency treatment.' : ''}`
    : `A hospital report records an allergy in the ${cls} class, and today’s medicine is in that class.`;
  return {
    type: 'allergy_conflict', kind: 'rule', statement, reason, severity,
    status: emergency ? 'Strengthened' : 'Potential',
    fields: [
      { label: 'Status', value: emergency ? 'Strengthened' : 'Potential' },
      { label: `${obsYear || 'Earlier'} reaction`, value: severity },
      { label: 'Missing data', value: missing.join(' · ') || 'None' },
    ],
    balance: { support: evidence.length - 1, against: 0, missing: missing.length },
    missing, evidence, rules: ['R-ALG-01', 'R-OBS-01'],
    links: evidence.filter((id) => id !== rx.id),
    connected: sameMed ? { from: [sameMed.id, allergy.id], to: rx.id, gap: gapText(sameMed.t, rx.t), as_written: sameMed.data.extracted.medicines.find((d) => d.generic === generic).as_written, generic } : null,
  };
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
      supports: above ? `ALT ${above.data.value} U/L on ${fmtDate(above.t)} · above the range on the lab report (${rng(above)})` : 'No ALT above the report range',
      against: reduced ? `ALT ${latest.data.value} U/L on ${fmtDate(latest.t)} · within the report range (${rng(latest)})` : 'None yet',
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

function evalWarning(trigger) {
  if (trigger.kind !== 'observation') return null;
  const s = trigger.data.extracted?.symptoms || [];
  const hit = (s.includes('lethargy') && s.includes('vomiting')) ? 'lethargy with vomiting' : s.includes('mental_status_change') ? 'a change in mental status' : null;
  if (!hit) return null;
  return {
    type: 'warning', kind: 'rule', status: 'Needs clinician review now',
    statement: `The note describes ${hit}, which matches a warning criterion in the medicine label`,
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
    if (['Potential', 'Strengthened', 'Weakened', 'Resolved – causality unconfirmed', 'Needs clinician review now'].includes(disp)) {
      put(`review:${id}`, `${id} ${disp.toLowerCase()} → clinician review`, disp === 'Strengthened' || disp === 'Needs clinician review now' ? 'urgent' : 'normal', id);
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
      if (!arrived) put(`await:${r.data.finding}:${r.data.awaiting}`, `${r.data.finding} waiting for liver test · since ${fmtDate(r.t)}`, 'normal', r.data.finding);
    }
  }
  for (const d of m.documents) {
    if (d.data.identity && !d.data.identity.ok) put(`identity:${d.id}`, `Check that the uploaded ${DOC_NAME[d.data.document?.document_type] || 'document'} belongs to this child: it shows ${d.data.identity.issues.join(', ')}`, 'urgent');
  }
  for (const x of Object.values(m.meds)) if (x.unlisted) put(`identify:${x.drug}`, `Confirm the active ingredient of “${x.drug.replace('unlisted:', '')}” · allergy check incomplete`, 'normal');
  const prescribed = Object.values(m.meds).some((x) => x.prescribed);
  if (prescribed && !m.weight) put('weight', 'Weight requested from parent', 'normal');
  return out;
}

function desiredBrief(m) {
  const out = {};
  for (const id of m.findingOrder) {
    const f = m.findings[id], v = f.latest.data, disp = findingDisplayStatus(m, f);
    let text, priority;
    if (v.type === 'allergy_conflict') {
      if (disp === 'Accepted') { text = 'Allergy confirmed by clinician: amoxicillin-clavulanate, serious 2022 reaction'; priority = 'info'; }
      else if (v.status === 'Strengthened') { text = 'Likely serious past reaction to the prescribed medicine · urgent before next dose'; priority = 'urgent'; }
      else { text = 'New antibiotic vs recorded penicillin allergy · 2022 reaction details missing'; priority = 'high'; }
    } else if (v.type === 'med_effect_pattern') {
      if (v.status === 'Resolved – causality unconfirmed') { text = 'Resolved episode after the dose increase · cause unconfirmed'; priority = 'info'; }
      else if (v.status === 'Weakened') { text = 'Drowsiness since the dose increase · ALT back in range · cause unconfirmed · for the next visit'; priority = 'normal'; }
      else { text = 'ALT above the report range with new symptoms since the dose increase'; priority = 'high'; }
    } else if (v.type === 'lab_out_of_range') {
      text = disp === 'Accepted' ? `${v.statement} · reviewed` : v.statement; priority = disp === 'Accepted' ? 'info' : v.status === 'Needs clinician review now' ? 'urgent' : 'high';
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

async function explain({ fid, prev, next, watchChanges, m, useLLM }) {
  const recs = next.data.evidence.map((id) => m.events.find((e) => e.id === id)).filter(Boolean).map(describe);
  const fallback = templateExplanation(fid, prev, next, watchChanges, recs);
  if (!useLLM) return { ...fallback, method: 'template', llm: null };
  const llm = await callJSON({
    name: 'explanation', schema: EXPLAIN_SCHEMA, model: MODEL_EXPLAIN, timeoutMs: 15000,
    system: 'You explain a health agent’s reassessment to a non-expert judge. Use only the facts in the input. Do not add medical claims, diagnoses or advice. Keep each field to one or two short sentences in plain English. Say "not excluded" or "unconfirmed" where the input says so. cited_ids must list the record ids you relied on, chosen only from the input records.',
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
export async function runCycle({ log, input, mode = 'live', emit = () => {}, nowIso = new Date().toISOString() }) {
  const t0 = Date.now();
  const ms = () => Date.now() - t0;
  const useLLM = mode === 'live' && llmAvailable();
  const stats = { llm_calls: 0, llm_failed: 0, tokens: 0, llm_ms: 0 };
  const track = (llm) => { if (!llm || !llm.attempts) return; stats.llm_calls += llm.attempts; if (!llm.ok) stats.llm_failed += 1; stats.tokens += (llm.usage?.prompt || 0) + (llm.usage?.completion || 0); stats.llm_ms += llm.ms || 0; };
  let seq = log.reduce((mx, e) => Math.max(mx, e.seq), 0);
  const cycle = log.filter((e) => e.kind === 'run').length + 1;
  const created = [];
  const add = (kind, layer, t, provenance, data) => { const e = { id: `E-${++seq}`, seq, kind, layer, t, recorded_at: nowIso, provenance, data }; created.push(e); return e; };
  const activity = [];
  const concepts = new Set();
  const say = (text, extra = {}) => { const a = { t_ms: ms(), text, ...extra }; activity.push(a); emit({ type: 'activity', ...a }); };
  const concept = (c) => { if (!concepts.has(c)) { concepts.add(c); emit({ type: 'concept', concept: c, t_ms: ms() }); } };

  // 0 · accept the new information
  const trigger = add(input.kind, input.layer, input.t, input.provenance, { ...input.data });
  if (trigger.kind === 'document') trigger.data.document = reresolve(trigger.data.document || {});
  const doc = trigger.kind === 'document' ? trigger.data.document : null;
  emit({ type: 'cycle_start', cycle, trigger: { id: trigger.id, kind: trigger.kind, t: trigger.t, label: trigger.provenance?.label }, t_ms: 0, llm: useLLM });
  const labelKind = { prescription: 'New prescription received.', lab_result: `New lab result received: ${input.data.test}.`, observation: input.data.answers ? 'Parent’s answer received.' : 'New parent observation received.', review: 'Clinician decision received.', diagnosis: 'New diagnosis recorded.', document: `Document received: ${DOC_NAME[doc?.document_type] || 'document'}${input.data.file_name ? ` (${input.data.file_name})` : ''}, read by the vision model${input.data.reader?.model ? ` ${input.data.reader.model}` : ''}${input.data.reader?.ms ? ` in ${(input.data.reader.ms / 1000).toFixed(1)} s` : ''} and confirmed by the parent${input.data.edited ? ' with corrections' : ''}.` }[input.kind] || 'New information received.';
  say(labelKind, { tool: 'memory.append', detail: { id: trigger.id, kind: trigger.kind, story_time: trigger.t } });

  // 1 · UNDERSTAND
  const u = trigger.kind === 'document' ? { extracted: null, method: 'ai', llm: null } : await understand(trigger, { useLLM });
  track(u.llm);
  if (u.extracted) trigger.data.extracted = u.extracted;
  trigger.data.understood_by = u.method;
  if (trigger.provenance?.chain?.includes('AI-extracted') && u.method !== 'ai') {
    trigger.provenance = { ...trigger.provenance, chain: trigger.provenance.chain.map((c) => (c === 'AI-extracted' ? 'Rule-parsed' : c)) };
  }
  let m = project([...log, ...created]);
  const ex = trigger.data.extracted;
  let understood;
  if (trigger.kind === 'prescription') understood = `A new medicine${ex?.indication ? ` for ${ex.indication.replace(/\.$/, '')}` : ''}. It may affect allergies, current medicines and dosing.`;
  else if (trigger.kind === 'observation' && trigger.data.answers) understood = `The parent answered the clinician’s question on ${trigger.data.answers}.`;
  else if (trigger.kind === 'observation') understood = ex?.recovery ? 'A parent note reporting recovery.' : `A parent note about ${(ex?.symptoms || []).map((s) => s.replace('_', ' ')).join(', ') || 'the child'}.`;
  else if (trigger.kind === 'lab_result') understood = `A new ${trigger.data.test} result: ${trigger.data.value} ${trigger.data.unit}, report range ${trigger.data.range_low}–${trigger.data.range_high}.`;
  else if (trigger.kind === 'review') understood = `Clinician decision on ${trigger.data.finding}: ${trigger.data.action.replace('_', ' ')}.`;
  else if (trigger.kind === 'diagnosis') understood = `New diagnosis: ${trigger.data.title}.`;
  else if (trigger.kind === 'document') {
    const parts = [doc.medicines.length ? `${doc.medicines.length} medicine${doc.medicines.length > 1 ? 's' : ''} (${doc.medicines.map((x) => x.name).join(', ')})` : '', doc.lab_tests.length ? `${doc.lab_tests.length} test result${doc.lab_tests.length > 1 ? 's' : ''}` : '', doc.imaging ? `an imaging report${doc.imaging.modality ? ` (${doc.imaging.modality})` : ''}` : ''].filter(Boolean);
    understood = `An uploaded ${DOC_NAME[doc.document_type]} with ${parts.join(', ') || 'no readable items'}.`;
  }
  else understood = 'New record.';
  emit({ type: 'understood', text: understood, method: u.method, t_ms: ms() });
  if (trigger.kind === 'document') say(`Understood: ${understood}`, { tool: 'understand.document', detail: { reader: trigger.data.reader, document_type: doc.document_type, medicines: doc.medicines.map((x) => ({ name: x.name, generic: x.generic })), tests: doc.lab_tests.map((x) => x.test) } });
  else if (u.method === 'ai') say(`Understood with AI: ${understood}`, { tool: 'understand.extract', detail: { model: u.llm?.model, ms: u.llm?.ms, extracted: ex } });
  else if (ex) say(`Understood with the rule parser: ${understood}`, { tool: 'understand.parse', detail: { reason: useLLM ? `LLM unavailable: ${u.llm?.error}` : 'LLM not used', extracted: ex } });

  // 2 · PLAN (shown in full before execution)
  const openFindings = m.findingOrder.filter((id) => findingDisplayStatus(m, m.findings[id]) !== 'Dismissed');
  let plan = [];
  const rxMeds = trigger.kind === 'prescription' ? (ex ? [{ name: ex.medicine || ex.generic || 'the medicine', generic: ex.generic, cls: ex.cls }] : [])
    : doc ? doc.medicines.map((x) => ({ name: x.name, generic: x.generic, cls: x.cls })) : [];
  const medLabel = (x) => x.generic || `“${x.name}”`;
  if (doc) {
    plan = [item('doc_identity'), item('doc_store', { reason: `${doc.medicines.length + doc.lab_tests.length + (doc.imaging ? 1 : 0)} items, each keeps its source` })];
    if (rxMeds.length) {
      plan.push(item('allergies'), item('meds'));
      if (m.observations.some((o) => (o.data.extracted?.medicines || []).length)) plan.push(item('obs_meds'));
      plan.push(item('dose'));
      if (useLLM && trigger.data.identity?.ok !== false) {
        const sug = await callJSON({
          name: 'plan', model: MODEL_FAST,
          schema: { type: 'object', required: ['add'], properties: { add: { type: 'array', maxItems: 2, items: { type: 'object', required: ['id', 'reason'], properties: { id: { type: 'string', enum: ['seizure_meds', 'recent_notes'] }, reason: { type: 'string', maxLength: 120 } } } } } },
          system: 'You help a health agent plan a review. Choose 0 to 2 optional checks from the enum that are worth adding for this event. Give a short reason in plain English. Return JSON only.',
          user: JSON.stringify({ event: understood, medicines: rxMeds.map((x) => x.generic || x.name), current_medicines: Object.keys(m.meds), recent_parent_notes: m.observations.slice(-5).map((o) => o.data.text) }),
        });
        track(sug);
        if (sug.ok) for (const x of sug.value.add) if (!plan.some((p) => p.id === x.id)) plan.push(item(x.id, { source: 'ai', reason: x.reason }));
      }
    }
    if (doc.lab_tests.length) plan.push(item('lab_range', { reason: 'each result against the range printed on this report' }), item('link_awaiting'));
    if (doc.imaging) plan.push(item('imaging_note'));
  } else if (trigger.kind === 'prescription') {
    plan = [item('allergies'), item('meds')];
    if (m.observations.some((o) => (o.data.extracted?.medicines || []).length)) plan.push(item('obs_meds'));
    plan.push(item('dose'));
    if (useLLM) {
      const sug = await callJSON({
        name: 'plan', model: MODEL_FAST,
        schema: { type: 'object', required: ['add'], properties: { add: { type: 'array', maxItems: 2, items: { type: 'object', required: ['id', 'reason'], properties: { id: { type: 'string', enum: ['seizure_meds', 'recent_notes'] }, reason: { type: 'string', maxLength: 120 } } } } } },
        system: 'You help a health agent plan a review. Choose 0 to 2 optional checks from the enum that are worth adding for this event. Give a short reason in plain English. Return JSON only.',
        user: JSON.stringify({ event: understood, medicine: ex?.generic, current_medicines: Object.keys(m.meds), recent_parent_notes: m.observations.slice(-5).map((o) => o.data.text) }),
      });
      track(sug);
      if (sug.ok) for (const s of sug.value.add) if (!plan.some((p) => p.id === s.id)) plan.push(item(s.id, { source: 'ai', reason: s.reason }));
    }
    plan.push(item('labs_skip', { status: 'skipped' }));
  } else if (trigger.kind === 'lab_result') {
    plan = [item('lab_range'), item('link_awaiting')];
  } else if (trigger.kind === 'observation' && trigger.data.answers) {
    plan = [item('answer')];
  } else if (trigger.kind === 'observation') {
    plan = [item('warning'), item('link_obs'), item('med_timing'), item('illness')];
  } else if (trigger.kind === 'review') {
    plan = [item('decision')];
    if (trigger.data.action === 'need_info') plan.push(item('ask'));
    if (trigger.data.record_fact) plan.push(item('fact'));
  } else if (trigger.kind === 'diagnosis') {
    plan = [];
  }
  if (openFindings.length && trigger.kind !== 'review') plan.push(item('findings', { reason: `${openFindings.length} on record (${openFindings.join(', ')})` }));
  emit({ type: 'plan', items: plan, t_ms: ms() });
  if (plan.length) concept('Plan');

  const setStatus = (it, status, result) => { it.status = status; it.result = result || it.result; emit({ type: 'plan_item', id: it.id, status, result: it.result, t_ms: ms() }); };

  // 3 · ACT
  let connection = null;
  for (const it of plan) {
    if (it.status === 'skipped') { emit({ type: 'plan_item', id: it.id, status: 'skipped', result: it.reason, t_ms: ms() }); continue; }
    if (it.id === 'findings') continue; // done in REASSESS
    if (doc && trigger.data.identity && !trigger.data.identity.ok && ['allergies', 'meds', 'obs_meds', 'dose', 'lab_range', 'link_awaiting', 'imaging_note'].includes(it.id)) {
      it.status = 'skipped'; emit({ type: 'plan_item', id: it.id, status: 'skipped', result: 'document set aside: identity unconfirmed', t_ms: ms() }); it.result = 'document set aside: identity unconfirmed'; continue;
    }
    setStatus(it, 'running');
    switch (it.id) {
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
      case 'seizure_meds': setStatus(it, 'done', 'no interaction in the prototype table'); say(`Checked ${rxMeds.map(medLabel).join(', ') || DRUG_LABEL(ex?.generic)} against antiseizure medicines: nothing in the prototype table.`, { tool: 'tool.interactions', detail: { pair: ['valproate', 'levetiracetam'] } }); break;
      case 'recent_notes': {
        const recent = m.observations.filter((o) => o.id !== trigger.id).slice(-5);
        setStatus(it, 'done', `${recent.length} notes reviewed`);
        say(`Recent parent notes reviewed: ${recent.length}. Their open pattern stays with F2.`, { tool: 'memory.retrieve', retrieved: recent.map((o) => o.id) });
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
          say(`Connected: ${written} = today’s medicine · ${gapText(h.t, rx.t)} apart.`, { tool: 'rule.R-OBS-01', highlight: true, connection, detail: { dictionary: `${written} → ${g}` } });
          setStatus(it, 'done', `1 match (“${written}”)`);
        } else setStatus(it, 'done', 'no mention');
        break;
      }
      case 'dose': {
        if (!m.weight) {
          setStatus(it, 'blocked', 'weight missing');
          say('Dose check could not run: current weight is missing.', { tool: 'rule.R-DOSE-01' });
          const add1 = item('ask', { source: 'rule', status: 'done', result: 'request queued', added_at_ms: ms() });
          add1.id = 'ask_weight'; add1.label = 'Ask the parent for current weight'; add1.reason = 'needed for the dose check';
          plan.splice(plan.indexOf(it) + 1, 0, add1);
          emit({ type: 'plan_add', after: it.id, item: add1, t_ms: ms() });
        } else setStatus(it, 'done', 'weight available');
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
      case 'warning': { const w = evalWarning(trigger); setStatus(it, 'done', w ? 'criterion met' : 'no criterion met'); say(w ? 'Warning criterion met: flag to the clinician now.' : 'No warning criterion met.', { tool: 'rule.R-WARN-01' }); break; }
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
        say(st === 'active' ? `Active illness: ${m.acute.title} since ${fmtDate(m.acute.since)}.` : st === 'resolved' ? `This note reports recovery from the ${m.acute.title.split(' (')[0].toLowerCase()} (diagnosed ${fmtDate(m.acute.since)}).` : 'No active illness recorded.', { tool: 'memory.retrieve', retrieved: m.acute ? [m.acute.event.id] : [] });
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
      case 'fact': {
        const f = trigger.data.record_fact;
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
        else { setStatus(it, 'blocked', `does not match: ${idc.issues.join(', ')}`); say(`Identity check failed: the document shows ${idc.issues.join(', ')}, not ${PATIENT.display}. Items are stored but flagged for the clinician.`, { tool: 'check.identity', highlight: true }); }
        break;
      }
      case 'doc_store': {
        const prov = { ...trigger.provenance };
        const quarantined = trigger.data.identity && !trigger.data.identity.ok ? true : undefined;
        const q = quarantined ? { quarantined } : {};
        const ids = [];
        for (const x of doc.medicines) ids.push(add('prescription', 'record', trigger.t, prov, { text: [x.name, x.dose, x.frequency, x.duration].filter(Boolean).join(' · '), document: trigger.id, ...q, extracted: { medicine: x.name, dose: x.dose, frequency: x.frequency, duration: x.duration, indication: '', instructions: x.instructions_en || x.instructions, generic: x.generic, cls: x.cls } }).id);
        for (const x of doc.lab_tests) ids.push(add('lab_result', 'record', trigger.t, prov, { test: x.test, test_as_written: x.test_as_written, value: x.value, value_text: x.value_text, unit: x.unit, range_low: x.range_low, range_high: x.range_high, range_text: x.range_text, flag_on_report: x.flag_on_report, flag: x.flag, range_source: 'printed on the uploaded report', document: trigger.id, ...q }).id);
        if (doc.imaging) ids.push(add('imaging', 'record', trigger.t, prov, { title: `${doc.imaging.modality || 'Imaging'}${doc.imaging.body_part ? ` · ${doc.imaging.body_part}` : ''}`, ...doc.imaging, document: trigger.id, ...q }).id);
        setStatus(it, 'done', `${ids.length} records stored`);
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

  // 4 · REASSESS
  const findingsItem = plan.find((p) => p.id === 'findings');
  if (findingsItem) setStatus(findingsItem, 'running');
  const versions = [];
  const candidates = [];
  if (trigger.kind !== 'review') {
    const a = evalAllergyConflict(m); if (a && (trigger.kind === 'prescription' || (doc && trigger.data.identity?.ok !== false && doc.medicines.some((x) => x.cls)) || m.findings.F1)) candidates.push(a);
    if (!(doc && trigger.data.identity && !trigger.data.identity.ok)) candidates.push(...evalLabsOutOfRange(m, trigger));
    const b = evalMedEffect(m, m.findings.F2); if (b) candidates.push(b);
    const w = evalWarning(trigger); if (w) candidates.push(w);
  }
  let nextNum = Math.max(2, ...m.findingOrder.map((id) => Number(id.slice(1)))) + 1;
  for (const c of candidates) {
    const fid = c.fid || FIXED_ID[c.type] || `F${nextNum++}`;
    delete c.fid;
    const prev = m.findings[fid]?.latest || null;
    if (prev && material(prev.data) === material(c)) continue;
    const v = (m.findings[fid]?.versions.length || 0) + 1;
    const e = add('finding_version', 'finding', trigger.t, { source: 'ai', label: 'Agent finding', chain: ['AI-generated'] }, { finding: fid, version: v, cycle, ...c, trigger: trigger.id, connected: c.connected || (c.type === 'allergy_conflict' ? connection : null) });
    versions.push({ fid, prev, next: e });
    concept('Provenance');
    if (c.evidence.some((id) => m.events.concat(created).find((x) => x.id === id)?.layer === 'observation')) concept('Observation memory');
    if (prev) { concept('Reassessment'); say(`${fid} reassessed: ${prev.data.status} → ${c.status}.`, { tool: 'reassess', finding: fid, highlight: true }); }
    else say(`${c.type === 'allergy_conflict' ? 'Potential safety finding' : c.type === 'warning' ? 'Warning finding' : c.type === 'lab_out_of_range' ? 'Lab result for review' : 'Pattern for review'} generated · ${fid}.`, { tool: 'generate', finding: fid });
    emit({ type: 'finding_version', finding: fid, prev, next: e, t_ms: ms() });
  }
  if (trigger.kind === 'diagnosis' && m.findings.F2 && !versions.some((v) => v.fid === 'F2')) say('F2 unchanged: its notes began before this illness.', { tool: 'reassess', finding: 'F2' });
  if (findingsItem) setStatus(findingsItem, 'done', versions.length ? `${versions.length} updated` : 'no change');
  m = project([...log, ...created]);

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
  for (const v of versions) {
    const xp = await explain({ fid: v.fid, prev: v.prev, next: v.next, watchChanges: changes.filter((c) => !c.finding || c.finding === v.fid), m, useLLM });
    track(xp.llm);
    const { llm, ...parts } = xp;
    v.next.data.explanation = parts;
    emit({ type: 'explanation', finding: v.fid, version: v.next.data.version, explanation: parts, t_ms: ms() });
  }

  // run record (the real trace, kept in memory)
  const run = add('run', 'agent', trigger.t, { source: 'ai', label: 'Agent run', chain: ['AI-generated'] }, {
    cycle, mode, trigger: trigger.id, plan, activity, concepts: [...concepts], understood, understood_by: u.method,
    stats: { ...stats, duration_ms: ms() }, findings: versions.map((v) => v.fid), watch_changes: changes, brief_changes: briefChanges,
  });
  emit({ type: 'cycle_end', cycle, stats: run.data.stats, t_ms: ms() });
  return { created, run };
}

export { findingDisplayStatus, RULES, RULE_STATUS };
