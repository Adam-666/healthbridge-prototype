// Client helpers: persistence (this browser only), API calls, display helpers.
import { project, openWatch, latestReview, fmtDate, relTime } from '../lib/agent/memory.js';
import { tourOn } from './tour.js';
import { isAr } from './i18n.js';

const KEY = 'healthbridge.session.v1';
const ACCESS = 'healthbridge.access.v1';

// Judge access code: kept in this browser only and sent with every request that uses the AI.
export function getAccess() { try { return localStorage.getItem(ACCESS) || ''; } catch { return ''; } }
export function setAccess(code) { try { code ? localStorage.setItem(ACCESS, code.trim()) : localStorage.removeItem(ACCESS); } catch { /* ignore */ } }
export const authHeaders = () => (getAccess() ? { 'x-access-code': getAccess() } : {});
export class AccessError extends Error { constructor(m) { super(m); this.name = 'AccessError'; } }
async function failOn401(r) {
  if (r.status !== 401) return;
  const b = await r.json().catch(() => ({}));
  setAccess('');
  throw new AccessError(b.error || 'An access code is needed.');
}
export async function accessStatus() {
  try { const r = await fetch('/api/health'); const b = await r.json(); return { required: Boolean(b.accessRequired) }; } catch { return { required: false }; }
}

export function loadSession() {
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); return s && Array.isArray(s.log) ? s : null; } catch { return null; }
}
// Writing the whole file to browser storage takes time; it is done just after the screen updates, not during the tap
let pending = null, timer = null;
const flush = () => { if (!pending) return; const s = pending; pending = null; clearTimeout(timer); timer = null; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage full or blocked: keep in memory */ } };
if (typeof window !== 'undefined') { window.addEventListener('pagehide', flush); window.addEventListener('beforeunload', flush); }
export function saveSession(s) {
  pending = s;
  if (!timer) timer = setTimeout(() => (typeof requestIdleCallback === 'function' ? requestIdleCallback(flush, { timeout: 1500 }) : flush()), 250);
}
export function clearSession() { pending = null; clearTimeout(timer); timer = null; try { localStorage.removeItem(KEY); } catch { /* ignore */ } }

export async function fetchCase() {
  const r = await fetch('/api/setup', { headers: authHeaders() });
  await failOn401(r);
  if (!r.ok) throw new Error(`Case setup failed (${r.status})`);
  return (await r.json()).log;
}

// Streams one real agent cycle. onEvent gets every execution event as it happens.
export async function runCycle(log, input, onEvent) {
  const r = await fetch('/api/cycle', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ log, input: isAr() ? { ...input, lang: 'ar' } : input, fast: tourOn.get() }) });
  await failOn401(r);
  if (r.status === 400) { const b = await r.json().catch(() => ({})); throw new Error(b.error || 'The request was refused.'); }
  if (!r.ok || !r.body) throw new Error(`Agent run failed (${r.status})`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '', created = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      const ev = JSON.parse(line);
      if (ev.type === 'commit') created = ev.created;
      else if (ev.type === 'error') throw new Error(ev.message);
      else onEvent(ev);
    }
  }
  if (!created) throw new Error('The run ended before it finished. Nothing was saved.');
  return created;
}

export const runTime = (ms) => (ms < 1000 ? `+${Math.round(ms)} ms` : `+${(ms / 1000).toFixed(1)} s`);

export const storyNow = (log) => log.reduce((mx, e) => (e.t > mx ? e.t : mx), '2026-12-09T10:00');
export const addMinutes = (t, n) => { const d = new Date(t + ':00Z'); d.setUTCMinutes(d.getUTCMinutes() + n); return d.toISOString().slice(0, 16); };

export const PROV = { document: 'Document-derived', parent: 'Parent-provided', clinician: 'Clinician-recorded', ai: 'AI-generated' };
export function provText(e) {
  const c = e.provenance?.chain || [];
  if (c.length > 1) return c.join(' · ');
  return PROV[e.provenance?.source] || '';
}

export function titleOf(e) {
  const d = e.data;
  switch (e.kind) {
    case 'lab_result': return `${d.quarantined ? '[set aside] ' : ''}${d.test_as_written || d.test} ${d.value_text ?? d.value} ${d.unit} · report range ${d.range_text || `${d.range_low}–${d.range_high}`}`;
    case 'prescription': return `${d.quarantined ? '[set aside] ' : ''}Prescription: ${d.extracted?.generic || d.extracted?.medicine || 'medicine'}${d.extracted?.dose ? ` · ${d.extracted.dose}` : ''}`;
    case 'imaging': return `${d.quarantined ? '[set aside] ' : ''}${d.title}${d.impression ? ` · “${d.impression.slice(0, 90)}”` : ''}`;
    case 'document': return `Uploaded ${({ prescription: 'prescription', lab_report: 'lab report', imaging_report: 'imaging report' })[d.document?.document_type] || 'document'}${d.file_name ? `: ${d.file_name}` : ''}`;
    case 'observation': return `“${(isAr() && d.text_ar) || d.text}”`;
    case 'finding_version': return d.statement;
    case 'review': return `Doctor’s decision: ${({ accept: 'accepted the alert', dismiss: 'rejected the alert', review_later: 'review later', need_info: 'asked for more information' })[d.action] || d.action}${d.remove_allergy ? ' and removed the allergy' : ''} · “${d.reason}”`;
    case 'allergy_removed': return `${(d.titles || []).join(', ')} removed by the doctor · evidence: ${d.evidence}`;
    default: return d.title || e.kind;
  }
}

export function factStatus(e) {
  if (e.kind === 'observation') return isAr() ? 'أبلغ عنه الأهل' : 'Reported';
  if (e.kind === 'clinical_fact') return isAr() ? 'مؤكد' : 'Confirmed';
  if (e.data.quarantined) return isAr() ? 'موضوع جانباً · الهوية غير مؤكدة' : 'Set aside · identity unconfirmed';
  return e.data.status || (isAr() ? 'موثّق' : 'Documented');
}

export const PLAIN_STATUS_EXTRA = { 'Needs clinician review': 'needs the doctor’s review', 'Awaiting a doctor’s review': 'waiting for a doctor’s review · a reminder', 'Updated · the family says a doctor reviewed it, for the doctor to confirm': 'the family says a doctor reviewed it · for the doctor to confirm', 'Corrected by parent': 'corrected by the family · waiting for the doctor', 'Improving per parent': 'improving per the family · contact the doctor today' };
const PLAIN_STATUS = { Strengthened: 'strong evidence', Potential: 'possible', 'Needs clinician': 'needs a doctor', Accepted: 'accepted', Dismissed: 'rejected', 'Review later': 'for later review', 'Awaiting information': 'waiting for an answer', 'Potential inconsistency': 'possible inconsistency', 'Closed · allergy removed by the doctor': 'closed: allergy removed by the doctor', 'Needs clinician review now': 'needs a doctor now', Weakened: 'weaker evidence' };
const PLAIN_STATUS_AR = { 'Awaiting a doctor’s review': 'بانتظار مراجعة الطبيب · تذكير', 'Updated · the family says a doctor reviewed it, for the doctor to confirm': 'الأهل يقولون إن طبيباً راجعها · ينتظر تأكيد الطبيب', 'Updated · newer result found, for the doctor to confirm': 'تحدّث: وصلت نتيجة أحدث · ينتظر تأكيد الطبيب', 'Updated · newer record found, for the doctor to confirm': 'تحدّث: وصل سجل أحدث · ينتظر تأكيد الطبيب', 'Needs clinician review': 'يحتاج مراجعة الطبيب', 'Corrected by parent': 'صحّحه الأهل · ينتظر الطبيب', 'Improving per parent': 'يتحسن حسب الأهل · تواصلوا مع الطبيب اليوم', Strengthened: 'أدلة قوية', Potential: 'محتمل', 'Needs clinician': 'يحتاج الطبيب', Accepted: 'قبله الطبيب', Dismissed: 'رفضه الطبيب', 'Review later': 'للمراجعة لاحقاً', 'Awaiting information': 'في انتظار إجابة', 'Potential inconsistency': 'تعارض محتمل', 'Closed · allergy removed by the doctor': 'أُغلق: أزال الطبيب الحساسية', 'Needs clinician review now': 'يحتاج الطبيب الآن', Weakened: 'أدلة أضعف', 'Resolved – causality unconfirmed': 'انتهى · السبب غير مؤكد' };
export const plainStatus = (s) => (isAr() ? PLAIN_STATUS_AR[s] : null) || PLAIN_STATUS_EXTRA[s] || PLAIN_STATUS[s] || s;
export function displayStatus(m, fid) {
  const f = m.findings[fid];
  const r = latestReview(m, fid);
  if (r && r.t >= f.latest.t) return { accept: 'Accepted', dismiss: 'Dismissed', review_later: 'Review later', need_info: 'Awaiting information' }[r.data.action];
  return f.latest.data.status;
}

export function statusClass(s) {
  if (/^Awaiting a doctor/.test(s)) return 'potential'; // a calm reminder, still open
  if (/Strengthened|Needs clinician/.test(s)) return 'strong';
  if (/Weakened|Resolved|Accepted/.test(s)) return 'weak';
  if (/Dismissed|Review later|Awaiting|Closed/.test(s)) return 'done';
  return 'potential';
}

export { project, openWatch, fmtDate, relTime };

// Prescribed vs actually taken: a medicine from a prescription or report counts as "started" only when the family says so.
// 'given' · 'not_started' (the family said it was not started) · 'unconfirmed' (recent prescription, no word yet) · 'long_term'
const GAVE = /(أعطي|اعطي|أعطا|اعطا|اديت|ادّيت|اديناه|بدأ|بدا|ياخد|يأخذ|بياخد|أخذ|اخذ|خد|gave|given|giving|started|taking|takes|took)/i;
const NOT = /(لم|لسه|لسا|ما |مش|مابدأ|ما بدأ|not yet|haven.?t|has not|didn.?t|not started|لم أبدأ|لم نبدأ|لم أعطه)/i;
export function medStatus(m, g, now) {
  const med = m.meds[g]; if (!med?.start) return 'long_term';
  if (med.start.kind !== 'prescription') return 'long_term';
  const notes = m.observations.filter((o) => o.t >= med.since && (o.data.extracted?.medicines || []).some((x) => x.generic === g));
  const last = notes[notes.length - 1];
  if (last && NOT.test(last.data.text || '') && /(بدأ|بدا|أعط|اعط|start|give|given|اد)/i.test(last.data.text || '')) return 'not_started';
  if (notes.some((o) => GAVE.test(o.data.text || '') && !NOT.test(o.data.text || ''))) return 'given';
  const days = (new Date(String(now).slice(0, 10)) - new Date(String(med.since).slice(0, 10))) / 86400000;
  return days <= 30 ? 'unconfirmed' : 'long_term';
}
export const MED_STATUS = { given: ['started · confirmed by the family', 'بدأه · أكّده الأهل'], not_started: ['prescribed · not started yet', 'موصوف · لم يبدأ بعد'], unconfirmed: ['prescribed · start not confirmed', 'موصوف · لم يتأكد بدؤه'] };
