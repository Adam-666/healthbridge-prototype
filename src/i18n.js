// Interface language. Parents open the app in Arabic (?lang=ar); judges keep English (the default, or ?lang=en).
// The choice is kept in this browser so a reload keeps the same language.
const KEY = 'healthbridge.lang.v1';

function detect() {
  try {
    const q = new URLSearchParams(window.location.search).get('lang');
    if (q === 'ar' || q === 'en') { localStorage.setItem(KEY, q); return q; }
    const saved = localStorage.getItem(KEY);
    if (saved === 'ar' || saved === 'en') return saved;
  } catch { /* storage blocked: fall back to English */ }
  return 'en';
}

export let lang = typeof window === 'undefined' ? 'en' : detect();
export const isAr = () => lang === 'ar';

export function applyLang() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

export function setLang(next) {
  try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
  const u = new URL(window.location.href);
  u.searchParams.set('lang', next);
  window.location.assign(u.toString()); // a full reload re-renders every text in the new language
}

// L('English', 'العربية'): the text for the current language. English is used when no Arabic is given.
// In Arabic text, a run of Latin letters and numbers (a medicine name, “250 mg”, “ALT 48 U/L”) is wrapped in
// invisible direction marks so it keeps its left-to-right order inside the right-to-left sentence.
const LATIN_RUN = /[A-Za-z0-9][A-Za-z0-9 .,:/%+\-–→×()'’·&_]*[A-Za-z0-9)%]|[A-Za-z0-9]/g;
// a closing bracket whose opening one lies outside the run (“(FHIR)”, “(1)”) stays outside the isolate too,
// so the pair is drawn together by the right-to-left text and never shows as “((FHIR”
const unbalanced = (x) => (x.match(/\)/g) || []).length > (x.match(/\(/g) || []).length;
const wrap = (x) => { let tail = ''; while (x.endsWith(')') && unbalanced(x)) { tail = `)${tail}`; x = x.slice(0, -1); } return `\u2066${x}\u2069${tail}`; };
export const isolate = (t) => (typeof t === 'string' && /[\u0600-\u06FF]/.test(t) ? t.replace(LATIN_RUN, wrap) : t);
export const stripIsolates = (t) => (typeof t === 'string' ? t.replace(/[\u2066-\u2069]/g, '') : t);
export const L = (en, ar) => (lang === 'ar' && ar != null ? isolate(ar) : en);

const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// '2026-11-12' → '12 Nov 2026' or '12 نوفمبر 2026'
export function dateL(t, withYear = true) {
  if (!t) return '';
  const [y, mo, d] = t.slice(0, 10).split('-').map(Number);
  const month = (lang === 'ar' ? AR_MONTHS : EN_MONTHS)[mo - 1];
  return `${d} ${month}${withYear ? ` ${y}` : ''}`;
}

// Plain Arabic for the case's recurring medical terms. Unknown terms stay as written (often English, as on real papers).
const TERMS = [
  [/^Penicillin allergy$/i, 'حساسية البنسلين'], [/^Focal epilepsy$/i, 'صرع بؤري'], [/^Mild intermittent asthma$/i, 'ربو خفيف متقطّع'],
  [/^Ear infection \(acute otitis media\)$/i, 'التهاب الأذن الوسطى'], [/^Ear infection$/i, 'التهاب الأذن'],
];
const DOSE = [[/twice daily/gi, 'مرتين يومياً'], [/once daily/gi, 'مرة يومياً'], [/three times daily/gi, 'ثلاث مرات يومياً'], [/\(synthetic\)/gi, '(وهمي)'], [/for (\d+) days/gi, 'لمدة $1 أيام']];
export function term(t) {
  if (lang !== 'ar' || !t) return t;
  const hit = TERMS.find(([re]) => re.test(t.trim()));
  if (hit) return hit[1];
  const fact = t.match(/^Allergy: (.+?) · serious reaction in (\d{4})$/i);
  if (fact) return `حساسية من ${fact[1]} · تفاعل شديد عام ${fact[2]}`;
  return t;
}
export function doseL(t) {
  if (lang !== 'ar' || !t) return t;
  return DOSE.reduce((s, [re, ar]) => s.replace(re, ar), t);
}

// a family note in the reader's language when an Arabic version exists (the demo history was written in English)
export const noteText = (o) => (isAr() && o?.data?.text_ar) || o?.data?.text || '';
