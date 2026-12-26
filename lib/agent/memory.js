// Projection: turns the append-only event log into the current picture.
// The log is never edited; everything here is derived.

export const LAYER_OF = {
  birth: 'record', allergy: 'record', condition: 'record', medication_start: 'record', dose_change: 'record',
  lab_result: 'record', prescription: 'record', diagnosis: 'record', clinical_fact: 'record', weight: 'record',
  document: 'record', imaging: 'record', allergy_removed: 'record',
  observation: 'observation',
  finding_version: 'finding', episode_resolved: 'decision', review: 'decision', watch: 'agent', brief: 'agent', run: 'agent', info_request: 'decision', agent_note: 'agent',
};

export const byTime = (a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.seq - b.seq);

export function project(log) {
  const m = {
    events: log, records: [], observations: [], findings: {}, findingOrder: [], reviews: [], watch: {}, brief: {},
    runs: [], resolvedEpisodes: [], infoRequests: {}, allergies: [], meds: {}, labs: [], conditions: [], acute: null, weight: null,
    documents: [], imaging: [], agentNotes: [], disputedRx: [], removedAllergies: [],
  };
  for (const e of [...log].sort((a, b) => a.seq - b.seq)) {
    switch (e.kind) {
      case 'allergy': m.allergies.push(e); m.records.push(e); break;
      case 'clinical_fact': if (e.data.fact === 'allergy') m.allergies.push(e); m.records.push(e); break;
      case 'condition': m.conditions.push(e); m.records.push(e); break;
      // written only by the agent when a clinician accepts a records-disagree alert and removes the allergy, with evidence;
      // the allergy leaves the active list but stays in the history
      case 'allergy_removed': {
        const gone = m.allergies.filter((a) => a.data.cls === e.data.cls);
        if (gone.length) { m.removedAllergies.push({ event: e, allergies: gone }); m.allergies = m.allergies.filter((a) => a.data.cls !== e.data.cls); }
        // questions to the parent about this allergy are settled by the doctor's decision
        for (const r of Object.values(m.infoRequests)) if (!r.answered && String(r.id).endsWith(`-allergy:${e.data.cls}`)) r.answered = e;
        m.records.push(e); break;
      }
      case 'medication_start': { const had = m.meds[e.data.drug]; m.meds[e.data.drug] = had && had.since < e.t ? { ...had, dose: e.data.dose || had.dose, restated: [...(had.restated || []), e] } : { drug: e.data.drug, dose: e.data.dose, since: e.t, start: e, changes: [] }; m.records.push(e); break; }
      case 'dose_change': if (m.meds[e.data.drug]) { m.meds[e.data.drug].dose = e.data.to; m.meds[e.data.drug].changes.push(e); } m.records.push(e); break;
      case 'prescription': {
        if (e.data.quarantined) { m.records.push(e); break; }
        if (e.data.disputed) { m.records.push(e); m.disputedRx.push(e); break; }
        if (e.data.historical) { m.records.push(e); break; } // an older document: kept in the history, does not change the current dose // applied only after a clinician accepts the inconsistency
        const g = e.data.extracted?.generic || (e.data.extracted?.medicine ? `unlisted:${e.data.extracted.medicine}` : null);
        // a paper that only restates a medicine he already takes keeps its first start date and history
        // (otherwise a long-term medicine would look “recently started” and be linked to every new sign)
        const had = g && m.meds[g];
        if (had && had.since < e.t) m.meds[g] = { ...had, dose: e.data.extracted.dose || had.dose, restated: [...(had.restated || []), e] };
        else if (g) m.meds[g] = { drug: g, dose: e.data.extracted.dose || '', since: e.t, start: e, changes: [], prescribed: true, unlisted: !e.data.extracted?.generic };
        m.records.push(e); break;
      }
      case 'lab_result': if (!e.data.quarantined && !e.data.disputed) m.labs.push(e); m.records.push(e); break;
      case 'imaging': if (!e.data.quarantined) m.imaging.push(e); m.records.push(e); break;
      case 'document': m.documents.push(e); break; // its confirmed items are stored as their own records
      case 'weight': m.weight = e; m.records.push(e); break;
      case 'diagnosis': m.conditions.push(e); if (e.data.acute) m.acute = { since: e.t, title: e.data.title, event: e, resolved: null }; m.records.push(e); break;
      case 'birth': m.records.push(e); break;
      case 'observation':
        m.observations.push(e);
        if (m.acute && !m.acute.resolved && e.data.extracted?.recovery && e.t > m.acute.since) m.acute.resolved = e.t;
        break;
      case 'finding_version': {
        const id = e.data.finding;
        if (!m.findings[id]) { m.findings[id] = { id, type: e.data.type, versions: [] }; m.findingOrder.push(id); }
        m.findings[id].versions.push(e);
        m.findings[id].latest = e;
        m.findings[id].type = e.data.type; // an item awaiting review can become an open concern
        break;
      }
      case 'review': m.reviews.push(e); break;
      case 'info_request': m.infoRequests[e.data.id] = { ...e.data, event: e, answered: null }; break;
      // the agent closes a question when a later message answers it, or replaces it with a newer one
      case 'request_closed': if (m.infoRequests[e.data.request] && !m.infoRequests[e.data.request].answered) m.infoRequests[e.data.request].answered = e; break;
      case 'watch': {
        const w = e.data;
        if (w.op === 'open') m.watch[w.id] = { ...w, status: 'open', opened: e.t, openedCycle: e.data.cycle };
        else if (m.watch[w.id]) Object.assign(m.watch[w.id], w.op === 'close' ? { status: 'closed', closed: e.t, closedCycle: e.data.cycle } : { text: w.text ?? m.watch[w.id].text, priority: w.priority ?? m.watch[w.id].priority });
        break;
      }
      case 'brief': m.brief[e.data.finding] = { ...e.data, t: e.t }; break;
      case 'run': m.runs.push(e); break;
      case 'episode_resolved': m.resolvedEpisodes.push(e); break;
      case 'agent_note': m.agentNotes.push(e); break;
      default: break;
    }
    // a reply to a question that is not about a finding (which medicine? what happened?) names the question it answers
    if (e.data?.answers_request) {
      const req = m.infoRequests[e.data.answers_request];
      // a 'no' does not answer the question: it stays open until a name or a description comes
      if (req && !req.answered && (req.kind === 'open_review' || !/^(no|nope|لا|لأ|لا\.)$/i.test(String(e.data.text || '').trim()))) req.answered = e; // “not yet” answers “was it reviewed?”
    }
    if (e.kind === 'observation' && e.data.answers) {
      const req = Object.values(m.infoRequests).find((r) => r.finding === e.data.answers && !r.answered);
      if (req) req.answered = e;
    }
  }
  // a disputed prescription changes the medicine list only once a clinician accepts the inconsistency finding about it
  for (const e of m.disputedRx) {
    const fid = m.findingOrder.find((id) => m.findings[id].latest.data.key === e.data.disputed);
    const rev = fid && latestReview(m, fid);
    if (rev && rev.data.action === 'accept' && rev.data.apply_new !== false) {
      const g = e.data.extracted.generic;
      if (m.meds[g]) { m.meds[g].dose = e.data.extracted.dose; m.meds[g].changes.push(e); }
    }
  }
  return m;
}

export function openWatch(m) {
  return Object.values(m.watch).filter((w) => w.status === 'open');
}

export function latestReview(m, findingId) {
  const rs = m.reviews.filter((r) => r.data.finding === findingId);
  return rs[rs.length - 1] || null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(t) {
  const [y, mo, d] = t.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[mo - 1]} ${y}`;
}
export function fmtMonth(t) {
  const [y, mo] = t.slice(0, 7).split('-').map(Number);
  return `${MONTHS[mo - 1]} ${y}`;
}
export function fmtTime(t) { return t.slice(11, 16); }

export function relTime(t, now) {
  const a = new Date(t + 'Z'), b = new Date(now + 'Z');
  const days = Math.round((b - a) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  const months = Math.round(days / 30.4);
  if (months < 12) return `${months} month${months > 1 ? 's' : ''} ago`;
  const y = Math.floor(months / 12), mo = months % 12;
  return `${y} yr${y > 1 ? 's' : ''}${mo ? ` ${mo} mo` : ''} ago`;
}

export function gapText(a, b) {
  const d1 = new Date(a + 'Z'), d2 = new Date(b + 'Z');
  let months = (d2.getUTCFullYear() - d1.getUTCFullYear()) * 12 + (d2.getUTCMonth() - d1.getUTCMonth());
  if (d2.getUTCDate() < d1.getUTCDate()) months -= 1;
  const y = Math.floor(months / 12), mo = months % 12;
  if (y <= 0) return `${mo} month${mo === 1 ? '' : 's'}`;
  return `${y} year${y > 1 ? 's' : ''}${mo ? ` ${mo} month${mo > 1 ? 's' : ''}` : ''}`;
}
