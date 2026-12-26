// Prototype knowledge: a small drug dictionary (English and common Arabic spellings) and the rule table.
// Every rule is a PROTOTYPE rule. None is clinically validated.

export const DRUGS = [
  { generic: 'amoxicillin-clavulanate', names: ['amoxicillin-clavulanate', 'amoxicillin clavulanate', 'amoxicillin/clavulanate', 'co-amoxiclav', 'augmentin', 'أوجمنتين', 'اوجمنتين', 'أوغمنتين', 'اوغمنتين', 'أوجمانتين', 'اوجمانتين', 'أوجمنتن', 'اوجمنتن', 'أموكسيسيلين كلافولانات', 'اموكسيسيلين كلافولانات'], cls: 'penicillin', fda: 'amoxicillin and clavulanate potassium' },
  { generic: 'amoxicillin', names: ['amoxicillin', 'amoxil', 'أموكسيسيلين', 'اموكسيسيلين', 'اموكسيسيللين', 'أموكسيل', 'اموكسيل'], cls: 'penicillin', fda: 'amoxicillin' },
  { generic: 'penicillin', names: ['penicillin', 'بنسلين', 'بنسيلين', 'بنسللين'], cls: 'penicillin', fda: 'penicillin v potassium' },
  { generic: 'azithromycin', names: ['azithromycin', 'zithromax', 'زيثروماكس', 'أزيثرومايسين', 'ازيثرومايسين'], cls: 'macrolide', fda: 'azithromycin' },
  { generic: 'cefuroxime', names: ['cefuroxime', 'zinnat', 'زينات', 'سيفوروكسيم'], cls: 'cephalosporin', fda: 'cefuroxime axetil' },
  { generic: 'valproate', names: ['valproate', 'sodium valproate', 'valproic acid', 'depakine', 'depakote', 'epilim', 'divalproex', 'ديباكين', 'دباكين', 'ديباكين كرونو', 'فالبروات', 'ديباكوت'], cls: 'antiseizure', fda: 'divalproex sodium' },
  { generic: 'levetiracetam', names: ['levetiracetam', 'keppra', 'كيبرا', 'كبرا', 'ليفيتيراسيتام'], cls: 'antiseizure', fda: 'levetiracetam' },
  { generic: 'carbamazepine', names: ['carbamazepine', 'tegretol', 'tegretol cr', 'تيجريتول', 'تجريتول', 'تيغريتول', 'تيجرتول', 'كاربامازيبين', 'كاربامازبين'], cls: 'antiseizure', fda: 'carbamazepine' },
  { generic: 'oxcarbazepine', names: ['oxcarbazepine', 'trileptal', 'ترايلبتال', 'تريليبتال', 'أوكسكاربازيبين'], cls: 'antiseizure', fda: 'oxcarbazepine' },
  { generic: 'phenytoin', names: ['phenytoin', 'epanutin', 'dilantin', 'ابانوتين', 'إبانوتين', 'فينيتوين'], cls: 'antiseizure', fda: 'phenytoin' },
  { generic: 'phenobarbital', names: ['phenobarbital', 'phenobarbitone', 'sominaletta', 'فينوباربيتال', 'سومينالتا'], cls: 'antiseizure', fda: 'phenobarbital' },
  { generic: 'lamotrigine', names: ['lamotrigine', 'lamictal', 'لاميكتال', 'لاموتريجين'], cls: 'antiseizure', fda: 'lamotrigine' },
  { generic: 'topiramate', names: ['topiramate', 'topamax', 'توباماكس', 'توبيرامات'], cls: 'antiseizure', fda: 'topiramate' },
  { generic: 'clobazam', names: ['clobazam', 'frisium', 'onfi', 'فريزيوم', 'كلوبازام'], cls: 'antiseizure', fda: 'clobazam' },
  { generic: 'clarithromycin', names: ['clarithromycin', 'klacid', 'كلاسيد', 'كلاريثرومايسين'], cls: 'macrolide', fda: 'clarithromycin' },
  { generic: 'erythromycin', names: ['erythromycin', 'erythrocin', 'اريثروميسين', 'إريثرومايسين'], cls: 'macrolide', fda: 'erythromycin' },
  { generic: 'cefixime', names: ['cefixime', 'suprax', 'سوبراكس', 'سيفيكسيم'], cls: 'cephalosporin', fda: 'cefixime' },
  { generic: 'metronidazole', names: ['metronidazole', 'flagyl', 'فلاجيل', 'فلاجيل', 'ميترونيدازول'], cls: 'nitroimidazole', fda: 'metronidazole' },
  { generic: 'cetirizine', names: ['cetirizine', 'zyrtec', 'زيرتك', 'سيتريزين'], cls: 'antihistamine', fda: 'cetirizine' },
  { generic: 'salbutamol', names: ['salbutamol', 'albuterol', 'ventolin', 'فنتولين', 'فينتولين', 'سالبوتامول'], cls: 'bronchodilator', fda: 'albuterol' },
  { generic: 'montelukast', names: ['montelukast', 'singulair', 'سينجولير', 'مونتيلوكاست'], cls: 'leukotriene', fda: 'montelukast' },
  { generic: 'aspirin', names: ['aspirin', 'aspocid', 'أسبرين', 'اسبرين', 'أسبوسيد', 'اسبوسيد'], cls: 'nsaid', fda: 'aspirin' },
  { generic: 'diclofenac', names: ['diclofenac', 'voltaren', 'cataflam', 'فولتارين', 'كتافلام', 'ديكلوفيناك'], cls: 'nsaid', fda: 'diclofenac' },
  // salt-water nose drops or spray: no active drug, so nothing to screen for interactions or allergy classes
  { generic: 'sodium chloride', names: ['saline', 'normal saline', 'sodium chloride', 'nacl', 'sterimar', 'physiomer', 'محلول ملحي', 'قطرة ملحية', 'بخاخ ملحي', 'ماء مالح', 'مياه مالحة'], cls: 'saline', inert: true },
  { generic: 'nitrofurantoin', names: ['nitrofurantoin', 'macrodantin', 'furadantin', 'uvamin', 'نيتروفيورانتوين', 'يوفامين'], cls: 'nitrofuran', fda: 'nitrofurantoin' },
  { generic: 'ibuprofen', names: ['ibuprofen', 'brufen', 'advil', 'nurofen', 'motrin', 'بروفين', 'ايبوبروفين', 'إيبوبروفين', 'نوروفين'], cls: 'nsaid', fda: 'ibuprofen' },
  { generic: 'paracetamol', names: ['paracetamol', 'acetaminophen', 'panadol', 'calpol', 'tylenol', 'باراسيتامول', 'بنادول', 'بانادول', 'سيتال', 'كالبول'], cls: 'analgesic', fda: 'acetaminophen' },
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

// medicines identified at run time from the official US drug database (openFDA) are kept here for this server instance
export function registerDrug(d) { if (!DRUGS.some((x) => x.generic === d.generic)) DRUGS.push({ names: [d.generic], ...d }); return DRUGS.find((x) => x.generic === d.generic); }
export const drugInfo = (generic) => DRUGS.find((d) => d.generic === generic) || (/^[a-z][a-z \-]{3,40}$/.test(String(generic || '')) ? { generic, names: [generic], cls: null, fda: generic } : null);
// the Latin names under which a medicine can appear in another medicine's official label
export function labelNames(generic) {
  const d = drugInfo(generic); if (!d) return [];
  const extra = { valproate: ['valproic acid', 'divalproex', 'valproate'], paracetamol: ['acetaminophen'], salbutamol: ['albuterol'] }[generic] || [];
  return [...new Set([generic, d.fda, ...extra, ...d.names.filter((n) => /^[a-z][a-z \-]{3,}$/.test(n))].filter(Boolean))];
}

// Allergy-type symptoms: only these are screened against recently started medicines (R-RXN-01).
export const ALLERGY_TYPE = ['rash', 'itching', 'swelling', 'wheeze'];
// Words looked up in drug labels for each symptom (label wording differs from parents' wording).
export const LABEL_TERMS = {
  rash: ['rash', 'urticaria', 'hives', 'exanthem', 'erythema multiforme', 'skin eruption'],
  itching: ['pruritus', 'itching'],
  swelling: ['angioedema', 'swelling', 'edema'],
  wheeze: ['bronchospasm', 'wheez', 'dyspnea'],
  drowsiness: ['somnolence', 'drowsiness', 'sedation'],
  reduced_appetite: ['anorexia', 'decreased appetite', 'appetite'],
  vomiting: ['vomiting'],
  diarrhea: ['diarrhea'],
  lethargy: ['lethargy'],
  mental_status_change: ['confusion', 'mental status'],
  fever: ['fever'],
  seizure_like: ['seizure', 'convulsion'],
};

export const RULES = {
  'R-ALG-01': { title: 'New medicine in a class recorded as an allergy', kind: 'rule' },
  'R-OBS-01': { title: 'Parent notes may name a medicine by brand: match through the drug dictionary', kind: 'rule' },
  'R-DOSE-01': { title: 'Weight-based dose check needs a current weight', kind: 'rule' },
  'R-LAB-01': { title: 'Compare each lab value with the range printed on its own report', kind: 'rule' },
  'R-PAT-01': { title: 'Symptom notes that start after a dose change form a pattern worth review', kind: 'contextual', reference: 'Depakote prescribing information (FDA): somnolence among common adverse reactions; anorexia also listed; liver tests may not be abnormal in all instances.' },
  'R-ALG-02': { title: 'A parent reports giving a medicine in a class recorded as an allergy: flag to clinician now', kind: 'rule' },
  'R-RXN-01': { title: 'Allergy-type symptom (rash, itching, swelling, wheeze) after a medicine was started: show the timing link for clinician review, cause unconfirmed', kind: 'contextual' },
  'R-WARN-02': { title: 'Head injury with vomiting or confusion: flag to clinician now', kind: 'rule', reference: 'NICE guideline NG232 (head injury): vomiting and confusion after a head injury are listed assessment criteria.' },
  'R-WARN-03': { title: 'New seizure-like episodes in a child with epilepsy: flag to the treating clinician', kind: 'rule' },
  'R-DUP-01': { title: 'A new prescription or supply of a medicine whose active ingredient he already takes (often under another brand name) is flagged as a possible duplicate: the family is told not to give both before checking with the doctor or pharmacist', kind: 'rule', reference: 'Medication safety: therapeutic duplication check; prototype rule' },
  'R-WARN-06': { title: 'A temperature the family measured: 40 °C or more is very high in a child with epilepsy (doctor now); 38–39.9 °C is a fever (doctor today); 42.5 °C or more is an unusual reading (measure again; if it is right, emergency now)', kind: 'rule', reference: 'Common paediatric fever guidance; prototype thresholds, to be validated by a clinician' },
  'R-WARN-05': { title: 'A breathing rate counted by the family of 40 or more per minute in a school-age child is very fast (doctor now); 31–39 is fast (doctor today)', kind: 'rule', reference: 'Paediatric respiratory-rate ranges (school age about 18–30/min); prototype thresholds, to be validated by a clinician' },
  'R-FU-01': { title: 'An abnormal lab result with no later result of the same test in the available records after 14 days: shown to the doctor as “follow-up not documented”, never as “not done”', kind: 'rule', reference: 'Patient-safety literature on missed follow-up of abnormal test results (e.g. AHRQ PSNet); prototype rule' },
  'R-FU-02': { title: 'A follow-up recommended on a document (a test or a visit) with no matching record after its due date: “follow-up documentation not found”', kind: 'rule', reference: 'Care-transition safety (WHO Medication Without Harm: transitions of care); prototype rule' },
  'R-FU-04': { title: 'An abnormal test with no documented assessment after it stays on the list as “awaiting a doctor’s review” (a calm reminder, not a warning); a new paper meanwhile repeats it once, with any resistance the culture report itself lists for a medicine on that paper', kind: 'rule' },
  'R-FU-03': { title: 'Symptoms reported gone while an abnormal test of the same body system has no documented assessment after it: the earlier result stays open for the doctor (symptom improvement alone does not close it)', kind: 'rule' },
  'R-OMIT-01': { title: 'A long-term medicine on his record that is absent from a discharge or current-medicines list on a new document: verify whether discontinuation was intended', kind: 'rule', reference: 'Medication reconciliation at transitions of care; prototype rule' },
  'R-IX-01': { title: 'A medicine new to the child is checked against each medicine he takes, in both official labels; any mention is quoted for the doctor, who decides', kind: 'rule', reference: 'FDA Structured Product Labels (openFDA), Drug interactions and Warnings sections' },
  'R-WARN-04': { title: 'Trouble breathing is a danger sign in a child: contact a doctor now, or emergency services if it is severe', kind: 'rule', reference: 'General paediatric safety-netting advice; prototype rule' },
  'R-CON-01': { title: 'Two sources disagree about a medical fact: show both with source and date, keep the recorded fact, ask for review. A change over time is not a contradiction.', kind: 'rule' },
  'R-WARN-01': { title: 'Unexplained lethargy with vomiting, or a change in mental status: flag to clinician now', kind: 'rule', reference: 'Depakote prescribing information (FDA): measure ammonia if unexplained lethargy and vomiting or changes in mental status.' },
};
export const RULE_STATUS = 'Prototype rule · not clinically validated';

// a question about how much medicine to give: answered by code, the same way, whether or not the AI is reachable
export const DOSE_Q = /جرع|كم\s*(?:أ|ا|إ)?عط|(?:أ|ا)عطيه\s*كم|كم\s*(?:حبة|حبه|مل|ملعقة|معلقة|قرص|نقطة|cc)|\bdose|dosage|how much|how many (?:ml|mg|tablets?|spoons?|drops)/i;
export const DOSE_ANSWER = {
  ar: 'HealthBridge لا يعطي جرعات الأدوية. جرعته يحددها طبيبه أو الصيدلي حسب وزنه، فاسألوهما قبل أن تعطوه أي دواء جديد.',
  en: 'HealthBridge does not give medicine doses. His doctor or pharmacist decides the dose, based on his weight, so please ask them before giving him any new medicine.',
};

// “the doctor prescribed it but we have not started it”
export const NOT_STARTED = /(?:لم|ما|مش|لسه ما|لسا ما)\s*(?:أ|ا|ن)?(?:بدأ|بدا|بتدي)|لم نعط|not (?:yet )?started|(?:have|has)n'?t started|did(?:n'?t| not) start|not given (?:it )?yet/i;
