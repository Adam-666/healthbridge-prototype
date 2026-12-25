// Runs one agent cycle and streams each real execution event as a JSON line.
// The server is stateless: the patient's memory lives in the visitor's browser and is sent with each request.
import { runCycle } from '../lib/agent/cycle.js';
import { withBudget } from '../lib/agent/llm.js';
import { checkAccess, refuse, rateLimited } from '../lib/access.js';

const KINDS = new Set(['prescription', 'lab_result', 'observation', 'review', 'diagnosis', 'document']);
const MAX_LOG = 600;

function readBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 2_000_000) reject(new Error('too large')); });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch (e) { reject(e); } });
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  if (!checkAccess(req, res, 'cycle')) return;
  if (rateLimited(req, res, 'cycle')) return;
  let body;
  try { body = await readBody(req); } catch { refuse(res, 'cycle', 400, 'The request could not be read.', 'unreadable or oversized body'); return; }
  const { log, input } = body || {};
  if (!Array.isArray(log) || log.length > MAX_LOG || !input || !KINDS.has(input.kind) || typeof input.t !== 'string') {
    refuse(res, 'cycle', 400, 'The request is not in the expected shape.', 'invalid log or input'); return;
  }
  if (log.some((e) => !e || typeof e !== 'object' || typeof e.kind !== 'string' || typeof e.seq !== 'number' || typeof e.id !== 'string') || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(input.t)) {
    refuse(res, 'cycle', 400, 'The saved case in this browser looks damaged. Reset the demo to start again.', 'malformed log entry or time'); return;
  }
  if (input.lang !== 'ar') delete input.lang;
  // structured parent inputs: a one-tap check-in and a reported weight, checked before use
  const ck = input.data?.checkin;
  if (ck && !(['mood', 'sleep', 'energy', 'eating'].includes(ck.kind) && typeof ck.value === 'string' && ck.value.length <= 20)) delete input.data.checkin;
  const w = input.data?.weight;
  if (w && !(typeof w.value === 'number' && w.value >= 3 && w.value <= 150)) delete input.data.weight; // only the interface language, nothing else, rides along
  if (input.data?.text && String(input.data.text).length > 600) { refuse(res, 'cycle', 400, 'Notes are limited to 600 characters.', 'note too long'); return; }
  if (input.kind === 'document') {
    const d = input.data?.document;
    if (!d || typeof d !== 'object' || JSON.stringify(d).length > 40000 || (d.medicines || []).length > 12 || (d.lab_tests || []).length > 40) { refuse(res, 'cycle', 400, 'The document is not in the expected shape.', 'invalid document'); return; }
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Accel-Buffering', 'no');
  const send = (obj) => { res.write(JSON.stringify(obj) + '\n'); };
  try {
    // 42 s for all AI calls: the rule path then finishes well inside the 60 s function limit.
    const { created } = await withBudget(42000, () => runCycle({ log, input, mode: 'live', fast: body?.fast === true, emit: send, nowIso: new Date().toISOString() }));
    send({ type: 'commit', created });
  } catch (e) {
    send({ type: 'error', message: String(e.message || e) });
  }
  res.end();
}
