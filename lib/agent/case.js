// Synthetic case: Youssef, 7. All data is invented for the demo.
// Clinical (story) time is separate from real execution time.

export const PATIENT = { id: 'P-YR', name: 'Youssef Al-Rashid', display: 'Youssef, 7', born: '2019-03-14', sex: 'Male', synthetic: true };
export const DEMO_TODAY = '2026-12-09';

const doc = (label) => ({ source: 'document', label, chain: ['Document'] });
const parent = (label = 'Parent observation log') => ({ source: 'parent', label, chain: ['Parent'] });
const clin = (label = 'Clinician record') => ({ source: 'clinician', label, chain: ['Clinician'] });

// History that exists before the demo. Records are stored as given.
// Parent observations and clinician decisions are processed by the agent during case setup.
export const HISTORY = [
  { kind: 'birth', layer: 'record', t: '2019-03-14T09:00', provenance: doc('Birth record'), data: { title: 'Birth record' } },
  { kind: 'observation', layer: 'observation', t: '2022-07-03T19:00', provenance: parent(), data: { text: 'Rash and swollen lips after Augmentin at a travel clinic. No details about treatment.', text_ar: 'طفح جلدي وتورّم في الشفتين بعد أوجمنتين في عيادة سفر. لا توجد تفاصيل عن العلاج.' } },
  { kind: 'allergy', layer: 'record', t: '2022-09-14T11:00', provenance: doc('Hospital report'), data: { title: 'Penicillin allergy', substance: 'penicillin', cls: 'penicillin', severity: 'severe', reaction_details: null, status: 'Documented' } },
  { kind: 'condition', layer: 'record', t: '2024-03-10T10:00', provenance: clin('Neurology report'), data: { title: 'Focal epilepsy', status: 'Documented' } },
  { kind: 'medication_start', layer: 'record', t: '2024-03-10T10:05', provenance: clin('Neurology report'), data: { title: 'Levetiracetam started', drug: 'levetiracetam', dose: '250 mg twice daily (synthetic)' } },
  { kind: 'condition', layer: 'record', t: '2024-06-02T10:00', provenance: clin('Clinic note'), data: { title: 'Mild intermittent asthma', status: 'Documented' } },
  { kind: 'medication_start', layer: 'record', t: '2025-05-20T10:00', provenance: clin('Neurology report'), data: { title: 'Valproate started', drug: 'valproate', dose: '200 mg twice daily (synthetic)' } },
  { kind: 'lab_result', layer: 'record', t: '2026-01-15T09:00', provenance: doc('Lab report'), data: { test: 'ALT', value: 15, unit: 'U/L', range_low: 5, range_high: 35, range_source: 'printed on the lab report' } },
  { kind: 'lab_result', layer: 'record', t: '2026-06-12T09:00', provenance: doc('Lab report'), data: { test: 'ALT', value: 18, unit: 'U/L', range_low: 5, range_high: 35, range_source: 'printed on the lab report' } },
  { kind: 'dose_change', layer: 'record', t: '2026-11-12T10:00', provenance: clin('Clinic visit'), data: { title: 'Valproate dose increased', drug: 'valproate', from: '200 mg twice daily', to: '250 mg twice daily', note: 'synthetic doses' } },
  { kind: 'lab_result', layer: 'record', t: '2026-11-12T10:30', provenance: doc('Lab report'), data: { test: 'ALT', value: 48, unit: 'U/L', range_low: 5, range_high: 35, range_source: 'printed on the lab report' } },
  { kind: 'observation', layer: 'observation', t: '2026-11-18T17:30', provenance: parent(), data: { text: 'Sleepier after school, napped for two hours.', text_ar: 'نعسان أكثر بعد المدرسة، ونام ساعتين.' } },
  { kind: 'observation', layer: 'observation', t: '2026-11-21T20:00', provenance: parent(), data: { text: 'Ate less at dinner than usual.', text_ar: 'أكل في العشاء أقل من المعتاد.' } },
  { kind: 'observation', layer: 'observation', t: '2026-11-24T17:00', provenance: parent(), data: { text: 'Still sleepy in the afternoons.', text_ar: 'ما زال نعسان بعد الظهر.' } },
  { kind: 'observation', layer: 'observation', t: '2026-11-27T14:00', provenance: parent(), data: { text: 'Not very hungry, skipped part of lunch.', text_ar: 'ليس جائعاً، وترك جزءاً من الغداء.' } },
  { kind: 'observation', layer: 'observation', t: '2026-12-02T08:30', provenance: parent(), data: { text: 'Sleepy again yesterday afternoon after school.', text_ar: 'نعسان مرة أخرى أمس بعد المدرسة.' } },
  { kind: 'review', layer: 'decision', t: '2026-12-02T16:05', provenance: clin('Clinician review'), data: { finding: 'F2', action: 'review_later', reason: 'Awaiting lab results.', reviewer: 'Demo Clinician', awaiting: 'ALT' } },
  { kind: 'diagnosis', layer: 'record', t: '2026-12-09T10:30', provenance: clin('Clinic visit'), data: { title: 'Ear infection (acute otitis media), with fever', acute: true } },
];

// Guided championship steps. Each "input" is a real event processed by the agent.
export const GUIDED = [
  { id: 'memory', title: 'Memory', text: 'This is Youssef’s health memory as his family sees it: allergy, conditions, medicines, latest tests. Behind it are seven years of records and parent notes.' },
  { id: 'rx', title: 'New information', text: 'A doctor prescribed an antibiotic for the ear infection today. Upload the photo: the AI reads it, you check it, then watch the agent plan before it acts.',
    input: { kind: 'prescription', layer: 'record', t: '2026-12-09T10:42', provenance: { source: 'document', label: 'Photo of prescription', chain: ['Document', 'AI-extracted', 'Parent-confirmed'] },
      data: { text: 'Amoxicillin-clavulanate 400/57 mg per 5 mL oral suspension. 7.5 mL every 12 hours for 7 days. Indication: acute otitis media.' } } },
  { id: 'connect', title: 'Connect', text: 'The agent found two old records from 2022 — one from a hospital, one from the parents — and connected them to today’s prescription. Open the finding to see why.' },
  { id: 'needinfo', title: 'Clinician asks', text: 'As the clinician, the 2022 reaction severity is missing. Choose “Need more information” and ask the parent.' },
  { id: 'answer', title: 'Parent answers', text: 'Switch to the parent and send the answer. The agent will reassess on its own.',
    input: { kind: 'observation', layer: 'observation', t: '2026-12-09T11:20', provenance: { source: 'parent', label: 'Answer to clinician', chain: ['Parent'] },
      data: { text: 'Yes. The clinic gave him an injection and watched him for several hours.', answers: 'F1' } } },
  { id: 'whatchanged1', title: 'What changed', text: 'This is the centerpiece: how the finding changed, and how the agent’s next action changed.' },
  { id: 'accept1', title: 'Clinician decides', text: 'Accept the finding, and record the allergy as a clinical fact.' },
  { id: 'lab', title: 'New lab result', text: 'This afternoon the repeat liver test arrives as a PDF. Upload it and watch the agent reassess an older finding — in the other direction.',
    input: { kind: 'lab_result', layer: 'record', t: '2026-12-09T15:10', provenance: { source: 'document', label: 'Lab report', chain: ['Document'] },
      data: { test: 'ALT', value: 17, unit: 'U/L', range_low: 5, range_high: 35, range_source: 'printed on the lab report' } } },
  { id: 'accept2', title: 'Clinician decides', text: 'Review F2 v2: accept it with a reason.' },
  { id: 'outputs', title: 'Outputs', text: 'Back in the family view. The doctor report and emergency card come from the same memory: the allergy the clinician confirmed is now on the card, and every AI finding is labelled.' },
  { id: 'recap', title: 'Recap', text: 'You saw the agent remember, plan, connect, reassess and adapt. Now try your own note about Youssef.' },
];

// Optional, Explore Freely only (not in the championship video).
export const OPTIONAL_RECOVERY = {
  kind: 'observation', layer: 'observation', t: '2026-12-20T18:00', provenance: { source: 'parent', label: 'Parent observation log', chain: ['Parent'] },
  data: { text: 'Back to his usual energy since his ear got better. Eating normally.' },
};
