# Blubbo installer for Windows PowerShell 5.1+
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'

    $Owner = '{{GITHUB_OWNER}}'
    $Repo = '{{GITHUB_REPO}}'
    $MinNode = [version]'22.12.0'
    $DataDirName = 'data'

    function Update-ProcessPath {
        $parts = @()
        $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
        $user = [Environment]::GetEnvironmentVariable('Path', 'User')
        if ($machine) { $parts += $machine }
        if ($user) { $parts += $user }
        $pf = Join-Path $env:ProgramFiles 'nodejs'
        $parts += $pf
        if ($env:LOCALAPPDATA) { $parts += (Join-Path $env:LOCALAPPDATA 'Programs\nodejs') }
        $parts += $env:Path
        $env:Path = $parts -join ';'
    }

    function Test-Node {
        if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
        if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { return $false }
        try {
            $v = (& node -p "process.versions.node" 2>$null | Out-String).Trim()
            if ($LASTEXITCODE -ne 0) { return $false }
            $v = ($v -split '[-+]')[0]
            return ([version]$v -ge $MinNode)
        } catch {
            return $false
        }
    }

    function Copy-TreeContents([string]$From, [string]$To) {
        Get-ChildItem -LiteralPath $From -Force | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination $To -Recurse -Force
        }
    }

    if ($Owner.StartsWith('{{') -or $Repo.StartsWith('{{')) {
        throw '安装脚本尚未配置 GitHub 仓库。 / The installer repository is not configured.'
    }
    if ([string]::IsNullOrWhiteSpace($env:USERPROFILE)) {
        throw '无法确定用户目录。 / Cannot determine the user profile directory.'
    }

    $InstallDir = Join-Path $env:USERPROFILE 'Blubbo'
    $Suffix = [guid]::NewGuid().ToString('N').Substring(0, 8)
    $BackupDir = Join-Path $env:USERPROFILE ('.Blubbo-backup-' + $Suffix)
    $TempDir = Join-Path ([IO.Path]::GetTempPath()) ('blubbo-install-' + $Suffix)

    if (-not (Test-Node)) {
        Write-Host "需要 Node.js $MinNode 或更高版本。 / Node.js $MinNode or newer is required." -ForegroundColor Yellow
        if (Get-Command winget -ErrorAction SilentlyContinue) {
            $answer = Read-Host '是否使用 winget 安装 Node.js LTS？[Y/n] / Install Node.js LTS with winget?'
            if ([string]::IsNullOrWhiteSpace($answer) -or $answer -match '^(y|yes|是)$') {
                & winget install --id OpenJS.NodeJS.LTS --exact --source winget --accept-package-agreements --accept-source-agreements
                if ($LASTEXITCODE -ne 0) {
                    Write-Warning "winget 返回代码 $LASTEXITCODE。 / winget returned an error."
                }
                Update-ProcessPath
            }
        }
        if (-not (Test-Node)) {
            Start-Process 'https://nodejs.org/'
            throw '请安装 Node.js LTS，然后重新打开 PowerShell 并再次运行安装命令。 / Install Node.js LTS, reopen PowerShell, and run the installer again.'
        }
    }

    if (Test-Path -LiteralPath $InstallDir) {
        $item = Get-Item -LiteralPath $InstallDir -Force
        if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "$InstallDir 不是普通文件夹，已停止安装。 / The install path is not a regular directory."
        }
        $pkg = Join-Path $InstallDir 'package.json'
        $isBlubbo = $false
        if (Test-Path -LiteralPath $pkg) {
            try {
                $json = [IO.File]::ReadAllText($pkg) | ConvertFrom-Json
                $isBlubbo = ($json.name -eq 'blubbo')
            } catch { $isBlubbo = $false }
        }
        if (-not $isBlubbo) {
            $content = @(Get-ChildItem -LiteralPath $InstallDir -Force)
            if ($content.Count -gt 0) {
                throw "$InstallDir 已存在且不是 Blubbo 安装目录。请重命名该文件夹后重试。 / The destination exists and is not a Blubbo installation."
            }
        }
        if (Test-Path -LiteralPath (Join-Path $InstallDir '.git')) {
            throw "$InstallDir 是 Git 仓库，请使用 git pull 更新。 / This is a Git checkout; update it with git pull."
        }
    }

    $port = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $port.BeginConnect('127.0.0.1', 8795, $null, $null)
        if ($async.AsyncWaitHandle.WaitOne(1000) -and $port.Connected) {
            throw '端口 8795 正在使用。请先关闭 Blubbo 的启动窗口，再重新运行安装命令。 / Port 8795 is in use. Close Blubbo and run the installer again.'
        }
    } finally {
        $port.Close()
    }

    $movedOld = $false
    $createdNew = $false
    $keepBackup = $false
    try {
        New-Item -ItemType Directory -Path $TempDir -Force | Out-Null
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $Zip = Join-Path $TempDir 'blubbo.zip'
        $Extract = Join-Path $TempDir 'extracted'
        $Url = "https://github.com/$Owner/$Repo/archive/refs/heads/main.zip"
        Write-Host '正在下载 Blubbo… / Downloading Blubbo…'
        Invoke-WebRequest -Uri $Url -OutFile $Zip -UseBasicParsing
        Expand-Archive -LiteralPath $Zip -DestinationPath $Extract -Force
        $dirs = @(Get-ChildItem -LiteralPath $Extract -Directory -Force)
        if ($dirs.Count -ne 1) { throw '下载的压缩包结构不正确。 / Unexpected archive structure.' }
        $Source = $dirs[0].FullName
        foreach ($required in @('package.json', 'server\index.js', 'public\index.html', '启动Blubbo.bat')) {
            if (-not (Test-Path -LiteralPath (Join-Path $Source $required))) {
                throw "下载内容缺少 $required。 / The download is missing a required file."
            }
        }
        if (Test-Path -LiteralPath (Join-Path $Source $DataDirName)) {
            throw '下载内容包含 data 文件夹，已停止安装以保护数据。 / The download unexpectedly contains data.'
        }

        if (Test-Path -LiteralPath $InstallDir) {
            Move-Item -LiteralPath $InstallDir -Destination $BackupDir
            $movedOld = $true
        }
        New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
        $createdNew = $true
        Copy-TreeContents $Source $InstallDir

        if ($movedOld) {
            foreach ($preserve in @('data', 'node_modules', '.env', '.env.local')) {
                $old = Join-Path $BackupDir $preserve
                $new = Join-Path $InstallDir $preserve
                if (Test-Path -LiteralPath $old) {
                    if (Test-Path -LiteralPath $new) {
                        throw "无法保留 $preserve：目标已存在。 / Cannot preserve existing item."
                    }
                    Move-Item -LiteralPath $old -Destination $InstallDir
                }
            }
        }

        Write-Host '正在安装依赖，可能需要几分钟… / Installing dependencies, this may take a few minutes…'
        Push-Location -LiteralPath $InstallDir
        try {
            & npm.cmd install --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw '依赖安装失败。 / npm install failed.' }
            if (Test-Path -LiteralPath (Join-Path $InstallDir 'node_modules')) {
                (Get-Item -LiteralPath (Join-Path $InstallDir 'node_modules')).LastWriteTimeUtc = [DateTime]::UtcNow
            }
        } finally {
            Pop-Location
        }
    } catch {
        $failure = $_
        try {
            if ($createdNew -and (Test-Path -LiteralPath $InstallDir)) {
                if ($movedOld) {
                    foreach ($preserve in @('data', 'node_modules', '.env', '.env.local')) {
                        $current = Join-Path $InstallDir $preserve
                        $old = Join-Path $BackupDir $preserve
                        if ((Test-Path -LiteralPath $current) -and -not (Test-Path -LiteralPath $old)) {
                            Move-Item -LiteralPath $current -Destination $BackupDir
                        }
                    }
                }
                Remove-Item -LiteralPath $InstallDir -Recurse -Force
            }
            if ($movedOld) {
                Move-Item -LiteralPath $BackupDir -Destination $InstallDir
                $movedOld = $false
            }
        } catch {
            Write-Warning "恢复旧版本失败。旧文件保留在 $BackupDir。 / Rollback failed; previous files remain there. $_"
        }
        if (Test-Path -LiteralPath $TempDir) {
            Remove-Item -LiteralPath $TempDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        throw $failure
    }

    try {
        if ($movedOld -and (Test-Path -LiteralPath $BackupDir)) {
            Remove-Item -LiteralPath $BackupDir -Recurse -Force
        }
    } catch {
        Write-Warning "无法删除旧版本备份 $BackupDir：$_"
    }
    Remove-Item -LiteralPath $TempDir -Recurse -Force -ErrorAction SilentlyContinue

    $Launcher = Join-Path $InstallDir '启动Blubbo.bat'
    try {
        $Desktop = [Environment]::GetFolderPath('Desktop')
        if ([string]::IsNullOrWhiteSpace($Desktop)) { throw 'Desktop folder not found.' }
        $Shell = New-Object -ComObject WScript.Shell
        $Shortcut = $Shell.CreateShortcut((Join-Path $Desktop 'Blubbo.lnk'))
        $Shortcut.TargetPath = $Launcher
        $Shortcut.WorkingDirectory = $InstallDir
        $Shortcut.Description = 'Blubbo'
        $Shortcut.Save()
        Write-Host '已创建桌面快捷方式。 / Desktop shortcut created.'
    } catch {
        Write-Warning "桌面快捷方式创建失败，可直接运行 $Launcher。 / Could not create desktop shortcut. $_"
    }

    Write-Host "Blubbo 已安装到 $InstallDir / Installed successfully." -ForegroundColor Green
    Start-Process -FilePath $Launcher -WorkingDirectory $InstallDir
}
