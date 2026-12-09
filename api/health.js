// Setup check: confirms the server function runs and whether GROQ_API_KEY works.
// It never returns the key itself.
export default async function handler(req, res) {
  const key = process.env.GROQ_API_KEY;
  const out = { server: 'ok', groqKeyConfigured: Boolean(key) };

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
