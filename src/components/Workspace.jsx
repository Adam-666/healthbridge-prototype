import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { CONCERN_NOTE_A, CONCERN_NOTE_D, tourOn } from '../tour.js';
import Safe from './Safe.jsx';
import { project, openWatch, runCycle, storyNow, addMinutes, fetchCase, displayStatus } from '../client.js';
import { GUIDED, OPTIONAL_RECOVERY, DEMO_TODAY } from '../../lib/agent/case.js';
import { fmtMonth, gapText } from '../../lib/agent/memory.js';
import Timeline from './Timeline.jsx';
import Focus from './Focus.jsx';
import AgentPanel from './AgentPanel.jsx';
import WhatChanged, { reassessments } from './WhatChanged.jsx';
import FindingDrawer from './FindingDrawer.jsx';
import { ReviewDialog, ParentAnswerDialog, ParentHelpDialog, AddEventDialog, Recap } from './Dialogs.jsx';
import UploadDialog from './UploadDialog.jsx';
import ParentHome from './ParentHome.jsx';
import DoctorScreen from './DoctorScreen.jsx';
import WhyModal from './WhyModal.jsx';
import { L, isAr, setLang, stripIsolates } from '../i18n.js';
import { DoctorReport, EmergencyCard } from './Reports.jsx';
import { FhirDialog, ExecutionLog } from './Extras.jsx';
import { summary } from '../outputs.js';

// Arabic text for the guided demo (same steps and same actions as the English demo)
const GUIDED_AR = {
  memory: ['الذاكرة', 'هذا ملف يوسف الصحي كما تراه أسرته: الحساسية، والأمراض، والأدوية، وآخر التحاليل. ووراءه سبع سنوات من التقارير وملاحظات الأهل.'],
  rx: ['معلومة جديدة', 'اليوم وصف الطبيب مضاداً حيوياً لالتهاب الأذن. ارفع صورة الوصفة: يقرؤها الذكاء الاصطناعي، وتراجعها أنت، ثم ترى المساعد يضع خطته قبل أن يعمل.'],
  connect: ['الربط', 'وجد المساعد ورقتين قديمتين من 2022، واحدة من المستشفى وواحدة من الأهل، وربطهما بوصفة اليوم. افتح التنبيه لترى السبب.'],
  needinfo: ['الطبيب يسأل', 'الآن أنت الطبيب: شدة تفاعل 2022 غير معروفة. اختر «أحتاج معلومات إضافية» واسأل الأهل.'],
  answer: ['الأهل يجيبون', 'عُد إلى دور الأهل وأرسل الإجابة. سيعيد المساعد التقييم وحده.'],
  whatchanged1: ['ما الذي تغيّر', 'هذا هو القلب: كيف تغيّر التنبيه، وكيف تغيّرت خطوة المساعد التالية.'],
  accept1: ['الطبيب يقرر', 'اقبل التنبيه، وسجّل الحساسية كحقيقة طبية.'],
  lab: ['تحليل جديد', 'بعد الظهر وصلت نتيجة تحليل الكبد المعاد كملف PDF. ارفعه وشاهد المساعد يعيد تقييم تنبيه قديم، في الاتجاه المعاكس هذه المرة.'],
  accept2: ['الطبيب يقرر', 'راجع التنبيه الثاني واقبله مع ذكر السبب.'],
  outputs: ['النتائج', 'عدنا إلى صفحة العائلة. ملاحظة الطبيب وبطاقة الطوارئ تأتيان من الذاكرة نفسها: الحساسية التي أكدها الطبيب صارت على البطاقة، وكل تنبيه من الذكاء الاصطناعي عليه علامة.'],
  recap: ['الخلاصة', 'رأيت المساعد يتذكر ويخطط ويربط ويعيد التقييم ويتكيّف. جرّب الآن ملاحظتك أنت عن يوسف.'],
};
const ACTION_AR = { rx: 'ارفع صورة الوصفة', connect: 'افتح التنبيه', needinfo: 'الطبيب يراجع التنبيه', answer: 'أجِب كأحد الأهل', whatchanged1: 'افتح «ما الذي تغيّر»', accept1: 'راجِع التنبيه كطبيب', lab: 'ارفع التحليل (PDF)', outputs: 'افتح ملاحظة الطبيب', accept2: 'راجِع التنبيه الثاني كطبيب', recap: 'اعرض الخلاصة' };
// Typed versions of the multi-doctor samples, used only when the AI reader is busy
const PT = { name: 'Youssef Al-Rashid', age: '7 years', sex: 'Male' };
const M = (name, dose, frequency, generic, cls) => ({ name, dose, frequency, duration: '', instructions: '', instructions_en: '', change_stated: '', generic, cls });
const ER_TYPED = { document_type: 'other', patient: PT, document_date: '26 Nov 2026', issuer: "Demo Children's Hospital", department: 'Emergency', medicines_section: 'Discharge medications',
  medicines: [M('Depakine (valproate)', '250 mg', 'three times daily', 'valproate', 'antiseizure'), M('Paracetamol', '250 mg', 'every 6 hours if fever (max 4 doses a day)', 'paracetamol', 'analgesic')],
  follow_up: [{ as_written: 'Follow up with paediatric neurology within 1 week', type: 'visit', target: 'neurology', within: '1 week', within_days: 7 }, { as_written: 'Repeat liver function test (ALT) in 1 week', type: 'test', target: 'ALT', within: '1 week', within_days: 7 }],
  lab_tests: [], imaging: null, allergies_listed: ['Penicillin'], no_allergies_stated: false, unreadable_parts: '', text_addressed_to_ai: '' };
const PEDS_TYPED = { document_type: 'other', patient: PT, document_date: '04 Dec 2026', issuer: 'Demo Family Clinic', department: 'Paediatrics', diagnosis: '', reason_for_visit: 'Review after ear infection', medicines_section: 'Current medications',
  medicines: [M('Levetiracetam', '250 mg', 'twice daily', 'levetiracetam', 'antiseizure'), M('Depakine (valproate)', '250 mg', 'twice daily', 'valproate', 'antiseizure')],
  follow_up: [], lab_tests: [], imaging: null, allergies_listed: [], no_allergies_stated: false, unreadable_parts: '', text_addressed_to_ai: '' };
const NEURO2_TYPED = { document_type: 'prescription', patient: PT, document_date: '07 Dec 2026', issuer: 'Demo Neurology Centre', department: 'Neurology', medicines_section: 'Rx',
  medicines: [M('Depakine (valproate)', '250 mg', 'twice daily', 'valproate', 'antiseizure'), M('Tegretol (carbamazepine)', '100 mg', 'twice daily', 'carbamazepine', 'antiseizure')],
  follow_up: [{ as_written: 'Review in 4 weeks', type: 'visit', target: 'neurology', within: '4 weeks', within_days: 28 }], lab_tests: [], imaging: null, allergies_listed: [], no_allergies_stated: false, unreadable_parts: '', text_addressed_to_ai: '' };
// The open-concern story: a urine test, an ENT prescription for another reason, then a doctor's review of the urine result
const LT = (test, value, unit, range, low, high, flag = '') => ({ test, value_text: value, value: Number.isFinite(Number(value)) ? Number(value) : null, unit, range_text: range, range_low: low, range_high: high, flag_on_report: flag });
const URINE_TYPED = { document_type: 'lab_report', patient: PT, document_date: '02 Dec 2026', issuer: 'Demo Laboratory', department: 'Laboratory', medicines_section: '', medicines: [],
  follow_up: [{ as_written: 'Urine culture and sensitivity recommended', type: 'test', target: 'urine culture', within: '', within_days: null }],
  lab_tests: [LT('Pus cells (urine microscopy)', '18', '/HPF', '0 - 5', 0, 5, 'H'), LT('Red blood cells (urine)', '1', '/HPF', '0 - 3', 0, 3), LT('Nitrite (urine dipstick)', 'Negative', '', 'Negative', null, null)],
  imaging: null, allergies_listed: [], no_allergies_stated: false, unreadable_parts: '', text_addressed_to_ai: '' };
const CULTURE_TYPED = { document_type: 'lab_report', patient: PT, document_date: '05 Dec 2026', issuer: 'Demo Laboratory', department: 'Microbiology', diagnosis: '', medicines_section: '', medicines: [], follow_up: [],
  lab_tests: [LT('Pus cells (urine microscopy)', '18-20', '/HPF', '0 - 5', 0, 5, 'H'), LT('Red blood cells (urine)', '1-2', '/HPF', '0 - 3', 0, 3), LT('Bacteria (urine)', 'Many', '', '', null, null), LT('Urine culture', 'E. coli > 100,000 CFU/mL', '', '', null, null)],
  sensitivity: [['Nitrofurantoin', 'S'], ['Cefixime', 'S'], ['Ceftriaxone', 'S'], ['Amikacin', 'S'], ['Ciprofloxacin', 'I'], ['Ampicillin', 'R'], ['Amoxicillin-clavulanate', 'R'], ['Azithromycin', 'R'], ['Trimethoprim-sulfamethoxazole', 'R']].map(([antibiotic, result]) => ({ antibiotic, result })),
  imaging: null, allergies_listed: [], no_allergies_stated: false, unreadable_parts: '', text_addressed_to_ai: '' };
const ENT_TYPED = { document_type: 'prescription', patient: PT, document_date: '06 Dec 2026', issuer: 'Demo ENT Clinic', department: 'ENT', diagnosis: 'Acute sinusitis', medicines_section: 'Rx',
  medicines: [{ ...M('Azithromycin 200 mg/5 mL suspension', '5 mL', 'once daily', 'azithromycin', 'macrolide'), duration: '3 days' }, M('Voltaren 12.5 mg suppository', '1 suppository', 'if pain, up to twice daily', 'diclofenac', 'nsaid'), M('Saline nasal drops', '2 drops each nostril', 'as needed', '', '')],
  follow_up: [], lab_tests: [], imaging: null, allergies_listed: ['Penicillin'], no_allergies_stated: false, unreadable_parts: '', text_addressed_to_ai: '' };
const URO_TYPED = { document_type: 'prescription', patient: PT, document_date: '09 Dec 2026', issuer: 'Demo Urology Clinic', department: 'Paediatric Urology', diagnosis: 'Urinary tract infection (culture of 05 Dec reviewed)', medicines_section: 'Rx',
  medicines: [{ ...M('Nitrofurantoin 25 mg/5 mL suspension', '7.5 mL', 'four times daily', 'nitrofurantoin', 'nitrofuran'), duration: '7 days' }],
  follow_up: [{ as_written: 'Repeat urinalysis after the course', type: 'test', target: 'urinalysis', within: '', within_days: null }],
  lab_tests: [], imaging: null, allergies_listed: ['Penicillin'], no_allergies_stated: false, unreadable_parts: '', text_addressed_to_ai: '' };
const TYPED_DOCS = { 'rx-neuro2-youssef.jpg': NEURO2_TYPED, 'er-discharge-youssef.jpg': ER_TYPED, 'peds-visit-youssef.jpg': PEDS_TYPED, 'lab-urine-youssef.jpg': URINE_TYPED, 'lab-culture-youssef.jpg': CULTURE_TYPED, 'rx-ent-youssef.jpg': ENT_TYPED, 'uro-visit-youssef.jpg': URO_TYPED };
// The typed version of the synthetic chest X-ray sample, used only when the AI reader is busy
const XRAY_TYPED = { document_type: 'imaging_report', date: '2026-12-09', patient: { name: 'Youssef Al-Rashid', age: '7 years', sex: 'Male' }, medicines: [], lab_tests: [], no_allergies_stated: false, unreadable_parts: '',
  imaging: { modality: 'Chest X-ray, PA view', body_part: 'Chest', findings: 'Both lungs are clear. No focal consolidation. No pleural effusion. No pneumothorax. Heart size is normal.', impression: 'Normal chest X-ray. No radiological sign of pneumonia.' } };
// quick answers for “Update” on an open item (the family may also write anything; the model reads it)
const ITEM_CHOICES = [{ en: 'A doctor reviewed it', ar: 'راجعه الطبيب' }, { en: 'We went to another doctor', ar: 'ذهبنا لطبيب آخر' }, { en: 'The doctor said it is not needed', ar: 'الطبيب قال لا داعي' }, { en: 'Still following up, we have an appointment', ar: 'ما زلنا نتابع، وعندنا موعد' }, { en: 'He is better', ar: 'تحسّن' }];
const qText = (r) => (isAr() ? r.question_ar || r.question : r.question);
const CONCEPTS = ['Plan', 'Observation memory', 'Provenance', 'Reassessment', 'Adaptation'];
const G = Object.fromEntries(GUIDED.map((s, i) => [s.id, { ...s, index: i }]));
const CLIN = { source: 'clinician', label: 'Clinician review', chain: ['Clinician'] };
const STEP_VIEW = { memory: 'home', rx: 'home', outputs: 'home', recap: 'home' };
const GUIDED_TIMES = { needinfo: '2026-12-09T11:05', accept1: '2026-12-09T11:38', accept2: '2026-12-09T15:20' };

function runView(run, log) {
  if (!run) return null;
  const trig = log.find((e) => e.id === run.data.trigger);
  return { ...run.data, storyTime: trig?.t, retrieved: new Set(run.data.activity.flatMap((a) => a.retrieved || [])), triggerId: run.data.trigger };
}

export default function Workspace({ session, onChange, onReset }) {
  const { log, guide, role } = session;
  const ref = useRef(session);
  ref.current = session;
  const m = useMemo(() => project(log), [log]);
  const now = storyNow(log);
  const [live, setLive] = useState(null);
  const [error, setError] = useState(null);
  const inFlight = useRef(false);
  const [retryInput, setRetryInput] = useState(null);
  const [zoom, setZoom] = useState('8y');
  const [drawer, setDrawer] = useState(null);
  const [why, setWhy] = useState(null);
  const [review, setReview] = useState(null);
  const [changed, setChanged] = useState(null);
  const [answer, setAnswer] = useState(null);
  const [help, setHelp] = useState(null);
  const [guideOn, setGuideOn] = useState(false); // the parent screen's step-by-step guide is running
  const [helpSeen, setHelpSeen] = useState(() => new Set());
  const [adding, setAdding] = useState(null);
  const [upload, setUpload] = useState(null);
  const [doctor, setDoctor] = useState(false);
  const [emergency, setEmergency] = useState(false);
  const [fhir, setFhir] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const view = session.view || 'home';
  const setView = (v) => onChange({ ...ref.current, view: v });
  const s = useMemo(() => summary(m, now), [m, now]);
  const [recap, setRecap] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // the work page and its side pages (explore what it found, his medicines, the next visit, how he is today, about)
  const [page, setPage] = useState(() => (new URLSearchParams(window.location.search).get('tour') === '1' ? 'explore' : null));
  const [noteSignal, setNoteSignal] = useState(0);
  const [navMore, setNavMore] = useState(false);
  const [mobMore, setMobMore] = useState(false); // phones: the “More” sheet above the bottom bar
  const busy = Boolean(live?.running);

  const runs = log.filter((e) => e.kind === 'run');
  const lastRun = [...runs].reverse().find((r) => r.data.mode === 'live') || null;
  const shown = live || runView(lastRun, log);
  const lit = new Set([...runs.filter((r) => r.data.mode === 'live').flatMap((r) => r.data.concepts), ...(live?.concepts || [])]);
  const step = guide.on ? GUIDED[guide.step] : null;
  const guided = guide.on && !!step; // a guide that has run out of steps no longer blocks the screen
  const set = (patch) => onChange({ ...session, ...patch });
  useEffect(() => { if (guide.on && step) { const want = STEP_VIEW[step.id] || 'agent'; if (want !== (ref.current.view || 'home')) setView(want); } }, [guide.on, guide.step]); // eslint-disable-line react-hooks/exhaustive-deps
  const advance = (fromId) => { if (guide.on && GUIDED[guide.step]?.id === fromId) set({ guide: { ...guide, step: guide.step + 1 } }); };

  // ---- what is in focus ----
  const lastVersions = lastRun ? log.filter((e) => e.kind === 'finding_version' && e.data.cycle === lastRun.data.cycle) : [];
  const focusV = live ? null : lastVersions[0] || null;
  const fresh = new Set(live ? [] : [lastRun?.data.trigger, ...lastVersions.map((v) => v.id)].filter(Boolean));
  const highlight = new Set(shown ? [...shown.retrieved, shown.triggerId].filter(Boolean) : []);
  let links = [];
  let connection = null;
  if (focusV) {
    const prev = log.find((e) => e.kind === 'finding_version' && e.data.finding === focusV.data.finding && e.data.version === focusV.data.version - 1);
    const ids = focusV.data.rows && prev ? focusV.data.rows.filter((r) => prev.data.rows?.find((x) => x.key === r.key)?.status !== r.status).flatMap((r) => r.ids) : focusV.data.links || focusV.data.evidence;
    links = ids.map((id) => [id, focusV.id]);
    ids.forEach((id) => highlight.add(id));
    const c = focusV.data.connected;
    if (c) {
      const byId = Object.fromEntries(log.map((e) => [e.id, e]));
      connection = { text: `${fmtMonth(byId[c.from[0]].t)} parent note ↔ ${fmtMonth(byId[c.from[1]].t)} hospital report ↔ today’s prescription`, gap: c.gap || gapText(byId[c.from[0]].t, byId[c.to].t) };
    }
  } else if (live?.connection) {
    links = live.connection.from.map((id) => [id, live.connection.to]);
    const byId = Object.fromEntries(log.map((e) => [e.id, e]));
    if (byId[live.connection.from[0]]) connection = { text: `${fmtMonth(byId[live.connection.from[0]].t)} parent note ↔ ${byId[live.connection.from[1]] ? fmtMonth(byId[live.connection.from[1]].t) : ''} hospital report ↔ today’s prescription`, gap: live.connection.gap };
  }
  const focusIds = live ? [...highlight] : focusV ? [...new Set([...highlight, ...focusV.data.evidence])] : [...m.records.slice(-2), ...m.observations.slice(-2)].map((e) => e.id);
  const findingIds = live ? [...new Set(live.findings)] : m.findingOrder;

  // ---- run one agent cycle, streaming real events ----
  async function submit(input, after) {
    // invisible direction marks from the Arabic screen text never reach the agent or the record
    if (input?.data) input = { ...input, data: Object.fromEntries(Object.entries(input.data).map(([k, v]) => [k, stripIsolates(v)])) };
    if (inFlight.current) return; // one agent run at a time: a double click never sends the same request twice
    inFlight.current = true;
    setError(null); setRetryInput({ input, after });
    const state = { running: true, cycle: '…', storyTime: input.t, plan: [], activity: [], retrieved: new Set(), concepts: [], findings: [], changes: [], understood: null };
    setLive({ ...state });
    const push = () => setLive({ ...state, plan: [...state.plan], activity: [...state.activity], retrieved: new Set(state.retrieved) });
    try {
      const created = await runCycle(ref.current.log, input, (ev) => {
        switch (ev.type) {
          case 'cycle_start': state.cycle = ev.cycle; state.triggerId = ev.trigger.id; break;
          case 'understood': state.understood = ev.text; state.understood_ar = ev.ar; state.understood_by = ev.method; break;
          case 'plan': state.plan = ev.items.map((i) => ({ ...i })); state.planner = ev.planner; break;
          case 'plan_item': state.plan = state.plan.map((p) => (p.id === ev.id ? { ...p, status: ev.status, result: ev.result } : p)); break;
          case 'plan_add': { const i = state.plan.findIndex((p) => p.id === ev.after); state.plan.splice(i + 1, 0, ev.item); break; }
          case 'activity': state.activity.push(ev); (ev.retrieved || []).forEach((id) => state.retrieved.add(id)); if (ev.connection) state.connection = ev.connection; if (ev.external) state.external = [...(state.external || []), ev.external]; break;
          case 'concept': state.concepts.push(ev.concept); break;
          case 'finding_version': state.findings.push(ev.finding); break;
          case 'watch': state.changes = ev.changes; break;
          case 'cycle_end': state.stats = ev.stats; break;
          default: break;
        }
        push();
      });
      const cur = ref.current;
      const next = { ...cur, guide: { ...cur.guide }, log: [...cur.log, ...created] };
      if (after) after(next, created);
      onChange(next);
      setLive(null); setRetryInput(null);
      const re = created.find((e) => e.kind === 'finding_version' && e.data.version > 1);
      if (re && cur.view === 'agent') setChanged(re.id); // the doctor screen opens What changed; the parent screen explains in plain steps
    } catch (e) {
      setLive({ ...state, running: false });
      setError(e.name === 'AccessError' || /access code/i.test(e.message || '') ? `${e.message} Reload the page, enter the access code, then choose “Resume previous session”.` : `${e.message || 'The agent run failed'}. Nothing was saved, so you can retry safely.`);
    } finally {
      inFlight.current = false;
    }
  }
  const advanceIn = (stepId) => (next) => { if (next.guide.on && GUIDED[next.guide.step]?.id === stepId) next.guide = { ...next.guide, step: next.guide.step + 1 }; };

  function openReview(fid, preset = {}) {
    if (role !== 'clinician') set({ role: 'clinician' });
    setDrawer(null); setChanged(null); setReview({ fid, preset });
  }
  function submitReview(data) {
    const stepId = guide.on ? GUIDED[guide.step]?.id : null;
    const t = GUIDED_TIMES[stepId] && ['needinfo', 'accept1', 'accept2'].includes(stepId) ? GUIDED_TIMES[stepId] : addMinutes(now, 5);
    setReview(null);
    submit({ kind: 'review', layer: 'decision', t, provenance: CLIN, data }, stepId ? advanceIn(stepId) : null);
  }
  const openQuestion = Object.values(m.infoRequests).find((r) => !r.answered);
  // a question the parent can answer only by naming the medicine or saying what happened opens a pop-up once
  const helpQuestion = Object.values(m.infoRequests).find((r) => !r.answered && (r.kind === 'identify' || r.kind === 'unclear'));
  useEffect(() => {
    // during the guide nothing opens by itself: the guide decides what comes next
    if (helpQuestion && !guided && !busy && !guideOn && !helpSeen.has(helpQuestion.id)) { setHelp(helpQuestion); setHelpSeen((s) => new Set(s).add(helpQuestion.id)); }
  }, [helpQuestion?.id, busy, guided, guideOn]); // eslint-disable-line react-hooks/exhaustive-deps

  function guideAction() {
    switch (step?.id) {
      case 'rx': return setUpload({ preset: 'rx-youssef-handwritten.jpg', guided: 'rx' });
      case 'connect': return setDrawer('F1');
      case 'needinfo': return openReview('F1', { action: 'need_info', question: L('How serious was the 2022 reaction? Was emergency treatment needed?', 'ما مدى شدة تفاعل 2022؟ هل احتاج علاجاً طارئاً؟'), reason: L('Severity of the earlier reaction decides the next step.', 'شدة التفاعل السابق تحدد الخطوة التالية.') });
      case 'answer': set({ role: 'parent' }); return setAnswer({ question: openQuestion ? qText(openQuestion) : '', preset: L(G.answer.input.data.text, 'نعم. أعطوه حقنة في العيادة وراقبوه عدة ساعات.'), finding: 'F1', guided: true });
      case 'whatchanged1': return setChanged(reassessments(log).slice(-1)[0]?.id);
      case 'accept1': return openReview('F1', { action: 'accept', reason: L('Consistent with evidence. Antibiotic stopped; family advised.', 'متّسق مع الأدلة. أُوقف المضاد الحيوي وأُبلغت الأسرة.'), record_fact: true });
      case 'lab': return setUpload({ preset: 'lab-liver-youssef.pdf', guided: 'lab' });
      case 'accept2': return openReview('F2', { action: 'accept', reason: L('Consistent with evidence: liver test normal; follow the drowsiness after the infection.', 'متّسق مع الأدلة: تحليل الكبد طبيعي، ونتابع النعاس بعد انتهاء الالتهاب.') });
      case 'outputs': return setDoctor(true);
      case 'recap': return setRecap(true);
      default: return null;
    }
  }
  const ACTION_LABEL = { rx: 'Upload the prescription photo', connect: 'Open the alert', needinfo: 'Doctor reviews the alert', answer: 'Answer as the parent', whatchanged1: 'Open What changed', accept1: 'Review F1 as clinician', lab: 'Upload the lab report (PDF)', outputs: 'Open the doctor report', accept2: 'Review F2 as clinician', recap: 'Show the recap' };
  const freeNext = ['memory', 'connect', 'whatchanged1', 'outputs'].includes(step?.id);
  const recoveryDone = m.observations.some((o) => o.data.text === OPTIONAL_RECOVERY.data.text);

  function addDocument(data, guidedId, answersRequest) {
    setUpload(null);
    const type = data.document.document_type;
    const label = { prescription: 'Photo of prescription', lab_report: 'Lab report', imaging_report: 'Imaging report' }[type] || 'Uploaded document';
    const prov = { source: 'document', label, chain: ['Document', 'AI-extracted', data.edited ? 'Parent-corrected' : 'Parent-confirmed'] };
    const t = guidedId ? G[guidedId].input.t : addMinutes(now, 10);
    submit({ kind: 'document', layer: 'record', t, provenance: prov, data: answersRequest ? { ...data, answers_request: answersRequest } : data }, guidedId ? advanceIn(guidedId) : null);
  }
  function typedFallback(guidedId) { setUpload(null); submit(G[guidedId].input, advanceIn(guidedId)); }

  // each “try” starts from Youssef's original file, so earlier tries never change what the next one shows
  async function startFresh() {
    const log = await fetchCase();
    const s = { ...ref.current, log, view: 'home', role: 'parent' };
    // the heavy re-render of a fresh file runs as a transition, so the tap itself answers at once
    ref.current = s; startTransition(() => onChange(s));
    await new Promise((r) => setTimeout(r, 0));
  }
  async function trySample(file) {
    if (busy) return;
    try {
      await startFresh();
      // the paediatric visit only shows its point after the emergency visit asked for a neurology follow-up
      if (file === 'peds-visit-youssef.jpg') await submit({ kind: 'document', layer: 'record', t: addMinutes(storyNow(ref.current.log), 5), provenance: { source: 'document', label: 'Uploaded document', chain: ['Document', 'AI-extracted', 'Parent-confirmed'] }, data: { document: TYPED_DOCS['er-discharge-youssef.jpg'], file_name: 'er-discharge-youssef.jpg', edited: false, reader: { model: 'typed version', ms: 0, pages: 1 } } });
      setUpload({ preset: file });
    } catch (e) { setError(e.message); }
  }
  // the open-concern story up to the moment the family says he is better (that note is typed in front of the judge)
  async function prepConcern(withGone) {
    const typed = (file) => ({ kind: 'document', layer: 'record', t: addMinutes(storyNow(ref.current.log), 5), provenance: { source: 'document', label: 'Uploaded document', chain: ['Document', 'AI-extracted', 'Parent-confirmed'] }, data: { document: TYPED_DOCS[file], file_name: file, edited: false, reader: { model: 'typed version', ms: 0, pages: 1 } } });
    const note = (text, t) => ({ kind: 'observation', layer: 'observation', t: t || addMinutes(storyNow(ref.current.log), 10), provenance: { source: 'parent', label: 'Parent observation log', chain: ['Parent'] }, data: { text } });
    await startFresh();
    await submit(note(CONCERN_NOTE_A()));
    await submit(typed('lab-culture-youssef.jpg'));
    await submit(typed('rx-ent-youssef.jpg'));
    if (withGone) await submit(note(CONCERN_NOTE_D()));
  }
  async function tryConcern() { if (busy) return; try { await prepConcern(false); } catch (e) { setError(e.message); throw e; } }
  async function tryConcernDoc() { if (busy) return; try { await prepConcern(true); setUpload({ preset: 'uro-visit-youssef.jpg' }); } catch (e) { setError(e.message); } }
  async function tryNote(text) { if (busy) return; try { await startFresh(); } catch (e) { setError(e.message); throw e; } }

  function addEvent(kind, data) {
    setAdding(null);
    if (data && typeof data.text === 'string') data = { ...data, text: stripIsolates(data.text) }; // invisible direction marks never reach the agent
    const t = addMinutes(storyNow(ref.current.log), 10); // the current log, even when called right after a fresh start
    const prov = { prescription: { source: 'document', label: 'Photo of prescription', chain: ['Document', 'AI-extracted', 'Parent-confirmed'] }, lab_result: { source: 'document', label: 'Lab report', chain: ['Document'] }, observation: { source: 'parent', label: 'Parent observation log', chain: ['Parent'] }, diagnosis: { source: 'clinician', label: 'Clinic visit', chain: ['Clinician'] } }[kind];
    submit({ kind, layer: kind === 'observation' ? 'observation' : 'record', t, provenance: prov, data });
  }

  return (
    <div className="ws">
      <div className="shell">
        {(
        <header className="hdr">
          <div className="hdr1">
            <div className="logo"><img src="/icon-192.png" alt="" /><div><div className="brand" style={{ fontSize: 18 }}>HealthBridge <span>AI</span></div></div></div>
            <span className="pchip">{L(<><b>Youssef, {s.age}y</b> · Epilepsy &amp; medication allergy<span className="xs muted"> · synthetic</span></>, <><b>يوسف، {s.age} سنوات</b> · صرع وحساسية من دواء<span className="xs muted"> · طفل تجريبي</span></>)}</span>
            <span className="mono xs muted">{L('Demo date', 'تاريخ التجربة')} · {now.slice(0, 10) === DEMO_TODAY ? L('Wed 9 Dec 2026', 'الأربعاء 9 ديسمبر 2026') : now.slice(0, 10)} · {now.slice(11, 16)}</span>
            <div style={{ flex: 1 }} />
            <button className="hbtn" onClick={() => setLang(isAr() ? 'en' : 'ar')} title={L('Switch to Arabic', 'التبديل إلى الإنجليزية')}><b>{isAr() ? 'English' : 'العربية'}</b></button>
          </div>
          {/* one icon bar, like the phone's: the main places always visible, the emergency card always in reach, the rest under “More” */}
          {(() => {
            const toReview = m.findingOrder.filter((fid) => !/^(Closed|Dismissed|Accepted)/.test(displayStatus(m, fid) || '')).length; // the same count as the doctor screen: a result that arrived still waits for the doctor's confirmation
            const go = (pg) => { setNavMore(false); setMobMore(false); setPage(pg); set({ view: 'home', role: 'parent' }); window.scrollTo({ top: 0, behavior: 'smooth' }); };
            const items = [
              ['home', '🏠', L('Youssef’s file', 'ملف يوسف'), () => go(null), view === 'home' && !page],
              ['report', '📄', L('Report', 'تقرير'), () => { setNavMore(false); setUpload({}); }, false, busy],
              ['note', '✍️', L('Note', 'ملاحظة'), () => { go(null); setNoteSignal((n) => n + 1); }, false, busy],
              ['explore', '✨', L('What it found', 'ما توصّل إليه'), () => go('explore'), view === 'home' && page === 'explore'],
              ['meds', '💊', L('His medicines', 'أدويته'), () => go('meds'), view === 'home' && page === 'meds'],
              ['visit', '📋', L('Next visit', 'الزيارة القادمة'), () => go('visit'), view === 'home' && page === 'visit'],
              ['doctor', '🩺', L('Doctor', 'الطبيب'), () => { setNavMore(false); setPage(null); set({ view: 'agent', role: 'clinician' }); }, view === 'agent', false, toReview],
              ['log', '🧾', L('Agent log', 'سجل الوكيل'), () => { setNavMore(false); setLogOpen(true); }, false],
              ['sos', '🆘', L('Emergency', 'الطوارئ'), () => { setNavMore(false); setEmergency(true); }, false],
            ];
            return (<>
              <nav className="navbar" aria-label={L('Main menu', 'القائمة الرئيسية')}>
                {items.map(([k, ic, label, act, on, dis, badge]) => (
                  <button key={k} className={`nav-it${on ? ' on' : ''}${k === 'sos' ? ' sos' : ''}`} aria-current={on ? 'page' : undefined} onClick={act} disabled={Boolean(dis)} {...(k === 'doctor' ? { 'data-tour': 'doctor' } : {})}>
                    <span className="nav-ic" aria-hidden="true">{ic}</span><span className="nav-l">{label}</span>{badge > 0 && <span className="nav-bd" aria-label={L(`${badge} to review`, `${badge} للمراجعة`)}>{badge}</span>}
                  </button>
                ))}
                <div className="nav-morewrap">
                  <button className={`nav-it${navMore ? ' on' : ''}`} aria-expanded={navMore} onClick={() => { setNavMore((v) => !v); setConfirmReset(false); }}><span className="nav-ic" aria-hidden="true">⋯</span><span className="nav-l">{L('More', 'المزيد')}</span></button>
                </div>
              </nav>
              <div className="nav-anchor">
                  {navMore && (
                    <div className="nav-menu" role="menu">
                      <button role="menuitem" onClick={() => go('today')}>😊 {L('How he is today', 'حالته اليوم')}</button>
                      <button role="menuitem" onClick={() => { setNavMore(false); setFhir(true); }} title="FHIR is the international standard for exchanging health data between systems. Export the confirmed data as an HL7 FHIR R4 file.">📤 {L('Health-record export (FHIR)', 'تصدير السجل الصحي (FHIR)')}</button>
                      <button role="menuitem" onClick={() => go('about')}>ℹ️ {L('About the app (HealthBridge AI)', 'عن التطبيق (HealthBridge AI)')}</button>
                      {confirmReset
                        ? <div className="nav-confirm"><span className="xs">{L('Clear the memory in this browser and start again?', 'مسح الذاكرة من هذا المتصفح والبدء من جديد؟')}</span><div style={{ display: 'flex', gap: 6 }}><button className="btn sm primary" onClick={onReset}>{L('Yes, start again', 'نعم، ابدأ من جديد')}</button><button className="btn sm" onClick={() => setConfirmReset(false)}>{L('Cancel', 'إلغاء')}</button></div></div>
                        : <button role="menuitem" onClick={() => setConfirmReset(true)}>↺ {L('Start again', 'البدء من جديد')}</button>}
                    </div>
                  )}
              </div>
              {/* phones: the icon bar above is hidden; five actions stay within reach at the bottom, the rest under “More” */}
              <nav className="ph-bottom ws-bottom" aria-label={L('Quick actions', 'اختصارات')}>
                <button onClick={() => { setMobMore(false); setUpload({}); }} disabled={busy}><span>📄</span>{L('Report', 'تقرير')}</button>
                <button onClick={() => { go(null); setNoteSignal((n) => n + 1); }} disabled={busy}><span>✍️</span>{L('Note', 'ملاحظة')}</button>
                <button onClick={() => { go(null); setTimeout(() => { const el = document.getElementById('ph-story'); el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); el?.classList.add('ph-flash'); setTimeout(() => el?.classList.remove('ph-flash'), 1400); }, 150); }}><span>💚</span>{L('Understood', 'ماذا فهمنا')}</button>
                <button data-tour="doctor" className={view === 'agent' ? 'on' : ''} onClick={() => { setMobMore(false); setPage(null); set({ view: 'agent', role: 'clinician' }); window.scrollTo({ top: 0 }); }}><span>🩺</span>{L('Doctor', 'الطبيب')}{toReview > 0 && <i className="ph-badge" aria-label={L(`${toReview} to review`, `${toReview} للمراجعة`)}>{toReview}</i>}</button>
                <button aria-expanded={mobMore} className={mobMore ? 'on' : ''} onClick={() => { setMobMore((v) => !v); setConfirmReset(false); }}><span>⋯</span>{L('More', 'المزيد')}</button>
              </nav>
              {mobMore && (
                <div className="ws-sheet-back" onClick={() => setMobMore(false)}>
                  <div className="ws-sheet" role="menu" onClick={(e) => e.stopPropagation()}>
                    {items.filter(([k]) => ['home', 'explore', 'meds', 'visit', 'log', 'sos'].includes(k)).map(([k, ic, label, act]) => (
                      <button key={k} role="menuitem" className={k === 'sos' ? 'sos' : ''} onClick={() => { setMobMore(false); act(); }}><span aria-hidden="true">{ic}</span>{label}</button>
                    ))}
                    <button role="menuitem" onClick={() => { setMobMore(false); setFhir(true); }}><span aria-hidden="true">📤</span>{L('Health-record export (FHIR)', 'تصدير السجل الصحي (FHIR)')}</button>
                    <button role="menuitem" onClick={() => go('today')}><span aria-hidden="true">😊</span>{L('How he is today', 'حالته اليوم')}</button>
                    <button role="menuitem" onClick={() => go('about')}><span aria-hidden="true">ℹ️</span>{L('About the app (HealthBridge AI)', 'عن التطبيق (HealthBridge AI)')}</button>
                    {confirmReset
                      ? <div className="nav-confirm"><span className="xs">{L('Clear the memory in this browser and start again?', 'مسح الذاكرة من هذا المتصفح والبدء من جديد؟')}</span><div style={{ display: 'flex', gap: 6 }}><button className="btn sm primary" onClick={() => { setMobMore(false); onReset(); }}>{L('Yes, start again', 'نعم، ابدأ من جديد')}</button><button className="btn sm" onClick={() => setConfirmReset(false)}>{L('Cancel', 'إلغاء')}</button></div></div>
                      : <button role="menuitem" onClick={() => setConfirmReset(true)}><span aria-hidden="true">↺</span>{L('Reset demo', 'إعادة ضبط النسخة التجريبية')}</button>}
                  </div>
                </div>
              )}
              </>
            );
          })()}
        </header>
        )}

        {false && step && ( /* the guided tour is retired: judges try the three sample buttons themselves */
          <div className="guide">
            <span className="step">{isAr() ? `الخطوة ${guide.step + 1} من ${GUIDED.length} · ${GUIDED_AR[step.id]?.[0] || ''}` : `STEP ${guide.step + 1} OF ${GUIDED.length} · ${step.title.toUpperCase()}`}</span>
            <span className="txt">{isAr() ? GUIDED_AR[step.id]?.[1] || step.text : step.text}</span>
            {ACTION_LABEL[step.id] && <button className="btn mint" onClick={guideAction} disabled={busy}>{isAr() ? ACTION_AR[step.id] : ACTION_LABEL[step.id]}</button>}
            {freeNext && <button className="btn mint" style={{ background: 'transparent', color: 'var(--mint)', border: '1px solid var(--mint)' }} onClick={() => advance(step.id)} disabled={busy}>{L('Next', 'التالي')}</button>}
            <button className="btn ghost" style={{ color: 'var(--dark-m)' }} onClick={() => set({ guide: { ...guide, on: false } })}>{L('Exit guide', 'إنهاء الجولة')}</button>
          </div>
        )}

        {view === 'home' ? (
          <Safe><ParentHome page={page} onPage={(pg) => { setPage(pg); window.scrollTo({ top: 0, behavior: 'smooth' }); }} noteSignal={noteSignal} s={s} m={m} now={now} lastRun={lastRun} live={live} error={error} busy={busy} onRetry={() => retryInput && submit(retryInput.input, retryInput.after)}
            onUpload={() => setUpload({})}
            onGuide={(v) => { tourOn.set(v); setGuideOn(Boolean(v)); if (v) setHelp(null); }} onGuideStart={async () => { if (busy) return false; try { await startFresh(); return true; } catch (e) { setError(e.message); return false; } }} onTrySample={trySample} onTryNote={tryNote} onTryConcern={tryConcern} onTryConcernDoc={tryConcernDoc} judge={session.tour ?? /[?&]tour/.test(window.location.search)} onJudge={(v) => set({ tour: v })} onShowDoctor={() => set({ view: 'agent', role: 'clinician' })} onFhir={() => setFhir(true)} onSendNote={(text) => addEvent('observation', { text })} onSendInput={(data) => addEvent('observation', data)} onDoctor={() => setDoctor(true)} onEmergency={() => setEmergency(true)}
            onUpdateItem={(fid, text) => setAnswer({ itemId: fid, question: text, preset: '', by: 'ai', title: L('Update', 'تحديث'), asker: L('YOUR UPDATE ON', 'تحديثكم على'), choices: ITEM_CHOICES })}
            onAnswer={(id) => { const r = m.infoRequests[id] || openQuestion; if (!r) return; if (r.kind === 'identify' || r.kind === 'unclear') setHelp(r); else setAnswer({ id: r.id, question: qText(r), preset: '', finding: r.finding, by: r.by, choices: r.choices || [] }); }} /></Safe>
        ) : (<>
        <button className="backfam" onClick={() => { setPage(null); set({ view: 'home', role: 'parent' }); }}>{isAr() ? '→' : '←'} {L('Back to the family screen', 'العودة إلى شاشة الأسرة')}</button>
        <Safe><DoctorScreen s={s} m={m} run={shown} live={live} busy={busy} onReview={(fid, preset) => openReview(fid, preset)} onWhy={setDrawer} onExplain={setWhy} onChanged={(fid) => { const f = m.findings[fid]; if (f?.versions.length > 1) setChanged(f.latest.id); }}>
        <div className="backhome"><span>{L('How the agent works on the same memory: timeline, plan before acting, real execution events, evidence and what changed.', 'كيف يعمل المساعد على الذاكرة نفسها: الخط الزمني، والخطة قبل التنفيذ، وخطوات التنفيذ الفعلية، والأدلة، وما الذي تغيّر.')}</span></div>
        <div className="body" dir="ltr">
          <div className="main">
            <Timeline m={m} now={now} zoom={zoom} setZoom={setZoom} highlight={highlight} fresh={fresh} links={links} connection={connection} onPick={(e) => (e.kind === 'finding_version' ? setDrawer(e.data.finding) : null)} />
            <Focus m={m} now={now} ids={focusIds} hit={highlight} findingIds={findingIds.filter((f) => m.findings[f])} onOpen={setDrawer} />
          </div>
          <div className="side">
            <AgentPanel run={shown} running={busy} watch={openWatch(m)} lastChanges={shown?.watch_changes || live?.changes} error={error} onRetry={() => retryInput && submit(retryInput.input, retryInput.after)} />
          </div>
        </div>

        <div className="eventbar">
          <span className="small b">{L('New information', 'معلومة جديدة')}</span>
          <button className="btn sm upload" disabled={busy || guided} onClick={() => setUpload({})}>{L('Upload document', 'ارفع مستنداً')}</button>
          {[['prescription', L('Prescription', 'وصفة')], ['lab_result', L('Lab result', 'نتيجة تحليل')], ['observation', L('Parent observation', 'ملاحظة من الأهل')], ['diagnosis', L('Medical report', 'تقرير طبي')]].map(([k, l]) => (
            <button key={k} className={`btn sm${k === 'observation' ? ' obs' : ''}`} disabled={busy || guided} onClick={() => setAdding(k)}>{l}</button>
          ))}
          {helpQuestion && !guided && <button className="btn sm warn" disabled={busy} onClick={() => setHelp(helpQuestion)}>{L('The agent needs your help', 'المساعد يحتاج مساعدتك')}</button>}
          {openQuestion && !helpQuestion && !guided && <button className="btn sm obs" disabled={busy} onClick={() => setAnswer({ id: openQuestion.id, question: qText(openQuestion), preset: '', finding: openQuestion.finding, by: openQuestion.by, choices: openQuestion.choices || [] })}>{openQuestion.by ? L('Answer the agent’s question', 'أجِب عن سؤال المساعد') : L('Answer the doctor’s question', 'أجِب عن سؤال الطبيب')}</button>}
          <div style={{ flex: 1 }} />
          {guided ? <span className="xs muted">{L('Guided demo · use the green button above', 'جولة مرشدة · استخدم الزر الأخضر في الأعلى')}</span> : !recoveryDone && m.acute && <button className="btn sm" disabled={busy} onClick={() => submit(OPTIONAL_RECOVERY)}>{L('Optional · 20 Dec: parent reports recovery', 'اختياري · 20 ديسمبر: الأهل يبلغون بتحسّنه')}</button>}
        </div>
        </DoctorScreen></Safe>
        </>)}
      </div>
      <div className="footer foot2"><span>{L('HealthBridge AI · demo environment · synthetic data · not a substitute for a doctor, who decides · not for real clinical use · prototype rules are not clinically validated · memory stays in this browser', 'HealthBridge AI · نسخة تجريبية · بيانات تجريبية · لا تغني عن الطبيب، والقرار له · ليست للاستخدام الطبي الحقيقي · القواعد لم تُعتمد طبياً بعد · الذاكرة تبقى في هذا المتصفح')}</span><span>{L('Built with pediatric medication-safety and human-oversight principles', 'مبني على مبادئ سلامة أدوية الأطفال وإشراف الطبيب')}</span></div>

      {drawer && <FindingDrawer m={m} fid={drawer} now={now} role={role} onClose={() => setDrawer(null)} onReview={(fid) => openReview(fid)} onWhatChanged={(id) => { setDrawer(null); setChanged(id); }} />}
      {changed && <WhatChanged log={log} versionId={changed} today={DEMO_TODAY} onSelect={setChanged} onClose={() => { setChanged(null); advance('whatchanged1'); }} onReview={(fid) => openReview(fid)} />}
      {why && <WhyModal m={m} s={s} fid={why} onClose={() => setWhy(null)} onEvidence={setDrawer} />}
      {review && <ReviewDialog m={m} fid={review.fid} preset={review.preset} busy={busy} onClose={() => setReview(null)} onSubmit={submitReview} />}
      {help && <ParentHelpDialog question={qText(help)} suggest={help.suggest} busy={busy} onClose={() => setHelp(null)}
        onSend={(text, said) => { const id = help.id; setHelp(null); submit({ kind: 'observation', layer: 'observation', t: addMinutes(now, 10), provenance: { source: 'parent', label: 'Parent observation log', chain: ['Parent'] }, data: { text, answers_request: id, ...(said ? { said } : {}) } }); }}
        onUpload={() => { setUpload({ answersRequest: help.id }); setHelp(null); }} />}
      {answer && <ParentAnswerDialog question={answer.question} title={answer.title || null} asker={answer.asker || (answer.by ? L('THE AGENT ASKED', 'سؤال المساعد') : L('THE DOCTOR ASKED', 'سؤال الطبيب'))} preset={answer.preset} choices={answer.choices || []} busy={busy} onClose={() => setAnswer(null)} onUpload={answer.guided ? null : () => { setUpload({ answersRequest: answer.id }); setAnswer(null); }} onSubmit={(text) => { setAnswer(null); submit({ ...G.answer.input, t: answer.guided ? G.answer.input.t : addMinutes(now, 10), data: { text, ...(answer.finding ? { answers: answer.finding } : {}), ...(answer.id ? { answers_request: answer.id } : {}), ...(answer.itemId ? { answers_item: answer.itemId } : {}) } }, answer.guided ? advanceIn('answer') : null); }} />}
      {upload && <UploadDialog preset={upload.preset} busy={busy} storyTime={upload.guided ? G[upload.guided].input.t : addMinutes(now, 10)} fallback={upload.guided ? () => typedFallback(upload.guided) : null} sampleFallback={(file) => (TYPED_DOCS[file] ? () => addDocument({ document: TYPED_DOCS[file], file_name: file, edited: false, reader: { model: tourOn.get() ? 'typed version' : 'typed version (AI busy)', ms: 0, pages: 1 } }) : file === 'xray-chest-youssef.jpg' ? () => addDocument({ document: XRAY_TYPED, file_name: file, edited: false, reader: { model: tourOn.get() ? 'typed version' : 'typed version (AI busy)', ms: 0, pages: 1 } }) : ({ 'rx-youssef-handwritten.jpg': 'rx', 'rx-augmentin-youssef.jpg': 'rx', 'lab-liver-youssef.pdf': 'lab' })[file] && (() => { const g = ({ 'rx-youssef-handwritten.jpg': 'rx', 'rx-augmentin-youssef.jpg': 'rx', 'lab-liver-youssef.pdf': 'lab' })[file]; setUpload(null); typedFallback(g); }))} onClose={() => setUpload(null)} onConfirm={(d) => addDocument(d, upload.guided, upload.answersRequest)} />}
      {doctor && <DoctorReport s={s} onClose={() => setDoctor(false)} />}
      {emergency && <EmergencyCard s={s} onClose={() => setEmergency(false)} />}
      {fhir && <FhirDialog m={m} onClose={() => setFhir(false)} />}
      {logOpen && <ExecutionLog log={log} onClose={() => setLogOpen(false)} />}
      {adding && <AddEventDialog kind={adding} busy={busy} onClose={() => setAdding(null)} onSubmit={(d) => addEvent(adding, d)} />}
      {recap && <Recap concepts={lit} recoveryDone={recoveryDone} onClose={() => { setRecap(false); set({ guide: { ...guide, on: false } }); }} onTry={() => { setRecap(false); set({ guide: { ...guide, on: false } }); setAdding('observation'); }} onRecovery={() => { setRecap(false); set({ guide: { ...guide, on: false } }); submit(OPTIONAL_RECOVERY); }} />}
    </div>
  );
}
