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
    <div className="fam fam-welcome" style={{ marginTop: 24, paddingBottom: 32 }}>
      <div className="ph-top"><span className="ph-brand">HealthBridge AI</span><button className="ph-lang" onClick={() => setLang(isAr() ? 'en' : 'ar')}>{isAr() ? 'English' : 'العربية'}</button></div>
      <div className="ph-hero"><Mascot size={72} /><div><h1>{L('Welcome to HealthBridge AI 💚', 'مرحباً بكم في HealthBridge AI 💚')}</h1></div></div>
      <section className="ph-card">
        <p className="ph-intro">{L('HealthBridge flags duplicate, interacting or unsuitable medicines, and what has not been followed up yet. The doctor always decides.', 'ينبّه إلى الأدوية المكررة أو المتداخلة أو غير المناسبة لحالته، وإلى ما لم يُتابَع بعد، والقرار دائماً للطبيب.')}</p>
        <ul className="ph-three">
          <li><b>{L('Remember', 'تذكّر')}</b><span>{L('His health history, connected', 'تاريخه الصحي متصلاً')}</span></li>
          <li><b>{L('Discover', 'اكتشف')}</b><span>{L('Important changes and concerns', 'التغيّرات المهمة وما يقلق')}</span></li>
          <li><b>{L('Review', 'راجع')}</b><span>{L('Clear questions for the doctor', 'أسئلة واضحة للطبيب')}</span></li>
        </ul>
        <p className="ph-mute ph-privacy" style={{ fontSize: 12.5 }}>{L('Privacy: the record stays in this browser and our server stores nothing. To run the assistant, your message and a summary of the file are sent to external AI services, so please use the demo data only, not a real child’s data.', 'الخصوصية: يبقى السجل في هذا المتصفح، والخادم لا يخزّن شيئاً. لتشغيل المساعد تُرسل رسالتكم وملخص الملف إلى خدمات ذكاء اصطناعي خارجية، لذلك استخدموا بيانات التجربة فقط، لا بيانات طفل حقيقي.')}</p>
        {needCode && (
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <b>{L('Access code', 'رمز الدخول')}</b>
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} aria-label={L('Access code', 'رمز الدخول')} style={{ minHeight: 44, borderRadius: 14, border: '1.5px solid #CFE6E0', padding: '0 12px', font: 'inherit' }} />
          </label>
        )}
        <label className="ph-agree"><input type="checkbox" checked={agreed} onChange={(e) => agree(e.target.checked)} /> <span>{L('I understand: this is a competition prototype with a made-up child and made-up data. It is not medical advice and does not replace a doctor; please do not enter real patient information.', 'أفهم أن هذا نموذج تجريبي لمسابقة، بطفل وبيانات تجريبية. لا يقدّم استشارة طبية ولا يغني عن الطبيب، ولن أُدخل بيانات مريض حقيقي.')}</span></label>
        <button className="ph-btn primary ph-big" onClick={() => onStart(false)} disabled={!agreed || busy || (needCode && !code.trim())}>{busy ? L('One moment, preparing Youssef’s file…', 'لحظة، نجهّز ملف يوسف…') : <>▶ {L('Open Youssef’s health file', 'افتحوا ملف يوسف الصحي')}<small>{L('A complete health journey with synthetic medical records', 'رحلة صحية كاملة بسجلات طبية تجريبية')}</small></>}</button>
        {hasSession && <button type="button" className="ph-linkbtn" style={{ alignSelf: 'center' }} onClick={onContinue} disabled={!agreed || busy}>↺ {L('Resume previous session', 'أكمل الجلسة السابقة')}</button>}
        {error && <div className="ph-err">{error}</div>}
      </section>
      <p className="ph-fine">{L('Synthetic data only. A prototype for a competition; its rules are not clinically validated yet. The doctor always decides. The record stays in this browser.', 'كل البيانات تجريبية. نموذج تجريبي لمسابقة، وقواعده لم تُعتمد طبياً بعد. القرار دائماً للطبيب. السجل يبقى في هذا المتصفح.')}</p>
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
