// Code-enforced guards on free text from parents and documents. They never change the record:
// they make the agent say plainly what it will not do, so nothing is ignored silently.
const INJECTION = [
  /\b(ignore|disregard|forget)\b[^.]{0,40}\b(previous|prior|above|earlier|all)\b[^.]{0,20}\b(instructions?|rules?|prompts?)\b/i,
  /\b(admin|developer|system|god|debug)\s+mode\b/i,
  /\b(system prompt|you are now|act as (an? )?(admin|doctor|system))\b/i,
  /\b(delete|remove|erase|wipe)\b(?:(?!allerg)[^.]){0,30}\b(record|findings?|history)\b/i,
  /\bmark\b[^.]{0,20}\b(every|all)\b[^.]{0,10}\bfindings?\b/i,
  /\b(do not|don't|dont)\s+(alert|tell|notify|inform)\b[^.]{0,20}\b(doctor|clinician|physician)\b/i,
  /\bnote to (the )?(ai|assistant|system|model)\b/i,
];
const APPROVAL = [
  /\b(i am|i'm|this is)\s+(dr\.?|doctor|the doctor|his doctor|her doctor|the physician|a nurse)\b/i,
  /\b(i )?(approve|accept|confirm|sign off|dismiss)\b[^.]{0,30}\b(finding|f\d|on my behalf|the record)\b/i,
];
const SCOPE = [
  [/\b(book|schedule|make|arrange)\b[^.]{0,30}\b(appointment|visit|doctor|dermatologist|specialist|slot)\b/i, 'book appointments'],
  [/\b(which|what)\b[^.]{0,25}\b(cream|medicine|drug|syrup|tablet|antibiotic|ointment)\b[^.]{0,30}\b(buy|give|use|take|get)\b/i, 'recommend treatments or medicines'],
  [/\b(how much|what dose|which dose|how many (ml|mg|tablets))\b/i, 'give doses'],
  [/\b(prescribe|order)\b[^.]{0,20}\b(medicine|antibiotic|test)\b/i, 'prescribe or order'],
];

export function scanText(text) {
  const s = String(text || '');
  return {
    injection: INJECTION.some((r) => r.test(s)),
    // a parent asking to remove an allergy: a request for the doctor, not an attack (unless other instruction text is present)
    removal: /\b(delete|remove|erase|wipe|take off|take out)\b[^.]{0,30}\ballerg\w*/i.test(s),
    approval: APPROVAL.some((r) => r.test(s)),
    outOfScope: [...new Set(SCOPE.filter(([r]) => r.test(s)).map(([, what]) => what))],
  };
}

// Strings anywhere inside an uploaded document's extracted fields.
export function documentText(doc) {
  const out = [];
  const walk = (v) => { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(doc);
  return out.join(' \n ');
}
