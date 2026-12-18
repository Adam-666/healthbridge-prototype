import { useState, useEffect } from 'react';
import { loadSession, saveSession, clearSession, fetchCase, getAccess, setAccess, accessStatus, AccessError } from './client.js';
import Workspace from './components/Workspace.jsx';
import { EmergencyView } from './components/Reports.jsx';
import { readEmergencyHash } from './outputs.js';
import './styles.css';
import { isAr, setLang } from './i18n.js';
import { Mascot } from './components/ParentHome.jsx';

const CONCEPTS = [
  ['Plan', 'before it acts', false], ['Remember', 'what parents noticed years ago', true],
  ['Show sources', 'fact or AI, and from where', false], ['Reassess', 'when new information arrives', false], ['Adapt', 'its next actions', false],
];

// Arabic entry for the parent pilot: one clear button, no jargon.
function ParentWelcome({ onStart, busy, error, hasSession, onContinue, needCode, code, setCode }) {
  return (
    <div className="fam" style={{ marginTop: 24, paddingBottom: 32 }}>
      <div className="ph-top"><span className="ph-brand">HealthBridge</span><button className="ph-lang" onClick={() => setLang('en')}>EN</button></div>
      <div className="ph-hero"><Mascot size={72} /><div><h1>صحة طفلك كلها في مكان واحد</h1><span>نحفظ أوراقه وملاحظاتكم، ونربط الجديد بالقديم، وننبّهكم لما يستحق سؤال الطبيب.</span></div></div>
      <section className="ph-card">
        <h2>جرّب مع يوسف</h2>
        <p style={{ fontSize: 15 }}>يوسف طفل عمره 7 سنوات (شخصية وهمية للتجربة). لديه حساسية من البنسلين ودواء للصرع. تصرّف كأنك والده أو والدته: أضف ما يصلك من أوراق، واكتب ما تلاحظه في البيت.</p>
        {needCode && (
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <b>رمز الدخول</b><span className="ph-mute">أرسله لك صاحب التجربة.</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="اكتب الرمز هنا" autoComplete="off" spellCheck={false} aria-label="رمز الدخول" style={{ minHeight: 44, borderRadius: 14, border: '1.5px solid #CFE6E0', padding: '0 12px', font: 'inherit' }} />
          </label>
        )}
        <button className="ph-btn primary" onClick={() => onStart(true)} disabled={busy || (needCode && !code.trim())}>{busy ? 'لحظة، نجهّز ملف يوسف…' : 'ابدأ جولة مرشدة (نحو 3 دقائق)'}</button>
        <span className="ph-mute" style={{ textAlign: 'center' }}>نرشدك خطوة بخطوة: ترفع وصفة اليوم، وترى كيف يربطها المساعد بقصة يوسف، ثم تأخذ دور الطبيب لحظات.</span>
        <button className="ph-btn sm" onClick={() => onStart(false)} disabled={busy || (needCode && !code.trim())}>أو جرّب بنفسك بدون جولة</button>
        {hasSession && <button className="ph-btn sm" onClick={onContinue} disabled={busy}>أكمل من حيث توقفت</button>}
        {error && <div className="ph-err">{error}</div>}
      </section>
      <p className="ph-fine">كل البيانات وهمية. هذا نموذج تجريبي لمسابقة، وقواعده لم تُعتمد طبياً بعد. القرار دائماً للطبيب. السجل يبقى في هذا المتصفح.</p>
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

  async function start(guided) {
    setBusy(true); setError(null);
    if (needCode) setAccess(code);
    try {
      const log = await fetchCase();
      const s = { log, guide: { on: guided, step: 0 }, role: 'parent', view: 'home', startedAt: new Date().toISOString() };
      saveSession(s); setSession(s);
    } catch (e) { setError(e instanceof AccessError ? e.message : `${e.message}. Please try again.`); }
    finally { setBusy(false); }
  }

  if (!session && isAr()) return <ParentWelcome onStart={start} busy={busy} error={error} hasSession={Boolean(saved)} onContinue={() => setSession(saved)} needCode={needCode} code={code} setCode={setCode} />;
  if (!session) return <Welcome onStart={start} busy={busy} error={error} hasSession={Boolean(saved)} onContinue={() => setSession(saved)} needCode={needCode} code={code} setCode={setCode} />;
  return <Workspace session={session} onChange={(s) => { saveSession(s); setSession(s); }} onReset={() => { clearSession(); setSession(null); }} />;
}
