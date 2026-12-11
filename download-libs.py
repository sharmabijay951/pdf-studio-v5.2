#!/usr/bin/env python3
"""Downloads all 4 core JS libraries into ./libs/ and updates src/libs-config.js + sw.js
so PDF Studio Pro has ZERO external CDN dependency for core PDF work (even on GitHub Pages!)."""
import os, re, urllib.request

os.makedirs("libs", exist_ok=True)
targets = {
    "pdf-lib.min.js": "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js",
    "pdf.min.js": "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
    "pdf.worker.min.js": "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js",
    "jszip.min.js": "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js",
}

for fname, url in targets.items():
    dest = os.path.join("libs", fname)
    print(f"Downloading {fname} ...")
    urllib.request.urlretrieve(url, dest)
    print(f"  Saved {dest} ({os.path.getsize(dest) // 1024} KB)")

config_js = """// Switched to 100% local ./libs/ by download-libs.py (Zero CDN needed for core PDF tools)
export const LIBS = {
  pdfLib: './libs/pdf-lib.min.js',
  pdfJs: './libs/pdf.min.js',
  pdfWorker: './libs/pdf.worker.min.js',
  jsZip: './libs/jszip.min.js',
  cantooEsm: 'https://cdn.jsdelivr.net/npm/@cantoo/pdf-lib@2.11.1/+esm',
  tesseract: 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'
};
"""
with open(os.path.join("src", "libs-config.js"), "w", encoding="utf-8") as f:
    f.write(config_js)

sw_path = "sw.js"
sw = open(sw_path, encoding="utf-8").read()
local_core_block = """const CORE_LIBS = [
  './libs/pdf-lib.min.js',
  './libs/pdf.min.js',
  './libs/pdf.worker.min.js',
  './libs/jszip.min.js'
];"""
sw = re.sub(r"const CORE_LIBS = \[.*?\];", local_core_block, sw, flags=re.S)
sw = re.sub(r"const CACHE_NAME = '[^']+';", "const CACHE_NAME = 'pdf-studio-pro-v5.2-local';", sw)
with open(sw_path, "w", encoding="utf-8") as f:
    f.write(sw)

print("\nDone! Core libraries ./libs/ me save ho gayi aur sw.js bhi update ho gaya.")
print("Ab is folder ko GitHub par push kar dein — bina kisi third-party CDN ke offline chalega!")
