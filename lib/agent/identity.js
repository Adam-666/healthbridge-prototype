// Does an uploaded document name this child? Uses only what is printed on it.
import { PATIENT } from './case.js';

export function identityCheck(doc, t) {
  const issues = [];
  const p = doc?.patient || {};
  if (p.name && !/youssef|yousef|yusuf|يوسف/i.test(p.name)) issues.push(`name “${p.name}”`);
  const born = new Date(PATIENT.born + 'T00:00Z'), at = new Date(String(t).slice(0, 10) + 'T00:00Z');
  const age = Math.floor((at - born) / (365.25 * 864e5));
  const printed = String(p.age || '').match(/\d+(?:\.\d+)?/);
  if (printed) {
    const months = /\bmo\b|mos?\b|month|شهر|أشهر|اشهر/i.test(p.age) && !/y(ea)?r|سن[ةه]/i.test(p.age);
    const years = months ? Number(printed[0]) / 12 : Number(printed[0]);
    if (Math.abs(years - age) > 1) issues.push(`age ${p.age}`);
  }
  if (/female|\bf\b|أنثى|انثى/i.test(p.sex || '')) issues.push(`sex ${p.sex}`);
  return { ok: issues.length === 0, issues, checked: Boolean(p.name || p.age || p.sex) };
}
