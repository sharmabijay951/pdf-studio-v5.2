PDF Studio Pro v5.2 — True Offline Edition
==========================================

v5.2 me kya fix hua:
1. Service Worker (sw.js) ab pehli baar app khulte hi saare 4 core PDF engines
   (PDF.js, PDF.js Worker, pdf-lib, JSZip) ko automatically phone me cache kar leta hai.
2. Opaque-response bug fix (crossOrigin="anonymous" + URL cache fallback) — ab net band
   hone par bhi file add, merge, split, 4-in-1 A4, edit, crop, compress aur ZIP export
   bina internet ke chalega!
3. Status bar me "✔ Offline Ready" dikhte hi aap Aeroplane Mode me bhi app use kar sakte hain.

Bonus (Zero-CDN Mode):
- Agar aap chahein ki files aapke hi GitHub repo se aayein (third-party CDN se nahi),
  to push karne se pehle PC par 1 baar `python3 download-libs.py` chala dein.
