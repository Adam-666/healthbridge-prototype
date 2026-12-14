import { useState } from 'react';
import { displayStatus, plainStatus } from '../client.js';

export function Modal({ title, onClose, children, narrow = true }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className={`modal${narrow ? ' narrow' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="mh"><h2 style={{ fontSize: 18 }}>{title}</h2><div style={{ flex: 1 }} /><button className="btn sm" aria-label="Close" onClick={onClose}>×</button></div>
        <div className="mb">{children}</div>
      </div>
    </div>
  );
}

const ACTIONS = [
  ['accept', 'Accept the alert', 'Agree with what the agent found'],
  ['dismiss', 'Reject the alert', 'Closed, kept in the history'],
  ['review_later', 'Review later', 'Stays open'],
  ['need_info', 'Need more information', 'The agent asks the parent first'],
];
const REASONS = { accept: 'Consistent with evidence.', dismiss: 'Contradicted by newer evidence.', review_later: 'Awaiting lab results.', need_info: 'Missing information decides the next step.' };

export function ReviewDialog({ m, fid, preset = {}, onSubmit, onClose, busy }) {
  const f = m.findings[fid];
  const v = f.latest.data;
  const [action, setAction] = useState(preset.action || 'accept');
  const [reason, setReason] = useState(preset.reason || '');
  const [question, setQuestion] = useState(preset.question || '');
  const [ask, setAsk] = useState('parent');
  const [fact, setFact] = useState(preset.record_fact ?? false);
  const [err, setErr] = useState(null);
  const canFact = v.type === 'allergy_conflict' && v.status === 'Strengthened';
  // a records-disagree alert about an allergy: the doctor may remove the allergy, with written evidence
  const rmCls = v.type === 'inconsistency' && /^allergy:[^:]+$/.test(v.key || '') ? v.key.split(':')[1] : null;
  const rmAllergy = rmCls ? m.allergies.find((a) => a.data.cls === rmCls) : null;
  const [remove, setRemove] = useState(false);
  const [evidence, setEvidence] = useState('');
  const factObj = { title: 'Allergy: amoxicillin-clavulanate · serious reaction in 2022', substance: 'amoxicillin-clavulanate', cls: 'penicillin', severity: 'severe' };
  function submit() {
    if (!reason.trim()) { setErr('Write a review reason first.'); return; }
    if (action === 'accept' && remove && !evidence.trim()) { setErr('Write the evidence.'); document.getElementById('ev')?.focus(); return; }
    if (action === 'need_info' && !question.trim()) { setErr('Write what is missing.'); document.getElementById('q')?.focus(); return; }
    onSubmit({ finding: fid, action, reason: reason.trim(), reviewer: 'Demo Clinician', ...(action === 'need_info' ? { question: question.trim(), ask } : {}), ...(action === 'accept' && canFact && fact ? { record_fact: factObj } : {}), ...(action === 'accept' && rmAllergy && remove ? { remove_allergy: { cls: rmCls, evidence: evidence.trim() } } : {}), ...(action === 'review_later' && preset.awaiting ? { awaiting: preset.awaiting } : {}) });
  }
  return (
    <Modal title="Doctor's review of this alert" onClose={onClose}>
      <div className="small muted">{v.statement}. Current status: <b>{plainStatus(displayStatus(m, fid))}</b>.</div>
      <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
        <legend className="small b" style={{ marginBottom: 7 }}>1 · What do you decide?</legend>
        <div className="radio-grid">
          {ACTIONS.map(([k, t, s]) => (
            <label key={k} className={`ropt${action === k ? ' on' : ''}`}>
              <span style={{ display: 'flex', gap: 7, alignItems: 'center', fontWeight: 600 }}><input type="radio" name="act" checked={action === k} onChange={() => { setAction(k); setErr(null); }} /> {t}</span>
              <span className="xs muted">{s}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {action === 'need_info' && (
        <div className="panel" style={{ background: '#F2FAF8', borderColor: 'var(--teal-b)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="field"><label htmlFor="q">What is missing?</label><input id="q" type="text" value={question} style={err === 'Write what is missing.' ? { borderColor: '#c0392b' } : undefined} onChange={(e) => { setQuestion(e.target.value); setErr(null); }} />{err === 'Write what is missing.' && <div className="err" role="alert">{err}</div>}</div>
          <div className="chips"><span className="small b">Ask</span>{['parent', 'lab', 'another clinician'].map((a) => <button key={a} className={`chipbtn${ask === a ? ' on' : ''}`} onClick={() => setAsk(a)}>{a}</button>)}</div>
          <div className="xs" style={{ color: 'var(--teal-d)' }}>The agent sends the question and waits. It updates the alert when the answer arrives.</div>
        </div>
      )}
      {action === 'accept' && rmAllergy && (
        <div className="field">
          <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={remove} onChange={(e) => { setRemove(e.target.checked); setErr(null); }} style={{ marginTop: 3 }} />
            <span>The record is wrong: remove <b>{rmAllergy.data.title}</b> from the active record<br /><span className="xs muted">It leaves the allergy list and the emergency card, and alerts based on it close. It stays in the history with your name, the date and the evidence. Only the doctor can do this.</span></span>
          </label>
          {remove && <>
            <label htmlFor="ev">Evidence · required <span className="xs muted">(for example: penicillin test negative, which clinic, which date)</span></label>
            <input id="ev" type="text" value={evidence} style={err === 'Write the evidence.' ? { borderColor: '#c0392b' } : undefined} onChange={(e) => { setEvidence(e.target.value); setErr(null); }} />
            {err === 'Write the evidence.' && <div className="err" role="alert">{err}</div>}
          </>}
        </div>
      )}
      {action === 'accept' && canFact && (
        <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={fact} onChange={(e) => setFact(e.target.checked)} style={{ marginTop: 3 }} />
          <span>Also record as a clinical fact: <b>{factObj.title}</b><br /><span className="xs muted">Creates a separate FACT with the badge Clinician-recorded. Accepting the finding alone does not change the facts.</span></span>
        </label>
      )}
      <div className="field">
        <label htmlFor="why">2 · Review reason <span style={{ color: '#B42318' }}>· required</span></label>
        <div className="chips">{Object.values(REASONS).map((r) => <button key={r} className={`chipbtn${reason === r ? ' on' : ''}`} onClick={() => { setReason(r); setErr(null); }}>{r}</button>)}</div>
        <textarea id="why" rows="2" value={reason} style={err === 'Write a review reason first.' ? { borderColor: '#c0392b' } : undefined} onChange={(e) => { setReason(e.target.value); setErr(null); }} />{err === 'Write a review reason first.' && <div className="err" role="alert">{err}</div>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 10 }} className="small">
        <div><div className="b" style={{ marginBottom: 3 }}>3 · Reviewer</div><div style={{ background: '#F4F6F5', borderRadius: 7, padding: '7px 9px' }}>Demo Clinician · Paediatrics</div></div>
        <div style={{ display: 'none' }}><div className="b" style={{ marginBottom: 3 }}>4 · Timestamp</div><div className="mono xs" style={{ background: '#F4F6F5', borderRadius: 7, padding: '8px 9px' }}>server time on submit</div></div>
      </div>
      {err && err !== 'Write what is missing.' && err !== 'Write a review reason first.' && <div className="err">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{action === 'need_info' ? `Submit and ask the ${ask}` : 'Submit review'}</button>
      </div>
    </Modal>
  );
}

export function ParentAnswerDialog({ question, asker = 'THE DOCTOR ASKED', preset, onSubmit, onClose, busy }) {
  const [text, setText] = useState(preset || '');
  const [err, setErr] = useState(null);
  return (
    <Modal title="Answer from the parent" onClose={onClose}>
      <div className="panel" style={{ background: 'var(--teal-l)', borderColor: 'var(--teal-b)' }}><div className="xs b" style={{ color: 'var(--teal-d)' }}>{asker}</div><div className="small">“{question}”</div></div>
      <div className="field"><label htmlFor="ans">Your answer <span className="xs muted">· you can edit it</span></label><textarea id="ans" rows="3" value={text} onChange={(e) => { setText(e.target.value); setErr(null); }} /></div>
      {err && <div className="err">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={() => (text.trim() ? onSubmit(text.trim()) : setErr('Write an answer first.'))}>Send answer</button>
      </div>
    </Modal>
  );
}

// The agent needs the parent's help (which medicine? what happened?): a clear pop-up with three ways to answer.
const YES_WORDS = /^(yes|y|ok|yeah|نعم|ايوه|أيوه|اي|أي|ايوا|صح|تمام)$/i;
export function ParentHelpDialog({ question, suggest, onSend, onUpload, onClose, busy }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  return (
    <Modal title="The agent needs your help" onClose={onClose}>
      <div className="panel" style={{ background: '#fff7e6', borderColor: '#f0b429' }}>
        <div className="xs b" style={{ color: '#8a5a00' }}>THE AGENT COULD NOT UNDERSTAND THE NOTE</div>
        <div className="small" style={{ marginTop: 4 }}>“{question}”</div>
      </div>
      <div className="small b" style={{ marginTop: 10 }}>Choose one way to answer</div>
      <div className="field">
        <label htmlFor="helpname">1 · Type what happened, or the medicine’s name in English letters</label>
        <input id="helpname" value={text} placeholder="for example: Depakine" onChange={(e) => { setText(e.target.value); setErr(null); }} />
        <div style={{ marginTop: 6 }}><button className="btn primary" disabled={busy} onClick={() => { const t = text.trim(); if (!t) return setErr('Write the name or what happened first.'); const yes = suggest && YES_WORDS.test(t); onSend(yes ? suggest : t, yes ? t : null); }}>Send</button></div>
      </div>
      <div className="field">
        <label>2 · Send a photo of the medicine box, the prescription, or a lab or imaging report</label>
        <div><button className="btn upload" disabled={busy} onClick={onUpload}>Upload a photo or document</button></div>
      </div>
      {err && <div className="err">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>Answer later</button></div>
    </Modal>
  );
}

export function AddEventDialog({ kind, onSubmit, onClose, busy }) {
  const [text, setText] = useState('');
  const [lab, setLab] = useState({ test: 'ALT', value: '', low: '5', high: '35' });
  const [err, setErr] = useState(null);
  const titles = { prescription: 'New prescription', lab_result: 'New lab result', observation: 'New parent observation', diagnosis: 'New medical report' };
  function submit() {
    if (kind === 'lab_result') {
      const v = Number(lab.value), lo = Number(lab.low), hi = Number(lab.high);
      if (!lab.value || Number.isNaN(v) || Number.isNaN(lo) || Number.isNaN(hi) || lo >= hi) { setErr('Enter a value and a valid range from the report.'); return; }
      onSubmit({ test: lab.test, value: v, unit: 'U/L', range_low: lo, range_high: hi, range_source: 'printed on the lab report' });
      return;
    }
    if (!text.trim()) { setErr('Write something first.'); return; }
    if (text.length > 600) { setErr('Keep it under 600 characters.'); return; }
    onSubmit(kind === 'diagnosis' ? { title: text.trim(), acute: true } : { text: text.trim() });
  }
  return (
    <Modal title={titles[kind]} onClose={onClose}>
      {kind === 'lab_result' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 8 }}>
          <div className="field"><label htmlFor="t">Test</label><select id="t" value={lab.test} onChange={(e) => setLab({ ...lab, test: e.target.value })}><option>ALT</option></select></div>
          <div className="field"><label htmlFor="v">Value (U/L)</label><input id="v" type="number" value={lab.value} onChange={(e) => { setLab({ ...lab, value: e.target.value }); setErr(null); }} /></div>
          <div className="field"><label htmlFor="lo">Report range low</label><input id="lo" type="number" value={lab.low} onChange={(e) => setLab({ ...lab, low: e.target.value })} /></div>
          <div className="field"><label htmlFor="hi">Report range high</label><input id="hi" type="number" value={lab.high} onChange={(e) => setLab({ ...lab, high: e.target.value })} /></div>
        </div>
      ) : (
        <div className="field">
          <label htmlFor="tx">{kind === 'observation' ? 'What did you notice?' : kind === 'diagnosis' ? 'Diagnosis' : 'Prescription text'}</label>
          <textarea id="tx" rows="3" value={text} placeholder={kind === 'observation' ? 'e.g. Coughing at night for three days.' : ''} onChange={(e) => { setText(e.target.value); setErr(null); }} />
          {kind === 'observation' && <span className="xs muted">The agent reads your words with AI, then runs a real review cycle. Synthetic demo: do not enter real personal data.</span>}
        </div>
      )}
      {err && <div className="err">{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>Add and run the agent</button>
      </div>
    </Modal>
  );
}

const CONCEPT_NOTE = {
  Plan: 'The plan appeared before the agent acted, with a reason for each check.',
  'Observation memory': 'A parent note from 2022 changed today’s finding.',
  Provenance: 'Every fact shows where it came from; AI findings look different from facts.',
  Reassessment: 'New information changed earlier findings, in both directions.',
  Adaptation: 'The agent’s next actions changed with each reassessment.',
};
export function Recap({ concepts, onClose, onTry, onRecovery, recoveryDone }) {
  return (
    <Modal title="What you just saw" onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {Object.entries(CONCEPT_NOTE).map(([k, t]) => (
          <div key={k} className="small" style={{ display: 'flex', gap: 8 }}><span className={`concept${concepts.has(k) ? ' on' : ''}`} style={{ minWidth: 150, textAlign: 'center' }}>{concepts.has(k) ? '✓ ' : ''}{k}</span><span>{t}</span></div>
        ))}
      </div>
      <div className="banner" style={{ background: 'var(--dark)', color: 'var(--dark-t)' }}>HealthBridge remembers information, connects it across time, understands its relevance, reassesses previous conclusions when new information arrives, and explains why its understanding changed.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={onTry}>Try your own note about Youssef</button>
        {!recoveryDone && <button className="btn" onClick={onRecovery}>Optional: jump to 20 Dec · parent reports recovery</button>}
        <button className="btn" onClick={onClose}>Keep exploring</button>
      </div>
    </Modal>
  );
}
