#!/usr/bin/env bash
# Blubbo installer for macOS and Linux
set -Eeuo pipefail

OWNER='{{GITHUB_OWNER}}'
REPO='{{GITHUB_REPO}}'

node_ok() {
  command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 &&
    node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22 || (a===22 && b>=12) ? 0 : 1)' 2>/dev/null
}

create_shortcuts() {
  local os="$1" install_dir="$2"
  if [[ "$os" == Darwin ]]; then
    if [[ -d "$HOME/Desktop" ]]; then
      {
        printf '#!/usr/bin/env bash\nexec '
        printf '%q' "$install_dir/start-blubbo.sh"
        printf '\n'
      } > "$HOME/Desktop/Blubbo.command"
      chmod +x "$HOME/Desktop/Blubbo.command"
    fi
  else
    local desktop_file="$HOME/.local/share/applications/blubbo.desktop"
    mkdir -p "$HOME/.local/share/applications"
    cat > "$desktop_file" <<EOF
[Desktop Entry]
Type=Application
Name=Blubbo
Exec="$install_dir/start-blubbo.sh"
Path=$install_dir
Icon=$install_dir/public/icons/seal-192.png
Terminal=true
Categories=Utility;
EOF
    chmod +x "$desktop_file"
    local desk="$HOME/Desktop"
    if command -v xdg-user-dir >/dev/null 2>&1; then
      desk="$(xdg-user-dir DESKTOP 2>/dev/null || printf '%s' "$HOME/Desktop")"
    fi
    if [[ -d "$desk" && "$desk" != "$HOME" ]]; then
      cp "$desktop_file" "$desk/Blubbo.desktop"
      chmod +x "$desk/Blubbo.desktop"
    fi
  fi
}

main() {
  local os source answer
  install_dir=""; tmp=""; backup=""
  moved_old=0; created_new=0; status=0
  local item

  os="$(uname -s)"
  case "$os" in
    Darwin|Linux) ;;
    *) echo "不支持的系统：$os / Unsupported system. On Windows use install.ps1." >&2; return 1 ;;
  esac
  if [[ "$OWNER" == \{\{* || "$REPO" == \{\{* ]]; then
    echo "安装脚本尚未配置 GitHub 仓库。 / The installer repository is not configured." >&2
    return 1
  fi
  if [[ -z "$HOME" || "$HOME" != /* ]]; then
    echo "无法确定用户主目录。 / Cannot determine HOME." >&2
    return 1
  fi

  install_dir="$HOME/Blubbo"

  if ! node_ok; then
    echo "需要 Node.js 22.12.0 或更高版本。 / Node.js 22.12.0 or newer is required."
    if [[ "$os" == Darwin ]] && command -v brew >/dev/null 2>&1; then
      answer=n
      if ( : </dev/tty ) 2>/dev/null; then
        printf '使用 Homebrew 安装 Node.js？[y/N] / Install Node.js with Homebrew? ' >/dev/tty
        read -r answer </dev/tty || answer=n
      fi
      case "$answer" in
        y|Y|yes|YES) brew install node || true ;;
      esac
    fi
    if ! node_ok; then
      echo "请从 https://nodejs.org/ 或使用 nvm 安装 Node.js LTS，然后重新运行安装命令。" >&2
      echo "Install Node.js LTS from https://nodejs.org/ or with nvm, then rerun this installer." >&2
      return 1
    fi
  fi

  if ! command -v curl >/dev/null 2>&1; then
    echo "需要 curl。 / curl is required." >&2
    return 1
  fi
  if ! command -v unzip >/dev/null 2>&1 && ! command -v python3 >/dev/null 2>&1 && ! tar --help 2>&1 | grep -qi bsdtar; then
    echo "需要 unzip 或 python3 来解压。 / unzip or python3 is required to extract the download." >&2
    return 1
  fi

  if [[ -L "$install_dir" || ( -e "$install_dir" && ! -d "$install_dir" ) ]]; then
    echo "$install_dir 不是普通文件夹，已停止安装。 / The install path is not a regular directory." >&2
    return 1
  fi
  if [[ -d "$install_dir" ]]; then
    if [[ -e "$install_dir/.git" ]]; then
      echo "$install_dir 是 Git 仓库，请使用 git pull 更新。 / This is a Git checkout; use git pull." >&2
      return 1
    fi
    if [[ -n "$(ls -A "$install_dir")" ]]; then
      if ! node -e 'const p=require(process.argv[1]);process.exit(p.name==="blubbo"?0:1)' "$install_dir/package.json" 2>/dev/null; then
        echo "$install_dir 已存在且不是 Blubbo 安装目录。请重命名该文件夹后重试。" >&2
        echo "The destination exists and is not a Blubbo installation. Rename it and retry." >&2
        return 1
      fi
    fi
  fi

  if node -e 'const s=require("net").connect({host:"127.0.0.1",port:8795});s.on("connect",()=>process.exit(0));s.on("error",()=>process.exit(1));setTimeout(()=>process.exit(1),1000);'; then
    echo "端口 8795 正在使用。请先停止 Blubbo，再重新运行安装命令。" >&2
    echo "Port 8795 is in use. Stop Blubbo and run the installer again." >&2
    return 1
  fi

  # Keep staging on the same filesystem as the installation for safe moves.
  tmp="$(mktemp -d "$HOME/.blubbo-install.XXXXXX")"
  backup="$tmp/previous"

  rollback() {
    status=$?
    trap - EXIT INT TERM HUP
    set +e
    if [[ $status -ne 0 ]]; then
      if [[ $created_new -eq 1 ]]; then
        if [[ $moved_old -eq 1 ]]; then
          for item in data node_modules .env .env.local; do
            if [[ ( -e "$install_dir/$item" || -L "$install_dir/$item" ) && ! -e "$backup/$item" && ! -L "$backup/$item" ]]; then
              if ! mv "$install_dir/$item" "$backup/"; then
                echo "恢复失败，请保留以下目录： / Rollback failed. Keep: $tmp $install_dir" >&2
                exit 1
              fi
            fi
          done
        fi
        rm -rf "$install_dir"
      fi
      if [[ $moved_old -eq 1 ]]; then
        if ! mv "$backup" "$install_dir"; then
          echo "恢复失败，旧文件位于： / Rollback failed. Previous files: $backup" >&2
          exit 1
        fi
      fi
      echo "安装失败。 / Installation failed." >&2
    fi
    rm -rf "$tmp"
    exit "$status"
  }
  trap rollback EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP

  echo "正在下载 Blubbo… / Downloading Blubbo…"
  curl -fsSL "https://github.com/$OWNER/$REPO/archive/refs/heads/main.zip" -o "$tmp/blubbo.zip"
  mkdir -p "$tmp/extracted"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$tmp/blubbo.zip" -d "$tmp/extracted"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import sys,zipfile;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$tmp/blubbo.zip" "$tmp/extracted"
  else
    tar -xf "$tmp/blubbo.zip" -C "$tmp/extracted"
  fi

  local dirs=("$tmp/extracted"/*)
  source="${dirs[0]}"

  for item in package.json server/index.js public/index.html; do
    if [[ ! -f "$source/$item" ]]; then
      echo "下载内容缺少 $item。 / The download is missing a required file." >&2
      return 1
    fi
  done
  if [[ -e "$source/data" ]]; then
    echo "下载内容包含 data，已停止安装。 / The download unexpectedly contains data." >&2
    return 1
  fi

  if [[ -d "$install_dir" ]]; then
    mv "$install_dir" "$backup"
    moved_old=1
  fi
  mkdir "$install_dir"
  created_new=1
  cp -R "$source"/. "$install_dir"/

  if [[ $moved_old -eq 1 ]]; then
    for item in data node_modules .env .env.local; do
      if [[ -e "$backup/$item" || -L "$backup/$item" ]]; then
        if [[ -e "$install_dir/$item" ]]; then
          echo "无法保留 $item：目标已存在。 / Cannot preserve existing item." >&2
          return 1
        fi
        mv "$backup/$item" "$install_dir/"
      fi
    done
  fi

  echo "正在安装依赖，可能需要几分钟… / Installing dependencies, this may take a few minutes…"
  (cd "$install_dir" && npm install --no-audit --no-fund)

  chmod +x "$install_dir/start-blubbo.sh" "$install_dir/install.sh"

  # Commit the installation before launching.
  trap - EXIT INT TERM HUP
  rm -rf "$tmp"

  create_shortcuts "$os" "$install_dir" || echo "无法创建快捷方式。 / Could not create shortcuts." >&2

  echo "Blubbo 已安装到 $install_dir / Installed successfully."
  mkdir -p "$install_dir/logs"
  (
    cd "$install_dir"
    nohup node server/index.js >> "$install_dir/logs/blubbo.log" 2>&1 < /dev/null &
    echo "$!" > "$install_dir/logs/blubbo.pid"
  )

  local i
  for i in $(seq 1 50); do
    if curl -fsS http://127.0.0.1:8795/api/health >/dev/null 2>&1; then
      echo "Blubbo: http://127.0.0.1:8795"
      echo '停止 / Stop: kill "$(cat "$HOME/Blubbo/logs/blubbo.pid")"'
      if [[ "$os" == Darwin ]]; then
        open http://127.0.0.1:8795 || true
      elif command -v xdg-open >/dev/null 2>&1 && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
        xdg-open http://127.0.0.1:8795 >/dev/null 2>&1 || true
      fi
      return 0
    fi
    sleep 0.2
  done
  echo "服务尚未就绪，请查看 $install_dir/logs/blubbo.log。 / Server not ready; check the log." >&2
  return 1
}

main "$@"
