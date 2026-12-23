// Judge access code. When JUDGE_ACCESS_CODE is set on the server, every route that spends AI quota
// needs the code in the x-access-code header. The check runs on the server; a refusal is logged
// (time, route, reason only: never the code that was tried).
import { timingSafeEqual } from 'node:crypto';

export const accessRequired = () => Boolean(process.env.JUDGE_ACCESS_CODE);

function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function checkAccess(req, res, route) {
  const code = process.env.JUDGE_ACCESS_CODE;
  if (!code) return true;
  const given = req.headers?.['x-access-code'];
  if (given && same(given.trim().toUpperCase(), code.trim().toUpperCase())) return true;
  console.warn(JSON.stringify({ refused: route, reason: given ? 'wrong access code' : 'no access code', at: new Date().toISOString() }));
  res.status(401).json({ error: given ? 'That access code is not right.' : 'An access code is needed.', access: 'required' });
  return false;
}

export function refuse(res, route, status, error, reason) {
  console.warn(JSON.stringify({ refused: route, reason, at: new Date().toISOString() }));
  res.status(status).json({ error });
}

// A soft cap per visitor (IP address) to protect the free AI quotas without asking anyone to sign in.
// Kept in memory by each server instance, so it is a best-effort guard, not an exact count.
const hits = new Map();
export function rateLimited(req, res, route, max = Number(process.env.RATE_MAX || 40), windowMs = 10 * 60 * 1000) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    hits.set(ip, list);
    const wait = Math.ceil((windowMs - (now - list[0])) / 60000);
    refuse(res, route, 429, `Many requests in a short time from this browser. Please wait about ${wait} minute${wait > 1 ? 's' : ''} and try again; your file is kept.`, 'rate limit per visitor');
    return true;
  }
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return false;
}
