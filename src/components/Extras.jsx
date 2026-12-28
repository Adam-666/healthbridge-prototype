import { useMemo, useState } from 'react';
import { Modal } from './Dialogs.jsx';
import { fhirBundle, fhirCounts } from '../fhir.js';
import { fmtDate, runTime } from '../client.js';
import { L } from '../i18n.js';

export function FhirDialog({ m, onClose }) {
  const b = useMemo(() => fhirBundle(m), [m]);
  const counts = fhirCounts(b);
  const text = JSON.stringify(b, null, 2);
  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/fhir+json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'healthbridge-youssef-fhir-r4.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <Modal title={L('Healthcare interoperability · FHIR R4 export', 'التكامل مع الأنظمة الصحية · تصدير FHIR R4')} onClose={onClose} narrow={false}>
      <div className="small">{L('Exports Youssef’s confirmed information in HL7 FHIR R4, the international standard hospitals and health exchanges use, so another compatible system can read it without retyping.', 'يصدّر معلومات يوسف المؤكَّدة بصيغة HL7 FHIR R4، وهي المعيار الدولي الذي تستخدمه المستشفيات ومنصات تبادل البيانات الصحية، فيقرؤها أي نظام متوافق دون إعادة إدخالها.')}</div>
      <ul className="fhirok">
        {[['Patient', L('Patient information', 'بيانات المريض')], ['Condition', L('Medical conditions', 'الحالات المرضية')], ['MedicationStatement', L('Medicines', 'الأدوية')], ['AllergyIntolerance', L('Allergies', 'الحساسية')], ['Observation', L('Results and parent observations', 'النتائج وملاحظات الأهل')]].map(([k, t]) => <li key={k}>✅ {t} <span className="muted">· {counts[k] || 0}</span></li>)}
      </ul>
      <div className="small"><b>{L('AI findings are not exported as clinical data', 'لا تُصدَّر اكتشافات الذكاء الاصطناعي كبيانات سريرية')}</b>{L(': they stay suggestions until a clinician confirms them. Each item keeps where it came from.', '؛ تبقى اقتراحات حتى يؤكدها الطبيب، وكل معلومة تحتفظ بمصدرها.')}</div>
      <div className="small muted">{L('Structure check: an automated test validates this export against the FHIR data models (fhir.resources library). This is not an official HL7 validation or certification.', 'فحص البنية: اختبار آلي يتحقق من الملف مقابل نماذج بيانات FHIR (مكتبة fhir.resources). وهذا ليس اعتماداً رسمياً من HL7.')}</div>
      <div className="small muted">{L('Prototype export only: no live connection to a health exchange. Dubai’s NABIDH accepts HL7 and FHIR; connecting to it needs licensing and is on the roadmap.', 'تصدير ملف فقط في هذا النموذج الأولي، ولا يوجد اتصال مباشر بأي منصة. منصة نابض (NABIDH) في دبي تقبل HL7 وFHIR، والاتصال بها يحتاج ترخيصاً وهو في خطة التطوير.')}</div>
      <details className="fhirjson"><summary>{L('View the technical file (JSON)', 'عرض الملف التقني (JSON)')}</summary>
        <pre className="fhirpre" dir="ltr">{text.slice(0, 6000)}{text.length > 6000 ? '\n…' : ''}</pre>
      </details>
      <div style={{ display: 'flex', gap: 8 }}><button className="btn primary" onClick={download}>{L('Download FHIR R4 file (.json)', 'تنزيل ملف FHIR R4 (.json)')}</button><button className="btn" onClick={onClose}>{L('Close', 'إغلاق')}</button></div>
    </Modal>
  );
}

// measured, not estimated: tokens and time of the cycles run in this browser, priced at a stated list price
const PRICE = { in: 0.33, out: 0.71, label: 'Groq gpt-oss-120b list price per 1M tokens as reported for Dec 2026 (check groq.com/pricing)' };
function CostBox({ runs }) {
  const ok = runs.filter((r) => r.data.stats?.tokens_in != null && r.data.agent?.ok !== false && (r.data.stats.tokens || 0) > 0);
  if (!ok.length) return null;
  const avg = (f) => ok.reduce((a, r) => a + f(r), 0) / ok.length;
  const tin = avg((r) => r.data.stats.tokens_in || 0), tout = avg((r) => r.data.stats.tokens_out || 0), sec = avg((r) => (r.data.stats.duration_ms || 0) / 1000);
  const usd = (tin * PRICE.in + tout * PRICE.out) / 1e6;
  return (
    <div className="costbox small">
      <b>{L('Measured in this browser', 'مقيس في هذا المتصفح')}</b> · {L(`${ok.length} cycles with AI`, `${ok.length} دورات استخدمت الذكاء الاصطناعي`)} · {L('average', 'المتوسط')}: {Math.round(tin).toLocaleString('en')} {L('input tokens', 'توكن دخل')} + {Math.round(tout).toLocaleString('en')} {L('output tokens', 'توكن خرج')} · {sec.toFixed(1)} s · ≈ ${usd.toFixed(4)} {L('per cycle', 'للدورة')}
      <div className="xs muted">{PRICE.label}. {L('Free tiers were used in the prototype; this is what the same work would cost on paid usage.', 'استُخدمت الحصص المجانية في النموذج؛ هذا ما يكلّفه العمل نفسه بالاستخدام المدفوع.')}</div>
    </div>
  );
}

// a short name beside the alert number (F2 · medicine effect), so the log reads without opening each alert
const ALERT_NAME = { allergy_conflict: ['allergy conflict', 'تعارض مع الحساسية'], med_effect_pattern: ['possible medicine effect', 'أثر محتمل لدواء'], follow_up_missing: ['follow-up', 'متابعة'], pending_review: ['result awaiting review', 'نتيجة تنتظر المراجعة'], open_concern: ['open concern', 'أمر مفتوح'], duplicate_medicine: ['duplicate medicine', 'دواء مكرر'], drug_interaction: ['drug interaction', 'تداخل دوائي'], med_omission: ['medicine missing from a new list', 'دواء غائب عن قائمة جديدة'], inconsistency: ['records disagree', 'سجلّان مختلفان'], possible_reaction: ['possible reaction', 'تفاعل محتمل'], lab_out_of_range: ['result outside range', 'نتيجة خارج المدى'] };
const alertName = (d) => (ALERT_NAME[d.type] ? L(...ALERT_NAME[d.type]) : String(d.type || '').replace(/_/g, ' '));

// one plain answer per cycle: what came in, what the agent did, what it used, what changed, what happens next
function RunSummary({ r, log, trig }) {
  const d = r.data;
  const versions = log.filter((e) => e.kind === 'finding_version' && e.data.cycle === d.cycle);
  const created = versions.filter((v) => v.data.version === 1), updated = versions.filter((v) => v.data.version > 1);
  const done = (d.plan || []).filter((p) => p.status === 'done');
  const used = new Set((d.activity || []).flatMap((a) => a.retrieved || []));
  const ch = d.watch_changes || [];
  const short = (t) => String(t || '').replace(/\s*\(.*$/, ''); // shown whole: a cut question reads as broken
  return (
    <table className="runsum"><tbody>
      <tr><th>{L('What came in', 'ما الذي وصل')}</th><td>{trig?.provenance?.label || trig?.kind}{trig?.data?.text ? <> · <span dir="auto">“{String(trig.data.text).slice(0, 80)}”</span></> : null}</td></tr>
      <tr><th>{L('What it did', 'ماذا فعل')}</th><td>{L(`${done.length} steps`, `${done.length} خطوات`)}: {done.slice(0, 4).map((p) => p.label).join(' · ')}{done.length > 4 ? ' …' : ''}{d.agent?.ok ? L(' · AI read the message (checked by code)', ' · قرأ الذكاء الاصطناعي الرسالة (وتحقق منها الكود)') : ''}</td></tr>
      <tr><th>{L('What it used', 'ما الذي استخدمه')}</th><td>{used.size ? L(`${used.size} records from his file`, `${used.size} سجلات من ملفه`) : L('his file', 'ملفه')}{(d.external || []).length ? L(' · official drug labels', ' · نشرات الأدوية الرسمية') : ''}</td></tr>
      <tr><th>{L('What changed', 'ما الذي تغيّر')}</th><td>{!created.length && !updated.length && !ch.length ? L('Nothing new: saved in his file', 'لا جديد: حُفظ في ملفه') : <>
        {created.map((v) => <div key={v.id}>➕ {L('New alert', 'تنبيه جديد')} {v.data.finding} · {alertName(v.data)}: {short(v.data.statement)}</div>)}
        {updated.map((v) => <div key={v.id}>🔁 {L('Alert updated', 'تحديث تنبيه')} {v.data.finding} · {alertName(v.data)} → {v.data.status}</div>)}
        {ch.map((c, i) => <div key={i}>{c.op === 'close' ? '✓' : c.op === 'open' ? '➕' : '✎'} {L({ close: 'Next step closed (completed, or no longer needed)', open: 'New next step', update: 'Next step changed' }[c.op], { close: 'أُغلقت خطوة تالية (أُنجزت، أو لم تعد لازمة)', open: 'خطوة تالية جديدة', update: 'تغيّرت خطوة تالية' }[c.op])}: {short(c.text)}</div>)}</>}</td></tr>
      <tr><th>{L('What happens next', 'ما الخطوة التالية')}</th><td>{created.length || updated.length ? L('Waiting for the doctor’s decision on the doctor screen.', 'ينتظر قرار الطبيب في شاشة الطبيب.') : L('Nothing waits for the doctor from this step.', 'لا شيء ينتظر الطبيب من هذه الخطوة.')}</td></tr>
    </tbody></table>
  );
}

export function ExecutionLog({ log, onClose }) {
  const runs = log.filter((e) => e.kind === 'run' && e.data.mode === 'live').sort((a, b) => b.seq - a.seq);
  const setup = log.filter((e) => e.kind === 'run' && e.data.mode !== 'live').length;
  const byId = Object.fromEntries(log.map((e) => [e.id, e]));
  const [open, setOpen] = useState(runs[0]?.id || null);
  return (
    <Modal title="Agent execution log · audit trail" onClose={onClose} narrow={false}>
      <div className="small muted">Every agent cycle is stored in the memory with its plan, each real execution step and its run time, the model calls and what changed. {setup} earlier cycles were run when the case history was loaded.</div>
      <CostBox runs={runs} />
      {!runs.length && <div className="small">No live cycles yet. Upload a document or write a note.</div>}
      {runs.map((r) => {
        const d = r.data, trig = byId[d.trigger];
        return (
          <div key={r.id} className="logrun">
            <button className="logh" onClick={() => setOpen(open === r.id ? null : r.id)}>
              <span className="mono">#{d.cycle}</span>
              <span style={{ flex: 1, textAlign: 'left' }}>{trig?.provenance?.label || trig?.kind} · {d.understood}</span>
              <span className="xs muted">{L('Story date (demo)', 'تاريخ القصة (تجريبي)')} {fmtDate(r.t)} {r.t.slice(11, 16)} · {L('actually run', 'وقت التشغيل الفعلي')} {new Date(r.recorded_at).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}</span>
            </button>
            {open === r.id && (
              <div className="logb">
                <RunSummary r={r} log={log} trig={trig} />
                <details className="logtech"><summary>{L('View the technical trace', 'عرض التفاصيل التقنية')}</summary>
                <div className="xs muted">Plan: {d.plan.map((p) => `${p.label} [${p.status}${p.origin ? `, ${{ mandatory: 'required', ai: 'AI-chosen', triggered: 'triggered', fallback: 'fallback' }[p.origin]}` : p.source === 'ai' ? ', AI-added' : ''}]`).join(' → ')}</div>
                {d.activity.map((a, i) => <div key={i} className="logline"><span className="mono xs">{runTime(a.t_ms)}</span> <span className="mono xs muted">{a.tool}</span> {a.text}</div>)}
                <div className="xs muted">Findings created or updated: {d.findings.join(', ') || 'none'} · next-action changes: {d.watch_changes.length} · model calls: {d.stats.llm_calls} ({d.stats.llm_failed} fell back) · tokens {d.stats.tokens} · {(d.stats.duration_ms / 1000).toFixed(1)} s</div>
                </details>
              </div>
            )}
          </div>
        );
      })}
    </Modal>
  );
}
