// Medical inconsistency detection (R-CON-01).
// The AI's part is upstream: it reads notes and documents and extracts what they CLAIM (claims, allergies listed, doses).
// This module is application logic: it compares each claim with the record as it stood BEFORE the new information,
// uses dates and context to tell a contradiction from a normal change, and decides the action.
// It never decides which source is right and never changes a recorded fact.
import { resolveDrug, drugInfo, ALLERGY_TYPE } from './knowledge.js';
import { fmtDate } from './memory.js';

const num = (s) => { const mt = String(s || '').replace(/,/g, '.').match(/(\d+(?:\.\d+)?)\s*mg/i) || String(s || '').match(/(\d+(?:\.\d+)?)/); return mt ? Number(mt[1]) : null; };
// "twice daily", "BID", "every 12 hours", "مرتين يومياً" → times per day (null if not stated)
export function timesPerDay(s) {
  const t = String(s || '').toLowerCase();
  if (/\b(qid|four times|4 times|every 6 ?h)|أربع مرات|اربع مرات|كل 6 ساعات/.test(t)) return 4;
  if (/\b(tid|tds|three times|3 times|thrice|every 8 ?h)|ثلاث مرات|3 مرات|كل 8 ساعات/.test(t)) return 3;
  if (/\b(bid|bd|twice|two times|2 times|every 12 ?h)|مرتين|كل 12 ساعة/.test(t)) return 2;
  if (/\b(od|qd|once|daily|every 24 ?h|at night|nightly)\b|مرة واحدة|مرة يومي|يومياً مرة|قبل النوم/.test(t)) return 1;
  return null;
}
// two results are compared as numbers only in the same unit (U/L and IU/L are the same; mg/dL and mmol/L are not)
export const sameUnit = (a, b) => { const n = (u) => String(u || '').toLowerCase().replace(/\s+/g, '').replace(/^iu\//, 'u/').replace(/µ|μ/g, 'u'); return !n(a) || !n(b) || n(a) === n(b); };
const src = (e) => ({ document: 'Document', parent: 'Parent', clinician: 'Clinician', ai: 'Agent' }[e?.provenance?.source] || 'Record');
const side = (e, text) => ({ id: e?.id || null, text, source: `${src(e)}${e?.provenance?.label ? ` · ${e.provenance.label}` : ''}`, date: e ? fmtDate(e.t) : '' });

// "09/12/2026", "2026-12-09", "9 Dec 2026" → ISO date or null
export function docDate(s) {
  const t = String(s || '').trim();
  let mt = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (mt) return `${mt[1]}-${mt[2].padStart(2, '0')}-${mt[3].padStart(2, '0')}`;
  mt = t.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
  if (mt) { const y = mt[3].length === 2 ? `20${mt[3]}` : mt[3]; return `${y}-${mt[2].padStart(2, '0')}-${mt[1].padStart(2, '0')}`; }
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  mt = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/);
  if (mt && MON[mt[2].toLowerCase()]) return `${mt[3]}-${String(MON[mt[2].toLowerCase()]).padStart(2, '0')}-${mt[1].padStart(2, '0')}`;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function allergyMatch(prev, subject) {
  const recorded = prev.allergies.filter((a) => a.data.status !== 'Removed');
  if (!subject || /^(any|anything|all|none)$/i.test(subject)) return recorded;
  const r = resolveDrug(subject);
  const cls = r?.cls || String(subject).toLowerCase();
  return recorded.filter((a) => a.data.cls === cls || String(a.data.substance || '').toLowerCase() === String(subject).toLowerCase());
}

const lastDoseEvent = (med) => (med.changes.length ? med.changes[med.changes.length - 1] : med.start);

// prev = memory before this event; m = memory now; trigger = the new event; doc = the confirmed document (if any)
export function checkConsistency({ prev, m, trigger, doc }) {
  const conflicts = [];
  const considered = [];
  const historical = [];
  const ex = trigger.data.extracted || {};
  const isNote = trigger.kind === 'observation';
  const add = (c) => { if (!conflicts.some((x) => x.key === c.key)) conflicts.push(c); };

  // 1 · allergies
  for (const cl0 of isNote ? (ex.claims || []).filter((c) => c.topic === 'allergy' && c.assertion === 'no_allergy') : []) {
    const cl = { ...cl0, subject: /^(any|anything|all|none|everything)$/i.test(String(cl0.subject || '').trim()) || !cl0.subject ? 'any' : cl0.subject };
    const hits = allergyMatch(prev, cl.subject);
    if (!hits.length) { considered.push(`The note says no allergy to ${cl.subject}; none is recorded, so there is no conflict.`); continue; }
    const a = hits[0];
    add({
      key: `allergy:${a.data.cls}`, title: `${a.data.title} on record vs parent note saying ${cl.subject === 'any' ? 'no allergies' : `no allergy to ${cl.subject}`}`,
      a: side(a, `${a.data.title}${a.data.severity ? ` (${a.data.severity})` : ''}`), b: side(trigger, `“${trigger.data.text}”`),
      matters: 'The allergy decides which medicines can be prescribed safely and is shown on the emergency card.',
      uncertain: ['Was the allergy ever tested or removed by a doctor? If so, where and when?'],
      question: `You wrote that he ${cl.subject === 'any' ? 'has no allergies' : `is not allergic to ${cl.subject}`}. His record has “${a.data.title}” from a ${a.provenance?.label || 'record'} (${fmtDate(a.t)}). Has a doctor tested or removed this allergy? If so, where and when?`,
      question_ar: `كتبتَ أنه ${cl.subject === 'any' ? 'ليست لديه أي حساسية' : `ليست لديه حساسية من ${cl.subject}`}. لكن سجله فيه «${a.data.title}» (${fmtDate(a.t)}). هل اختبر طبيبٌ هذه الحساسية أو ألغاها؟ إن كان كذلك فأين ومتى؟`,
      actions: ['ask_parent', 'clinician_review', 'keep_record'], protects: `${a.data.title} (${fmtDate(a.t)})`, urgent: false,
    });
  }
  if (doc && doc.no_allergies_stated && prev.allergies.length) {
    const a = prev.allergies[0];
    add({
      key: `allergy:${a.data.cls}:doc`, title: `${a.data.title} on record vs uploaded ${doc.document_type === 'other' ? 'document' : doc.document_type.replace('_', ' ')} stating no known allergies`,
      a: side(a, `${a.data.title}${a.data.severity ? ` (${a.data.severity})` : ''}`), b: { id: trigger.id, text: `“No known allergies”${doc.issuer ? ` · ${doc.issuer}` : ''}`, source: 'Document · uploaded', date: doc.document_date || fmtDate(trigger.t) },
      matters: 'A clinic that believes there is no allergy may prescribe a medicine from the allergy class.',
      uncertain: ['Did the issuing clinic know about the allergy, or was the field left blank?'],
      question: null, actions: ['clinician_review', 'keep_record'], protects: `${a.data.title} (${fmtDate(a.t)})`, urgent: false,
    });
  }
  for (const txt of doc?.allergies_listed || []) {
    const r = resolveDrug(txt);
    const cls = r?.cls || (/penicillin/i.test(txt) ? 'penicillin' : null);
    const known = prev.allergies.find((a) => (cls && a.data.cls === cls) || new RegExp(String(a.data.substance || '#'), 'i').test(txt));
    if (known) { considered.push(`The document lists “${txt}”, consistent with the recorded ${known.data.title}.`); continue; }
    add({
      key: `allergy-extra:${txt.toLowerCase()}`, title: `Uploaded document lists an allergy that is not in his record: “${txt}”`,
      a: { id: prev.allergies[0]?.id || null, text: prev.allergies.map((a) => a.data.title).join(', ') || 'No allergy recorded', source: 'Record', date: prev.allergies[0] ? fmtDate(prev.allergies[0].t) : '' },
      b: { id: trigger.id, text: `“${txt}”${doc.issuer ? ` · ${doc.issuer}` : ''}`, source: 'Document · uploaded', date: doc.document_date || fmtDate(trigger.t) },
      matters: 'If the document is right, the record and the emergency card are missing an allergy.',
      uncertain: ['Is this a confirmed allergy, a suspected one, or an intolerance?'],
      question: null, actions: ['clinician_review', 'keep_record'], protects: 'the allergy list', urgent: false,
    });
  }

  // 2 · medicines and doses
  for (const cl of isNote ? (ex.claims || []).filter((c) => c.topic === 'medicine') : []) {
    const g = resolveDrug(cl.subject)?.generic;
    const med = g && prev.meds[g];
    if (!med) continue;
    const rec = lastDoseEvent(med);
    if (cl.assertion === 'dose') {
      const n1 = num(med.dose), n2 = num(cl.value);
      if (n1 == null || n2 == null) { considered.push(`Dose for ${g} in the note could not be compared.`); continue; }
      if (n1 === n2) { considered.push(`The ${g} dose in the note matches the record (${med.dose}).`); continue; }
      add({
        key: `dose:${g}`, title: `${g} dose: ${med.dose} in the record vs ${cl.value} in a parent note`,
        a: side(rec, `${g} ${med.dose}`), b: side(trigger, `“${trigger.data.text}”`),
        matters: drugInfo(g)?.cls === 'antiseizure' ? 'Antiseizure doses are adjusted carefully; the clinician needs to know which dose he actually takes.' : 'The dose he actually takes matters for safety checks and for the clinician.',
        uncertain: ['Was the dose changed by a doctor after the last record? Which dose is on the current pharmacy label?'],
        question: `Your note gives ${g} as ${cl.value}; his record shows ${med.dose} (${fmtDate(rec.t)}). Did a doctor change the dose? A photo of the current pharmacy label helps.`,
        question_ar: `ملاحظتك تذكر جرعة ${g}: ${cl.value}، وسجله يذكر ${med.dose} (${fmtDate(rec.t)}). هل غيّر الطبيب الجرعة؟ صورة ملصق الصيدلية الحالي تساعدنا.`,
        actions: ['ask_parent', 'clinician_review', 'keep_record'], protects: `${g} ${med.dose}`, urgent: false,
      });
    }
    if (cl.assertion === 'not_taking') {
      add({
        key: `stopped:${g}`, title: `${g} active in the record vs parent note saying it was stopped`,
        a: side(rec, `${g} ${med.dose}, active since ${fmtDate(med.since)}`), b: side(trigger, `“${trigger.data.text}”`),
        matters: drugInfo(g)?.cls === 'antiseizure' ? 'Stopping an antiseizure medicine is something the treating clinician needs to know about now.' : 'The medicine list is used for every safety check.',
        uncertain: ['Was it stopped on a doctor’s advice? When was the last dose?'],
        question: `You wrote that ${g} was stopped. Was this on a doctor’s advice, and when was the last dose?`,
        question_ar: `كتبتَ أن ${g} أُوقف. هل كان ذلك بنصيحة الطبيب، ومتى كانت آخر جرعة؟`,
        actions: ['ask_parent', 'clinician_review', 'keep_record'], protects: `${g} on the medicine list`, urgent: drugInfo(g)?.cls === 'antiseizure',
      });
    }
  }
  const docMeds = doc ? doc.medicines : trigger.kind === 'prescription' && ex.generic ? [{ name: ex.medicine, generic: ex.generic, dose: ex.dose }] : [];
  for (const x of docMeds) {
    const med = x.generic && prev.meds[x.generic];
    if (!med) continue;
    const rec = lastDoseEvent(med);
    const n1 = num(med.dose), n2 = num(x.dose);
    const f1 = timesPerDay(med.dose), f2 = timesPerDay(`${x.dose} ${x.frequency || ''}`);
    const doseDiff = n1 != null && n2 != null && n1 !== n2;
    const freqDiff = f1 != null && f2 != null && f1 !== f2;
    if (!doseDiff && !freqDiff) { if (n1 != null && n1 === n2) considered.push(`${x.generic} on the document matches the recorded dose${f1 && f1 === f2 ? ' and frequency' : ''}.`); continue; }
    // the newer document says in its own words that the dose was changed: an intended change, not an unresolved conflict
    if (x.change_stated) { considered.push(`${x.generic}: the document states the change (“${x.change_stated}”), so it is recorded as an intended change, not a conflict.`); continue; }
    const dd = doc ? docDate(doc.document_date) : trigger.t.slice(0, 10);
    if (dd && dd < rec.t.slice(0, 10)) { historical.push(x.generic); considered.push(`${x.generic} ${x.dose} is on a document dated ${dd}, before the last recorded dose change (${fmtDate(rec.t)}): an older dose, not a conflict.`); continue; }
    add({
      key: `dose:${x.generic}`, title: `Conflicting instructions for ${x.generic}: ${med.dose} in the record vs ${x.dose}${x.frequency ? ` ${x.frequency}` : ''} on the uploaded ${doc ? (doc.department ? `${doc.department} ` : '') + doc.document_type.replace('_', ' ').replace('other', 'report') : 'prescription'}`,
      a: side(rec, `${x.generic} ${med.dose}`), b: { id: trigger.id, text: `${x.name} ${x.dose}${x.frequency ? ` ${x.frequency}` : ''}${doc?.issuer ? ` · ${doc.issuer}` : ''}${doc?.department ? ` · ${doc.department}` : ''}`, source: 'Document · uploaded', date: doc?.document_date || fmtDate(trigger.t) },
      matters: `${freqDiff ? 'The number of doses a day differs' : 'The dose differs'} and the newer document does not say that it was changed on purpose. Either the dose was changed and the record is behind, or one of the two is wrong. The agent cannot tell which; please verify which instruction applies now.`,
      uncertain: ['Was this a new dose ordered by a doctor? Which dose is he taking now?'],
      question: null, actions: ['clinician_review', 'keep_record'], protects: `${x.generic} ${med.dose}`, urgent: false, disputes: x.generic,
    });
  }

  // 3 · which medicine caused a past reaction
  for (const cl of isNote ? (ex.claims || []).filter((c) => c.topic === 'reaction' && c.assertion === 'caused_by') : []) {
    const g = resolveDrug(cl.subject)?.generic;
    // only a statement about a PAST episode, naming an identified medicine, can contradict an earlier note
    if (!g || !(cl.when || ex.about_past)) continue;
    const earlier = prev.observations.filter((o) => o.id !== trigger.id && (!cl.when || o.t.startsWith(cl.when)) && (o.data.extracted?.symptoms || []).some((s) => ALLERGY_TYPE.includes(s)) && (o.data.extracted?.medicines || []).length && !(o.data.extracted.medicines || []).some((d) => d.generic === g));
    if (!earlier.length) continue;
    const o = earlier[0];
    const named = o.data.extracted.medicines.map((d) => d.as_written).join(', ');
    const f1 = Object.values(prev.findings).find((f) => f.latest.data.evidence?.includes(o.id));
    add({
      key: `reaction:${o.id}`, title: `Earlier parent note links the ${o.t.slice(0, 4)} reaction to ${named}; a new note links it to ${cl.subject}`,
      a: side(o, `“${o.data.text}”`), b: side(trigger, `“${trigger.data.text}”`),
      matters: `Which medicine caused the reaction decides which medicines must be avoided.${f1 ? ` ${f1.id} relies on the earlier note.` : ''}`,
      uncertain: ['Is there a record from the clinic that treated the reaction?'],
      question: `Your new note links the ${o.t.slice(0, 4)} reaction to ${cl.subject}; an earlier note (${fmtDate(o.t)}) named ${named}. Do you have any paper or message from the clinic that treated it?`,
      question_ar: `ملاحظتك الجديدة تربط تفاعل ${o.t.slice(0, 4)} بدواء ${cl.subject}، بينما ذكرت ملاحظة سابقة (${fmtDate(o.t)}) دواء ${named}. هل لديك ورقة أو رسالة من العيادة التي عالجته؟`,
      actions: ['ask_parent', 'clinician_review', ...(f1 ? ['reassess_finding'] : []), 'keep_record'], affects: f1?.id || null, protects: `the ${fmtDate(o.t)} note${f1 ? ` and ${f1.id}` : ''}`, urgent: false,
    });
  }

  // 4 · the same reaction described differently by two sources (severity)
  if (isNote && trigger.data.answers && ex.emergency_treatment === 'no' && !ex.safety_checks) {
    const a = prev.allergies.find((x) => x.data.severity === 'severe');
    if (a) add({
      key: `severity:${a.data.cls}`, title: `${a.data.title} recorded as severe vs parent answer that no emergency treatment was needed`,
      a: side(a, `${a.data.title} · severity: severe`), b: side(trigger, `“${trigger.data.text}”`),
      matters: 'How serious the earlier reaction was decides how the clinician handles today’s prescription.',
      uncertain: ['Was the hospital describing the same episode?'], question: null,
      actions: ['clinician_review', 'reassess_finding', 'keep_record'], affects: trigger.data.answers, protects: `${a.data.title} (severe)`, urgent: false,
    });
  }

  // 5 · labs: a change over time is not a contradiction; two different values for the same test on the same day are
  const newLabs = trigger.kind === 'lab_result' ? [trigger.data] : doc ? doc.lab_tests : [];
  for (const l of newLabs) {
    if (l.value == null) continue;
    const test = l.test;
    const earlier = prev.labs.filter((x) => x.data.test === test).sort((p, q) => (p.t < q.t ? -1 : 1));
    if (!earlier.length) continue;
    const day = (doc ? docDate(doc.document_date) : null) || trigger.t.slice(0, 10);
    const same = earlier.find((x) => x.t.slice(0, 10) === day);
    if (same && sameUnit(same.data.unit, l.unit) && Math.abs(same.data.value - l.value) > Math.max(1, 0.1 * same.data.value)) {
      add({
        key: `lab:${test}:${day}`, title: `Two different ${test} values for the same day: ${same.data.value} and ${l.value} ${l.unit || ''}`,
        a: side(same, `${test} ${same.data.value} ${same.data.unit}`), b: { id: trigger.id, text: `${test} ${l.value_text ?? l.value} ${l.unit || ''}`, source: 'New result', date: fmtDate(day) },
        matters: 'Only one of them can describe that sample, unless two samples were taken.',
        uncertain: ['Were two samples taken that day, or is one result entered wrongly?'], question: null,
        actions: ['clinician_review', 'keep_open'], protects: `both ${test} results`, urgent: false, disputesLab: test,
      });
      continue;
    }
    const last = earlier[earlier.length - 1];
    const outBefore = last.data.range_high != null && last.data.value > last.data.range_high;
    const inNow = l.range_high != null ? l.value <= l.range_high : null;
    considered.push(`${test} ${last.data.value} (${fmtDate(last.t)}) → ${l.value} now${outBefore && inNow ? ': back within range, a change over time (possible improvement), not a contradiction' : ': a change over time, not a contradiction'}.`);
  }
  return { conflicts, considered, historical };
}

export function conflictFinding(c) {
  const ACT = { ask_parent: 'ask the parent', clinician_review: 'clinician review', reassess_finding: `reassess ${c.affects || 'the related finding'} at review`, keep_record: 'keep the recorded fact unchanged', keep_open: 'keep open until confirmed' };
  return {
    type: 'inconsistency', kind: 'rule', key: c.key, sides: { a: c.a, b: c.b }, med: c.disputes || null,
    status: c.urgent ? 'Needs clinician review now' : 'Potential inconsistency',
    statement: `Records disagree: ${c.title}`,
    reason: `Two sources disagree. The agent shows both and does not decide which is correct. ${c.matters}`,
    fields: [
      { label: 'Source A', value: `${c.a.text} — ${c.a.source}${c.a.date ? `, ${c.a.date}` : ''}` },
      { label: 'Source B', value: `${c.b.text} — ${c.b.source}${c.b.date ? `, ${c.b.date}` : ''}` },
      { label: 'Why it may matter', value: c.matters },
      { label: 'Still uncertain', value: c.uncertain.join(' · ') },
      { label: 'Agent action', value: c.actions.map((a) => ACT[a]).join(' · ') },
    ],
    balance: { support: 2, against: 0, missing: c.uncertain.length },
    missing: c.uncertain, evidence: [c.a.id, c.b.id].filter(Boolean), rules: ['R-CON-01'], links: [c.a.id, c.b.id].filter(Boolean),
    affects: c.affects || null,
  };
}
