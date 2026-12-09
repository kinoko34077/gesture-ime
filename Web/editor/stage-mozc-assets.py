#!/usr/bin/env python3
"""Stage exact upstream Mozc/Hechima assets; verify Git blob identity before publish."""
import gzip
import hashlib
from pathlib import Path
import urllib.request
import sys

COMMIT = "8744976586a90e89e3c19f708d2c056f8c526b78"
BASE = f"https://raw.githubusercontent.com/msonrm/hechima/{COMMIT}/"
ASSETS = {
    "site/public/vendor/hechima/hechima-worker.js": "4abca4b6949ffd2558b091dc52c555e1896caebd",
    "site/public/vendor/hechima-wasm/hechima-wasm.js": "4376a28a455afe55510f2e51adbf7382675636b0",
    "site/public/vendor/hechima-wasm/hechima-wasm.wasm": "87e51b0aa4a3527673c5decde5728dbbbc67f20f",
    "site/public/vendor/hechima-wasm/mozc.data": "cd425a36bd735cfc13359f3d0c211f8416f0f179",
    "LICENSE": "66d1be5c23d2c5b7053b1aa756ff62f4adf49ab7",
    "THIRD_PARTY_NOTICES.md": "a0e512387a4a31b840d964320ac4392580b67187",
}
dest = Path(sys.argv[1])
dest.mkdir(parents=True, exist_ok=True)
for path, expected in ASSETS.items():
    with urllib.request.urlopen(BASE + path, timeout=90) as res:
        data = res.read(30_000_001)
    digest = hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
    if digest != expected:
        raise SystemExit(f"Upstream blob mismatch: {path} {digest}")
    (dest / Path(path).name).write_bytes(data)
    print(f"Verified {path} ({len(data)} bytes)")
# Safari and modern browsers can use the upstream worker's compressed dictionary path;
# uncompressed original remains available to older browsers.
(dest / "mozc.data.gz").write_bytes(gzip.compress((dest / "mozc.data").read_bytes(), mtime=0))
