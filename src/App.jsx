import { useState, useEffect, startTransition } from 'react';
import { loadSession, saveSession, clearSession, fetchCase, getAccess, setAccess, accessStatus, AccessError } from './client.js';
import Workspace from './components/Workspace.jsx';
import { EmergencyView } from './components/Reports.jsx';
import { readEmergencyHash } from './outputs.js';
import './styles.css';
import { isAr, setLang, L } from './i18n.js';
import { Mascot } from './components/ParentHome.jsx';

const CONCEPTS = [
  ['Plan', 'before it acts', false], ['Remember', 'what parents noticed years ago', true],
  ['Show sources', 'fact or AI, and from where', false], ['Reassess', 'when new information arrives', false], ['Adapt', 'its next actions', false],
];

// One welcome card for everyone (families and judges), in both languages.
function ParentWelcome({ onStart, busy, error, hasSession, onContinue, needCode, code, setCode }) {
  // an explicit agreement before anything runs: a prototype, made-up data, not medical advice
  const [agreed, setAgreed] = useState(() => { try { return localStorage.getItem('healthbridge.agreed.v1') === '1'; } catch { return false; } });
  const agree = (v) => { setAgreed(v); try { localStorage.setItem('healthbridge.agreed.v1', v ? '1' : '0'); } catch { /* storage may be blocked */ } };
  return (
    <div className="fam" style={{ marginTop: 24, paddingBottom: 32 }}>
      <div className="ph-top"><span className="ph-brand">HealthBridge AI</span><button className="ph-lang" onClick={() => setLang(isAr() ? 'en' : 'ar')}>{isAr() ? 'English' : 'العربية'}</button></div>
      <div className="ph-hero"><Mascot size={72} /><div><h1>{L('Welcome to HealthBridge AI 💚', 'مرحباً بك في HealthBridge AI 💚')}</h1></div></div>
      <section className="ph-card">
        <p className="ph-intro">{L('Lost between photos of prescriptions and scattered test results? Upload the paper or write a note: HealthBridge links it to your child’s history and warns you before a conflict. The doctor always decides.', 'تتوهين بين صور الروشتات والتحاليل المتفرقة؟ ارفعي الورقة أو اكتبي ملاحظة، فيربطها HealthBridge بتاريخ طفلك وينبّهك قبل أي تعارض. والقرار دائماً للطبيب.')}</p>
        <h2>{L('We help you:', 'نساعدك على:')}</h2>
        <ul className="ph-qs">
          <li>{L('Keep your child’s medical information in one place.', 'الاحتفاظ بمعلومات طفلك الطبية في مكان واحد.')}</li>
          <li>{L('Understand prescriptions, tests and reports easily.', 'فهم الوصفات والتحاليل والتقارير بسهولة.')}</li>
          <li>{L('Spot what is worth asking the doctor about.', 'اكتشاف الملاحظات التي تستحق مراجعة الطبيب.')}</li>
          <li>{L('Get ready for the next doctor visit.', 'الاستعداد لزيارة الطبيب القادمة.')}</li>
        </ul>
        <p className="ph-mute" style={{ fontSize: 13.5 }}>{L('This is a demo with Youssef, a made-up 7-year-old. We pre-loaded part of his past file so the focus stays on how the agent works, how it thinks and what it gives you exactly.', 'هذه نسخة تجريبية مع يوسف، طفل افتراضي عمره 7 سنوات. أضفنا مسبقاً جزءاً من ملفه السابق حتى يكون التركيز على آلية عمل الوكيل وطريقة تفكيره وماذا يقدّم بالضبط.')}</p>
        <p className="ph-mute" style={{ fontSize: 12.5 }}>{L('Privacy: the record stays in this browser and our server stores nothing. To run the assistant, your message and a summary of the file are sent to external AI services, so please use the demo data only, not a real child’s data.', 'الخصوصية: يبقى السجل في هذا المتصفح، والخادم لا يخزّن شيئاً. لتشغيل المساعد تُرسل رسالتكم وملخص الملف إلى خدمات ذكاء اصطناعي خارجية، لذلك استخدموا بيانات التجربة فقط، لا بيانات طفل حقيقي.')}</p>
        {needCode && (
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <b>{L('Access code', 'رمز الدخول')}</b>
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} aria-label={L('Access code', 'رمز الدخول')} style={{ minHeight: 44, borderRadius: 14, border: '1.5px solid #CFE6E0', padding: '0 12px', font: 'inherit' }} />
          </label>
        )}
        <label className="ph-agree"><input type="checkbox" checked={agreed} onChange={(e) => agree(e.target.checked)} /> <span>{L('I understand: this is a competition prototype with a made-up child and made-up data. It is not medical advice and does not replace a doctor; please do not enter real patient information.', 'أفهم أن هذا نموذج تجريبي لمسابقة، بطفل وبيانات وهمية. لا يقدّم استشارة طبية ولا يغني عن الطبيب، ولن أُدخل بيانات مريض حقيقي.')}</span></label>
        <button className="ph-btn primary ph-big" onClick={() => onStart(false)} disabled={!agreed || busy || (needCode && !code.trim())}>{busy ? L('One moment, preparing Youssef’s file…', 'لحظة، نجهّز ملف يوسف…') : <>▶ {L('Try it as a parent, with Youssef (a made-up child)', 'جرّبي كأم أو أب، مع يوسف (طفل تجريبي)')}<small>{L('One click: a complete sample scenario, then you add papers and notes yourself', 'بضغطة واحدة: حالة تجريبية كاملة، ثم تضيف أنت الأوراق والملاحظات')}</small></>}</button>
        <button className="ph-btn ph-big" onClick={() => onStart(false, true)} disabled={!agreed || busy || (needCode && !code.trim())}>🧭 {L('Judges’ tour: every capability, one tap each', 'جولة المحكّم: كل قدرة بنقرة واحدة')}</button>
        <p className="ph-fine" style={{ textAlign: 'start' }}>{L('A file for your own child (with a made-up name) comes in the next version. For now, try everything with Youssef.', 'ملف لطفلك أنت (باسم مستعار) يأتي في النسخة القادمة. حالياً جرّبي كل شيء مع يوسف.')}</p>
        {hasSession && <button className="ph-btn sm" onClick={onContinue} disabled={!agreed || busy}>{L('Continue where you left off', 'أكمل من حيث توقفت')}</button>}
        {error && <div className="ph-err">{error}</div>}
      </section>
      <p className="ph-fine">{L('Synthetic data only. A prototype for a competition; its rules are not clinically validated yet. The doctor always decides. The record stays in this browser.', 'كل البيانات وهمية. نموذج تجريبي لمسابقة، وقواعده لم تُعتمد طبياً بعد. القرار دائماً للطبيب. السجل يبقى في هذا المتصفح.')}</p>
    </div>
  );
}

function Welcome({ onStart, busy, error, hasSession, onContinue, needCode, code, setCode }) {
  return (
    <div className="welcome">
      <div className="wcard">
        <div className="wtop">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><img src="/icon-192.png" alt="" style={{ width: 44, height: 44, borderRadius: 10 }} /><div><div className="brand">HealthBridge <span>AI</span></div><div className="xs muted">Beyond records — an agent that understands, connects &amp; reassesses</div></div></div>
          <div className="synth">Synthetic patient · not for clinical use</div>
          <button className="btn sm" onClick={() => setLang('ar')}>العربية</button>
        </div>
        <div className="whero">
          <div style={{ flex: '1 1 460px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="eyebrow">BEYOND RECORDS · AN AI AGENT THAT REMEMBERS, CONNECTS AND HELPS IDENTIFY POTENTIAL RISKS</div>
            <h1>It remembers a child’s health story — and connects the past to what happens today.</h1>
            <p className="voice">“I keep your child’s health story — documents, prescriptions and what you notice at home. When something new arrives, I connect it to the past, flag possible medication risks, and show the doctor what changed and why. The doctor decides.”</p>
            <p style={{ margin: 0, fontSize: 15, color: 'var(--ink2)' }}>A health record only stores. HealthBridge reads, plans, looks back, reassesses its own findings and adapts what happens next — with every step visible and every source shown.</p>
            {needCode && (
              <label className="accessbox">
                <span className="b">Judge access code</span>
                <span className="xs muted">Given in the submission portal. It protects the free AI quota so the prototype stays live for every judge.</span>
                <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Enter the access code" autoComplete="off" spellCheck={false} aria-label="Judge access code" />
              </label>
            )}
            <button className="startbtn" onClick={() => onStart(true)} disabled={busy || (needCode && !code.trim())}>{busy ? <><span className="spin" /> Preparing the case…</> : 'START CHAMPIONSHIP DEMO'}</button>
            <div className="small muted" style={{ textAlign: 'center' }}>About 3 minutes · nothing to set up · guided step by step</div>
            <div style={{ display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button className="btn ghost" onClick={() => onStart(false)} disabled={busy || (needCode && !code.trim())}>or explore on your own</button>
              {hasSession && <button className="btn ghost" onClick={onContinue} disabled={busy}>continue where you left off</button>}
            </div>
            {error && <div className="banner err">{error}</div>}
          </div>
          <div style={{ flex: '1 1 340px', border: '1px solid var(--line)', borderRadius: 14, padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <div style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--teal-l)', color: 'var(--teal-d)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600 }}>YR</div>
              <div><div className="b">Youssef, 7 · born 2019</div><div className="small muted">Epilepsy · mild asthma · penicillin allergy</div></div>
            </div>
            <div className="small" style={{ color: 'var(--ink2)', lineHeight: 1.6 }}>
              <div><b>Medical records</b> · hospital report, labs, medicines</div>
              <div style={{ color: 'var(--coral-m)' }}><b>Parent observations</b> · notes written at home since 2022</div>
              <div style={{ color: 'var(--violet-d)' }}><b>Agent findings</b> · with sources and review history</div>
            </div>
            <div className="xs muted">All data is synthetic. Prototype rules are not clinically validated. The memory stays in this browser.</div>
          </div>
        </div>
        <div className="promises">
          {CONCEPTS.map(([t, s, obs]) => <div key={t} className={`promise${obs ? ' obs' : ''}`}><div className="b">{t}</div><div className="small">{s}</div></div>)}
        </div>
      </div>
      <div className="footer">HealthBridge AI · competition prototype · synthetic data only</div>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState(getAccess());
  useEffect(() => { accessStatus().then((a) => setNeedCode(a.required)); }, []);
  const saved = loadSession();
  const em = readEmergencyHash(window.location.hash || '');
  if (em) return <EmergencyView e={em} />;

  async function start(guided, tour = false) {
    setBusy(true); setError(null);
    if (needCode) setAccess(code);
    try {
      const log = await fetchCase();
      const s = { log, guide: { on: guided, step: 0 }, role: 'parent', view: 'home', tour, startedAt: new Date().toISOString() };
      saveSession(s); startTransition(() => setSession(s)); // the first screen of the file renders without holding the tap
    } catch (e) { setError(e instanceof AccessError ? e.message : `${e.message}. Please try again.`); }
    finally { setBusy(false); }
  }

  if (!session) return <ParentWelcome onStart={start} busy={busy} error={error} hasSession={Boolean(saved)} onContinue={() => setSession(saved)} needCode={needCode} code={code} setCode={setCode} />;
  if (!session) return <Welcome onStart={start} busy={busy} error={error} hasSession={Boolean(saved)} onContinue={() => setSession(saved)} needCode={needCode} code={code} setCode={setCode} />;
  return <Workspace session={session} onChange={(s) => { saveSession(s); setSession(s); }} onReset={() => { clearSession(); setSession(null); }} />;
}
