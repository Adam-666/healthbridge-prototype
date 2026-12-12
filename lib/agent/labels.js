// External evidence tool: official drug labels (FDA Structured Product Labeling) via the openFDA drug label API.
// The same label is shown to people on DailyMed (US National Library of Medicine) through its set id.
// The tool only RETRIEVES and QUOTES label text. It never concludes that a medicine caused a symptom,
// and "not found" never means "safe" or "unrelated".
import { drugInfo, LABEL_TERMS } from './knowledge.js';

const API = 'https://api.fda.gov/drug/label.json';
const SECTIONS = [
  ['boxed_warning', 'Boxed warning'],
  ['contraindications', 'Contraindications'],
  ['warnings_and_cautions', 'Warnings and precautions'],
  ['warnings', 'Warnings'],
  ['adverse_reactions', 'Adverse reactions'],
];
const cache = new Map();

const ymd = (s) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function termsFor(symptoms = [], extra = []) {
  const out = [];
  for (const s of symptoms) for (const t of LABEL_TERMS[s] || []) out.push(t);
  for (const t of extra) {
    const c = String(t || '').toLowerCase().trim();
    if (/^[a-z][a-z \-]{2,29}$/.test(c)) out.push(c);
  }
  return [...new Set(out)].slice(0, 10);
}

async function fetchLabel(name) {
  if (cache.has(name)) return { ...cache.get(name), cached: true };
  const key = process.env.OPENFDA_API_KEY;
  const url = `${API}?search=${encodeURIComponent(`openfda.generic_name:"${name}"`)}&limit=5${key ? `&api_key=${encodeURIComponent(key)}` : ''}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (r.status === 404) { const v = { ok: true, records: [] }; cache.set(name, v); return v; }
    if (!r.ok) return { ok: false, error: `openFDA HTTP ${r.status}${r.status === 429 ? ' (rate limit)' : ''}` };
    const body = await r.json();
    const v = { ok: true, records: body.results || [] };
    cache.set(name, v);
    return v;
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'openFDA did not answer in 7 s' : `openFDA unreachable: ${String(e.message || e).slice(0, 80)}` };
  } finally {
    clearTimeout(timer);
  }
}

function pickRecord(records) {
  // prefer a full prescription label (has an adverse reactions section), then the newest
  const score = (r) => (r.adverse_reactions ? 2 : 0) + (r.warnings_and_cautions || r.warnings ? 1 : 0);
  return [...records].sort((a, b) => score(b) - score(a) || String(b.effective_time).localeCompare(String(a.effective_time)))[0] || null;
}

function quotes(record, terms) {
  const out = [];
  for (const [field, title] of SECTIONS) {
    const text = (record[field] || []).join(' ').replace(/\s+/g, ' ');
    if (!text) continue;
    const sentences = text.split(/(?<=[.;])\s+(?=[A-Z(•])/);
    for (const t of terms) {
      const re = new RegExp(`\\b${esc(t)}`, 'i');
      // prefer a plain sentence over a list of cross-references
      const cands = sentences.filter((s) => re.test(s) && !out.some((o) => o.text === s.trim()));
      const hit = cands.sort((a, b) => (/\[see /.test(a) ? 1 : 0) - (/\[see /.test(b) ? 1 : 0) || a.length - b.length)[0];
      if (!hit) continue;
      let q = hit.trim().replace(/^\d+(?:\.\d+)*\s+[A-Z][A-Z &,\-]{3,}\s+(?:\d+(?:\.\d+)*\s+)?/, '');
      if (q.length > 300) {
        const i = q.search(re);
        let a = Math.max(0, i - 60);
        if (a > 0) { const sp = q.indexOf(' ', a); a = sp > 0 && sp < i ? sp + 1 : a; }
        let e = Math.min(q.length, i + 200);
        const sp2 = q.lastIndexOf(' ', e); if (sp2 > i) e = sp2;
        q = `${a > 0 ? '…' : ''}${q.slice(a, e)}${e < q.length ? '…' : ''}`;
      }
      out.push({ section: title, term: t, text: q });
      break; // one quote per section is enough for a reviewer
    }
    if (out.length >= 3) break;
  }
  return out;
}

// Returns a plain object the cycle stores in the run record and shows under "Possible links to review".
export async function searchLabel({ generic, terms }) {
  const t0 = Date.now();
  const info = drugInfo(generic);
  const searched = SECTIONS.map((s) => s[1]);
  const base = { drug: generic, terms, source: 'FDA drug label (openFDA)', searched_sections: searched };
  if (!info?.fda) return { ...base, ok: false, found: false, error: 'medicine not identified, so no label could be searched', ms: 0 };
  const res = await fetchLabel(info.fda);
  if (!res.ok) return { ...base, ok: false, found: false, error: res.error, ms: Date.now() - t0 };
  const rec = pickRecord(res.records);
  if (!rec) return { ...base, ok: true, found: false, error: `no label found for “${info.fda}”`, ms: Date.now() - t0 };
  const setId = rec.set_id || rec.openfda?.spl_set_id?.[0] || null;
  const matches = quotes(rec, terms);
  return {
    ...base, ok: true, found: matches.length > 0, matches,
    label: {
      title: [rec.openfda?.brand_name?.[0], rec.openfda?.generic_name?.[0]].filter(Boolean).join(' · ') || info.fda,
      manufacturer: rec.openfda?.manufacturer_name?.[0] || null,
      effective: ymd(rec.effective_time),
      set_id: setId,
    },
    links: {
      dailymed: setId ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${setId}` : null,
      openfda: `${API}?search=${encodeURIComponent(`set_id:"${setId}"`)}`,
    },
    ms: Date.now() - t0, cached: Boolean(res.cached),
  };
}
