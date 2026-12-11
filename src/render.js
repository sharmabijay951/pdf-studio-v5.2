// Unified Page + Interactive Object Renderer (including Pure-Vector pdfEmbed preview cache).
import { sources } from './state.js';

export const A4_PT = [595.28, 841.89];

const stampImgCache = new Map();
const embedPreviewCache = new Map(); // key -> HTMLCanvasElement (capped at 12 entries for low RAM)

export function loadImageEl(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function getCachedStamp(dataUrl) {
  if (stampImgCache.has(dataUrl)) return stampImgCache.get(dataUrl);
  const img = await loadImageEl(dataUrl);
  if (stampImgCache.size > 40) stampImgCache.clear();
  stampImgCache.set(dataUrl, img);
  return img;
}

/** Render an embedded PDF page once to a crisp offscreen preview canvas (export uses real vector embedPage, NOT this!). */
async function getPdfEmbedPreview(embedSourceId, embedPageIndex, embedRotation = 0, minMaxDim = 900, embedCropBox = null) {
  const src = sources.get(embedSourceId);
  if (!src || src.kind !== 'pdf' || !src.doc) return null;

  const tier = minMaxDim > 1000 ? 1500 : 900;
  const cropKey = embedCropBox
    ? `${embedCropBox.xPct.toFixed(3)}_${embedCropBox.yPct.toFixed(3)}_${embedCropBox.wPct.toFixed(3)}_${embedCropBox.hPct.toFixed(3)}`
    : 'full';
  const key = `${embedSourceId}_${embedPageIndex}_${embedRotation}_${tier}_${cropKey}`;
  if (embedPreviewCache.has(key)) return embedPreviewCache.get(key);

  const page = await src.doc.getPage((embedPageIndex || 0) + 1);
  const totalRot = (((page.rotate || 0) + (embedRotation || 0)) % 360 + 360) % 360;
  const vp1 = page.getViewport({ scale: 1, rotation: totalRot });
  const scale = Math.min(2.8, Math.max(0.8, tier / Math.max(vp1.width, vp1.height)));
  const vp = page.getViewport({ scale, rotation: totalRot });

  let cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(vp.width));
  cv.height = Math.max(1, Math.round(vp.height));
  const ctx = cv.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;

  if (embedCropBox) {
    const sx = Math.round(embedCropBox.xPct * cv.width);
    const sy = Math.round(embedCropBox.yPct * cv.height);
    const sw = Math.max(1, Math.round(embedCropBox.wPct * cv.width));
    const sh = Math.max(1, Math.round(embedCropBox.hPct * cv.height));
    const cropped = document.createElement('canvas');
    cropped.width = sw;
    cropped.height = sh;
    const cctx = cropped.getContext('2d', { alpha: false });
    cctx.fillStyle = '#ffffff';
    cctx.fillRect(0, 0, sw, sh);
    cctx.drawImage(cv, sx, sy, sw, sh, 0, 0, sw, sh);
    cv.width = 0; cv.height = 0;
    cv = cropped;
  }

  // Keep RAM tiny by evicting oldest preview canvas
  if (embedPreviewCache.size >= 12) {
    const firstKey = embedPreviewCache.keys().next().value;
    const oldCv = embedPreviewCache.get(firstKey);
    if (oldCv) { oldCv.width = 0; oldCv.height = 0; }
    embedPreviewCache.delete(firstKey);
  }
  embedPreviewCache.set(key, cv);
  return cv;
}

function wrapTextLines(ctx, text, maxWidth) {
  const paragraphs = (text || '').split(/\r?\n/);
  const lines = [];
  for (const para of paragraphs) {
    if (!para.trim()) { lines.push(''); continue; }
    const words = para.split(/\s+/);
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (ctx.measureText(test).width > maxWidth && cur) {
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

export function isWinAnsiSafe(str) {
  if (!str) return true;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c === 9 || c === 10 || c === 13) continue;
    if (c < 32 || c > 255) return false;
  }
  return true;
}

/** Render Unicode/Hindi text onto a crisp 3x transparent PNG for PDF embedding. */
export async function renderUnicodeTextPng(text, fontSizePt, colorHex) {
  const scale = 3;
  const fontPx = Math.max(24, Math.round(fontSizePt * scale));
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  ctx.font = `600 ${fontPx}px system-ui, "Noto Sans Devanagari", sans-serif`;
  const metrics = ctx.measureText(text);
  cv.width = Math.max(4, Math.ceil(metrics.width + 12));
  cv.height = Math.max(4, Math.ceil(fontPx * 1.35));
  ctx.font = `600 ${fontPx}px system-ui, "Noto Sans Devanagari", sans-serif`;
  ctx.fillStyle = colorHex || '#111827';
  ctx.textBaseline = 'top';
  ctx.fillText(text, 4, fontPx * 0.12);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const widthPt = cv.width / scale;
  const heightPt = cv.height / scale;
  cv.width = 0;
  cv.height = 0;
  return { bytes, widthPt, heightPt };
}

/** Paint interactive objects onto a 2D canvas context (used by thumbnails, PNG export, and Editor). */
export async function drawObjectsOnContext(ctx, w, h, objects = [], { highRes = false } = {}) {
  for (const obj of objects) {
    if (obj.type === 'pdfEmbed' && obj.embedSourceId) {
      const rx = obj.xPct * w;
      const ry = obj.yPct * h;
      const rw = obj.wPct * w;
      const rh = obj.hPct * h;
      try {
        const previewCv = await getPdfEmbedPreview(
          obj.embedSourceId,
          obj.embedPageIndex || 0,
          obj.embedRotation || 0,
          highRes ? Math.max(rw, rh) : 900,
          obj.embedCropBox || null
        );
        if (previewCv) {
          ctx.drawImage(previewCv, rx, ry, rw, rh);
        } else {
          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(rx, ry, rw, rh);
        }
      } catch {
        ctx.fillStyle = '#fee2e2';
        ctx.fillRect(rx, ry, rw, rh);
      }
    } else if (obj.type === 'whiteout') {
      ctx.fillStyle = obj.color || '#ffffff';
      ctx.fillRect(obj.xPct * w, obj.yPct * h, obj.wPct * w, obj.hPct * h);
    } else if (obj.type === 'highlight') {
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = obj.color || '#fde047';
      ctx.fillRect(obj.xPct * w, obj.yPct * h, obj.wPct * w, obj.hPct * h);
      ctx.restore();
    } else if (obj.type === 'rect') {
      ctx.strokeStyle = obj.color || '#111827';
      ctx.lineWidth = Math.max(1, (obj.lineWidthPct || 0.003) * h);
      ctx.strokeRect(obj.xPct * w, obj.yPct * h, obj.wPct * w, obj.hPct * h);
    } else if (obj.type === 'text') {
      const x = obj.xPct * w;
      const y = obj.yPct * h;
      const bw = obj.wPct * w;
      const bh = obj.hPct * h;
      if (obj.bgColor) {
        ctx.fillStyle = obj.bgColor;
        ctx.fillRect(x, y, bw, bh);
      }
      const pxSize = Math.max(6, obj.sizePct * h);
      ctx.fillStyle = obj.color || '#111827';
      ctx.font = `600 ${pxSize}px system-ui, Helvetica, Arial, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillText(obj.text || '', x + (obj.bgColor ? 2 : 0), y + (obj.bgColor ? bh * 0.08 : 0));
    } else if (obj.type === 'path' && obj.points && obj.points.length > 1) {
      ctx.save();
      ctx.strokeStyle = obj.color || '#111827';
      ctx.lineWidth = Math.max(1, (obj.sizePct || 0.004) * h);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(obj.points[0][0] * w, obj.points[0][1] * h);
      for (let k = 1; k < obj.points.length; k++) {
        ctx.lineTo(obj.points[k][0] * w, obj.points[k][1] * h);
      }
      ctx.stroke();
      ctx.restore();
    } else if (obj.type === 'stamp' && obj.dataUrl) {
      try {
        const img = await getCachedStamp(obj.dataUrl);
        ctx.drawImage(img, obj.xPct * w, obj.yPct * h, obj.wPct * w, obj.hPct * h);
      } catch {}
    }
  }
}

export function renderPage(p, canvas, { scale = 0.35, native = false, includeEdits = true, applyCrop = true } = {}) {
  let pdfTask = null;
  let cancelled = false;

  const done = (async () => {
    const s = sources.get(p.sourceId);
    const workCanvas = (applyCrop && p.cropBox) ? document.createElement('canvas') : canvas;
    const ctx = workCanvas.getContext('2d', { alpha: false });

    if (p.blank || p.textData) {
      const swap = p.rotation === 90 || p.rotation === 270;
      const w = (swap ? A4_PT[1] : A4_PT[0]) * scale;
      const h = (swap ? A4_PT[0] : A4_PT[1]) * scale;
      workCanvas.width = Math.max(1, Math.round(w));
      workCanvas.height = Math.max(1, Math.round(h));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, workCanvas.width, workCanvas.height);

      if (p.textData) {
        const margin = 44 * scale;
        let y = margin;
        ctx.fillStyle = '#111827';
        ctx.textBaseline = 'alphabetic';
        if (p.textData.title) {
          const titlePx = Math.max(10, (p.textData.fontSize + 6) * scale);
          ctx.font = `700 ${titlePx}px system-ui, Helvetica, Arial, sans-serif`;
          y += titlePx;
          ctx.fillText(p.textData.title, margin, y);
          y += titlePx * 0.7;
        }
        const bodyPx = Math.max(7, p.textData.fontSize * scale);
        ctx.font = `400 ${bodyPx}px system-ui, Helvetica, Arial, sans-serif`;
        const lines = wrapTextLines(ctx, p.textData.body, workCanvas.width - margin * 2);
        const lh = bodyPx * 1.45;
        for (const line of lines) {
          y += lh;
          if (y > workCanvas.height - margin) break;
          ctx.fillText(line, margin, y);
        }
      }
    } else if (s && s.kind === 'image') {
      const url = URL.createObjectURL(new Blob([s.bytes], { type: s.mime }));
      try {
        const img = await loadImageEl(url);
        if (cancelled) return;
        const k = native ? Math.min(1, 2200 / Math.max(img.width, img.height)) : Math.min(1, (842 * scale) / Math.max(img.width, img.height));
        const sw = Math.max(1, Math.round(img.width * k));
        const sh = Math.max(1, Math.round(img.height * k));
        const swap = p.rotation === 90 || p.rotation === 270;

        workCanvas.width = swap ? sh : sw;
        workCanvas.height = swap ? sw : sh;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, workCanvas.width, workCanvas.height);
        ctx.save();
        ctx.translate(workCanvas.width / 2, workCanvas.height / 2);
        ctx.rotate((p.rotation * Math.PI) / 180);
        ctx.drawImage(img, -sw / 2, -sh / 2, sw, sh);
        ctx.restore();
      } finally {
        URL.revokeObjectURL(url);
      }
    } else if (s && s.kind === 'pdf') {
      const page = await s.doc.getPage(p.pageIndex + 1);
      if (cancelled) return;
      const totalRot = ((page.rotate || 0) + p.rotation) % 360;
      const vp = page.getViewport({ scale, rotation: totalRot });
      workCanvas.width = Math.max(1, Math.round(vp.width));
      workCanvas.height = Math.max(1, Math.round(vp.height));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, workCanvas.width, workCanvas.height);
      pdfTask = page.render({ canvasContext: ctx, viewport: vp });
      try {
        await pdfTask.promise;
      } catch (e) {
        if (e && e.name !== 'RenderingCancelledException') throw e;
      }
    }

    if (cancelled) {
      if (workCanvas !== canvas) { workCanvas.width = 0; workCanvas.height = 0; }
      return;
    }

    if (includeEdits && p.objects && p.objects.length) {
      await drawObjectsOnContext(workCanvas.getContext('2d'), workCanvas.width, workCanvas.height, p.objects, { highRes: native });
    }

    if (applyCrop && p.cropBox && workCanvas !== canvas) {
      const cb = p.cropBox;
      const sx = Math.round(cb.xPct * workCanvas.width);
      const sy = Math.round(cb.yPct * workCanvas.height);
      const sw = Math.max(1, Math.round(cb.wPct * workCanvas.width));
      const sh = Math.max(1, Math.round(cb.hPct * workCanvas.height));
      canvas.width = sw;
      canvas.height = sh;
      const outCtx = canvas.getContext('2d', { alpha: false });
      outCtx.fillStyle = '#ffffff';
      outCtx.fillRect(0, 0, sw, sh);
      outCtx.drawImage(workCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      workCanvas.width = 0;
      workCanvas.height = 0;
    }
  })();

  return {
    done,
    cancel: () => {
      cancelled = true;
      try { pdfTask?.cancel(); } catch {}
    }
  };
}
