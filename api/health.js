// Setup check: confirms the server function runs and whether GROQ_API_KEY works.
// It never returns the key itself.
export default async function handler(req, res) {
  const key = process.env.GROQ_API_KEY;
  const out = { server: 'ok', groqKeyConfigured: Boolean(key), fallbacks: { sambanova: Boolean(process.env.SAMBANOVA_API_KEY), openrouter: Boolean(process.env.OPENROUTER_API_KEY) } };
  // ?probe=sambanova|openrouter|groq runs one tiny text request through that provider only (no patient data).
  const probe = req.query && req.query.probe;
  if (['sambanova', 'openrouter', 'groq'].includes(probe)) {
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

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(out);
}
