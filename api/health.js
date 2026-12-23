// Setup check: confirms the server function runs and whether GROQ_API_KEY works.
// It never returns the key itself.
import { accessRequired, checkAccess } from '../lib/access.js';
import { snapshotInfo } from '../lib/agent/labels.js';

export default async function handler(req, res) {
  const key = process.env.GROQ_API_KEY;
  const out = { server: 'ok', accessRequired: accessRequired(), groqKeyConfigured: Boolean(key), fallbacks: { gemini: Boolean(process.env.GEMINI_API_KEY), sambanova: Boolean(process.env.SAMBANOVA_API_KEY), openrouter: Boolean(process.env.OPENROUTER_API_KEY) }, labelSnapshot: snapshotInfo() };
  // Diagnostics below spend AI quota or list provider details: they need the access code too.
  if (req.query && (req.query.probe || req.query.ping || req.query.models) && !checkAccess(req, res, 'health-diagnostics')) return;
  // ?probe=sambanova|openrouter|groq runs one tiny text request through that provider only (no patient data).
  const probe = req.query && req.query.probe;
  if (['sambanova', 'openrouter', 'groq', 'gemini'].includes(probe)) {
    const { callJSON } = await import('../lib/agent/llm.js');
    const r = await callJSON({ name: 'probe', force: probe, system: 'Answer in JSON.', user: 'Say ok.', schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'string' } } } });
    out.probe = { provider: probe, ok: r.ok, model: r.model, ms: r.ms, error: r.ok ? undefined : r.error };
  }

  if (key && req.query && req.query.ping === '1') {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      out.groqReachable = r.ok;
      out.groqStatus = r.status;
      if (r.ok) {
        const data = await r.json();
        out.groqModels = (data.data || []).map((m) => m.id).sort();
      }
    } catch (e) {
      out.groqReachable = false;
      out.groqError = String(e);
    }
  }

  // ?models=sambanova|openrouter lists that provider's model ids (names only).
  const lm = req.query && req.query.models;
  const bases = { sambanova: ['https://api.sambanova.ai/v1', process.env.SAMBANOVA_API_KEY], openrouter: ['https://openrouter.ai/api/v1', process.env.OPENROUTER_API_KEY] };
  if (bases[lm] && bases[lm][1]) {
    try {
      const r = await fetch(`${bases[lm][0]}/models`, { headers: { Authorization: `Bearer ${bases[lm][1]}` } });
      const data = await r.json();
      const list = (data.data || []);
      out.models = lm === 'openrouter'
        ? list.filter((m) => /:free$/.test(m.id) && (m.architecture?.input_modalities || []).includes('image')).map((m) => m.id).sort()
        : list.map((m) => m.id).sort();
    } catch (e) { out.modelsError = String(e); }
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(out);
}
