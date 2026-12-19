// Doctor screen, top: every alert the agent raised, in the doctor's language, with the decision buttons.
// The level and status come from the code rules; the doctor decides.
import { displayStatus, plainStatus, fmtDate } from '../client.js';
import { L } from '../i18n.js';

const ORDER = (st) => (/Needs clinician review now/.test(st) ? 0 : /Strengthened|Potential|Needs/.test(st) ? 1 : /Awaiting|Review later/.test(st) ? 2 : /Accepted/.test(st) ? 3 : 4);

export default function DoctorAlerts({ m, busy, onReview, onWhy, onChanged }) {
  const list = Object.values(m.findings).map((f) => ({ f, st: displayStatus(m, f.id) })).sort((a, b) => ORDER(a.st) - ORDER(b.st));
  if (!list.length) return null;
  return (
    <section className="docalerts" dir="ltr">
      <div className="dah">
        <b>{L('Alerts for the doctor', 'تنبيهات للطبيب')}</b>
        <span className="xs muted">{L('Raised by the agent from fixed safety rules and the record. Nothing changes his record until you decide.', 'يرفعها المساعد من قواعد سلامة ثابتة ومن السجل. لا يتغيّر شيء في سجله حتى تقرر أنت.')}</span>
      </div>
      {list.map(({ f, st }) => {
        const v = f.latest.data;
        const closed = /^(Dismissed|Closed)/.test(st);
        return (
          <div key={f.id} className={`darow${closed ? ' closed' : ''}`}>
            <span className={`dast s${ORDER(st)}`}>{plainStatus(st)}</span>
            <div className="dabody">
              <div className="b">{v.statement}</div>
              <div className="xs muted">{f.id} · v{v.version} · {fmtDate(f.latest.t)} · {v.balance ? `${v.balance.support} for · ${v.balance.against} against · ${v.balance.missing} missing` : ''}</div>
            </div>
            <div className="daact">
              <button className="btn sm" onClick={() => onWhy(f.id)}>{L('Evidence', 'الأدلة')}</button>
              {f.versions.length > 1 && <button className="btn sm" onClick={() => onChanged(f.id)}>{L('What changed', 'ما الذي تغيّر')}</button>}
              {!closed && <button className="btn sm primary" disabled={busy} onClick={() => onReview(f.id)}>{L('Review', 'راجِع')}</button>}
            </div>
          </div>
        );
      })}
    </section>
  );
}
