// The family's home screen: warm, simple, and reassuring the way a good doctor is: plain words, never vague.
// Every card is built from the agent's memory by fixed code (the level of worry comes from the code rules, never
// from the AI). Nothing here adds a fact: drug names, dates and statuses come from the records.
import { useRef, useState } from 'react';
import { fmtDate } from '../client.js';
import { L, dateL, isAr, setLang, term, doseL } from '../i18n.js';

const ATTENTION = new Set(['allergy_conflict', 'allergy_exposure', 'warning']);
const OPEN = (st) => !/^(Accepted|Dismissed|Closed)/.test(st);

export function Mascot({ size = 60 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={L('The HealthBridge companion, smiling', 'رفيق HealthBridge مبتسماً')} style={{ flex: 'none' }}>
      <path d="M32 8c13 0 24 9 24 24 0 13-9 24-24 24S8 45 8 32C8 17 19 8 32 8z" fill="#BFE3DA" />
      <path d="M32 9c1-5 5-8 10-8-1 5-5 8-10 8z" fill="#7CC4A8" />
      <circle cx="24" cy="30" r="3.2" fill="#1F3B38" /><circle cx="40" cy="30" r="3.2" fill="#1F3B38" />
      <path d="M25 38c4 4 10 4 14 0" stroke="#1F3B38" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <circle cx="19" cy="37" r="3" fill="#F7C8AE" /><circle cx="45" cy="37" r="3" fill="#F7C8AE" />
    </svg>
  );
}

// How worried to be, from the finding's status (set by the code rules).
export function worryChip(status) {
  if (/Needs clinician review now/.test(status)) return { cls: 'now', text: L('Contact his doctor now', 'تواصل مع طبيبه الآن') };
  if (/Awaiting/.test(status)) return { cls: 'wait', text: L('Waiting for an answer', 'في انتظار إجابة') };
  if (/Review later/.test(status)) return { cls: 'wait', text: L('His doctor will look at it later', 'سينظر فيه طبيبه لاحقاً') };
  return { cls: 'today', text: L('Ask his doctor today · not an emergency', 'اسأل طبيبه اليوم · ليست حالة طارئة') };
}

export function byId(m) { return Object.fromEntries(m.events.map((e) => [e.id, e])); }

// The plain card for one open finding: headline, one sentence, and where it came from.
export function cardFor(f, m, ids) {
  const d = f.latest.data;
  const ev = (d.evidence || []).map((id) => ids[id]).filter(Boolean);
  const rx = ev.filter((e) => e.kind === 'prescription').pop();
  const allergy = ev.find((e) => e.kind === 'allergy' || e.kind === 'clinical_fact');
  const drug = rx?.data?.extracted?.medicine || rx?.data?.extracted?.generic || d.drug || '';
  const year = allergy ? allergy.t.slice(0, 4) : '';
  const fromHospital = /hospital/i.test(allergy?.provenance?.label || '');
  const where = allergy ? (fromHospital ? L(`his ${year} hospital report`, `تقرير المستشفى لعام ${year}`) : L('his record', 'سجلّه')) : L('his record', 'سجلّه');
  switch (d.type) {
    case 'allergy_conflict':
      return {
        kind: 'attention', allergyLine: true,
        title: L('Check with his doctor before the next dose', 'راجِع طبيبه قبل إعطائه الجرعة التالية'),
        body: d.reaction
          ? L(`New symptoms began after ${drug}. It may be a reaction; the cause is not confirmed.`, `ظهرت أعراض جديدة بعد دواء ${drug}. قد يكون ذلك تفاعلاً، والسبب غير مؤكد.`)
          : L(`Today’s ${drug} is in the same family as the allergy in ${where}.`, `دواء اليوم (${drug}) من نفس عائلة الدواء المسجّل كحساسية في ${where}.`),
        source: L(`Safety rule · ${where} + today’s prescription`, `قاعدة سلامة · ${where} + وصفة اليوم`),
      };
    case 'allergy_exposure':
      return {
        kind: 'attention', allergyLine: true,
        title: L('Tell his doctor about the medicine you gave', 'أخبِر طبيبه بالدواء الذي أعطيته'),
        body: L(`The medicine in your note is in the same family as his recorded allergy.`, `الدواء المذكور في ملاحظتك من نفس عائلة الدواء المسجّل كحساسية لديه.`),
        source: L(`Safety rule · ${where} + your note`, `قاعدة سلامة · ${where} + ملاحظتك`),
      };
    case 'possible_reaction':
      return {
        kind: /Needs clinician review now/.test(f.status) ? 'attention' : 'changed', allergyLine: /Needs clinician review now/.test(f.status),
        title: L('New symptoms after a medicine', 'أعراض جديدة بعد دواء'),
        body: L(`They began after ${d.drug}. It may be a reaction; the cause is not confirmed. No allergy to this medicine is on record.`, `بدأت بعد دواء ${d.drug}. قد يكون ذلك تفاعلاً، والسبب غير مؤكد. ولا توجد حساسية مسجّلة لهذا الدواء.`),
        source: L('Timing rule · your note + his medicines', 'قاعدة التوقيت · ملاحظتك + أدويته'),
      };
    case 'med_effect_pattern': {
      const val = m.meds.valproate;
      const ch = val?.changes?.[val.changes.length - 1];
      const resolved = /Resolved/.test(f.status);
      return {
        kind: 'changed',
        title: resolved ? L('He is back to his usual self', 'عاد إلى طبيعته') : L('Some changes since his medicine dose went up', 'تغيّرات منذ رفع جرعة دوائه'),
        body: resolved
          ? L('He is better on the same dose. This stays in his story for his doctor.', 'تحسّن على نفس الجرعة. ويبقى ذلك في قصته الصحية ليراه طبيبه.')
          : L(`You noticed changes after the valproate dose went up${ch ? ` on ${dateL(ch.t)}` : ''}. We added them gently to his doctor’s note. The cause is not confirmed.`, `لاحظتم تغيّرات بعد رفع جرعة الفالبروات${ch ? ` في ${dateL(ch.t)}` : ''}. أضفناها بهدوء إلى ملاحظة الطبيب، والسبب غير مؤكد.`),
      };
    }
    case 'lab_out_of_range':
      return {
        kind: 'changed',
        title: L('A test result to look at', 'نتيجة تحليل تستحق المتابعة'),
        body: L(`${d.test} was outside the range printed on its report. His doctor will read it with the rest of his story.`, `نتيجة ${d.test} خارج المدى المطبوع على التقرير. سيقرؤها طبيبه مع بقية قصته.`),
      };
    default:
      return { kind: 'attention', title: L('Something to check with his doctor', 'أمر يحتاج مراجعته مع طبيبه'), body: d.statement };
  }
}

// The text of an open task, in the interface language when an Arabic version was stored.
function taskText(n, m) {
  if (n.id.startsWith('info:')) { const r = m.infoRequests[n.id.slice(5)]; if (r) return isAr() ? r.question_ar || r.question : r.question; }
  if (!isAr()) return n.text;
  if (n.id === 'weight') return 'ما وزنه الآن؟ جرعات الأطفال تعتمد على الوزن.';
  if (n.id.startsWith('identity:')) return 'هل المستند المرفوع يخص يوسف؟';
  if (n.id.startsWith('identify:')) return `ما المادة الفعّالة في «${n.id.slice(9).replace('unlisted:', '')}»؟ فحص الحساسية لم يكتمل بعد.`;
  return n.text;
}

function AgentReply({ live, lastRun, error, onRetry, onAgent }) {
  const lr = lastRun?.data;
  if (live) {
    const plan = live.plan.filter((p) => p.status !== 'skipped');
    const done = plan.filter((p) => p.status === 'done' || p.status === 'blocked').length;
    return (
      <section className="ph-reply working" aria-live="polite">
        <div className="ph-reply-h"><span className="ph-dot" />{live.running ? L('Reading what you sent…', 'المساعد يقرأ ما أرسلته…') : L('The agent stopped', 'توقّف المساعد')}</div>
        <div className="ph-reply-t">{plan.length ? L(`Step ${Math.min(done + 1, plan.length)} of ${plan.length}: checking it against his whole story`, `الخطوة ${Math.min(done + 1, plan.length)} من ${plan.length}: يقارنه بقصته الصحية كاملة`) : L('Making a plan first…', 'يضع خطة أولاً…')}</div>
        {error && <div className="ph-err">{error} <button className="ph-btn sm" onClick={onRetry}>{L('Try again', 'حاول مرة أخرى')}</button></div>}
      </section>
    );
  }
  if (error) return <section className="ph-reply"><div className="ph-err">{error} <button className="ph-btn sm" onClick={onRetry}>{L('Try again', 'حاول مرة أخرى')}</button></div></section>;
  if (!lr || lr.mode !== 'live') return null;
  const nf = lr.findings.length;
  const opened = lr.watch_changes.filter((c) => c.op === 'open').length;
  return (
    <section className="ph-reply">
      <div className="ph-reply-h">💬 {L('The agent’s reply', 'ردّ المساعد')}</div>
      <div className="ph-reply-t"><b>{L('It understood: ', 'فهمَ: ')}</b><span dir="auto">{isAr() ? lr.understood_ar || lr.understood : lr.understood}</span></div>
      {lr.activity.filter((a) => a.highlight && (a.tool?.startsWith('guard') || a.tool === 'rule.R-SCOPE' || a.tool === 'check.identity' || a.tool === 'rule.R-OBS-01')).slice(0, 2).map((a, i) => (
        <div key={i} className="ph-guard" dir="auto">{isAr() ? a.ar || a.text : a.text}</div>
      ))}
      {lr.stats?.degraded && <div className="ph-busy">⏳ {L('The AI service is busy right now, so the agent worked with its basic rules. Every safety check still ran; nothing was guessed. Try again later for a fuller reading.', 'خدمة الذكاء الاصطناعي مزدحمة الآن، فعمل المساعد بقواعده الأساسية. كل فحوص السلامة اكتملت، ولم يُخمَّن شيء. جرّب لاحقاً لقراءة أدق.')}</div>}
      <div className="ph-reply-t">
        {nf ? L(nf > 1 ? `${nf} alerts were updated. See them above.` : 'An alert was created or updated. See it above.', nf > 1 ? `حُدِّث ${nf} تنبيهات، تجدها في الأعلى.` : 'أُضيف تنبيه أو حُدِّث، تجده في الأعلى.') : L('Nothing worrying changed. It is saved in his story.', 'لم يتغيّر شيء مقلق. حُفظت في قصته الصحية.')}
        {opened ? L(` ${opened} next step${opened > 1 ? 's' : ''} added.`, ` وأُضيفت ${opened === 1 ? 'خطوة تالية' : `${opened} خطوات تالية`}.`) : ''}
      </div>
      <button className="ph-link" onClick={onAgent}>{L('See how it thought →', 'شاهد كيف فكّر ←')}</button>
    </section>
  );
}

// One-tap check-in: each choice is sent as a structured answer, so the agent never has to guess what "good" means.
const CHECKS = [
  { k: 'mood', e: '😊', en: 'Mood', ar: 'المزاج', bg: '#F3EFFB', opts: [['good', '😊', 'Good', 'جيد'], ['usual', '😐', 'As usual', 'عادي'], ['upset', '😟', 'Upset', 'متضايق']] },
  { k: 'sleep', e: '🌙', en: 'Sleep', ar: 'النوم', bg: '#EAF6F3', opts: [['good', '😴', 'Slept well', 'نام جيداً'], ['less', '🌗', 'Slept less', 'نام أقل'], ['sleepy', '🥱', 'Sleepier than usual', 'نعسان أكثر من المعتاد']] },
  { k: 'energy', e: '⚡', en: 'Energy', ar: 'النشاط', bg: '#FFF6DD', opts: [['active', '⚡', 'Active', 'نشيط'], ['usual', '🙂', 'As usual', 'عادي'], ['tired', '😮‍💨', 'Tired', 'متعب']] },
  { k: 'eating', e: '🍎', en: 'Eating', ar: 'الأكل', bg: '#FFF1E6', opts: [['good', '🍽️', 'Ate well', 'أكل جيداً'], ['less', '🥄', 'Ate less', 'أكل أقل من العادة'], ['none', '🚫', 'Hardly ate', 'لم يأكل تقريباً']] },
];

export default function ParentHome({ s, m, now, role, lastRun, live, error, onRetry, onUpload, onTodayRx, onSendNote, onSendInput, onDoctor, onEmergency, onAgent, onOpenFinding, onAnswer, onReview, busy, guided }) {
  const [note, setNote] = useState('');
  const noteRef = useRef(null);
  const [pick, setPick] = useState(null);
  const [weight, setWeight] = useState('');
  const firstVisit = !guided && !live && (!lastRun || lastRun.data.mode !== 'live');
  const ids = byId(m);
  const open = s.findings.filter((f) => OPEN(f.status)).map((f) => ({ f, card: cardFor(m.findings[f.id], m, ids), chip: worryChip(f.status) }));
  const attention = open.filter((x) => x.card.kind === 'attention');
  const changed = open.filter((x) => x.card.kind === 'changed');
  const tasks = s.needs.filter((n) => n.kind === 'task');
  const openQ = Object.values(m.infoRequests).find((r) => !r.answered);
  const hour = Number(now.slice(11, 13));
  const greet = hour < 12 ? L('Good morning', 'صباح الخير') : L('Good evening', 'مساء الخير');
  const name = L('Youssef', 'يوسف');
  const send = () => { const t = note.trim(); if (!t || busy) return; onSendNote(t); setNote(''); };

  return (
    <div className="fam">
      <div className="ph-top">
        <span className="ph-brand">HealthBridge</span>
        <span className="ph-child">🧒 {name} · {s.age}</span>
        <button className="ph-lang" onClick={() => setLang(isAr() ? 'en' : 'ar')} aria-label={L('العربية', 'English')}>{isAr() ? 'EN' : 'ع'}</button>
      </div>

      <div className="ph-hero">
        <Mascot />
        <div>
          <h1>{L(`${greet}, ${name}’s family`, `${greet} يا عائلة ${name}`)} ☀️</h1>
          <span>{L('All his papers and notes, connected.', 'كل أوراقه وملاحظاتكم، في مكان واحد ومترابطة.')}</span>
        </div>
      </div>

      {firstVisit && (
        <section className="ph-start">
          <h2>{L('Start here 👋', 'ابدأ من هنا 👋')}</h2>
          <ol>
            <li>{L('This is Youssef’s health file (a made-up child): his allergy, his medicines and what his family noticed, gathered from his papers since birth.', 'هذا ملف يوسف الصحي (طفل وهمي للتجربة): حساسيته وأدويته وما لاحظته أسرته، مجمّعة من أوراقه منذ ولادته.')}</li>
            <li>{L('Today his doctor gave him a new medicine for an ear infection. Add the prescription:', 'اليوم أعطاه الطبيب دواءً جديداً لالتهاب الأذن. أضِف صورة الوصفة:')}
              <button className="ph-btn primary ph-wide" onClick={onTodayRx} disabled={busy}>📷 {L('Add today’s prescription', 'أضِف وصفة اليوم')}</button></li>
            <li>{L('The agent reads it, compares it with his whole story, and tells you here if something needs his doctor.', 'يقرؤها المساعد ويقارنها بقصته كلها، ثم يخبرك هنا إن كان هناك ما يستحق سؤال الطبيب.')}</li>
          </ol>
          <span className="ph-mute">{L('You can also write what you noticed at home, below.', 'ويمكنك أيضاً أن تكتب ما لاحظته في البيت، في الأسفل.')}</span>
        </section>
      )}

      <div className="ph-acts">
        <button onClick={onUpload} disabled={busy}><span aria-hidden="true">📷</span>{L('Add a prescription, test or report', 'أضِف وصفة أو تحليلاً أو تقريراً')}</button>
        <button onClick={() => noteRef.current?.focus()} disabled={busy || guided}><span aria-hidden="true">✍️</span>{L('Write what you noticed', 'اكتب ما لاحظته')}</button>
      </div>

      <AgentReply live={live} lastRun={lastRun} error={error} onRetry={onRetry} onAgent={onAgent} />

      {(attention.length > 0 || tasks.length > 0) && <h2 className="ph-h peach">{L('Needs your attention', 'يحتاج انتباهك')}</h2>}
      {attention.map(({ f, card, chip }) => (
        <section key={f.id} className="ph-alert">
          <span className={`ph-chip ${chip.cls}`}>{chip.text}</span>
          <h3>{card.title}</h3>
          <p>{card.body}</p>
          {card.source && <span className="ph-src">{card.source}</span>}
          <div className="ph-two">
            <button className="ph-btn primary" onClick={onDoctor}>📝 {L('Note for his doctor', 'ملاحظة لطبيبه')}</button>
            <button className="ph-btn line" onClick={() => onOpenFinding(f.id)}>{L('Why? How worried?', 'لماذا؟ وما درجة القلق؟')}</button>
          </div>
          {role === 'clinician' && <button className="ph-btn line" onClick={() => onReview(f.id)}>{L('Doctor’s review', 'مراجعة الطبيب')}</button>}
          {card.allergyLine && (
            <div className="ph-998"><span className="ph-reddot" />
              <span>{L(<>If his lips or face swell, or he struggles to breathe: <b>call 998 now</b>.</>, <>إذا تورّمت شفتاه أو وجهه، أو صعب عليه التنفّس: <b>اتصل بالإسعاف فوراً</b> (998 في الإمارات · 123 في مصر).</>)}</span>
            </div>
          )}
        </section>
      ))}
      {tasks.map((n) => (
        <section key={n.id} className="ph-task">
          <div className="ph-task-h">🙋 {L('The agent has a question for you', 'لدى المساعد سؤال لك')}</div>
          <div className="ph-task-t" dir="auto">{taskText(n, m)}</div>
          {n.id === 'weight' ? (
            <div className="ph-inline">
              <input type="number" inputMode="decimal" min="3" max="150" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder={L('e.g. 23', 'مثلاً 23')} aria-label={L('Weight in kg', 'الوزن بالكيلوجرام')} disabled={busy || guided} />
              <span>{L('kg', 'كجم')}</span>
              <button className="ph-btn primary" disabled={busy || guided || !(Number(weight) >= 3 && Number(weight) <= 150)} onClick={() => { const v = Math.round(Number(weight) * 10) / 10; setWeight(''); onSendInput({ text: `Weight: ${v} kg`, weight: { value: v } }); }}>{L('Save weight', 'احفظ الوزن')}</button>
            </div>
          ) : (n.id.startsWith('info:') || n.id.startsWith('identify:')) && <button className="ph-btn primary" onClick={() => onAnswer(n.id.startsWith('info:') ? n.id.slice(5) : null)} disabled={busy || guided}>{L('Answer', 'أجِب')}</button>}
        </section>
      ))}

      {changed.length > 0 && <h2 className="ph-h violet">{L('Something changed', 'شيء تغيّر')}</h2>}
      {changed.map(({ f, card }) => (
        <button key={f.id} className="ph-changed" onClick={() => onOpenFinding(f.id)}>
          <span className="t">{card.title}</span>
          <span className="b">{card.body}</span>
          <span className="more">{L('See the story →', 'اقرأ القصة ←')}</span>
        </button>
      ))}

      {!attention.length && !changed.length && !tasks.length && !live && (
        <section className="ph-calm"><span>🌿</span>{L('Nothing needs your attention right now. We are keeping watch over his story.', 'لا شيء يحتاج انتباهك الآن. نحن نتابع قصته الصحية.')}</section>
      )}

      <section className="ph-card">
        <div className="ph-row"><h2>{L(`How is ${name} today?`, `كيف حال ${name} اليوم؟`)}</h2><span className="ph-mute">{L('1 tap · no streak', 'لمسة واحدة · بلا التزام يومي')}</span></div>
        <div className="ph-checks">
          {CHECKS.map((c) => (
            <button key={c.k} className={pick === c.k ? 'on' : ''} style={{ background: c.bg }} onClick={() => setPick(pick === c.k ? null : c.k)} disabled={busy || guided} aria-expanded={pick === c.k}>
              <span aria-hidden="true">{c.e}</span>{L(c.en, c.ar)}
            </button>
          ))}
        </div>
        {pick && (() => { const c = CHECKS.find((x) => x.k === pick); return (
          <div className="ph-opts">
            <span className="ph-mute">{L(`${c.en} today: tap one`, `${c.ar} اليوم: اختر واحداً`)}</span>
            <div>{c.opts.map(([v, em, en, ar]) => (
              <button key={v} disabled={busy} onClick={() => { setPick(null); onSendInput({ text: `${c.en}: ${en}`, checkin: { kind: c.k, value: v, label_ar: ar } }); }}><span aria-hidden="true">{em}</span>{L(en, ar)}</button>
            ))}</div>
          </div>
        ); })()}
        <div className="ph-compose">
          <input ref={noteRef} aria-label={L(`Write a note about ${name}`, `اكتب ملاحظة عن ${name}`)} placeholder={L('Or write a note…', 'أو اكتب ملاحظة…')} value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send(); }} disabled={busy || guided} dir="auto" />
          <button className="ph-round" aria-label={L('Add a photo of a paper', 'أضف صورة ورقة')} title={L('Add a photo of a paper', 'أضف صورة ورقة')} onClick={onUpload} disabled={busy}>📷</button>
          <button className="ph-round send" aria-label={L('Send the note', 'أرسل الملاحظة')} onClick={send} disabled={busy || guided || !note.trim()}>➤</button>
        </div>
        <span className="ph-mute">{L('Synthetic demo: please do not enter real personal data.', 'نسخة تجريبية ببيانات وهمية: من فضلك لا تكتب بيانات شخصية حقيقية.')}</span>
      </section>

      <section className="ph-card">
        <h2>{L('His health file', 'ملفه الصحي')}</h2>
        <div className="ph-pills">
          {s.allergies.map((a) => <span key={a.id} className="ph-pill danger">⚠ {isAr() ? term(a.title) : `Allergy: ${a.title}`}</span>)}
          {s.removedAllergies.map((a) => <span key={a.id} className="ph-pill gone"><s>{term(a.title)}</s> · {L(`removed by the doctor, ${fmtDate(a.t)}`, `أزالها الطبيب في ${dateL(a.t)}`)}</span>)}
          {s.conditions.map((c) => <span key={c.id} className="ph-pill">{term(c.title)}</span>)}
          {s.acute && <span className="ph-pill">{term(s.acute.title.split(',')[0])}{s.acute.resolved ? L(' · resolved', ' · انتهت') : ''}</span>}
        </div>
        <div className="ph-sub">{L('Medicines', 'الأدوية')}</div>
        {s.meds.map((x) => (
          <div key={x.name} className="ph-line">
            <b dir="ltr">{x.name}</b> <span className="ph-mute" dir="auto">{doseL(x.dose) || L('dose not recorded', 'الجرعة غير مسجّلة')}</span>
            {x.conflict && <span className="ph-warn"> · {L('same family as his allergy', 'من عائلة دواء الحساسية')}</span>}
          </div>
        ))}
        {s.labs.length > 0 && <div className="ph-sub">{L('Latest tests', 'آخر التحاليل')}</div>}
        {s.labs.slice(0, 3).map((l) => (
          <div key={l.test} className="ph-line">
            <b dir="ltr">{l.last.data.test_as_written || l.test} {l.last.data.value_text ?? l.last.data.value} {l.last.data.unit}</b>
            <span className={`ph-lab ${l.state.startsWith('within') ? 'ok' : l.state === 'not compared' ? '' : 'bad'}`}>{l.state.startsWith('within') ? L('within the report range', 'ضمن المدى في التقرير') : l.state === 'not compared' ? L('not compared', 'لم تُقارن') : L('outside the report range', 'خارج المدى في التقرير')}</span>
            <span className="ph-mute"> · {dateL(l.last.t)}</span>
          </div>
        ))}
      </section>

      <div className="ph-tiles">
        <button onClick={onEmergency}><span aria-hidden="true">🪪</span><span><b>{L('Emergency & handoff card', 'بطاقة الطوارئ والتسليم')}</b><small>{L('School · Grandma · ER', 'المدرسة · الجدة · الطوارئ')}</small></span></button>
        <button onClick={onDoctor}><span aria-hidden="true">🩺</span><span><b>{L('Note for his doctor', 'ملاحظة لطبيبه')}</b><small>{L('Print or save as PDF', 'اطبعها أو احفظها PDF')}</small></span></button>
      </div>

      <p className="ph-care">{L('And you? Take care of yourself too 💚', 'وأنت؟ اعتنِ بنفسك أيضاً 💚')}</p>
      <p className="ph-fine">{L('The doctor decides. HealthBridge suggests and asks; it does not diagnose. His record stays in this browser.', 'القرار للطبيب. HealthBridge يقترح ويسأل، ولا يشخّص. وسجلّه يبقى على هذا الجهاز.')}</p>
    </div>
  );
}
