// Virtualized low-RAM thumbnail grid with Native Android Home Dashboard + clean 2-button mobile cards & full desktop cards.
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
        <button class="jump-btn desk-only" data-act="jump" title="Move to any page number">Move #</button>
      </div>
    </div>
    <div class="thumb" data-act="edit" title="Tap to edit in Studio">
      <canvas width="0" height="0"></canvas>
      <span class="page-num-chip">${i + 1}</span>
      ${badge ? `<span class="tag-badge">${badge}</span>` : ''}
    </div>
    <div class="acts-desk">
      <button data-act="l" title="Move Left">◀</button>
      <button data-act="rot" title="Rotate 90°">↻</button>
      <button data-act="dup" title="Duplicate Page">⧉</button>
      <button data-act="r" title="Move Right">▶</button>
      <button data-act="edit" class="edit-btn" title="Interactive Editor / Edit PDF Text / Crop">✏ Edit</button>
      <button data-act="ocr" title="Extract text (OCR)">OCR</button>
      <button data-act="png" title="Download PNG">PNG</button>
      <button data-act="del" title="Remove Page">🗑</button>
    </div>
    <div class="acts-mob">
      <button data-act="edit" class="mob-edit-btn">✏ Edit</button>
      <button data-act="menu" class="mob-more-btn" aria-label="More page options">⋮</button>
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
  if (sheetStats) sheetStats.textContent = `${n} page${n === 1 ? '' : 's'} · ${memMB} MB RAM · local`;

  const selBar = document.getElementById('selectionBar');
  const selBarCount = document.getElementById('selBarCount');
  const hasSel = s > 0;
  document.body.classList.toggle('has-selection', hasSel);
  document.body.classList.toggle('empty-workspace', n === 0);
  if (selBar) selBar.classList.toggle('hidden', !hasSel);
  if (selBarCount) selBarCount.textContent = `${s} selected`;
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
      <div class="home-dash">
        <label for="file" class="hero-card">
          <span class="hero-card-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          </span>
          <h2>PDF ya Photo Chunein</h2>
          <p>Merge, Edit Text, 4-in-1 Labels, Crop, Compress &amp; Sign — seedha aapke phone me.</p>
          <span class="hero-cta">＋ File Select Karein</span>
        </label>

        <div class="home-section-label">Quick Start</div>
        <div class="home-tiles">
          <button type="button" class="home-tile" data-home="blank">
            <span class="home-tile-ico ht-indigo">📄</span>
            <div><b>Blank A4</b><small>Naya canvas kholein</small></div>
          </button>
          <button type="button" class="home-tile" data-home="text">
            <span class="home-tile-ico ht-green">📝</span>
            <div><b>Text → PDF</b><small>Likhai se PDF page</small></div>
          </button>
          <button type="button" class="home-tile" data-home="tools">
            <span class="home-tile-ico ht-amber">⚙</span>
            <div><b>Tools &amp; Lock</b><small>Split, Compress, ZIP</small></div>
          </button>
          <button type="button" class="home-tile" data-home="add">
            <span class="home-tile-ico ht-pink">🧩</span>
            <div><b>4-in-1 Labels</b><small>PDFs add karke set karein</small></div>
          </button>
        </div>

        <div class="offline-note-pill">🔒 Private &amp; Offline — koi file server par upload nahi hoti.</div>
      </div>`;
  } else {
    grid.replaceChildren(...state.pages.map(buildCard));
    for (const c of grid.children) {
      if (c._page) io.observe(c);
    }
  }
  updateCount();
}
