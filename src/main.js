import { state, sources, nid, gc, findLastSelectedIndex, getApproxMemoryBytes } from './state.js';
import { ingest, makePageRef } from './ingest.js';
import { checkOfflineCacheReady } from './pdfjs.js';
import { A4_PT, loadImageEl } from './render.js';
import { renderGrid, updateCount } from './workbench.js';
import { initEditor } from './editor.js';
import { initOcr } from './ocr.js';
import {
  initPdfWorker,
  parseRanges,
  buildPdf,
  buildImageZip,
  exportSinglePng,
  estimateCompressedSize,
  zipFiles,
  download
} from './ops.js';

const $ = (s) => document.querySelector(s);
const say = (t) => { $('#status').textContent = t || ''; };
const sel = () => state.pages.filter((p) => p.sel);
const refresh = () => { gc(); renderGrid(); };

const progressTrack = $('#progressTrack');
const progressFill = $('#progressFill');

function setProgress(done, total, label = 'Processing') {
  if (!total) {
    progressTrack.classList.add('hidden');
    progressFill.style.width = '0%';
    return;
  }
  progressTrack.classList.remove('hidden');
  const pct = Math.min(100, Math.round((done / total) * 100));
  progressFill.style.width = pct + '%';
  say(`${label}: ${done} / ${total} (${pct}%)...`);
}

if (location.protocol === 'file:') {
  $('#fileProtoWarn')?.classList.remove('hidden');
}

initPdfWorker((txt) => {
  const b = $('#workerBadge');
  if (b) b.textContent = txt;
});

function getExportOpts() {
  return {
    size: $('#size').value,
    orient: $('#orient').value,
    margin: Number($('#margin').value) || 0,
    compress: $('#compressToggle').checked,
    compressPreset: $('#compressPreset').value,
    watermark: $('#watermarkText').value.trim(),
    pageNums: $('#pageNumToggle').checked,
    flatten: $('#flattenToggle').checked,
    userPassword: $('#userPassword').value,
    ownerPassword: $('#ownerPassword').value,
    allowPrint: $('#allowPrint').checked,
    allowCopy: $('#allowCopy').checked,
    metaTitle: $('#metaTitle').value.trim(),
    metaAuthor: $('#metaAuthor').value.trim(),
    metaSubject: $('#metaSubject').value.trim(),
    stripMeta: $('#stripMeta').checked
  };
}

function formatSize(bytes) {
  return bytes >= 1024 * 1024
    ? (bytes / (1024 * 1024)).toFixed(2) + ' MB'
    : (bytes / 1024).toFixed(1) + ' KB';
}

async function run(fn) {
  document.body.classList.add('busy');
  try {
    await fn();
  } catch (e) {
    console.error(e);
    say('⚠ ' + (e.message || 'Kuch error aa gaya.'));
  } finally {
    document.body.classList.remove('busy');
    setTimeout(() => setProgress(0, 0), 600);
  }
}

function addFiles(files) {
  if (!files || !files.length) return;
  run(async () => {
    const lastSel = findLastSelectedIndex();
    let at = lastSel < 0 ? state.pages.length : lastSel + 1;
    let added = 0;
    for (const f of files) {
      say(`Loading ${f.name}...`);
      const count = await ingest(f, at);
      at += count;
      added += count;
    }
    refresh();
    say(`✔ ${added} page(s) add ho gaye.`);
  });
}

const editor = initEditor({ onSaved: () => refresh(), onStatus: say });

const ocr = initOcr({
  onInsertTextPage: (textData) => {
    const lastSel = findLastSelectedIndex();
    const at = lastSel < 0 ? state.pages.length : lastSel + 1;
    state.pages.splice(at, 0, makePageRef(0, 0, { textData }));
    renderGrid();
  },
  onStatus: say
});

// ---- Primary Toolbar ----
$('#file').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
$('#selAll').onclick = () => { state.pages.forEach((p) => (p.sel = true)); renderGrid(); };
$('#selNone').onclick = () => { state.pages.forEach((p) => (p.sel = false)); renderGrid(); };

$('#rotSel').onclick = () => {
  const chosen = sel();
  if (!chosen.length) return say('Pehle kam se kam 1 page select karein.');
  chosen.forEach((p) => {
    p.rotation = (p.rotation + 90) % 360;
    p.objects = [];
    p.cropBox = null;
  });
  renderGrid();
  say(`${chosen.length} page(s) rotate ho gaye.`);
};

$('#delSel').onclick = () => {
  const chosen = sel();
  if (!chosen.length) return say('Delete karne ke liye pehle pages select karein.');
  state.pages = state.pages.filter((p) => !p.sel);
  refresh();
  say(`${chosen.length} page(s) remove ho gaye.`);
};

$('#clearAll').onclick = () => {
  state.pages = [];
  $('#sizeEstLabel').textContent = '';
  refresh();
  say('Workspace aur RAM dono clean ho gaye.');
};

$('#blank').onclick = () => {
  const lastSel = findLastSelectedIndex();
  const at = lastSel < 0 ? state.pages.length : lastSel + 1;
  state.pages.splice(at, 0, makePageRef(0, 0, { blank: true }));
  renderGrid();
  say('Blank A4 page insert ho gaya.');
};

// ---- 1-Click Pure-Vector "Combine on 1 A4" (puts 2 PDFs at top side-by-side, bottom blank!) ----
$('#combineOnOneBtn').onclick = () => run(async () => {
  needPages();
  let chosen = sel();
  if (!chosen.length) {
    if (state.pages.length >= 1 && state.pages.length <= 4) {
      chosen = [...state.pages];
    } else {
      throw new Error('Pehle 1 se 4 pages checkbox se select karein, phir "Combine on 1 A4" dabaein.');
    }
  }
  if (chosen.length > 4) {
    throw new Error('Ek A4 page par maximum 4 pages combine kar sakte hain. 2 se 4 pages select karein.');
  }

  const parentW = A4_PT[0];
  const parentH = A4_PT[1];
  const parentInvAspect = parentW / parentH;
  const slots = [
    [0.03, 0.03],
    [0.52, 0.03],
    [0.03, 0.51],
    [0.52, 0.51]
  ];

  const objects = [];
  for (let idx = 0; idx < chosen.length; idx++) {
    const p = chosen[idx];
    const src = sources.get(p.sourceId);
    const [sx, sy] = slots[idx];
    const maxW = 0.45;
    const maxH = 0.46;

    if (src && src.kind === 'pdf' && src.doc) {
      const pdfPage = await src.doc.getPage(p.pageIndex + 1);
      const totalRot = (((pdfPage.rotate || 0) + (p.rotation || 0)) % 360 + 360) % 360;
      const vp1 = pdfPage.getViewport({ scale: 1, rotation: totalRot });
      const effW = p.cropBox ? vp1.width * p.cropBox.wPct : vp1.width;
      const effH = p.cropBox ? vp1.height * p.cropBox.hPct : vp1.height;
      const embedAspect = effH / Math.max(1, effW);
      let wPct = maxW;
      let hPct = wPct * embedAspect * parentInvAspect;
      if (hPct > maxH) {
        const k = maxH / hPct;
        wPct *= k;
        hPct = maxH;
      }
      objects.push({
        id: `comb_${Date.now()}_${idx}`,
        type: 'pdfEmbed',
        embedSourceId: p.sourceId,
        embedPageIndex: p.pageIndex,
        embedRotation: p.rotation || 0,
        embedCropBox: p.cropBox ? { ...p.cropBox } : null,
        xPct: sx,
        yPct: sy,
        wPct,
        hPct
      });
    } else if (src && src.kind === 'image') {
      const url = URL.createObjectURL(new Blob([src.bytes], { type: src.mime }));
      try {
        const img = await loadImageEl(url);
        const embedAspect = img.height / Math.max(1, img.width);
        let wPct = maxW;
        let hPct = wPct * embedAspect * parentInvAspect;
        if (hPct > maxH) {
          const k = maxH / hPct;
          wPct *= k;
          hPct = maxH;
        }
        const reader = new FileReader();
        const dataUrl = await new Promise((res, rej) => {
          reader.onload = () => res(reader.result);
          reader.onerror = rej;
          reader.readAsDataURL(new Blob([src.bytes], { type: src.mime }));
        });
        objects.push({
          id: `comb_${Date.now()}_${idx}`,
          type: 'stamp',
          xPct: sx,
          yPct: sy,
          wPct,
          hPct,
          dataUrl
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  }

  if (!objects.length) throw new Error('Combine karne ke liye kam se kam 1 PDF ya Image page select karein.');

  state.pages.forEach((p) => (p.sel = false));
  const combinedPage = makePageRef(0, 0, { blank: true, objects, sel: true });
  state.pages.push(combinedPage);
  renderGrid();
  say(`✔ ${objects.length} page(s) Pure Vector me 1 Blank A4 par upar set ho gaye (neeche khali). Adjust karke Save karein.`);
  editor.open(combinedPage);
});

$('#ocrSelectedBtn').onclick = () => {
  if (!state.pages.length) return say('OCR ke liye pehle koi PDF ya image add karein.');
  const target = sel().length ? sel() : [state.pages[0]];
  ocr.open(target);
};

// ---- Live Compression Estimator ----
$('#estimateSizeBtn').onclick = () => run(async () => {
  needPages();
  say('Compressed size estimate nikal rahe hain...');
  const est = await estimateCompressedSize(state.pages, $('#compressPreset').value);
  const orig = getApproxMemoryBytes();
  const savedPct = orig > 0 ? Math.round(((orig - est) / orig) * 100) : 0;
  const label = savedPct > 0 ? `Est: ~${formatSize(est)} (~${savedPct}% smaller)` : `Est: ~${formatSize(est)}`;
  $('#sizeEstLabel').textContent = label;
  say(`✔ ${label}`);
});

// ---- Text to PDF Page Modal ----
const textModal = $('#textModal');
$('#addTextPageBtn').onclick = () => textModal.classList.remove('hidden');
$('#closeTextModal').onclick = () => textModal.classList.add('hidden');
$('#insertTextPageConfirm').onclick = () => {
  const title = $('#textPageTitle').value.trim();
  const body = $('#textPageBody').value;
  const fontSize = Math.max(8, Math.min(28, Number($('#textPageSize').value) || 12));
  if (!title && !body.trim()) return say('Kuch text likhein.');
  const lastSel = findLastSelectedIndex();
  const at = lastSel < 0 ? state.pages.length : lastSel + 1;
  state.pages.splice(at, 0, makePageRef(0, 0, { textData: { title, body, fontSize } }));
  $('#textPageTitle').value = '';
  $('#textPageBody').value = '';
  textModal.classList.add('hidden');
  renderGrid();
  say('Text page add ho gaya.');
};

// ---- Range, Extract, Split, Export ----
const needPages = () => {
  if (!state.pages.length) throw new Error('Pehle koi PDF ya image add karein.');
};

$('#applyRange').onclick = () => {
  try {
    needPages();
    const raw = $('#ranges').value.trim();
    if (!raw) throw new Error('Range likhein, jaise: 1-3, 5');
    const idxs = new Set(parseRanges(raw, state.pages.length).flat());
    state.pages.forEach((p, i) => (p.sel = idxs.has(i)));
    renderGrid();
    say(`${idxs.size} page(s) select ho gaye.`);
    closeToolsDrawer();
  } catch (e) {
    say('⚠ ' + e.message);
  }
};

$('#exportPdf').onclick = () => run(async () => {
  needPages();
  const opts = getExportOpts();
  const origBytes = getApproxMemoryBytes();
  const bytes = await buildPdf(state.pages, opts, setProgress);
  download(bytes, opts.userPassword ? 'pdf-studio-protected.pdf' : 'pdf-studio.pdf');

  let msg = `✔ Export complete (${formatSize(bytes.byteLength)})`;
  if (opts.compress && origBytes > 0) {
    const pct = Math.round(((origBytes - bytes.byteLength) / origBytes) * 100);
    if (pct > 0) msg += ` · ~${pct}% chhota`;
  }
  if (opts.userPassword) msg += ' · 🔒 Protected';
  say(msg);
});

$('#sharePdfBtn').onclick = () => run(async () => {
  needPages();
  const target = sel().length ? sel() : state.pages;
  const opts = getExportOpts();
  const bytes = await buildPdf(target, opts, setProgress);
  const fname = opts.userPassword ? 'pdf-studio-protected.pdf' : 'pdf-studio.pdf';
  const file = new File([bytes], fname, { type: 'application/pdf' });

  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ title: fname, files: [file] });
      say(`✔ ${fname} share complete (${formatSize(bytes.byteLength)}).`);
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        say('Share cancel kiya gaya.');
        return;
      }
    }
  }
  download(bytes, fname);
  say(`Browser direct Share support nahi karta — ${fname} download kar diya (${formatSize(bytes.byteLength)}).`);
});

$('#printPdfBtn').onclick = () => run(async () => {
  needPages();
  const target = sel().length ? sel() : state.pages;
  const bytes = await buildPdf(target, getExportOpts(), setProgress);
  const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const win = window.open(blobUrl, '_blank');
  if (!win) {
    // Popup blocked on mobile -> download instead
    download(bytes, 'pdf-studio-print.pdf');
    say('Popup block hone par PDF download kar di — khol kar Print karein.');
  } else {
    say('✔ PDF naye tab me khul gayi — Print button dabaein.');
  }
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
});

$('#extract').onclick = () => run(async () => {
  needPages();
  const r = $('#ranges').value.trim();
  const list = r ? parseRanges(r, state.pages.length).flat().map((i) => state.pages[i]) : sel();
  if (!list.length) throw new Error('Pages select karein ya range type karein.');
  const bytes = await buildPdf(list, getExportOpts(), setProgress);
  closeToolsDrawer();
  download(bytes, 'extract.pdf');
  say(`✔ extract.pdf ready (${list.length} pages, ${formatSize(bytes.byteLength)}).`);
});

$('#split').onclick = () => run(async () => {
  needPages();
  const groups = parseRanges($('#ranges').value.trim(), state.pages.length);
  if (!groups.length) throw new Error('Split ke liye range likhein, jaise: 1-2, 3-5');
  const outFiles = [];
  for (let i = 0; i < groups.length; i++) {
    const chunk = groups[i].map((k) => state.pages[k]);
    outFiles.push([`part-${i + 1}.pdf`, await buildPdf(chunk, getExportOpts(), setProgress)]);
  }
  if (outFiles.length === 1) {
    download(outFiles[0][1], outFiles[0][0]);
  } else {
    download(await zipFiles(outFiles), 'split-pdfs.zip', 'application/zip');
  }
  closeToolsDrawer();
  say(`✔ ${outFiles.length} part(s) split ho gaye.`);
});

$('#exportImg').onclick = () => run(async () => {
  needPages();
  const target = sel().length ? sel() : state.pages;
  const blob = await buildImageZip(target, Number($('#dpi').value), $('#fmt').value, setProgress);
  closeToolsDrawer();
  download(blob, 'pages-images.zip', 'application/zip');
  say(`✔ ${target.length} page(s) ZIP me export ho gaye (${formatSize(blob.size)}).`);
});

// ---- Grid Interactions & Safe Drag-and-Drop ----
const grid = $('#grid');
grid.addEventListener('click', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const i = Number(card.dataset.i);
  const p = state.pages[i];
  if (!p) return;

  if (e.target.matches('input[type="checkbox"]')) {
    p.sel = e.target.checked;
    card.classList.toggle('sel', p.sel);
    updateCount();
    return;
  }

  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;

  if (act === 'l' && i > 0) {
    [state.pages[i - 1], state.pages[i]] = [state.pages[i], state.pages[i - 1]];
    refresh();
  } else if (act === 'r' && i < state.pages.length - 1) {
    [state.pages[i + 1], state.pages[i]] = [state.pages[i], state.pages[i + 1]];
    refresh();
  } else if (act === 'jump') {
    const val = window.prompt(`Page ${i + 1} ko kis position (1-${state.pages.length}) par bhejna hai?`, String(i + 1));
    if (val === null) return;
    const to = parseInt(val.trim(), 10) - 1;
    if (!Number.isNaN(to) && to >= 0 && to < state.pages.length && to !== i) {
      const [moved] = state.pages.splice(i, 1);
      state.pages.splice(to, 0, moved);
      refresh();
      say(`Page ${i + 1} ko position ${to + 1} par shift kar diya.`);
    }
  } else if (act === 'rot') {
    p.rotation = (p.rotation + 90) % 360;
    p.objects = [];
    p.cropBox = null;
    refresh();
  } else if (act === 'dup') {
    const clone = {
      ...p,
      id: nid(),
      sel: false,
      cropBox: p.cropBox ? { ...p.cropBox } : null,
      objects: JSON.parse(JSON.stringify(p.objects || [])),
      textData: p.textData ? { ...p.textData } : null
    };
    state.pages.splice(i + 1, 0, clone);
    refresh();
  } else if (act === 'del') {
    state.pages.splice(i, 1);
    refresh();
  } else if (act === 'edit') {
    editor.open(p);
  } else if (act === 'ocr') {
    ocr.open([p]);
  } else if (act === 'png') {
    run(async () => {
      say(`Page ${i + 1} PNG export ho raha hai...`);
      await exportSinglePng(p, i + 1);
      say(`✔ page-${i + 1}.png download ho gaya.`);
    });
  }
});

let dragIdx = null;
grid.addEventListener('dragstart', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  dragIdx = Number(card.dataset.i);
  if (Number.isNaN(dragIdx)) dragIdx = null;
});
grid.addEventListener('dragend', () => {
  dragIdx = null;
  document.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
});
grid.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (dragIdx === null) {
    grid.classList.add('dragover');
    return;
  }
  const card = e.target.closest('.card');
  document.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
  if (card) card.classList.add('drag-over');
});
grid.addEventListener('dragleave', (e) => {
  if (e.target === grid) grid.classList.remove('dragover');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  grid.classList.remove('dragover');
  document.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));

  if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
    dragIdx = null;
    addFiles([...e.dataTransfer.files]);
    return;
  }
  if (dragIdx === null) return;
  const targetCard = e.target.closest?.('.card');
  if (targetCard) {
    const to = Number(targetCard.dataset.i);
    if (!Number.isNaN(to) && to !== dragIdx) {
      const [moved] = state.pages.splice(dragIdx, 1);
      state.pages.splice(to, 0, moved);
      renderGrid();
    }
  }
  dragIdx = null;
});


// ---- Tools Drawer / Mobile Bottom Sheet & Dock Wiring ----
const toolsModal = $('#toolsModal');
const openToolsDrawer = () => toolsModal.classList.remove('hidden');
const closeToolsDrawer = () => toolsModal.classList.add('hidden');

$('#openToolsBtn').onclick = openToolsDrawer;
$('#dockToolsBtn').onclick = openToolsDrawer;
$('#closeToolsBtn').onclick = closeToolsDrawer;
toolsModal.addEventListener('click', (e) => {
  if (e.target === toolsModal) closeToolsDrawer();
});

// Mobile dock buttons delegate directly to core export/share/print buttons
$('#dockExportBtn').onclick = () => $('#exportPdf').click();
$('#dockShareBtn').onclick = () => $('#sharePdfBtn').click();
$('#dockPrintBtn').onclick = () => $('#printPdfBtn').click();

// Show green indicator dot on Tools button whenever Compress/Watermark/PageNums/Flatten/Password is active
function updateToolsIndicator() {
  const active =
    $('#compressToggle').checked ||
    Boolean($('#watermarkText').value.trim()) ||
    $('#pageNumToggle').checked ||
    $('#flattenToggle').checked ||
    Boolean($('#userPassword').value) ||
    Boolean($('#ownerPassword').value);
  $('#toolsActiveDot')?.classList.toggle('hidden', !active);
  $('#dockToolsDot')?.classList.toggle('hidden', !active);
}
['#compressToggle', '#watermarkText', '#pageNumToggle', '#flattenToggle', '#userPassword', '#ownerPassword']
  .forEach((selId) => {
    $(selId)?.addEventListener('change', updateToolsIndicator);
    $(selId)?.addEventListener('input', updateToolsIndicator);
  });
updateToolsIndicator();

// ---- Theme & PWA Service Worker ----
$('#theme').onclick = () => {
  const d = document.documentElement;
  const isDark = (d.dataset.theme || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')) === 'dark';
  d.dataset.theme = isDark ? 'light' : 'dark';
  try { localStorage.setItem('theme', d.dataset.theme); } catch {}
};
try {
  const savedTheme = localStorage.getItem('theme');
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;
} catch {}

async function updateOfflineBadge() {
  const ready = await checkOfflineCacheReady();
  const isOffline = !navigator.onLine;
  if (ready) {
    say(isOffline ? '✔ Offline mode active — PDF add, edit aur export bina net chalega.' : '✔ Offline Ready — bina internet ke bhi PDF add, edit aur export chalega.');
  } else if (isOffline) {
    say('⚠ Offline: Core PDF engine abhi cache nahi hua hai. 1 baar net ON karke page reload karein.');
  }
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (nw) {
        nw.addEventListener('statechange', () => {
          if (nw.state === 'activated') updateOfflineBadge();
        });
      }
    });
    navigator.serviceWorker.ready.then(() => {
      setTimeout(updateOfflineBadge, 800);
    });
  }).catch(console.warn);
}

window.addEventListener('online', updateOfflineBadge);
window.addEventListener('offline', updateOfflineBadge);
