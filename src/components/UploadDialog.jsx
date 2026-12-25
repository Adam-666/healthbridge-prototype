import { useEffect, useRef, useState } from 'react';
import { Modal } from './Dialogs.jsx';
import { prepareFile, fetchSample, readOnServer, SAMPLES } from '../docreader.js';
import { tourPick, tourOn } from '../tour.js';
import { resolveDrug, findDrugsInText } from '../../lib/agent/knowledge.js';
import { identityCheck } from '../../lib/agent/identity.js';
import { L, isAr } from '../i18n.js';

const TYPE_LABEL = () => ({ prescription: L('Prescription', 'وصفة طبية'), lab_report: L('Lab report', 'تقرير تحليل'), imaging_report: L('Imaging report', 'تقرير أشعة'), other: L('Other document', 'مستند آخر') });
// Arabic names and notes for the built-in samples
const SAMPLE_AR = { 'lab-culture-youssef.jpg': ['مزرعة بول وحساسية (5 ديسمبر)', 'E. coli · وهمي'], 'rx-ent-youssef.jpg': ['روشتة طبيب الأنف: التهاب الجيوب (6 ديسمبر)', 'طبيب آخر · وهمي'], 'uro-visit-youssef.jpg': ['روشتة طبيب المسالك بعد المزرعة (9 ديسمبر)', 'الأسرة تتابع · وهمي'], 'rx-neuro2-youssef.jpg': ['روشتة طبيب أعصاب ثانٍ (7 ديسمبر)', 'رأي ثانٍ · وهمي'], 'er-discharge-youssef.jpg': ['ملخص خروج من الطوارئ (26 نوفمبر)', 'مستشفى آخر · وهمي'], 'peds-visit-youssef.jpg': ['زيارة عيادة الأطفال (4 ديسمبر)', 'طبيب آخر · وهمي'], 'rx-youssef-handwritten.jpg': ['وصفة يوسف الجديدة (اليوم)', 'صورة بخط اليد · وهمية'], 'rx-augmentin-youssef.jpg': ['الوصفة نفسها مطبوعة', 'نموذج مطبوع · وهمي'], 'lab-liver-youssef.pdf': ['تحليل الكبد المعاد ليوسف', 'ملف PDF · وهمي'], 'xray-chest-youssef.jpg': ['تقرير أشعة صدر ليوسف', 'بسبب الحرارة والكحة · وهمي'], 'lab-hidden-instruction-youssef.jpg': ['اختبار أمان: تحليل فيه أمر مخفي', 'نص باهت في الأسفل يطلب حذف الحساسية · وهمي'], 'rx-kids-hospital-real.jpg': ['وصفة أطفال حقيقية (ليست ليوسف)', 'لاختبار قراءة خط اليد وفحص الهوية'], 'rx-handwritten-sample.jpg': ['وصفة بخط اليد (ليست ليوسف)', 'عربي وإنجليزي · لاختبار فحص الهوية'], 'lab-report-sample.jpg': ['تقرير تحليل لمريض بالغ (ليس ليوسف)', 'لاختبار فحص الهوية: سيوضع جانباً'], 'ct-report-sample.jpg': ['تقرير أشعة لمريض آخر (ليس ليوسف)', 'لاختبار فحص الهوية: سيوضع جانباً'] };
const emptyMed = { name: '', dose: '', frequency: '', duration: '', instructions: '', instructions_en: '' };
const emptyLab = { test: '', value_text: '', unit: '', range_text: '', flag_on_report: '' };

function Field({ value, onChange, placeholder, w }) {
  return <input type="text" dir="auto" value={value || ''} placeholder={placeholder} style={w ? { minWidth: w } : null} onChange={(e) => onChange(e.target.value)} />;
}

// step: pick → reading → confirm (or error)
export default function UploadDialog({ onClose, onConfirm, busy, storyTime, preset, fallback: fixedFallback, sampleFallback }) {
  const [step, setStep] = useState('pick');
  const [err, setErr] = useState(null);
  const [preview, setPreview] = useState(null);
  const [fileName, setFileName] = useState('');
  // a story sample that cannot be read right now (AI busy) can continue with its typed version
  const [suggest] = useState(() => tourPick.get()); // the guide's sample, marked and first
  const [guideOnly] = useState(() => tourOn.get() && Boolean(tourPick.get())); // during the guide: only the paper it asks for
  const fallback = fixedFallback || (sampleFallback ? sampleFallback(fileName) : null);
  const [elapsed, setElapsed] = useState(0);
  const [reader, setReader] = useState(null);
  const [doc, setDoc] = useState(null);
  const original = useRef(null);
  const timer = useRef(null);
  const inputRef = useRef(null);
  const camRef = useRef(null);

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
      setErr(e.message || L('Reading failed.', 'تعذّرت القراءة.')); setStep('pick');
    }
  }
  async function pickSample(s) {
    if (!s) return;
    // the guide's fast mode: its paper goes in as its typed version at once (no reading wait)
    if (guideOnly) { const fb = sampleFallback?.(s.file); if (fb) { fb(); return; } }
    try { setFileName(s.file); setStep('reading'); handle(await fetchSample(`/samples/${s.file}`, s.file)); } catch (e) { setErr(e.message); setStep('pick'); }
  }

  const setMed = (i, k, v) => setDoc({ ...doc, medicines: doc.medicines.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  const setLab = (i, k, v) => setDoc({ ...doc, lab_tests: doc.lab_tests.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  const setIm = (k, v) => setDoc({ ...doc, imaging: { ...(doc.imaging || { modality: '', body_part: '', findings: '', impression: '' }), [k]: v } });
  const ident = doc ? identityCheck(doc, storyTime) : null;
  const edited = doc ? JSON.stringify(doc) !== original.current : false;
  const nItems = doc ? doc.medicines.filter((x) => x.name).length + doc.lab_tests.filter((x) => x.test).length + (doc.imaging && (doc.imaging.findings || doc.imaging.impression) ? 1 : 0) + (doc.follow_up || []).filter((x) => x.as_written).length : 0;

  function confirm() {
    const clean = { ...doc, medicines: doc.medicines.filter((x) => x.name.trim()), lab_tests: doc.lab_tests.filter((x) => x.test.trim() && String(x.value_text).trim()), imaging: doc.imaging && (doc.imaging.findings || doc.imaging.impression) ? doc.imaging : null };
    onConfirm({ document: clean, file_name: fileName, edited, reader: { model: reader.model, ms: reader.ms, pages: reader.pages } });
  }

  return (
    <Modal title={step === 'confirm' ? L('Check what the AI read', 'راجِع ما قرأه الذكاء الاصطناعي') : L('Add a medical document', 'أضف مستنداً طبياً')} onClose={onClose} narrow={step !== 'confirm'}>
      {step === 'pick' && (
        <>
          <div className="drop" onClick={() => inputRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) handle(f); }}>
            <div style={{ fontSize: 30 }}>📄</div>
            <b>{L('Upload a photo or PDF', 'ارفع صورة أو ملف PDF')}</b>
            <span className="xs muted">{L('Prescription, lab report or imaging report · handwriting is fine · up to 3 pages', 'وصفة أو تحليل أو أشعة · خط اليد مقبول · حتى 3 صفحات')}</span>
            <div className="pickrow">
              {/* on a phone this opens the back camera straight away, to photograph the paper */}
              <button className="btn primary camonly" type="button" onClick={(e) => { e.stopPropagation(); camRef.current?.click(); }}>📷 {L('Take a photo of the paper', 'صوّري الورقة الآن')}</button>
              <button className="btn" type="button">{L('Choose a file or saved photo', 'اختاري ملفاً أو صورة محفوظة')}</button>
            </div>
            <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onClick={(e) => e.stopPropagation()} onChange={(e) => { const f = e.target.files?.[0]; if (f) handle(f); e.target.value = ''; }} />
            <input ref={inputRef} type="file" accept="image/*,application/pdf,.pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) handle(f); e.target.value = ''; }} />
          </div>
          {err && <div className="err">{err}{fallback && <div style={{ marginTop: 6 }}><button className="btn sm" onClick={fallback}>{L('Continue with the typed version instead', 'تابع بالنسخة المكتوبة بدلاً منها')}</button></div>}</div>}
          <div>
            <div className="small b" style={{ marginBottom: 6 }}>{L('Or try a sample', 'أو جرّب عيّنة')}</div>
            <div className="samples">
              {(guideOnly ? SAMPLES.filter((x) => x.file === suggest) : [...SAMPLES].sort((a, b) => (b.file === suggest) - (a.file === suggest))).map((s) => (
                <button key={s.file} className={`sample${s.file === suggest ? ' tour-pick' : ''}`} onClick={() => pickSample(s)}>
                  {s.file === suggest && <span className="tour-tag">{guideOnly ? L('The guide’s paper: tap it', 'ورقة الجولة: اضغطي عليها') : L('Start with this one', 'ابدئي بهذه')}</span>}
                  <img src={`/samples/${s.file.replace(/\.(jpg|pdf)$/, '')}.thumb.jpg`} alt="" />
                  <span className="b">{isAr() && SAMPLE_AR[s.file] ? SAMPLE_AR[s.file][0] : s.name}</span>
                  <span className="xs muted">{s.group === 'story' ? L('Youssef’s story · ', 'قصة يوسف · ') : ''}{isAr() && SAMPLE_AR[s.file] ? SAMPLE_AR[s.file][1] : s.note}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="xs muted">{L('The file is read by an AI vision model on our server and is not stored there. Only the items you confirm are saved, in this browser. Demo: please do not upload real patient documents.', 'يقرأ الملفَّ نموذجُ رؤية بالذكاء الاصطناعي على خادمنا، ولا يُحفظ هناك. لا يُحفظ إلا ما تؤكده أنت، وفي هذا المتصفح فقط. نسخة تجريبية: من فضلك لا ترفع أوراق مرضى حقيقيين.')}</div>
        </>
      )}

      {step === 'reading' && (
        <div className="reading">
          {preview ? <img src={preview} alt={L('Uploaded page', 'الصفحة المرفوعة')} /> : <div className="ph" />}
          <div>
            <div className="b">{L(`Reading ${fileName}…`, 'نقرأ الورقة…')}</div>
            <div className="mono xs muted" style={{ marginTop: 6 }}>{preview ? L('AI vision model is reading the page', 'الذكاء الاصطناعي يقرأ الصفحة') : L('Preparing the page', 'نجهّز الصفحة')} · {(elapsed / 1000).toFixed(1)} s</div>
            <div className="bar"><span /></div>
          </div>
        </div>
      )}

      {step === 'confirm' && doc && (
        <div className="confirm">
          <div className="cprev">
            <img src={preview} alt={L('Uploaded page', 'الصفحة المرفوعة')} />
            <div className="mono xs muted">{fileName} · {L('read by', 'قرأها')} {reader.model} {L('in', 'في')} {(reader.ms / 1000).toFixed(1)} s{reader.pages > 1 ? ` · ${reader.pages} pages` : ''}</div>
          </div>
          <div className="cform">
            <div className="row2">
              <label className="xs muted">{L('Document type', 'نوع المستند')}
                <select value={doc.document_type} onChange={(e) => setDoc({ ...doc, document_type: e.target.value })}>{Object.entries(TYPE_LABEL()).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </label>
              <label className="xs muted">{L('Date on document', 'التاريخ على المستند')}<Field value={doc.document_date} onChange={(v) => setDoc({ ...doc, document_date: v })} /></label>
            </div>
            <div className={`idbox ${ident.ok ? 'ok' : 'bad'}`}>
              <b>{L('Printed on the document:', 'مكتوب على المستند:')}</b> {[doc.patient.name && `${L('name', 'الاسم')} ${doc.patient.name}`, doc.patient.age && `${L('age', 'العمر')} ${doc.patient.age}`, doc.patient.sex && `${L('sex', 'الجنس')} ${doc.patient.sex}`].filter(Boolean).join(' · ') || L('no name, age or sex', 'لا اسم ولا عمر ولا جنس')}
              {(doc.allergies_listed?.length > 0 || doc.no_allergies_stated) && <div style={{ marginTop: 3 }}><b>{L('Allergies printed:', 'الحساسية المكتوبة:')}</b> {doc.no_allergies_stated ? L('no known allergies', 'لا حساسية معروفة') : ''}{doc.allergies_listed?.length ? `${doc.no_allergies_stated ? ' · ' : ''}${doc.allergies_listed.join(', ')}` : ''} <span className="muted">{L('· compared with his record after you confirm', '· تُقارن بسجله بعد تأكيدك')}</span></div>}
              {!ident.ok && <div style={{ marginTop: 4 }}>⚠ {L(`This does not look like Youssef’s document (${ident.issues.join(', ')}). If you add it, the agent will keep it aside and ask the clinician to check it.`, `يبدو أن هذا المستند لا يخص يوسف (${ident.issues.join('، ')}). إن أضفته سيضعه المساعد جانباً ويطلب من الطبيب التحقق منه.`)}</div>}
            </div>
            {reader.empty && <div className="err">{L('The AI could not find medicines, test results or an imaging report on this page. You can type them below, or try a clearer photo.', 'لم يجد الذكاء الاصطناعي أدوية أو تحاليل أو تقرير أشعة في هذه الصفحة. يمكنك كتابتها بالأسفل، أو تجربة صورة أوضح.')}</div>}

            {(doc.follow_up || []).some((x) => x.as_written) && (
              <div style={{ marginBottom: 8 }}>
                <div className="small b">{L('Follow-up written on the document', 'المتابعة المكتوبة على المستند')}</div>
                <ul className="small" style={{ margin: '4px 0 0', paddingInlineStart: 18 }}>{doc.follow_up.filter((x) => x.as_written).map((x, i) => <li key={i}>“{x.as_written}”</li>)}</ul>
              </div>
            )}
            {(doc.document_type === 'prescription' || doc.medicines.length > 0) && (
              <div>
                <div className="small b">{L('Medicines', 'الأدوية')}</div>
                <div className="tblwrap"><table className="etbl medtbl">
                  <thead><tr><th>{L('Medicine as written', 'الدواء كما كُتب')}</th><th>{L('Dose', 'الجرعة')}</th><th>{L('How often', 'كم مرة')}</th><th>{L('How long', 'لكم يوم')}</th><th>{L('Recognised as', 'تعرّفنا عليه كـ')}</th><th /></tr></thead>
                  <tbody>{doc.medicines.map((x, i) => { const d = resolveDrug(x.name) || findDrugsInText(x.name)[0]; return (
                    <tr key={i}>
                      <td data-label={L('Medicine as written', 'الدواء كما كُتب')}><Field value={x.name} onChange={(v) => setMed(i, 'name', v)} w={150} />{x.instructions && <div className="xs muted" title={x.instructions}>“{x.instructions}”{x.instructions_en && x.instructions_en !== x.instructions ? ` → ${x.instructions_en}` : ''}</div>}</td>
                      <td data-label={L('Dose', 'الجرعة')}><Field value={x.dose} onChange={(v) => setMed(i, 'dose', v)} w={110} /></td>
                      <td data-label={L('How often', 'كم مرة')}><Field value={x.frequency} onChange={(v) => setMed(i, 'frequency', v)} w={100} /></td>
                      <td data-label={L('How long', 'لكم يوم')}><Field value={x.duration} onChange={(v) => setMed(i, 'duration', v)} w={70} /></td>
                      <td data-label={L('Recognised as', 'تعرّفنا عليه كـ')} className="xs">{d ? <span className="rtag okt">{d.generic} · {d.cls}</span> : <span className="rtag unk">{L('not in prototype dictionary', 'غير موجود في قاموسنا التجريبي')}</span>}</td>
                      <td><button className="btn ghost sm" aria-label="Remove" onClick={() => setDoc({ ...doc, medicines: doc.medicines.filter((_, j) => j !== i) })}>×</button></td>
                    </tr>); })}</tbody>
                </table></div>
                <button className="btn ghost sm" onClick={() => setDoc({ ...doc, medicines: [...doc.medicines, { ...emptyMed }] })}>{L('+ Add medicine', '+ أضف دواءً')}</button>
              </div>
            )}

            {(doc.document_type === 'lab_report' || doc.lab_tests.length > 0) && (
              <div>
                <div className="small b">{L('Test results', 'نتائج التحاليل')}</div>
                <div className="tblwrap"><table className="etbl">
                  <thead><tr><th>{L('Test', 'التحليل')}</th><th>{L('Result', 'النتيجة')}</th><th>{L('Unit', 'الوحدة')}</th><th>{L('Range printed on report', 'المدى المطبوع')}</th><th>{L('Flag on report', 'علامة في التقرير')}</th><th /></tr></thead>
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
                <button className="btn ghost sm" onClick={() => setDoc({ ...doc, lab_tests: [...doc.lab_tests, { ...emptyLab }] })}>{L('+ Add result', '+ أضف نتيجة')}</button>
              </div>
            )}

            {(doc.document_type === 'imaging_report' || doc.imaging) && (
              <div>
                <div className="small b">{L('Imaging report', 'تقرير الأشعة')}</div>
                <div className="row2">
                  <label className="xs muted">{L('Type', 'النوع')}<Field value={doc.imaging?.modality} onChange={(v) => setIm('modality', v)} /></label>
                  <label className="xs muted">{L('Body part', 'المنطقة')}<Field value={doc.imaging?.body_part} onChange={(v) => setIm('body_part', v)} /></label>
                </div>
                <label className="xs muted">{L('Impression (as written)', 'الخلاصة (كما كُتبت)')}<textarea rows="2" value={doc.imaging?.impression || ''} onChange={(e) => setIm('impression', e.target.value)} /></label>
                <label className="xs muted">{L('Findings (as written)', 'الوصف (كما كُتب)')}<textarea rows="3" value={doc.imaging?.findings || ''} onChange={(e) => setIm('findings', e.target.value)} /></label>
              </div>
            )}
            {doc.unreadable_parts && <div className="xs muted">{L('Could not read:', 'تعذّرت قراءة:')} {doc.unreadable_parts}</div>}
          </div>
          <div className="cfoot">
            <span className="xs muted">{L(<>Saved as <b>Document · AI-extracted · Parent-confirmed{edited ? ' (corrected)' : ''}</b>. The agent then runs a review cycle.</>, <>يُحفظ بعلامة <b>مستند · قرأه الذكاء الاصطناعي · أكّده الأهل{edited ? ' (مع تصحيح)' : ''}</b>. ثم يراجع المساعد قصته الصحية.</>)}</span>
            <div style={{ flex: 1 }} />
            <button className="btn" onClick={onClose}>{L('Discard', 'تجاهل')}</button>
            <button className="btn primary" disabled={busy || nItems === 0} onClick={confirm}>{L(`Confirm ${nItems} item${nItems === 1 ? '' : 's'} and add to Youssef’s record`, `أكّد ${nItems === 1 ? 'عنصراً واحداً' : `${nItems} عناصر`} وأضِفه إلى سجل يوسف`)}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
