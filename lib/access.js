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
