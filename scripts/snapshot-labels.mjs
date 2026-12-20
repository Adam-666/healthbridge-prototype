// Build step: saves a dated copy of the official FDA labels for the demo child's medicines and common ones,
// so interaction screening still works if openFDA is unreachable during judging. Never fails the build.
import { writeFileSync } from 'node:fs';
import { DRUGS } from '../lib/agent/knowledge.js';
const NAMES = [...new Set([...DRUGS.map((d) => d.fda).filter(Boolean), 'valproic acid', 'levetiracetam', 'carbamazepine', 'amoxicillin and clavulanate potassium', 'acetaminophen', 'ibuprofen', 'phenytoin', 'lamotrigine', 'topiramate', 'clarithromycin', 'erythromycin', 'cetirizine', 'albuterol', 'montelukast', 'oxcarbazepine', 'phenobarbital', 'clobazam', 'azithromycin', 'cefuroxime axetil', 'penicillin v potassium', 'aspirin', 'metronidazole', 'cefixime', 'amoxicillin'])];
const KEEP = ['set_id', 'effective_time', 'openfda', 'drug_interactions', 'boxed_warning', 'warnings_and_cautions', 'warnings', 'precautions', 'contraindications', 'adverse_reactions'];
const out = { fetched: new Date().toISOString().slice(0, 10), source: 'openFDA drug label API', labels: {} };
try {
  for (const n of NAMES) {
    try {
      const r = await fetch(`https://api.fda.gov/drug/label.json?search=${encodeURIComponent(`openfda.generic_name:"${n}"`)}&limit=5`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const recs = (await r.json()).results || [];
      out.labels[n] = recs.map((x) => Object.fromEntries(KEEP.filter((k) => x[k]).map((k) => [k, k === 'openfda' ? { generic_name: x.openfda.generic_name, brand_name: x.openfda.brand_name, spl_set_id: x.openfda.spl_set_id, pharm_class_epc: x.openfda.pharm_class_epc } : x[k]])));
    } catch { /* one label missing is fine */ }
  }
  if (Object.keys(out.labels).length) { writeFileSync(new URL('../lib/agent/label-snapshot.json', import.meta.url), JSON.stringify(out)); console.log(`label snapshot: ${Object.keys(out.labels).length} medicines, ${out.fetched}`); }
  else console.log('label snapshot: openFDA not reachable, keeping the saved copy');
} catch (e) { console.log('label snapshot skipped:', String(e).slice(0, 100)); }
