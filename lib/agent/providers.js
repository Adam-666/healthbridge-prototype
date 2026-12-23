// Fallback chain of OpenAI-compatible providers. Groq is first; the others are used only when their key
// is set in the server environment (never in the browser) and the provider before them is busy or failing.
// Every result records which provider and model actually answered.

const env = (k) => process.env[k];

export function visionProviders() {
  return [
    { id: 'groq', label: 'Groq', base: env('LLM_BASE_URL') || 'https://api.groq.com/openai/v1', key: env('LLM_API_KEY') || env('GROQ_API_KEY'),
      model: env('LLM_MODEL_VISION') || 'qwen/qwen3.8-27b', maxImages: 3, json: true, extra: { reasoning_effort: 'none' } },
    // Gemini reads images too: free key, no card; second in line because it is fast and rarely all busy at once
    { id: 'gemini', label: 'Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: env('GEMINI_API_KEY'), model: env('GEMINI_VISION_MODEL') || 'gemini-flash-latest', maxImages: 3, json: true, extra: {}, attempts: 1 },
    { id: 'gemini', label: 'Gemini Lite', base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: env('GEMINI_API_KEY'), model: env('GEMINI_LITE_MODEL') || 'gemini-flash-lite-latest', maxImages: 3, json: true, extra: {}, attempts: 1 },
    { id: 'sambanova', label: 'SambaNova', base: 'https://api.sambanova.ai/v1', key: env('SAMBANOVA_API_KEY'),
      model: env('SAMBANOVA_VISION_MODEL') || 'gemma-4-31B-it', maxImages: 3, json: false, extra: {} },
    // Free OpenRouter models are often busy: try several, one attempt each.
    ...(env('OPENROUTER_VISION_MODELS') || 'google/gemma-4-31b-it:free,meta/muse-ember-1.1:free,nvidia/nemotron-3.5-super-vl:free,google/gemma-4-26b-a4b-it:free')
      .split(',').map((m) => m.trim()).filter(Boolean).map((m) => ({
        id: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: env('OPENROUTER_API_KEY'),
        model: m, maxImages: 3, json: false, extra: {}, attempts: 1,
        headers: { 'HTTP-Referer': 'https://healthbridge-agent.vercel.app', 'X-Title': 'HealthBridge AI' } })),
  ].filter((p) => p.key);
}

export function textProviders(groqModel) {
  const groqKey = env('LLM_API_KEY') || env('GROQ_API_KEY');
  const groqBase = env('LLM_BASE_URL') || 'https://api.groq.com/openai/v1';
  // Groq counts its free limits per model: a second Groq model is extra capacity when the first is busy
  const alt = env('GROQ_BACKUP_MODEL') || (groqModel === 'openai/gpt-oss-120b' ? 'openai/gpt-oss-20b' : 'llama-3.3-70b-versatile');
  return [
    { id: 'groq', label: 'Groq', base: groqBase, key: groqKey, model: groqModel, schemaMode: true },
    { id: 'groq', label: `Groq ${alt}`, base: groqBase, key: groqKey, model: alt, schemaMode: alt.startsWith('openai/') },
    // Google AI Studio: free key, no card; used only when its key is set
    { id: 'gemini', label: 'Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: env('GEMINI_API_KEY'), model: env('GEMINI_TEXT_MODEL') || 'gemini-flash-latest', schemaMode: false },
    { id: 'gemini', label: 'Gemini Lite', base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: env('GEMINI_API_KEY'), model: env('GEMINI_LITE_MODEL') || 'gemini-flash-lite-latest', schemaMode: false },
    { id: 'sambanova', label: 'SambaNova', base: 'https://api.sambanova.ai/v1', key: env('SAMBANOVA_API_KEY'), model: env('SAMBANOVA_TEXT_MODEL') || 'gpt-oss-120b', schemaMode: false },
    { id: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: env('OPENROUTER_API_KEY'), model: env('OPENROUTER_TEXT_MODEL') || 'nvidia/nemotron-3.5-super-vl:free', schemaMode: false,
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
