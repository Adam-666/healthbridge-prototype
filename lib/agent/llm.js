// Provider-agnostic LLM adapter (OpenAI-compatible chat completions; Groq by default).
// Every output is validated here. On failure: one retry, then the caller uses a template.

const BASE = process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1';
const KEY = () => process.env.LLM_API_KEY || process.env.GROQ_API_KEY;
export const MODEL_FAST = process.env.LLM_MODEL_FAST || 'openai/gpt-oss-20b';
export const MODEL_EXPLAIN = process.env.LLM_MODEL_EXPLAIN || 'openai/gpt-oss-120b';

export function llmAvailable() { return Boolean(KEY()); }
export const llmBase = () => BASE;
export const llmKey = KEY;

function validate(schema, value, path = '$') {
  if (schema.enum && !schema.enum.includes(value)) return `${path}: not in enum`;
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path}: not an object`;
    for (const k of schema.required || []) if (!(k in value)) return `${path}.${k}: missing`;
    for (const [k, s] of Object.entries(schema.properties || {})) {
      if (k in value) { const err = validate(s, value[k], `${path}.${k}`); if (err) return err; }
    }
    return null;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return `${path}: not an array`;
    if (schema.maxItems && value.length > schema.maxItems) return `${path}: too many items`;
    for (let i = 0; i < value.length; i++) { const err = validate(schema.items, value[i], `${path}[${i}]`); if (err) return err; }
    return null;
  }
  if (schema.type === 'string') return typeof value === 'string' && value.length <= (schema.maxLength || 600) ? null : `${path}: bad string`;
  if (schema.type === 'boolean') return typeof value === 'boolean' ? null : `${path}: not boolean`;
  if (schema.type === 'number') return typeof value === 'number' ? null : `${path}: not number`;
  return null;
}

// Returns { ok, value, error, usage, ms, model, attempts }
export async function callJSON({ system, user, schema, name, model = MODEL_FAST, timeoutMs = 12000 }) {
  const t0 = Date.now();
  if (!llmAvailable()) return { ok: false, error: 'no LLM key configured', ms: 0, attempts: 0, model };
  let lastErr = null, usage = { prompt: 0, completion: 0 };
  for (let attempt = 1; attempt <= 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(`${BASE}/chat/completions`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { Authorization: `Bearer ${KEY()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, temperature: 0,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          response_format: { type: 'json_schema', json_schema: { name, schema, strict: false } },
        }),
      });
      const body = await r.json().catch(() => ({}));
      if (body.usage) { usage.prompt += body.usage.prompt_tokens || 0; usage.completion += body.usage.completion_tokens || 0; }
      if (!r.ok) { lastErr = `HTTP ${r.status}: ${body?.error?.message || 'error'}`; continue; }
      const text = body.choices?.[0]?.message?.content || '';
      let value;
      try { value = JSON.parse(text); } catch { lastErr = 'invalid JSON'; continue; }
      const err = validate(schema, value);
      if (err) { lastErr = `schema: ${err}`; continue; }
      return { ok: true, value, usage, ms: Date.now() - t0, model, attempts: attempt };
    } catch (e) {
      lastErr = e.name === 'AbortError' ? 'timeout' : String(e.message || e);
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: lastErr, usage, ms: Date.now() - t0, model, attempts: 2 };
}
