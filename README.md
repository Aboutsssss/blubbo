# Blubbo

[中文](#中文) · [English](#english)

## 中文

Blubbo 是一款在本机运行的多模型 AI 智能体聊天应用，通过浏览器使用，界面为简体中文。首次启动会自动创建默认数据和新的 `data/` 文件夹。

![Blubbo 外观设置](docs/images/appearance-settings.png)

### 功能

- **多模型**：支持 OpenAI、Anthropic、Google Gemini 和 OpenAI 兼容接口（如 DeepSeek、OpenRouter、通义千问、Ollama），可用于文本对话、视觉识图、生成图片和生成视频。
- **Bot**：创建多个 Bot，分别设置人设、自定义头像、默认模型、记忆和项目；右侧编辑栏可为其挂载技能、MCP 和插件。
- **扩展**：按需加载的 SKILL.md 技能库、支持 stdio / Streamable HTTP / SSE 的 MCP 服务器，以及本地 JavaScript 插件。在输入框中输入 `/` 即可选择。
- **群聊与自动化**：2–8 个 Bot 参与群聊（Beta）；可创建待办、单次、每天或按固定间隔执行的任务。定时任务仅在 Blubbo 运行期间执行。
- **文件与资料库**：上传和保存图片、文档及生成结果，查看每个 Bot 的资料库。
- **项目**：为对话或 Bot 指定本地项目文件夹，文件读写和命令会在该文件夹中进行。
- **权限模式**：每次询问、自动审批（默认）、完全访问。Blubbo 不是沙箱；完全访问允许模型以当前系统用户身份执行命令。
- **本地浏览器**：通过 `playwright-core` 使用电脑上已安装的 Microsoft Edge、Google Chrome 或 Chromium。可在应用内预览网页，也可以接管操作。
- **桌宠**：应用页面内可拖动、点击对话的卡通桌宠，可在 **设置 → 桌宠** 中开关。它目前显示在浏览器页面内。
- **其他**：深色和浅色主题、语音输入与朗读、日志和用量统计。频道设置目前只保存配置，尚未实现消息收发。

### Windows 安装包（.exe）

不想自己安装 Node.js 的话，可以从 [GitHub Releases](https://github.com/Aboutsssss/blubbo/releases) 下载：

- `Blubbo-Setup-<版本>-x64.exe`：安装版。按用户安装到 `%LOCALAPPDATA%\Programs\Blubbo`，不需要管理员权限，会创建桌面和开始菜单快捷方式「Blubbo」，并在「设置 → 应用 → 安装的应用」中提供卸载。
- `Blubbo-<版本>-win-x64-portable.zip`：便携版。解压后双击 `Blubbo.exe`，数据保存在程序旁边的 `data` 文件夹。

两个版本都内置了 Node.js 和依赖。双击 `Blubbo.exe` 会在后台启动服务（没有命令行窗口），并自动打开浏览器；右下角托盘图标可以「打开 Blubbo」「重启」「退出」。再次双击只会打开已经运行的 Blubbo。如果 8795 端口被其他程序占用，会自动改用后面的空闲端口。

安装版的数据保存在 `%APPDATA%\Blubbo\data`，日志在 `%APPDATA%\Blubbo\logs`，升级或卸载都不会删除数据（卸载时会询问是否同时删除，默认保留）。直接运行新版安装包即可升级。

以前用 `启动Blubbo.bat` 或 ZIP 版运行过的话，安装版第一次启动时会询问是否导入旧文件夹的数据；也可以之后在 **设置 → 数据导入导出 → 从旧文件夹导入** 中填写旧的 Blubbo / agent-studio 文件夹路径。

> **SmartScreen 提示**：安装包和 `Blubbo.exe` 目前没有代码签名，Windows 可能显示「Windows 已保护你的电脑」。确认文件来自上面的 Releases 页面后，点击「更多信息」，再点击「仍要运行」即可。

在 Linux 上构建安装包：`scripts/build-windows.sh`（需要 go、nsis、librsvg2-bin、python3）。

### 环境要求

- Node.js **22.12.0 或更高版本**（推荐 [Node.js LTS](https://nodejs.org/)），包含 npm。
- Windows 10/11、macOS 或 Linux。macOS/Linux 一键安装还需要 curl，以及 unzip 或 Python 3。
- 至少一个可用的模型 API Key，或本地运行的 Ollama 等模型服务。
- 可选：Microsoft Edge 或 Google Chrome，用于本地浏览器功能。

### 一键安装

**Windows**：打开 PowerShell，运行：

```powershell
irm https://raw.githubusercontent.com/Aboutsssss/blubbo/main/install.ps1 | iex
```

脚本会检查 Node.js；如果缺少或版本过旧，会询问是否通过 winget 安装 Node.js LTS。Blubbo 安装到 `%USERPROFILE%\Blubbo`，并创建桌面快捷方式，然后自动启动。

**macOS / Linux**：

```bash
curl -fsSL https://raw.githubusercontent.com/Aboutsssss/blubbo/main/install.sh | bash
```

Blubbo 安装到 `~/Blubbo`。macOS 如果装有 Homebrew，脚本可询问是否安装缺失的 Node.js；其他情况下请先安装 Node.js。

### 手动安装

```bash
git clone https://github.com/Aboutsssss/blubbo.git
cd blubbo
npm install
npm start
```

也可以从 GitHub 下载 ZIP 并解压，然后在包含 `package.json` 的文件夹中运行 `npm install` 和 `npm start`。

### 启动

- **Windows**：双击桌面上的 **Blubbo** 快捷方式，或双击安装目录中的 **启动Blubbo.bat**。
- **macOS / Linux**：进入安装目录运行 `npm start`，或运行 `bash start-blubbo.sh`。
- 在浏览器中打开 <http://127.0.0.1:8795>。

Windows 使用期间请保持启动窗口开启；关闭窗口即停止 Blubbo。macOS/Linux 一键安装后，Blubbo 在后台运行，日志位于 `~/Blubbo/logs/blubbo.log`。停止后台服务：

```bash
kill "$(cat "$HOME/Blubbo/logs/blubbo.pid")"
```

通过启动脚本或桌面快捷方式在前台运行时，按 **Ctrl+C** 停止。

如需更换端口：macOS/Linux 运行 `PORT=9000 npm start`；PowerShell 运行 `$env:PORT=9000; npm start`。默认只监听本机 `127.0.0.1`。Blubbo 没有登录验证，不建议将其直接暴露到网络。应用直接读取进程环境变量，不会自动加载 `.env` 文件；可参考 [.env.example](.env.example)。

### 配置模型

1. 点击左侧栏底部的本地用户，选择 **设置**。
2. 打开 **模型**，编辑已有模型或点击 **添加模型**。
3. 选择协议类型，填写 **Base URL**、**Model ID** 和 **API Key**，勾选模型支持的能力，然后点击 **保存模型**。
4. 在同一页面可设置默认的视觉、生图和生视频模型。使用本地 Ollama 时，请先启动 Ollama。
5. 返回对话，选择模型并发送消息。

### 更新并保留数据

更新前建议备份整个 `data/` 文件夹。

- **一键安装的版本**：关闭 Blubbo，重新运行同一条一键安装命令。脚本会保留 `data/`。
- **Git 克隆的版本**：关闭 Blubbo，在安装目录运行 `git pull` 和 `npm install`，再启动。
- **手动下载 ZIP 的版本**：关闭 Blubbo，将新版本的文件复制到原目录并覆盖，但不要复制或删除 `data/`。然后运行 `npm install` 并重新启动。
- **从以前的 agent-studio 压缩包迁移**：关闭旧版，先安装新版并停止它，再将旧目录中的 `data/` 复制到新安装目录，替换新生成的空 `data/`。

更新后刷新浏览器页面。安装程序会替换应用目录，用户自行添加到其他应用目录中的文件不会保留，请把个人文件放在项目文件夹或 `data/` 中。

### 开发

前端已预先构建在 `public/` 中。修改 `client/src/` 后运行 `npm run build:client`。运行 `npm run dev:mock` 可启动本地模拟模型服务。`dev/` 中的测试会写入数据，请在单独的测试副本中运行。

自定义插件放在 `data/plugins/<插件ID>/`，包含描述插件的 `manifest.json` 和导出 `register()` 的 `index.js`。可参考 `server/default-plugins/`，创建后在 **设置 → 插件** 中重新扫描。

内置 `web-search`（网页搜索）提供 `web_search`，默认使用免费的 DuckDuckGo。可在 **设置 → 插件 → 网页搜索 → 配置** 中选择 Brave Search、Tavily 或 Exa，并填写 API Key。搜索后可用 `fetch_webpage` 读取搜索结果的详细内容。

### 常见问题

- **npm install 提示 zod 漏洞**：`npm audit` 可能报告 MCP SDK 所依赖的 `zod` 存在漏洞。不要运行 `npm audit fix --force`，因为它可能强制跨大版本升级并破坏兼容性。请保持 Blubbo 仅监听本机，等待后续兼容的依赖更新。
- **提示部分安装脚本被阻止**：发布版本已包含构建好的前端。如果修改前端后无法构建，请按所用 npm 版本的说明允许开发依赖的构建脚本。
- **打不开页面**：确认启动窗口仍在运行，并访问 <http://127.0.0.1:8795>。如果端口被占用，请关闭旧的 Blubbo 或更换端口。
- **找不到 Node.js 或 npm**：安装 Node.js LTS 后，关闭并重新打开终端。
- **本地浏览器无法启动**：安装 Edge 或 Chrome，并在 **设置 → 本地浏览器** 中检查设置。
- **数据在哪里？** 模型密钥、Bot、聊天记录和上传文件都保存在本机的 `data/`。发送消息时，相关内容会发送给你配置的模型或工具服务。分享代码或提交问题时，不要附带 `data/`。

### 许可证

[MIT](LICENSE)。第三方字体保留其原有许可证，见 [public-licenses/Playfair-Display-OFL.txt](public-licenses/Playfair-Display-OFL.txt)。

---

## English

Blubbo is a locally hosted, multi-model AI agent chat application with a web interface. The interface is in Simplified Chinese. On first launch, Blubbo creates its `data/` folder and default content automatically.

![Blubbo appearance settings](docs/images/appearance-settings.png)

### Features

- **Multiple models**: OpenAI, Anthropic, Google Gemini, and OpenAI-compatible providers such as DeepSeek, OpenRouter, Qwen, and Ollama. Supports text chat, vision, image generation, and video generation.
- **Bots**: Create bots with individual personas, custom avatars, default models, memory, and projects. Attach skills, MCP servers, and plugins from the bot's side panel.
- **Extensions**: SKILL.md skills loaded on demand, MCP servers over stdio / Streamable HTTP / SSE, and local JavaScript plugins. Type `/` in the message box to select them.
- **Group chat and automations**: Group chats with 2–8 bots (Beta), plus to-dos and one-time, daily, or interval-based tasks. Scheduled tasks run only while Blubbo is running.
- **Files and library**: Upload and store images, documents, and generated media, and browse each bot's library.
- **Projects**: Assign a local project folder to a conversation or bot for file operations and commands.
- **Permission modes**: Ask every time, automatic approval (default), and full access. Blubbo is not a sandbox; full access lets the model run commands as the current operating system user.
- **Local browser**: Uses `playwright-core` with Microsoft Edge, Google Chrome, or Chromium already installed on your computer. Preview pages inside Blubbo or take control yourself.
- **Desktop pet**: A cartoon companion inside the app that you can drag and click to chat. Configure it under **设置 → 桌宠** (Settings → Desktop pet). It currently lives within the browser page.
- **More**: Light and dark themes, voice input and speech output, logs, and usage statistics. Channel settings currently store configuration only; sending and receiving messages through channels is not implemented.

### Windows installer (.exe)

If you don't want to install Node.js yourself, download from [GitHub Releases](https://github.com/Aboutsssss/blubbo/releases):

- `Blubbo-Setup-<version>-x64.exe`: installer. Installs per user into `%LOCALAPPDATA%\Programs\Blubbo` without administrator rights, creates Desktop and Start-menu shortcuts named "Blubbo", and registers an uninstaller in Installed apps.
- `Blubbo-<version>-win-x64-portable.zip`: portable build. Unzip and double-click `Blubbo.exe`; data is stored in the `data` folder next to it.

Both bundle Node.js and dependencies. `Blubbo.exe` starts the server in the background (no console window) and opens your browser. The tray icon offers 打开 Blubbo (open), 重启 (restart) and 退出 (quit). Launching it again just opens the running instance. If port 8795 is taken, the next free port is used.

The installed version keeps data in `%APPDATA%\Blubbo\data` and logs in `%APPDATA%\Blubbo\logs`. Upgrades and uninstalls keep your data (uninstall asks whether to delete it; the default is to keep it). Run a newer installer to upgrade.

If you previously used `启动Blubbo.bat` or the ZIP version, the installed app asks on first launch whether to import data from the old folder. You can also do this later under **Settings → 数据导入导出 → 从旧文件夹导入**.

> **SmartScreen warning**: the installer and `Blubbo.exe` are not code-signed, so Windows may show "Windows protected your PC". If the file came from the Releases page above, click "More info" and then "Run anyway".

To build on Linux: `scripts/build-windows.sh` (needs go, nsis, librsvg2-bin, python3).

### Requirements

- Node.js **22.12.0 or later** ([Node.js LTS](https://nodejs.org/) recommended), including npm.
- Windows 10/11, macOS, or Linux. The one-line macOS/Linux installer also requires curl and either unzip or Python 3.
- At least one model API key, or a local model service such as Ollama.
- Optional: Microsoft Edge or Google Chrome for the local browser feature.

### One-line install

**Windows**: Open PowerShell and run:

```powershell
irm https://raw.githubusercontent.com/Aboutsssss/blubbo/main/install.ps1 | iex
```

The script checks Node.js and offers to install Node.js LTS with winget if it is missing or outdated. It installs Blubbo to `%USERPROFILE%\Blubbo`, creates a desktop shortcut, and starts the app.

**macOS / Linux**:

```bash
curl -fsSL https://raw.githubusercontent.com/Aboutsssss/blubbo/main/install.sh | bash
```

Blubbo is installed to `~/Blubbo`. On macOS with Homebrew, the script can offer to install Node.js if needed. Otherwise, install Node.js first.

### Manual installation

```bash
git clone https://github.com/Aboutsssss/blubbo.git
cd blubbo
npm install
npm start
```

You can also download and extract the ZIP from GitHub, then run `npm install` and `npm start` in the folder containing `package.json`.

### Start

- **Windows**: Double-click the **Blubbo** desktop shortcut, or double-click **启动Blubbo.bat** in the installation folder.
- **macOS / Linux**: Open the installation folder and run `npm start`, or run `bash start-blubbo.sh`.
- Open <http://127.0.0.1:8795> in your browser.

On Windows, keep the launcher window open while using Blubbo. Closing it stops the app. The macOS/Linux one-line installer starts Blubbo in the background, with logs in `~/Blubbo/logs/blubbo.log`. Stop the background service with:

```bash
kill "$(cat "$HOME/Blubbo/logs/blubbo.pid")"
```

When running in the foreground, press **Ctrl+C** to stop.

To use another port, run `PORT=9000 npm start` on macOS/Linux or `$env:PORT=9000; npm start` in PowerShell. By default, Blubbo listens only on `127.0.0.1`. It has no login authentication and should not be exposed directly to a network. The app reads process environment variables and does not automatically load `.env`; see [.env.example](.env.example).

### Configure models

1. Click the local user at the bottom of the left sidebar and choose **设置** (Settings).
2. Open **模型** (Models), then edit an existing model or click **添加模型** (Add model).
3. Select the protocol, enter the **Base URL**, **Model ID**, and **API Key**, check the capabilities the model supports, and click **保存模型** (Save model).
4. On the same page, you can set default vision, image-generation, and video-generation models. Start Ollama first if you use local Ollama models.
5. Return to the chat, select a model, and send a message.

### Update without losing data

Back up the entire `data/` folder before updating.

- **One-line installation**: Close Blubbo and rerun the same installation command. The script preserves `data/`.
- **Git clone**: Close Blubbo, run `git pull` and `npm install` in the installation folder, then start it again.
- **Manually downloaded ZIP**: Close Blubbo and copy the new files over the existing ones without copying or deleting `data/`. Run `npm install` and start again.
- **Migrating from an earlier agent-studio ZIP**: Close the old version. Install the new version and stop it, then copy the old `data/` folder into the new installation, replacing the newly created `data/` folder.

Refresh your browser after updating. The installer replaces the application directory, so store personal files in your project folders or in `data/`, not elsewhere inside the application directory.

### Development

The frontend is prebuilt in `public/`. After changing `client/src/`, run `npm run build:client`. Run `npm run dev:mock` to start a local mock model server. Tests in `dev/` write data; run them against a separate test copy.

Custom plugins live in `data/plugins/<plugin-id>/` and contain a descriptive `manifest.json` and an `index.js` that exports `register()`. See `server/default-plugins/` for examples, then rescan under **设置 → 插件** (Settings → Plugins).

The built-in `web-search` plugin provides `web_search` and uses free DuckDuckGo search by default. Open **设置 → 插件 → 网页搜索 → 配置** to choose Brave Search, Tavily or Exa and enter an API key. Use `fetch_webpage` to read a result.

### FAQ

- **npm install reports a zod vulnerability**: `npm audit` may flag `zod`, a dependency of the MCP SDK. Do not run `npm audit fix --force`, as it can force a major-version upgrade and break compatibility. Keep Blubbo listening locally and wait for a compatible dependency update.
- **Some install scripts are blocked**: The release includes a prebuilt frontend. If you modify the frontend and cannot rebuild it, follow your npm version's instructions to allow the required development dependency scripts.
- **The page does not open**: Make sure Blubbo is still running and visit <http://127.0.0.1:8795>. If the port is occupied, close the old Blubbo instance or choose another port.
- **Node.js or npm is not found**: After installing Node.js LTS, close and reopen your terminal.
- **The local browser does not start**: Install Edge or Chrome and check **设置 → 本地浏览器** (Settings → Local browser).
- **Where is my data?** Model keys, bots, chat history, and uploaded files are stored locally in `data/`. When you send messages, relevant content is sent to the model or tool services you configured. Never include `data/` when sharing code or reporting issues.

### License

[MIT](LICENSE). Third-party fonts retain their original licenses; see [public-licenses/Playfair-Display-OFL.txt](public-licenses/Playfair-Display-OFL.txt).
