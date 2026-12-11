import { sources, state, nid } from './state.js';
import { ensurePdfjs } from './pdfjs.js';

const IMG_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;

export function makePageRef(sourceId, pageIndex, extra = {}) {
  return {
    id: nid(),
    sourceId,
    pageIndex,
    rotation: 0,
    cropBox: null,     // { xPct, yPct, wPct, hPct } in 0..1
    objects: [],       // Interactive editable objects: text, whiteout, highlight, rect, path, stamp, pdfEmbed
    blank: false,
    textData: null,    // { title, body, fontSize } for Text->Page
    sel: false,
    ...extra
  };
}

function guessImageMime(name, type) {
  if (type && type.startsWith('image/')) return type;
  const low = name.toLowerCase();
  if (low.endsWith('.png')) return 'image/png';
  if (low.endsWith('.webp')) return 'image/webp';
  if (low.endsWith('.gif')) return 'image/gif';
  if (low.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

async function openPdfWithPasswordRetry(pdfjsLib, bytes, fileName) {
  let password = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const params = password ? { data: bytes.slice(), password } : { data: bytes.slice() };
      const doc = await pdfjsLib.getDocument(params).promise;
      return { doc, password: password || null };
    } catch (err) {
      const isPwdErr = err && (err.name === 'PasswordException' || /password/i.test(err.message || ''));
      if (!isPwdErr) throw err;
      const msg = attempt === 0
        ? `"${fileName}" password-protected hai. Unlock karne ke liye password dalein:`
        : `Galat password. "${fileName}" ka sahi password dalein:`;
      const entered = window.prompt(msg);
      if (entered === null) throw new Error(`"${fileName}" cancel kiya gaya (password required).`);
      password = entered;
    }
  }
  throw new Error(`"${fileName}" unlock nahi ho paya (galat password).`);
}

/** Load a PDF into `sources` without adding pages to the workbench grid (used for pure-vector PDF attachment). */
export async function ingestPdfSourceOnly(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) throw new Error(`"${file.name}" PDF file nahi hai.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdfjsLib = await ensurePdfjs();
  const { doc, password } = await openPdfWithPasswordRetry(pdfjsLib, bytes, file.name);
  const id = nid();
  sources.set(id, {
    name: file.name,
    kind: 'pdf',
    bytes,
    mime: 'application/pdf',
    doc,
    password
  });
  return { sourceId: id, doc, name: file.name };
}

export async function ingest(file, at) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const id = nid();
  let newPages = [];

  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isImg = (file.type && file.type.startsWith('image/')) || IMG_EXT.test(file.name);

  if (isPdf) {
    const pdfjsLib = await ensurePdfjs();
    const { doc, password } = await openPdfWithPasswordRetry(pdfjsLib, bytes, file.name);
    sources.set(id, {
      name: file.name,
      kind: 'pdf',
      bytes,
      mime: 'application/pdf',
      doc,
      password
    });
    for (let i = 0; i < doc.numPages; i++) {
      newPages.push(makePageRef(id, i));
    }
  } else if (isImg) {
    const mime = guessImageMime(file.name, file.type);
    sources.set(id, { name: file.name, kind: 'image', bytes, mime, doc: null, password: null });
    newPages = [makePageRef(id, 0)];
  } else {
    throw new Error(`Unsupported file: ${file.name}`);
  }

  state.pages.splice(at, 0, ...newPages);
  return newPages.length;
}
