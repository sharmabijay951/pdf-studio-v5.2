// Dynamic, retry-safe loaders driven by libs-config.js (CORS-enabled for 100% reliable Service Worker offline caching).
import { LIBS } from './libs-config.js';

const scriptCache = new Map();

function loadScriptOnce(url) {
  if (scriptCache.has(url)) return scriptCache.get(url);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    if (url.startsWith('http://') || url.startsWith('https://')) {
      s.crossOrigin = 'anonymous';
    }
    s.src = url;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptCache.delete(url);
      reject(new Error(`Offline/Network error: "${url}" load nahi hua. Pehli baar internet ON rakh kar app kholein taaki engine cache ho jaye.`));
    };
    document.head.appendChild(s);
  });
  scriptCache.set(url, p);
  return p;
}

let workerConfigured = false;
let workerBlobUrl = null;

export async function ensurePdfjs() {
  if (!window.pdfjsLib) {
    await loadScriptOnce(LIBS.pdfJs);
  }
  if (!window.pdfjsLib) {
    throw new Error('PDF.js load nahi hua. Ek baar online open karke cache hone dein.');
  }

  if (!workerConfigured) {
    if (LIBS.pdfWorker.startsWith('./') || LIBS.pdfWorker.startsWith('/')) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
    } else {
      try {
        const res = await fetch(LIBS.pdfWorker, { mode: 'cors', credentials: 'omit' });
        if (res.ok) {
          const blob = await res.blob();
          if (workerBlobUrl) URL.revokeObjectURL(workerBlobUrl);
          workerBlobUrl = URL.createObjectURL(new Blob([blob], { type: 'text/javascript' }));
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = workerBlobUrl;
        } else {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
        }
      } catch {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
      }
    }
    workerConfigured = true;
  }
  return window.pdfjsLib;
}

export async function ensurePdfLib() {
  if (!window.PDFLib) {
    await loadScriptOnce(LIBS.pdfLib);
  }
  if (!window.PDFLib) {
    throw new Error('pdf-lib load nahi hua. Ek baar online open karke cache hone dein.');
  }
  return window.PDFLib;
}

let cantooCache = null;
export async function loadCantooPdfLib() {
  if (cantooCache) return cantooCache;
  try {
    cantooCache = await import(LIBS.cantooEsm);
    return cantooCache;
  } catch {
    cantooCache = null;
    throw new Error('Password encryption module load nahi hua. Pehli baar internet ON rakh kar retry karein.');
  }
}

export async function loadJSZip() {
  if (!window.JSZip) {
    await loadScriptOnce(LIBS.jsZip);
  }
  if (!window.JSZip) throw new Error('JSZip load nahi ho paya.');
  return window.JSZip;
}

export async function loadTesseract() {
  if (!window.Tesseract) {
    await loadScriptOnce(LIBS.tesseract);
  }
  if (!window.Tesseract) throw new Error('Tesseract OCR engine load nahi ho paya.');
  return window.Tesseract;
}

/** Check whether core PDF engines are already cached locally for offline use. */
export async function checkOfflineCacheReady() {
  if (!('caches' in window)) return false;
  try {
    const keys = [LIBS.pdfLib, LIBS.pdfJs, LIBS.pdfWorker];
    for (const k of keys) {
      const hit = await caches.match(k);
      if (!hit) return false;
    }
    return true;
  } catch {
    return false;
  }
}
