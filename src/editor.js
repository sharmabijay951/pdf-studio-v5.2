// PixelLab-Inspired Interactive Object-Based Vector Editor (v5.4):
// - Layers Panel (Z-order up/down, Lock/Unlock, Duplicate, Delete, Select)
// - 2-Finger Pinch-to-Zoom on Mobile + Floating Zoom Controls
// - Clean Text Popup Dialog (prevents mobile keyboard from crushing canvas)
// - PixelLab Position Pad (Nudge + Center H/V + 1-Tap A4 Fit Slots) & Color Swatches
// - Smart "Edit PDF Text" mode via PDF.js getTextContent()
import { sources } from './state.js';
import { ingestPdfSourceOnly } from './ingest.js';
import { ensurePdfjs } from './pdfjs.js';
import { renderPage, drawObjectsOnContext, loadImageEl } from './render.js';

const SIGN_STORAGE_KEY = 'pdf_studio_saved_sign_v2';

const TIPS = {
  select: 'Item par tap karein → drag/resize karein, ya neeche Position/Style/Layers use karein. (2 ungli se pinch-zoom!)',
  smartText: 'Neele box wale kisi bhi purane PDF text par tap karein — edit popup khul jayega!',
  text: '"T+ Add Text" par tap karke naya text jodein.',
  whiteout: 'Purane hisse par drag karke patch box banayein. Paper color ke liye "💧 Pick BG" use karein.',
  eyedropper: 'Page ke khali paper par tap karein — exact background color pick ho jayega.',
  highlight: 'Important line par drag karke translucent highlighter lagayein.',
  rect: 'Page par drag karke crisp border/box banayein.',
  draw: 'Ungli ya mouse se crisp vector draw/signature karein. "💾 Save Sign" se save kar sakte hain.',
  pdfEmbed: 'Direct PDF file chunein — Pure Vector PDF attach hoga! Select mode me drag/fit karein.',
  stamp: 'Image/logo/seal chunein, phir page par tap karke lagayein.',
  crop: 'Page par drag karke area chunein — baaki margin crop ho jayega.'
};

let objCounter = 1;
const nextObjId = () => `obj_${Date.now()}_${objCounter++}`;

const SLOT_PRESETS = {
  q1:   { xPct: 0.02, yPct: 0.02, wPct: 0.47, hPct: 0.47 },
  q2:   { xPct: 0.51, yPct: 0.02, wPct: 0.47, hPct: 0.47 },
  q3:   { xPct: 0.02, yPct: 0.51, wPct: 0.47, hPct: 0.47 },
  q4:   { xPct: 0.51, yPct: 0.51, wPct: 0.47, hPct: 0.47 },
  top:  { xPct: 0.02, yPct: 0.02, wPct: 0.96, hPct: 0.47 },
  bot:  { xPct: 0.02, yPct: 0.51, wPct: 0.96, hPct: 0.47 },
  full: { xPct: 0.02, yPct: 0.02, wPct: 0.96, hPct: 0.96 }
};

export function initEditor({ onSaved, onStatus }) {
  const modal = document.getElementById('editorModal');
  const stageWrap = document.getElementById('stageWrap');
  const stage = document.getElementById('editorStage');
  const isCoarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const bgCanvas = document.getElementById('bgCanvas');
  const overlayCanvas = document.getElementById('overlayCanvas');
  const overlayCtx = overlayCanvas.getContext('2d');

  const inkColor = document.getElementById('inkColor');
  const patchColor = document.getElementById('patchColor');
  const toolSize = document.getElementById('toolSize');
  const sizeValLbl = document.getElementById('sizeValLbl');
  const textInput = document.getElementById('textInput');
  const stampFile = document.getElementById('stampFile');
  const embedPdfFile = document.getElementById('embedPdfFile');
  const editorTip = document.getElementById('editorTip');
  const resetCropBtn = document.getElementById('resetCropBtn');
  const deleteObjBtn = document.getElementById('deleteObjBtn');
  const zoomLabel = document.getElementById('zoomLabel');
  const gridToggleBtn = document.getElementById('gridToggleBtn');
  const gridDensitySel = document.getElementById('gridDensity');
  const snapToggleBtn = document.getElementById('snapToggleBtn');
  const ratioToggleBtn = document.getElementById('ratioToggleBtn');
  const tileRatioBtn = document.getElementById('tileRatioBtn');
  const tileGridBtn = document.getElementById('tileGridBtn');
  const tileSnapBtn = document.getElementById('tileSnapBtn');
  const tileFitBtn = document.getElementById('tileFitBtn');

  // PixelLab Layers, Trays & Clean Text Modal refs
  const layersToggleBtn = document.getElementById('layersToggleBtn');
  const tileLayersBtn = document.getElementById('tileLayersBtn');
  const layersCountBadge = document.getElementById('layersCountBadge');
  const layersDrawer = document.getElementById('layersDrawer');
  const layersList = document.getElementById('layersList');
  const closeLayersBtn = document.getElementById('closeLayersBtn');

  const studioTray = document.getElementById('studioTray');
  const trayPosition = document.getElementById('trayPosition');
  const trayStyle = document.getElementById('trayStyle');
  const trayGrid = document.getElementById('trayGrid');

  const selActionStrip = document.getElementById('selActionStrip');
  const selEditTextBtn = document.getElementById('selEditTextBtn');
  const selPosTrayBtn = document.getElementById('selPosTrayBtn');
  const selStyleTrayBtn = document.getElementById('selStyleTrayBtn');
  const selDupObjBtn = document.getElementById('selDupObjBtn');
  const nudgeStepBtn = document.getElementById('nudgeStepBtn');

  const editorTextModal = document.getElementById('editorTextModal');
  const editorTextTitle = document.getElementById('editorTextTitle');
  const confirmEditorTextBtn = document.getElementById('confirmEditorTextBtn');
  const cancelEditorTextBtn = document.getElementById('cancelEditorTextBtn');
  const cancelEditorTextBtn2 = document.getElementById('cancelEditorTextBtn2');

  let activeCategory = 'select';
  let activeTray = null; // null | 'position' | 'style' | 'grid'
  let nudgeFine = false;
  let textModalTargetId = null; // null => adding new text, string => editing existing text object

  function openTray(name) {
    if (activeTray === name) {
      closeTray();
      return;
    }
    activeTray = name;
    trayPosition?.classList.toggle('hidden', name !== 'position');
    trayStyle?.classList.toggle('hidden', name !== 'style');
    trayGrid?.classList.toggle('hidden', name !== 'grid');
    studioTray?.classList.toggle('hidden', !name);
    selPosTrayBtn?.classList.toggle('active', name === 'position');
    selStyleTrayBtn?.classList.toggle('active', name === 'style');
  }

  function closeTray() {
    activeTray = null;
    studioTray?.classList.add('hidden');
    trayPosition?.classList.add('hidden');
    trayStyle?.classList.add('hidden');
    trayGrid?.classList.add('hidden');
    selPosTrayBtn?.classList.remove('active');
    selStyleTrayBtn?.classList.remove('active');
  }

  document.querySelectorAll('[data-close-tray]').forEach((b) => b.addEventListener('click', closeTray));
  document.querySelectorAll('[data-open-tray]').forEach((b) => {
    b.addEventListener('click', () => openTray(b.dataset.openTray));
  });

  function setCategory(cat) {
    activeCategory = cat || 'select';
    document.querySelectorAll('.cat-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.cat === activeCategory);
    });
    document.querySelectorAll('#toolRibbon > [data-cat]').forEach((el) => {
      el.classList.toggle('cat-hidden', el.dataset.cat !== activeCategory);
    });
    if (activeCategory === 'grid') openTray('grid');
    else if (activeTray === 'grid') closeTray();
  }

  document.querySelectorAll('.cat-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const cat = tab.dataset.cat;
      setCategory(cat);
      if (cat === 'select') setTool('select');
      else if (cat === 'draw' && !['draw', 'whiteout', 'eyedropper', 'highlight', 'rect'].includes(tool)) setTool('draw');
    });
  });

  // Free Stretch toggle
  let freeStretch = true;
  try {
    const savedF = localStorage.getItem('pdf_studio_free_stretch');
    if (savedF !== null) freeStretch = savedF === '1';
  } catch {}

  function syncRatioUI() {
    ratioToggleBtn.classList.toggle('active', freeStretch);
    ratioToggleBtn.textContent = freeStretch ? '🔓 Free' : '🔒 Lock';
    if (tileRatioBtn) {
      tileRatioBtn.classList.toggle('active', freeStretch);
      tileRatioBtn.innerHTML = freeStretch
        ? '<span class="st-tile-ico">🔓</span><span>Free Fit</span>'
        : '<span class="st-tile-ico">🔒</span><span>Lock Ratio</span>';
    }
  }
  syncRatioUI();

  tileRatioBtn?.addEventListener('click', () => ratioToggleBtn.click());
  ratioToggleBtn.addEventListener('click', () => {
    freeStretch = !freeStretch;
    try { localStorage.setItem('pdf_studio_free_stretch', freeStretch ? '1' : '0'); } catch {}
    syncRatioUI();
    editorTip.textContent = freeStretch
      ? '🔓 Free Fit ON — kisi bhi corner ya edge se khinch kar exact jagah me fit karein.'
      : '🔒 Lock Ratio ON — corners proportion lock rakhenge.';
  });

  // Non-printing Guide Grid
  let showGrid = true;
  let snapToGrid = true;
  let gridMode = '20';
  try {
    const savedG = localStorage.getItem('pdf_studio_grid_show');
    if (savedG !== null) showGrid = savedG === '1';
    const savedS = localStorage.getItem('pdf_studio_grid_snap');
    if (savedS !== null) snapToGrid = savedS === '1';
    const savedM = localStorage.getItem('pdf_studio_grid_mode');
    if (savedM) gridMode = savedM;
  } catch {}

  function syncGridUI() {
    gridToggleBtn.classList.toggle('active', showGrid);
    snapToggleBtn.classList.toggle('active', snapToGrid);
    tileGridBtn?.classList.toggle('active', showGrid);
    tileSnapBtn?.classList.toggle('active', snapToGrid);
    gridDensitySel.value = gridMode;
  }
  syncGridUI();

  tileGridBtn?.addEventListener('click', () => gridToggleBtn.click());
  tileSnapBtn?.addEventListener('click', () => snapToggleBtn.click());
  tileFitBtn?.addEventListener('click', () => document.getElementById('zoomFitBtn')?.click());

  gridToggleBtn.addEventListener('click', () => {
    showGrid = !showGrid;
    try { localStorage.setItem('pdf_studio_grid_show', showGrid ? '1' : '0'); } catch {}
    syncGridUI();
    editorTip.textContent = showGrid
      ? 'Layout Grid ON (sirf guide lines — print/export me nahi aayengi).'
      : 'Layout Grid OFF.';
    redraw();
  });

  snapToggleBtn.addEventListener('click', () => {
    snapToGrid = !snapToGrid;
    try { localStorage.setItem('pdf_studio_grid_snap', snapToGrid ? '1' : '0'); } catch {}
    syncGridUI();
    editorTip.textContent = snapToGrid ? 'Snap-to-Grid ON.' : 'Snap-to-Grid OFF.';
  });

  gridDensitySel.addEventListener('change', () => {
    gridMode = gridDensitySel.value;
    try { localStorage.setItem('pdf_studio_grid_mode', gridMode); } catch {}
    if (!showGrid) { showGrid = true; syncGridUI(); }
    redraw();
  });

  function getGridDivisions() {
    if (gridMode === 'a4cm') {
      const landscape = overlayCanvas.width > overlayCanvas.height;
      return landscape ? { cols: 29.7, rows: 21 } : { cols: 21, rows: 29.7 };
    }
    const n = Math.max(4, Number(gridMode) || 20);
    return { cols: n, rows: n };
  }

  function snapCoordPct(val, divisions) {
    if (!snapToGrid) return val;
    const step = 1 / divisions;
    const nearestGrid = Math.round(val / step) * step;
    const keyGuides = [0.02, 0.03, 0.49, 0.5, 0.51, 0.97, 0.98];
    let best = nearestGrid;
    let bestDist = Math.abs(val - nearestGrid);
    for (const g of keyGuides) {
      const d = Math.abs(val - g);
      if (d < 0.012 && d < bestDist) {
        best = g;
        bestDist = d;
      }
    }
    return Math.max(0, Math.min(1, best));
  }

  function drawGuideGrid(w, h) {
    if (!showGrid) return;
    const { cols, rows } = getGridDivisions();
    overlayCtx.save();

    for (let c = 1; c < cols; c++) {
      const x = Math.round((c / cols) * w) + 0.5;
      const isMajor = cols >= 20 && c % 5 === 0;
      overlayCtx.strokeStyle = isMajor ? 'rgba(59, 130, 246, 0.30)' : 'rgba(59, 130, 246, 0.14)';
      overlayCtx.lineWidth = isMajor ? 1 : 0.75;
      overlayCtx.beginPath();
      overlayCtx.moveTo(x, 0);
      overlayCtx.lineTo(x, h);
      overlayCtx.stroke();
    }
    for (let r = 1; r < rows; r++) {
      const y = Math.round((r / rows) * h) + 0.5;
      const isMajor = rows >= 20 && r % 5 === 0;
      overlayCtx.strokeStyle = isMajor ? 'rgba(59, 130, 246, 0.30)' : 'rgba(59, 130, 246, 0.14)';
      overlayCtx.lineWidth = isMajor ? 1 : 0.75;
      overlayCtx.beginPath();
      overlayCtx.moveTo(0, y);
      overlayCtx.lineTo(w, y);
      overlayCtx.stroke();
    }

    const midX = Math.round(w * 0.5) + 0.5;
    const midY = Math.round(h * 0.5) + 0.5;
    overlayCtx.strokeStyle = 'rgba(236, 72, 153, 0.55)';
    overlayCtx.lineWidth = 1.2;
    overlayCtx.setLineDash([6, 4]);
    overlayCtx.beginPath();
    overlayCtx.moveTo(midX, 0);
    overlayCtx.lineTo(midX, h);
    overlayCtx.moveTo(0, midY);
    overlayCtx.lineTo(w, midY);
    overlayCtx.stroke();

    const mx = Math.round(w * 0.03) + 0.5;
    const my = Math.round(h * 0.03) + 0.5;
    overlayCtx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
    overlayCtx.lineWidth = 1;
    overlayCtx.setLineDash([4, 4]);
    overlayCtx.strokeRect(mx, my, Math.round(w * 0.94), Math.round(h * 0.94));
    overlayCtx.restore();
  }

  let activePage = null;
  let tool = 'select';
  let objects = [];
  let cropBox = null;
  let undoStack = [];
  let selectedId = null;
  let detectedTextItems = [];
  let pendingStampDataUrl = null;
  let pendingStampAspect = 1;

  let zoom = 1.0;
  let baseStageWidth = 760;

  // Interaction & Pinch-to-Zoom state
  let mode = null; // 'dragObj' | 'resizeObj' | 'drawBox' | 'drawPath' | 'pinch'
  let activeHandle = null;
  let startX = 0, startY = 0;
  let origObjSnap = null;
  let activePath = null;
  let previewBox = null;
  const activePointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1.0;

  function applyZoom() {
    zoom = Math.max(0.5, Math.min(3.0, zoom));
    stage.style.width = `${Math.round(baseStageWidth * zoom)}px`;
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  }

  document.getElementById('zoomInBtn').addEventListener('click', () => { zoom += 0.25; applyZoom(); });
  document.getElementById('zoomOutBtn').addEventListener('click', () => { zoom -= 0.25; applyZoom(); });
  document.getElementById('zoomFitBtn').addEventListener('click', () => {
    const avail = Math.max(260, (stageWrap?.clientWidth || window.innerWidth) - 24);
    baseStageWidth = Math.min(820, bgCanvas.width || avail, avail);
    zoom = 1.0;
    applyZoom();
  });

  function getSelectedObj() {
    return objects.find((o) => o.id === selectedId) || null;
  }

  // ---- PixelLab Layers Panel ----
  function getLayerLabel(obj, idx) {
    if (obj.type === 'pdfEmbed') return `📄 PDF Layer ${(obj.embedPageIndex || 0) + 1}`;
    if (obj.type === 'text') return `T "${(obj.text || 'Text').slice(0, 18)}"`;
    if (obj.type === 'stamp') return `🖼 Photo / Sign #${idx + 1}`;
    if (obj.type === 'whiteout') return `▭ Whiteout #${idx + 1}`;
    if (obj.type === 'highlight') return `🖍 Highlight #${idx + 1}`;
    if (obj.type === 'rect') return `▢ Box #${idx + 1}`;
    if (obj.type === 'path') return `✏ Drawing #${idx + 1}`;
    return `Layer #${idx + 1}`;
  }

  function renderLayersPanel() {
    if (layersCountBadge) {
      layersCountBadge.textContent = String(objects.length);
      layersCountBadge.classList.toggle('hidden', objects.length === 0);
    }
    if (!layersList || layersDrawer.classList.contains('hidden')) return;

    if (!objects.length) {
      layersList.innerHTML = '<div class="layers-empty">Abhi koi layer nahi hai.<br/>Neeche se Text, +PDF, Photo ya Draw add karein.</div>';
      return;
    }

    // Show top-most layer first (PixelLab standard Z-order)
    const frag = document.createDocumentFragment();
    for (let i = objects.length - 1; i >= 0; i--) {
      const o = objects[i];
      const row = document.createElement('div');
      row.className = 'layer-item' + (o.id === selectedId ? ' active' : '') + (o.locked ? ' locked' : '');
      row.dataset.lid = o.id;
      row.innerHTML = `
        <span class="layer-name">${getLayerLabel(o, i)}</span>
        <div class="layer-acts">
          <button type="button" data-lact="up" title="Bring Forward">↑</button>
          <button type="button" data-lact="down" title="Send Backward">↓</button>
          <button type="button" data-lact="lock" class="${o.locked ? 'lock-on' : ''}" title="Lock/Unlock">${o.locked ? '🔒' : '🔓'}</button>
          <button type="button" data-lact="dup" title="Duplicate">⧉</button>
          <button type="button" data-lact="del" class="del-l" title="Delete">🗑</button>
        </div>
      `;
      frag.appendChild(row);
    }
    layersList.replaceChildren(frag);
  }

  function toggleLayersDrawer(force) {
    const show = typeof force === 'boolean' ? force : layersDrawer.classList.contains('hidden');
    layersDrawer.classList.toggle('hidden', !show);
    layersToggleBtn?.classList.toggle('active', show);
    tileLayersBtn?.classList.toggle('active', show);
    if (show) renderLayersPanel();
  }

  layersToggleBtn?.addEventListener('click', () => toggleLayersDrawer());
  tileLayersBtn?.addEventListener('click', () => toggleLayersDrawer());
  closeLayersBtn?.addEventListener('click', () => toggleLayersDrawer(false));

  function duplicateObjectById(id) {
    const idx = objects.findIndex((o) => o.id === id);
    if (idx < 0) return;
    pushUndo();
    const copy = JSON.parse(JSON.stringify(objects[idx]));
    copy.id = nextObjId();
    copy.locked = false;
    if (copy.type === 'path' && copy.points) {
      copy.points = copy.points.map(([px, py]) => [Math.min(0.98, px + 0.03), Math.min(0.98, py + 0.03)]);
    } else {
      copy.xPct = Math.min(0.92, (copy.xPct || 0) + 0.03);
      copy.yPct = Math.min(0.92, (copy.yPct || 0) + 0.03);
    }
    objects.splice(idx + 1, 0, copy);
    setTool('select');
    selectedId = copy.id;
    syncSelectionUI();
    redraw();
    editorTip.textContent = '✔ Layer duplicate ho gaya!';
  }

  layersList?.addEventListener('click', (e) => {
    const row = e.target.closest('.layer-item');
    if (!row) return;
    const id = row.dataset.lid;
    const idx = objects.findIndex((o) => o.id === id);
    if (idx < 0) return;

    const actBtn = e.target.closest('[data-lact]');
    if (!actBtn) {
      setTool('select');
      selectedId = id;
      syncSelectionUI();
      redraw();
      return;
    }
    const act = actBtn.dataset.lact;
    if (act === 'up' && idx < objects.length - 1) {
      pushUndo();
      [objects[idx], objects[idx + 1]] = [objects[idx + 1], objects[idx]];
      redraw();
    } else if (act === 'down' && idx > 0) {
      pushUndo();
      [objects[idx], objects[idx - 1]] = [objects[idx - 1], objects[idx]];
      redraw();
    } else if (act === 'lock') {
      pushUndo();
      objects[idx].locked = !objects[idx].locked;
      if (objects[idx].locked && selectedId === id) {
        selectedId = null;
        syncSelectionUI();
      }
      editorTip.textContent = objects[idx].locked ? '🔒 Layer locked — ab galti se touch hone par nahi hilega.' : '🔓 Layer unlocked.';
      redraw();
    } else if (act === 'dup') {
      duplicateObjectById(id);
    } else if (act === 'del') {
      pushUndo();
      objects.splice(idx, 1);
      if (selectedId === id) selectedId = null;
      syncSelectionUI();
      redraw();
    }
    renderLayersPanel();
  });

  // ---- PixelLab Clean Text Popup Modal ----
  function openEditorTextModal(targetObj = null) {
    textModalTargetId = targetObj ? targetObj.id : null;
    if (editorTextTitle) editorTextTitle.textContent = targetObj ? '✎ Text Edit Karein' : 'T+ Naya Text Likhein';
    textInput.value = targetObj ? (targetObj.text || '') : '';
    editorTextModal.classList.remove('hidden');
    setTimeout(() => {
      textInput.focus();
      textInput.select();
    }, 30);
  }

  function closeEditorTextModal() {
    editorTextModal.classList.add('hidden');
    textModalTargetId = null;
  }

  function commitEditorTextModal() {
    const val = textInput.value.trim();
    if (!val) {
      closeEditorTextModal();
      return;
    }
    const w = overlayCanvas.width || 595;
    const h = overlayCanvas.height || 842;

    if (textModalTargetId) {
      const obj = objects.find((o) => o.id === textModalTargetId);
      if (obj && obj.type === 'text') {
        pushUndo();
        obj.text = val;
        updateTextBoxWidth(obj);
        selectedId = obj.id;
      }
    } else {
      pushUndo();
      const pxSize = Math.max(16, Number(toolSize.value) * 3.2);
      const newObj = {
        id: nextObjId(),
        type: 'text',
        xPct: 0.2,
        yPct: 0.35,
        wPct: 0.25,
        hPct: (pxSize * 1.25) / h,
        sizePct: pxSize / h,
        text: val,
        color: inkColor.value,
        bgColor: null
      };
      updateTextBoxWidth(newObj);
      newObj.xPct = Math.max(0.04, (1 - newObj.wPct) / 2);
      objects.push(newObj);
      setTool('select');
      selectedId = newObj.id;
      editorTip.textContent = '✔ Text add ho gaya! Drag karke kahin bhi set karein ya Style se color/size badlein.';
    }
    closeEditorTextModal();
    syncSelectionUI();
    redraw();
  }

  document.getElementById('tileAddTextBtn')?.addEventListener('click', () => openEditorTextModal(null));
  selEditTextBtn?.addEventListener('click', () => {
    const obj = getSelectedObj();
    if (obj && obj.type === 'text') openEditorTextModal(obj);
  });
  confirmEditorTextBtn?.addEventListener('click', commitEditorTextModal);
  cancelEditorTextBtn?.addEventListener('click', closeEditorTextModal);
  cancelEditorTextBtn2?.addEventListener('click', closeEditorTextModal);
  textInput?.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      commitEditorTextModal();
    }
  });

  // ---- Contextual Selection Strip & Trays ----
  function syncSelectionUI() {
    const obj = getSelectedObj();
    selActionStrip?.classList.toggle('hidden', !obj);
    selEditTextBtn?.classList.toggle('hidden', !obj || obj.type !== 'text');
    selStyleTrayBtn?.classList.toggle('hidden', !obj || ['pdfEmbed', 'stamp'].includes(obj.type));
    ratioToggleBtn?.classList.toggle('hidden', !obj || obj.type === 'path');

    if (obj && obj.type === 'text') {
      inkColor.value = obj.color || '#111827';
      syncSwatchActive(inkColor.value);
    }
    if (!obj && (activeTray === 'position' || activeTray === 'style')) {
      closeTray();
    }
    renderLayersPanel();
  }

  selPosTrayBtn?.addEventListener('click', () => openTray('position'));
  selStyleTrayBtn?.addEventListener('click', () => openTray('style'));
  selDupObjBtn?.addEventListener('click', () => { if (selectedId) duplicateObjectById(selectedId); });

  // 1-Tap A4 Fit Slot Pills
  document.querySelectorAll('[data-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.slot;
      const obj = getSelectedObj();
      if (!obj || obj.type === 'path' || !SLOT_PRESETS[key]) return;
      pushUndo();
      const box = SLOT_PRESETS[key];
      obj.xPct = box.xPct;
      obj.yPct = box.yPct;
      obj.wPct = box.wPct;
      obj.hPct = box.hPct;
      editorTip.textContent = `✔ "${key.toUpperCase()}" slot me pure vector fit ho gaya!`;
      redraw();
    });
  });

  // PixelLab Relative Center H / V buttons
  document.querySelectorAll('[data-center]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const obj = getSelectedObj();
      if (!obj || obj.type === 'path') return;
      pushUndo();
      if (btn.dataset.center === 'h') obj.xPct = Math.max(0, (1 - obj.wPct) / 2);
      if (btn.dataset.center === 'v') obj.yPct = Math.max(0, (1 - obj.hPct) / 2);
      editorTip.textContent = '✔ Page ke bilkul beech me align ho gaya!';
      redraw();
    });
  });

  // PixelLab Position Nudge Pad (Fine 0.3% / Standard 1%)
  nudgeStepBtn?.addEventListener('click', () => {
    nudgeFine = !nudgeFine;
    nudgeStepBtn.textContent = nudgeFine ? 'Step: Fine' : 'Step: 1%';
  });

  document.querySelectorAll('.nudge-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const obj = getSelectedObj();
      if (!obj || obj.locked) return;
      const dir = btn.dataset.nudge;
      const step = nudgeFine ? 0.003 : 0.01;
      const dx = dir === 'left' ? -step : dir === 'right' ? step : 0;
      const dy = dir === 'up' ? -step : dir === 'down' ? step : 0;
      pushUndo();
      if (obj.type === 'path') {
        obj.points = obj.points.map(([px, py]) => [px + dx, py + dy]);
      } else {
        obj.xPct = Math.max(0, Math.min(1 - obj.wPct, obj.xPct + dx));
        obj.yPct = Math.max(0, Math.min(1 - obj.hPct, obj.yPct + dy));
        editorTip.textContent = `Pos: X ${(obj.xPct * 100).toFixed(1)}%, Y ${(obj.yPct * 100).toFixed(1)}%`;
      }
      redraw();
    });
  });

  // PixelLab Color Swatches + Size Slider live update
  function syncSwatchActive(hex) {
    const low = (hex || '').toLowerCase();
    document.querySelectorAll('#inkSwatches .swatch').forEach((s) => {
      s.classList.toggle('active', (s.dataset.ink || '').toLowerCase() === low);
    });
  }
  syncSwatchActive(inkColor.value);

  document.querySelectorAll('#inkSwatches .swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      inkColor.value = sw.dataset.ink;
      syncSwatchActive(inkColor.value);
      inkColor.dispatchEvent(new Event('input'));
    });
  });

  inkColor.addEventListener('input', () => {
    syncSwatchActive(inkColor.value);
    const obj = getSelectedObj();
    if (obj && ['text', 'highlight', 'rect', 'path'].includes(obj.type)) {
      obj.color = inkColor.value;
      redraw();
    }
  });

  patchColor.addEventListener('input', () => {
    const obj = getSelectedObj();
    if (obj && obj.type === 'whiteout') {
      obj.color = patchColor.value;
      redraw();
    } else if (obj && obj.type === 'text' && obj.bgColor) {
      obj.bgColor = patchColor.value;
      redraw();
    }
  });

  toolSize.addEventListener('input', () => {
    if (sizeValLbl) sizeValLbl.textContent = toolSize.value;
    const obj = getSelectedObj();
    const h = overlayCanvas.height || 842;
    if (!obj) return;
    if (obj.type === 'text') {
      obj.sizePct = Math.max(0.012, (Number(toolSize.value) * 3.2) / h);
      updateTextBoxWidth(obj);
      redraw();
    } else if (obj.type === 'rect') {
      obj.lineWidthPct = Math.max(0.002, (Number(toolSize.value) * 0.5) / h);
      redraw();
    } else if (obj.type === 'path') {
      obj.sizePct = Math.max(0.002, Number(toolSize.value) / h);
      redraw();
    }
  });

  const TOOL_CAT_MAP = {
    select: 'select',
    crop: 'select',
    smartText: 'text',
    text: 'text',
    pdfEmbed: 'add',
    stamp: 'add',
    draw: 'draw',
    whiteout: 'draw',
    eyedropper: 'draw',
    highlight: 'draw',
    rect: 'draw'
  };

  function setTool(nextTool) {
    if (!nextTool) return;
    tool = nextTool;
    if (TOOL_CAT_MAP[tool] && TOOL_CAT_MAP[tool] !== activeCategory) {
      setCategory(TOOL_CAT_MAP[tool]);
    }
    document.querySelectorAll('.tool-btn[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    editorTip.textContent = TIPS[tool] || '';
    overlayCanvas.style.cursor = tool === 'select' ? 'default' : tool === 'smartText' ? 'pointer' : 'crosshair';
    if (tool === 'highlight' && inkColor.value === '#111827') { inkColor.value = '#fde047'; syncSwatchActive('#fde047'); }
    if (tool === 'text' && inkColor.value === '#fde047') { inkColor.value = '#111827'; syncSwatchActive('#111827'); }
    if (tool !== 'select') {
      selectedId = null;
      syncSelectionUI();
    }
    redraw();
  }

  document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setTool(btn.dataset.tool);
      if (tool === 'stamp') stampFile.click();
      if (tool === 'pdfEmbed') embedPdfFile.click();
    });
  });

  stampFile.addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result;
      const img = await loadImageEl(dataUrl);
      pendingStampDataUrl = dataUrl;
      pendingStampAspect = img.height / Math.max(1, img.width);
      // Immediately place in center so mobile users don't wonder "ab kahan tap karu?"
      const w = overlayCanvas.width || 595;
      const h = overlayCanvas.height || 842;
      pushUndo();
      const tw = Math.min(w * 0.45, Math.max(110, w * 0.35));
      const th = Math.min(h * 0.5, tw * pendingStampAspect);
      const newObj = {
        id: nextObjId(),
        type: 'stamp',
        xPct: Math.max(0.05, (1 - tw / w) / 2),
        yPct: Math.max(0.05, (1 - th / h) / 2),
        wPct: tw / w,
        hPct: th / h,
        dataUrl
      };
      objects.push(newObj);
      setTool('select');
      selectedId = newObj.id;
      syncSelectionUI();
      editorTip.textContent = '✔ Photo/Logo add ho gaya! Drag/resize ya Position se exact set karein.';
      redraw();
    };
    reader.readAsDataURL(f);
    e.target.value = '';
  });

  embedPdfFile.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    const parentW = overlayCanvas.width || 595;
    const parentH = overlayCanvas.height || 842;
    let addedCount = 0;

    try {
      pushUndo();
      for (const f of files) {
        editorTip.textContent = `"${f.name}" vector PDF load ho rahi hai...`;
        const { sourceId, doc } = await ingestPdfSourceOnly(f);

        let pageIdx = 0;
        if (doc.numPages > 1) {
          const ans = window.prompt(`"${f.name}" me ${doc.numPages} pages hain. Kaunsa page attach karna hai? (1-${doc.numPages})`, '1');
          if (ans === null) continue;
          const num = parseInt(ans.trim(), 10);
          if (!Number.isNaN(num) && num >= 1 && num <= doc.numPages) pageIdx = num - 1;
        }

        const pdfPage = await doc.getPage(pageIdx + 1);
        const vp1 = pdfPage.getViewport({ scale: 1, rotation: pdfPage.rotate || 0 });
        const embedAspect = vp1.height / Math.max(1, vp1.width);
        const parentInvAspect = parentW / Math.max(1, parentH);

        const slot = objects.filter((o) => o.type === 'pdfEmbed').length % 4;
        const maxW = 0.45;
        const maxH = 0.46;
        let wPct = maxW;
        let hPct = wPct * embedAspect * parentInvAspect;
        if (hPct > maxH) {
          const k = maxH / hPct;
          wPct *= k;
          hPct = maxH;
        }

        const slotPos = [
          [0.03, 0.03],
          [0.52, 0.03],
          [0.03, 0.51],
          [0.52, 0.51]
        ][slot];

        const newObj = {
          id: nextObjId(),
          type: 'pdfEmbed',
          embedSourceId: sourceId,
          embedPageIndex: pageIdx,
          embedRotation: 0,
          xPct: slotPos[0],
          yPct: slotPos[1],
          wPct,
          hPct
        };
        objects.push(newObj);
        selectedId = newObj.id;
        addedCount++;
      }

      if (addedCount > 0) {
        setTool('select');
        selectedId = objects[objects.length - 1].id;
        syncSelectionUI();
        editorTip.textContent = `✔ ${addedCount} Pure-Vector PDF attach ho gayi! Position/Fit Slot ya drag se adjust karein.`;
        await redraw();
      }
    } catch (err) {
      console.error(err);
      editorTip.textContent = '⚠ ' + (err.message || 'PDF attach karne me error aaya.');
    }
  });

  function pushUndo() {
    if (undoStack.length >= 25) undoStack.shift();
    undoStack.push({
      objects: JSON.parse(JSON.stringify(objects)),
      cropBox: cropBox ? { ...cropBox } : null
    });
  }

  function updateTextBoxWidth(obj) {
    const w = overlayCanvas.width || 1;
    const h = overlayCanvas.height || 1;
    const px = Math.max(8, obj.sizePct * h);
    overlayCtx.font = `600 ${px}px system-ui, Helvetica, Arial, sans-serif`;
    const tw = overlayCtx.measureText(obj.text || 'Text').width + 10;
    obj.wPct = Math.max(obj.minWPct || 0, Math.min(0.95, tw / w));
    obj.hPct = Math.max(obj.minHPct || 0, (px * 1.25) / h);
  }

  function getObjectBoundsPx(obj) {
    const w = overlayCanvas.width;
    const h = overlayCanvas.height;
    if (obj.type === 'path' && obj.points && obj.points.length) {
      let minX = 1, minY = 1, maxX = 0, maxY = 0;
      for (const [px, py] of obj.points) {
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
      const pad = 6;
      return {
        x: minX * w - pad,
        y: minY * h - pad,
        w: Math.max(16, (maxX - minX) * w + pad * 2),
        h: Math.max(16, (maxY - minY) * h + pad * 2)
      };
    }
    return {
      x: obj.xPct * w,
      y: obj.yPct * h,
      w: Math.max(18, (obj.wPct || 0.1) * w),
      h: Math.max(16, (obj.hPct || 0.04) * h)
    };
  }

  function getHandlesPx(obj) {
    const b = getObjectBoundsPx(obj);
    const mx = b.x + b.w / 2;
    const my = b.y + b.h / 2;
    return [
      { id: 'nw', x: b.x,       y: b.y,       cur: 'nwse-resize' },
      { id: 'n',  x: mx,        y: b.y,       cur: 'ns-resize' },
      { id: 'ne', x: b.x + b.w, y: b.y,       cur: 'nesw-resize' },
      { id: 'e',  x: b.x + b.w, y: my,        cur: 'ew-resize' },
      { id: 'se', x: b.x + b.w, y: b.y + b.h, cur: 'nwse-resize' },
      { id: 's',  x: mx,        y: b.y + b.h, cur: 'ns-resize' },
      { id: 'sw', x: b.x,       y: b.y + b.h, cur: 'nesw-resize' },
      { id: 'w',  x: b.x,       y: my,        cur: 'ew-resize' }
    ];
  }

  function hitTestResizeHandle(obj, x, y, pointerType = 'mouse') {
    if (!obj || obj.type === 'path' || obj.locked) return null;
    const rect = overlayCanvas.getBoundingClientRect();
    const scaleFactor = rect.width ? (overlayCanvas.width / rect.width) : 1;
    const screenRadius = (pointerType === 'touch' || isCoarsePointer) ? 26 : 13;
    const r = Math.max(14, screenRadius * scaleFactor);
    for (const h of getHandlesPx(obj)) {
      if (Math.abs(x - h.x) <= r && Math.abs(y - h.y) <= r) return h;
    }
    return null;
  }

  function hitTestObject(x, y) {
    for (let i = objects.length - 1; i >= 0; i--) {
      if (objects[i].locked) continue;
      const b = getObjectBoundsPx(objects[i]);
      if (x >= b.x - 5 && x <= b.x + b.w + 5 && y >= b.y - 5 && y <= b.y + b.h + 5) {
        return objects[i];
      }
    }
    return null;
  }

  function samplePaperColorAround(x, y, rw, rh) {
    const ctx = bgCanvas.getContext('2d');
    const bw = bgCanvas.width;
    const bh = bgCanvas.height;
    const pts = [
      [x - 3, y - 3],
      [x + rw + 3, y - 3],
      [x - 3, y + rh + 3],
      [x + rw + 3, y + rh + 3]
    ];
    let bestLum = -1;
    let bestHex = '#ffffff';
    for (const [px, py] of pts) {
      const cx = Math.max(0, Math.min(bw - 1, Math.round(px)));
      const cy = Math.max(0, Math.min(bh - 1, Math.round(py)));
      const d = ctx.getImageData(cx, cy, 1, 1).data;
      const lum = d[0] * 0.299 + d[1] * 0.587 + d[2] * 0.114;
      if (lum > bestLum) {
        bestLum = lum;
        bestHex = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
      }
    }
    return bestHex;
  }

  async function redraw() {
    const w = overlayCanvas.width;
    const h = overlayCanvas.height;
    overlayCtx.clearRect(0, 0, w, h);

    if (tool === 'smartText' && detectedTextItems.length) {
      overlayCtx.save();
      overlayCtx.strokeStyle = 'rgba(79, 70, 229, 0.55)';
      overlayCtx.fillStyle = 'rgba(79, 70, 229, 0.08)';
      overlayCtx.lineWidth = 1;
      for (const it of detectedTextItems) {
        overlayCtx.fillRect(it.xPct * w, it.yPct * h, it.wPct * w, it.hPct * h);
        overlayCtx.strokeRect(it.xPct * w, it.yPct * h, it.wPct * w, it.hPct * h);
      }
      overlayCtx.restore();
    }

    await drawObjectsOnContext(overlayCtx, w, h, objects);
    drawGuideGrid(w, h);

    if (previewBox) {
      if (previewBox.kind === 'whiteout') {
        overlayCtx.fillStyle = patchColor.value;
        overlayCtx.fillRect(previewBox.x, previewBox.y, previewBox.w, previewBox.h);
        overlayCtx.strokeStyle = '#4f46e5';
        overlayCtx.strokeRect(previewBox.x, previewBox.y, previewBox.w, previewBox.h);
      } else if (previewBox.kind === 'highlight') {
        overlayCtx.save();
        overlayCtx.globalAlpha = 0.35;
        overlayCtx.fillStyle = inkColor.value;
        overlayCtx.fillRect(previewBox.x, previewBox.y, previewBox.w, previewBox.h);
        overlayCtx.restore();
      } else if (previewBox.kind === 'rect') {
        overlayCtx.strokeStyle = inkColor.value;
        overlayCtx.lineWidth = Math.max(1, Number(toolSize.value) * 0.5);
        overlayCtx.strokeRect(previewBox.x, previewBox.y, previewBox.w, previewBox.h);
      } else if (previewBox.kind === 'crop') {
        drawCropShade(previewBox.x, previewBox.y, previewBox.w, previewBox.h);
      }
    } else if (cropBox) {
      drawCropShade(cropBox.xPct * w, cropBox.yPct * h, cropBox.wPct * w, cropBox.hPct * h);
    }

    const selObj = getSelectedObj();
    if (selObj) {
      const b = getObjectBoundsPx(selObj);
      overlayCtx.save();
      overlayCtx.strokeStyle = selObj.locked ? '#f59e0b' : '#3b82f6';
      overlayCtx.lineWidth = 2;
      overlayCtx.setLineDash([5, 3]);
      overlayCtx.strokeRect(b.x, b.y, b.w, b.h);
      if (selObj.type !== 'path' && !selObj.locked) {
        overlayCtx.setLineDash([]);
        for (const hd of getHandlesPx(selObj)) {
          const isEdge = hd.id.length === 1;
          const boost = isCoarsePointer ? 6 : 0;
          const sz = (isEdge ? 11 : 13) + boost;
          overlayCtx.fillStyle = isEdge ? '#10b981' : '#3b82f6';
          overlayCtx.fillRect(hd.x - sz / 2, hd.y - sz / 2, sz, sz);
          overlayCtx.strokeStyle = '#ffffff';
          overlayCtx.lineWidth = 1.6;
          overlayCtx.strokeRect(hd.x - sz / 2, hd.y - sz / 2, sz, sz);
        }
      }
      overlayCtx.restore();
    }

    resetCropBtn.classList.toggle('hidden', !cropBox);
    renderLayersPanel();
  }

  function drawCropShade(x, y, rw, rh) {
    const w = overlayCanvas.width;
    const h = overlayCanvas.height;
    overlayCtx.save();
    overlayCtx.fillStyle = 'rgba(15, 23, 42, 0.45)';
    overlayCtx.fillRect(0, 0, w, y);
    overlayCtx.fillRect(0, y + rh, w, h - (y + rh));
    overlayCtx.fillRect(0, y, x, rh);
    overlayCtx.fillRect(x + rw, y, w - (x + rw), rh);
    overlayCtx.strokeStyle = '#10b981';
    overlayCtx.lineWidth = 2;
    overlayCtx.setLineDash([6, 4]);
    overlayCtx.strokeRect(x, y, rw, rh);
    overlayCtx.restore();
  }

  function coords(e) {
    const r = overlayCanvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * overlayCanvas.width) / r.width,
      y: ((e.clientY - r.top) * overlayCanvas.height) / r.height
    };
  }

  let lastTapTime = 0;
  let lastTapId = null;

  overlayCanvas.addEventListener('pointerdown', (e) => {
    overlayCanvas.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 2-Finger Pinch-to-Zoom on Mobile!
    if (activePointers.size === 2) {
      if (mode === 'drawPath' && activePath) {
        objects = objects.filter((o) => o.id !== activePath.id);
        activePath = null;
      }
      previewBox = null;
      origObjSnap = null;
      mode = 'pinch';
      const pts = Array.from(activePointers.values());
      pinchStartDist = Math.max(10, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      pinchStartZoom = zoom;
      return;
    }

    if (mode === 'pinch') return;

    const { x, y } = coords(e);
    const w = overlayCanvas.width;
    const h = overlayCanvas.height;

    if (tool === 'select') {
      const curSel = getSelectedObj();
      const hitH = curSel ? hitTestResizeHandle(curSel, x, y, e.pointerType) : null;
      if (curSel && hitH) {
        pushUndo();
        mode = 'resizeObj';
        activeHandle = hitH.id;
        startX = x; startY = y;
        origObjSnap = JSON.parse(JSON.stringify(curSel));
        return;
      }
      const hit = hitTestObject(x, y);
      selectedId = hit ? hit.id : null;
      syncSelectionUI();
      if (hit) {
        // Double-tap text object opens PixelLab Text Edit popup directly!
        const now = Date.now();
        if (hit.type === 'text' && lastTapId === hit.id && now - lastTapTime < 340) {
          lastTapTime = 0;
          lastTapId = null;
          openEditorTextModal(hit);
          return;
        }
        lastTapTime = now;
        lastTapId = hit.id;

        pushUndo();
        mode = 'dragObj';
        startX = x; startY = y;
        origObjSnap = JSON.parse(JSON.stringify(hit));
      }
      redraw();
      return;
    }

    if (tool === 'smartText') {
      const hitText = detectedTextItems.find(
        (it) => x >= it.xPct * w - 4 && x <= (it.xPct + it.wPct) * w + 4 &&
                y >= it.yPct * h - 4 && y <= (it.yPct + it.hPct) * h + 4
      );
      if (!hitText) {
        editorTip.textContent = 'Neele box wale text par tap karein (scanned PDF ke liye Whiteout + Text use karein).';
        return;
      }
      const bgHex = samplePaperColorAround(hitText.xPct * w, hitText.yPct * h, hitText.wPct * w, hitText.hPct * h);
      pushUndo();
      const newObj = {
        id: nextObjId(),
        type: 'text',
        xPct: Math.max(0, hitText.xPct - 0.003),
        yPct: Math.max(0, hitText.yPct - 0.002),
        wPct: hitText.wPct + 0.008,
        hPct: hitText.hPct + 0.004,
        minWPct: hitText.wPct + 0.008,
        minHPct: hitText.hPct + 0.004,
        sizePct: hitText.sizePct,
        text: hitText.text,
        color: inkColor.value,
        bgColor: bgHex
      };
      objects.push(newObj);
      setTool('select');
      selectedId = newObj.id;
      syncSelectionUI();
      redraw();
      openEditorTextModal(newObj);
      return;
    }

    if (tool === 'eyedropper') {
      const px = bgCanvas.getContext('2d').getImageData(
        Math.max(0, Math.min(bgCanvas.width - 1, Math.floor(x))),
        Math.max(0, Math.min(bgCanvas.height - 1, Math.floor(y))),
        1, 1
      ).data;
      const hex = '#' + [px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
      patchColor.value = hex;
      setTool('whiteout');
      editorTip.textContent = `Exact color ${hex} pick ho gaya! Ab drag karke whiteout lagayein.`;
      return;
    }

    if (tool === 'stamp') {
      if (!pendingStampDataUrl) {
        stampFile.click();
        return;
      }
      pushUndo();
      const tw = Math.min(w * 0.45, Math.max(60, Number(toolSize.value) * 24));
      const th = tw * pendingStampAspect;
      const newObj = {
        id: nextObjId(),
        type: 'stamp',
        xPct: Math.max(0, (x - tw / 2) / w),
        yPct: Math.max(0, (y - th / 2) / h),
        wPct: tw / w,
        hPct: th / h,
        dataUrl: pendingStampDataUrl
      };
      objects.push(newObj);
      setTool('select');
      selectedId = newObj.id;
      syncSelectionUI();
      redraw();
      return;
    }

    if (tool === 'draw') {
      pushUndo();
      mode = 'drawPath';
      activePath = {
        id: nextObjId(),
        type: 'path',
        color: inkColor.value,
        sizePct: Math.max(0.002, Number(toolSize.value) / h),
        points: [[x / w, y / h]]
      };
      objects.push(activePath);
      redraw();
      return;
    }

    if (tool === 'whiteout' || tool === 'highlight' || tool === 'rect' || tool === 'crop') {
      pushUndo();
      mode = 'drawBox';
      startX = x; startY = y;
      previewBox = { kind: tool, x, y, w: 0, h: 0 };
    }
  });

  overlayCanvas.addEventListener('pointermove', (e) => {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (mode === 'pinch' && activePointers.size >= 2) {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinchStartDist > 0) {
        zoom = pinchStartZoom * (dist / pinchStartDist);
        applyZoom();
      }
      return;
    }

    const { x, y } = coords(e);
    if (!mode) {
      if (tool === 'select') {
        const curSel = getSelectedObj();
        const hd = curSel ? hitTestResizeHandle(curSel, x, y) : null;
        if (hd) overlayCanvas.style.cursor = hd.cur;
        else if (hitTestObject(x, y)) overlayCanvas.style.cursor = 'move';
        else overlayCanvas.style.cursor = 'default';
      }
      return;
    }

    const w = overlayCanvas.width;
    const h = overlayCanvas.height;

    if (mode === 'dragObj') {
      const obj = getSelectedObj();
      if (!obj || !origObjSnap || obj.locked) return;
      const dxPct = (x - startX) / w;
      const dyPct = (y - startY) / h;
      if (obj.type === 'path') {
        obj.points = origObjSnap.points.map(([px, py]) => [px + dxPct, py + dyPct]);
      } else {
        const { cols, rows } = getGridDivisions();
        obj.xPct = snapCoordPct(origObjSnap.xPct + dxPct, cols);
        obj.yPct = snapCoordPct(origObjSnap.yPct + dyPct, rows);
        editorTip.textContent = `X ${(obj.xPct * 100).toFixed(1)}% · Y ${(obj.yPct * 100).toFixed(1)}% · W ${(obj.wPct * 100).toFixed(1)}% × H ${(obj.hPct * 100).toFixed(1)}%`;
      }
      redraw();
    } else if (mode === 'resizeObj') {
      const obj = getSelectedObj();
      if (!obj || !origObjSnap || obj.locked) return;
      const { cols, rows } = getGridDivisions();
      const hd = activeHandle || 'se';
      const dxPct = (x - startX) / w;
      const dyPct = (y - startY) / h;
      const minW = obj.type === 'pdfEmbed' || obj.type === 'stamp' ? 0.05 : 0.025;
      const minH = obj.type === 'pdfEmbed' || obj.type === 'stamp' ? 0.04 : 0.018;

      let left = origObjSnap.xPct;
      let top = origObjSnap.yPct;
      let right = origObjSnap.xPct + origObjSnap.wPct;
      let bottom = origObjSnap.yPct + origObjSnap.hPct;

      if (hd.includes('e')) right = Math.max(left + minW, Math.min(1, snapCoordPct(right + dxPct, cols)));
      if (hd.includes('s')) bottom = Math.max(top + minH, Math.min(1, snapCoordPct(bottom + dyPct, rows)));
      if (hd.includes('w')) left = Math.min(right - minW, Math.max(0, snapCoordPct(left + dxPct, cols)));
      if (hd.includes('n')) top = Math.min(bottom - minH, Math.max(0, snapCoordPct(top + dyPct, rows)));

      const isCorner = hd.length === 2;
      const keepRatio = isCorner && (!freeStretch || e.shiftKey) && (obj.type === 'pdfEmbed' || obj.type === 'stamp');
      if (keepRatio) {
        const ratio = origObjSnap.hPct / Math.max(0.005, origObjSnap.wPct);
        let newW = right - left;
        let newH = newW * ratio;
        if (hd.includes('s')) {
          if (top + newH > 1) { newH = Math.max(minH, 1 - top); newW = newH / ratio; }
          bottom = top + newH;
          if (hd.includes('w')) left = right - newW; else right = left + newW;
        } else {
          if (bottom - newH < 0) { newH = Math.max(minH, bottom); newW = newH / ratio; }
          top = bottom - newH;
          if (hd.includes('w')) left = right - newW; else right = left + newW;
        }
      }

      obj.xPct = left;
      obj.yPct = top;
      obj.wPct = Math.max(minW, right - left);
      obj.hPct = Math.max(minH, bottom - top);

      if (obj.type === 'text') {
        const ratio = obj.hPct / Math.max(0.01, origObjSnap.hPct);
        obj.sizePct = Math.max(0.01, Math.min(0.25, origObjSnap.sizePct * ratio));
      }
      editorTip.textContent = `W ${(obj.wPct * 100).toFixed(1)}% × H ${(obj.hPct * 100).toFixed(1)}% (${isCorner && keepRatio ? 'Ratio Locked' : 'Free Stretch'})`;
      redraw();
    } else if (mode === 'drawPath' && activePath) {
      const last = activePath.points[activePath.points.length - 1];
      const nx = x / w;
      const ny = y / h;
      if (Math.hypot((nx - last[0]) * w, (ny - last[1]) * h) >= 2.2) {
        activePath.points.push([nx, ny]);
        redraw();
      }
    } else if (mode === 'drawBox' && previewBox) {
      previewBox = {
        kind: tool,
        x: Math.min(startX, x),
        y: Math.min(startY, y),
        w: Math.abs(x - startX),
        h: Math.abs(y - startY)
      };
      redraw();
    }
  });

  function endPointer(e) {
    activePointers.delete(e.pointerId);
    if (mode === 'pinch') {
      if (activePointers.size === 0) mode = null;
      return;
    }
    if (!mode) return;
    const w = overlayCanvas.width;
    const h = overlayCanvas.height;

    if (mode === 'drawBox' && previewBox) {
      if (previewBox.w > 5 && previewBox.h > 5) {
        if (previewBox.kind === 'crop') {
          cropBox = {
            xPct: Math.max(0, previewBox.x / w),
            yPct: Math.max(0, previewBox.y / h),
            wPct: Math.min(1, previewBox.w / w),
            hPct: Math.min(1, previewBox.h / h)
          };
        } else {
          const newObj = {
            id: nextObjId(),
            type: previewBox.kind,
            xPct: previewBox.x / w,
            yPct: previewBox.y / h,
            wPct: previewBox.w / w,
            hPct: previewBox.h / h,
            color: previewBox.kind === 'whiteout' ? patchColor.value : inkColor.value,
            lineWidthPct: Math.max(0.002, (Number(toolSize.value) * 0.5) / h)
          };
          objects.push(newObj);
          setTool('select');
          selectedId = newObj.id;
          syncSelectionUI();
        }
      }
      previewBox = null;
    }

    mode = null;
    activeHandle = null;
    origObjSnap = null;
    activePath = null;
    redraw();
  }

  overlayCanvas.addEventListener('pointerup', endPointer);
  overlayCanvas.addEventListener('pointercancel', endPointer);

  function deleteSelectedObject() {
    if (!selectedId) return;
    pushUndo();
    objects = objects.filter((o) => o.id !== selectedId);
    selectedId = null;
    syncSelectionUI();
    redraw();
  }

  deleteObjBtn.addEventListener('click', deleteSelectedObject);

  window.addEventListener('keydown', (e) => {
    if (modal.classList.contains('hidden')) return;
    if (!editorTextModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeEditorTextModal();
      return;
    }
    if (e.key === 'Escape') { close(); return; }
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      document.getElementById('undoBtn').click();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
      e.preventDefault();
      deleteSelectedObject();
      return;
    }
    if (selectedId && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      const obj = getSelectedObj();
      if (!obj || obj.locked) return;
      e.preventDefault();
      const step = e.shiftKey ? 0.0025 : 0.01;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      if (obj.type === 'path') {
        obj.points = obj.points.map(([px, py]) => [px + dx, py + dy]);
      } else {
        obj.xPct = Math.max(0, Math.min(1 - obj.wPct, obj.xPct + dx));
        obj.yPct = Math.max(0, Math.min(1 - obj.hPct, obj.yPct + dy));
        editorTip.textContent = `X ${(obj.xPct * 100).toFixed(1)}% · Y ${(obj.yPct * 100).toFixed(1)}%`;
      }
      redraw();
    }
  });

  document.getElementById('saveSignBtn').addEventListener('click', () => {
    const paths = objects.filter((o) => o.type === 'path' && o.points.length > 1);
    if (!paths.length) {
      editorTip.textContent = 'Pehle "✏ Draw" se apna signature banayein, phir Save Sign dabaein.';
      return;
    }
    const w = overlayCanvas.width;
    const h = overlayCanvas.height;
    let minX = w, minY = h, maxX = 0, maxY = 0;
    for (const p of paths) {
      for (const [px, py] of p.points) {
        const cx = px * w, cy = py * h;
        if (cx < minX) minX = cx;
        if (cy < minY) minY = cy;
        if (cx > maxX) maxX = cx;
        if (cy > maxY) maxY = cy;
      }
    }
    const pad = 12;
    const sw = Math.max(20, Math.ceil(maxX - minX + pad * 2));
    const sh = Math.max(20, Math.ceil(maxY - minY + pad * 2));
    const tmp = document.createElement('canvas');
    tmp.width = sw * 2;
    tmp.height = sh * 2;
    const tctx = tmp.getContext('2d');
    tctx.scale(2, 2);
    tctx.translate(-minX + pad, -minY + pad);
    for (const p of paths) {
      tctx.strokeStyle = p.color || '#111827';
      tctx.lineWidth = Math.max(1.5, (p.sizePct || 0.004) * h);
      tctx.lineCap = 'round';
      tctx.lineJoin = 'round';
      tctx.beginPath();
      tctx.moveTo(p.points[0][0] * w, p.points[0][1] * h);
      for (let k = 1; k < p.points.length; k++) {
        tctx.lineTo(p.points[k][0] * w, p.points[k][1] * h);
      }
      tctx.stroke();
    }
    try {
      localStorage.setItem(SIGN_STORAGE_KEY, tmp.toDataURL('image/png'));
      editorTip.textContent = '✔ Signature save ho gaya! Kisi bhi page par "✍ Use Sign" se lagayein.';
    } catch {
      editorTip.textContent = '⚠ Signature save nahi hua (storage full).';
    }
    tmp.width = 0; tmp.height = 0;
  });

  document.getElementById('useSignBtn').addEventListener('click', async () => {
    const saved = localStorage.getItem(SIGN_STORAGE_KEY);
    if (!saved) {
      editorTip.textContent = 'Abhi koi saved signature nahi hai. Pehle Draw karke "💾 Save Sign" dabaein.';
      return;
    }
    const img = await loadImageEl(saved);
    pendingStampDataUrl = saved;
    pendingStampAspect = img.height / Math.max(1, img.width);
    const w = overlayCanvas.width || 595;
    const h = overlayCanvas.height || 842;
    pushUndo();
    const tw = Math.min(w * 0.35, 180);
    const th = tw * pendingStampAspect;
    const newObj = {
      id: nextObjId(),
      type: 'stamp',
      xPct: Math.max(0.05, (1 - tw / w) / 2),
      yPct: Math.max(0.05, (1 - th / h) * 0.72),
      wPct: tw / w,
      hPct: th / h,
      dataUrl: saved
    };
    objects.push(newObj);
    setTool('select');
    selectedId = newObj.id;
    syncSelectionUI();
    editorTip.textContent = '✔ Saved signature lag gaya! Drag karke exact jagah set karein.';
    redraw();
  });

  resetCropBtn.addEventListener('click', () => { pushUndo(); cropBox = null; redraw(); });

  document.getElementById('undoBtn').addEventListener('click', () => {
    if (!undoStack.length) return;
    const prev = undoStack.pop();
    objects = prev.objects;
    cropBox = prev.cropBox;
    selectedId = null;
    syncSelectionUI();
    redraw();
  });

  document.getElementById('clearEditsBtn').addEventListener('click', () => {
    if (!objects.length && !cropBox) return;
    pushUndo();
    objects = [];
    cropBox = null;
    selectedId = null;
    syncSelectionUI();
    redraw();
  });

  function close() {
    modal.classList.add('hidden');
    closeEditorTextModal();
    closeTray();
    toggleLayersDrawer(false);
    activePointers.clear();
    bgCanvas.width = 0; bgCanvas.height = 0;
    overlayCanvas.width = 0; overlayCanvas.height = 0;
    undoStack = [];
    detectedTextItems = [];
    selectedId = null;
    activePage = null;
  }

  document.getElementById('saveEditorBtn').addEventListener('click', () => {
    if (activePage) {
      activePage.objects = JSON.parse(JSON.stringify(objects));
      activePage.cropBox = cropBox ? { ...cropBox } : null;
    }
    close();
    onSaved();
    onStatus?.('✔ Page edits save ho gaye.');
  });

  document.getElementById('closeEditorBtn').addEventListener('click', close);

  async function detectExistingPdfText(pageRef, targetScale) {
    detectedTextItems = [];
    const src = sources.get(pageRef.sourceId);
    if (!src || src.kind !== 'pdf' || !src.doc) return;
    try {
      const pdfjsLib = await ensurePdfjs();
      const page = await src.doc.getPage(pageRef.pageIndex + 1);
      const totalRot = ((page.rotate || 0) + pageRef.rotation) % 360;
      const vp = page.getViewport({ scale: targetScale, rotation: totalRot });
      const tc = await page.getTextContent();
      const w = bgCanvas.width;
      const h = bgCanvas.height;

      for (const item of tc.items) {
        if (!item.str || !item.str.trim()) continue;
        const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
        const fontH = Math.max(8, Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]));
        const boxW = Math.max(fontH * 0.6, (item.width || 0) * targetScale);
        const x = tx[4];
        const yTop = tx[5] - fontH * 0.88;
        const boxH = fontH * 1.18;
        if (x < -10 || yTop < -10 || x > w + 10 || yTop > h + 10) continue;
        detectedTextItems.push({
          text: item.str,
          xPct: Math.max(0, x / w),
          yPct: Math.max(0, yTop / h),
          wPct: Math.min(1, boxW / w),
          hPct: Math.min(1, boxH / h),
          sizePct: fontH / h
        });
      }
    } catch (err) {
      console.warn('Text layer detect skipped:', err);
    }
  }

  async function open(pageRef) {
    activePage = pageRef;
    undoStack = [];
    objects = JSON.parse(JSON.stringify(pageRef.objects || []));
    cropBox = pageRef.cropBox ? { ...pageRef.cropBox } : null;
    selectedId = null;
    zoom = 1.0;
    closeTray();
    toggleLayersDrawer(false);
    modal.classList.remove('hidden');

    let targetScale = 1.4;
    const src = sources.get(pageRef.sourceId);
    if (src && src.kind === 'pdf') {
      const pdfPage = await src.doc.getPage(pageRef.pageIndex + 1);
      const vp1 = pdfPage.getViewport({ scale: 1, rotation: ((pdfPage.rotate || 0) + pageRef.rotation) % 360 });
      targetScale = Math.min(1.85, Math.max(0.85, 780 / vp1.width));
    }

    await renderPage(pageRef, bgCanvas, { scale: targetScale, includeEdits: false, applyCrop: false }).done;
    overlayCanvas.width = bgCanvas.width;
    overlayCanvas.height = bgCanvas.height;
    const availW = Math.max(260, (stageWrap?.clientWidth || window.innerWidth) - 24);
    baseStageWidth = Math.min(820, bgCanvas.width, availW);
    applyZoom();

    await detectExistingPdfText(pageRef, targetScale);
    const startTool = objects.length ? 'select' : (detectedTextItems.length ? 'smartText' : 'select');
    setCategory(TOOL_CAT_MAP[startTool] || 'select');
    setTool(startTool);
    syncSelectionUI();
    redraw();
  }

  return { open };
}
