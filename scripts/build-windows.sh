#!/usr/bin/env bash
# Build the Windows x64 installer and portable zip for Blubbo on Linux.
# Requirements: go (>=1.22), makensis (nsis), rsvg-convert (librsvg2-bin), python3,
# curl, unzip, and npm. Output goes to ../blubbo-dist by default (override with OUT_DIR).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${OUT_DIR:-$ROOT/../blubbo-dist}"
WORK="${WORK_DIR:-$ROOT/../blubbo-win-build}"
NODE_VERSION="${NODE_VERSION:-v26.15.1}"
VERSION="$(node -p "require('$ROOT/package.json').version")"

for t in go makensis rsvg-convert python3 curl unzip npm; do
  command -v "$t" >/dev/null || { echo "missing tool: $t" >&2; exit 1; }
done

rm -rf "$WORK"
mkdir -p "$WORK" "$OUT_DIR"

echo "==> Building web client"
(cd "$ROOT" && npm ci --ignore-scripts && npm run build:client)

echo "==> Rendering icon"
ICON_SVG="$ROOT/windows/icon/blubbo-icon.svg"
mkdir -p "$WORK/icons"
for s in 16 24 32 48 64 128 256; do
  rsvg-convert -w "$s" -h "$s" "$ICON_SVG" -o "$WORK/icons/icon-$s.png"
done
python3 - "$WORK/icons" "$ROOT/windows/icon/blubbo.ico" <<'PY'
import sys
from PIL import Image
d, out = sys.argv[1], sys.argv[2]
sizes = [16, 24, 32, 48, 64, 128, 256]
imgs = [Image.open(f"{d}/icon-{s}.png").convert("RGBA") for s in sizes]
imgs[-1].save(out, format="ICO", sizes=[(s, s) for s in sizes], append_images=imgs[:-1])
PY

echo "==> Downloading Node.js $NODE_VERSION win-x64"
NODE_ZIP="node-$NODE_VERSION-win-x64.zip"
(cd "$WORK" && curl -fsSLO "https://nodejs.org/dist/$NODE_VERSION/$NODE_ZIP" \
  && curl -fsSLO "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" \
  && grep " $NODE_ZIP\$" SHASUMS256.txt | sha256sum -c - \
  && unzip -q "$NODE_ZIP")

echo "==> Building launcher"
L="$WORK/launcher"
mkdir -p "$L"
cp "$ROOT"/windows/launcher/{main.go,go.mod,go.sum,versioninfo.json} "$L/"
cp "$ROOT/windows/icon/blubbo.ico" "$L/blubbo.ico"
(cd "$L" && go mod download \
  && go run github.com/josephspurrier/goversioninfo/cmd/goversioninfo -64 -o resource_windows.syso versioninfo.json \
  && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w -H windowsgui" -o Blubbo.exe .)

echo "==> Building Windows sandbox"
(cd "$ROOT/windows/sandbox" && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o "$WORK/BlubboSandbox.exe" .)

echo "==> Assembling app"
PKG="$WORK/pkg"
mkdir -p "$PKG/app" "$PKG/runtime"
(cd "$ROOT" && git ls-files -z -c -o --exclude-standard | grep -zvE '^(client/|dev/|docs/|install\.|start-blubbo\.sh|windows/|public/|scripts/)' | grep -zv '启动Blubbo' | while IFS= read -r -d '' f; do [ -f "$f" ] && cp --parents "$f" "$PKG/app/"; done)
cp -r "$ROOT/public" "$PKG/app/public"
mkdir -p "$PKG/app/defaults"
cp -r "$ROOT/data/plugins" "$ROOT/data/skills" "$PKG/app/defaults/"
(cd "$PKG/app" && npm ci --omit=dev --ignore-scripts --os=win32 --cpu=x64)
python3 "$ROOT/scripts/trim-office-deps.py" "$PKG/app"
cp "$WORK/node-$NODE_VERSION-win-x64/node.exe" "$PKG/runtime/"
cp "$WORK/node-$NODE_VERSION-win-x64/npm.cmd" "$WORK/node-$NODE_VERSION-win-x64/npx.cmd" "$PKG/runtime/" 2>/dev/null || true
if [ -d "$WORK/node-$NODE_VERSION-win-x64/node_modules/npm" ]; then
  mkdir -p "$PKG/runtime/node_modules"
  cp -r "$WORK/node-$NODE_VERSION-win-x64/node_modules/npm" "$PKG/runtime/node_modules/"
fi
cp "$WORK/node-$NODE_VERSION-win-x64/LICENSE" "$PKG/runtime/NODE-LICENSE.txt"
cp "$L/Blubbo.exe" "$PKG/Blubbo.exe"
cp "$WORK/BlubboSandbox.exe" "$PKG/BlubboSandbox.exe"

echo "==> Building installer"
cp "$ROOT/windows/icon/blubbo.ico" "$WORK/blubbo.ico"
cp "$ROOT/windows/installer.nsi" "$WORK/installer.nsi"
(cd "$WORK" && makensis -V2 "-DVERSION=$VERSION" "-DOUTFILE=$OUT_DIR/Blubbo-Setup-$VERSION-x64.exe" installer.nsi)

echo "==> Building portable zip"
PORT="$WORK/portable/Blubbo"
mkdir -p "$PORT"
cp -r "$PKG/." "$PORT/"
cp "$ROOT/windows/icon/blubbo.ico" "$PORT/"
printf 'Blubbo portable version.\r\nThis file makes Blubbo store its data in the .\\data folder next to Blubbo.exe.\r\n' > "$PORT/portable.txt"
python3 - "$WORK/portable" "$OUT_DIR/Blubbo-$VERSION-win-x64-portable.zip" <<'PY'
import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
if os.path.exists(out):
    os.remove(out)
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for root, dirs, files in os.walk(os.path.join(src, "Blubbo")):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, src))
PY

(cd "$OUT_DIR" && sha256sum "Blubbo-Setup-$VERSION-x64.exe" "Blubbo-$VERSION-win-x64-portable.zip" | tee SHA256SUMS.txt)
echo "Done: $OUT_DIR"
