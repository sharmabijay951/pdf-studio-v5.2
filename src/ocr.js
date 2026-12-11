// Lazy-loaded On-Demand OCR Engine using Tesseract.js v5 (English, Hindi, English+Hindi).
import { loadTesseract } from './pdfjs.js';
import { renderPage } from './render.js';
import { download } from './ops.js';

export function initOcr({ onInsertTextPage, onStatus }) {
  const modal = document.getElementById('ocrModal');
  const langSel = document.getElementById('ocrLang');
  const runBtn = document.getElementById('runOcrBtn');
  const statusEl = document.getElementById('ocrStatus');
  const progTrack = document.getElementById('ocrProgTrack');
  const progFill = document.getElementById('ocrProgFill');
  const outputEl = document.getElementById('ocrOutput');

  let targetPages = [];
  let running = false;

  document.getElementById('closeOcrModal').addEventListener('click', () => {
    if (running) return;
    modal.classList.add('hidden');
  });

  document.getElementById('copyOcrBtn').addEventListener('click', async () => {
    if (!outputEl.value.trim()) return;
    try {
      await navigator.clipboard.writeText(outputEl.value);
      statusEl.textContent = '✔ Text clipboard me copy ho gaya.';
    } catch {
      outputEl.select();
      document.execCommand('copy');
      statusEl.textContent = '✔ Text copy ho gaya.';
    }
  });

  document.getElementById('downloadOcrBtn').addEventListener('click', () => {
    if (!outputEl.value.trim()) return;
    download(new Blob([outputEl.value], { type: 'text/plain;charset=utf-8' }), 'ocr-text.txt', 'text/plain');
  });

  document.getElementById('ocrToPageBtn').addEventListener('click', () => {
    const body = outputEl.value.trim();
    if (!body) return;
    onInsertTextPage({ title: 'OCR Extracted Text', body, fontSize: 11 });
    modal.classList.add('hidden');
    onStatus?.('✔ OCR text ko naye PDF page ke roop me add kar diya.');
  });

  runBtn.addEventListener('click', async () => {
    if (running || !targetPages.length) return;
    running = true;
    runBtn.disabled = true;
    progTrack.classList.remove('hidden');
    progFill.style.width = '5%';
    outputEl.value = '';

    let worker = null;
    try {
      statusEl.textContent = 'Tesseract.js OCR engine load ho raha hai...';
      const Tesseract = await loadTesseract();
      const lang = langSel.value;

      statusEl.textContent = `Language model (${lang}) initialize ho raha hai...`;
      worker = await Tesseract.createWorker(lang, 1, {
        logger: (m) => {
          if (m.status && typeof m.progress === 'number') {
            const pct = Math.max(5, Math.round(m.progress * 100));
            progFill.style.width = pct + '%';
            statusEl.textContent = `${m.status} (${pct}%)`;
          }
        }
      });

      const chunks = [];
      const cv = document.createElement('canvas');

      for (let i = 0; i < targetPages.length; i++) {
        statusEl.textContent = `OCR scan: page ${i + 1} of ${targetPages.length}...`;
        await renderPage(targetPages[i], cv, { scale: 2.0, native: true, includeEdits: true, applyCrop: true }).done;
        const { data } = await worker.recognize(cv);
        chunks.push(targetPages.length > 1 ? `--- Page ${i + 1} ---\n${data.text.trim()}` : data.text.trim());
        cv.width = 0;
        cv.height = 0;
      }

      outputEl.value = chunks.join('\n\n');
      progFill.style.width = '100%';
      statusEl.textContent = `✔ OCR complete (${targetPages.length} page).`;
    } catch (err) {
      console.error(err);
      statusEl.textContent = '⚠ OCR error: ' + (err.message || 'Check internet connection.');
    } finally {
      if (worker) {
        try { await worker.terminate(); } catch {}
      }
      running = false;
      runBtn.disabled = false;
      setTimeout(() => progTrack.classList.add('hidden'), 800);
    }
  });

  function open(pages) {
    targetPages = pages;
    outputEl.value = '';
    statusEl.textContent = `${pages.length} page(s) ready for OCR. Language chunein aur Start OCR dabaein.`;
    modal.classList.remove('hidden');
  }

  return { open };
}
