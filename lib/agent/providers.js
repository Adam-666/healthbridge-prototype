// Fallback chain of OpenAI-compatible providers. Groq is first; the others are used only when their key
// is set in the server environment (never in the browser) and the provider before them is busy or failing.
// Every result records which provider and model actually answered.

const env = (k) => process.env[k];

export function visionProviders() {
  return [
    { id: 'groq', label: 'Groq', base: env('LLM_BASE_URL') || 'https://api.groq.com/openai/v1', key: env('LLM_API_KEY') || env('GROQ_API_KEY'),
      model: env('LLM_MODEL_VISION') || 'qwen/qwen3.8-27b', maxImages: 3, json: true, extra: { reasoning_effort: 'none' } },
    { id: 'sambanova', label: 'SambaNova', base: 'https://api.sambanova.ai/v1', key: env('SAMBANOVA_API_KEY'),
      model: env('SAMBANOVA_VISION_MODEL') || 'Llama-4-Maverick-17B-128E-Instruct', maxImages: 1, json: false, extra: {} },
    { id: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: env('OPENROUTER_API_KEY'),
      model: env('OPENROUTER_VISION_MODEL') || 'openrouter/free', maxImages: 3, json: false, extra: {},
      headers: { 'HTTP-Referer': 'https://healthbridge-agent.vercel.app', 'X-Title': 'HealthBridge AI' } },
  ].filter((p) => p.key);
}

export function textProviders(groqModel) {
  return [
    { id: 'groq', label: 'Groq', base: env('LLM_BASE_URL') || 'https://api.groq.com/openai/v1', key: env('LLM_API_KEY') || env('GROQ_API_KEY'), model: groqModel, schemaMode: true },
    { id: 'sambanova', label: 'SambaNova', base: 'https://api.sambanova.ai/v1', key: env('SAMBANOVA_API_KEY'), model: env('SAMBANOVA_TEXT_MODEL') || 'Llama-4-Maverick-17B-128E-Instruct', schemaMode: false },
    { id: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: env('OPENROUTER_API_KEY'), model: env('OPENROUTER_TEXT_MODEL') || 'openrouter/free', schemaMode: false,
      headers: { 'HTTP-Referer': 'https://healthbridge-agent.vercel.app', 'X-Title': 'HealthBridge AI' } },
  ].filter((p) => p.key);
}

// Put a named provider first (and only it), for testing a fallback on purpose.
export const only = (list, id) => (id ? list.filter((p) => p.id === id) : list);

export function jsonFrom(text) {
  const s = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  return JSON.parse(a >= 0 && b > a ? s.slice(a, b + 1) : s);
}

export const retryAfter = (r, msg) => Number(r.headers.get('retry-after')) || Number((String(msg).match(/try again in ([\d.]+)s/) || [])[1]) || 10;
