// Outputs built from the same memory: the family summary, the doctor's pre-visit report and the emergency card.
// Nothing here invents information: every line comes from a record, a parent note, a clinician decision
// or an AI finding, and keeps that label.
import { openWatch, latestReview, fmtDate } from '../lib/agent/memory.js';
import { PATIENT } from '../lib/agent/case.js';
import { displayStatus, statusClass } from './client.js';

const MS_DAY = 864e5;
const ms = (t) => new Date(t.length <= 16 ? t + ':00Z' : t).getTime();
export const ageAt = (t) => Math.floor((ms(t) - ms(PATIENT.born + 'T00:00')) / (365.25 * MS_DAY));

// What is known about an allergy whose report gives no reaction details: a family note about the same medicine family,
// quoted with its date and source. The treatment is said to be unknown; nothing is added that no record says.
const CLASS_WORDS = { penicillin: /augmentin|amoxi|penicillin|أوجمنتين|اوجمنتين|أوغمنتين|بنسلين|أموكس|اموكس/i };
export function allergyNote(m, a) {
  const re = CLASS_WORDS[a?.data?.cls]; if (!re) return null;
  return (m.observations || []).find((o) => o.t <= a.t && re.test(o.data?.text || '')) || null;
}
export function allergyDetail(m, a) {
  const o = allergyNote(m, a);
  if (!o) return 'no reaction described in this report';
  return `no reaction described in this report · family note, ${fmtDate(o.t)}: “${o.data.text}” · treatment details unknown`;
}

export function labState(d) {
  if (d.value != null && (d.range_low != null || d.range_high != null)) {
    if (d.range_high != null && d.value > d.range_high) return 'above range';
    if (d.range_low != null && d.value < d.range_low) return 'below range';
    return 'within range';
  }
  if (d.flag) return `flagged ${d.flag.replace('_', ' ')}`;
  const w = (x) => String(x || '').trim().toLowerCase();
  if (d.value == null && w(d.value_text) && w(d.value_text) === w(d.range_text)) return 'within range';
  return 'not compared';
}
const range = (d) => d.range_text || `${d.range_low ?? ''}–${d.range_high ?? ''}`;

export function summary(m, now) {
  const conditions = m.conditions.filter((c) => !c.data.acute).map((c) => ({ id: c.id, title: c.data.title, since: c.t, source: c.provenance?.label }));
  const acute = m.acute ? { title: m.acute.title, since: m.acute.since, resolved: m.acute.resolved } : null;
  const allergies = m.allergies.map((a) => ({
    id: a.id, title: a.data.title, confirmed: a.kind === 'clinical_fact', source: a.provenance?.label, t: a.t,
    detail: a.kind === 'clinical_fact' ? `${a.data.severity || ''}`.trim() : (a.data.reaction_details || allergyDetail(m, a)),
  }));
  const removedAllergies = m.removedAllergies.map((r) => ({ id: r.event.id, title: r.allergies.map((a) => a.data.title).join(', '), t: r.event.t, by: r.event.data.reviewer, evidence: r.event.data.evidence }));
  const allergyCls = new Set(m.allergies.map((a) => a.data.cls).filter(Boolean));
  const meds = Object.values(m.meds).map((x) => {
    const last = x.changes[x.changes.length - 1];
    const cls = x.start?.data?.extracted?.cls;
    return {
      conflict: cls && allergyCls.has(cls) ? `${cls} class · matches a recorded allergy` : null,
      name: x.drug.replace('unlisted:', ''), unlisted: x.unlisted, dose: x.dose || x.start?.data?.extracted?.frequency || '',
      since: x.since, prescribed: x.prescribed, change: last ? `${last.data.from} → ${last.data.to} on ${fmtDate(last.t)}` : null,
      source: x.start?.provenance?.chain?.join(' · ') || x.start?.provenance?.label || '',
    };
  });
  const byTest = {};
  for (const l of m.labs) (byTest[l.data.test] ||= []).push(l);
  const labs = Object.entries(byTest).map(([test, list]) => {
    const s = [...list].sort((a, b) => (a.t < b.t ? -1 : 1));
    const last = s[s.length - 1];
    return { test, last, history: s, state: labState(last.data), range: range(last.data) };
  }).sort((a, b) => (a.last.t < b.last.t ? 1 : -1));
  const findings = m.findingOrder.map((id) => {
    const f = m.findings[id];
    const st = displayStatus(m, id);
    const r = latestReview(m, id);
    return { id, statement: f.latest.data.statement, status: st, cls: statusClass(st), type: f.latest.data.type, version: f.latest.data.version, review: r && r.t >= f.latest.t ? r : null, brief: m.brief[id] || null, missing: f.latest.data.missing || [] };
  });
  const watch = openWatch(m);
  // a question the family asked the app (“which school is best?”) is not something they noticed on the child
  const isQuestionOnly = (o) => /[?؟]\s*$/.test(String(o.data.text || '').trim()) && !(o.data.extracted?.symptoms || []).filter((x) => x !== 'other').length && !(o.data.extracted?.other_symptoms || []).length;
  const notes30 = m.observations.filter((o) => !o.data.answers && !isQuestionOnly(o) && ms(now) - ms(o.t) <= 30 * MS_DAY);
  const questions = [];
  // questions the agent asks the family to understand a note (which medicine, what happened) are not questions for the visit
  for (const r of Object.values(m.infoRequests)) if (!r.answered && !['identify', 'unclear'].includes(r.kind)) questions.push({ q: r.question, why: r.by ? 'asked by the agent' : r.finding ? `asked by the clinician about ${r.finding}` : 'asked by the clinician' });
  // a question the family has already answered (alert corrected or improving per the family) is not asked again
  for (const f of findings) if (!['Accepted', 'Dismissed', 'Corrected by parent', 'Improving per parent'].includes(f.status)) for (const q of f.missing) questions.push({ q, why: `missing for ${f.id}` });
  // the same question asked twice (in two words) is listed once
  { const seen = new Set(); for (let i = questions.length - 1; i >= 0; i--) { const k = String(questions[i].q).toLowerCase().replace(/[^a-z\u0600-\u06ff]+/g, ' ').trim().split(' ').filter((w) => w.length > 3).sort().slice(0, 6).join(' '); if (seen.has(k)) questions.splice(i, 1); else seen.add(k); } }
  for (const w of watch) {
    if (w.id === 'weight') questions.push({ q: 'What is his current weight? Doses for children depend on it.', why: 'dose check could not run' });
    if (w.id.startsWith('identify:')) questions.push({ q: `Which active ingredient is in “${w.id.slice(9).replace('unlisted:', '')}”?`, why: 'allergy check incomplete' });
    if (w.id.startsWith('followup:')) questions.push({ q: 'Is he still sleepier than usual now the infection is better?', why: 'follow-up planned for F2' });
    if (w.id.startsWith('identity:')) questions.push({ q: 'Does the uploaded document belong to Youssef?', why: 'identity check failed' });
  }
  const needs = [
    ...findings.filter((f) => !['Accepted', 'Dismissed'].includes(f.status) && !/^Closed/.test(f.status)).map((f) => ({ kind: 'finding', id: f.id, text: f.statement, status: f.status, cls: f.cls, urgent: /Strengthened|Needs clinician/.test(f.status) })),
    ...watch.filter((w) => w.id.startsWith('info:') || w.id.startsWith('identity:') || w.id === 'weight' || w.id.startsWith('identify:')).map((w) => ({ kind: 'task', id: w.id, text: w.text, urgent: w.priority === 'urgent' })),
  ].sort((a, b) => Number(b.urgent) - Number(a.urgent));
  return { patient: PATIENT, age: ageAt(now), now, conditions, acute, allergies, removedAllergies, meds, labs, findings, watch, notes30, questions, needs, imaging: m.imaging, documents: m.documents, weight: m.weight };
}

// What may go on the emergency card: documented or clinician-confirmed facts only.
// An AI finding never goes on the card by itself; while a finding is open it is shown as "held for review".
export const weightPlausible = (v, age) => { const a = Number(age) || 7; const lo = Math.max(2, a * 1.2), hi = 12 + a * 7; return Number(v) >= lo && Number(v) <= hi; };
export function emergencyData(s) {
  const held = s.findings.filter((f) => f.type === 'allergy_conflict' && !['Accepted', 'Dismissed'].includes(f.status) && !/^Closed/.test(f.status));
  return {
    name: `${s.patient.name}`, dob: s.patient.born, age: s.age, sex: s.patient.sex,
    allergies: s.allergies.map((a) => `${a.title}${a.confirmed ? ' (confirmed by clinician)' : ' (hospital report)'}`),
    held: held.map((f) => `Possible serious reaction to amoxicillin-clavulanate · awaiting the doctor’s review`),
    // with no active allergy the card says so plainly, and names an allergy the doctor removed
    allergyNote: s.allergies.length ? null : `No active allergy on record${s.removedAllergies?.length ? ` · ${s.removedAllergies.map((r) => `${r.title} removed by the doctor on ${fmtDate(r.t)}`).join('; ')}` : ''}`,
    conditions: s.conditions.map((c) => c.title),
    meds: s.meds.filter((x) => !x.prescribed).map((x) => `${x.name}${x.dose ? ` · ${x.dose}` : ''}`), // long-term medicines; short prescribed courses are in the doctor report
    // a weight far outside the usual range for his age is not printed as a fact on an emergency card
    weight: !s.weight ? 'not recorded' : weightPlausible(s.weight.data.value, s.age) ? `${s.weight.data.value} ${s.weight.data.unit || 'kg'} (parent-reported, ${fmtDate(s.weight.t)})` : 'not confirmed (needs checking)',
    contact: 'Parent · +971 50 000 0000 (synthetic)',
    updated: s.now.slice(0, 10),
  };
}

import LZString from 'lz-string';
export function emergencyUrl(e) {
  // Empty fields are left out and the text is compressed, so the QR code stays small and easy to scan.
  const compact = { n: e.name, d: e.dob, s: e.sex, a: e.allergies, an: e.allergyNote, h: e.held, c: e.conditions, m: e.meds, w: e.weight, k: e.contact, u: e.updated };
  for (const k of Object.keys(compact)) { const v = compact[k]; if (v == null || v === '' || (Array.isArray(v) && !v.length) || v === 'not recorded') delete compact[k]; }
  return `${location.origin}/#z=${LZString.compressToEncodedURIComponent(JSON.stringify(compact))}`;
}
export function readEmergencyHash(hash) {
  if (!hash.startsWith('#e=') && !hash.startsWith('#z=')) return null;
  try {
    // '#z=' is the compressed form; '#e=' is the earlier base64 form, still readable for cards already printed.
    const c = hash.startsWith('#z=')
      ? JSON.parse(LZString.decompressFromEncodedURIComponent(hash.slice(3)))
      : JSON.parse(decodeURIComponent(escape(atob(hash.slice(3).replace(/-/g, '+').replace(/_/g, '/')))));
    return { name: c.n, dob: c.d, sex: c.s, allergies: c.a || [], allergyNote: c.an || null, held: c.h || [], conditions: c.c || [], meds: c.m || [], weight: c.w, contact: c.k, updated: c.u };
  } catch { return null; }
}
