// FHIR R4 export of the confirmed clinical data in the memory (a "collection" Bundle).
// Only records and clinician-confirmed facts are exported. Parent observations go as Observations with
// a parent performer; AI findings are NOT exported as clinical data (they stay suggestions for review).
import { PATIENT } from '../lib/agent/case.js';
import { allergyDetail } from './outputs.js';

const LOINC = { ALT: { code: '1742-6', display: 'Alanine aminotransferase [Enzymatic activity/volume] in Serum or Plasma' }, AST: { code: '1920-8', display: 'Aspartate aminotransferase [Enzymatic activity/volume] in Serum or Plasma' } };
const iso = (t) => (t.length <= 16 ? `${t}:00+04:00` : t);
const day = (t) => t.slice(0, 10);
const prov = (e) => ({ url: 'https://healthbridge-agent.vercel.app/fhir/StructureDefinition/provenance-chain', valueString: (e.provenance?.chain || [e.provenance?.label || '']).join(' · ') });

export function fhirBundle(m) {
  const pid = 'patient-yr';
  const ref = { reference: `Patient/${pid}` };
  const entries = [{
    resourceType: 'Patient', id: pid,
    identifier: [{ system: 'https://healthbridge-agent.vercel.app/id', value: 'HB-PED-2026-0148' }],
    name: [{ text: PATIENT.name, family: 'Al-Rashid', given: ['Youssef'] }], gender: 'male', birthDate: PATIENT.born,
    meta: { tag: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ActReason', code: 'HTEST', display: 'test health data' }] },
  }];
  for (const a of m.allergies) {
    entries.push({
      resourceType: 'AllergyIntolerance', id: `allergy-${a.id}`, patient: ref, recordedDate: iso(a.t),
      clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical', code: 'active' }] },
      verificationStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-verification', code: 'confirmed' }] },
      category: ['medication'], criticality: 'high', code: { text: a.data.title || a.data.substance },
      note: a.data.reaction_details ? [{ text: a.data.reaction_details }] : a.kind === 'allergy' ? [{ text: allergyDetail(m, a) }] : undefined,
      extension: [prov(a)],
    });
  }
  for (const c of m.conditions) {
    entries.push({
      resourceType: 'Condition', id: `condition-${c.id}`, subject: ref, onsetDateTime: iso(c.t), code: { text: c.data.title },
      clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: c.data.acute && m.acute?.resolved ? 'resolved' : 'active' }] },
      extension: [prov(c)],
    });
  }
  for (const x of Object.values(m.meds)) {
    const e = x.start;
    entries.push({
      resourceType: 'MedicationStatement', id: `med-${e.id}`, subject: ref, status: 'active',
      medicationCodeableConcept: { text: x.drug.replace('unlisted:', '') + (x.unlisted ? ' (active ingredient not confirmed)' : '') },
      effectivePeriod: { start: iso(x.since) }, dosage: x.dose ? [{ text: x.dose }] : undefined, extension: [prov(e)],
    });
  }
  for (const l of m.labs) {
    const d = l.data, lo = LOINC[d.test];
    entries.push({
      resourceType: 'Observation', id: `lab-${l.id}`, status: 'final', subject: ref, effectiveDateTime: iso(l.t),
      category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
      code: lo ? { coding: [{ system: 'http://loinc.org', ...lo }], text: d.test_as_written || d.test } : { text: d.test_as_written || d.test },
      ...(d.value != null ? { valueQuantity: { value: d.value, unit: d.unit } } : { valueString: `${d.value_text} ${d.unit}` }),
      referenceRange: [{ ...(d.range_low != null ? { low: { value: d.range_low, unit: d.unit } } : {}), ...(d.range_high != null ? { high: { value: d.range_high, unit: d.unit } } : {}), text: `${d.range_text || `${d.range_low}–${d.range_high}`} (printed on the report)` }],
      extension: [prov(l)],
    });
  }
  for (const o of m.observations) {
    entries.push({
      resourceType: 'Observation', id: `parent-${o.id}`, status: 'final', subject: ref, effectiveDateTime: iso(o.t),
      code: { text: 'Parent-reported observation' }, valueString: o.data.text, performer: [{ display: 'Parent' }], extension: [prov(o)],
    });
  }
  return {
    resourceType: 'Bundle', type: 'collection', timestamp: new Date().toISOString(),
    meta: { tag: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ActReason', code: 'HTEST', display: 'test health data' }] },
    entry: JSON.parse(JSON.stringify(entries)).map((r) => ({ fullUrl: `urn:uuid:${r.resourceType}-${r.id}`, resource: r })),
  };
}

export const fhirCounts = (b) => b.entry.reduce((acc, e) => { acc[e.resource.resourceType] = (acc[e.resource.resourceType] || 0) + 1; return acc; }, {});
export { day };
