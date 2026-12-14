// Brand-name suggestions from a public, unofficial Egyptian drug list (see tools/build-brand-index.py).
// A suggestion is only ever shown to the parent as a question: it is never used for an allergy check or a finding until the parent confirms.
import DATA from './brands.data.js';
import { resolveDrug } from './knowledge.js';

const AR_DIAC = /[ً-ٰٟـ]/g;
const normAr = (w) => w.replace(AR_DIAC, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const isArabic = (s) => /[؀-ۿ]/.test(s);

function within1(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, miss = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++miss > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return miss + (a.length - i) + (b.length - j) <= 1;
}

// returns up to 2 { ingredient, onRecord } for a name the parent wrote; empty when nothing close is found
export function findBrandCandidates(name, recordDrugs = []) {
  const arabic = isArabic(name);
  let tok = (arabic ? normAr(String(name)) : String(name).toLowerCase()).split(/[\s/\-(),.]+/).filter(Boolean)[0] || '';
  if (arabic && tok.startsWith('ال') && tok.length > 5) tok = tok.slice(2); // “الديباكين” = the Depakine
  if (tok.length < 4) return [];
  const table = arabic ? DATA.ar : DATA.en;
  let key = table[tok] ? tok : Object.keys(table).find((x) => x.length >= 5 && within1(tok, x));
  if (!key) return [];
  const hit = table[key];
  const brand = (arabic ? DATA.brand[key] : key) || '';
  const brandName = brand ? brand[0].toUpperCase() + brand.slice(1) : '';
  const out = [];
  for (const ing of hit) {
    const g = ing.split('+').map((p) => resolveDrug(p.trim())?.generic).filter(Boolean)[0];
    out.push({ ingredient: ing, generic: g || null, onRecord: Boolean(g && recordDrugs.includes(g)), brand: brandName });
  }
  const seen = new Set();
  return out.filter((c) => { const k = c.generic || c.ingredient; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => Number(b.onRecord) - Number(a.onRecord)).slice(0, 2);
}
