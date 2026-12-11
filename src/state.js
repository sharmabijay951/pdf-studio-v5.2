// Central low-RAM store: each PDF/image file is stored ONCE in `sources`.
// `state.pages` only holds lightweight references + interactive vector/pdfEmbed/stamp objects.
export const sources = new Map();
export const state = { pages: [] };

let uid = 0;
export const nid = () => ++uid;

export function findLastSelectedIndex() {
  for (let i = state.pages.length - 1; i >= 0; i--) {
    if (state.pages[i].sel) return i;
  }
  return -1;
}

/** Destroy only sources not used by any page OR any vector pdfEmbed object on a page. */
export function gc() {
  const used = new Set();
  for (const p of state.pages) {
    if (p.sourceId) used.add(p.sourceId);
    for (const obj of p.objects || []) {
      if (obj.type === 'pdfEmbed' && obj.embedSourceId) {
        used.add(obj.embedSourceId);
      }
    }
  }
  for (const [id, src] of sources.entries()) {
    if (!used.has(id)) {
      try { src.doc?.destroy(); } catch {}
      sources.delete(id);
    }
  }
}

export function getApproxMemoryBytes() {
  let bytes = 0;
  for (const src of sources.values()) {
    if (src.bytes) bytes += src.bytes.byteLength;
  }
  return bytes;
}

export function getApproxMemoryMB() {
  return (getApproxMemoryBytes() / (1024 * 1024)).toFixed(1);
}
