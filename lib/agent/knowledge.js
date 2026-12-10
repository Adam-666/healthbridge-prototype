// Prototype knowledge: a small drug dictionary and the rule table.
// Every rule is a PROTOTYPE rule. None is clinically validated.

export const DRUGS = [
  { generic: 'amoxicillin-clavulanate', names: ['amoxicillin-clavulanate', 'amoxicillin clavulanate', 'amoxicillin/clavulanate', 'co-amoxiclav', 'augmentin'], cls: 'penicillin' },
  { generic: 'amoxicillin', names: ['amoxicillin', 'amoxil'], cls: 'penicillin' },
  { generic: 'penicillin', names: ['penicillin'], cls: 'penicillin' },
  { generic: 'azithromycin', names: ['azithromycin', 'zithromax'], cls: 'macrolide' },
  { generic: 'cefuroxime', names: ['cefuroxime', 'zinnat'], cls: 'cephalosporin' },
  { generic: 'valproate', names: ['valproate', 'sodium valproate', 'valproic acid', 'depakine', 'depakote', 'epilim'], cls: 'antiseizure' },
  { generic: 'levetiracetam', names: ['levetiracetam', 'keppra'], cls: 'antiseizure' },
  { generic: 'ibuprofen', names: ['ibuprofen', 'brufen', 'advil', 'nurofen'], cls: 'nsaid' },
  { generic: 'paracetamol', names: ['paracetamol', 'acetaminophen', 'panadol', 'calpol'], cls: 'analgesic' },
];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

export function findDrugsInText(text) {
  const t = ` ${String(text || '').toLowerCase()} `;
  const found = [];
  for (const d of DRUGS) {
    // longest names first so "amoxicillin-clavulanate" wins over "amoxicillin"
    const names = [...d.names].sort((a, b) => b.length - a.length);
    for (const n of names) {
      const mt = new RegExp(`[^a-z]${esc(n)}[^a-z]`).exec(t);
      if (mt) {
        const original = ` ${String(text || '')} `.substr(mt.index + 1, n.length);
        if (!found.some((f) => f.generic === d.generic)) found.push({ generic: d.generic, cls: d.cls, as_written: original });
        break;
      }
    }
  }
  // drop a plain "amoxicillin" hit when the combination product was matched
  if (found.some((f) => f.generic === 'amoxicillin-clavulanate')) return found.filter((f) => f.generic !== 'amoxicillin');
  return found;
}

export function resolveDrug(name) {
  const n = String(name || '').toLowerCase().trim();
  for (const d of DRUGS) if (d.names.includes(n)) return { generic: d.generic, cls: d.cls };
  const hits = findDrugsInText(n);
  if (hits[0]) return { generic: hits[0].generic, cls: hits[0].cls };
  // handwriting often splits or joins words ("Para Cetamol", "Amoxicillin clavulanate"): compare without spaces and hyphens
  const squash = (x) => x.toLowerCase().replace(/[\s\-\/.]+/g, '');
  const sq = squash(n);
  if (sq.length >= 5) for (const d of DRUGS) if (d.names.some((x) => sq.startsWith(squash(x)) || squash(x) === sq)) return { generic: d.generic, cls: d.cls };
  return null;
}

export const RULES = {
  'R-ALG-01': { title: 'New medicine in a class recorded as an allergy', kind: 'rule' },
  'R-OBS-01': { title: 'Parent notes may name a medicine by brand: match through the drug dictionary', kind: 'rule' },
  'R-DOSE-01': { title: 'Weight-based dose check needs a current weight', kind: 'rule' },
  'R-LAB-01': { title: 'Compare each lab value with the range printed on its own report', kind: 'rule' },
  'R-PAT-01': { title: 'Symptom notes that start after a dose change form a pattern worth review', kind: 'contextual', reference: 'Depakote prescribing information (FDA): somnolence among common adverse reactions; anorexia also listed; liver tests may not be abnormal in all instances.' },
  'R-WARN-01': { title: 'Unexplained lethargy with vomiting, or a change in mental status: flag to clinician now', kind: 'rule', reference: 'Depakote prescribing information (FDA): measure ammonia if unexplained lethargy and vomiting or changes in mental status.' },
};
export const RULE_STATUS = 'Prototype rule · not clinically validated';
