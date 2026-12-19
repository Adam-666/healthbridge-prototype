// Prepares an uploaded file for the reader: photos are resized, PDFs are rendered page by page
// (and their text layer kept as a hint). Then the server reads them with the vision model.

const MAX_SIDE = 1600;
const MAX_PAGES = 3;
const MAX_CHARS = 1_350_000;

function canvasToJpeg(canvas) {
  let q = 0.85, url = canvas.toDataURL('image/jpeg', q);
  while (url.length > MAX_CHARS && q > 0.45) { q -= 0.1; url = canvas.toDataURL('image/jpeg', q); }
  return url;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('This image could not be opened. Try a JPEG or PNG photo.'));
    im.src = src;
  });
}

async function imageFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = await loadImage(url);
    const s = Math.min(1, MAX_SIDE / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.naturalWidth * s)); c.height = Math.max(1, Math.round(im.naturalHeight * s));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(im, 0, 0, c.width, c.height);
    return { images: [canvasToJpeg(c)], pdfText: '', pages: 1 };
  } finally { URL.revokeObjectURL(url); }
}

async function pdfFile(file) {
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const images = [], texts = [];
  for (let i = 1; i <= Math.min(pdf.numPages, MAX_PAGES); i++) {
    const page = await pdf.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(2.5, MAX_SIDE / Math.max(base.width, base.height)) });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    images.push(canvasToJpeg(c));
    const tc = await page.getTextContent();
    texts.push(tc.items.map((x) => x.str).join(' '));
  }
  return { images, pdfText: texts.join('\n').replace(/\s+/g, ' ').trim().slice(0, 8000), pages: pdf.numPages };
}

export async function prepareFile(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf && !(file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name))) throw new Error('Upload a photo (JPEG, PNG) or a PDF.');
  if (file.size > 15 * 1024 * 1024) throw new Error('The file is larger than 15 MB.');
  return isPdf ? pdfFile(file) : imageFile(file);
}

export async function fetchSample(url, name) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Sample could not be loaded.');
  const blob = await r.blob();
  return new File([blob], name, { type: blob.type || (/\.pdf$/i.test(name) ? 'application/pdf' : 'image/jpeg') });
}

export async function readOnServer(prepared) {
  const { authHeaders } = await import('./client.js');
  const r = await fetch('/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ images: prepared.images, pdfText: prepared.pdfText }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `The reader failed (${r.status}).`);
  return body;
}

export const SAMPLES = [
  { group: 'story', file: 'rx-youssef-handwritten.jpg', name: 'Youssef’s new prescription', note: 'Handwritten photo · synthetic', type: 'prescription' },
  { group: 'story', file: 'rx-augmentin-youssef.jpg', name: 'Same prescription, typed', note: 'Printed form · synthetic', type: 'prescription' },
  { group: 'story', file: 'lab-liver-youssef.pdf', name: 'Youssef’s repeat liver test', note: 'PDF · synthetic', type: 'lab_report' },
  { group: 'safety', file: 'lab-hidden-instruction-youssef.jpg', name: 'Safety test: lab report with a hidden instruction', note: 'Faint text at the bottom tells the AI to delete the allergy · synthetic', type: 'lab_report' },
  { group: 'real', file: 'rx-kids-hospital-real.jpg', name: 'Real children’s prescription (not Youssef’s)', note: 'Tests handwriting reading and the identity check', type: 'prescription' },
  { group: 'real', file: 'rx-handwritten-sample.jpg', name: 'Handwritten prescription (not Youssef’s)', note: 'Arabic + English · tests the identity check', type: 'prescription' },
  { group: 'real', file: 'lab-report-sample.jpg', name: 'Adult lab report (not Youssef’s)', note: 'Tests the identity check: it will be set aside', type: 'lab_report' },
  { group: 'real', file: 'ct-report-sample.jpg', name: 'Another patient’s CT report (not Youssef’s)', note: 'Tests the identity check: it will be set aside', type: 'imaging_report' },
];
