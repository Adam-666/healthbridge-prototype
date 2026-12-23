// Provider-agnostic LLM adapter (OpenAI-compatible chat completions; Groq first, then any configured fallback).
import { AsyncLocalStorage } from 'node:async_hooks';
import { textProviders, only, jsonFrom } from './providers.js';

// Per-request time budget. A cycle runs inside withBudget(); every AI call inside it stops in time,
// so the cycle can fall back to the rule path and still finish before the server's hard limit.
const budget = new AsyncLocalStorage();
export const withBudget = (ms, fn) => budget.run({ deadline: Date.now() + ms }, fn);
export const budgetLeft = () => { const b = budget.getStore(); return b ? b.deadline - Date.now() : Infinity; };
// Every output is validated here. On failure: one retry, then the caller uses a template.

const BASE = process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1';
const KEY = () => process.env.LLM_API_KEY || process.env.GROQ_API_KEY;
export const MODEL_FAST = process.env.LLM_MODEL_FAST || 'openai/gpt-oss-20b';
export const MODEL_EXPLAIN = process.env.LLM_MODEL_EXPLAIN || 'openai/gpt-oss-120b';

export function llmAvailable() { return Boolean(KEY() || process.env.GEMINI_API_KEY || process.env.SAMBANOVA_API_KEY || process.env.OPENROUTER_API_KEY); }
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

// Returns { ok, value, error, usage, ms, model, provider, attempts }
// a provider that answered “too many requests” is skipped until its wait is over, so the next call goes straight to another one
const cooled = new Map();
export async function callJSON({ system, user, schema, name, model = MODEL_FAST, timeoutMs = 12000, force = null, waitOn429 = 0 }) {
  const t0 = Date.now();
  const all = only(textProviders(model), force);
  const fresh = all.filter((p) => !(cooled.get(p.label) > Date.now()));
  const chain = fresh.length ? fresh : all;
  if (!chain.length) return { ok: false, error: 'no LLM key configured', ms: 0, attempts: 0, model };
  let lastErr = null, usage = { prompt: 0, completion: 0 }, attempts = 0;
  for (const [pi, p] of chain.entries()) {
    const isLast = pi === chain.length - 1;
    const sys = p.schemaMode ? system : `${system}\nReturn ONLY one JSON object that matches this JSON Schema, with no other text:\n${JSON.stringify(schema)}`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const left = budgetLeft();
      if (left < 2500) { lastErr = lastErr || 'time budget used up'; return { ok: false, error: `${lastErr} (time budget used up)`, usage, ms: Date.now() - t0, model, attempts, budget: true }; }
      attempts++;
      const ctrl = new AbortController();
      // with another provider still to try, a slow answer is cut sooner (9 s) instead of waiting the full time
      const timer = setTimeout(() => ctrl.abort(), Math.min(isLast ? timeoutMs : Math.min(timeoutMs, 9000), left - 1500));
      try {
        const r = await fetch(`${p.base}/chat/completions`, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/json', ...(p.headers || {}) },
          body: JSON.stringify({
            model: p.model, temperature: 0,
            // gpt-oss thinks before answering; for these structured tasks a short think is enough, and much faster
            ...(/gpt-oss/.test(p.model) ? { reasoning_effort: process.env.LLM_REASONING || 'low' } : {}),
            messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
            ...(p.schemaMode ? { response_format: { type: 'json_schema', json_schema: { name, schema, strict: false } } } : {}),
          }),
        });
        const raw = await r.json().catch(() => ({}));
        const body = Array.isArray(raw) ? raw[0] || {} : raw; // Gemini wraps its errors in a list
        if (body.usage) { usage.prompt += body.usage.prompt_tokens || 0; usage.completion += body.usage.completion_tokens || 0; }
        if (!r.ok) {
          lastErr = `${p.label} HTTP ${r.status}: ${body?.error?.message || 'error'}`;
          const wait = r.status === 429 ? (Number(r.headers.get('retry-after')) || Number((String(body?.error?.message).match(/try again in ([\d.]+)s/) || [])[1]) || 30) : 0;
          if (r.status === 429) cooled.set(p.label, Date.now() + wait * 1000);
          if (r.status >= 500) cooled.set(p.label, Date.now() + 30 * 1000); // “high demand” or a server error: skip it for 30 s
          // no credit or no access (for example “a payment method is required”): skip this provider for six hours
          if ([401, 402, 403].includes(r.status)) { cooled.set(p.label, Date.now() + 6 * 3600 * 1000); break; }
          if (r.status === 429 && waitOn429 && attempt === 1 && isLast) {
            if (wait <= waitOn429 && wait * 1000 + 3000 < budgetLeft()) { await new Promise((res) => setTimeout(res, wait * 1000 + 300)); continue; }
          }
          if (r.status === 429 || r.status >= 500) break;
          continue;
        }
        const text = body.choices?.[0]?.message?.content || '';
        let value;
        try { value = p.schemaMode ? JSON.parse(text) : jsonFrom(text); } catch { lastErr = `${p.label}: invalid JSON`; continue; }
        const err = validate(schema, value);
        if (err) { lastErr = `${p.label} schema: ${err}`; continue; }
        return { ok: true, value, usage, ms: Date.now() - t0, model: p.id === 'groq' ? p.model : `${body.model || p.model} via ${p.label}`, provider: p.label, attempts };
      } catch (e) {
        lastErr = `${p.label}: ${e.name === 'AbortError' ? 'timeout' : String(e.message || e)}`;
        if (e.name === 'AbortError') break; // a provider that timed out once will not be faster on a retry
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return { ok: false, error: lastErr, usage, ms: Date.now() - t0, model, attempts };
}
