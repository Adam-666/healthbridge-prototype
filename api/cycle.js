// Runs one agent cycle and streams each real execution event as a JSON line.
// The server is stateless: the patient's memory lives in the visitor's browser and is sent with each request.
import { runCycle } from '../lib/agent/cycle.js';
import { withBudget } from '../lib/agent/llm.js';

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
  let body;
  try { body = await readBody(req); } catch { res.status(400).json({ error: 'bad body' }); return; }
  const { log, input } = body || {};
  if (!Array.isArray(log) || log.length > MAX_LOG || !input || !KINDS.has(input.kind) || typeof input.t !== 'string') {
    res.status(400).json({ error: 'invalid request' }); return;
  }
  if (input.data?.text && String(input.data.text).length > 600) { res.status(400).json({ error: 'text too long' }); return; }
  if (input.kind === 'document') {
    const d = input.data?.document;
    if (!d || typeof d !== 'object' || JSON.stringify(d).length > 40000 || (d.medicines || []).length > 12 || (d.lab_tests || []).length > 40) { res.status(400).json({ error: 'invalid document' }); return; }
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Accel-Buffering', 'no');
  const send = (obj) => { res.write(JSON.stringify(obj) + '\n'); };
  try {
    // 42 s for all AI calls: the rule path then finishes well inside the 60 s function limit.
    const { created } = await withBudget(42000, () => runCycle({ log, input, mode: 'live', emit: send, nowIso: new Date().toISOString() }));
    send({ type: 'commit', created });
  } catch (e) {
    send({ type: 'error', message: String(e.message || e) });
  }
  res.end();
}
