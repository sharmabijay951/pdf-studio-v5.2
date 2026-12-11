// Virtualized low-RAM thumbnail grid with instant page-jump reorder (mobile-friendly) + desktop drag-and-drop.
import { state, sources, getApproxMemoryMB } from './state.js';
import { renderPage } from './render.js';

const grid = document.getElementById('grid');
let queue = [];
let pumping = false;
let renderGen = 0;

const io = new IntersectionObserver(
  (entries) => {
    for (const { target: c, isIntersecting } of entries) {
      if (isIntersecting) enqueue(c);
      else release(c);
    }
  },
  { rootMargin: '280px' }
);

function enqueue(card) {
  if (card._on) return;
  card._on = true;
  queue.push(card);
  pump();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  const myGen = renderGen;
  try {
    while (queue.length && myGen === renderGen) {
      const card = queue.shift();
      if (!card._on || !card.isConnected) continue;
      const cv = card.querySelector('canvas');
      if (!cv) continue;
      card._task = renderPage(card._page, cv, { scale: 0.35, includeEdits: true, applyCrop: true });
      try {
        await card._task.done;
      } catch (err) {
        console.warn('Thumb render error:', err);
      }
    }
  } finally {
    pumping = false;
    if (queue.length && myGen === renderGen) pump();
  }
}

function release(card) {
  card._on = false;
  card._task?.cancel();
  const cv = card.querySelector('canvas');
  if (cv) { cv.width = 0; cv.height = 0; }
}

function buildCard(p, i) {
  const edited = (p.objects && p.objects.length > 0) || Boolean(p.cropBox);
  const src = sources.get(p.sourceId);
  const locked = Boolean(src && src.password);

  const c = document.createElement('div');
  c.className = 'card' + (p.sel ? ' sel' : '');
  c.draggable = true;
  c.dataset.i = i;
  c._page = p;

  const badge = p.cropBox ? 'Cropped' : edited ? `Edited (${p.objects.length})` : locked ? '🔓 Unlocked' : p.textData ? 'Text' : p.blank ? 'Blank' : '';

  c.innerHTML = `
    <div class="top">
      <label><input type="checkbox" ${p.sel ? 'checked' : ''} /> Page ${i + 1}</label>
      <div style="display:flex;gap:4px;align-items:center;">
        <span>${p.rotation ? p.rotation + '°' : ''}</span>
        <button class="jump-btn" data-act="jump" title="Move to any page number">Move #</button>
      </div>
    </div>
    <div class="thumb">
      <canvas width="0" height="0"></canvas>
      ${badge ? `<span class="tag-badge">${badge}</span>` : ''}
    </div>
    <div class="acts">
      <button data-act="l" title="Move Left">◀</button>
      <button data-act="rot" title="Rotate 90°">↻</button>
      <button data-act="dup" title="Duplicate Page">⧉</button>
      <button data-act="r" title="Move Right">▶</button>
      <button data-act="edit" class="edit-btn" title="Interactive Editor / Edit PDF Text / Crop">✏ Edit</button>
      <button data-act="ocr" title="Extract text (OCR)">OCR</button>
      <button data-act="png" title="Download PNG">PNG</button>
      <button data-act="del" title="Remove Page">🗑</button>
    </div>
  `;
  return c;
}

export function updateCount() {
  const n = state.pages.length;
  const s = state.pages.filter((p) => p.sel).length;
  const memMB = getApproxMemoryMB();
  document.getElementById('count').textContent = `${n} page${n === 1 ? '' : 's'}${s ? ` · ${s} sel` : ''}`;
  const mem = document.getElementById('memInfo');
  if (mem) mem.textContent = `${memMB} MB RAM`;
  const sheetStats = document.getElementById('sheetStats');
  if (sheetStats) sheetStats.textContent = `${n} page${n === 1 ? '' : 's'} · ${memMB} MB RAM · 100% local`;
}

export function renderGrid() {
  renderGen++;
  io.disconnect();
  queue = [];

  for (const c of grid.children) {
    c._on = false;
    c._task?.cancel();
    const cv = c.querySelector?.('canvas');
    if (cv) { cv.width = 0; cv.height = 0; }
  }

  if (!state.pages.length) {
    grid.innerHTML = `
      <div class="hint">
        <div class="hero-icon">📄</div>
        <h2>PDF ya Images add karein</h2>
        <p class="subhint">Merge, Split, Pure-Vector 4-in-1 A4, Edit Text, Crop, Compress, Password &amp; OCR — 100% aapke device me.</p>
        <div class="hero-actions">
          <label for="file" class="btn pri hero-btn">＋ Add PDF / Images</label>
        </div>
      </div>`;
  } else {
    grid.replaceChildren(...state.pages.map(buildCard));
    for (const c of grid.children) {
      if (c._page) io.observe(c);
    }
  }
  updateCount();
}
