// Reads one uploaded document with the vision model. The key stays on the server.
// Nothing is stored here: the result goes back to the browser for the parent to confirm.
import { readDocument } from '../lib/agent/reader.js';
import { checkAccess, refuse, rateLimited } from '../lib/access.js';

const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 1_400_000; // ~1 MB per page after base64
const IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function readBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 4_400_000) reject(new Error('too large')); });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch (e) { reject(e); } });
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  if (!checkAccess(req, res, 'extract')) return;
  if (rateLimited(req, res, 'extract')) return;
  let body;
  try { body = await readBody(req); } catch { refuse(res, 'extract', 413, 'The file is too large. Try a smaller photo.', 'body too large'); return; }
  const images = Array.isArray(body?.images) ? body.images : [];
  if (!images.length || images.length > MAX_IMAGES || images.some((u) => typeof u !== 'string' || u.length > MAX_IMAGE_CHARS || !IMG.test(u))) {
    refuse(res, 'extract', 400, 'Send 1 to 3 page images (JPEG, PNG or WebP).', 'bad images'); return;
  }
  const pdfText = typeof body.pdfText === 'string' ? body.pdfText.slice(0, 8000) : '';
  const force = process.env.ALLOW_PROVIDER_TESTS && ['groq', 'sambanova', 'openrouter'].includes(body.force) ? body.force : null; // for testing one provider on purpose
  const testModel = process.env.ALLOW_PROVIDER_TESTS && typeof body.model === 'string' ? body.model.slice(0, 80) : null; // testing only: a free OpenRouter model
  const out = await readDocument({ images, pdfText, force, testModel });
  res.setHeader('Cache-Control', 'no-store');
  if (!out.ok) { res.status(502).json({ error: out.error, tried: out.tried, ms: out.ms }); return; }
  res.status(200).json(out);
}
