import { fmtDate, relTime, titleOf, runTime, plainStatus } from '../client.js';

const KIND_LABEL = { lab_result: 'Lab result', prescription: 'Prescription', observation: 'Parent note', diagnosis: 'Diagnosis', imaging: 'Imaging report', allergy: 'Allergy', clinical_fact: 'Confirmed by clinician', dose_change: 'Dose change', medication_start: 'Medicine started', condition: 'Condition' };

export default function Home({ s, m, now, lastRun, live, error, onRetry, role, onUpload, onNote, onDoctor, onEmergency, onAgent, onOpenFinding, onAnswer, onReview }) {
  const recent = [...m.records, ...m.observations].filter((e) => e.kind !== 'birth').sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : b.seq - a.seq)).slice(0, 6);
  const openQ = Object.values(m.infoRequests).find((r) => !r.answered);
  const lr = lastRun?.data;
  return (
    <div className="home">
      <div className="hcol">
        <section className="hcard child">
          <div className="avatar">YR</div>
          <div style={{ minWidth: 0 }}>
            <div className="hname">{s.patient.name} <span className="muted">· {s.age} years</span></div>
            <div className="small muted">Born {fmtDate(s.patient.born)} · {s.patient.sex} · weight {s.weight ? `${s.weight.data.value} kg` : 'not recorded'} · synthetic patient</div>
            <div className="facts">
              {s.allergies.map((a) => <span key={a.id} className="fpill danger" title={a.source}>⚠ {a.title}{a.confirmed ? ' · confirmed' : ''}</span>)}
              {s.removedAllergies.map((a) => <span key={a.id} className="fpill" title={`Evidence: ${a.evidence}`} style={{ color: 'var(--faint)' }}><s>{a.title}</s> · removed by the doctor, {fmtDate(a.t)}</span>)}
              {s.conditions.map((c) => <span key={c.id} className="fpill">{c.title}</span>)}
              {s.acute && <span className="fpill acute">{s.acute.title.split(',')[0]}{s.acute.resolved ? ' · resolved' : ` · since ${fmtDate(s.acute.since).replace(/ \d{4}$/, '')}`}</span>}
            </div>
          </div>
        </section>

        <section className="hcard">
          <div className="hh"><h3>Needs attention</h3><span className="xs muted">from the agent’s open findings and tasks</span></div>
          {!s.needs.length && <div className="small muted">Nothing open. The agent is watching for new information.</div>}
          {s.needs.map((n) => (
            <div key={n.id} className={`need${n.urgent ? ' urgent' : ''}`}>
              <span className="dot" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="small">{n.kind === 'finding' && <><span className="tag ai">AI alert</span> <span className={`status ${n.cls}`}>{plainStatus(n.status)}</span><br /></>}{n.text}</div>
              </div>
              {n.kind === 'finding' && <button className="btn sm" onClick={() => onOpenFinding(n.id)}>Why?</button>}
              {n.kind === 'finding' && role === 'clinician' && <button className="btn sm primary" onClick={() => onReview(n.id)}>Review</button>}
              {n.id.startsWith('info:') && openQ && <button className="btn sm obs" onClick={() => onAnswer(n.id.slice(5))}>Answer</button>}
            </div>
          ))}
        </section>

        <section className="hactions">
          <button className="hact main" onClick={onUpload}><span className="i">📄</span><b>Upload a document</b><span className="xs">prescription · lab · imaging</span></button>
          <button className="hact obs" onClick={onNote}><span className="i">✍️</span><b>Write a note</b><span className="xs">what you noticed at home</span></button>
          <button className="hact" onClick={onDoctor}><span className="i">🩺</span><b>Doctor visit report</b><span className="xs">print or save as PDF</span></button>
          <button className="hact danger" onClick={onEmergency}><span className="i">🆘</span><b>Emergency card</b><span className="xs">with a QR code</span></button>
        </section>
      </div>

      <div className="hcol">
        <section className={`hcard agentcard${live?.running ? ' working' : ''}`}>
          <div className="hh"><h3>{live?.running ? 'The agent is working…' : 'Latest from the agent'}</h3>{(live || lr) && <span className="mono xs muted">cycle #{live ? live.cycle : lr.cycle}</span>}</div>
          {error && <div className="banner err">{error} <button className="btn sm" onClick={onRetry}>Retry</button></div>}
          {live ? (
            <>
              {live.understood && <div className="small"><b>It understood:</b> {live.understood}</div>}
              <div className="lplan">
                {live.plan.filter((p) => p.status !== 'skipped').map((p) => (
                  <div key={p.id} className={`lpi ${p.status}`}><span className="ic">{{ pending: '○', running: '◐', done: '✓', blocked: '⚠' }[p.status] || '–'}</span><span>{p.label}{(p.origin === 'ai' || (!p.origin && p.source === 'ai')) && <span className="tag ai" style={{ marginLeft: 4 }}>AI-chosen</span>}{p.origin === 'triggered' && <span className="tag trig" style={{ marginLeft: 4 }}>Triggered</span>}{p.result && (p.status === 'done' || p.status === 'blocked') ? <span className="muted"> — {p.result}</span> : null}</span></div>
                ))}
                {!live.plan.length && <div className="small muted">Reading the new information and making a plan…</div>}
              </div>
              {live.activity.slice(-2).map((a, i) => <div key={i} className={`small${a.highlight ? ' hl' : ''}`}><span className="mono xs muted">{runTime(a.t_ms)}</span> {a.text}</div>)}
            </>
          ) : !lr || lr.mode !== 'live'
            ? <div className="small muted">When you add a document or a note, the agent makes a plan, looks back through the memory, reassesses its findings and tells you what changed.</div>
            : (
              <>
                <div className="small"><b>It understood:</b> {lr.understood}</div>
                {lr.activity.filter((a) => a.highlight).slice(0, 1).map((a, i) => <div key={i} className="small hl">{a.text}</div>)}
                <div className="small"><b>Result:</b> {lr.findings.length ? (lr.findings.length > 1 ? `${lr.findings.length} alerts were created or updated` : 'An alert was created or updated') : 'no alert changed'}{lr.watch_changes.length ? ` · next steps: ${lr.watch_changes.filter((c) => c.op === 'open').length} added, ${lr.watch_changes.filter((c) => c.op === 'close').length} closed` : ''}.</div>
              </>
            )}
          <button className="btn agentbtn" onClick={onAgent}>See how the agent thinks →<span className="xs">plan · timeline · evidence · what changed</span></button>
        </section>

        <section className="hcard">
          <div className="hh"><h3>Medicines</h3></div>
          {s.meds.map((x) => (
            <div key={x.name} className="row small">
              <b>{x.name}</b><span className="muted"> · {x.dose || 'dose not recorded'}</span>
              {x.change && <div className="xs muted">dose changed: {x.change}</div>}
              {x.prescribed && <div className="xs muted">new prescription · {x.source}</div>}
              {x.conflict && <div className="xs" style={{ color: '#8C1D18', fontWeight: 600 }}>⚠ {x.conflict} · see the agent’s finding</div>}
            </div>
          ))}
        </section>

        <section className="hcard">
          <div className="hh"><h3>Latest tests</h3><span className="xs muted">compared with the range on each report</span></div>
          {s.labs.slice(0, 4).map((l) => (
            <div key={l.test} className="row small">
              <b>{l.last.data.test_as_written || l.test}</b> {l.last.data.value_text ?? l.last.data.value} {l.last.data.unit}
              <span className={`lstate ${l.state.startsWith('within') ? 'ok' : l.state === 'not compared' ? '' : 'bad'}`}>{l.state}</span>
              <div className="xs muted">{fmtDate(l.last.t)} · range {l.range}{l.history.length > 1 ? ` · before: ${l.history.slice(-3, -1).map((h) => h.data.value).join(', ')}` : ''}</div>
            </div>
          ))}
        </section>

        <section className="hcard">
          <div className="hh"><h3>Recently added</h3></div>
          {recent.map((e) => (
            <div key={e.id} className="row small">
              <span className={`prov ${e.provenance?.source}`}>{KIND_LABEL[e.kind] || e.kind}</span> {titleOf(e)}
              <div className="xs muted">{fmtDate(e.t)} · {relTime(e.t, now)} · {e.provenance?.chain?.join(' · ') || e.provenance?.label}</div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
