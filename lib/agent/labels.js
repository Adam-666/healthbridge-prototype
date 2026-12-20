// External evidence tool: official drug labels (FDA Structured Product Labeling) via the openFDA drug label API.
// The same label is shown to people on DailyMed (US National Library of Medicine) through its set id.
// The tool only RETRIEVES and QUOTES label text. It never concludes that a medicine caused a symptom,
// and "not found" never means "safe" or "unrelated".
import { drugInfo, LABEL_TERMS, labelNames } from './knowledge.js';

const API = 'https://api.fda.gov/drug/label.json';
const SECTIONS = [
  ['boxed_warning', 'Boxed warning'],
  ['contraindications', 'Contraindications'],
  ['warnings_and_cautions', 'Warnings and precautions'],
  ['warnings', 'Warnings'],
  ['adverse_reactions', 'Adverse reactions'],
];
const cache = new Map();
// dated copy of the labels saved at build time (scripts/snapshot-labels.mjs), used only when openFDA cannot be reached
import { readFileSync } from 'node:fs';
let SNAP = null;
export function snapshotInfo() { try { SNAP = SNAP || JSON.parse(readFileSync(new URL('./label-snapshot.json', import.meta.url), 'utf8')); } catch { SNAP = { fetched: null, labels: {} }; } return { fetched: SNAP.fetched, medicines: Object.keys(SNAP.labels || {}).length }; }
function fromSnapshot(name) { snapshotInfo(); const recs = SNAP.labels?.[name]; return recs?.length ? { ok: true, records: recs, snapshot: SNAP.fetched } : null; }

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
    if (!r.ok) return fromSnapshot(name) || { ok: false, error: `openFDA HTTP ${r.status}${r.status === 429 ? ' (rate limit)' : ''}` };
    const body = await r.json();
    const v = { ok: true, records: body.results || [] };
    cache.set(name, v);
    return v;
  } catch (e) {
    return fromSnapshot(name) || { ok: false, error: e.name === 'AbortError' ? 'openFDA did not answer in 7 s' : `openFDA unreachable: ${String(e.message || e).slice(0, 80)}` };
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

// A medicine name in English letters that is not in the built-in list: look it up by brand or generic name in the official US label database.
const CLASS_OF = [[/penicillin/i, 'penicillin'], [/cephalosporin/i, 'cephalosporin'], [/macrolide/i, 'macrolide'], [/anti-?epileptic|anticonvulsant/i, 'antiseizure'], [/nonsteroidal anti-inflammatory/i, 'nsaid']];
export async function lookupName(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!/^[a-z][a-z \-]{2,40}$/.test(n)) return { ok: true, found: false };
  const key = process.env.OPENFDA_API_KEY;
  const q = `openfda.brand_name:"${n}"+openfda.generic_name:"${n}"`;
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const r = await fetch(`${API}?search=${encodeURIComponent(q).replace(/%2B/g, '+')}&limit=3${key ? `&api_key=${encodeURIComponent(key)}` : ''}`, { signal: ctrl.signal });
    if (r.status === 404) return { ok: true, found: false };
    if (!r.ok) return { ok: false, found: false, error: `openFDA HTTP ${r.status}` };
    const rec = ((await r.json()).results || [])[0];
    const g = rec?.openfda?.generic_name?.[0];
    if (!g) return { ok: true, found: false };
    const classes = rec.openfda.pharm_class_epc || [];
    const cls = (CLASS_OF.find(([re]) => classes.some((c) => re.test(c))) || [])[1] || null;
    return { ok: true, found: true, generic: g.toLowerCase().replace(/\s+/g, ' ').slice(0, 60), brand: rec.openfda.brand_name?.[0] || null, cls, classes: classes.slice(0, 3) };
  } catch (e) {
    return { ok: false, found: false, error: 'openFDA unreachable' };
  } finally { clearTimeout(timer); }
}

// Interaction evidence between two medicines, from their official labels (each label searched for the other's names).
// Quotes only: "not found" never means the combination is safe.
const IX_SECTIONS = [['drug_interactions', 'Drug interactions'], ['boxed_warning', 'Boxed warning'], ['warnings_and_cautions', 'Warnings and precautions'], ['warnings', 'Warnings'], ['precautions', 'Precautions'], ['contraindications', 'Contraindications']];
function ixQuote(record, names) {
  for (const [field, title] of IX_SECTIONS) {
    const text = (record[field] || []).join(' ').replace(/\s+/g, ' ');
    if (!text) continue;
    for (const nm of names) {
      const re = new RegExp(`\\b${esc(nm)}`, 'i');
      const parts = text.split(/(?<=[.;])\s+(?=[A-Z(•])/);
      const sent = parts.filter((x) => re.test(x)).sort((a, b) => a.length - b.length)[0];
      if (!sent) continue;
      // the next sentence often says what the interaction does (e.g. "…resulting in lower levels"), so it is kept with it
      const nxt = parts[parts.indexOf(sent) + 1];
      let q = (nxt && sent.length + nxt.length < 420 && !/^\d+(\.\d+)*\s/.test(nxt) ? `${sent} ${nxt}` : sent).trim();
      if (q.length > 320) { const i = q.search(re); const a = Math.max(0, i - 120); q = `${a ? '…' : ''}${q.slice(a, a + 300)}…`; }
      return { section: title, name: nm, text: q };
    }
  }
  return null;
}
// fetch several labels at once (in parallel) so a screening of many pairs does not wait for each label in turn
export async function prefetchLabels(generics) {
  await Promise.all([...new Set(generics)].map((g) => drugInfo(g)?.fda).filter(Boolean).map((n) => fetchLabel(n).catch(() => null)));
}
export async function interactionCheck(a, b) {
  const out = { a, b, ok: true, found: false, quotes: [], source: 'FDA drug labels (openFDA)', sections_searched: IX_SECTIONS.map((x) => x[1]), from_snapshot: null };
  for (const [x, y] of [[a, b], [b, a]]) {
    const info = drugInfo(x); if (!info?.fda) continue;
    const res = await fetchLabel(info.fda);
    if (!res.ok) { out.ok = false; out.error = res.error; continue; }
    if (res.snapshot) out.from_snapshot = res.snapshot;
    const rec = pickRecord(res.records); if (!rec) continue;
    const q = ixQuote(rec, labelNames(y));
    const setId = rec.set_id || rec.openfda?.spl_set_id?.[0] || null;
    if (q) out.quotes.push({ label: x, mentions: y, ...q, dailymed: setId ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${setId}` : null });
  }
  out.found = out.quotes.length > 0;
  return out;
}
