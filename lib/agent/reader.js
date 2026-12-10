// READ: a vision model reads an uploaded medical document (photo, scan or PDF pages).
// The model only transcribes what is visible. Everything it returns is normalised and checked here,
// then shown to the parent, who confirms or corrects it before anything enters memory.
import { llmBase, llmKey, llmAvailable } from './llm.js';
import { resolveDrug, findDrugsInText } from './knowledge.js';

export const MODEL_VISION = process.env.LLM_MODEL_VISION || 'qwen/qwen3.8-27b';

const PROMPT = `You read medical documents for a family health record. Transcribe only what is visible on the page.
Do not diagnose, interpret, advise or guess. Never use the file name as content. If something is not visible, leave it empty.
Handwriting: copy the medicine names as written; if a word is unreadable, write it in "unreadable_parts".
If the same page also shows printed text for the same medicines (a pharmacy receipt, label or stamp), use it to spell the handwritten names correctly, and list each medicine only once.
Age: copy it with its unit exactly as printed (for example "4 mo", "7 y"); look closely at handwritten digits.
Return ONLY one JSON object with exactly these fields:
{
 "document_type": "prescription" | "lab_report" | "imaging_report" | "other",
 "patient": { "name": "", "age": "", "sex": "" },
 "document_date": "",
 "issuer": "",
 "medicines": [ { "name": "", "dose": "", "frequency": "", "duration": "", "instructions": "", "instructions_en": "" } ],
 "lab_tests": [ { "test": "", "value": "", "unit": "", "reference_range": "", "flag_on_report": "" } ],
 "imaging": { "modality": "", "body_part": "", "findings": "", "impression": "" },
 "unreadable_parts": ""
}
Rules: "instructions" is copied as written (any language); "instructions_en" is a faithful short English translation.
"reference_range" is copied exactly as printed next to that test. "flag_on_report" is the arrow, H/L or flag printed on the report, else "".
"document_date" as printed. "issuer" is the clinic, lab or hospital name as printed.`;

const str = (v, max = 400) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim().slice(0, max);

// "5–35", "5 - 35", "Up to 32", "< 100", "Less than 100", "> 40" → numeric bounds when the report gives a single interval
export function parseRange(text) {
  const t = str(text).toLowerCase().replace(/,/g, '.');
  let mt = t.match(/^(-?\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(-?\d+(?:\.\d+)?)$/);
  if (mt) return { low: Number(mt[1]), high: Number(mt[2]) };
  mt = t.match(/^(?:up to|upto|less than|below|<|≤|<=)\s*(\d+(?:\.\d+)?)$/);
  if (mt) return { low: null, high: Number(mt[1]) };
  mt = t.match(/^(?:more than|above|greater than|>|≥|>=)\s*(\d+(?:\.\d+)?)$/);
  if (mt) return { low: Number(mt[1]), high: null };
  return null;
}

export function flagOf(text) {
  const t = str(text).toLowerCase();
  if (!t) return null;
  if (/crit|⚠|panic/.test(t)) return /↓|low|\bl\b/.test(t) ? 'critical_low' : /↑|high|\bh\b/.test(t) ? 'critical_high' : 'critical';
  if (/↑|high|\bh\b|abnormal high/.test(t)) return 'high';
  if (/↓|low|\bl\b/.test(t)) return 'low';
  return null;
}

const numberOf = (v) => { const mt = str(v).replace(/,/g, '.').match(/-?\d+(?:\.\d+)?/); return mt ? Number(mt[0]) : null; };

export function normalizeDocument(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const type = ['prescription', 'lab_report', 'imaging_report', 'other'].includes(r.document_type) ? r.document_type : 'other';
  const medicines = (Array.isArray(r.medicines) ? r.medicines : []).slice(0, 12).map((x) => {
    const name = str(x?.name, 120);
    const d = resolveDrug(name) || findDrugsInText(name)[0] || null;
    return { name, dose: str(x?.dose, 120), frequency: str(x?.frequency, 120), duration: str(x?.duration, 120), instructions: str(x?.instructions, 200), instructions_en: str(x?.instructions_en, 200), generic: d?.generic || null, cls: d?.cls || null };
  }).filter((x) => x.name);
  const lab_tests = (Array.isArray(r.lab_tests) ? r.lab_tests : []).slice(0, 40).map((x) => {
    const range_text = str(x?.reference_range, 160);
    const rg = parseRange(range_text);
    return { test: str(x?.test, 120), value_text: str(x?.value, 60), value: numberOf(x?.value), unit: str(x?.unit, 40), range_text, range_low: rg?.low ?? null, range_high: rg?.high ?? null, flag_on_report: str(x?.flag_on_report, 40), flag: flagOf(x?.flag_on_report) };
  }).filter((x) => x.test && x.value_text);
  const im = r.imaging && typeof r.imaging === 'object' ? r.imaging : {};
  const imaging = { modality: str(im.modality, 80), body_part: str(im.body_part, 120), findings: str(im.findings, 1200), impression: str(im.impression, 600) };
  return {
    document_type: type,
    patient: { name: str(r.patient?.name, 120), age: str(r.patient?.age, 40), sex: str(r.patient?.sex, 20) },
    document_date: str(r.document_date, 40), issuer: str(r.issuer, 160),
    medicines, lab_tests,
    imaging: imaging.findings || imaging.impression ? imaging : null,
    unreadable_parts: str(r.unreadable_parts, 300),
  };
}

function jsonFrom(text) {
  const s = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  return JSON.parse(a >= 0 && b > a ? s.slice(a, b + 1) : s);
}

// images: data URLs (jpeg/png/webp). pdfText: optional text layer of a PDF, used as a hint only.
export async function readDocument({ images, pdfText = '' }) {
  const t0 = Date.now();
  if (!llmAvailable()) return { ok: false, error: 'The document reader needs an LLM key on the server.', ms: 0 };
  const content = [{ type: 'text', text: `Read this medical document (${images.length} page${images.length > 1 ? 's' : ''}).${pdfText ? `\nText layer extracted from the PDF (may help with typed parts):\n${pdfText.slice(0, 6000)}` : ''}` }];
  for (const url of images) content.push({ type: 'image_url', image_url: { url } });
  let lastErr = null, usage = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 40000);
    try {
      const r = await fetch(`${llmBase()}/chat/completions`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${llmKey()}` },
        body: JSON.stringify({
          model: MODEL_VISION, temperature: 0, max_completion_tokens: 1800, reasoning_effort: 'none',
          response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: PROMPT }, { role: 'user', content }],
        }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        lastErr = body?.error?.message || `vision request failed (${r.status})`;
        if (r.status === 429) {
          // Rate limit (per-minute token budget). Wait as the provider asks, if it fits in this request's time.
          const wait = Number(r.headers.get('retry-after')) || Number((lastErr.match(/try again in ([\d.]+)s/) || [])[1]) || 10;
          if (attempt === 1 && wait <= 30 && Date.now() - t0 + wait * 1000 < 45000) { await new Promise((res) => setTimeout(res, wait * 1000 + 300)); continue; }
          lastErr = `The AI reader is busy (provider rate limit). Please try again in about ${Math.ceil(wait)} seconds.`;
          break;
        }
        if (r.status === 401 || r.status === 403 || r.status === 413) break;
        continue;
      }
      usage = body.usage ? { prompt: body.usage.prompt_tokens, completion: body.usage.completion_tokens } : null;
      const doc = normalizeDocument(jsonFrom(body?.choices?.[0]?.message?.content));
      const empty = !doc.medicines.length && !doc.lab_tests.length && !doc.imaging;
      return { ok: true, document: doc, empty, model: MODEL_VISION, ms: Date.now() - t0, usage, attempts: attempt };
    } catch (e) {
      lastErr = e.name === 'AbortError' ? 'the reader timed out' : `could not parse the reader's answer (${e.message})`;
    } finally { clearTimeout(timer); }
  }
  return { ok: false, error: lastErr, model: MODEL_VISION, ms: Date.now() - t0, usage };
}
