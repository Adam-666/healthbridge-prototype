// Builds the case history. Records are stored as documents that existed before the demo;
// parent observations, clinician decisions and diagnoses go through real agent cycles (mode "setup").
import { HISTORY } from './case.js';
import { runCycle } from './cycle.js';

const THROUGH_AGENT = new Set(['observation', 'review', 'diagnosis']);

export async function buildCase(nowIso = new Date().toISOString()) {
  const log = [];
  let seq = 0;
  for (const h of HISTORY) {
    if (THROUGH_AGENT.has(h.kind)) {
      const { created } = await runCycle({ log, input: h, mode: 'setup', nowIso });
      log.push(...created);
      seq = log.reduce((mx, e) => Math.max(mx, e.seq), 0);
    } else {
      seq += 1;
      log.push({ id: `E-${seq}`, seq, kind: h.kind, layer: h.layer, t: h.t, recorded_at: nowIso, provenance: h.provenance, data: { ...h.data } });
    }
  }
  return log;
}
