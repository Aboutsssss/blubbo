#!/usr/bin/env python3
# Remove browser-only and duplicate builds from the packaged Windows app.
# Blubbo loads these libraries through Node's CommonJS entry points.
import shutil
import sys
from pathlib import Path

nm = Path(sys.argv[1]) / "node_modules"

def remove(p):
    if p.is_dir():
        shutil.rmtree(p)
    elif p.exists():
        p.unlink()

for rel in ["pdf-lib/dist", "pdf-lib/es", "pdf-lib/src", "pdf-lib/ts3.4", "exceljs/dist"]:
    remove(nm / rel)

docx = nm / "docx" / "dist"
if (docx / "index.cjs").is_file():
    for p in docx.iterdir():
        name = p.name
        if name.endswith((".iife.js", ".umd.cjs", ".mjs", ".d.ts", ".d.mts", ".d.cts", ".map")):
            remove(p)

pptx = nm / "pptxgenjs" / "dist"
if (pptx / "pptxgen.cjs.js").is_file():
    for p in pptx.iterdir():
        if p.is_file() and p.name != "pptxgen.cjs.js" and p.name != "pptxgen.es.js" and (p.suffix in (".js", ".map")):
            remove(p)

mammoth = nm / "mammoth"
for name in ["mammoth.browser.js", "mammoth.browser.min.js", "mammoth.browser.js.map", "mammoth.browser.min.js.map", "test"]:
    remove(mammoth / name)

# Keep the fallback main entry valid for any consumer resolving it directly.
import json
pkg = nm / "docx" / "package.json"
if pkg.is_file():
    data = json.loads(pkg.read_text())
    data["main"] = "dist/index.cjs"
    if "module" in data:
        del data["module"]
    pkg.write_text(json.dumps(data, indent=2) + chr(10))
