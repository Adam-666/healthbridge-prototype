import { useMemo, useState } from 'react';
import { Modal } from './Dialogs.jsx';
import { fhirBundle, fhirCounts } from '../fhir.js';
import { fmtDate, runTime } from '../client.js';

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
    <Modal title="Interoperability · FHIR R4 export" onClose={onClose} narrow={false}>
      <div className="small"><b>What is FHIR?</b> Fast Healthcare Interoperability Resources: the international standard (by HL7) that hospitals, clinics and national health exchanges use to share medical data between different systems.</div>
      <div className="small">The confirmed clinical data in Youssef’s memory, exported as a standard <b>HL7 FHIR R4</b> Bundle that other health systems can read. Each resource keeps its provenance chain. <b>AI findings are not exported</b> as clinical data: they stay suggestions until a clinician confirms them.</div>
      <div className="chips">{Object.entries(counts).map(([k, v]) => <span key={k} className="chip">{k} · {v}</span>)}</div>
      <div className="small muted">Designed for the UAE health-data exchanges (Dubai’s NABIDH, which accepts HL7 and FHIR R4). Connecting to a live exchange requires licensing and is on the roadmap; this prototype exports a file and does not send data anywhere.</div>
      <pre className="fhirpre">{text.slice(0, 6000)}{text.length > 6000 ? '\n…' : ''}</pre>
      <div style={{ display: 'flex', gap: 8 }}><button className="btn primary" onClick={download}>Download FHIR bundle (.json)</button><button className="btn" onClick={onClose}>Close</button></div>
    </Modal>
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
      {!runs.length && <div className="small">No live cycles yet. Upload a document or write a note.</div>}
      {runs.map((r) => {
        const d = r.data, trig = byId[d.trigger];
        return (
          <div key={r.id} className="logrun">
            <button className="logh" onClick={() => setOpen(open === r.id ? null : r.id)}>
              <span className="mono">#{d.cycle}</span>
              <span style={{ flex: 1, textAlign: 'left' }}>{trig?.provenance?.label || trig?.kind} · {d.understood}</span>
              <span className="xs muted">demo date {fmtDate(r.t)} {r.t.slice(11, 16)} · recorded {new Date(r.recorded_at).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}</span>
            </button>
            {open === r.id && (
              <div className="logb">
                <div className="xs muted">Plan: {d.plan.map((p) => `${p.label} [${p.status}${p.origin ? `, ${{ mandatory: 'required', ai: 'AI-chosen', triggered: 'triggered', fallback: 'fallback' }[p.origin]}` : p.source === 'ai' ? ', AI-added' : ''}]`).join(' → ')}</div>
                {d.activity.map((a, i) => <div key={i} className="logline"><span className="mono xs">{runTime(a.t_ms)}</span> <span className="mono xs muted">{a.tool}</span> {a.text}</div>)}
                <div className="xs muted">Findings: {d.findings.join(', ') || 'none'} · next-action changes: {d.watch_changes.length} · model calls: {d.stats.llm_calls} ({d.stats.llm_failed} fell back) · tokens {d.stats.tokens} · {(d.stats.duration_ms / 1000).toFixed(1)} s</div>
              </div>
            )}
          </div>
        );
      })}
    </Modal>
  );
}
