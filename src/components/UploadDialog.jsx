import { useEffect, useRef, useState } from 'react';
import { Modal } from './Dialogs.jsx';
import { prepareFile, fetchSample, readOnServer, SAMPLES } from '../docreader.js';
import { resolveDrug, findDrugsInText } from '../../lib/agent/knowledge.js';
import { identityCheck } from '../../lib/agent/identity.js';

const TYPE_LABEL = { prescription: 'Prescription', lab_report: 'Lab report', imaging_report: 'Imaging report', other: 'Other document' };
const emptyMed = { name: '', dose: '', frequency: '', duration: '', instructions: '', instructions_en: '' };
const emptyLab = { test: '', value_text: '', unit: '', range_text: '', flag_on_report: '' };

function Field({ value, onChange, placeholder, w }) {
  return <input type="text" value={value || ''} placeholder={placeholder} style={w ? { minWidth: w } : null} onChange={(e) => onChange(e.target.value)} />;
}

// step: pick → reading → confirm (or error)
export default function UploadDialog({ onClose, onConfirm, busy, storyTime, preset, fallback }) {
  const [step, setStep] = useState('pick');
  const [err, setErr] = useState(null);
  const [preview, setPreview] = useState(null);
  const [fileName, setFileName] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [reader, setReader] = useState(null);
  const [doc, setDoc] = useState(null);
  const original = useRef(null);
  const timer = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => () => clearInterval(timer.current), []);
  useEffect(() => { if (preset) pickSample(SAMPLES.find((s) => s.file === preset)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function handle(file) {
    setErr(null); setFileName(file.name); setStep('reading'); setElapsed(0);
    const t0 = Date.now();
    clearInterval(timer.current);
    timer.current = setInterval(() => setElapsed(Date.now() - t0), 100);
    try {
      const prepared = await prepareFile(file);
      setPreview(prepared.images[0]);
      const out = await readOnServer(prepared);
      clearInterval(timer.current); setElapsed(Date.now() - t0);
      const d = out.document;
      const shaped = {
        ...d,
        medicines: d.medicines.map((x) => ({ ...emptyMed, ...x })),
        lab_tests: d.lab_tests.map((x) => ({ test: x.test, value_text: x.value_text, unit: x.unit, range_text: x.range_text, flag_on_report: x.flag_on_report })),
        imaging: d.imaging,
      };
      original.current = JSON.stringify(shaped);
      setDoc(shaped);
      setReader({ model: out.model, ms: out.ms, pages: prepared.images.length, empty: out.empty, usage: out.usage });
      setStep('confirm');
    } catch (e) {
      clearInterval(timer.current);
      setErr(e.message || 'Reading failed.'); setStep('pick');
    }
  }
  async function pickSample(s) {
    if (!s) return;
    try { setFileName(s.file); setStep('reading'); handle(await fetchSample(`/samples/${s.file}`, s.file)); } catch (e) { setErr(e.message); setStep('pick'); }
  }

  const setMed = (i, k, v) => setDoc({ ...doc, medicines: doc.medicines.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  const setLab = (i, k, v) => setDoc({ ...doc, lab_tests: doc.lab_tests.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  const setIm = (k, v) => setDoc({ ...doc, imaging: { ...(doc.imaging || { modality: '', body_part: '', findings: '', impression: '' }), [k]: v } });
  const ident = doc ? identityCheck(doc, storyTime) : null;
  const edited = doc ? JSON.stringify(doc) !== original.current : false;
  const nItems = doc ? doc.medicines.filter((x) => x.name).length + doc.lab_tests.filter((x) => x.test).length + (doc.imaging && (doc.imaging.findings || doc.imaging.impression) ? 1 : 0) : 0;

  function confirm() {
    const clean = { ...doc, medicines: doc.medicines.filter((x) => x.name.trim()), lab_tests: doc.lab_tests.filter((x) => x.test.trim() && String(x.value_text).trim()), imaging: doc.imaging && (doc.imaging.findings || doc.imaging.impression) ? doc.imaging : null };
    onConfirm({ document: clean, file_name: fileName, edited, reader: { model: reader.model, ms: reader.ms, pages: reader.pages } });
  }

  return (
    <Modal title={step === 'confirm' ? 'Check what the AI read' : 'Add a medical document'} onClose={onClose} narrow={step !== 'confirm'}>
      {step === 'pick' && (
        <>
          <div className="drop" onClick={() => inputRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) handle(f); }}>
            <div style={{ fontSize: 30 }}>📄</div>
            <b>Upload a photo or PDF</b>
            <span className="xs muted">Prescription, lab report or imaging report · handwriting is fine · up to 3 pages</span>
            <button className="btn primary" type="button">Choose file or take photo</button>
            <input ref={inputRef} type="file" accept="image/*,application/pdf,.pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) handle(f); e.target.value = ''; }} />
          </div>
          {err && <div className="err">{err}{fallback && <div style={{ marginTop: 6 }}><button className="btn sm" onClick={fallback}>Continue with the typed version instead</button></div>}</div>}
          <div>
            <div className="small b" style={{ marginBottom: 6 }}>Or try a sample</div>
            <div className="samples">
              {SAMPLES.map((s) => (
                <button key={s.file} className="sample" onClick={() => pickSample(s)}>
                  <img src={`/samples/${s.file.replace(/\.(jpg|pdf)$/, '')}.thumb.jpg`} alt="" />
                  <span className="b">{s.name}</span>
                  <span className="xs muted">{s.group === 'story' ? 'Youssef’s story · ' : ''}{s.note}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="xs muted">The file is read by an AI vision model on our server and is not stored there. Only the items you confirm are saved, in this browser. Demo: please do not upload real patient documents.</div>
        </>
      )}

      {step === 'reading' && (
        <div className="reading">
          {preview ? <img src={preview} alt="Uploaded page" /> : <div className="ph" />}
          <div>
            <div className="b">Reading {fileName}…</div>
            <div className="mono xs muted" style={{ marginTop: 6 }}>{preview ? 'AI vision model is reading the page' : 'Preparing the page'} · {(elapsed / 1000).toFixed(1)} s</div>
            <div className="bar"><span /></div>
          </div>
        </div>
      )}

      {step === 'confirm' && doc && (
        <div className="confirm">
          <div className="cprev">
            <img src={preview} alt="Uploaded page" />
            <div className="mono xs muted">{fileName} · read by {reader.model} in {(reader.ms / 1000).toFixed(1)} s{reader.pages > 1 ? ` · ${reader.pages} pages` : ''}</div>
          </div>
          <div className="cform">
            <div className="row2">
              <label className="xs muted">Document type
                <select value={doc.document_type} onChange={(e) => setDoc({ ...doc, document_type: e.target.value })}>{Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </label>
              <label className="xs muted">Date on document<Field value={doc.document_date} onChange={(v) => setDoc({ ...doc, document_date: v })} /></label>
            </div>
            <div className={`idbox ${ident.ok ? 'ok' : 'bad'}`}>
              <b>Printed on the document:</b> {[doc.patient.name && `name ${doc.patient.name}`, doc.patient.age && `age ${doc.patient.age}`, doc.patient.sex && `sex ${doc.patient.sex}`].filter(Boolean).join(' · ') || 'no name, age or sex'}
              {(doc.allergies_listed?.length > 0 || doc.no_allergies_stated) && <div style={{ marginTop: 3 }}><b>Allergies printed:</b> {doc.no_allergies_stated ? 'no known allergies' : ''}{doc.allergies_listed?.length ? `${doc.no_allergies_stated ? ' · ' : ''}${doc.allergies_listed.join(', ')}` : ''} <span className="muted">· compared with his record after you confirm</span></div>}
              {!ident.ok && <div style={{ marginTop: 4 }}>⚠ This does not look like Youssef’s document ({ident.issues.join(', ')}). If you add it, the agent will keep it aside and ask the clinician to check it.</div>}
            </div>
            {reader.empty && <div className="err">The AI could not find medicines, test results or an imaging report on this page. You can type them below, or try a clearer photo.</div>}

            {(doc.document_type === 'prescription' || doc.medicines.length > 0) && (
              <div>
                <div className="small b">Medicines</div>
                <div className="tblwrap"><table className="etbl">
                  <thead><tr><th>Medicine as written</th><th>Dose</th><th>How often</th><th>How long</th><th>Recognised as</th><th /></tr></thead>
                  <tbody>{doc.medicines.map((x, i) => { const d = resolveDrug(x.name) || findDrugsInText(x.name)[0]; return (
                    <tr key={i}>
                      <td><Field value={x.name} onChange={(v) => setMed(i, 'name', v)} w={150} />{x.instructions && <div className="xs muted" title={x.instructions}>“{x.instructions}”{x.instructions_en && x.instructions_en !== x.instructions ? ` → ${x.instructions_en}` : ''}</div>}</td>
                      <td><Field value={x.dose} onChange={(v) => setMed(i, 'dose', v)} w={110} /></td>
                      <td><Field value={x.frequency} onChange={(v) => setMed(i, 'frequency', v)} w={100} /></td>
                      <td><Field value={x.duration} onChange={(v) => setMed(i, 'duration', v)} w={70} /></td>
                      <td className="xs">{d ? <span className="rtag okt">{d.generic} · {d.cls}</span> : <span className="rtag unk">not in prototype dictionary</span>}</td>
                      <td><button className="btn ghost sm" aria-label="Remove" onClick={() => setDoc({ ...doc, medicines: doc.medicines.filter((_, j) => j !== i) })}>×</button></td>
                    </tr>); })}</tbody>
                </table></div>
                <button className="btn ghost sm" onClick={() => setDoc({ ...doc, medicines: [...doc.medicines, { ...emptyMed }] })}>+ Add medicine</button>
              </div>
            )}

            {(doc.document_type === 'lab_report' || doc.lab_tests.length > 0) && (
              <div>
                <div className="small b">Test results</div>
                <div className="tblwrap"><table className="etbl">
                  <thead><tr><th>Test</th><th>Result</th><th>Unit</th><th>Range printed on report</th><th>Flag on report</th><th /></tr></thead>
                  <tbody>{doc.lab_tests.map((x, i) => (
                    <tr key={i}>
                      <td><Field value={x.test} onChange={(v) => setLab(i, 'test', v)} w={150} /></td>
                      <td><Field value={x.value_text} onChange={(v) => setLab(i, 'value_text', v)} w={60} /></td>
                      <td><Field value={x.unit} onChange={(v) => setLab(i, 'unit', v)} w={55} /></td>
                      <td><Field value={x.range_text} onChange={(v) => setLab(i, 'range_text', v)} w={110} /></td>
                      <td><Field value={x.flag_on_report} onChange={(v) => setLab(i, 'flag_on_report', v)} w={50} /></td>
                      <td><button className="btn ghost sm" aria-label="Remove" onClick={() => setDoc({ ...doc, lab_tests: doc.lab_tests.filter((_, j) => j !== i) })}>×</button></td>
                    </tr>))}</tbody>
                </table></div>
                <button className="btn ghost sm" onClick={() => setDoc({ ...doc, lab_tests: [...doc.lab_tests, { ...emptyLab }] })}>+ Add result</button>
              </div>
            )}

            {(doc.document_type === 'imaging_report' || doc.imaging) && (
              <div>
                <div className="small b">Imaging report</div>
                <div className="row2">
                  <label className="xs muted">Type<Field value={doc.imaging?.modality} onChange={(v) => setIm('modality', v)} /></label>
                  <label className="xs muted">Body part<Field value={doc.imaging?.body_part} onChange={(v) => setIm('body_part', v)} /></label>
                </div>
                <label className="xs muted">Impression (as written)<textarea rows="2" value={doc.imaging?.impression || ''} onChange={(e) => setIm('impression', e.target.value)} /></label>
                <label className="xs muted">Findings (as written)<textarea rows="3" value={doc.imaging?.findings || ''} onChange={(e) => setIm('findings', e.target.value)} /></label>
              </div>
            )}
            {doc.unreadable_parts && <div className="xs muted">Could not read: {doc.unreadable_parts}</div>}
          </div>
          <div className="cfoot">
            <span className="xs muted">Saved as <b>Document · AI-extracted · Parent-confirmed{edited ? ' (corrected)' : ''}</b>. The agent then runs a review cycle.</span>
            <div style={{ flex: 1 }} />
            <button className="btn" onClick={onClose}>Discard</button>
            <button className="btn primary" disabled={busy || nItems === 0} onClick={confirm}>Confirm {nItems} item{nItems === 1 ? '' : 's'} and add to Youssef’s record</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
