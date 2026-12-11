// Export Engine Pro: Background Web Worker + Safe Main-Thread Fallback, Live Compression Estimator, Flatten, Password Protect/Unlock, Vector Paths & Stamps.
import { sources } from './state.js';
import { LIBS } from './libs-config.js';
import { ensurePdfLib, loadCantooPdfLib, loadJSZip } from './pdfjs.js';
import { renderPage, A4_PT, isWinAnsiSafe, renderUnicodeTextPng } from './render.js';

const SIZES = { a4: A4_PT, letter: [612, 792] };
export const COMPRESS_PRESETS = {
  low: { scale: 1.25, quality: 0.55 },
  balanced: { scale: 1.6, quality: 0.68 },
  high: { scale: 2.0, quality: 0.80 }
};

const tick = () => new Promise((r) => setTimeout(r, 0));

let pdfWorker = null;
let workerReady = false;
let workerJobCounter = 0;

export function initPdfWorker(onBadge) {
  if (location.protocol === 'file:' || typeof Worker === 'undefined') {
    onBadge?.('Worker: Main Thread');
    return;
  }
  try {
    pdfWorker = new Worker('./src/pdf-worker.js');
    workerReady = true;
    onBadge?.('Worker: Active');
    pdfWorker.onerror = () => {
      workerReady = false;
      pdfWorker = null;
      onBadge?.('Worker: Fallback');
    };
  } catch {
    workerReady = false;
    onBadge?.('Worker: Fallback');
  }
}

export function parseRanges(str, max) {
  return str.split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
    const m = t.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) throw new Error(`Galat range "${t}". Example: 1-3, 5, 8-10`);
    const a = +m[1];
    const b = +(m[2] ?? m[1]);
    if (a < 1 || b < a || b > max) throw new Error(`Range "${t}" 1-${max} ke bahar hai.`);
    return Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i);
  });
}

export function download(data, name, type = 'application/pdf') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function dataUrlToBytes(dataUrl) {
  const header = dataUrl.split(',')[0] || '';
  const base64 = dataUrl.split(',')[1] || '';
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, isJpg: header.includes('image/jpeg') || header.includes('image/jpg') };
}

export async function estimateCompressedSize(pages, presetKey) {
  if (!pages.length) return 0;
  const preset = COMPRESS_PRESETS[presetKey] || COMPRESS_PRESETS.balanced;
  const sampleIdxs = pages.length === 1 ? [0] : [0, Math.floor(pages.length / 2)];
  const cv = document.createElement('canvas');
  let sampleBytes = 0;

  for (const idx of sampleIdxs) {
    await renderPage(pages[idx], cv, { scale: preset.scale, includeEdits: true, applyCrop: true }).done;
    const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', preset.quality));
    if (blob) sampleBytes += blob.size;
    cv.width = 0; cv.height = 0;
  }

  return Math.round((sampleBytes / sampleIdxs.length) * pages.length + 12 * 1024);
}

async function preparePayload(pages, opt, onProgress) {
  const usedIds = new Set();
  for (const p of pages) {
    if (p.sourceId) usedIds.add(p.sourceId);
    for (const obj of p.objects || []) {
      if (obj.type === 'pdfEmbed' && obj.embedSourceId) usedIds.add(obj.embedSourceId);
    }
  }
  const sourceMap = {};
  for (const id of usedIds) {
    const s = sources.get(id);
    if (!s) continue;
    sourceMap[id] = { kind: s.kind, bytes: s.bytes, mime: s.mime, password: s.password || null };
  }

  const preset = COMPRESS_PRESETS[opt.compressPreset] || COMPRESS_PRESETS.balanced;
  const preparedPages = [];

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const s = sources.get(p.sourceId);
    const entry = {
      sourceId: p.sourceId,
      pageIndex: p.pageIndex,
      rotation: p.rotation,
      cropBox: p.cropBox,
      blank: p.blank,
      textData: p.textData,
      objects: [],
      preRenderedJpg: null,
      preW: 0,
      preH: 0,
      transcodedImgBytes: null,
      textPageImgBytes: null
    };

    if (opt.compress) {
      const cv = document.createElement('canvas');
      await renderPage(p, cv, { scale: preset.scale, includeEdits: true, applyCrop: true }).done;
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', preset.quality));
      entry.preRenderedJpg = new Uint8Array(await blob.arrayBuffer());
      entry.preW = cv.width / preset.scale;
      entry.preH = cv.height / preset.scale;
      cv.width = 0; cv.height = 0;
      onProgress?.(i + 1, pages.length, 'Compressing');
      await tick();
    } else {
      if (p.textData && (!isWinAnsiSafe(p.textData.title) || !isWinAnsiSafe(p.textData.body))) {
        const cv = document.createElement('canvas');
        await renderPage(p, cv, { scale: 2.0, includeEdits: false, applyCrop: false }).done;
        const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
        entry.textPageImgBytes = new Uint8Array(await blob.arrayBuffer());
        cv.width = 0; cv.height = 0;
      }

      if (s && s.kind === 'image' && ((s.mime !== 'image/jpeg' && s.mime !== 'image/png') || p.rotation !== 0)) {
        const cv = document.createElement('canvas');
        await renderPage(p, cv, { scale: 1.5, native: true, includeEdits: false, applyCrop: false }).done;
        const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.92));
        entry.transcodedImgBytes = new Uint8Array(await blob.arrayBuffer());
        cv.width = 0; cv.height = 0;
      }

      for (const obj of p.objects || []) {
        if (obj.type === 'text' && !isWinAnsiSafe(obj.text)) {
          const estPt = Math.max(10, obj.sizePct * A4_PT[1]);
          const stamp = await renderUnicodeTextPng(obj.text, estPt, obj.color);
          entry.objects.push({ ...obj, unicodeStamp: stamp });
        } else if (obj.type === 'stamp' && obj.dataUrl) {
          const { bytes, isJpg } = dataUrlToBytes(obj.dataUrl);
          entry.objects.push({ ...obj, dataUrl: undefined, imgBytes: bytes, isJpg });
        } else {
          entry.objects.push(obj);
        }
      }
    }

    preparedPages.push(entry);
  }

  return { pages: preparedPages, sourceMap };
}

function runInWorker(payload, opt, onProgress) {
  return new Promise((resolve, reject) => {
    const jobId = ++workerJobCounter;
    const handler = (e) => {
      const msg = e.data;
      if (!msg || msg.jobId !== jobId) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.done, msg.total, 'Building PDF (Worker)');
      } else if (msg.type === 'done') {
        pdfWorker.removeEventListener('message', handler);
        resolve(msg.bytes);
      } else if (msg.type === 'error') {
        pdfWorker.removeEventListener('message', handler);
        reject(new Error(msg.message));
      }
    };
    pdfWorker.addEventListener('message', handler);
    pdfWorker.postMessage({ jobId, pages: payload.pages, sourceMap: payload.sourceMap, opt, libs: LIBS });
  });
}

function getVisibleBox(srcPage) {
  const cb = srcPage.getCropBox();
  if (cb && cb.width > 0 && cb.height > 0) return cb;
  return srcPage.getMediaBox();
}

/**
 * Safely embed a PDFPage while respecting non-zero CropBox/MediaBox origin (x, y) AND optional sub-crop `ec`.
 * Fixes pdf-lib's default { left:0, bottom:0, right:w, top:h } clipping bug on cropped shipping labels/PDFs!
 */
async function embedPageSafe(out, srcPage, ec = null, totalRot = 0) {
  const cb = getVisibleBox(srcPage);
  let left = cb.x;
  let bottom = cb.y;
  let right = cb.x + cb.width;
  let top = cb.y + cb.height;

  if (ec) {
    let l = left, b = bottom, r = right, t = top;
    if (totalRot === 0) {
      l = cb.x + ec.xPct * cb.width;
      r = cb.x + (ec.xPct + ec.wPct) * cb.width;
      t = cb.y + (1 - ec.yPct) * cb.height;
      b = cb.y + (1 - ec.yPct - ec.hPct) * cb.height;
    } else if (totalRot === 90) {
      b = cb.y + ec.xPct * cb.height;
      t = cb.y + (ec.xPct + ec.wPct) * cb.height;
      l = cb.x + ec.yPct * cb.width;
      r = cb.x + (ec.yPct + ec.hPct) * cb.width;
    } else if (totalRot === 180) {
      l = cb.x + (1 - ec.xPct - ec.wPct) * cb.width;
      r = cb.x + (1 - ec.xPct) * cb.width;
      b = cb.y + ec.yPct * cb.height;
      t = cb.y + (ec.yPct + ec.hPct) * cb.height;
    } else if (totalRot === 270) {
      t = cb.y + (1 - ec.xPct) * cb.height;
      b = cb.y + (1 - ec.xPct - ec.wPct) * cb.height;
      r = cb.x + (1 - ec.yPct) * cb.width;
      l = cb.x + (1 - ec.yPct - ec.hPct) * cb.width;
    }
    if (r - l >= 2 && t - b >= 2) {
      left = l; bottom = b; right = r; top = t;
    }
  }

  const bbox = { left, bottom, right, top };
  const matrix = [1, 0, 0, 1, -left, -bottom];
  return out.embedPage(srcPage, bbox, matrix);
}

function hexToRgb(hex, rgbFn) {
  const h = (hex || '#000000').replace('#', '');
  return rgbFn(
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255
  );
}

function wrapPdfLines(font, text, size, maxWidth) {
  const paras = (text || '').split(/\r?\n/);
  const lines = [];
  for (const para of paras) {
    if (!para.trim()) { lines.push(''); continue; }
    const words = para.split(/\s+/);
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (font.widthOfTextAtSize(test, size) > maxWidth && cur) {
        lines.push(cur);
        cur = w;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

async function buildOnMainThread(payload, opt, onProgress) {
  const hasLocked = Object.values(payload.sourceMap).some((s) => Boolean(s.password));
  const needsEncrypt = Boolean(opt.userPassword || opt.ownerPassword);
  const lib = (hasLocked || needsEncrypt) ? await loadCantooPdfLib() : await ensurePdfLib();
  const { PDFDocument, rgb, degrees, StandardFonts } = lib;

  const out = await PDFDocument.create();
  const boldFont = await out.embedFont(StandardFonts.HelveticaBold);
  const regularFont = await out.embedFont(StandardFonts.Helvetica);
  const parsedDocs = new Map();

  for (let i = 0; i < payload.pages.length; i++) {
    const p = payload.pages[i];
    const s = payload.sourceMap[p.sourceId];
    const hasEdits = (p.objects && p.objects.length > 0);
    let page;

    if (p.preRenderedJpg) {
      const jpgImg = await out.embedJpg(p.preRenderedJpg);
      page = out.addPage([p.preW, p.preH]);
      page.drawImage(jpgImg, { x: 0, y: 0, width: p.preW, height: p.preH });
    } else if (p.blank || p.textData) {
      const swap = p.rotation === 90 || p.rotation === 270;
      page = out.addPage(swap ? [A4_PT[1], A4_PT[0]] : [...A4_PT]);
      if (p.textData && !p.textPageImgBytes) {
        const margin = 44;
        let y = page.getHeight() - margin;
        if (p.textData.title) {
          const ts = p.textData.fontSize + 6;
          y -= ts;
          page.drawText(p.textData.title, { x: margin, y, size: ts, font: boldFont, color: rgb(0.07, 0.09, 0.15) });
          y -= ts * 0.7;
        }
        const bs = p.textData.fontSize || 12;
        const lines = wrapPdfLines(regularFont, p.textData.body, bs, page.getWidth() - margin * 2);
        for (const line of lines) {
          y -= bs * 1.45;
          if (y < margin) break;
          if (line) page.drawText(line, { x: margin, y, size: bs, font: regularFont, color: rgb(0.07, 0.09, 0.15) });
        }
      } else if (p.textPageImgBytes) {
        const png = await out.embedPng(p.textPageImgBytes);
        page.drawImage(png, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
      }
    } else if (s && s.kind === 'image') {
      const bytes = p.transcodedImgBytes || s.bytes;
      const mime = p.transcodedImgBytes ? 'image/jpeg' : s.mime;
      const img = mime === 'image/png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      const m = (opt.margin || 0) * 2.835;
      let [pw, ph] = SIZES[opt.size] ? [...SIZES[opt.size]] : [img.width * 0.75 + 2 * m, img.height * 0.75 + 2 * m];
      if (SIZES[opt.size]) {
        const land = opt.orient === 'l' || (opt.orient === 'auto' && img.width > img.height);
        if (land !== pw > ph) [pw, ph] = [ph, pw];
      }
      const k = Math.min((pw - 2 * m) / img.width, (ph - 2 * m) / img.height);
      page = out.addPage([pw, ph]);
      page.drawImage(img, {
        x: (pw - img.width * k) / 2,
        y: (ph - img.height * k) / 2,
        width: img.width * k,
        height: img.height * k
      });
    } else if (s && s.kind === 'pdf') {
      let srcDoc = parsedDocs.get(p.sourceId);
      if (!srcDoc) {
        const loadOpts = s.password ? { password: s.password } : { ignoreEncryption: true };
        srcDoc = await PDFDocument.load(s.bytes, loadOpts);
        if (opt.flatten) {
          try { srcDoc.getForm().flatten(); } catch {}
        }
        parsedDocs.set(p.sourceId, srcDoc);
      }
      const srcPage = srcDoc.getPage(p.pageIndex);
      const totalRot = ((srcPage.getRotation().angle || 0) + p.rotation) % 360;

      if (totalRot === 0 && !hasEdits && !p.cropBox) {
        const [copied] = await out.copyPages(srcDoc, [p.pageIndex]);
        page = out.addPage(copied);
      } else {
        const embedded = await embedPageSafe(out, srcPage, null, 0);
        const { width, height } = embedded;
        if (totalRot === 90) {
          page = out.addPage([height, width]);
          page.drawPage(embedded, { x: 0, y: width, rotate: degrees(-90) });
        } else if (totalRot === 180) {
          page = out.addPage([width, height]);
          page.drawPage(embedded, { x: width, y: height, rotate: degrees(180) });
        } else if (totalRot === 270) {
          page = out.addPage([height, width]);
          page.drawPage(embedded, { x: height, y: 0, rotate: degrees(90) });
        } else {
          page = out.addPage([width, height]);
          page.drawPage(embedded, { x: 0, y: 0 });
        }
      }
    }

    if (!p.preRenderedJpg && page) {
      const pw = page.getWidth();
      const ph = page.getHeight();
      for (const obj of p.objects || []) {
        if (obj.type === 'pdfEmbed' && obj.embedSourceId) {
          const es = payload.sourceMap[obj.embedSourceId];
          if (es && es.kind === 'pdf') {
            let embedDoc = parsedDocs.get(obj.embedSourceId);
            if (!embedDoc) {
              const loadOpts = es.password ? { password: es.password } : { ignoreEncryption: true };
              embedDoc = await PDFDocument.load(es.bytes, loadOpts);
              if (opt.flatten) {
                try { embedDoc.getForm().flatten(); } catch {}
              }
              parsedDocs.set(obj.embedSourceId, embedDoc);
            }
            const embedSrcPage = embedDoc.getPage(obj.embedPageIndex || 0);
            try {
              const rot = (((embedSrcPage.getRotation().angle || 0) + (obj.embedRotation || 0)) % 360 + 360) % 360;
              const embedded = await embedPageSafe(out, embedSrcPage, obj.embedCropBox || null, rot);
              const boxX = obj.xPct * pw, boxW = obj.wPct * pw, boxH = obj.hPct * ph, boxY = ph - obj.yPct * ph - boxH;
              if (rot === 90) {
                page.drawPage(embedded, { x: boxX, y: boxY + boxH, width: boxH, height: boxW, rotate: degrees(-90) });
              } else if (rot === 180) {
                page.drawPage(embedded, { x: boxX + boxW, y: boxY + boxH, width: boxW, height: boxH, rotate: degrees(180) });
              } else if (rot === 270) {
                page.drawPage(embedded, { x: boxX + boxW, y: boxY, width: boxH, height: boxW, rotate: degrees(90) });
              } else {
                page.drawPage(embedded, { x: boxX, y: boxY, width: boxW, height: boxH });
              }
            } catch (embedErr) {
              console.warn('Empty/unembeddable page skipped:', embedErr);
            }
          }
        } else if (obj.type === 'whiteout') {
          const rw = obj.wPct * pw, rh = obj.hPct * ph;
          page.drawRectangle({ x: obj.xPct * pw, y: ph - obj.yPct * ph - rh, width: rw, height: rh, color: hexToRgb(obj.color, rgb) });
        } else if (obj.type === 'highlight') {
          const rw = obj.wPct * pw, rh = obj.hPct * ph;
          page.drawRectangle({ x: obj.xPct * pw, y: ph - obj.yPct * ph - rh, width: rw, height: rh, color: hexToRgb(obj.color, rgb), opacity: 0.35 });
        } else if (obj.type === 'rect') {
          const rw = obj.wPct * pw, rh = obj.hPct * ph;
          page.drawRectangle({ x: obj.xPct * pw, y: ph - obj.yPct * ph - rh, width: rw, height: rh, borderColor: hexToRgb(obj.color, rgb), borderWidth: Math.max(0.8, (obj.lineWidthPct || 0.003) * ph) });
        } else if (obj.type === 'text') {
          const x = obj.xPct * pw, bw = obj.wPct * pw, bh = obj.hPct * ph, topY = ph - obj.yPct * ph;
          if (obj.bgColor) {
            page.drawRectangle({ x, y: topY - bh, width: bw, height: bh, color: hexToRgb(obj.bgColor, rgb) });
          }
          if (obj.unicodeStamp) {
            const png = await out.embedPng(obj.unicodeStamp.bytes);
            page.drawImage(png, { x: x + (obj.bgColor ? 2 : 0), y: topY - obj.unicodeStamp.heightPt, width: obj.unicodeStamp.widthPt, height: obj.unicodeStamp.heightPt });
          } else if (obj.text) {
            const sz = obj.sizePct * ph;
            page.drawText(obj.text, { x: x + (obj.bgColor ? 2 : 0), y: topY - sz * 0.92, size: sz, font: boldFont, color: hexToRgb(obj.color, rgb) });
          }
        } else if (obj.type === 'path' && obj.points && obj.points.length > 1) {
          const col = hexToRgb(obj.color, rgb);
          const thick = Math.max(0.8, (obj.sizePct || 0.004) * ph);
          for (let k = 1; k < obj.points.length; k++) {
            const p1 = obj.points[k - 1], p2 = obj.points[k];
            page.drawLine({ start: { x: p1[0] * pw, y: ph - p1[1] * ph }, end: { x: p2[0] * pw, y: ph - p2[1] * ph }, thickness: thick, color: col });
          }
        } else if (obj.type === 'stamp' && obj.imgBytes) {
          const img = obj.isJpg ? await out.embedJpg(obj.imgBytes) : await out.embedPng(obj.imgBytes);
          const rw = obj.wPct * pw, rh = obj.hPct * ph;
          page.drawImage(img, { x: obj.xPct * pw, y: ph - obj.yPct * ph - rh, width: rw, height: rh });
        }
      }
      if (p.cropBox) {
        const cb = p.cropBox;
        const cx = cb.xPct * pw, cw = cb.wPct * pw, ch = cb.hPct * ph, cy = ph - cb.yPct * ph - ch;
        page.setCropBox(cx, cy, cw, ch);
        page.setMediaBox(cx, cy, cw, ch);
      }
    }

    if (page) {
      const box = page.getCropBox();
      if (opt.watermark) {
        const sz = Math.max(18, Math.min(box.width, box.height) * 0.065);
        page.drawText(opt.watermark, {
          x: box.x + box.width * 0.14, y: box.y + box.height * 0.42,
          size: sz, font: boldFont, color: rgb(0.45, 0.45, 0.45), opacity: 0.25, rotate: degrees(35)
        });
      }
      if (opt.pageNums) {
        const label = `Page ${i + 1} of ${payload.pages.length}`;
        const tw = regularFont.widthOfTextAtSize(label, 10);
        page.drawText(label, { x: box.x + (box.width - tw) / 2, y: box.y + 14, size: 10, font: regularFont, color: rgb(0.28, 0.28, 0.28) });
      }
    }
    onProgress?.(i + 1, payload.pages.length, 'Building PDF');
    await tick();
  }

  if (opt.metaTitle) out.setTitle(opt.metaTitle);
  if (opt.metaAuthor) out.setAuthor(opt.metaAuthor);
  if (opt.metaSubject) out.setSubject(opt.metaSubject);
  if (opt.stripMeta) { out.setProducer(''); out.setCreator(''); }
  else { out.setProducer('PDF Studio Pro'); out.setCreator('PDF Studio Pro'); }

  if (needsEncrypt && typeof out.encrypt === 'function') {
    await out.encrypt({
      userPassword: opt.userPassword || '',
      ownerPassword: opt.ownerPassword || opt.userPassword || '',
      permissions: {
        printing: opt.allowPrint ? 'highResolution' : false,
        copying: Boolean(opt.allowCopy),
        modifying: false,
        annotating: false,
        fillingForms: false,
        contentAccessibility: true,
        documentAssembly: false
      }
    });
  }

  const outBytes = await out.save({ useObjectStreams: !needsEncrypt });
  parsedDocs.clear();
  return outBytes;
}

export async function buildPdf(pages, opt, onProgress) {
  const safeOpt = { ...opt, watermark: isWinAnsiSafe(opt.watermark) ? opt.watermark : '' };
  const payload = await preparePayload(pages, safeOpt, onProgress);

  if (workerReady && pdfWorker) {
    try {
      return await runInWorker(payload, safeOpt, onProgress);
    } catch (err) {
      console.warn('Worker fallback:', err);
    }
  }
  return buildOnMainThread(payload, safeOpt, onProgress);
}

export async function zipFiles(files) {
  const JSZip = await loadJSZip();
  const z = new JSZip();
  for (const [name, data] of files) z.file(name, data);
  return z.generateAsync({ type: 'blob', compression: 'STORE' });
}

export async function exportSinglePng(pageRef, pageNum) {
  const cv = document.createElement('canvas');
  await renderPage(pageRef, cv, { scale: 3.0, native: true, includeEdits: true, applyCrop: true }).done;
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  cv.width = 0; cv.height = 0;
  download(blob, `page-${pageNum}.png`, 'image/png');
}

export async function buildImageZip(pages, dpi, fmt, onProgress) {
  const cv = document.createElement('canvas');
  const files = [];
  const mime = fmt === 'jpg' ? 'image/jpeg' : 'image/png';
  for (let i = 0; i < pages.length; i++) {
    await renderPage(pages[i], cv, { scale: dpi / 72, native: true, includeEdits: true, applyCrop: true }).done;
    const blob = await new Promise((r) => cv.toBlob(r, mime, 0.92));
    files.push([`page-${String(i + 1).padStart(3, '0')}.${fmt}`, blob]);
    onProgress?.(i + 1, pages.length, 'Exporting Images');
    await tick();
  }
  cv.width = 0; cv.height = 0;
  return zipFiles(files);
}
